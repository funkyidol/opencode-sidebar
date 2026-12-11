import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  normalizeBranch,
  normalizeFiles,
  readList,
} from "../src/data/vcs.ts"

describe("readList", () => {
  test("accepts every tolerated envelope", () => {
    const rows = [{ file: "a.ts" }]
    assert.deepEqual(readList(rows), rows)
    assert.deepEqual(readList({ data: rows }), rows)
    assert.deepEqual(readList({ location: { directory: "/repo" }, data: rows }), rows)
    assert.deepEqual(readList({ data: { data: rows } }), rows)
  })

  test("returns an empty list for anything else", () => {
    assert.deepEqual(readList(undefined), [])
    assert.deepEqual(readList(null), [])
    assert.deepEqual(readList("nope"), [])
    assert.deepEqual(readList({ data: null }), [])
    assert.deepEqual(readList({ data: { rows: [] } }), [])
    assert.deepEqual(
      readList({
        get data(): never {
          throw new Error("boom")
        },
      }),
      [],
    )
  })
})

describe("normalizeFiles", () => {
  test("normalises a vcs.status response", () => {
    const files = normalizeFiles({
      location: { directory: "/repo" },
      data: [
        { file: "src/a.ts", additions: 3, deletions: 1, status: "modified" },
        { file: " src/b.ts ", additions: 0, deletions: 0, status: "added" },
      ],
    })
    assert.deepEqual(files, [
      { file: "src/a.ts", additions: 3, deletions: 1, status: "modified" },
      { file: "src/b.ts", additions: 0, deletions: 0, status: "added" },
    ])
  })

  test("normalises a bare session.diff array and drops unusable entries", () => {
    const files = normalizeFiles([
      { file: "src/a.ts", additions: 2, deletions: 4, status: "deleted", patch: "@@" },
      { file: "   ", additions: 1 },
      { additions: 1, deletions: 1 },
      null,
      "nope",
      { file: 42 },
    ])
    assert.deepEqual(files, [
      { file: "src/a.ts", additions: 2, deletions: 4, status: "deleted" },
    ])
  })

  test("floors fractional counts, zeroes negatives and unknown statuses", () => {
    const files = normalizeFiles({
      data: [
        {
          file: "a.ts",
          additions: 2.9,
          deletions: -4,
          status: "copied",
        },
        { file: "b.ts", additions: Number.NaN, deletions: Number.POSITIVE_INFINITY },
      ],
    })
    assert.deepEqual(files, [
      { file: "a.ts", additions: 2, deletions: 0 },
      { file: "b.ts", additions: 0, deletions: 0 },
    ])
  })

  test("skips entries with a throwing getter instead of throwing", () => {
    const hostile = {
      file: "hostile.ts",
      get additions(): never {
        throw new Error("boom")
      },
    }
    const files = normalizeFiles({
      data: [hostile, { file: "ok.ts", additions: 1, deletions: 2 }],
    })
    assert.deepEqual(files, [{ file: "ok.ts", additions: 1, deletions: 2 }])
  })
})

describe("normalizeBranch", () => {
  test("reads the checked-out branch from VcsInfo and wrapped payloads", () => {
    assert.equal(normalizeBranch({ branch: { current: "main" } }), "main")
    assert.equal(normalizeBranch({ branch: { current: "main", default: "trunk" } }), "main")
    assert.equal(normalizeBranch({ branch: "feature/x" }), "feature/x")
    assert.equal(normalizeBranch("develop"), "develop")
    assert.equal(normalizeBranch({ data: { branch: { current: "wrapped" } } }), "wrapped")
    assert.equal(normalizeBranch({ data: { branch: "flat" } }), "flat")
    assert.equal(normalizeBranch({ data: { current: "direct" } }), "direct")
  })

  test("treats a detached HEAD as unknown instead of reporting the default", () => {
    // Only `default` present: there is no checked-out branch to report.
    assert.equal(normalizeBranch({ branch: { default: "trunk" } }), undefined)
    assert.equal(normalizeBranch({ data: { branch: { default: "trunk" } } }), undefined)
    assert.equal(normalizeBranch({ branch: { default: "" } }), undefined)

    // An explicit fallback label is the only way to render one.
    assert.equal(normalizeBranch({ branch: { default: "trunk" } }, "detached"), "detached")
    assert.equal(normalizeBranch({}, "  detached  "), "detached")
    assert.equal(normalizeBranch({ branch: { current: "main" } }, "detached"), "main")
    assert.equal(normalizeBranch({}, "   "), undefined)
  })

  test("returns undefined when no branch is present", () => {
    assert.equal(normalizeBranch(undefined), undefined)
    assert.equal(normalizeBranch({}), undefined)
    assert.equal(normalizeBranch({ branch: "" }), undefined)
    assert.equal(normalizeBranch({ branch: { current: "   " } }), undefined)
    assert.equal(
      normalizeBranch({
        get branch(): never {
          throw new Error("boom")
        },
      }),
      undefined,
    )
  })
})
