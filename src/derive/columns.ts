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
import { displayWidth, truncate, wrapColumns } from "./text.ts"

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
 * Braille spinner frames.
 *
 * A frame per active row, offset by that row's position among the active rows,
 * so a list of running subagents does not pulse in lockstep. The component owns
 * the tick; this module only maps a tick onto a frame, which keeps it pure and
 * testable without a renderer.
 */
export const SPINNER_FRAMES = [
  "⠋",
  "⠙",
  "⠹",
  "⠸",
  "⠼",
  "⠴",
  "⠦",
  "⠧",
  "⠇",
  "⠏",
] as const

/**
 * Frame for one tick and one active-row index.
 *
 * `tick` is a monotonic counter owned by the section; `index` is the position of
 * the row among the active rows (0 for the first, 1 for the second, ...).
 * Malformed values degrade to frame 0 instead of throwing, and a negative tick
 * wraps like any other so the result is always a real frame.
 */
export function spinnerFrame(tick: number, index = 0): string {
  const step =
    typeof tick === "number" && Number.isFinite(tick) ? Math.floor(tick) : 0
  const offset =
    typeof index === "number" && Number.isFinite(index) ? Math.floor(index) : 0
  const count = SPINNER_FRAMES.length
  return SPINNER_FRAMES[(((step + offset) % count) + count) % count]
}

/** Row plus the live cells the active layout needs. */
export type SubagentRowView = Partial<SubagentRow> & {
  /** Current action label; only drawn for an active row. */
  readonly action?: string
  /** Pre-formatted elapsed time; only drawn for an active row. */
  readonly elapsed?: string
}

export type SubagentRowOptions = {
  /** Monotonic spinner tick; only read for an active row. */
  readonly tick?: number
  /** Position among the active rows, so spinners do not pulse together. */
  readonly index?: number
}

/**
 * Whether a row is live work.
 *
 * Rows built by the data layer carry `group`; rows from an older snapshot only
 * have `running`, which is treated as active so a legacy row still spins.
 */
export function isActiveSubagentRow(
  row: Partial<SubagentRow> | undefined,
): boolean {
  if (!row || typeof row !== "object") return false
  if (row.group !== undefined) return row.group === "active"
  return row.running === true
}

/** Left-aligned cell padded with spaces to exactly `width` columns. */
function padCell(text: string, width: number): string {
  return `${text}${" ".repeat(Math.max(0, width - displayWidth(text)))}`
}

/**
 * The flexible cell of an active row: title, then action, inside `width`.
 *
 * The title is the row's identity and the action is what it is doing, so the
 * room is split: the action never takes more than half of the usable width and
 * the title gets the rest. Either may be truncated; the result is padded to the
 * cell so the protected numerics stay right-aligned. With no action this is the
 * same single shrinking title cell as a non-active row.
 */
function flexibleCells(title: string, action: string, width: number): string {
  if (width <= 0) return ""
  if (action.length === 0) return padCell(truncate(title, width), width)
  const gap = 1
  const room = Math.max(0, width - gap)
  const actionWidth = Math.min(
    displayWidth(action),
    Math.max(1, Math.floor(room / 2)),
  )
  const titleWidth = Math.max(0, room - actionWidth)
  const head = titleWidth > 0 ? truncate(title, titleWidth) : ""
  const tail = truncate(action, actionWidth)
  return padCell(head.length > 0 ? `${head} ${tail}` : tail, width)
}


/**
 * Two-line block for an active subagent: the name gets a full-width line before
 * anything else competes for room, and the second line carries the rest of the
 * name, the live action and the elapsed time.
 *
 * This is a deliberate change from the single-line row: sharing one line between
 * name, action, elapsed, cost and status truncated the name to a few characters
 * in a 44-column band. Cost and status move to the end of the second line and
 * are dropped whole when they do not fit; the elapsed cell is the last thing
 * clipped, because a stale-looking timer is worse than a short label.
 *
 * Idle and failed rows stay single-line, so the block returns one element for
 * them and two for an active row.
 */
