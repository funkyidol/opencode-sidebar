/**
 * Footer summary derivation.
 *
 * The footer is one bounded line, so this module has no rendering and no TUI
 * import: derived state in, a single sanitized string out. It never throws —
 * a missing or malformed summary degrades to the documented placeholders — and
 * the result is truncated to the requested width inside the function, so a
 * caller cannot accidentally emit a second row or overflow the band.
 *
 * Format (parts joined by " · "):
 *  - clean tree:    `main · clean`
 *  - dirty tree:    `main · 3 files +12 −4`
 *  - any section error: a leading `! ` so the marker survives truncation
 */

import type { GitSummary } from "./git.ts"
import { truncate } from "./text.ts"

/** Fallback width when the caller supplies no usable one. */
const DEFAULT_WIDTH = 80

/** Rendered when the daemon reports no branch (mirrors `derive/git.ts`). */
const PLACEHOLDER = "–"

const SEPARATOR = " · "

/** Unicode minus, matching the diff columns in P05. */
const MINUS = "−"

/**
 * The slice of `SidebarState` the footer reads. Declared locally so this
 * derivation stays independent of the data layer; `SidebarState` is
 * structurally assignable to it.
 */
export type FooterState = {
  readonly git: GitSummary
  readonly errors?: {
    readonly subagents?: string
    readonly git?: string
    readonly diff?: string
  }
}

/** Non-negative whole count; anything malformed counts as zero. */
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0
  }
  return Math.floor(value)
}

/**
 * Collapse all whitespace (including newlines from a hostile branch name) into
 * single spaces so the footer can never become two rows.
 */
function oneLine(value: unknown): string {
  if (typeof value !== "string") return PLACEHOLDER
  const text = value.replace(/\s+/g, " ").trim()
  return text.length > 0 ? text : PLACEHOLDER
}

function hasError(errors: FooterState["errors"]): boolean {
  if (!errors || typeof errors !== "object") return false
  try {
    return Boolean(errors.subagents || errors.git || errors.diff)
  } catch {
    return false
  }
}

/**
 * Build the one-line footer summary.
 *
 * `width` is measured in terminal columns by `truncate`; a non-finite or
 * non-positive width yields a shorter (possibly empty) line rather than an
 * unbounded one, and an unusable width falls back to `DEFAULT_WIDTH`.
 */
export function buildFooter(state: FooterState, opts: { width: number }): string {
  let git: Partial<GitSummary> | undefined
  let errors: FooterState["errors"]
  try {
    git = state?.git
    errors = state?.errors
  } catch {
    git = undefined
    errors = undefined
  }

  const changed = count(git?.changed)
  const parts = [oneLine(git?.branch)]
  if (changed === 0) {
    parts.push("clean")
  } else {
    const files = `${changed} ${changed === 1 ? "file" : "files"}`
    parts.push(
      `${files} +${count(git?.additions)} ${MINUS}${count(git?.deletions)}`,
    )
  }

  const line = `${hasError(errors) ? "! " : ""}${parts.join(SEPARATOR)}`
  const requested = opts?.width
  const width =
    typeof requested === "number" &&
    Number.isFinite(requested) &&
    requested >= 0
      ? Math.floor(requested)
      : DEFAULT_WIDTH
  return truncate(line, width)
}
