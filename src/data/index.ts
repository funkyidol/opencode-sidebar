/**
 * Sidebar data store: wires real OpenCode data into the P02 derivations behind
 * an injected dependency object.
 *
 * Nothing here imports the TUI, JSX or `solid-js`; the host injects
 * `data.session`, `data.location.vcs`, `client`, `data.on`, the routed session
 * id and the current location (P04 does that wiring). Tests inject fakes plus a
 * clock and a scheduler, so no renderer and no sleeping are needed.
 *
 * Refresh policy: event-driven (`session.execution.started`,
 * `session.execution.succeeded`, `vcs.branch.updated`) plus a bounded fallback
 * interval. The throttle window and interval are documented in `./refresh.ts`.
 * Concurrent `refresh()` calls share one in-flight promise.
 *
 * `refresh()` is an explicit, ungoverned trigger: it always starts a pass
 * immediately. Events and the fallback timer go through the throttle window, so
 * only they are rate limited. `subscribe()` does not replay: a new listener
 * receives only later commits and must read `getState()` for the initial value.
 * The injected scheduler must invoke its callback asynchronously (see
 * `./refresh.ts`).
 *
 * Failure policy: a rejected, throwing or timed-out client call keeps the last
 * good data for that section only, records a message under `errors` and never
 * rejects out of `refresh()` or escapes an event listener. The first-ever
 * failure therefore leaves the seeded empty section plus the error, not a fresh
 * "clean" summary. Subagent recomputes are synchronous and never touch the
 * client; only git and diff fetch.
 *
 * Snapshots: every change builds a new deeply frozen `SidebarState` (sections,
 * row arrays and each row object), so callers may hold the object in a signal
 * and compare identity without risking mutation from a sibling section.
 */

import { buildDiffSummary, type DiffSummary } from "../derive/diff.ts"
import { buildGitSummary, type GitSummary } from "../derive/git.ts"
import type { SidebarOptions } from "../derive/options.ts"
import { buildSubagentRows, type SubagentRow } from "../derive/subagents.ts"
import {
  CLIENT_TIMEOUT_MS,
  FALLBACK_INTERVAL_MS,
  THROTTLE_WINDOW_MS,
  TIMEOUT_MESSAGE,
  createRefreshEngine,
  type RefreshScheduler,
} from "./refresh.ts"
import {
  familyOf,
  readField,
  toSubagentInput,
  type SessionSource,
} from "./session.ts"
import { normalizeBranch, normalizeFiles } from "./vcs.ts"

export type SubagentSection = {
  rows: SubagentRow[]
  hiddenCount: number
}

export type SidebarErrors = {
  subagents?: string
  git?: string
  diff?: string
}

export type SidebarState = {
  subagents: SubagentSection
  git: GitSummary
  diff: DiffSummary
  errors: SidebarErrors
}

/**
 * Everything createSidebarData needs from the host, all injectable. The shape
 * mirrors `@opencode/plugin` 2.5.1: `session` is `data.session`, `vcs` is
 * `data.location.vcs`, `on` is `data.on`, `location` is `ctx.location` and
 * `sessionID` is the routed session from the slot input.
 */
export type SidebarDeps = {
  session: SessionSource
  vcs: {
    info(location: unknown): { branch?: { current?: string } } | undefined
  }
  client: {
    vcs: { status(input: unknown): Promise<unknown> }
    session: { diff(input: unknown): Promise<unknown> }
  }
  on(type: string, handler: (event: unknown) => void): () => void
  location: unknown
  sessionID: string
  now?: () => number
  schedule?: (fn: () => void, ms: number) => () => void
}

export type SidebarData = {
  getState(): SidebarState
  subscribe(listener: (state: SidebarState) => void): () => void
  refresh(): Promise<void>
  dispose(): void
}

type Settled =
  | { ok: true; value: unknown }
  | { ok: false; error: unknown }

const EMPTY_SUBAGENTS: SubagentSection = deepFreeze({
  rows: [],
  hiddenCount: 0,
})

/**
 * Default scheduler for production use. `tsconfig` targets ES2022 with no DOM
 * or node types, so the timer host is probed from `globalThis` instead of
 * relying on ambient `setTimeout` declarations.
 */
function defaultSchedule(fn: () => void, ms: number): () => void {
  const host = globalThis as unknown as {
    setTimeout?: (handler: () => void, timeout: number) => unknown
    clearTimeout?: (handle: unknown) => void
  }
  if (
    typeof host.setTimeout !== "function" ||
    typeof host.clearTimeout !== "function"
  ) {
    return () => {}
  }
  const handle = host.setTimeout(fn, ms)
  return () => host.clearTimeout?.(handle)
}

