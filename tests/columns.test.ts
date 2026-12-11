import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  SPINNER_FRAMES,
  bandWidth,
  columnBudget,
  renderColumns,
  renderFileBlock,
  renderSubagentBlock,
  renderSubagentRow,
  spinnerFrame,
} from "../src/derive/columns.ts"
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

describe("spinnerFrame", () => {
  const frames = SPINNER_FRAMES as readonly string[]

  test("frame selection is pure and deterministic for a given tick and index", () => {
    for (const tick of [0, 1, 7, 100]) {
      for (const index of [0, 1, 2, 5]) {
        const first = spinnerFrame(tick, index)
        assert.equal(first, spinnerFrame(tick, index))
        assert.ok(frames.includes(first), `tick=${tick} index=${index} got=${first}`)
      }
    }
    assert.equal(spinnerFrame(0, 0), frames[0])
    assert.equal(spinnerFrame(1, 0), frames[1])
    assert.equal(spinnerFrame(frames.length, 0), frames[0], "the tick wraps")
  })

  test("the index offsets rows so a list does not pulse in lockstep", () => {
    const offsets = [0, 1, 2, 3].map((index) => spinnerFrame(5, index))
    assert.equal(new Set(offsets).size, offsets.length)
    for (const index of [0, 1, 2]) {
      assert.notEqual(spinnerFrame(5, index), spinnerFrame(6, index))
    }
  })

  test("malformed values degrade to a real frame instead of throwing", () => {
    assert.equal(spinnerFrame(Number.NaN, 0), frames[0])
    assert.equal(spinnerFrame(Number.POSITIVE_INFINITY, 0), frames[0])
    assert.equal(spinnerFrame(2, Number.NaN), frames[2])
    assert.equal(spinnerFrame(-1, 0), frames[frames.length - 1])
  })
})

describe("renderSubagentRow active layout", () => {
  const ACTION = "edit src/components/sidebar/very/deeply/nested/component.tsx"
  const ELAPSED = "1m 05s"
  const live = {
    id: "ses_live",
    depth: 3,
    title: "a very long subagent title that cannot possibly fit on one row",
    agent: "build",
    cost: "$0.05",
    status: "run",
    group: "active" as const,
    action: ACTION,
    elapsed: ELAPSED,
  }
  const WIDTHS = [16, 24, 44] as const

  test("the spinner, action and elapsed fit at 16, 24 and 44 columns", () => {
    for (const columns of WIDTHS) {
      const line = renderSubagentRow(live, columns, { tick: 3, index: 0 })
      assert.ok(
        displayWidth(line) <= columns,
        `width=${columns} got=${JSON.stringify(line)}`,
      )
      assert.equal(line.includes("\n"), false, `width=${columns}`)
      assert.ok(line.includes(ELAPSED), `width=${columns} lost elapsed: ${JSON.stringify(line)}`)
      assert.ok(line.includes("$0.05"), `width=${columns} lost cost: ${JSON.stringify(line)}`)
      assert.equal(line, renderSubagentRow(live, columns, { tick: 3, index: 0 }))
    }
  })

  test("a wide row keeps the spinner, the action cell and the elapsed tail", () => {
    const line = renderSubagentRow(live, 44, { tick: 3, index: 0 })
    assert.ok(
      line.includes(spinnerFrame(3, 0)),
      `expected the tick 3 frame: ${JSON.stringify(line)}`,
    )
    assert.ok(line.includes("edit"), `action missing: ${JSON.stringify(line)}`)
    assert.ok(line.endsWith(`${ELAPSED} $0.05 run`), JSON.stringify(line))
    // The title and the action are the cells that give way; the action is cut.
    assert.ok(line.includes("…"), `expected truncation: ${JSON.stringify(line)}`)
  })

  test("the active index picks a different frame for the second live row", () => {
    const first = renderSubagentRow(live, 44, { tick: 0, index: 0 })
    const second = renderSubagentRow(live, 44, { tick: 0, index: 1 })
    assert.ok(first.includes(spinnerFrame(0, 0)), JSON.stringify(first))
    assert.ok(second.includes(spinnerFrame(0, 1)), JSON.stringify(second))
    assert.notEqual(first, second)
  })

  test("a non-active row never carries a spinner", () => {
    const idle = { depth: 1, title: "review", agent: "explore", cost: "$0.01", status: "idle", group: "idle" as const }
    const failed = { ...idle, status: "err", group: "failed" as const }
    for (const row of [idle, failed]) {
      for (const columns of WIDTHS) {
        const line = renderSubagentRow(row, columns, { tick: 5, index: 2 })
        for (const frame of SPINNER_FRAMES) {
          assert.equal(
            line.includes(frame),
            false,
            `width=${columns} leaked the spinner: ${JSON.stringify(line)}`,
          )
        }
        assert.ok(line.includes("$0.01"), `width=${columns} lost cost`)
      }
    }
  })

  test("an active row without an action is still bounded and keeps elapsed", () => {
    const quiet = { ...live, action: "", elapsed: "12s" }
    for (const columns of WIDTHS) {
      const line = renderSubagentRow(quiet, columns, { tick: 1, index: 0 })
      assert.ok(displayWidth(line) <= columns, `width=${columns} got=${JSON.stringify(line)}`)
      assert.ok(line.includes("12s"), `width=${columns} lost elapsed`)
    }
  })
})

