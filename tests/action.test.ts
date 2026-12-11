import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  actionFromMessages,
  buildActionLabel,
  formatElapsed,
  rowElapsed,
} from "../src/derive/action.ts"

/** An object whose every property read throws. */
function hostile(): object {
  return new Proxy(
    {},
    {
      get() {
        throw new Error("hostile getter")
      },
    },
  )
}

function tool(
  name: unknown,
  status: unknown,
  input: unknown,
  time?: unknown,
): Record<string, unknown> {
  const part: Record<string, unknown> = {
    type: "tool",
    name,
    state: { status, input },
  }
  if (time !== undefined) part.time = time
  return part
}

function assistant(created: unknown, content: unknown): Record<string, unknown> {
  return {
    type: "assistant",
    time: created === undefined ? {} : { created },
    content,
  }
}

describe("buildActionLabel", () => {
  test("labels a running file tool with its path", () => {
    const action = buildActionLabel({
      name: "read",
      state: { status: "running", input: { filePath: "src/derive/action.ts" } },
      time: { created: 3, ran: 5 },
    })
    assert.deepEqual(action, {
      tool: "read",
      target: "src/derive/action.ts",
      label: "read src/derive/action.ts",
      startedAt: 5,
    })
  })

  test("treats a streaming raw-string input as having no target", () => {
    const action = buildActionLabel({
      name: "write",
      state: { status: "streaming", input: '{"filePath":"partial' },
    })
    assert.deepEqual(action, {
      tool: "write",
      target: "",
      label: "write",
    })
  })

  test("ignores completed and failed tool states", () => {
    assert.equal(
      buildActionLabel({
        name: "read",
        state: { status: "completed", input: { filePath: "a.ts" } },
      }),
      undefined,
    )
    assert.equal(
      buildActionLabel({
        name: "read",
        state: { status: "error", input: { filePath: "a.ts" } },
      }),
      undefined,
    )
    assert.equal(buildActionLabel(undefined), undefined)
  })

  test("ignores a part without a usable tool name", () => {
    assert.equal(
      buildActionLabel({
        name: "   ",
        state: { status: "running", input: { filePath: "a.ts" } },
      }),
      undefined,
    )
    assert.equal(
      buildActionLabel({ state: { status: "running" } } as never),
      undefined,
    )
  })

  test("uses the documented target precedence", () => {
    const full = {
      filePath: "/a/file.ts",
      path: "/a/path",
      command: "git status",
      pattern: "needle",
      description: "do a thing",
      query: "search",
    }
    assert.equal(buildActionLabel({
      name: "read",
      state: { status: "running", input: full },
    })?.target, "/a/file.ts")

    const order = ["filePath", "path", "command", "pattern", "description", "query"]
    for (let drops = 1; drops < order.length; drops += 1) {
      const input: Record<string, string> = { ...full }
      for (const key of order.slice(0, drops)) delete input[key]
      assert.equal(
        buildActionLabel({ name: "tool", state: { status: "running", input } })
          ?.target,
        full[order[drops] as keyof typeof full],
      )
    }
  })

  test("falls through non-string and blank target fields", () => {
    const action = buildActionLabel({
      name: "grep",
      state: {
        status: "running",
        input: { filePath: 42, path: "   ", pattern: "TODO" },
      },
    })
    assert.deepEqual(action, {
      tool: "grep",
      target: "TODO",
      label: "grep TODO",
    })
  })

  test("cuts a command at its first newline", () => {
    const action = buildActionLabel({
      name: "bash",
      state: {
        status: "running",
        input: { command: "git status --short\n# then more" },
      },
    })
    assert.equal(action?.target, "git status --short")
    assert.equal(action?.label, "bash git status --short")
  })

  test("renders the tool alone when there is no target", () => {
    assert.deepEqual(
      buildActionLabel({ name: "task", state: { status: "running", input: {} } }),
      { tool: "task", target: "", label: "task" },
    )
    assert.deepEqual(
      buildActionLabel({ name: "task", state: { status: "running" } }),
      { tool: "task", target: "", label: "task" },
    )
    assert.deepEqual(
      buildActionLabel({
        name: "task",
        state: { status: "running", input: ["not", "an", "object"] },
      }),
      { tool: "task", target: "", label: "task" },
    )
  })

  test("prefers the ran time but falls back to created", () => {
    const ran = buildActionLabel({
      name: "read",
      state: { status: "running", input: { filePath: "a.ts" } },
      time: { created: 10, ran: 20 },
    })
    assert.equal(ran?.startedAt, 20)

    const created = buildActionLabel({
      name: "read",
      state: { status: "running", input: { filePath: "a.ts" } },
      time: { created: 10 },
    })
    assert.equal(created?.startedAt, 10)

    const malformed = buildActionLabel({
      name: "read",
      state: { status: "running", input: { filePath: "a.ts" } },
      time: { created: 10, ran: Number.NaN },
    })
    assert.equal(malformed?.startedAt, 10)

    const none = buildActionLabel({
      name: "read",
      state: { status: "running", input: { filePath: "a.ts" } },
      time: { created: Number.POSITIVE_INFINITY, ran: -Infinity } as never,
    })
    assert.ok(none !== undefined)
    assert.equal("startedAt" in (none ?? {}), false)
  })

  test("survives a hostile input object", () => {
    const action = buildActionLabel({
      name: "read",
      state: { status: "running", input: hostile() },
    })
    assert.deepEqual(action, { tool: "read", target: "", label: "read" })
    assert.equal(
      buildActionLabel(hostile() as never),
      undefined,
    )
  })
})

