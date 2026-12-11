import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { buildSubagentRows, collapseIdle, groupOf } from "../src/derive/subagents.ts"

const wide = { max: 50 }

describe("buildSubagentRows", () => {
  test("returns no rows for empty or non-array input", () => {
    assert.deepEqual(buildSubagentRows([], wide), { rows: [], hiddenCount: 0 })
    assert.deepEqual(buildSubagentRows(undefined as never, wide), {
      rows: [],
      hiddenCount: 0,
    })
  })

  test("puts parents before children and keeps sibling start order", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "root-b", startedAt: 200 },
        { id: "root-a", startedAt: 100 },
        { id: "child-b", parentID: "root-a", startedAt: 300 },
        { id: "child-a", parentID: "root-a", startedAt: 250 },
        { id: "grandchild", parentID: "child-a", startedAt: 400 },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => [row.id, row.depth]),
      [
        ["root-b", 0],
        ["root-a", 0],
        ["child-a", 1],
        ["grandchild", 2],
        ["child-b", 1],
      ],
    )
    // Every child still follows its parent.
    const index = new Map(rows.map((row, position) => [row.id, position]))
    assert.ok((index.get("root-a") ?? 0) < (index.get("child-a") ?? 0))
    assert.ok((index.get("child-a") ?? 0) < (index.get("grandchild") ?? 0))
  })

  test("breaks start-time ties by id and puts missing start times last", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "z-missing" },
        { id: "b-tie", startedAt: 100 },
        { id: "a-tie", startedAt: 100 },
        { id: "later", startedAt: 200 },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => row.id),
      ["later", "a-tie", "b-tie", "z-missing"],
    )
  })

  test("treats an unknown parent as a root at depth zero", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "orphan", parentID: "does-not-exist", startedAt: 1 },
        { id: "root", startedAt: 2 },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => [row.id, row.depth]),
      [
        ["root", 0],
        ["orphan", 0],
      ],
    )
  })

  test("computes depth from a parent chain", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "c", parentID: "b" },
        { id: "a" },
        { id: "b", parentID: "a" },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => [row.id, row.depth]),
      [
        ["a", 0],
        ["b", 1],
        ["c", 2],
      ],
    )
  })

  test("formats cost as two decimals and dashes missing costs", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "a", cost: 0 },
        { id: "b", cost: 1.239 },
        { id: "c", cost: 12 },
        { id: "d" },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => row.cost),
      ["$0.00", "$1.24", "$12.00", "–"],
    )
  })

  test("renders missing or blank text as a dash and trims the rest", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "a", title: "  ", agent: undefined },
        { id: "b", title: "  Plan the phase  ", agent: "build" },
      ],
      wide,
    )
    assert.equal(rows[0]?.title, "–")
    assert.equal(rows[0]?.agent, "–")
    assert.equal(rows[1]?.title, "Plan the phase")
    assert.equal(rows[1]?.agent, "build")
  })

  test("maps statuses to short labels and the running flag", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "r", status: "running" },
        { id: "i", status: "idle" },
        { id: "p", status: "pending" },
        { id: "n" },
      ],
      wide,
    )
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
    assert.deepEqual([byId.r?.status, byId.r?.running], ["run", true])
    assert.deepEqual([byId.i?.status, byId.i?.running], ["idle", false])
    assert.deepEqual([byId.p?.status, byId.p?.running], ["wait", false])
    assert.deepEqual([byId.n?.status, byId.n?.running], ["–", false])
  })

  test("exposes exactly the documented row fields", () => {
    const { rows } = buildSubagentRows(
      [{ id: "a", model: "claude", tokens: 1200, status: "idle" }],
      wide,
    )
    assert.deepEqual(Object.keys(rows[0] ?? {}).sort(), [
      "agent",
      "cost",
      "depth",
      "group",
      "id",
      "running",
      "status",
      "title",
    ])
  })

  test("honours max and reports hidden rows", () => {
    const inputs = [
      { id: "a", startedAt: 1 },
      { id: "b", startedAt: 2 },
      { id: "c", startedAt: 3 },
      { id: "d", startedAt: 4 },
      { id: "e", startedAt: 5 },
    ]
    const { rows, hiddenCount } = buildSubagentRows(inputs, { max: 2 })
    assert.deepEqual(
      rows.map((row) => row.id),
      ["e", "d"],
    )
    assert.equal(hiddenCount, 3)
  })

  test("max zero hides every row but still counts them", () => {
    const inputs = [{ id: "a" }, { id: "b" }, { id: "c" }]
    assert.deepEqual(buildSubagentRows(inputs, { max: 0 }), {
      rows: [],
      hiddenCount: 3,
    })
  })

  test("a max above the input size hides nothing", () => {
    const inputs = [{ id: "a" }, { id: "b" }]
    assert.equal(buildSubagentRows(inputs, { max: 99 }).hiddenCount, 0)
  })

  test("deduplicates repeated ids", () => {
    const { rows, hiddenCount } = buildSubagentRows(
      [
        { id: "a", title: "first" },
        { id: "a", title: "second" },
      ],
      wide,
    )
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.title, "first")
    assert.equal(hiddenCount, 0)
  })

  test("survives a parent cycle without throwing or losing rows", () => {
    const { rows, hiddenCount } = buildSubagentRows(
      [
        { id: "a", parentID: "b" },
        { id: "b", parentID: "a" },
      ],
      wide,
    )
    assert.equal(rows.length, 2)
    assert.equal(hiddenCount, 0)
    assert.equal(new Set(rows.map((row) => row.id)).size, 2)
  })

  test("walks a parent cycle from its highest-ranked member, parents first", () => {
    const inputs = [
      { id: "c", parentID: "a" },
      { id: "a", parentID: "b" },
      { id: "b", parentID: "a" },
    ]
    const { rows, hiddenCount } = buildSubagentRows(inputs, wide)
    assert.deepEqual(
      rows.map((row) => [row.id, row.depth]),
      [
        ["a", 1],
        ["b", 2],
        ["c", 2],
      ],
    )
    assert.equal(hiddenCount, 0)

    const capped = buildSubagentRows(inputs, { max: 1 })
    assert.deepEqual(
      capped.rows.map((row) => [row.id, row.depth]),
      [["a", 1]],
    )
    assert.equal(capped.rows[0]?.depth, 1)
    assert.equal(capped.hiddenCount, 2)
  })

  test("skips malformed entries without inflating the hidden count", () => {
    const { rows, hiddenCount } = buildSubagentRows(
      [{ id: "" }, { id: undefined }, null, 42, { id: "ok" }] as never,
      wide,
    )
    assert.deepEqual(
      rows.map((row) => row.id),
      ["ok"],
    )
    assert.ok(
      rows.every(
        (row) => typeof row.id === "string" && row.id.length > 0,
      ),
    )
    assert.equal(hiddenCount, 0, "a malformed entry is not a row that could appear")
  })

  test("clamps absurd max values to the row-limit ceiling", () => {
    const inputs = Array.from({ length: 60 }, (_value, index) => ({
      id: `n${index}`,
    }))
    assert.equal(buildSubagentRows(inputs, { max: NaN }).rows.length, 50)
    assert.equal(
      buildSubagentRows(inputs, { max: Number.POSITIVE_INFINITY }).rows.length,
      50,
    )
    assert.equal(buildSubagentRows(inputs, { max: 9999 }).rows.length, 50)
    assert.equal(buildSubagentRows(inputs, { max: NaN }).hiddenCount, 10)
    assert.equal(buildSubagentRows(inputs, { max: -2 }).rows.length, 0)
    assert.equal(buildSubagentRows(inputs, { max: 1.9 }).rows.length, 1)
  })

  test("does not mutate or reorder the input array", () => {
    const inputs = [
      { id: "b", startedAt: 2 },
      { id: "a", startedAt: 1 },
    ]
    buildSubagentRows(inputs, wide)
    assert.deepEqual(
      inputs.map((node) => node.id),
      ["b", "a"],
    )
  })
})

