import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { buildSubagentRows } from "../src/derive/subagents.ts"

const wide = { max: 50 }

describe("buildSubagentRows", () => {
  test("returns no rows for empty or non-array input", () => {
    assert.deepEqual(buildSubagentRows([], wide), { rows: [], hiddenCount: 0 })
    assert.deepEqual(buildSubagentRows(undefined as never, wide), {
      rows: [],
      hiddenCount: 0,
    })
  })

  test("puts parents before children and sorts siblings by start time", () => {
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
        ["root-a", 0],
        ["child-a", 1],
        ["grandchild", 2],
        ["child-b", 1],
        ["root-b", 0],
      ],
    )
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
      ["a-tie", "b-tie", "later", "z-missing"],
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
        ["orphan", 0],
        ["root", 0],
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
      ["a", "b"],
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

  test("skips entries without a usable id and counts them as hidden", () => {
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
    assert.equal(hiddenCount, 4)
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
