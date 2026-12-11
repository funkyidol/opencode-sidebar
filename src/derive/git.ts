/**
 * Git summary derivation.
 *
 * A branch string plus the plain file list from `client.vcs.status` becomes a
 * one-line summary. Inputs are untrusted data shapes from the daemon, so
 * missing or malformed numbers count as 0, entries without a usable path are
 * ignored, and this module never throws — even for entries with getters that
 * throw.
 */

export type GitFileStatus = "added" | "deleted" | "modified"

export type GitFile = {
  file: string
  additions?: number
  deletions?: number
  status?: GitFileStatus
}

export type GitSummary = {
  branch: string
  changed: number
  additions: number
  deletions: number
  clean: boolean
}

/** Placeholder rendered when the daemon reports no branch. */
const PLACEHOLDER = "–"

/** Non-negative whole count; anything malformed counts as zero. */
export function fileCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0
  }
  return Math.floor(value)
}

function branchLabel(branch: unknown): string {
  if (typeof branch !== "string") return PLACEHOLDER
  const trimmed = branch.trim()
  return trimmed.length > 0 ? trimmed : PLACEHOLDER
}

/**
 * Trimmed path for an entry that should be summarised, or undefined.
 *
 * Both `buildGitSummary` and `buildDiffSummary` read entries through this, so
 * the counted files and the rendered rows are always the same set.
 */
export function usablePath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Summarise a working tree.
 *
 * `changed` counts exactly the entries with an object shape and a usable string
 * `file` — the same entries the diff summary renders; anything else is ignored.
 * Missing numeric fields are 0; sub-1 and fractional values are floored,
 * negatives and non-finite values are 0. Undefined or non-array input is a clean
 * summary with branch "–". `clean` is true exactly when no files changed.
 */
export function buildGitSummary(
  branch: string | undefined,
  files: readonly GitFile[] | undefined,
): GitSummary {
  const list: readonly GitFile[] = Array.isArray(files) ? files : []
  let changed = 0
  let additions = 0
  let deletions = 0
  for (const entry of list) {
    try {
      if (!entry || typeof entry !== "object") continue
      if (usablePath(entry.file) === undefined) continue
      const added = fileCount(entry.additions)
      const removed = fileCount(entry.deletions)
      changed += 1
      additions += added
      deletions += removed
    } catch {
      // A hostile entry (e.g. a throwing getter) degrades to being skipped.
    }
  }
  return {
    branch: branchLabel(branch),
    changed,
    additions,
    deletions,
    clean: changed === 0,
  }
}