describe("actionFromMessages", () => {
  test("reads the last live tool of the newest assistant message", () => {
    const action = actionFromMessages([
      assistant(1, [
        tool("read", "running", { filePath: "old.ts" }, { created: 1 }),
      ]),
      assistant(5, [
        tool("read", "completed", { filePath: "done.ts" }, { created: 2 }),
        tool("grep", "streaming", { pattern: "needle" }, { ran: 5 }),
        tool("edit", "running", { filePath: "new.ts" }, { ran: 6 }),
      ]),
    ])
    assert.equal(action?.label, "edit new.ts")
    assert.equal(action?.startedAt, 6)
  })

  test("ignores user messages and non-tool content", () => {
    const action = actionFromMessages([
      { type: "user", time: { created: 100 }, content: [tool("read", "running", { filePath: "u.ts" })] },
      assistant(10, [
        { type: "text", state: { status: "running" }, text: "hello" },
        tool("bash", "running", { command: "npm test" }),
      ]),
    ])
    assert.equal(action?.label, "bash npm test")
  })

  test("sorts missing created timestamps last and keeps ties deterministic", () => {
    const missing = actionFromMessages([
      assistant(undefined, [tool("read", "running", { filePath: "missing.ts" })]),
      assistant(10, [tool("read", "running", { filePath: "dated.ts" })]),
    ])
    assert.equal(missing?.target, "dated.ts")

    const tie = actionFromMessages([
      assistant(7, [tool("read", "running", { filePath: "first.ts" })]),
      assistant(7, [tool("read", "running", { filePath: "second.ts" })]),
    ])
    assert.equal(tie?.target, "first.ts")
  })

  test("returns undefined when no tool is live", () => {
    assert.equal(
      actionFromMessages([
        assistant(1, [
          tool("read", "completed", { filePath: "a.ts" }),
          { type: "text", text: "done" },
        ]),
      ]),
      undefined,
    )
    assert.equal(actionFromMessages([]), undefined)
    assert.equal(
      actionFromMessages([{ type: "assistant", time: { created: 1 }, content: [] }]),
      undefined,
    )
  })

  test("never throws on hostile input", () => {
    assert.equal(actionFromMessages(undefined as never), undefined)
    assert.equal(actionFromMessages({} as never), undefined)
    assert.equal(actionFromMessages("nope" as never), undefined)
    assert.equal(
      actionFromMessages([null, 42, "text", undefined] as never),
      undefined,
    )

    // A message whose property reads throw.
    assert.equal(actionFromMessages([hostile()]), undefined)

    // A message whose content read throws.
    const contentThrows = new Proxy(
      { type: "assistant", time: { created: 1 } },
      {
        get(target, key) {
          if (key === "content") throw new Error("boom")
          return Reflect.get(target, key)
        },
      },
    )
    assert.equal(actionFromMessages([contentThrows]), undefined)

    // An array whose length read throws.
    const lengthThrows = new Proxy([], {
      get(target, key) {
        if (key === "length") throw new Error("boom")
        return Reflect.get(target, key)
      },
    })
    assert.equal(actionFromMessages(lengthThrows as never), undefined)

    // A tool part whose nested reads throw.
    const partThrows = new Proxy(
      { type: "tool" },
      {
        get(target, key) {
          if (key === "state") throw new Error("boom")
          return Reflect.get(target, key)
        },
      },
    )
    assert.equal(
      actionFromMessages([assistant(1, [partThrows])]),
      undefined,
    )
  })

  test("does not mutate the message array", () => {
    const messages = [
      assistant(2, [tool("read", "running", { filePath: "b.ts" })]),
      assistant(1, [tool("read", "running", { filePath: "a.ts" })]),
    ]
    const snapshot = messages.map((message) => message.type)
    actionFromMessages(messages)
    assert.deepEqual(
      messages.map((message) => message.type),
      snapshot,
    )
    assert.equal(messages.length, 2)
  })
})