export function renderSubagentBlock(
  row: SubagentRowView | undefined,
  available: number,
  options: SubagentRowOptions = {},
): string[] {
  const width = columns(available)
  const cap = Math.max(0, width - RESERVE)
  if (cap === 0) return []
  if (!isActiveSubagentRow(row)) return [renderSubagentRow(row, available, options)]

  const depth =
    typeof row?.depth === "number" && Number.isFinite(row.depth) && row.depth > 0
      ? Math.floor(row.depth)
      : 0
  const indent = " ".repeat(Math.min(depth * INDENT_WIDTH, Math.max(0, cap - 12)))
  const spinner = `${spinnerFrame(options?.tick ?? 0, options?.index ?? 0)} `
  const agent = typeof row?.agent === "string" ? row.agent : ""
  const title = typeof row?.title === "string" ? row.title : ""
  const action = typeof row?.action === "string" ? row.action : ""
  const elapsed = typeof row?.elapsed === "string" ? row.elapsed : ""
  const cost = typeof row?.cost === "string" ? row.cost : ""
  const status = typeof row?.status === "string" ? row.status : ""

  const prefix = `${indent}${spinner}${agent} `
  const prefixWidth = displayWidth(prefix)
  if (prefixWidth >= cap) return [truncate(prefix, cap)]

  const lineIndent = indent
  const indentWidth = displayWidth(lineIndent)
  const firstRoom = cap - prefixWidth
  const secondRoom = Math.max(0, cap - indentWidth)
  // Both lines share the narrower room so a wrapped name reads evenly.
  const nameLines = wrapColumns(title, Math.min(firstRoom, secondRoom), 2)
  const head = nameLines[0] ?? ""
  const rest = nameLines.length > 1 ? nameLines[1] : ""

  const line1 = truncate(`${prefix}${head}`, cap)

  // Line two shares its room between the name remainder, the action and the
  // elapsed cell. Elapsed is reserved first (it is the live number), the action
  // takes at most half of what is left, and the name keeps the rest: a long name
  // must not starve the action that says what the subagent is doing.
  const elapsedFor = elapsed.length > 0 ? elapsed : ""
  const reserved = displayWidth(elapsedFor) + (elapsedFor.length > 0 ? 1 : 0)
  const shared = Math.max(0, secondRoom - reserved)
  const actionRoom =
    action.length > 0 ? Math.min(displayWidth(action), Math.max(0, Math.floor(shared / 2))) : 0
  const nameRoom = Math.max(0, shared - (actionRoom > 0 ? actionRoom + 1 : 0))

  const cells = [
    nameRoom > 0 ? truncate(rest, nameRoom) : "",
    actionRoom > 0 ? truncate(action, actionRoom) : "",
    elapsedFor,
  ].filter((cell) => cell.length > 0)

  let body = cells.join(" ")

  // Cost and status are all-or-nothing: dropping them beats a clipped number.
  for (const cell of [cost, status]) {
    if (cell.length === 0) continue
    const candidate = body.length > 0 ? `${body} ${cell}` : cell
    if (displayWidth(`${lineIndent}${candidate}`) <= cap) body = candidate
  }

  return [line1, truncate(`${lineIndent}${body}`, cap)]
}

/**
 * One subagent row: depth indentation, agent, then the title as the shrinkable
 * cell and cost and status as protected numeric cells.
 *
 * An active row gains a braille spinner before the agent and, after the title,
 * the current action and elapsed time: `spinner title action elapsed cost
 * status`. Elapsed joins cost and status as a protected numeric; the action and
 * the title are the only cells that shrink, and both are cut inside the column
 * budget, so no row can be wider than the band it is drawn in.
 *
 * Non-active rows keep the exact layout `renderColumns` produced before, and the
 * indentation is clamped so a very deep tree cannot push every other cell off.
 */
export function renderSubagentRow(
  row: SubagentRowView | undefined,
  available: number,
  options: SubagentRowOptions = {},
): string {
  const width = columns(available)
  const cap = Math.max(0, width - RESERVE)
  if (cap === 0) return ""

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

  if (!isActiveSubagentRow(row)) {
    return renderColumns(
      { prefix: `${indent}${agent} `, path: title, numerics: [cost, status] },
      available,
    )
  }

  const spinner = `${spinnerFrame(options?.tick ?? 0, options?.index ?? 0)} `
  const action = typeof row?.action === "string" ? row.action : ""
  const elapsed = typeof row?.elapsed === "string" ? row.elapsed : ""
  const prefix = `${indent}${spinner}${agent} `
  const numerics = elapsed.length > 0 ? [elapsed, cost, status] : [cost, status]

  const prefixWidth = displayWidth(prefix)
  if (prefixWidth >= cap) return truncate(prefix, cap)

  const remaining = cap - prefixWidth
  const budget = budgetFor(
    remaining,
    numerics.map((value) => displayWidth(value)),
  )

  if (budget.path === 0) {
    // The numerics alone do not fit after the prefix: the prefix is dropped
    // before any count is clipped, so the live figures survive a narrow band.
    const joined = numerics.join(" ")
    if (displayWidth(joined) <= remaining) return `${prefix}${joined}`
    if (displayWidth(joined) <= cap) return joined
    // Numeric cells are all-or-nothing at the very narrow end: drop whole cells
    // before clipping one. Status goes first (the spinner already says the row
    // is running), cost next, and elapsed is the last thing standing.
    for (let keep = numerics.length - 1; keep > 0; keep -= 1) {
      const candidate = numerics.slice(0, keep).join(" ")
      if (displayWidth(candidate) <= cap) return candidate
    }
    return trailing(numerics, cap)
  }

  const cell = flexibleCells(title, action, budget.path)
  const body =
    numerics.length > 0 ? `${cell} ${numerics.join(" ")}` : cell
  return truncate(`${prefix}${body}`, cap)
}