function describeError(error: unknown): string {
  try {
    if (error instanceof Error) {
      return error.message.length > 0 ? error.message : error.name
    }
    return String(error)
  } catch {
    return "unknown error"
  }
}

async function settle(thunk: () => Promise<unknown>): Promise<Settled> {
  try {
    return { ok: true, value: await thunk() }
  } catch (error) {
    return { ok: false, error }
  }
}

/**
 * `settle` bounded by `CLIENT_TIMEOUT_MS`.
 *
 * The timer goes through the injected scheduler, so tests drive it from the
 * fake clock instead of waiting. A hung client resolves this as a failed
 * section (`"timeout"`) rather than leaving the refresh — and the store's
 * `inFlight` slot — occupied forever; the timer is always cancelled once the
 * race settles so no fake or real timer leaks.
 */
async function settleWithTimeout(
  thunk: () => Promise<unknown>,
  timeoutMs: number,
  schedule: RefreshScheduler,
): Promise<Settled> {
  const timer: { cancel?: () => void } = {}
  const expiry = new Promise<Settled>((resolve) => {
    const cancel = schedule(() => {
      resolve({ ok: false, error: new Error(TIMEOUT_MESSAGE) })
    }, timeoutMs)
    if (typeof cancel === "function") timer.cancel = cancel
  })
  try {
    return await Promise.race([settle(thunk), expiry])
  } finally {
    timer.cancel?.()
  }
}

/**
 * Freeze a value and, recursively, everything reachable from it.
 *
 * Snapshots must not be mutable by a caller: rows are shared with the store, so
 * a shallow freeze would let a renderer mutate a row and silently change the
 * next diff. Only plain data reaches this, and already-frozen nodes stop the
 * walk, so cycles are harmless.
 */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value
  if (Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}

/** Session id carried by a `session.execution.*` event, if any. */
function eventSessionID(event: unknown): string | undefined {
  const fromData = readField(readField(event, "data"), "sessionID")
  if (typeof fromData === "string" && fromData.length > 0) return fromData
  const direct = readField(event, "sessionID")
  if (typeof direct === "string" && direct.length > 0) return direct
  return undefined
}

