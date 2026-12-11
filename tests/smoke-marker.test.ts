/**
 * Coverage for the smoke-evidence contract added in P04.
 *
 * What is reachable from `node --test` and what is not:
 *  - `src/tui.tsx` and `src/sections/subagents.tsx` import solid-js and use JSX,
 *    so they cannot be loaded by this runner. The demo fixture builder
 *    (`demoRows`/`demoActions`) and the marker wiring therefore cannot be
 *    imported here; they live in files outside this test's import graph.
 *  - Their pure contract is checked where it is actually expressed: the demo
 *    inputs are fed through the real derive helpers (`buildSubagentRows`,
 *    `collapseIdle`, `formatElapsed`, `renderSubagentRow`) that the section
 *    draws with, and the harness script that consumes the marker is read as
 *    text and asserted on.
 *
 * The source-text assertions are deliberately narrow: they pin the strict
 * `"1"` gate on the demo variable (so a live run is inert) and the launch/validate
 * lines `scripts/smoke.sh` needs. They are not a substitute for the smoke run.
 */

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, test } from "node:test"

import { formatElapsed } from "../src/derive/action.ts"
import { isActiveSubagentRow, renderSubagentRow } from "../src/derive/columns.ts"
import { buildSubagentRows, collapseIdle } from "../src/derive/subagents.ts"

const NOW = 1_800_000_000_000

/** The two synthetic inputs the demo fixture renders, with a 65 s offset. */
function demoInputs(now: number) {
  return [
    {
      id: "demo-subagent-active",
      title: "demo subagent",
      agent: "build",
      status: "running",
      startedAt: now - 65_000,
    },
    { id: "demo-subagent-idle", title: "demo idle", agent: "explore", status: "completed" },
  ]
}

describe("demo fixture shape", () => {
  test("one active row is kept and the idle row collapses behind it", () => {
    const { rows } = buildSubagentRows(demoInputs(NOW), { max: 8 })
    const collapsed = collapseIdle(rows, 8)
    const active = collapsed.rows.filter((row) => isActiveSubagentRow(row))
    assert.equal(active.length, 1, "exactly one active row must survive")
    assert.equal(active[0].id, "demo-subagent-active")
    assert.equal(collapsed.rows.length, 1, "idle rows fold away while one is live")
    assert.equal(collapsed.hiddenIdle, 1, "one idle row is hidden behind the summary")
  })

  test("the demo's 65 s offset formats the elapsed cell", () => {
    assert.equal(formatElapsed(NOW - 65_000, NOW), "1m 05s")
  })

  test("the spinner frame changes between the first two ticks", () => {
    const row = {
      id: "demo-subagent-active",
      depth: 0,
      title: "demo subagent",
      status: "run",
      group: "active" as const,
      running: true,
      action: "edit src/demo.ts",
      elapsed: "1m 05s",
    }
    const first = renderSubagentRow(row, 44, { tick: 0, index: 0 })
    const second = renderSubagentRow(row, 44, { tick: 1, index: 0 })
    assert.notEqual(first, second, "tick 1 must draw a different frame than tick 0")
    // Both frames stay inside the band width, so the advance cannot wrap a row.
    for (const line of [first, second]) {
      assert.ok(line.length <= 44 - 1, `line exceeds the reserved band: ${line}`)
    }
  })
})

describe("demo variable is inert unless set to exactly 1", () => {
  const source = readFileSync(
    new URL("../src/sections/subagents.tsx", import.meta.url),
    "utf8",
  )

  test("the gate compares against the literal string 1", () => {
    assert.match(source, /process\.env\.OPENCODE_SIDEBAR_DEMO === "1"/)
  })

  test("the rows are prepended only through that gate", () => {
    // `demoLayoutRows` is the single entry point for synthetic rows.
    assert.match(
      source,
      /function demoLayoutRows\(\)[\s\S]*?demoEnabled\(\) \? demoRows\(\) : \[\]/,
    )
  })
})

describe("smoke harness contract", () => {
  const script = readFileSync(
    new URL("../scripts/smoke.sh", import.meta.url),
    "utf8",
  )

  test("the launched TUI gets the demo variable", () => {
    assert.match(script, /^\s+OPENCODE_SIDEBAR_DEMO=1 \\$/m)
  })

  test("validate requires an active row and an advanced frame", () => {
    assert.match(script, /marker\.active < 1/)
    assert.match(script, /active-rows-not-rendered want>=1 got=/)
    assert.match(script, /marker\.frame < 1/)
    assert.match(script, /spinner-frame-not-advanced want>0 got=/)
  })

  test("the evidence line reports the observed values", () => {
    assert.match(script, /`active=\$\{marker\.active\}`/)
    assert.match(script, /`frame=\$\{marker\.frame\}`/)
  })
})
