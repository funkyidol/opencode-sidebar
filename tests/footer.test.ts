import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { buildFooter } from "../src/derive/footer.ts"
import { buildGitSummary } from "../src/derive/git.ts"
import { displayWidth } from "../src/derive/text.ts"

const width = 120

function footer(
  branch: string | undefined,
  files: Array<{ file: string; additions?: number; deletions?: number }>,
  errors?: { subagents?: string; git?: string; diff?: string },
): string {
  return buildFooter(
    { git: buildGitSummary(branch, files), errors },
    { width },
  )
}

describe("buildFooter", () => {
  test("a clean tree is branch plus clean", () => {
    assert.equal(footer("main", []), "main · clean")
  })

  test("a dirty tree reports files and add/delete totals", () => {
    const line = footer("feature/sidebar", [
      { file: "a.ts", additions: 10, deletions: 2 },
      { file: "b.tsx", additions: 2, deletions: 1 },
    ])
    assert.equal(line, "feature/sidebar · 2 files +12 −3")
  })

  test("a single changed file is singular", () => {
    assert.equal(
      footer("main", [{ file: "a.ts", additions: 1, deletions: 0 }]),
      "main · 1 file +1 −0",
    )
  })

  test("an unknown branch falls back to the dash placeholder", () => {
    assert.equal(footer(undefined, []), "– · clean")
    assert.equal(footer("   ", []), "– · clean")
  })

  test("any section error adds a leading marker, even on a clean tree", () => {
    assert.equal(footer("main", [], { subagents: "boom" }), "! main · clean")
    assert.equal(footer("main", [], { git: "boom" }), "! main · clean")
    assert.equal(footer("main", [], { diff: "boom" }), "! main · clean")
  })

  test("an empty errors object adds no marker", () => {
    assert.equal(footer("main", [], {}), "main · clean")
    assert.equal(footer("main", [], { subagents: "" }), "main · clean")
  })

  test("the error marker survives truncation at the documented widths", () => {
    const line = buildFooter(
      { git: buildGitSummary("main", []), errors: { git: "boom" } },
      { width: 6 },
    )
    assert.equal(line.startsWith("! "), true)
    assert.ok(displayWidth(line) <= 6)
  })

  test("a multi-line branch is collapsed to one row", () => {
    const line = buildFooter(
      { git: buildGitSummary("feature\nbroken\tname", []) },
      { width },
    )
    assert.equal(line, "feature broken name · clean")
    assert.equal(line.includes("\n"), false)
    assert.equal(line.includes("\t"), false)
  })

  test("a long branch is truncated to the requested width", () => {
    const branch = "feature/" + "x".repeat(200)
    const line = buildFooter({ git: buildGitSummary(branch, []) }, { width: 40 })
    assert.ok(displayWidth(line) <= 40)
    assert.equal(line.endsWith("…"), true)
    assert.equal(
      buildFooter({ git: buildGitSummary("feature/" + "x".repeat(200), []) }, { width: 40 }),
      line,
    )
  })

  test("narrow widths never overflow and never span rows", () => {
    for (let columns = 1; columns <= 24; columns += 1) {
      const line = buildFooter(
        {
          git: buildGitSummary("feature/sidebar", [
            { file: "a.ts", additions: 10, deletions: 2 },
          ]),
          errors: { diff: "boom" },
        },
        { width: columns },
      )
      assert.ok(
        displayWidth(line) <= columns,
        `width=${columns} got=${JSON.stringify(line)}`,
      )
      assert.equal(line.includes("\n"), false)
    }
  })

  test("width zero yields an empty line", () => {
    assert.equal(
      buildFooter({ git: buildGitSummary("main", []) }, { width: 0 }),
      "",
    )
  })

  test("a non-finite width falls back instead of overflowing", () => {
    const line = buildFooter(
      { git: buildGitSummary("main", []) },
      { width: Number.NaN },
    )
    assert.equal(line, "main · clean")
  })

  test("missing or malformed state degrades to a clean placeholder", () => {
    const malformed = undefined as unknown as { git: never }
    assert.equal(buildFooter(malformed, { width }), "– · clean")
  })
})