export function createSidebarData(
  deps: SidebarDeps,
  options: SidebarOptions,
): SidebarData {
  const clock = typeof deps.now === "function" ? deps.now : () => Date.now()
  const schedule =
    typeof deps.schedule === "function" ? deps.schedule : defaultSchedule

  const listeners = new Set<(state: SidebarState) => void>()
  const unsubscribers: Array<() => void> = []
  let disposed = false
  // Family membership is kept so events for unrelated sessions cost nothing.
  let family: ReadonlySet<string> = new Set()

  function snapshot(input: {
    subagents: SubagentSection
    git: GitSummary
    diff: DiffSummary
    errors: SidebarErrors
  }): SidebarState {
    return Object.freeze({
      subagents: deepFreeze(input.subagents),
      git: deepFreeze(input.git),
      diff: deepFreeze(input.diff),
      errors: Object.freeze(input.errors),
    })
  }

  function emptyGit(): GitSummary {
    return buildGitSummary(undefined, [])
  }

  function emptyDiff(): DiffSummary {
    return buildDiffSummary([], { max: options.maxDiffFiles })
  }

  /**
   * Recompute subagent rows from the injected session surface. Synchronous by
   * design: the host's `data.session` store already holds family, status and
   * cost, so no client call is needed to refresh this section.
   *
   * A failure returns no section and an error message, never an empty section:
   * the caller keeps the last good rows, exactly as git and diff do, so one bad
   * read cannot blank a populated tree.
   */
  function computeSubagents(): { section?: SubagentSection; error?: string } {
    if (!options.subagents) {
      family = new Set()
      return { section: EMPTY_SUBAGENTS }
    }
    try {
      const ids = familyOf(deps.session, deps.sessionID)
      family = new Set(ids)
      return {
        section: buildSubagentRows(
          ids.map((id) => toSubagentInput(deps.session, id)),
          { max: options.maxSubagents },
        ),
      }
    } catch (error) {
      // The previous family is kept: clearing it would silently ignore later
      // events for sessions that are still in the tree.
      return { error: describeError(error) }
    }
  }

  const seeded = computeSubagents()
  let state: SidebarState = snapshot({
    subagents: seeded.section ?? EMPTY_SUBAGENTS,
    git: emptyGit(),
    diff: emptyDiff(),
    errors: seeded.error === undefined ? {} : { subagents: seeded.error },
  })

  function commit(next: SidebarState): void {
    if (disposed) return
    state = next
    for (const listener of [...listeners]) {
      try {
        listener(state)
      } catch {
        // A throwing listener must not break the data layer or its siblings.
      }
    }
  }

  async function task(): Promise<void> {
    if (disposed) return

    const recomputed = computeSubagents()
    const errors: SidebarErrors = {}
    if (recomputed.error !== undefined) errors.subagents = recomputed.error

    const needsVcs =
      options.git || (options.diff && options.diffSource === "working")
    const needsSessionDiff = options.diff && options.diffSource === "session"

    let vcs: Settled | undefined
    let sessionDiff: Settled | undefined
    if (needsVcs || needsSessionDiff) {
      const [vcsResult, diffResult] = await Promise.all([
        needsVcs
          ? settleWithTimeout(
              () => deps.client.vcs.status({ location: deps.location }),
              CLIENT_TIMEOUT_MS,
              schedule,
            )
          : Promise.resolve(undefined),
        needsSessionDiff
          ? settleWithTimeout(
              () => deps.client.session.diff({ sessionID: deps.sessionID }),
              CLIENT_TIMEOUT_MS,
              schedule,
            )
          : Promise.resolve(undefined),
      ])
      if (disposed) return
      vcs = vcsResult
      sessionDiff = diffResult
    }

    // Git: branch comes from the host store, counts from client.vcs.status.
    // A failure keeps the previously committed summary (the seeded empty one on
    // the first pass) so a broken fetch never renders as a clean tree.
    let git = state.git
    if (options.git) {
      if (vcs === undefined) {
        // Unreachable: `needsVcs` requests vcs.status exactly when options.git
        // is on, so `vcs` is settled above. An explicit invariant keeps the
        // narrowing honest without a user-visible error string.
        throw new Error("invariant: options.git requires a vcs.status result")
      }
      if (!vcs.ok) {
        errors.git = describeError(vcs.error)
      } else {
        let branch: string | undefined
        let branchFailed = false
        try {
          branch = normalizeBranch(deps.vcs.info(deps.location))
        } catch (error) {
          branchFailed = true
          errors.git = describeError(error)
        }
        if (!branchFailed) {
          git = buildGitSummary(branch, normalizeFiles(vcs.value))
        }
      }
    }

    // Diff: working copy by default, the turn diff only when opted in. Same
    // keep-last-good rule as git.
    let diff = state.diff
    if (options.diff) {
      const source = options.diffSource === "session" ? sessionDiff : vcs
      if (source === undefined) {
        // Unreachable: one of the two sources is requested whenever options.diff
        // is on. Kept as an invariant instead of an error the UI could show.
        throw new Error("invariant: options.diff requires a diff source")
      }
      if (!source.ok) {
        errors.diff = describeError(source.error)
      } else {
        diff = buildDiffSummary(normalizeFiles(source.value), {
          max: options.maxDiffFiles,
        })
      }
    }

    commit(
      snapshot({
        subagents: recomputed.section ?? state.subagents,
        git,
        diff,
        errors,
      }),
    )
  }

  const engine = createRefreshEngine({ now: clock, schedule, task })

  /**
   * `session.execution.*` for a session in the family (or the routed session
   * itself) recomputes the subagent tree. It never fetches, so an event storm
   * cannot become a request storm; the fallback interval covers git and diff.
   *
   * Bursts are coalesced: N events landing in the same tick schedule exactly one
   * recompute and therefore one commit on the next microtask, so a subagent that
   * commits in a tight loop cannot fan out into N notifications.
   */
  let subagentTickPending = false

  function commitSubagents(): void {
    subagentTickPending = false
    if (disposed) return
    const recomputed = computeSubagents()
    const errors: SidebarErrors = { ...state.errors }
    if (recomputed.error !== undefined) errors.subagents = recomputed.error
    else delete errors.subagents

    commit(
      snapshot({
        subagents: recomputed.section ?? state.subagents,
        git: state.git,
        diff: state.diff,
        errors,
      }),
    )
  }

  function onSessionEvent(event: unknown): void {
    if (disposed) return
    try {
      const sessionID = eventSessionID(event)
      if (sessionID === undefined) return
      if (sessionID !== deps.sessionID && !family.has(sessionID)) return
      if (subagentTickPending) return
      subagentTickPending = true
      void Promise.resolve().then(commitSubagents)
    } catch (error) {
      // Defensive: computeSubagents already absorbs its own failures, but an
      // event object with a throwing getter must not escape either. Commit
      // synchronously here — there is nothing to coalesce.
      commit(
        snapshot({
          subagents: state.subagents,
          git: state.git,
          diff: state.diff,
          errors: { ...state.errors, subagents: describeError(error) },
        }),
      )
    }
  }

  function register(
    type: string,
    handler: (event: unknown) => void,
  ): void {
    try {
      const off: unknown = deps.on(type, (event) => {
        try {
          handler(event)
        } catch {
          // Each handler already isolates its own failures.
        }
      })
      // A host that returns nothing still gets a recorded no-op, so `dispose`
      // never leaves a listener behind without accounting for it.
      unsubscribers.push(
        typeof off === "function" ? (off as () => void) : () => {},
      )
    } catch {
      // An unregisterable listener just means no live updates.
    }
  }

  register("session.execution.started", onSessionEvent)
  register("session.execution.succeeded", onSessionEvent)
  register("vcs.branch.updated", () => engine.request())

  function getState(): SidebarState {
    return state
  }

  /**
   * Observe later commits only — there is no replay, so a new listener must read
   * `getState()` for the current value. Returns an unsubscribe; after `dispose`
   * both are inert.
   */
  function subscribe(listener: (state: SidebarState) => void): () => void {
    if (disposed || typeof listener !== "function") return () => {}
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  /**
   * Explicit trigger: always starts a pass now, bypassing the throttle window
   * that governs events and the fallback timer. Concurrent callers share the
   * in-flight promise. Resolves (never rejects) once the pass commits or is
   * abandoned because the store was disposed.
   */
  function refresh(): Promise<void> {
    return engine.run()
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    engine.dispose()
    for (const off of unsubscribers.splice(0)) {
      try {
        off()
      } catch {
        // A hostile unsubscriber must not make dispose throw.
      }
    }
    listeners.clear()
  }

  return { getState, subscribe, refresh, dispose }
}

/** Hard bound on live per-session stores; the oldest is disposed first. */
export const MAX_SESSION_STORES = 8

export type SessionStores = {
  /**
   * Store for the routed session, or `undefined` when the plugin has been torn
   * down or the id is unusable. Never resurrects a store after teardown.
   */
  storeFor(sessionID: string): SidebarData | undefined
  /** Dispose every live store; idempotent and safe to call twice. */
  dispose(): void
  /** Live store count, for tests and the teardown assertion. */
  size(): number
}

/**
 * Bounded, route-aware store map for `src/tui.tsx`.
 *
 * Each store holds three host listeners and a self-rearming fallback timer, so
 * keeping one per session seen would leak listeners and keep fetching for
 * sessions the user left. Two rules keep the map honest:
 *
 *  - a render for a different `sessionID` disposes the previously routed store,
 *    so a session switch leaves exactly one live store;
 *  - the map is capped at `MAX_SESSION_STORES` with LRU eviction as a backstop,
 *    and `dispose()` sets a `tornDown` flag *before* teardown, so a late render
 *    during teardown cannot create an undisposed store.
 */
export function createSessionStores(
  deps: Omit<SidebarDeps, "sessionID">,
  options: SidebarOptions,
): SessionStores {
  // Insertion order is recency order: every hit re-inserts the entry.
  const stores = new Map<string, SidebarData>()
  let routed: string | undefined
  let tornDown = false

  function drop(sessionID: string): void {
    const store = stores.get(sessionID)
    if (store === undefined) return
    stores.delete(sessionID)
    try {
      store.dispose()
    } catch {
      // A hostile store must not make eviction or teardown throw.
    }
  }

  function storeFor(sessionID: string): SidebarData | undefined {
    if (tornDown) return undefined
    if (typeof sessionID !== "string" || sessionID.length === 0) return undefined

    // The slot input can change while the plugin lives; the previous route's
    // store is disposed instead of polling for a session the user left.
    if (routed !== sessionID) {
      if (routed !== undefined) drop(routed)
      routed = sessionID
    }

    const existing = stores.get(sessionID)
    if (existing !== undefined) {
      stores.delete(sessionID)
      stores.set(sessionID, existing)
      return existing
    }

    while (stores.size >= MAX_SESSION_STORES) {
      const oldest = stores.keys().next()
      if (oldest.done === true) break
      drop(oldest.value)
    }

    const store = createSidebarData({ ...deps, sessionID }, options)
    stores.set(sessionID, store)
    return store
  }

  function dispose(): void {
    // Set before teardown: a render that races this call gets `undefined`.
    tornDown = true
    routed = undefined
    for (const sessionID of [...stores.keys()]) drop(sessionID)
    stores.clear()
  }

  function size(): number {
    return stores.size
  }

  return { storeFor, dispose, size }
}

export { CLIENT_TIMEOUT_MS, FALLBACK_INTERVAL_MS, THROTTLE_WINDOW_MS }