describe("renderSubagentBlock", () => {
  const active = {
    id: "ses_active",
    depth: 0,
    title: "Refactoring the auth middleware to handle refresh tokens safely",
    agent: "build",
    cost: "$0.42",
    status: "run",
    group: "active" as const,
    running: true,
    action: "edit src/auth/middleware.ts",
    elapsed: "1m 05s",
    startedAt: 1_000,
  }

  test("an active row is a two-line block with the name first", () => {
    const lines = renderSubagentBlock(active, 44, { tick: 3, index: 0 })
    assert.equal(lines.length, 2, JSON.stringify(lines))
    assert.ok(lines[0].startsWith("⠸ build "), lines[0])
    assert.ok(lines[0].length > 30, `line one should carry the name, got ${JSON.stringify(lines[0])}`)
    assert.ok(lines[1].includes("1m 05s"), lines[1])
    assert.ok(lines[1].includes("edit"), lines[1])
  })

  test("the name uses both lines before it is ellipsized", () => {
    const lines = renderSubagentBlock(active, 44, { tick: 3, index: 0 })
    const single = renderSubagentRow(active, 44, { tick: 3, index: 0 })
    assert.ok(
      lines.join(" ").length > single.length,
      "two lines must show more of the name than one",
    )
    assert.equal(lines[0].includes("…"), false, "line one should not ellipsize")
  })

  test("narrow bands keep the elapsed cell and stay inside the width", () => {
    for (const width of [16, 24, 44]) {
      const lines = renderSubagentBlock(active, width, { tick: 1, index: 0 })
      assert.equal(lines.length, 2, `width=${width}`)
      for (const line of lines) {
        assert.ok(displayWidth(line) <= width, `width=${width} got=${JSON.stringify(line)}`)
      }
      assert.ok(lines[1].includes("1m 05s"), `width=${width} lost elapsed: ${JSON.stringify(lines[1])}`)
    }
  })

  test("idle and failed rows are two-line blocks without a spinner", () => {
    for (const group of ["idle", "failed"] as const) {
      const lines = renderSubagentBlock(
        { ...active, group, running: false, status: group === "idle" ? "done" : "err", elapsed: "2m 10s" },
        44,
      )
      assert.equal(lines.length, 2, group)
      assert.equal(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(lines[0]), false, `${group} must not spin`)
      assert.ok(lines[1].includes("2m 10s"), `${group} should keep elapsed: ${lines[1]}`)
      assert.ok(lines[1].includes("$0.42"), `${group} should keep cost: ${lines[1]}`)
    }
  })

  test("a depth-3 row indents both lines without overflowing", () => {
    const lines = renderSubagentBlock({ ...active, depth: 3 }, 24, { tick: 0, index: 0 })
    assert.equal(lines.length, 2)
    for (const line of lines) assert.ok(displayWidth(line) <= 24, JSON.stringify(line))
    assert.ok(lines[1].startsWith("      "), JSON.stringify(lines[1]))
  })
})

describe("renderFileBlock", () => {
  const longPath = "src/components/sidebar/some/deeply/nested/file-name.ts"

  test("a row that fits stays on one line", () => {
    const lines = renderFileBlock({ prefix: "M ", path: "a.ts", numerics: ["+1", "−2"] }, 44)
    assert.equal(lines.length, 1, JSON.stringify(lines))
    assert.ok(lines[0].endsWith("+1 −2"), lines[0])
  })

  test("a long path wraps and the counts stay on the second line", () => {
    const lines = renderFileBlock({ prefix: "M ", path: longPath, numerics: ["+83", "−1"] }, 24)
    assert.equal(lines.length, 2, JSON.stringify(lines))
    assert.ok(lines[0].startsWith("M "), lines[0])
    assert.ok(lines[1].includes("+83"), `counts lost: ${JSON.stringify(lines)}`)
    assert.ok(lines[1].includes("−1"), `counts lost: ${JSON.stringify(lines)}`)
    for (const line of lines) assert.ok(displayWidth(line) <= 24, JSON.stringify(line))
  })

  test("the path is ellipsized only after both lines are full", () => {
    const lines = renderFileBlock({ prefix: "M ", path: longPath, numerics: ["+83", "−1"] }, 24)
    assert.equal(lines[0].includes("…"), false, `line one should not ellipsize: ${lines[0]}`)
    assert.equal(lines[1].includes("…"), true, `line two should ellipsize: ${lines[1]}`)
  })

  test("a git-style header wraps the same way", () => {
    const lines = renderFileBlock(
      { prefix: "git ", path: "feature/a-very-long-branch-name · 12 files", numerics: ["+264", "−8"] },
      24,
    )
    assert.equal(lines.length, 2, JSON.stringify(lines))
    assert.ok(lines[1].includes("+264"), JSON.stringify(lines))
    for (const line of lines) assert.ok(displayWidth(line) <= 24, JSON.stringify(line))
  })

  test("degenerate widths are deterministic and empty", () => {
    assert.deepEqual(renderFileBlock({ path: longPath }, 0), [])
    assert.deepEqual(renderFileBlock(undefined, 0), [])
    assert.doesNotThrow(() => renderFileBlock({ path: longPath, numerics: ["+1"] }, 4))
  })
})
