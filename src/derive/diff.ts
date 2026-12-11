/**
 * Diff summary derivation.
 *
 * Takes the same plain file list as the git summary and turns it into at most
 * `max` rows, sorted by total churn (additions + deletions) descending then by
 * path ascending. Only entries with a usable string `file` become rows, which is
 * the same set `buildGitSummary` counts. Rows past the cap are reported through
 * `hiddenCount`; the add/delete totals always cover every accepted file, never
 * just the visible rows. Entries with throwing getters are skipped, never
 * propagated.
 */

import {
  fileCount,
  usablePath,
  type GitFile,
  type GitFileStatus,
} from "./git.ts"
import { ROW_LIMIT_CEILING } from "./options.ts"

export type DiffRow = {
  file: string
  additions: number
  deletions: number
  status: GitFileStatus
}

export type DiffSummary = {
  rows: DiffRow[]
  hiddenCount: number
  additions: number
  deletions: number
}

function statusOf(value: unknown): GitFileStatus {
  return value === "added" || value === "deleted" || value === "modified"
    ? value
    : "modified"
}

function normalizeMax(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return ROW_LIMIT_CEILING
  }
  const floored = Math.floor(value)
  if (floored <= 0) return 0
  return Math.min(floored, ROW_LIMIT_CEILING)
}

/**
 * Summarise a diff.
 *
 * `opts.max` is normalised like the plugin option limits: floored, clamped to
 * the documented ceiling, and zero or negative values yield no rows. Undefined
 * or non-array input yields an empty summary with zero totals.
 */
export function buildDiffSummary(
  files: readonly GitFile[] | undefined,
  opts: { max: number },
): DiffSummary {
  const list: readonly GitFile[] = Array.isArray(files) ? files : []
  const all: DiffRow[] = []
  let additions = 0
  let deletions = 0

  for (const entry of list) {
    let row: DiffRow
    try {
      if (!entry || typeof entry !== "object") continue
      const file = usablePath(entry.file)
      if (file === undefined) continue
      row = {
        file,
        additions: fileCount(entry.additions),
        deletions: fileCount(entry.deletions),
        status: statusOf(entry.status),
      }
    } catch {
      // A hostile entry (e.g. a throwing getter) degrades to being skipped.
      continue
    }
    additions += row.additions
    deletions += row.deletions
    all.push(row)
  }

  all.sort((a, b) => {
    const churnA = a.additions + a.deletions
    const churnB = b.additions + b.deletions
    if (churnA !== churnB) return churnB - churnA
    return a.file < b.file ? -1 : a.file > b.file ? 1 : 0
  })

  const max = normalizeMax(opts?.max)
  const rows = all.slice(0, max)
  return {
    rows,
    hiddenCount: all.length - rows.length,
    additions,
    deletions,
  }
}
