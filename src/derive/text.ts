/**
 * Single-row width helpers.
 *
 * "Display columns" here are terminal cells, not code points: East Asian
 * Wide/Fullwidth characters, Hangul, CJK ideographs and the common emoji blocks
 * take two cells, combining marks / joiners / variation selectors take zero, and
 * everything else takes one. The range tables below are a pragmatic wcwidth
 * subset — enough for the text this layer derives, without pulling in a Unicode
 * database. There is no ANSI parsing.
 */

const ELLIPSIS = "…"
const ELLIPSIS_WIDTH = 1

type Range = readonly [start: number, end: number]

const inRanges = (codePoint: number, ranges: readonly Range[]): boolean => {
  for (const [start, end] of ranges) {
    if (codePoint >= start && codePoint <= end) return true
  }
  return false
}

/** Combining marks, joiners, zero-width spaces and variation selectors. */
const ZERO_WIDTH: readonly Range[] = [
  [0x0300, 0x036f], // combining diacritical marks
  [0x0483, 0x0489], // Cyrillic combining marks
  [0x0591, 0x05bd], // Hebrew points
  [0x0610, 0x061a], // Arabic marks
  [0x064b, 0x065f], // Arabic marks
  [0x06d6, 0x06dc], // Arabic marks
  [0x0e31, 0x0e31], // Thai vowel
  [0x0e34, 0x0e3a], // Thai vowels/tones
  [0x0e47, 0x0e4e], // Thai marks
  [0x1ab0, 0x1aff], // combining marks extended
  [0x1dc0, 0x1dff], // combining diacritical marks supplement
  [0x200b, 0x200f], // ZWSP, ZWNJ, ZWJ, LRM, RLM
  [0x20d0, 0x20ff], // combining marks for symbols
  [0xfe00, 0xfe0f], // variation selectors
  [0xfe20, 0xfe2f], // combining half marks
  [0xfeff, 0xfeff], // zero-width no-break space (BOM)
  [0xe0100, 0xe01ef], // variation selectors supplement
]

/** East Asian Wide/Fullwidth characters plus the wide emoji blocks. */
const WIDE: readonly Range[] = [
  [0x1100, 0x115f], // Hangul Jamo initial consonants
  [0x231a, 0x231b], // watch, hourglass
  [0x2329, 0x232a], // angle brackets
  [0x23e9, 0x23ec], // media controls
  [0x23f0, 0x23f0], // alarm clock
  [0x23f3, 0x23f3], // hourglass flowing
  [0x25fd, 0x25fe], // small squares
  [0x2614, 0x2615], // umbrella, hot drink
  [0x2648, 0x2653], // zodiac
  [0x267f, 0x267f], // wheelchair
  [0x2693, 0x2693], // anchor
  [0x26a1, 0x26a1], // high voltage
  [0x26aa, 0x26ab], // circles
  [0x26bd, 0x26be], // soccer, baseball
  [0x26c4, 0x26c5], // snowman, sun behind cloud
  [0x26ce, 0x26ce], // ophiuchus
  [0x26d4, 0x26d4], // no entry
  [0x26ea, 0x26ea], // church
  [0x26f2, 0x26f3], // fountain, golf
  [0x26f5, 0x26f5], // sailboat
  [0x26fa, 0x26fa], // tent
  [0x26fd, 0x26fd], // fuel pump
  [0x2705, 0x2705], // check mark
  [0x270a, 0x270b], // fists
  [0x2728, 0x2728], // sparkles
  [0x274c, 0x274c], // cross mark
  [0x274e, 0x274e], // cross mark
  [0x2753, 0x2755], // question/exclamation marks
  [0x2757, 0x2757], // exclamation mark
  [0x2795, 0x2797], // plus/minus/divide
  [0x27b0, 0x27b0], // curly loop
  [0x27bf, 0x27bf], // double curly loop
  [0x2b1b, 0x2b1c], // black squares
  [0x2b50, 0x2b50], // star
  [0x2b55, 0x2b55], // heavy circle
  [0x2e80, 0x303e], // CJK radicals, Kangxi, CJK symbols and punctuation
  [0x3041, 0x33ff], // kana, Bopomofo, Hangul compat, CJK compat
  [0x3400, 0x4dbf], // CJK unified ideographs extension A
  [0x4e00, 0x9fff], // CJK unified ideographs
  [0xa000, 0xa4cf], // Yi syllables
  [0xa960, 0xa97f], // Hangul Jamo extended A
  [0xac00, 0xd7a3], // Hangul syllables
  [0xf900, 0xfaff], // CJK compatibility ideographs
  [0xfe10, 0xfe19], // vertical forms
  [0xfe30, 0xfe6f], // CJK compatibility forms, small form variants
  [0xff00, 0xff60], // fullwidth forms
  [0xffe0, 0xffe6], // fullwidth signs
  [0x16fe0, 0x16fe4], // ideographic symbols and punctuation
  [0x17000, 0x18cd5], // Tangut
  [0x1b000, 0x1b2ff], // kana supplement and extended
  [0x1f004, 0x1f004], // mahjong tile
  [0x1f0cf, 0x1f0cf], // joker
  [0x1f18e, 0x1f18e], // AB button
  [0x1f191, 0x1f19a], // squared symbols
  [0x1f200, 0x1f320], // enclosed ideographs, weather and celebration emoji
  [0x1f32d, 0x1f335], // food emoji
  [0x1f337, 0x1f37c], // plants and food
  [0x1f37e, 0x1f393], // food and celebration
  [0x1f3a0, 0x1f3ca], // places and sports
  [0x1f3cf, 0x1f3d3],
  [0x1f3e0, 0x1f3f0], // buildings
  [0x1f3f4, 0x1f3f4], // waving flag
  [0x1f3f8, 0x1f43e], // sports, animals, faces
  [0x1f440, 0x1f440], // eyes
  [0x1f442, 0x1f4fc], // faces, people, hand gestures
  [0x1f4ff, 0x1f53d], // symbols and objects
  [0x1f54b, 0x1f54e], // celebration
  [0x1f550, 0x1f567], // clocks
  [0x1f57a, 0x1f57a], // dancer
  [0x1f595, 0x1f596], // hand gestures
  [0x1f5a4, 0x1f5a4], // black heart
  [0x1f5fb, 0x1f64f], // places and emoticons
  [0x1f680, 0x1f6c5], // transport and map symbols
  [0x1f6cc, 0x1f6cc], // person in bed
  [0x1f6d0, 0x1f6d2], // symbols
  [0x1f6d5, 0x1f6d7],
  [0x1f6eb, 0x1f6ec], // flight departures/arrivals
  [0x1f6f4, 0x1f6fc], // scooters and transport
  [0x1f7e0, 0x1f7eb], // coloured circles and squares
  [0x1f90c, 0x1f93a], // hands and people
  [0x1f93c, 0x1f945], // sports and people
  [0x1f947, 0x1f9ff], // medals, faces, supplemental symbols
  [0x1fa70, 0x1faff], // symbols and pictographs extended A
  [0x20000, 0x3fffd], // CJK unified ideographs extensions B and beyond
]

