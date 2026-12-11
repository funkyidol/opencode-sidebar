import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { buildDiffSummary } from "../src/derive/diff.ts"
import { buildGitSummary } from "../src/derive/git.ts"

const wide = { max: 6 }

describe("buildDiffSummary", () => {
  test("undefined or non-array input yields an empty summary", () => {
    const empty = { rows: [], hiddenCount: 0, additions: 0, deletions: 0 }
    assert.deepEqual(buildDiffSummary(undefined, wide), empty)
    assert.deepEqual(buildDiffSummary(null as never, wide), empty)
  })

  test("returns one row per file with a default modified status", () => {
    const summary = buildDiffSummary(
      [{ file: "src/a.ts", additions: 2, deletions: 1 }],
      wide,
    )
    assert.deepEqual(summary, {
      rows: [
        { file: "src/a.ts", additions: 2, deletions: 1, status: "modified" },
      ],
      hiddenCount: 0,
      additions: 2,
      deletions: 1,
    })
  })

  test("preserves statuses and tolerates missing numbers", () => {
    const summary = buildDiffSummary(
      [
        { file: "added.ts", additions: 3, status: "added" },
        { file: "deleted.ts", deletions: 4, status: "deleted" },
      ],
      wide,
    )
    const byFile = Object.fromEntries(summary.rows.map((row) => [row.file, row]))
    assert.deepEqual(byFile["added.ts"], {
      file: "added.ts",
      additions: 3,
      deletions: 0,
      status: "added",
    })
    assert.deepEqual(byFile["deleted.ts"], {
      file: "deleted.ts",
      additions: 0,
      deletions: 4,
      status: "deleted",
    })
    assert.deepEqual([summary.additions, summary.deletions], [3, 4])
  })

  test("sorts by total churn descending then path ascending", () => {
    const summary = buildDiffSummary(
      [
        { file: "low", additions: 1 },
        { file: "tie-b", additions: 2 },
        { file: "tie-a", additions: 2 },
        { file: "high", additions: 3, deletions: 3 },
      ],
      wide,
    )
    assert.deepEqual(
      summary.rows.map((row) => row.file),
      ["high", "tie-a", "tie-b", "low"],
    )
  })

  test("caps rows at max and reports the hidden count", () => {
    const files = Array.from({ length: 5 }, (_value, index) => ({
      file: `f${index}`,
      additions: index + 1,
    }))
    const summary = buildDiffSummary(files, { max: 2 })
    assert.equal(summary.rows.length, 2)
    assert.equal(summary.hiddenCount, 3)
    assert.deepEqual(
      summary.rows.map((row) => row.file),
      ["f4", "f3"],
    )
  })

  test("totals cover every file, not only the visible rows", () => {
    const summary = buildDiffSummary(
      [
        { file: "a", additions: 5, deletions: 1 },
        { file: "b", additions: 2, deletions: 3 },
      ],
      { max: 1 },
    )
    assert.deepEqual(
      [summary.rows.length, summary.hiddenCount, summary.additions, summary.deletions],
      [1, 1, 7, 4],
    )
  })

  test("max zero reports every file as hidden and keeps totals", () => {
    const summary = buildDiffSummary(
      [
        { file: "a", additions: 1, deletions: 1 },
        { file: "b", additions: 2, deletions: 2 },
        { file: "c", additions: 3, deletions: 3 },
      ],
      { max: 0 },
    )
    assert.deepEqual(
      [summary.rows.length, summary.hiddenCount, summary.additions, summary.deletions],
      [0, 3, 6, 6],
    )
  })

  test("a max larger than the input hides nothing", () => {
    const summary = buildDiffSummary([{ file: "a", additions: 1 }], { max: 50 })
    assert.deepEqual([summary.rows.length, summary.hiddenCount], [1, 0])
  })

  test("normalises odd max values defensively", () => {
    const files = [
      { file: "a", additions: 1 },
      { file: "b", additions: 2 },
    ]
    assert.equal(buildDiffSummary(files, { max: 1.9 }).rows.length, 1)
    assert.equal(buildDiffSummary(files, { max: -2 }).rows.length, 0)
    assert.equal(buildDiffSummary(files, { max: 0 }).rows.length, 0)
    // NaN, infinities and oversized values clamp to the documented ceiling.
    assert.equal(buildDiffSummary(files, { max: NaN }).rows.length, 2)
    assert.equal(
      buildDiffSummary(files, { max: Number.POSITIVE_INFINITY }).rows.length,
      2,
    )
    assert.equal(
      buildDiffSummary(files, { max: Number.NEGATIVE_INFINITY }).rows.length,
      2,
    )
    assert.equal(buildDiffSummary(files, { max: 9999 }).rows.length, 2)
  })

  test("counts exactly the entries the git summary counts", () => {
    const files = [
      { file: "a.ts", additions: 2, deletions: 1 },
      { file: "" },
      { file: "   ", additions: 9 },
      { additions: 4 },
      null,
      42,
    ] as never
    const diff = buildDiffSummary(files, wide)
    const git = buildGitSummary("main", files)
    assert.equal(git.changed, diff.rows.length)
    assert.deepEqual([git.additions, git.deletions], [
      diff.additions,
      diff.deletions,
    ])
    assert.equal(git.changed, 1)
  })

  test("skips entries whose getters throw instead of propagating", () => {
    const throwingFile = {
      get file(): string {
        throw new Error("hostile file getter")
      },
      additions: 5,
    }
    const throwingAdditions = {
      file: "bad.ts",
      get additions(): number {
        throw new Error("hostile additions getter")
      },
    }
    const summary = buildDiffSummary(
      [
        throwingFile,
        throwingAdditions,
        { file: "ok.ts", additions: 2, deletions: 1 },
      ] as never,
      wide,
    )
    assert.deepEqual(
      summary.rows.map((row) => row.file),
      ["ok.ts"],
    )
    assert.deepEqual([summary.additions, summary.deletions], [2, 1])
    assert.equal(summary.hiddenCount, 0)
  })

  test("does not mutate or reorder the input array", () => {
    const files = [
      { file: "small", additions: 1 },
      { file: "large", additions: 9 },
    ]
    buildDiffSummary(files, wide)
    assert.deepEqual(
      files.map((file) => file.file),
      ["small", "large"],
    )
  })

  test("never throws on hostile entries", () => {
    const summary = buildDiffSummary(
      [null, 42, { file: "ok.ts", additions: 1 }] as never,
      wide,
    )
    assert.deepEqual(
      summary.rows.map((row) => row.file),
      ["ok.ts"],
    )
    assert.equal(summary.hiddenCount, 0)
    assert.equal(summary.additions, 1)
  })
})
