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
 *  - when even the numeric cells cannot fit, the fixed prefix is dropped next,
 *    so the counts survive a narrow row instead of being clipped to `+12…`
 *  - the last column of the row is always left free, because the sidebar band
 *    pads its content and a row that fills `available` exactly would wrap
 *
 * `bandWidth` converts the renderer's whole-terminal width into the sidebar
 * band width that rows are actually drawn in. `columnBudget` returns the path
 * cell width and the row cap for an available column count; `renderColumns`
 * lays a row out inside that cap. All are pure and width-aware through
 * `./text.ts`, so a CJK or emoji path cannot overflow.
 */

import type { SubagentRow } from "./subagents.ts"
import { displayWidth, truncate } from "./text.ts"

/** One space between the path cell and each numeric cell. */
const GAP = 1

/**
 * One column kept free at the end of every row. The sidebar band adds its own
 * horizontal padding, so a row that uses every column wraps to two visual rows.
 */
const RESERVE = 1

/** Horizontal padding the sidebar band adds around slotted content. */
const BAND_PADDING = 4

/** Narrowest band worth drawing a row in; below this nothing legible fits. */
export const BAND_MIN_WIDTH = 16

/** Widest the sidebar band grows to; a wider terminal does not widen it. */
export const BAND_MAX_WIDTH = 44

/** Two columns of indentation per tree level, matching the subagent section. */
const INDENT_WIDTH = 2

/**
 * Sidebar band width for a whole-terminal width.
 *
 * `context.renderer.width` is the terminal, not the sidebar: at 200 columns the
 * band is still a few dozen columns wide. Rows are therefore budgeted against
 * this, never against `rendererWidth` directly. The band loses `BAND_PADDING`
 * columns of padding and is clamped to `BAND_MIN_WIDTH..BAND_MAX_WIDTH`; an
 * unusable width (non-finite, negative, zero) degrades to the documented
 * minimum rather than to an unbounded row.
 */
export function bandWidth(rendererWidth: unknown): number {
  const width =
    typeof rendererWidth === "number" && Number.isFinite(rendererWidth)
      ? Math.max(0, Math.floor(rendererWidth))
      : 0
  const band = width - BAND_PADDING
  if (band < BAND_MIN_WIDTH) return BAND_MIN_WIDTH
  return Math.min(band, BAND_MAX_WIDTH)
}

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
 * Budget for a row that may use `usable` columns.
 *
 * `numericWidths` are the widths of the numeric cells that must survive. The
 * path cell gets every column left over after the numeric cells and their
 * separating gaps. When the numeric cells alone no longer fit, `path` is 0 and
 * `total` degrades to the space the numeric cells would need on their own,
 * capped at `usable`.
 */
function budgetFor(
  usable: number,
  numericWidths: readonly number[],
): ColumnBudget {
  const numericTotal = numericWidths.reduce((total, value) => total + value, 0)
  // Path cell plus one gap before each numeric cell.
  const fixed = numericTotal + numericWidths.length * GAP
  if (usable > fixed) return { path: usable - fixed, total: usable }
  // The path is gone; numerics are joined by gaps without a leading one.
  const numericRow = numericTotal + Math.max(0, numericWidths.length - 1)
  return { path: 0, total: Math.min(usable, numericRow) }
}

/**
 * Width budget for one row drawn in `available` columns.
 *
 * `available` is the row's full column count (prefix included for the caller's
 * arithmetic) and `numericWidths` are the widths of the numeric cells that must
 * survive. The last column is reserved, so `total` never equals `available`
 * when there is room to reserve it; the path cell gets whatever is left after
 * the numeric cells and their separating gaps. When the numeric cells alone no
 * longer fit, `path` is 0 and `total` degrades to the space the numeric cells
 * would need on their own, capped at the reserved cap.
 */
export function columnBudget(
  available: number,
  numericWidthsInput: readonly number[],
): ColumnBudget {
  return budgetFor(
    Math.max(0, columns(available) - RESERVE),
    numericWidths(numericWidthsInput),
  )
}

