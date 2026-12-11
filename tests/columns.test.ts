import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { bandWidth, columnBudget, renderColumns, renderSubagentRow } from "../src/derive/columns.ts"
import { displayWidth } from "../src/derive/text.ts"

// The widths the sidebar has to survive: a narrow band, a typical split pane,
// a wide pane and a full-width terminal.
const WIDTHS = [24, 40, 60, 120] as const

const NUMERICS = ["+12", "−4"] as const
const NUMERIC_WIDTHS = NUMERICS.map(displayWidth)

const PATH = "src/components/sidebar/some/deeply/nested/file-name.ts"
const PREFIX = "M "

function row(columns: number, path: string = PATH, numerics: readonly string[] = NUMERICS): string {
  return renderColumns({ prefix: PREFIX, path, numerics }, columns)
}

describe("columnBudget", () => {
  test("the path cell shrinks first as the row narrows", () => {
    const paths = WIDTHS.map((columns) => columnBudget(columns, NUMERIC_WIDTHS).path)
    for (let index = 1; index < paths.length; index += 1) {
      assert.ok(
        paths[index] > paths[index - 1],
        `width ${WIDTHS[index]} should leave more path room than ${WIDTHS[index - 1]}`,
      )
    }
    // Numeric widths are untouched by the shrinking.
    for (const columns of WIDTHS) {
      assert.equal(
        columnBudget(columns, NUMERIC_WIDTHS).total,
        columns - 1,
        `width=${columns} must keep the last column free`,
      )
    }
  })

  test("the budget never exceeds the available columns", () => {
    for (let columns = 0; columns <= 130; columns += 1) {
      const budget = columnBudget(columns, NUMERIC_WIDTHS)
      assert.ok(budget.path >= 0, `width=${columns} path=${budget.path}`)
      assert.ok(
        budget.total <= columns,
        `width=${columns} total=${budget.total}`,
      )
    }
  })

  test("exactly enough room for the numerics leaves no path", () => {
    // 3 + 2 + two gap columns = 7.
    const budget = columnBudget(7, NUMERIC_WIDTHS)
    assert.equal(budget.path, 0)
    assert.equal(budget.total, 6)
  })

  test("no numeric columns means all room goes to the path", () => {
    assert.deepEqual(columnBudget(40, []), { path: 39, total: 39 })
    assert.deepEqual(columnBudget(0, []), { path: 0, total: 0 })
  })

  test("malformed input degrades to zero instead of throwing", () => {
    assert.deepEqual(columnBudget(Number.NaN, NUMERIC_WIDTHS), { path: 0, total: 0 })
    assert.deepEqual(columnBudget(-20, NUMERIC_WIDTHS), { path: 0, total: 0 })
    assert.deepEqual(columnBudget(Number.POSITIVE_INFINITY, NUMERIC_WIDTHS), {
      path: 0,
      total: 0,
    })
    const hostile = [Number.NaN, -1, 2.9] as unknown as readonly number[]
    assert.deepEqual(columnBudget(10, hostile), { path: 4, total: 9 })
  })
})