describe("formatElapsed", () => {
  test("formats the documented boundaries", () => {
    // Epoch milliseconds, as the host reports them.
    assert.equal(formatElapsed(1_000_000, 1_000_000), "0s")
    assert.equal(formatElapsed(1_000_000, 1_042_000), "42s")
    assert.equal(formatElapsed(1_000_000, 1_059_000), "59s")
    assert.equal(formatElapsed(1_000_000, 1_060_000), "1m 00s")
    assert.equal(formatElapsed(1_000_000, 1_065_000), "1m 05s")
    assert.equal(formatElapsed(1_000_000, 4_599_000), "59m 59s")
    assert.equal(formatElapsed(1_000_000, 4_600_000), "1h 00m")
    assert.equal(formatElapsed(1_000_000, 4_720_000), "1h 02m")
  })

  test("tolerates malformed and future start times", () => {
    assert.equal(formatElapsed(undefined, 1_000_000), "0s")
    assert.equal(formatElapsed(Number.NaN, 1_000_000), "0s")
    assert.equal(formatElapsed(Number.POSITIVE_INFINITY, 1_000_000), "0s")
    assert.equal(formatElapsed(1_000_000, Number.NaN), "0s")
    assert.equal(formatElapsed(1_000_000, Number.POSITIVE_INFINITY), "0s")
    assert.equal(formatElapsed(2_000_000, 1_000_000), "0s")
    assert.equal(formatElapsed(1_000_000, 1_010_000), "10s")
  })

  test("keeps counting past a day without going negative", () => {
    assert.equal(formatElapsed(0, 3_600_000), "1h 00m")
    assert.equal(formatElapsed(0, 86_400_000), "24h 00m")
    assert.equal(formatElapsed(0, 90_061_000), "25h 01m")
  })
})

describe("rowElapsed", () => {
  test("a finished row measures start to completion", () => {
    assert.equal(rowElapsed({ startedAt: 1_000, completedAt: 66_000 }, undefined, 9_999_999), "1m 05s")
  })

  test("a live row measures start to now", () => {
    assert.equal(rowElapsed({ startedAt: 1_000, group: "active" }, undefined, 43_000), "42s")
  })

  test("the action start is only a fallback", () => {
    assert.equal(rowElapsed({ group: "active" }, 1_000, 43_000), "42s")
    assert.equal(rowElapsed({ startedAt: 2_000, group: "active" }, 1_000, 43_000), "41s")
  })

  test("a finished row never advances with the clock", () => {
    const row = { startedAt: 1_000, group: "idle" }
    assert.equal(rowElapsed(row, undefined, 43_000), "", "no completion means no number")
    assert.equal(rowElapsed({ ...row, completedAt: 66_000 }, undefined, 43_000), "1m 05s")
    assert.equal(
      rowElapsed({ ...row, completedAt: 66_000 }, undefined, 999_999_999),
      "1m 05s",
      "a fixed duration must not grow",
    )
  })

  test("no start time means no cell, not 0s", () => {
    assert.equal(rowElapsed({}, undefined, 43_000), "")
    assert.equal(rowElapsed(undefined, undefined, 43_000), "")
    assert.equal(rowElapsed({ startedAt: Number.NaN }, undefined, 43_000), "")
  })
})
