import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  jobStatusOf,
  jobSubagentInputs,
  toJobInput,
  type JobSource,
} from "../src/data/jobs.ts"

function source(list: (id: string) => unknown): JobSource {
  return { list }
}

describe("jobStatusOf", () => {
  test("keeps the job vocabulary and never promotes an unknown status", () => {
    assert.equal(jobStatusOf("running"), "running")
    assert.equal(jobStatusOf("completed"), "completed")
    assert.equal(jobStatusOf("error"), "error")
    assert.equal(jobStatusOf("cancelled"), "cancelled")
    for (const value of ["pending", "idle", "", "RUNNING", 1, null, undefined, {}]) {
      assert.equal(jobStatusOf(value), "idle", `value=${String(value)}`)
    }
  })
})

describe("toJobInput", () => {
  test("maps a subagent job onto a SubagentInput", () => {
    const input = toJobInput(
      {
        kind: "subagent",
        childSessionID: "ses_child",
        agent: "explore",
        description: "scan the tests",
        status: "running",
        time: { started: 42, completed: 99 },
      },
      "ses_root",
    )

    assert.deepEqual(input, {
      id: "ses_child",
      parentID: "ses_root",
      title: "scan the tests",
      description: "scan the tests",
      agent: "explore",
      status: "running",
      startedAt: 42,
      completedAt: 99,
    })
  })

  test("prefers an explicit title over the description", () => {
    const input = toJobInput(
      {
        kind: "subagent",
        childSessionID: "ses_child",
        title: "  title wins  ",
        description: "description loses",
        status: "completed",
      },
      "ses_root",
    )
    assert.equal(input?.title, "title wins")
    assert.equal(input?.description, "description loses")
    assert.equal(input?.startedAt, undefined)
  })

  test("trims a blank child id away and keeps any usable one", () => {
    assert.equal(toJobInput({ kind: "subagent", childSessionID: "   " }, "r"), undefined)
    assert.equal(toJobInput({ kind: "subagent", childSessionID: 7 }, "r"), undefined)
    assert.equal(toJobInput({ kind: "subagent" }, "r"), undefined)
    assert.equal(
      toJobInput({ kind: "subagent", childSessionID: "  ses_ok  " }, "r")?.id,
      "ses_ok",
    )
  })

  test("drops every non-subagent kind", () => {
    for (const kind of ["shell", "tool", "task", "", undefined, 1, null]) {
      assert.equal(
        toJobInput({ kind, childSessionID: "ses_child" }, "r"),
        undefined,
        `kind=${String(kind)}`,
      )
    }
  })

  test("tolerates malformed started times and agent values", () => {
    for (const started of [Number.NaN, Infinity, "10", null, {}]) {
      const input = toJobInput(
        { kind: "subagent", childSessionID: "ses_child", time: { started } },
        "r",
      )
      assert.equal(input?.startedAt, undefined, `started=${String(started)}`)
    }
    assert.equal(
      toJobInput(
        { kind: "subagent", childSessionID: "ses_child", agent: { name: "x" } },
        "r",
      )?.agent,
      undefined,
    )
  })
})

describe("jobSubagentInputs", () => {
  test("an absent source, a throwing list or a non-array result is empty", () => {
    assert.deepEqual(jobSubagentInputs(undefined, "ses_root"), [])
    assert.deepEqual(
      jobSubagentInputs(
        source(() => {
          throw new Error("job list down")
        }),
        "ses_root",
      ),
      [],
    )
    for (const value of [undefined, null, "nope", 42, { length: 1 }]) {
      assert.deepEqual(jobSubagentInputs(source(() => value), "ses_root"), [])
    }
  })

  test("normalises a mixed list and routes every parent to the session", () => {
    const jobs = jobSubagentInputs(
      source(() => [
        {
          kind: "subagent",
          childSessionID: "ses_a",
          description: "first",
          status: "running",
          time: { started: 30 },
        },
        { kind: "shell", childSessionID: "ses_shell", status: "running" },
        { kind: "subagent", childSessionID: "ses_b", status: "completed" },
        { kind: "subagent", status: "running" },
        null,
        7,
        "text",
      ]),
      "ses_root",
    )

    assert.deepEqual(
      jobs.map((input) => [input.id, input.parentID, input.status, input.startedAt]),
      [
        ["ses_a", "ses_root", "running", 30],
        ["ses_b", "ses_root", "completed", undefined],
      ],
    )
  })

  test("an unknown status is idle, not active", () => {
    const jobs = jobSubagentInputs(
      source(() => [
        { kind: "subagent", childSessionID: "ses_a", status: "pending" },
        { kind: "subagent", childSessionID: "ses_b", status: "running" },
      ]),
      "ses_root",
    )
    assert.deepEqual(
      jobs.map((input) => [input.id, input.status]),
      [
        ["ses_a", "idle"],
        ["ses_b", "running"],
      ],
    )
  })

  test("hostile entries are skipped, not thrown", () => {
    const throwing = {
      get kind(): never {
        throw new Error("boom")
      },
    }
    const throwingChild = {
      kind: "subagent",
      get childSessionID(): never {
        throw new Error("boom")
      },
    }
    const throwingStatus = {
      kind: "subagent",
      childSessionID: "ses_bad",
      get status(): never {
        throw new Error("boom")
      },
    }

    assert.doesNotThrow(() =>
      jobSubagentInputs(
        source(() => [
          throwing,
          throwingChild,
          // A throwing optional field is an absent field, not a dropped row.
          throwingStatus,
          { kind: "subagent", childSessionID: "ses_ok", status: "running" },
        ]),
        "ses_root",
      ),
    )

    const jobs = jobSubagentInputs(
      source(() => [throwing, throwingChild, throwingStatus, { kind: "subagent", childSessionID: "ses_ok" }]),
      "ses_root",
    )
    assert.deepEqual(
      jobs.map((input) => [input.id, input.status]),
      [
        ["ses_bad", "idle"],
        ["ses_ok", "idle"],
      ],
    )
  })

  test("duplicate child ids keep the first entry", () => {
    const jobs = jobSubagentInputs(
      source(() => [
        { kind: "subagent", childSessionID: "ses_a", description: "first" },
        { kind: "subagent", childSessionID: "ses_a", description: "second" },
      ]),
      "ses_root",
    )
    assert.deepEqual(
      jobs.map((input) => [input.id, input.description]),
      [["ses_a", "first"]],
    )
  })

  test("hostile arrays: a throwing length yields nothing, a throwing index is skipped", () => {
    const lengthProxy = new Proxy([] as unknown[], {
      get(): never {
        throw new Error("boom")
      },
    })
    assert.deepEqual(jobSubagentInputs(source(() => lengthProxy), "ses_root"), [])

    const entries = [
      { kind: "subagent", childSessionID: "ses_a" },
      { kind: "subagent", childSessionID: "ses_b" },
    ]
    const indexProxy = new Proxy(entries, {
      get(target, key, receiver) {
        if (key === "1") throw new Error("boom")
        return Reflect.get(target, key, receiver)
      },
    })
    assert.deepEqual(
      jobSubagentInputs(source(() => indexProxy), "ses_root").map((input) => input.id),
      ["ses_a"],
    )
  })
})
