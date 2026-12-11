import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { displayWidth, truncate, wrapColumns } from "../src/derive/text.ts"

describe("displayWidth", () => {
  test("counts an empty string as zero", () => {
    assert.equal(displayWidth(""), 0)
  })

  test("counts ascii by character", () => {
    assert.equal(displayWidth("abc"), 3)
    assert.equal(displayWidth("hello world"), 11)
  })

  test("counts accented latin letters as one column", () => {
    assert.equal(displayWidth("héllo"), 5)
  })

  test("counts wide CJK and emoji as two columns", () => {
    assert.equal(displayWidth("日本語"), 6)
    assert.equal(displayWidth("日本語です"), 10)
    assert.equal(displayWidth("🚀"), 2)
    assert.equal(displayWidth("a🚀b"), 4)
    assert.equal(displayWidth("ＡＢ"), 4)
  })

  test("counts combining marks, joiners and selectors as zero columns", () => {
    assert.equal(displayWidth("e\u0301"), 1)
    assert.equal(displayWidth("a\u0301\u0302\u0303"), 1)
    assert.equal(displayWidth("👩\u200d💻"), 4)
    assert.equal(displayWidth("❤\ufe0f"), 1)
    assert.equal(displayWidth("a\u200bb"), 2)
  })
})

describe("truncate", () => {
  test("keeps text that fits exactly", () => {
    assert.equal(truncate("hello", 5), "hello")
    assert.equal(truncate("hi", 10), "hi")
  })

  test("keeps the empty string at any width", () => {
    assert.equal(truncate("", 0), "")
    assert.equal(truncate("", 3), "")
    assert.equal(truncate("", 40), "")
  })

  test("truncates over-width text with an ellipsis", () => {
    assert.equal(truncate("hello", 4), "hel…")
    assert.equal(truncate("hello", 3), "he…")
    assert.equal(displayWidth(truncate("hello", 3)), 3)
  })

  test("adds the ellipsis when width leaves room at two", () => {
    assert.equal(truncate("hello", 2), "h…")
    assert.equal(displayWidth(truncate("hello", 2)), 2)
  })

  test("uses a plain slice when width is one (below the ellipsis)", () => {
    assert.equal(truncate("hello", 1), "h")
    assert.equal(displayWidth(truncate("hello", 1)), 1)
  })

  test("returns nothing for non-positive and non-finite widths", () => {
    assert.equal(truncate("hello", 0), "")
    assert.equal(truncate("hello", -2), "")
    assert.equal(truncate("hello", NaN), "")
    assert.equal(truncate("hello", Number.NEGATIVE_INFINITY), "")
  })

  test("truncates accented latin text by column, not code point", () => {
    assert.equal(truncate("héllo", 3), "hé…")
    assert.equal(displayWidth(truncate("héllo", 3)), 3)
  })

  test("drops a wide character instead of overflowing", () => {
    assert.equal(truncate("日本語です", 3), "日…")
    assert.ok(displayWidth(truncate("日本語です", 3)) <= 3)
    assert.ok(displayWidth(truncate("日本語です", 4)) <= 4)
    assert.equal(truncate("日本語です", 5), "日本…")
    assert.equal(displayWidth(truncate("日本語です", 5)), 5)
  })

  test("drops the ellipsis when nothing fits next to it", () => {
    assert.equal(truncate("🚀🚀", 1), "")
    assert.equal(truncate("🚀🚀", 2), "🚀")
    assert.equal(truncate("🚀🚀🚀", 2), "🚀")
    assert.equal(displayWidth(truncate("🚀🚀🚀", 2)), 2)
    assert.equal(truncate("🚀🚀🚀", 4), "🚀…")
  })

  test("keeps a combining mark attached to its base character", () => {
    assert.equal(truncate("e\u0301xyz", 1), "e\u0301")
    assert.equal(displayWidth(truncate("e\u0301xyz", 1)), 1)
    assert.equal(truncate("e\u0301xyz", 2), "e\u0301…")
    assert.equal(displayWidth(truncate("e\u0301xyz", 2)), 2)
  })

  test("never returns anything wider than the requested width", () => {
    const samples = [
      "",
      "a",
      "hello",
      "héllo",
      "日本語です",
      "🚀🚀🚀",
      "mixé🚀 text",
      "e\u0301xyz",
      "👩\u200d💻 ok",
      "ＡＢＣ",
    ]
    for (const sample of samples) {
      for (let width = 0; width <= 14; width += 1) {
        const result = truncate(sample, width)
        assert.ok(
          displayWidth(result) <= width,
          `truncate(${JSON.stringify(sample)}, ${width}) = ${JSON.stringify(result)}`,
        )
      }
    }
  })
})

describe("wrapColumns", () => {
  test("text that fits stays on one line", () => {
    assert.deepEqual(wrapColumns("alpha beta", 20, 2), ["alpha beta"])
    assert.deepEqual(wrapColumns("", 20, 2), [""])
  })

  test("breaks on a space before it breaks a word", () => {
    assert.deepEqual(wrapColumns("alpha beta gamma delta", 12, 2), [
      "alpha beta",
      "gamma delta",
    ])
  })

  test("only the last line is ellipsized when the text does not fit", () => {
    const lines = wrapColumns("alpha beta gamma delta epsilon", 12, 2)
    assert.equal(lines.length, 2)
    assert.equal(lines[0].includes("…"), false, lines[0])
    assert.ok(lines[1].endsWith("…"), lines[1])
    for (const line of lines) assert.ok(displayWidth(line) <= 12, line)
  })

  test("a token wider than the line breaks mid-word", () => {
    const lines = wrapColumns("abcdefghij", 4, 2)
    assert.deepEqual(lines, ["abcd", "efg…"])
  })

  test("wide characters are measured in columns", () => {
    const lines = wrapColumns("日本語です", 4, 2)
    assert.equal(lines.length, 2)
    for (const line of lines) assert.ok(displayWidth(line) <= 4, JSON.stringify(line))
    assert.equal(lines[0], "日本")
  })

  test("degenerate widths are deterministic", () => {
    assert.deepEqual(wrapColumns("abc", 0, 2), [])
    assert.deepEqual(wrapColumns("abc", 10, 0), [])
    assert.deepEqual(wrapColumns("abc", 1, 2), ["a", "b"])
    // A wide glyph cannot fit a one-column band, but the loop must still advance.
    assert.deepEqual(wrapColumns("日本", 1, 2), ["", ""])
  })
})