function charWidth(codePoint: number): number {
  if (inRanges(codePoint, ZERO_WIDTH)) return 0
  return inRanges(codePoint, WIDE) ? 2 : 1
}

/** Count terminal columns in a plain string. */
export function displayWidth(text: string): number {
  let total = 0
  for (const char of text) total += charWidth(char.codePointAt(0) ?? 0)
  return total
}

/** Append characters until adding one more would exceed `columns`. */
function fitText(text: string, columns: number): string {
  let used = 0
  let out = ""
  for (const char of text) {
    const width = charWidth(char.codePointAt(0) ?? 0)
    if (used + width > columns) break
    out += char
    used += width
  }
  return out
}

/**
 * Fit `text` into `width` terminal columns.
 *
 * - text that already fits is returned unchanged
 * - over-width text loses its tail and gains "…" when there is room for it
 * - a wide character is dropped rather than allowed to overflow, so a result is
 *   never wider than `width`
 * - the ellipsis column is reserved only while something remains to drop; if no
 *   character fits next to it the ellipsis is dropped instead (width 2 with a
 *   two-column emoji yields that emoji, width 1 yields "")
 * - combining marks and joiners stay attached to their base character
 * - width <= 1 gets a plain fit (no ellipsis); non-positive/non-finite widths
 *   return ""
 */
export function truncate(text: string, width: number): string {
  const columns = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  if (columns === 0) return ""
  if (displayWidth(text) <= columns) return text
  if (columns <= ELLIPSIS_WIDTH) return fitText(text, columns)
  const head = fitText(text, columns - ELLIPSIS_WIDTH)
  if (head.length === 0) return fitText(text, columns)
  return `${head}${ELLIPSIS}`
}

/**
 * Wrap `text` into at most `maxLines` lines of `width` columns each.
 *
 * Breaks on the last space that fits so words stay whole, and falls back to a
 * mid-word break when a single token is wider than the line. Only the last line
 * is ellipsized, and only when the text did not fit: a two-line name can use
 * both lines before it is truncated, which is the whole point of the helper.
 *
 * Column-aware through `displayWidth`, so a CJK or emoji name never overflows.
 */
export function wrapColumns(
  text: string,
  width: number,
  maxLines: number,
): string[] {
  const limit =
    typeof width === "number" && Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 0
  const lines =
    typeof maxLines === "number" && Number.isFinite(maxLines)
      ? Math.max(0, Math.floor(maxLines))
      : 0
  const source = typeof text === "string" ? text : ""

  if (limit === 0 || lines === 0) return []
  if (source.length === 0) return [""]

  const out: string[] = []
  let rest = source

  while (rest.length > 0 && out.length < lines) {
    if (displayWidth(rest) <= limit) {
      out.push(rest)
      rest = ""
      break
    }

    // One line left: everything that remains is ellipsized onto it.
    if (out.length === lines - 1) {
      out.push(truncate(rest, limit))
      rest = ""
      break
    }

    let taken = ""
    for (const char of Array.from(rest)) {
      if (displayWidth(`${taken}${char}`) > limit) break
      taken += char
    }

    // No character fits (a wide glyph in a one-column band): consume it so the
    // loop always advances, and draw an empty line for it.
    if (taken.length === 0) {
      const [first = ""] = Array.from(rest)
      out.push("")
      rest = rest.slice(first.length).replace(/^\s+/, "")
      continue
    }

    const space = taken.lastIndexOf(" ")
    const head = space > 0 ? taken.slice(0, space) : taken
    out.push(head)
    rest = rest.slice(head.length).replace(/^\s+/, "")
  }

  return out
}