describe("renderColumns", () => {
  test("the add and delete counts survive at every documented width", () => {
    for (const columns of WIDTHS) {
      const line = row(columns)
      assert.ok(
        line.endsWith("+12 −4"),
        `width=${columns} got=${JSON.stringify(line)}`,
      )
      assert.ok(displayWidth(line) <= columns, `width=${columns}`)
    }
  })

  test("the long path is what gets truncated, not the counts", () => {
    const narrow = row(24)
    const wide = row(120)
    assert.equal(narrow.includes("file-name.ts"), false)
    assert.equal(wide.includes("file-name.ts"), true)
    assert.ok(narrow.includes("…"), "narrow row should show the ellipsis")
    assert.equal(wide.includes("…"), false)
  })

  test("no row exceeds the available width at any size", () => {
    for (let columns = 0; columns <= 130; columns += 1) {
      const line = row(columns)
      assert.ok(
        displayWidth(line) <= columns,
        `width=${columns} got=${JSON.stringify(line)}`,
      )
      assert.equal(line.includes("\n"), false)
    }
  })

  test("very narrow widths degrade deterministically instead of throwing", () => {
    for (let columns = 0; columns <= 12; columns += 1) {
      const first = row(columns)
      const second = row(columns)
      assert.equal(first, second, `width=${columns} should be deterministic`)
      assert.ok(
        displayWidth(first) <= columns,
        `width=${columns} got=${JSON.stringify(first)}`,
      )
    }
    assert.equal(row(0), "")
  })

  test("a prefix wider than the row is clipped to the row", () => {
    const line = renderColumns({ prefix: "status ", path: PATH, numerics: NUMERICS }, 3)
    assert.equal(line, "s…")
  })

  test("a path that fits is padded so the numerics stay right-aligned", () => {
    const line = row(40, "a.ts")
    assert.equal(line, `M ${"a.ts".padEnd(30)} +12 −4`)
    assert.ok(displayWidth(line) <= 40)
    assert.equal(displayWidth(line), 39, "the last column stays free")
  })

  test("rows without numerics show the truncated path only", () => {
    assert.equal(renderColumns({ path: "abc" }, 10), "abc")
    assert.equal(renderColumns({ prefix: "git ", path: "main" }, 10), "git main")
    assert.ok(displayWidth(renderColumns({ path: PATH }, 24)) <= 24)
  })

  test("wide characters cannot overflow the row", () => {
    const line = row(24, "日本語/とても長いパス/ファイル名.ts")
    assert.ok(displayWidth(line) <= 24, JSON.stringify(line))
    assert.ok(line.endsWith("+12 −4"), JSON.stringify(line))
  })

  test("malformed input returns an empty row instead of throwing", () => {
    assert.equal(renderColumns({}, Number.NaN), "")
    assert.equal(renderColumns({ prefix: PREFIX }, -4), "")
    const hostile = { prefix: 7, path: null, numerics: "nope" } as unknown as {
      prefix?: string
      path?: string
      numerics?: readonly string[]
    }
    assert.equal(renderColumns(hostile, 20), "")
  })
})

describe("bandWidth", () => {
  test("the terminal width is clamped to the sidebar band", () => {
    assert.equal(bandWidth(200), 44, "a wide terminal does not widen the band")
    assert.equal(bandWidth(80), 44, "the band caps at its documented maximum")
    assert.equal(bandWidth(40), 36, "padding is removed before clamping")
    assert.equal(bandWidth(24), 20)
  })

  test("an unusable width degrades to the documented minimum", () => {
    assert.equal(bandWidth(0), 16)
    assert.equal(bandWidth(12), 16)
    assert.equal(bandWidth(Number.NaN), 16)
    assert.equal(bandWidth(undefined), 16)
    assert.equal(bandWidth(-40), 16)
    assert.equal(bandWidth(Number.POSITIVE_INFINITY), 16)
  })
})

describe("counts survive narrow rows", () => {
  test("counts are kept whole even when the path is gone", () => {
    for (let columns = 9; columns <= 16; columns += 1) {
      const line = row(columns)
      assert.ok(line.includes("+12"), `width=${columns} got=${JSON.stringify(line)}`)
      assert.equal(line.includes("+12…"), false, `width=${columns} mangled the count`)
      assert.ok(displayWidth(line) <= columns, `width=${columns}`)
    }
  })

  test("below the width of the counts the row is a clean truncation", () => {
    for (let columns = 0; columns < 9; columns += 1) {
      const line = row(columns)
      assert.ok(displayWidth(line) <= columns, `width=${columns} got=${JSON.stringify(line)}`)
    }
  })
})

describe("renderSubagentRow", () => {
  const deep = {
    id: "ses_1",
    depth: 3,
    title: "a very long subagent title that cannot fit",
    agent: "build",
    cost: "$0.05",
    status: "run",
  }

  test("status and cost survive a deep row in a narrow band", () => {
    const line = renderSubagentRow(deep, 24)
    assert.ok(line.endsWith("$0.05 run"), JSON.stringify(line))
    assert.ok(displayWidth(line) <= 24, JSON.stringify(line))
  })

  test("indentation is clamped so a deep tree cannot push the row off", () => {
    const line = renderSubagentRow({ ...deep, depth: 40 }, 24)
    assert.ok(displayWidth(line) <= 24, JSON.stringify(line))
    assert.ok(line.includes("$0.05"), JSON.stringify(line))
  })

  test("a shallow row keeps the title and degrades cleanly on bad input", () => {
    const line = renderSubagentRow({ depth: 0, title: "review", agent: "explore", cost: "$0.01", status: "idle" }, 40)
    assert.ok(line.includes("review"), JSON.stringify(line))
    assert.equal(renderSubagentRow(undefined, 24).trim(), "")
    assert.equal(renderSubagentRow(deep, Number.NaN), "")
  })
})
