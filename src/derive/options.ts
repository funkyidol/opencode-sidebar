/**
 * Plugin option parsing.
 *
 * The host hands plugin `options` over as `unknown` (JSON from `cli.json`), so
 * every read here is defensive. A hostile value — a proxy whose getters throw,
 * throwing accessors, wrong types, NaN — must never throw and must fall back to
 * the documented defaults.
 *
 * Row-limit rules (documented ceiling):
 *  - a finite integer inside 1..ROW_LIMIT_CEILING is kept as-is
 *  - an integer above the ceiling clamps down to ROW_LIMIT_CEILING
 *  - zero, negative, non-integer, NaN, infinite, or non-number values fall back
 *    to the per-limit default (8 subagent rows, 6 diff files)
 */

export type DiffSource = "working" | "session"

export type SidebarOptions = {
  subagents: boolean
  git: boolean
  diff: boolean
  maxSubagents: number
  maxDiffFiles: number
  diffSource: DiffSource
}

/** Highest accepted row limit. Values above this clamp down to it. */
export const ROW_LIMIT_CEILING = 50

export const DEFAULT_MAX_SUBAGENTS = 8
export const DEFAULT_MAX_DIFF_FILES = 6
export const DEFAULT_DIFF_SOURCE: DiffSource = "working"

export const DEFAULT_OPTIONS: SidebarOptions = Object.freeze({
  subagents: true,
  git: true,
  diff: true,
  maxSubagents: DEFAULT_MAX_SUBAGENTS,
  maxDiffFiles: DEFAULT_MAX_DIFF_FILES,
  diffSource: DEFAULT_DIFF_SOURCE,
})

/** Read one property from unknown input without ever throwing. */
function read(input: unknown, key: string): unknown {
  if (typeof input !== "object" || input === null) return undefined
  try {
    return (input as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function toggle(input: unknown, key: string, fallback: boolean): boolean {
  const value = read(input, key)
  return typeof value === "boolean" ? value : fallback
}

/**
 * Integer row limit in 1..ROW_LIMIT_CEILING.
 * Non-integers (including NaN and infinities) fall back; oversized values
 * clamp to the ceiling; below-range values fall back.
 */
function limit(input: unknown, key: string, fallback: number, ceiling: number): number {
  const value = read(input, key)
  if (typeof value !== "number" || !Number.isInteger(value)) return fallback
  if (value > ceiling) return ceiling
  if (value < 1) return fallback
  return value
}

function diffSource(input: unknown): DiffSource {
  const value = read(input, "diffSource")
  return value === "session" || value === "working" ? value : DEFAULT_DIFF_SOURCE
}

/** Parse untrusted plugin options into a complete, safe option set. */
export function parseOptions(input: unknown): SidebarOptions {
  return {
    subagents: toggle(input, "subagents", DEFAULT_OPTIONS.subagents),
    git: toggle(input, "git", DEFAULT_OPTIONS.git),
    diff: toggle(input, "diff", DEFAULT_OPTIONS.diff),
    maxSubagents: limit(
      input,
      "maxSubagents",
      DEFAULT_MAX_SUBAGENTS,
      ROW_LIMIT_CEILING,
    ),
    maxDiffFiles: limit(
      input,
      "maxDiffFiles",
      DEFAULT_MAX_DIFF_FILES,
      ROW_LIMIT_CEILING,
    ),
    diffSource: diffSource(input),
  }
}
