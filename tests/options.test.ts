import assert from "node:assert/strict"
import { describe, test } from "node:test"

import {
  DEFAULT_MAX_DIFF_FILES,
  DEFAULT_MAX_SUBAGENTS,
  DEFAULT_OPTIONS,
  ROW_LIMIT_CEILING,
  parseOptions,
} from "../src/derive/options.ts"

const defaults = {
  subagents: true,
  git: true,
  diff: true,
  maxSubagents: 8,
  maxDiffFiles: 6,
  diffSource: "working",
}

describe("parseOptions", () => {
  test("returns the documented defaults for undefined", () => {
    assert.deepEqual(parseOptions(undefined), defaults)
    assert.deepEqual(DEFAULT_OPTIONS, defaults)
    assert.equal(DEFAULT_MAX_SUBAGENTS, 8)
    assert.equal(DEFAULT_MAX_DIFF_FILES, 6)
  })

  test("returns defaults for non-object input", () => {
    for (const input of [
      null,
      0,
      42,
      "hostile",
      true,
      false,
      Symbol("options"),
      () => ({}),
    ]) {
      assert.deepEqual(parseOptions(input), defaults)
    }
  })

  test("returns a fresh object on every call", () => {
    assert.notEqual(parseOptions(undefined), DEFAULT_OPTIONS)
    assert.notEqual(parseOptions(undefined), parseOptions(undefined))
  })

  test("keeps every section enabled by default", () => {
    const parsed = parseOptions({})
    assert.equal(parsed.subagents, true)
    assert.equal(parsed.git, true)
    assert.equal(parsed.diff, true)
  })

  test("honours partial booleans and leaves the rest on", () => {
    assert.deepEqual(parseOptions({ subagents: false }), {
      ...defaults,
      subagents: false,
    })
    assert.deepEqual(parseOptions({ git: false }), { ...defaults, git: false })
    assert.deepEqual(parseOptions({ diff: false }), { ...defaults, diff: false })
  })

  test("falls back to the default for non-boolean toggles", () => {
    assert.deepEqual(parseOptions({ subagents: "no", git: 0, diff: null }), defaults)
    assert.deepEqual(parseOptions({ subagents: 1, git: "true" }), defaults)
    assert.deepEqual(parseOptions({ subagents: [], git: {}, diff: 1n }), defaults)
  })

  test("always returns booleans for the toggles", () => {
    const parsed = parseOptions({ subagents: "x", git: 1, diff: [] })
    assert.equal(typeof parsed.subagents, "boolean")
    assert.equal(typeof parsed.git, "boolean")
    assert.equal(typeof parsed.diff, "boolean")
    assert.equal(parsed.subagents, true)
  })

  test("maxSubagents zero falls back to the default", () => {
    assert.equal(parseOptions({ maxSubagents: 0 }).maxSubagents, DEFAULT_MAX_SUBAGENTS)
  })

  test("maxSubagents negative falls back to the default", () => {
    assert.equal(parseOptions({ maxSubagents: -3 }).maxSubagents, DEFAULT_MAX_SUBAGENTS)
  })

  test("maxSubagents non-integer falls back to the default", () => {
    assert.equal(parseOptions({ maxSubagents: 2.5 }).maxSubagents, DEFAULT_MAX_SUBAGENTS)
    assert.equal(parseOptions({ maxSubagents: 4.999 }).maxSubagents, DEFAULT_MAX_SUBAGENTS)
  })

  test("maxSubagents NaN falls back to the default", () => {
    assert.equal(parseOptions({ maxSubagents: NaN }).maxSubagents, DEFAULT_MAX_SUBAGENTS)
  })

  test("maxSubagents infinity falls back to the default", () => {
    assert.equal(
      parseOptions({ maxSubagents: Number.POSITIVE_INFINITY }).maxSubagents,
      DEFAULT_MAX_SUBAGENTS,
    )
  })

  test("maxSubagents oversized clamps to the ceiling", () => {
    assert.equal(ROW_LIMIT_CEILING, 50)
    assert.equal(parseOptions({ maxSubagents: 51 }).maxSubagents, ROW_LIMIT_CEILING)
    assert.equal(parseOptions({ maxSubagents: 9999 }).maxSubagents, ROW_LIMIT_CEILING)
  })

  test("maxSubagents honours in-range integers", () => {
    assert.equal(parseOptions({ maxSubagents: 1 }).maxSubagents, 1)
    assert.equal(parseOptions({ maxSubagents: 7 }).maxSubagents, 7)
    assert.equal(parseOptions({ maxSubagents: 50 }).maxSubagents, 50)
  })

  test("maxSubagents non-number falls back to the default", () => {
    for (const value of ["4", null, undefined, {}, [], true]) {
      assert.equal(
        parseOptions({ maxSubagents: value }).maxSubagents,
        DEFAULT_MAX_SUBAGENTS,
      )
    }
  })

  test("maxDiffFiles follows the same clamps", () => {
    assert.equal(parseOptions({ maxDiffFiles: 0 }).maxDiffFiles, DEFAULT_MAX_DIFF_FILES)
    assert.equal(parseOptions({ maxDiffFiles: -1 }).maxDiffFiles, DEFAULT_MAX_DIFF_FILES)
    assert.equal(parseOptions({ maxDiffFiles: 1.5 }).maxDiffFiles, DEFAULT_MAX_DIFF_FILES)
    assert.equal(parseOptions({ maxDiffFiles: NaN }).maxDiffFiles, DEFAULT_MAX_DIFF_FILES)
    assert.equal(parseOptions({ maxDiffFiles: 500 }).maxDiffFiles, ROW_LIMIT_CEILING)
    assert.equal(parseOptions({ maxDiffFiles: 1 }).maxDiffFiles, 1)
    assert.equal(parseOptions({ maxDiffFiles: 50 }).maxDiffFiles, 50)
  })

  test("limits always come back as integers inside 1..50", () => {
    const junk = [
      "",
      "12",
      -1,
      0,
      0.5,
      1.5,
      NaN,
      -Infinity,
      Infinity,
      1e9,
      null,
      undefined,
      {},
      [],
      () => 3,
    ]
    for (const value of junk) {
      const parsed = parseOptions({ maxSubagents: value, maxDiffFiles: value })
      assert.ok(Number.isInteger(parsed.maxSubagents))
      assert.ok(Number.isInteger(parsed.maxDiffFiles))
      assert.ok(parsed.maxSubagents >= 1 && parsed.maxSubagents <= ROW_LIMIT_CEILING)
      assert.ok(parsed.maxDiffFiles >= 1 && parsed.maxDiffFiles <= ROW_LIMIT_CEILING)
    }
  })

  test("honours diffSource working and session", () => {
    assert.equal(parseOptions({ diffSource: "session" }).diffSource, "session")
    assert.equal(parseOptions({ diffSource: "working" }).diffSource, "working")
  })

  test("falls back to working for unknown diffSource values", () => {
    for (const value of ["turn", "WORKING", 1, null, undefined, {}]) {
      assert.equal(parseOptions({ diffSource: value }).diffSource, "working")
    }
  })

  test("survives a proxy whose getters throw", () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error("boom")
        },
        has() {
          throw new Error("boom")
        },
        getOwnPropertyDescriptor() {
          throw new Error("boom")
        },
      },
    )
    assert.deepEqual(parseOptions(hostile), defaults)
  })

  test("survives throwing accessors", () => {
    const hostile: Record<string, unknown> = {}
    for (const key of [
      "subagents",
      "git",
      "diff",
      "maxSubagents",
      "maxDiffFiles",
      "diffSource",
    ]) {
      Object.defineProperty(hostile, key, {
        enumerable: true,
        get() {
          throw new Error(`boom ${key}`)
        },
      })
    }
    assert.deepEqual(parseOptions(hostile), defaults)
  })

  test("ignores unknown keys", () => {
    assert.deepEqual(parseOptions({ theme: "dark", nested: { diff: false } }), defaults)
  })
})