/**
 * The trailing numeric cells that fit in `limit` columns, oldest first.
 *
 * Used only when even the joined counts overflow: the last count is kept whole
 * and a leading ellipsis marks what was cut, so a count is never mangled into
 * `+12…`.
 */
function trailing(numerics: readonly string[], limit: number): string {
  const joined = numerics.join(" ")
  if (displayWidth(joined) <= limit) return joined
  if (limit === 0 || numerics.length === 0) return ""
  let kept = ""
  for (let index = numerics.length - 1; index >= 0; index -= 1) {
    const candidate = kept.length === 0 ? numerics[index] : `${numerics[index]} ${kept}`
    if (displayWidth(`…${candidate}`) > limit) break
    kept = candidate
  }
  return kept.length > 0 ? `…${kept}` : truncate(joined, limit)
}

/**
 * Render one row inside `available` columns, leaving the last column free.
 *
 * Numeric cells keep their full width while the path cell shrinks first. When
 * the path is gone, the fixed prefix is dropped before the counts are, so a
 * narrow row reads `+12 −4` rather than `+12…`. A short path is padded to its
 * cell so the numerics stay right-aligned, and the final result is clipped to
 * the cap as a last-resort guarantee, so no row can be wider than the band it is
 * drawn in.
 *
 * Malformed input (non-finite widths, non-string cells) degrades to a shorter
 * row instead of throwing.
 */
export function renderColumns(
  row: ColumnsRow,
  available: number,
): string {
  const width = columns(available)
  const cap = Math.max(0, width - RESERVE)
  if (cap === 0) return ""

  const prefix = typeof row?.prefix === "string" ? row.prefix : ""
  const path = typeof row?.path === "string" ? row.path : ""
  const numerics = Array.isArray(row?.numerics)
    ? row.numerics.filter((value): value is string => typeof value === "string")
    : []

  const prefixWidth = displayWidth(prefix)
  // A prefix wider than the row is all that can be shown.
  if (prefixWidth >= cap) return truncate(prefix, cap)

  const remaining = cap - prefixWidth
  const budget = budgetFor(
    remaining,
    numerics.map((value) => displayWidth(value)),
  )

  if (budget.path === 0) {
    const tail = numerics.length > 0 ? numerics.join(" ") : path
    // Counts first: the prefix is dropped before any count is clipped.
    if (displayWidth(tail) <= remaining) return `${prefix}${tail}`
    if (displayWidth(tail) <= cap) return tail
    return trailing(numerics.length > 0 ? numerics : [path], cap)
  }

  const cell = truncate(path, budget.path)
  const padding = " ".repeat(Math.max(0, budget.path - displayWidth(cell)))
  const body =
    numerics.length > 0
      ? `${cell}${padding} ${numerics.join(" ")}`
      : cell
  return truncate(`${prefix}${body}`, cap)
}

/**
 * One subagent row: depth indentation, agent, then the title as the shrinkable
 * cell and cost and status as protected numeric cells.
 *
 * Routed through `renderColumns` so the same budget rule applies as the git and
 * diff sections: at depth 3 in a 24-column band the status and cost survive and
 * the title is what truncates. The indentation is clamped so a very deep tree
 * cannot push every other cell off the row.
 */
export function renderSubagentRow(
  row: Partial<SubagentRow> | undefined,
  available: number,
): string {
  const cap = Math.max(0, columns(available) - RESERVE)
  const depth =
    typeof row?.depth === "number" && Number.isFinite(row.depth) && row.depth > 0
      ? Math.floor(row.depth)
      : 0
  const indent = " ".repeat(
    Math.min(depth * INDENT_WIDTH, Math.max(0, cap - 12)),
  )
  const agent = typeof row?.agent === "string" ? row.agent : ""
  const title = typeof row?.title === "string" ? row.title : ""
  const cost = typeof row?.cost === "string" ? row.cost : ""
  const status = typeof row?.status === "string" ? row.status : ""
  return renderColumns(
    { prefix: `${indent}${agent} `, path: title, numerics: [cost, status] },
    available,
  )
}
