import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  CLIENT_TIMEOUT_MS,
  FALLBACK_INTERVAL_MS,
  THROTTLE_WINDOW_MS,
  createSessionStores,
  createSidebarData,
} from "../src/data/index.ts"
import { parseOptions, type SidebarOptions } from "../src/derive/options.ts"

type Handler = (event: unknown) => void

type Harness = {
  deps: Parameters<typeof createSidebarData>[0]
  counts: { vcs: number; diff: number }
  clock: { now: number }
  timers: Array<{ fn: () => void; ms: number; cancelled: boolean; fired: boolean }>
  flags: {
    familyThrows: boolean
    vcsInfoThrows: boolean
    onReturnsVoid: boolean
  }
  state: {
    sessions: Record<string, Record<string, unknown>>
    statuses: Record<string, unknown>
    family: string[]
    vcsInfo: unknown
    vcsPayload: unknown
    diffPayload: unknown
    vcsError?: Error
    diffError?: Error
    vcsDeferred?: { promise: Promise<unknown>; resolve: (value: unknown) => void }
    /** Make `vcs.status` hang forever, as a wedged host would. */
    vcsHang?: boolean
  }
  emit(type: string, event: unknown): void
  flush(rounds?: number): Promise<void>
  runNextTimer(): boolean
  fireTimer(ms: number): boolean
  pendingTimers(): number
  listenerCount(): number
  setStatus(id: string, value: unknown): void
  setFamily(ids: string[]): void
}

