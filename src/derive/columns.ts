/**
 * Single-row width budgeting.
 *
 * A sidebar row is a fixed prefix (a status marker or section label), a flexible
 * path/file cell and one or more numeric cells (`+12`, `−4`) that must never be
 * cut: a diff count that reads `+1…` is worse than a truncated path. So the
 * budget rule is:
 *
 *  - numeric cells keep their full width (plus one gap column each)
 *  - the path cell absorbs the remainder and shrinks first
 *  - when even the numeric cells cannot fit, the path is dropped, and only then
 *    is the row clipped from the right — deterministically, never by throwing
 *
 * `columnBudget` returns the path cell width and the row cap for an available
 * column count; `renderColumns` lays a row out inside that cap. Both are pure
 * and width-aware through `./text.ts`, so a CJK or emoji path cannot overflow.
 */

import { displayWidth, truncate } from "./text.ts"

/** One space between the path cell and each numeric cell. */
const GAP = 1

export type ColumnBudget = {
  /** Width reserved for the path cell; 0 means the path does not fit. */
  readonly path: number
  /** Hard cap for one rendered row; never greater than `available`. */
  readonly total: number
}

export type ColumnsRow = {
  /** Fixed leading cell: a status marker like `M ` or a section label. */
  readonly prefix?: string
  /** The flexible cell, truncated before any numeric cell. */
  readonly path?: string
  /** Numeric cells such as `+12`; kept whole wherever the row can hold them. */
  readonly numerics?: readonly string[]
}

/** Whole, non-negative column count; anything malformed counts as zero. */
function columns(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

/** Whole, non-negative width per numeric cell; malformed entries count as zero. */
function numericWidths(values: readonly number[]): number[] {
  if (!Array.isArray(values)) return []
  return values.map(columns)
}

/**
 * Width budget for one row.
 *
 * `available` is the row's column count and `numericWidths` are the widths of
 * the numeric cells that must survive. The path cell gets every column left
 * over after the numeric cells and their separating gaps. When the numeric
 * cells alone no longer fit, `path` is 0 and `total` degrades to the space the
 * numeric cells would need on their own, capped at `available`; a renderer may
 * then clip from the right but never widen the row.
 */
export function columnBudget(
  available: number,
  numericWidthsInput: readonly number[],
): ColumnBudget {
  const width = columns(available)
  const widths = numericWidths(numericWidthsInput)
  const numericTotal = widths.reduce((total, value) => total + value, 0)
  // Path cell plus one gap before each numeric cell.
  const fixed = numericTotal + widths.length * GAP
  if (width > fixed) return { path: width - fixed, total: width }
  // The path is gone; numerics are joined by gaps without a leading one.
  const numericRow = numericTotal + Math.max(0, widths.length - 1)
  return { path: 0, total: Math.min(width, numericRow) }
}

/**
 * Render one row inside `available` columns.
 *
 * Numeric cells keep their full width while the path cell shrinks first. A
 * short path is padded to its cell so the numerics stay right-aligned, and the
 * final result is clipped to `available` as a last-resort guarantee, so no row
 * can be wider than the band it is drawn in.
 *
 * Malformed input (non-finite widths, non-string cells) degrades to a shorter
 * row instead of throwing.
 */
export function renderColumns(
  row: ColumnsRow,
  available: number,
): string {
  const width = columns(available)
  if (width === 0) return ""

  const prefix = typeof row?.prefix === "string" ? row.prefix : ""
  const path = typeof row?.path === "string" ? row.path : ""
  const numerics = Array.isArray(row?.numerics)
    ? row.numerics.filter((value): value is string => typeof value === "string")
    : []

  const prefixWidth = displayWidth(prefix)
  // A prefix wider than the row is all that can be shown.
  if (prefixWidth >= width) return truncate(prefix, width)

  const budget = columnBudget(
    width - prefixWidth,
    numerics.map((value) => displayWidth(value)),
  )

  if (budget.path === 0) {
    const tail = numerics.length > 0 ? numerics.join(" ") : path
    return truncate(`${prefix}${tail}`, width)
  }

  const cell = truncate(path, budget.path)
  const padding = " ".repeat(Math.max(0, budget.path - displayWidth(cell)))
  const body =
    numerics.length > 0
      ? `${cell}${padding} ${numerics.join(" ")}`
      : cell
  return truncate(`${prefix}${body}`, width)
}
