/**
 * Client response normalisation for git and diff data.
 *
 * What `@opencode/client` 2.5.1 actually returns (read from
 * `node_modules/@opencode/client/dist/promise/generated/types.d.ts`):
 *
 *  - `client.vcs.status(input?: { location?: { directory?: string } })`
 *    resolves to `{ location: LocationPublicRef, data: Array<VcsFileStatus> }`
 *    with `VcsFileStatus = { file, additions, deletions,
 *    status: "added" | "deleted" | "modified" }`.
 *  - `client.session.diff(input: { sessionID, from?, to?, context? })` resolves
 *    to `Array<FileDiffInfo>` — the generated type unwraps `{ data: [...] }`
 *    with `["data"]`, so the array is *not* wrapped — with
 *    `FileDiffInfo = { file, patch, additions, deletions, status, more? }`.
 *  - `data.location.vcs.info(location?)` returns `VcsInfo | undefined` with
 *    `VcsInfo = { provider?, branch: { current?, default? } }`.
 *
 * Because the wire shape can change between CLI versions and a plugin must not
 * crash on a surprise, every reader here is tolerant: it accepts a bare array,
 * `{ data: [...] }`, `{ location, data: [...] }`, and `{ data: { data: [...] } }`
 * for lists, and a string, `{ branch }`, `{ branch: { current } }` or
 * `{ data: { branch } }` for the branch. Malformed entries are dropped rather
 * than propagated; a throwing getter degrades that one entry.
 */

import {
  fileCount,
  usablePath,
  type GitFile,
  type GitFileStatus,
} from "../derive/git.ts"

/** Read one property from untrusted input without ever throwing. */
function read(input: unknown, key: string): unknown {
  if (typeof input !== "object" || input === null) return undefined
  try {
    return (input as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

/**
 * Read one entry field deliberately without a local catch, so a host object
 * with a throwing getter makes `normalizeFiles` skip that entry (same set the
 * P02 builders count) instead of quietly counting it as zero.
 */
function readEntry(input: unknown, key: string): unknown {
  if (typeof input !== "object" || input === null) return undefined
  return (input as Record<string, unknown>)[key]
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function statusOf(value: unknown): GitFileStatus | undefined {
  return value === "added" || value === "deleted" || value === "modified"
    ? value
    : undefined
}

/**
 * Extract a list from any of the tolerant envelope shapes.
 * Returns the entries unwrapped, or an empty list for anything else.
 */
export function readList(payload: unknown): readonly unknown[] {
  if (Array.isArray(payload)) return payload
  const data = read(payload, "data")
  if (Array.isArray(data)) return data
  const inner = read(data, "data")
  if (Array.isArray(inner)) return inner
  return []
}

/**
 * Normalise a `vcs.status`, `session.diff` or equivalent payload into the plain
 * `GitFile` list the P02 builders consume.
 *
 * Only entries with an object shape and a usable string `file` survive, which
 * is the same set `buildGitSummary` counts and `buildDiffSummary` renders.
 */
export function normalizeFiles(payload: unknown): GitFile[] {
  const files: GitFile[] = []
  for (const entry of readList(payload)) {
    try {
      if (!entry || typeof entry !== "object") continue
      const file = usablePath(readEntry(entry, "file"))
      if (file === undefined) continue
      const normalized: GitFile = {
        file,
        additions: fileCount(readEntry(entry, "additions")),
        deletions: fileCount(readEntry(entry, "deletions")),
      }
      const status = statusOf(readEntry(entry, "status"))
      if (status !== undefined) normalized.status = status
      files.push(normalized)
    } catch {
      // A hostile entry (e.g. a throwing getter) is skipped, never thrown.
    }
  }
  return files
}

/**
 * Resolve the current branch from `data.location.vcs.info(location)` or an
 * equivalent payload. Returns undefined when no usable branch is present.
 *
 * Only `current` is the checked-out branch. `branch.default` is what the repo
 * would default to when detached, so reporting it as the current branch would
 * mislabel a detached HEAD; a payload carrying only `default` is therefore
 * "unknown" (the summary renders its own placeholder) unless a caller passes an
 * explicit fallback label.
 */
export function normalizeBranch(
  payload: unknown,
  fallback?: string,
): string | undefined {
  const direct = text(payload)
  if (direct !== undefined || typeof payload === "string") return direct

  const branch = read(payload, "branch")
  const fromBranch = text(branch) ?? text(read(branch, "current"))
  if (fromBranch !== undefined) return fromBranch

  // Tolerate `{ data: VcsInfo }` and `{ location, data: { branch } }`.
  const data = read(payload, "data")
  const fromData =
    text(data) ??
    text(read(data, "branch")) ??
    text(read(read(data, "branch"), "current")) ??
    text(read(data, "current"))
  if (fromData !== undefined) return fromData

  return text(fallback)
}