describe("groupOf", () => {
  test("maps the job and derived statuses onto the three groups", () => {
    assert.equal(groupOf("running"), "active")
    assert.equal(groupOf("error"), "failed")
    assert.equal(groupOf("cancelled"), "failed")
    assert.equal(groupOf("failed"), "failed")
  })

  test("treats everything else, including unknown values, as idle", () => {
    for (const status of ["idle", "pending", "completed", "", "mystery", undefined]) {
      assert.equal(groupOf(status), "idle")
    }
    assert.equal(groupOf("RUNNING"), "idle")
  })
})

describe("subagent grouping and ordering", () => {
  test("sorts active first, then failed, then idle, newest start first", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "idle-new", status: "completed", startedAt: 900 },
        { id: "active-old", status: "running", startedAt: 100 },
        { id: "failed-mid", status: "error", startedAt: 500 },
        { id: "idle-old", status: "idle", startedAt: 50 },
        { id: "active-new", status: "running", startedAt: 800 },
        { id: "failed-new", status: "cancelled", startedAt: 700 },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => row.id),
      [
        "active-new",
        "active-old",
        "failed-new",
        "failed-mid",
        "idle-new",
        "idle-old",
      ],
    )
    assert.deepEqual(
      rows.map((row) => row.group),
      ["active", "active", "failed", "failed", "idle", "idle"],
    )
  })

  test("rows carry a group and a status label for job statuses", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "r", status: "running" },
        { id: "e", status: "error" },
        { id: "c", status: "completed" },
        { id: "x", status: "cancelled" },
        { id: "u", status: "mystery" },
      ],
      wide,
    )
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
    assert.deepEqual(
      [byId.r?.group, byId.r?.status, byId.r?.running],
      ["active", "run", true],
    )
    assert.deepEqual([byId.e?.group, byId.e?.status], ["failed", "err"])
    assert.deepEqual([byId.c?.group, byId.c?.status], ["idle", "done"])
    assert.deepEqual([byId.x?.group, byId.x?.status], ["failed", "err"])
    assert.deepEqual([byId.u?.group, byId.u?.status], ["idle", "–"])
  })

  test("missing start times sort last inside a group", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "active-missing", status: "running" },
        { id: "active-dated", status: "running", startedAt: 5 },
        { id: "idle-missing" },
        { id: "idle-dated", status: "completed", startedAt: 6 },
      ],
      wide,
    )
    assert.deepEqual(
      rows.map((row) => row.id),
      ["active-dated", "active-missing", "idle-dated", "idle-missing"],
    )
  })

  test("is stable across identical inputs and independent of input order", () => {
    const inputs = [
      { id: "b", status: "running", startedAt: 10 },
      { id: "a", status: "running", startedAt: 10 },
      { id: "c", status: "idle" },
      { id: "d", status: "error", startedAt: 20 },
    ]
    const first = buildSubagentRows(inputs, wide)
    const second = buildSubagentRows(inputs, wide)
    assert.deepEqual(first, second)
    const reversed = buildSubagentRows([...inputs].reverse(), wide)
    assert.deepEqual(reversed.rows, first.rows)
    assert.equal(reversed.hiddenCount, first.hiddenCount)
  })
})

