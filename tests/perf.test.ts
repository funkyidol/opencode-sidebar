import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { buildDiffSummary } from "../src/derive/diff.ts"
import { buildSubagentRows } from "../src/derive/subagents.ts"

// Ceilings are deliberately far above the measured cost (~0.06 ms / ~0.08 ms on
// a 2026 laptop) so the check catches an accidental O(n^2) or per-row allocation
// storm without failing on a loaded machine.
const SUBAGENT_CEILING_MS = 5
const DIFF_CEILING_MS = 8
const RUNS = 50

function median(fn: () => void): number {
  const samples: number[] = []
  for (let index = 0; index < RUNS; index += 1) {
    const started = performance.now()
    fn()
    samples.push(performance.now() - started)
  }
  samples.sort((left, right) => left - right)
  return samples[Math.floor(samples.length / 2)]
}

const subagents = Array.from({ length: 200 }, (_, index) => ({
  id: `ses_${index}`,
  parentID: index % 7 === 0 ? undefined : `ses_${Math.max(0, index - 1)}`,
  title: `subagent ${index}`,
  agent: "reviewer",
  cost: 0.0123,
  startedAt: 1000 + index,
  status: "running" as const,
}))

const files = Array.from({ length: 500 }, (_, index) => ({
  file: `src/deep/path/file-${index}.ts`,
  additions: index % 13,
  deletions: index % 7,
  status: "modified" as const,
}))

describe("derivation cost", () => {
  test("200 subagent rows stay inside the ceiling", () => {
    const measured = median(() => void buildSubagentRows(subagents, { max: 8 }))
    assert.ok(measured < SUBAGENT_CEILING_MS, `subagents median ${measured.toFixed(3)} ms`)
  })

  test("500 diff files stay inside the ceiling", () => {
    const measured = median(() => void buildDiffSummary(files, { max: 6 }))
    assert.ok(measured < DIFF_CEILING_MS, `diff median ${measured.toFixed(3)} ms`)
  })
})
