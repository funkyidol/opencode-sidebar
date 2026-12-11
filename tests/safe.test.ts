import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { errorLine, safeRender } from "../src/sections/safe.ts"

describe("errorLine", () => {
  test("names the section and stays inside the width", () => {
    const line = errorLine("git", new Error("timeout"), 40)
    assert.ok(line.startsWith("! git: "), line)
    assert.ok(line.length <= 40, line)
  })

  test("degrades on hostile input instead of throwing", () => {
    assert.equal(errorLine("diff", undefined, 0), "")
    assert.equal(errorLine("diff", 42, 30).includes("failed"), true)
    const hostile = {
      get message(): string {
        throw new Error("boom")
      },
    }
    assert.doesNotThrow(() => errorLine("diff", hostile, 20))
  })
})

describe("safeRender", () => {
  test("returns the rendered value when nothing throws", () => {
    assert.equal(safeRender(() => "rows", () => "error"), "rows")
  })

  test("a throwing render yields the error row, not a crash", () => {
    const line = safeRender<string>(
      () => {
        throw new Error("derive failed")
      },
      (error) => errorLine("subagents", error, 30),
    )
    assert.ok(line.includes("! subagents: derive failed"), line)
  })

  test("a throwing error handler cannot escape either", () => {
    const line = safeRender<string>(
      () => {
        throw new Error("first")
      },
      () => {
        throw new Error("second")
      },
      "diff",
      30,
    )
    assert.ok(line.includes("diff"), line)
  })
})
