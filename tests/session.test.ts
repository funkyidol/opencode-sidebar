import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  collectSubagentInputs,
  familyOf,
  normalizeStatus,
  toSubagentInput,
  type SessionLike,
  type SessionSource,
} from "../src/data/session.ts"

function source(options: {
  sessions?: Record<string, SessionLike>
  family?: unknown
  status?: Record<string, unknown>
  cost?: Record<string, number>
  familyThrows?: boolean
  getThrows?: boolean
  statusThrows?: boolean
  costThrows?: boolean
}): SessionSource {
  const sessions = options.sessions ?? {}
  return {
    get(id) {
      if (options.getThrows) throw new Error("get down")
      return sessions[id]
    },
    family() {
      if (options.familyThrows) throw new Error("family down")
      return options.family as string[]
    },
    status(id) {
      if (options.statusThrows) throw new Error("status down")
      return options.status?.[id] as string | undefined
    },
    cost(id) {
      if (options.costThrows) throw new Error("cost down")
      return options.cost?.[id]
    },
  }
}

describe("normalizeStatus", () => {
  test("maps the daemon vocabulary onto running/idle", () => {
    assert.equal(normalizeStatus("running"), "running")
    assert.equal(normalizeStatus("idle"), "idle")
    assert.equal(normalizeStatus(undefined), "idle")
    assert.equal(normalizeStatus("pending"), "idle")
    assert.equal(normalizeStatus("wat"), "idle")
    assert.equal(normalizeStatus(null), "idle")
    assert.equal(normalizeStatus(42), "idle")
  })

  test("accepts only a per-session status object", () => {
    assert.equal(normalizeStatus({ type: "running" }), "running")
    assert.equal(normalizeStatus({ type: "idle" }), "idle")
    assert.equal(normalizeStatus({}), "idle")
    assert.equal(
      normalizeStatus({
        get type(): never {
          throw new Error("boom")
        },
      }),
      "idle",
    )
  })

  test("a /api/session/active map is not a per-session value and yields idle", () => {
    assert.equal(normalizeStatus({ ses_a: { type: "running" } }), "idle")
    assert.equal(
      normalizeStatus({ ses_a: { type: "running" }, ses_b: "running" }),
      "idle",
    )
  })
})

describe("familyOf", () => {
  test("excludes the routed session, dedupes and keeps host order", () => {
    const family = familyOf(
      source({ family: ["ses_root", "ses_b", "ses_a", "ses_b", "", 7, "ses_root"] }),
      "ses_root",
    )
    assert.deepEqual(family, ["ses_b", "ses_a"])
  })

  test("returns an empty family for malformed values and propagates a throw", () => {
    assert.deepEqual(familyOf(source({ family: undefined }), "root"), [])
    assert.deepEqual(familyOf(source({ family: "ses_a" }), "root"), [])
    assert.throws(() => familyOf(source({ familyThrows: true }), "root"))
  })
})

describe("toSubagentInput", () => {
  test("maps a session to the derived input shape", () => {
    const input = toSubagentInput(
      source({
        sessions: {
          ses_a: {
            id: "ses_a",
            parentID: "ses_root",
            title: "  explore  ",
            agent: "general",
            model: { providerID: "anthropic", modelID: "claude-sonnet-4" },
            cost: 0.25,
            time: { created: 1234 },
          },
        },
        status: { ses_a: "running" },
        cost: { ses_a: 0.75 },
      }),
      "ses_a",
    )
    assert.deepEqual(input, {
      id: "ses_a",
      parentID: "ses_root",
      title: "explore",
      agent: "general",
      model: "anthropic/claude-sonnet-4",
      cost: 0.75,
      startedAt: 1234,
      status: "running",
    })
  })

  test("stringifies an object agent and accepts a string model", () => {
    const agentInput = toSubagentInput(
      source({ sessions: { ses_a: { agent: { name: "reviewer" } } } }),
      "ses_a",
    )
    assert.equal(agentInput.agent, "reviewer")

    const modelInput = toSubagentInput(
      source({ sessions: { ses_a: { model: "gpt-5" } } }),
      "ses_a",
    )
    assert.equal(modelInput.model, "gpt-5")

    const idInput = toSubagentInput(
      source({ sessions: { ses_a: { agent: { id: "explore" } } } }),
      "ses_a",
    )
    assert.equal(idInput.agent, "explore")
  })

  test("falls back to the session cost and ignores non-finite values", () => {
    const fromSession = toSubagentInput(
      source({ sessions: { ses_a: { cost: 0.5 } } }),
      "ses_a",
    )
    assert.equal(fromSession.cost, 0.5)

    const nan = toSubagentInput(
      source({
        sessions: { ses_a: { cost: 0.5 } },
        cost: { ses_a: Number.NaN },
      }),
      "ses_a",
    )
    assert.equal(nan.cost, 0.5)

    const throwing = toSubagentInput(
      source({ sessions: { ses_a: { cost: 0.5 } }, costThrows: true }),
      "ses_a",
    )
    assert.equal(throwing.cost, 0.5)
  })

  test("keeps a row for a member whose data is missing", () => {
    assert.deepEqual(toSubagentInput(source({}), "ses_missing"), {
      id: "ses_missing",
      status: "idle",
    })
    assert.deepEqual(toSubagentInput(source({ getThrows: true }), "ses_a"), {
      id: "ses_a",
      status: "idle",
    })
  })

  test("survives throwing getters and a missing status source", () => {
    const hostile: SessionLike = {
      get title(): never {
        throw new Error("title")
      },
      time: { created: 99 },
    }
    const input = toSubagentInput(
      source({ sessions: { ses_a: hostile }, statusThrows: true }),
      "ses_a",
    )
    assert.deepEqual(input, { id: "ses_a", status: "idle", startedAt: 99 })
  })
})

describe("collectSubagentInputs", () => {
  test("flattens the family in host order", () => {
    const inputs = collectSubagentInputs(
      source({
        sessions: {
          ses_b: { parentID: "ses_root", time: { created: 20 } },
          ses_a: { parentID: "ses_root", time: { created: 10 } },
        },
        family: ["ses_root", "ses_b", "ses_a"],
        status: { ses_a: "running", ses_b: "idle" },
      }),
      "ses_root",
    )
    assert.deepEqual(
      inputs.map((input) => [input.id, input.parentID, input.startedAt, input.status]),
      [
        ["ses_b", "ses_root", 20, "idle"],
        ["ses_a", "ses_root", 10, "running"],
      ],
    )
  })
})