describe("collapseIdle", () => {
  test("keeps active and failed rows and hides every idle row", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "active", status: "running", startedAt: 30 },
        { id: "failed", status: "error", startedAt: 20 },
        { id: "idle-b", status: "completed", startedAt: 10 },
        { id: "idle-a", status: "idle", startedAt: 5 },
      ],
      wide,
    )
    const collapsed = collapseIdle(rows, 8)
    assert.deepEqual(
      collapsed.rows.map((row) => row.id),
      ["active", "failed"],
    )
    assert.equal(collapsed.hiddenIdle, 2)
  })

  test("lists idle rows up to the remaining space when nothing is active", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "failed", status: "error", startedAt: 10 },
        { id: "i20", status: "completed", startedAt: 20 },
        { id: "i30", status: "completed", startedAt: 30 },
        { id: "i40", status: "completed", startedAt: 40 },
        { id: "i50", status: "completed", startedAt: 50 },
      ],
      wide,
    )
    const collapsed = collapseIdle(rows, 3)
    assert.deepEqual(
      collapsed.rows.map((row) => row.id),
      ["failed", "i50", "i40"],
    )
    assert.equal(collapsed.hiddenIdle, 2)
  })

  test("never collapses a failed row, even past the limit", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "active", status: "running", startedAt: 1 },
        { id: "f1", status: "error", startedAt: 2 },
        { id: "f2", status: "cancelled", startedAt: 3 },
        { id: "idle", status: "idle", startedAt: 4 },
      ],
      wide,
    )
    const collapsed = collapseIdle(rows, 1)
    assert.deepEqual(
      collapsed.rows.map((row) => row.id),
      ["active", "f2", "f1"],
    )
    assert.equal(collapsed.hiddenIdle, 1)
  })

  test("a zero limit with no active row keeps only failures", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "idle", status: "completed" },
        { id: "failed", status: "error" },
      ],
      wide,
    )
    const collapsed = collapseIdle(rows, 0)
    assert.deepEqual(
      collapsed.rows.map((row) => row.id),
      ["failed"],
    )
    assert.equal(collapsed.hiddenIdle, 1)
    assert.deepEqual(collapseIdle([], 5), { rows: [], hiddenIdle: 0 })
  })

  test("does not mutate its input and is deterministic", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "a", status: "idle", startedAt: 1 },
        { id: "b", status: "error", startedAt: 2 },
        { id: "c", status: "idle", startedAt: 3 },
      ],
      wide,
    )
    const before = rows.map((row) => row.id)
    const first = collapseIdle(rows, 2)
    const second = collapseIdle(rows, 2)
    assert.deepEqual(first, second)
    assert.deepEqual(
      rows.map((row) => row.id),
      before,
    )
    assert.equal(rows.length, 3)
  })

  test("tolerates rows built before the group field existed", () => {
    const legacy = [
      { id: "live", depth: 0, title: "live", agent: "–", cost: "–", status: "run", running: true },
      { id: "old", depth: 0, title: "old", agent: "–", cost: "–", status: "idle", running: false },
    ]
    const collapsed = collapseIdle(legacy as never, 8)
    assert.deepEqual(
      collapsed.rows.map((row) => row.id),
      ["live"],
    )
    assert.equal(collapsed.hiddenIdle, 1)
  })
})

describe("row start time", () => {
  test("a finite start is carried, a missing one is omitted", () => {
    const { rows } = buildSubagentRows(
      [
        { id: "a", startedAt: 1700, status: "running" },
        { id: "b", startedAt: Number.NaN, status: "running" },
        { id: "c", status: "idle" },
      ],
      { max: 8 },
    )
    const byId = new Map(rows.map((row) => [row.id, row]))
    assert.equal(byId.get("a")?.startedAt, 1700)
    assert.equal("startedAt" in (byId.get("b") ?? {}), false)
    assert.equal("startedAt" in (byId.get("c") ?? {}), false)
  })
})