function harness(): Harness {
  const clock = { now: 0 }
  const counts = { vcs: 0, diff: 0 }
  const timers: Harness["timers"] = []
  const handlers = new Map<string, Set<Handler>>()
  const flags: Harness["flags"] = {
    familyThrows: false,
    vcsInfoThrows: false,
    onReturnsVoid: false,
  }
  const state: Harness["state"] = {
    sessions: {
      ses_child: {
        id: "ses_child",
        parentID: "ses_root",
        title: "child",
        agent: "build",
        model: { providerID: "openai", modelID: "gpt-5" },
        cost: 0.5,
        time: { created: 10 },
      },
    },
    statuses: { ses_child: "idle" },
    family: ["ses_root", "ses_child"],
    vcsInfo: { branch: { current: "main" } },
    vcsPayload: {
      location: { directory: "/repo" },
      data: [{ file: "src/a.ts", additions: 3, deletions: 1, status: "modified" }],
    },
    diffPayload: [
      { file: "src/b.ts", additions: 5, deletions: 0, status: "added" },
    ],
  }

  const deps: Harness["deps"] = {
    session: {
      get: (id) => state.sessions[id],
      family: () => {
        if (flags.familyThrows) throw new Error("family down")
        return [...state.family]
      },
      status: (id) => state.statuses[id] as string | undefined,
      cost: (id) => {
        const cost = state.sessions[id]?.cost
        return typeof cost === "number" ? cost : undefined
      },
    },
    vcs: {
      info: () => {
        if (flags.vcsInfoThrows) throw new Error("vcs info down")
        return state.vcsInfo as { branch?: { current?: string } } | undefined
      },
    },
    client: {
      vcs: {
        status: async () => {
          counts.vcs += 1
          if (state.vcsHang) return new Promise<unknown>(() => {})
          if (state.vcsDeferred) return state.vcsDeferred.promise
          if (state.vcsError) throw state.vcsError
          return state.vcsPayload
        },
      },
      session: {
        diff: async () => {
          counts.diff += 1
          if (state.diffError) throw state.diffError
          return state.diffPayload
        },
      },
    },
    on: (type, handler) => {
      if (flags.onReturnsVoid) return undefined as unknown as () => void
      const set = handlers.get(type) ?? new Set<Handler>()
      set.add(handler)
      handlers.set(type, set)
      return () => {
        set.delete(handler)
        if (set.size === 0) handlers.delete(type)
      }
    },
    location: { directory: "/repo" },
    sessionID: "ses_root",
    now: () => clock.now,
    schedule: (fn, ms) => {
      const timer = { fn, ms, cancelled: false, fired: false }
      timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
  }

  return {
    deps,
    counts,
    clock,
    timers,
    flags,
    state,
    emit(type, event) {
      const set = handlers.get(type)
      if (!set) return
      for (const handler of [...set]) handler(event)
    },
    async flush(rounds = 25) {
      for (let index = 0; index < rounds; index += 1) await Promise.resolve()
    },
    runNextTimer() {
      const timer = timers.find((candidate) => !candidate.cancelled && !candidate.fired)
      if (!timer) return false
      timer.fired = true
      timer.fn()
      return true
    },
    fireTimer(ms) {
      const timer = timers.find(
        (candidate) => !candidate.cancelled && !candidate.fired && candidate.ms === ms,
      )
      if (!timer) return false
      timer.fired = true
      timer.fn()
      return true
    },
    pendingTimers() {
      return timers.filter((timer) => !timer.cancelled && !timer.fired).length
    },
    listenerCount() {
      let total = 0
      for (const set of handlers.values()) total += set.size
      return total
    },
    setStatus(id, value) {
      state.statuses[id] = value
    },
    setFamily(ids) {
      state.family = ids
    },
  }
}

function build(h: Harness, overrides?: Record<string, unknown>) {
  return createSidebarData(h.deps, parseOptions(overrides) as SidebarOptions)
}

describe("createSidebarData seeding", () => {
  test("seeds the subagent tree from family and status without a client call", () => {
    const h = harness()
    const data = build(h)
    const state = data.getState()

    assert.deepEqual(
      state.subagents.rows.map((row) => [row.id, row.title, row.agent, row.cost, row.status]),
      [["ses_child", "child", "build", "$0.50", "idle"]],
    )
    assert.equal(state.subagents.hiddenCount, 0)
    assert.equal(state.git.clean, true)
    assert.equal(state.diff.rows.length, 0)
    assert.deepEqual(state.errors, {})
    assert.equal(h.counts.vcs, 0)
    assert.equal(h.counts.diff, 0)
    assert.equal(Object.isFrozen(state), true)
    data.dispose()
  })

  test("registers the three event listeners and one fallback timer", () => {
    const h = harness()
    const data = build(h)
    assert.equal(h.listenerCount(), 3)
    assert.equal(h.pendingTimers(), 1)
    assert.equal(h.timers[0]?.ms, FALLBACK_INTERVAL_MS)
    assert.ok(THROTTLE_WINDOW_MS < FALLBACK_INTERVAL_MS)
    data.dispose()
  })
})

describe("refresh sources", () => {
  test("working copy is the default diff source and shares one vcs call", async () => {
    const h = harness()
    const data = build(h)

    await data.refresh()

    const state = data.getState()
    assert.equal(state.git.branch, "main")
    assert.equal(state.git.changed, 1)
    assert.equal(state.git.additions, 3)
    assert.equal(state.git.deletions, 1)
    assert.deepEqual(state.diff.rows, [
      { file: "src/a.ts", additions: 3, deletions: 1, status: "modified" },
    ])
    assert.equal(h.counts.vcs, 1)
    assert.equal(h.counts.diff, 0)
    assert.deepEqual(state.errors, {})
    data.dispose()
  })

  test("diffSource session switches the diff to client.session.diff", async () => {
    const h = harness()
    const data = build(h, { diffSource: "session" })

    await data.refresh()

    const state = data.getState()
    assert.equal(h.counts.vcs, 1)
    assert.equal(h.counts.diff, 1)
    assert.deepEqual(
      state.diff.rows.map((row) => row.file),
      ["src/b.ts"],
    )
    // Git still comes from vcs.status, so the two sections stay independent.
    assert.equal(state.git.changed, 1)
    assert.deepEqual(state.errors, {})
    data.dispose()
  })

  test("a disabled section makes no call and stays empty", async () => {
    const h = harness()
    const data = build(h, { git: false, diffSource: "session" })

    await data.refresh()

    assert.equal(h.counts.vcs, 0)
    assert.equal(h.counts.diff, 1)
    assert.equal(data.getState().git.clean, true)
    data.dispose()
  })
})

describe("coalescing", () => {
  test("two triggers inside one throttle window produce one client call", async () => {
    const h = harness()
    const data = build(h)

    await data.refresh()
    assert.equal(h.counts.vcs, 1)

    h.emit("vcs.branch.updated", { data: { branch: "main" } })
    h.emit("vcs.branch.updated", { data: { branch: "main" } })
    await h.flush()
    assert.equal(h.counts.vcs, 1)

    h.clock.now = THROTTLE_WINDOW_MS
    h.emit("vcs.branch.updated", { data: { branch: "main" } })
    await h.flush()
    assert.equal(h.counts.vcs, 2)
    data.dispose()
  })

  test("concurrent refresh calls share one in-flight promise", async () => {
    const h = harness()
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((settle) => {
      resolve = settle
    })
    h.state.vcsDeferred = { promise, resolve }
    const data = build(h)

    const first = data.refresh()
    const second = data.refresh()
    assert.equal(first, second)
    // The fake client is called synchronously by the shared pass.
    assert.equal(h.counts.vcs, 1)

    resolve({ data: h.state.vcsPayload })
    await first
    await second

    assert.equal(h.counts.vcs, 1)
    assert.equal(data.getState().git.changed, 1)
    data.dispose()
  })

  test("the fallback timer refreshes and re-arms", async () => {
    const h = harness()
    const data = build(h)

    assert.equal(h.runNextTimer(), true)
    // The timer trigger is fire-and-forget; refresh() joins its in-flight pass.
    await data.refresh()

    assert.equal(h.counts.vcs, 1)
    assert.equal(h.pendingTimers(), 1)
    data.dispose()
    assert.equal(h.pendingTimers(), 0)
  })
})

describe("client timeouts", () => {
  test("a hung vcs.status fails the git section and keeps the store usable", async () => {
    const h = harness()
    const data = build(h)

    await data.refresh()
    const good = data.getState()
    assert.equal(good.git.changed, 1)
    assert.deepEqual(good.errors, {})

    h.state.vcsHang = true
    const pending = data.refresh()
    assert.equal(h.counts.vcs, 2)

    // The timeout timer goes through the injected scheduler.
    assert.equal(h.fireTimer(CLIENT_TIMEOUT_MS), true)
    await pending

    const timedOut = data.getState()
    assert.equal(timedOut.errors.git, "timeout")
    // Last good section data survives, so the UI can mark it stale.
    assert.deepEqual(timedOut.git, good.git)
    assert.equal(timedOut.git.clean, false)
    assert.deepEqual(timedOut.diff, good.diff)
    assert.equal(timedOut.subagents.rows.length, 1)

    // inFlight was released: an explicit refresh starts a fresh pass.
    h.state.vcsHang = false
    await data.refresh()
    assert.equal(h.counts.vcs, 3)
    assert.deepEqual(data.getState().errors, {})
    assert.equal(data.getState().git.changed, 1)
    data.dispose()
  })

  test("a hung session.diff times out without wedging the diff section", async () => {
    const h = harness()
    // Git off so this pass issues exactly one client call and one timer.
    const data = build(h, { diffSource: "session", git: false })

    await data.refresh()
    const good = data.getState()
    assert.deepEqual(
      good.diff.rows.map((row) => row.file),
      ["src/b.ts"],
    )

    const never = new Promise<unknown>(() => {})
    h.deps.client.session.diff = async () => {
      h.counts.diff += 1
      return never
    }
    const pending = data.refresh()
    assert.equal(h.fireTimer(CLIENT_TIMEOUT_MS), true)
    await pending

    const state = data.getState()
    assert.equal(state.errors.diff, "timeout")
    assert.deepEqual(state.diff, good.diff)
    assert.equal(h.counts.diff, 2)
    data.dispose()
  })
})

describe("failure keeps the last good section", () => {
  test("a rejected fetch retains counts, flags the error and clears on recovery", async () => {
    const h = harness()
    const data = build(h, { diffSource: "session" })
    h.state.vcsPayload = {
      data: [
        { file: "src/a.ts", additions: 1, deletions: 1, status: "modified" },
        { file: "src/b.ts", additions: 2, deletions: 0, status: "added" },
      ],
    }

    await data.refresh()
    const good = data.getState()
    assert.equal(good.git.changed, 2)
    assert.equal(good.git.clean, false)
    assert.deepEqual(good.errors, {})

    h.state.vcsError = new Error("vcs down")
    await data.refresh()
    const stale = data.getState()
    assert.equal(stale.errors.git, "vcs down")
    assert.equal(stale.git.changed, 2)
    assert.equal(stale.git.additions, 3)
    assert.equal(stale.git.clean, false)
    assert.deepEqual(stale.git, good.git)
    assert.notEqual(stale, good)
    // The diff section is unaffected by the git failure.
    assert.equal(stale.errors.diff, undefined)

    delete h.state.vcsError
    await data.refresh()
    const recovered = data.getState()
    assert.deepEqual(recovered.errors, {})
    assert.equal(recovered.git.changed, 2)
  })

  test("a first-ever failure keeps the seeded empty section plus the error", async () => {
    const h = harness()
    h.state.vcsError = new Error("vcs down")
    const data = build(h, { diffSource: "session" })

    await data.refresh()

    const state = data.getState()
    assert.equal(state.errors.git, "vcs down")
    assert.equal(state.git.changed, 0)
    assert.equal(state.git.branch, "–")
    assert.equal(state.git.clean, true)
    data.dispose()
  })
})

describe("subagent commit coalescing", () => {
  test("a synchronous burst of execution events commits once", async () => {
    const h = harness()
    const data = build(h)
    let calls = 0
    data.subscribe(() => {
      calls += 1
    })

    for (let index = 0; index < 20; index += 1) {
      h.setStatus("ses_child", index % 2 === 0 ? "running" : "idle")
      h.emit("session.execution.started", { data: { sessionID: "ses_child" } })
    }
    // Nothing commits inside the burst itself.
    assert.equal(calls, 0)

    await h.flush()

    assert.ok(calls <= 1)
    assert.equal(calls, 1)
    const state = data.getState()
    assert.equal(state.subagents.rows.length, 1)
    assert.equal(state.subagents.rows[0].status, "idle")
    assert.equal(state.errors.subagents, undefined)
    // Subagent recomputes still never fetch.
    assert.equal(h.counts.vcs, 0)
    assert.equal(h.counts.diff, 0)
    data.dispose()
  })
})

describe("error isolation", () => {
  test("a rejected vcs.status fails only the git section", async () => {
    const h = harness()
    h.state.vcsError = new Error("vcs down")
    const data = build(h, { diffSource: "session" })

    await assert.doesNotReject(data.refresh())

    const state = data.getState()
    assert.equal(typeof state.errors.git, "string")
    assert.equal(state.errors.diff, undefined)
    assert.equal(state.git.clean, true)
    assert.deepEqual(
      state.diff.rows.map((row) => row.file),
      ["src/b.ts"],
    )
    data.dispose()
  })

  test("a rejected session.diff fails only the diff section", async () => {
    const h = harness()
    h.state.diffError = new Error("diff down")
    const data = build(h, { diffSource: "session" })

    await assert.doesNotReject(data.refresh())

    const state = data.getState()
    assert.equal(typeof state.errors.diff, "string")
    assert.equal(state.errors.git, undefined)
    assert.equal(state.git.changed, 1)
    assert.deepEqual(state.diff.rows, [])
    data.dispose()
  })

  test("both rejections stay inside their sections and refresh resolves", async () => {
    const h = harness()
    h.state.vcsError = new Error("vcs down")
    h.state.diffError = new Error("diff down")
    const data = build(h, { diffSource: "session" })

    await assert.doesNotReject(data.refresh())

    const state = data.getState()
    assert.equal(typeof state.errors.git, "string")
    assert.equal(typeof state.errors.diff, "string")
    assert.equal(state.errors.subagents, undefined)
    assert.equal(state.subagents.rows.length, 1)
    data.dispose()
  })

  test("a throwing vcs.info fails the git section without throwing", async () => {
    const h = harness()
    h.flags.vcsInfoThrows = true
    const data = build(h)

    await assert.doesNotReject(data.refresh())
    assert.equal(typeof data.getState().errors.git, "string")
    assert.equal(data.getState().git.clean, true)
    data.dispose()
  })

  test("a throwing event source keeps the last good rows and flags the error", async () => {
    const h = harness()
    const data = build(h)
    const before = data.getState()

    h.flags.familyThrows = true
    assert.doesNotThrow(() =>
      h.emit("session.execution.started", { data: { sessionID: "ses_child" } }),
    )
    await h.flush()

    const state = data.getState()
    assert.notEqual(state, before)
    assert.deepEqual(state.subagents.rows, before.subagents.rows)
    assert.equal(typeof state.errors.subagents, "string")
    assert.deepEqual(state.git, before.git)
    assert.deepEqual(state.diff, before.diff)
    data.dispose()
  })
})

describe("event scope", () => {
  test("recomputes on a family event and ignores unrelated sessions", async () => {
    const h = harness()
    const data = build(h)

    h.setStatus("ses_child", "running")
    h.emit("session.execution.started", { data: { sessionID: "ses_other" } })
    await h.flush()
    assert.equal(data.getState().subagents.rows[0].status, "idle")

    const before = data.getState()
    h.emit("session.execution.succeeded", { data: { sessionID: "ses_child" } })
    await h.flush()
    assert.notEqual(data.getState(), before)
    assert.equal(data.getState().subagents.rows[0].status, "run")
    assert.equal(data.getState().subagents.rows[0].running, true)

    // The routed session itself counts as inside the family.
    const afterFamily = data.getState()
    h.emit("session.execution.started", { data: { sessionID: "ses_root" } })
    await h.flush()
    assert.notEqual(data.getState(), afterFamily)

    // Subagent recomputes never fetch.
    assert.equal(h.counts.vcs, 0)
    assert.equal(h.counts.diff, 0)
    data.dispose()
  })

  test("ignores events without a session id", () => {
    const h = harness()
    const data = build(h)
    const before = data.getState()
    assert.doesNotThrow(() => h.emit("session.execution.started", {}))
    assert.equal(data.getState(), before)
    assert.doesNotThrow(() =>
      h.emit("session.execution.started", {
        data: {
          get sessionID(): never {
            throw new Error("boom")
          },
        },
      }),
    )
    assert.equal(data.getState(), before)
    data.dispose()
  })
})

describe("subscriptions and disposal", () => {
  test("subscribe returns an unsubscribe and a throwing listener is isolated", async () => {
    const h = harness()
    const data = build(h)
    const seen: unknown[] = []
    const off = data.subscribe((state) => {
      seen.push(state)
      throw new Error("listener down")
    })

    await assert.doesNotReject(data.refresh())
    assert.equal(seen.length, 1)

    off()
    await assert.doesNotReject(data.refresh())
    assert.equal(seen.length, 1)
    data.dispose()
  })

  test("dispose is idempotent, removes listeners and cancels timers", async () => {
    const h = harness()
    const data = build(h)
    const seen: unknown[] = []
    data.subscribe((state) => seen.push(state))

    assert.equal(h.listenerCount(), 3)
    data.dispose()
    data.dispose()

    assert.equal(h.listenerCount(), 0)
    assert.equal(h.pendingTimers(), 0)

    h.emit("vcs.branch.updated", {})
    h.emit("session.execution.started", { data: { sessionID: "ses_child" } })
    await assert.doesNotReject(data.refresh())

    assert.equal(h.counts.vcs, 0)
    assert.equal(h.counts.diff, 0)
    assert.equal(seen.length, 0)
    assert.equal(data.getState().subagents.rows.length, 1)
  })

  test("disposed data returns an inert snapshot and unsubscribe", () => {
    const h = harness()
    const data = build(h)
    data.dispose()

    const off = data.subscribe(() => {
      throw new Error("should never run")
    })
    assert.equal(typeof off, "function")
    assert.doesNotThrow(() => off())
    assert.equal(h.listenerCount(), 0)
  })

  test("dispose during an in-flight refresh suppresses the late commit", async () => {
    const h = harness()
    let resolveVcs: (value: unknown) => void = () => {}
    h.state.vcsDeferred = {
      promise: new Promise<unknown>((resolve) => {
        resolveVcs = resolve
      }),
      resolve: (value) => resolveVcs(value),
    }

    const data = build(h)
    const seen: unknown[] = []
    data.subscribe((state) => seen.push(state))

    const pending = data.refresh()
    const before = data.getState()

    data.dispose()
    h.state.vcsDeferred.resolve(h.state.vcsPayload)
    await pending

    assert.equal(seen.length, 0)
    assert.equal(data.getState(), before)
  })

  test("an event source that returns nothing cannot leak listeners on dispose", () => {
    const h = harness()
    h.flags.onReturnsVoid = true
    const data = build(h)

    assert.doesNotThrow(() => data.dispose())
    assert.equal(h.pendingTimers(), 0)
  })

  test("a listener that throws does not stop its siblings", async () => {
    const h = harness()
    const data = build(h)
    const seen: unknown[] = []

    data.subscribe(() => {
      throw new Error("listener down")
    })
    data.subscribe((state) => seen.push(state))

    await assert.doesNotReject(data.refresh())
    assert.equal(seen.length, 1)
    data.dispose()
  })

  test("snapshots are frozen through the nested rows", async () => {
    const h = harness()
    const data = build(h)
    await data.refresh()

    const state = data.getState()
    assert.ok(Object.isFrozen(state))
    assert.ok(Object.isFrozen(state.subagents))
    assert.ok(Object.isFrozen(state.subagents.rows))
    assert.ok(state.subagents.rows.every((row) => Object.isFrozen(row)))
    assert.ok(Object.isFrozen(state.diff.rows))
    assert.ok(state.diff.rows.every((row) => Object.isFrozen(row)))
    data.dispose()
  })

  test("a detached head does not report the default branch", async () => {
    const h = harness()
    h.state.vcsInfo = { branch: { default: "trunk" } }
    const data = build(h)

    await data.refresh()
    assert.equal(data.getState().git.branch, "–")
    data.dispose()
  })
})

describe("session stores", () => {
  test("switching the routed session disposes the previous store", async () => {
    const h = harness()
    const stores = createSessionStores(h.deps, parseOptions(undefined))

    const first = stores.storeFor("ses_a")
    assert.ok(first)
    assert.equal(h.listenerCount(), 3)

    const second = stores.storeFor("ses_b")
    assert.ok(second)
    assert.notEqual(first, second)
    // The abandoned route stops listening; only the live store's three remain.
    assert.equal(h.listenerCount(), 3)
    assert.equal(stores.storeFor("ses_b"), second, "storeFor is idempotent per session")

    stores.dispose()
    assert.equal(h.listenerCount(), 0)
  })

  test("a store is never created after teardown", () => {
    const h = harness()
    const stores = createSessionStores(h.deps, parseOptions(undefined))
    stores.dispose()

    assert.equal(stores.storeFor("ses_a"), undefined)
    assert.equal(h.listenerCount(), 0)
  })

  test("a route change leaves exactly one live store", () => {
    const h = harness()
    const stores = createSessionStores(h.deps, parseOptions(undefined))
    for (let index = 0; index < 30; index += 1) stores.storeFor(`ses_${index}`)

    assert.equal(stores.size(), 1, `size=${stores.size()}`)
    assert.ok(h.listenerCount() <= 3, `listeners=${h.listenerCount()}`)
    stores.dispose()
  })
})

/** Newest assistant message with one live tool part: `read src/a.ts`. */
const RUNNING_TOOL_MESSAGES = [
  {
    type: "assistant",
    time: { created: 100 },
    content: [
      { type: "text", text: "working" },
      {
        type: "tool",
        name: "read",
        state: { status: "running", input: { filePath: "src/a.ts" } },
        time: { created: 101, ran: 102 },
      },
    ],
  },
]

const ACTION = { ses_child: { label: "read src/a.ts", startedAt: 102 } }

describe("stale commit protection", () => {
  test("an execution event during an in-flight refresh is not reverted", async () => {
    const h = harness()
    let resolveVcs: (value: unknown) => void = () => {}
    h.state.vcsDeferred = {
      promise: new Promise<unknown>((resolve) => {
        resolveVcs = resolve
      }),
      resolve: (value) => resolveVcs(value),
    }

    const data = build(h)
    const before = data.getState().subagents.rows[0]
    assert.equal(before.group, "idle")

    const pending = data.refresh()
    // The child starts running while git/diff are still in flight.
    h.setStatus("ses_child", "running")
    h.emit("session.execution.started", { data: { sessionID: "ses_child" } })
    await h.flush()
    assert.equal(data.getState().subagents.rows[0].group, "active")

    // The slow fetch settles with a snapshot computed before the event.
    h.state.vcsDeferred.resolve(h.state.vcsPayload)
    await pending
    assert.equal(
      data.getState().subagents.rows[0].group,
      "active",
      "the late commit must not revert a live row to idle",
    )
    data.dispose()
  })
})

describe("job cost join", () => {
  test("a job row carries the child session cost and start time", async () => {
    const h = harness()
    h.state.sessions.ses_job = { id: "ses_job", cost: 0.5, time: { created: 20 } }
    h.deps.job = {
      list: () => [
        {
          kind: "subagent",
          childSessionID: "ses_job",
          agent: "explore",
          description: "scan the tests",
          status: "running",
          time: { started: 20 },
        },
      ],
    }

    const row = build(h).getState().subagents.rows[0]
    assert.equal(row.cost, "$0.50", "job.list has no cost; it must be joined from the session")
    assert.equal(row.startedAt, 20, "the row keeps the subagent start for elapsed time")
  })

  test("an unreadable session keeps the row and reports an unknown cost", () => {
    const h = harness()
    h.deps.job = {
      list: () => [
        { kind: "subagent", childSessionID: "ses_missing", status: "running", time: { started: 5 } },
      ],
    }
    h.deps.session.get = () => {
      throw new Error("session down")
    }

    const row = build(h).getState().subagents.rows[0]
    assert.equal(row.id, "ses_missing")
    assert.equal(row.cost, "–", "unknown cost is a dash, not a fake zero")
  })
})

describe("job source selection", () => {
  test("prefers job.list for identity, status and description", async () => {
    const h = harness()
    h.deps.job = {
      list: () => [
        {
          kind: "subagent",
          childSessionID: "ses_job",
          agent: "explore",
          description: "scan the tests",
          status: "running",
          time: { started: 20 },
        },
        {
          kind: "subagent",
          childSessionID: "ses_done",
          title: "finished",
          description: "done task",
          status: "completed",
          time: { started: 30 },
        },
        { kind: "tool", childSessionID: "ses_tool", status: "running" },
      ],
    }
    const data = build(h)

    const state = data.getState()
    assert.deepEqual(
      state.subagents.rows.map((row) => [row.id, row.title, row.agent, row.status, row.group]),
      [
        ["ses_job", "scan the tests", "explore", "run", "active"],
        ["ses_done", "finished", "–", "done", "idle"],
      ],
    )
    // The family member `ses_child` is not shown: the job list won.
    assert.equal(
      state.subagents.rows.some((row) => row.id === "ses_child"),
      false,
    )
    assert.deepEqual(state.errors, {})

    await assert.doesNotReject(data.refresh())
    assert.deepEqual(
      data.getState().subagents.rows.map((row) => row.id),
      ["ses_job", "ses_done"],
    )
    data.dispose()
  })

  test("falls back to family plus status when the job list is missing, throwing, empty or non-subagent", async () => {
    const cases: Array<(h: Harness) => void> = [
      () => {},
      (h) => {
        h.deps.job = {
          list: () => {
            throw new Error("job list down")
          },
        }
      },
      (h) => {
        h.deps.job = { list: () => [] }
      },
      (h) => {
        h.deps.job = { list: () => "not an array" }
      },
      (h) => {
        h.deps.job = {
          list: () => [{ kind: "shell", childSessionID: "ses_shell", status: "running" }],
        }
      },
    ]

    for (const arrange of cases) {
      const h = harness()
      h.setStatus("ses_child", "running")
      arrange(h)
      const data = build(h)

      const state = data.getState()
      assert.deepEqual(
        state.subagents.rows.map((row) => [row.id, row.title, row.status, row.group]),
        [["ses_child", "child", "run", "active"]],
      )
      assert.equal(state.errors.subagents, undefined)
      await assert.doesNotReject(data.refresh())
      assert.equal(data.getState().errors.subagents, undefined)
      data.dispose()
    }
  })

  test("a job child outside the session family still triggers a recompute", async () => {
    const h = harness()
    h.deps.job = {
      list: () => [{ kind: "subagent", childSessionID: "ses_job", status: "running" }],
    }
    const data = build(h)
    const before = data.getState()
    assert.deepEqual(
      before.subagents.rows.map((row) => row.id),
      ["ses_job"],
    )

    h.emit("session.execution.succeeded", { data: { sessionID: "ses_job" } })
    await h.flush()
    assert.notEqual(data.getState(), before)
    // Recomputes never fetch.
    assert.equal(h.counts.vcs, 0)
    assert.equal(h.counts.diff, 0)
    data.dispose()
  })
})

describe("live actions", () => {
  test("an active child exposes the action from its newest running tool part", () => {
    const h = harness()
    h.setStatus("ses_child", "running")
    h.deps.message = {
      list: () => RUNNING_TOOL_MESSAGES,
      sync: async () => {},
    }
    const data = build(h)

    const state = data.getState()
    assert.equal(state.subagents.rows[0].group, "active")
    assert.deepEqual(state.subagents.actions, ACTION)
    // Deep-frozen, like every other snapshot node.
    assert.ok(Object.isFrozen(state.subagents.actions))
    assert.ok(Object.isFrozen(state.subagents.actions.ses_child))
    data.dispose()
  })

  test("only active children get an action and are synced", () => {
    const h = harness()
    h.state.sessions.ses_other = {
      id: "ses_other",
      parentID: "ses_root",
      title: "other",
    }
    h.setFamily(["ses_root", "ses_child", "ses_other"])
    h.setStatus("ses_child", "running")
    h.setStatus("ses_other", "idle")
    const synced: string[] = []
    h.deps.message = {
      list: () => RUNNING_TOOL_MESSAGES,
      sync: async (id) => {
        synced.push(id)
      },
    }
    const data = build(h)

    assert.deepEqual(Object.keys(data.getState().subagents.actions), ["ses_child"])
    assert.deepEqual(synced, ["ses_child"])
    data.dispose()
  })

  test("empty, throwing or malformed messages omit the action without blanking rows", async () => {
    const listers: Array<() => unknown> = [
      () => [],
      () => {
        throw new Error("messages down")
      },
      () => "not a list",
      () => [null, 7, { type: "assistant", content: "nope" }],
    ]

    for (const list of listers) {
      const h = harness()
      h.setStatus("ses_child", "running")
      h.deps.message = { list, sync: async () => {} }
      const data = build(h)

      const state = data.getState()
      assert.equal(state.subagents.rows.length, 1)
      assert.equal(state.subagents.rows[0].group, "active")
      assert.deepEqual(state.subagents.actions, {})
      assert.deepEqual(state.errors, {})
      await assert.doesNotReject(data.refresh())
      assert.equal(data.getState().subagents.rows.length, 1)
      assert.equal(data.getState().errors.subagents, undefined)
      data.dispose()
    }
  })

  test("a throwing or rejecting sync keeps rows, action and refresh intact", async () => {
    const syncs: Array<() => Promise<void>> = [
      () => {
        throw new Error("sync down")
      },
      async () => {
        throw new Error("sync rejected")
      },
    ]

    for (const sync of syncs) {
      const h = harness()
      h.setStatus("ses_child", "running")
      h.deps.message = { list: () => RUNNING_TOOL_MESSAGES, sync }
      const data = build(h)

      await assert.doesNotReject(data.refresh())
      await h.flush()
      const state = data.getState()
      assert.deepEqual(state.subagents.rows.map((row) => row.id), ["ses_child"])
      assert.deepEqual(state.subagents.actions, ACTION)
      assert.deepEqual(state.errors, {})
      data.dispose()
    }
  })
})

describe("message sync coalescing", () => {
  test("syncs at most once per child per throttle window across repeated refreshes", async () => {
    const h = harness()
    h.setStatus("ses_child", "running")
    let syncs = 0
    h.deps.message = {
      list: () => RUNNING_TOOL_MESSAGES,
      sync: async () => {
        syncs += 1
      },
    }
    const data = build(h)
    assert.equal(syncs, 1, "the seed pass syncs the active child once")

    await data.refresh()
    await data.refresh()
    await h.flush()
    assert.equal(syncs, 1, "refreshes inside the window are throttled")

    h.clock.now = THROTTLE_WINDOW_MS
    await data.refresh()
    await h.flush()
    assert.equal(syncs, 2, "the next window syncs again")
    data.dispose()
  })

  test("concurrent refreshes share one in-flight sync", async () => {
    const h = harness()
    h.setStatus("ses_child", "running")
    let syncs = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    h.deps.message = {
      list: () => RUNNING_TOOL_MESSAGES,
      sync: () => {
        syncs += 1
        return gate
      },
    }
    const data = build(h)
    assert.equal(syncs, 1)

    const first = data.refresh()
    const second = data.refresh()
    assert.equal(first, second)
    assert.equal(syncs, 1)

    release()
    await first
    await h.flush()
    assert.equal(syncs, 1)
    data.dispose()
  })

  test("a sync never blocks the commit and refreshes the action when it settles", async () => {
    const h = harness()
    h.setStatus("ses_child", "running")
    const messages: unknown[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    h.deps.message = { list: () => messages, sync: () => gate }
    const data = build(h)

    // The pass commits while the sync is still pending.
    await data.refresh()
    assert.equal(data.getState().subagents.rows[0].group, "active")
    assert.deepEqual(data.getState().subagents.actions, {})

    messages.push(RUNNING_TOOL_MESSAGES[0])
    release()
    await h.flush()

    assert.deepEqual(data.getState().subagents.actions, ACTION)
    assert.equal(h.counts.vcs, 1, "no extra refresh was needed")
    data.dispose()
  })

  test("dispose stops the per-child work and suppresses a late settle commit", async () => {
    const h = harness()
    h.setStatus("ses_child", "running")
    let syncs = 0
    let lists = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    h.deps.message = {
      list: () => {
        lists += 1
        return RUNNING_TOOL_MESSAGES
      },
      sync: () => {
        syncs += 1
        return gate
      },
    }
    const data = build(h)
    assert.equal(syncs, 1)
    assert.equal(lists, 1)
    const seen: unknown[] = []
    data.subscribe((state) => seen.push(state))

    data.dispose()
    release()
    await h.flush()
    await assert.doesNotReject(data.refresh())
    await h.flush()

    assert.equal(seen.length, 0)
    assert.equal(syncs, 1, "no sync starts after dispose")
    assert.equal(lists, 1, "no recompute reads messages after dispose")
    assert.equal(h.pendingTimers(), 0)
    assert.equal(h.listenerCount(), 0)
  })
})
