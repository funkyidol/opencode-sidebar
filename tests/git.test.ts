import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { buildGitSummary } from "../src/derive/git.ts"

describe("buildGitSummary", () => {
  test("undefined inputs produce a clean summary with a dash branch", () => {
    assert.deepEqual(buildGitSummary(undefined, undefined), {
      branch: "–",
      changed: 0,
      additions: 0,
      deletions: 0,
      clean: true,
    })
  })

  test("an empty file list is clean", () => {
    assert.deepEqual(buildGitSummary("main", []), {
      branch: "main",
      changed: 0,
      additions: 0,
      deletions: 0,
      clean: true,
    })
  })

  test("uses the branch text and trims it", () => {
    assert.equal(buildGitSummary("  feature/sidebar  ", []).branch, "feature/sidebar")
  })

  test("falls back to a dash for a blank or missing branch", () => {
    assert.equal(buildGitSummary("", []).branch, "–")
    assert.equal(buildGitSummary("   ", []).branch, "–")
    assert.equal(buildGitSummary(undefined, []).branch, "–")
  })

  test("counts changed files and sums additions and deletions", () => {
    const summary = buildGitSummary("main", [
      { file: "a.ts", additions: 3, deletions: 1 },
      { file: "b.ts", additions: 10, deletions: 4 },
    ])
    assert.deepEqual(summary, {
      branch: "main",
      changed: 2,
      additions: 13,
      deletions: 5,
      clean: false,
    })
  })

  test("treats missing numeric fields as zero", () => {
    const summary = buildGitSummary("main", [
      { file: "a.ts", additions: 2 },
      { file: "b.ts", deletions: 4 },
      { file: "c.ts" },
    ])
    assert.deepEqual([summary.changed, summary.additions, summary.deletions], [
      3, 2, 4,
    ])
  })

  test("ignores negative, fractional and non-finite counts", () => {
    const summary = buildGitSummary("main", [
      { file: "a.ts", additions: -4, deletions: NaN },
      { file: "b.ts", additions: 2.7, deletions: Number.POSITIVE_INFINITY },
    ])
    assert.deepEqual([summary.additions, summary.deletions], [2, 0])
  })

  test("does not mutate the file list", () => {
    const files = [
      { file: "a.ts", additions: 1, deletions: 2 },
      { file: "b.ts", additions: 3, deletions: 4 },
    ]
    buildGitSummary("main", files)
    assert.deepEqual(files, [
      { file: "a.ts", additions: 1, deletions: 2 },
      { file: "b.ts", additions: 3, deletions: 4 },
    ])
  })

  test("ignores entries without a usable file path", () => {
    const summary = buildGitSummary("main", [
      { file: "" },
      { file: "   " },
      { additions: 7, deletions: 3 },
      null,
      42,
      "x",
    ] as never)
    assert.deepEqual(summary, {
      branch: "main",
      changed: 0,
      additions: 0,
      deletions: 0,
      clean: true,
    })
  })

  test("never throws on hostile input", () => {
    assert.deepEqual(buildGitSummary(null as never, null as never), {
      branch: "–",
      changed: 0,
      additions: 0,
      deletions: 0,
      clean: true,
    })
    assert.deepEqual(buildGitSummary("main", [null, 42, "x"] as never), {
      branch: "main",
      changed: 0,
      additions: 0,
      deletions: 0,
      clean: true,
    })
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
      deletions: 4,
    }
    const summary = buildGitSummary("main", [
      throwingFile,
      throwingAdditions,
      null,
      { file: "ok.ts", additions: 2, deletions: 1 },
    ] as never)
    assert.deepEqual(summary, {
      branch: "main",
      changed: 1,
      additions: 2,
      deletions: 1,
      clean: false,
    })
  })
})
