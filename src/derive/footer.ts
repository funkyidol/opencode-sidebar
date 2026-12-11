/**
 * Footer summary derivation.
 *
 * The footer is one bounded line, so this module has no rendering and no TUI
 * import: derived state in, a single sanitized string out. It never throws —
 * a missing or malformed summary degrades to the documented placeholders — and
 * the result is truncated to the requested width inside the function, so a
 * caller cannot accidentally emit a second row or overflow the band.
 *
 * Format (parts joined by " · "), derived from whichever sections are enabled:
 *  - git on:        `main · clean` / `main · 3 files +12 −4`
 *  - git off, diff on: `– · 3 files +12 −4` (branch unknown, counts from diff)
 *  - git off, diff off: `–` (nothing about changes is known, so none is claimed)
 *  - any section error: a leading `! ` so the marker survives truncation
 */

import type { DiffSummary } from "./diff.ts"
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
  /** Present when the diff section is enabled; the fallback count source. */
  readonly diff?: DiffSummary
  readonly errors?: {
    readonly subagents?: string
    readonly git?: string
    readonly diff?: string
  }
}

export type FooterOptions = {
  readonly width: number
  /**
   * Whether the git section is enabled. Defaults to true, the P04 behaviour.
   * When false the branch and counts come from the diff summary instead, so the
   * footer cannot claim "clean" while the diff section lists changes.
   */
  readonly git?: boolean
  /** Whether the diff section is enabled. Defaults to false. */
  readonly diff?: boolean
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
 * `opts.width` is measured in terminal columns by `truncate`; a non-finite or
 * non-positive width yields a shorter (possibly empty) line rather than an
 * unbounded one, and an unusable width falls back to `DEFAULT_WIDTH`.
 *
 * `opts.git` / `opts.diff` are the section toggles. The clean/dirty verdict and
 * the file and add/delete totals are taken from git when it is enabled and from
 * the diff summary otherwise; when neither is enabled the footer states only
 * what it knows (the branch placeholder) and never a clean verdict.
 */
export function buildFooter(
  state: FooterState,
  opts: FooterOptions,
): string {
  let git: Partial<GitSummary> | undefined
  let diff: Partial<DiffSummary> | undefined
  let errors: FooterState["errors"]
  try {
    git = state?.git
    diff = state?.diff
    errors = state?.errors
  } catch {
    git = undefined
    diff = undefined
    errors = undefined
  }

  const gitEnabled = opts?.git !== false
  const diffEnabled = opts?.diff === true

  let changed: number
  let additions: number
  let deletions: number
  let known: boolean
  if (gitEnabled) {
    changed = count(git?.changed)
    additions = count(git?.additions)
    deletions = count(git?.deletions)
    // With `diffSource: "session"` the diff section shows the turn's files while
    // `git` describes the working tree, so git can be clean while diff is not.
    // The footer must not then claim "clean" above a diff listing changes.
    if (diffEnabled) {
      const diffChanged = count(diff?.rows?.length) + count(diff?.hiddenCount)
      if (diffChanged > changed) {
        changed = diffChanged
        additions = count(diff?.additions)
        deletions = count(diff?.deletions)
      }
    }
    known = true
  } else if (diffEnabled) {
    // Diff rows are already capped, so the hidden count is part of the total.
    changed = count(diff?.rows?.length) + count(diff?.hiddenCount)
    additions = count(diff?.additions)
    deletions = count(diff?.deletions)
    known = true
  } else {
    changed = 0
    additions = 0
    deletions = 0
    known = false
  }

  const parts = [gitEnabled ? oneLine(git?.branch) : PLACEHOLDER]
  if (known) {
    if (changed === 0) {
      parts.push("clean")
    } else {
      const files = `${changed} ${changed === 1 ? "file" : "files"}`
      parts.push(`${files} +${additions} ${MINUS}${deletions}`)
    }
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
