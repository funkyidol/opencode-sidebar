/**
 * Current-action derivation.
 *
 * A running subagent is described by the last tool part in its newest
 * assistant message whose state is `running` or `streaming`. This module turns
 * that wire shape into a single short label plus the tool start time, and
 * formats elapsed time against an injected clock. Nothing here touches the
 * client, the TUI or a timer, so it runs unchanged under `node --test`.
 *
 * Every read is defensive: the message list comes from the host as `unknown`
 * and may be a hostile proxy whose getters throw. Malformed input yields
 * `undefined` (or `"0s"` for elapsed) and never throws.
 */

export type ToolPartLike = {
  name?: string
  state?: { status?: string; input?: unknown }
  time?: { created?: number; ran?: number }
}

export type ActionLabel = {
  tool: string
  target: string
  label: string
  startedAt?: number
}

/**
 * Input keys checked for a human-readable target, in precedence order. The
 * first key holding a non-empty string wins; anything else falls through.
 */
const TARGET_KEYS = [
  "filePath",
  "path",
  "command",
  "pattern",
  "description",
  "query",
] as const

const LIVE_STATUSES: readonly string[] = ["running", "streaming"]

/** Read one property from unknown input without ever throwing. */
function read(input: unknown, key: string): unknown {
  if (typeof input !== "object" || input === null) return undefined
  try {
    return (input as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function liveStatus(part: unknown): boolean {
  const status = read(read(part, "state"), "status")
  return typeof status === "string" && LIVE_STATUSES.includes(status)
}

/**
 * First usable target on a tool input.
 *
 * A streaming part carries its input as a raw string, which has no target, so
 * only object inputs are inspected. A shell command is cut at its first
 * newline: the first line is the command, the rest is usually a heredoc.
 */
function targetOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined
  for (const key of TARGET_KEYS) {
    const value = read(input, key)
    if (typeof value !== "string") continue
    const firstLine = key === "command" ? value.split("\n", 1)[0] : value
    const target = nonEmpty(firstLine)
    if (target !== undefined) return target
  }
  return undefined
}

/** `time.ran` when the tool started running, else `time.created`. */
function startedAtOf(part: unknown): number | undefined {
  const time = read(part, "time")
  const ran = finite(read(time, "ran"))
  if (ran !== undefined) return ran
  return finite(read(time, "created"))
}

/**
 * Label one tool part.
 *
 * Returns `undefined` unless the part is live (`running` or `streaming`) and
 * carries a usable tool name. The label is `tool target`, or just the tool name
 * when the input has no usable target.
 */
export function buildActionLabel(
  part: ToolPartLike | undefined,
): ActionLabel | undefined {
  if (!part || typeof part !== "object") return undefined
  if (!liveStatus(part)) return undefined
  const tool = nonEmpty(read(part, "name"))
  if (tool === undefined) return undefined
  const target = targetOf(read(read(part, "state"), "input")) ?? ""
  const label = target.length > 0 ? `${tool} ${target}` : tool
  const startedAt = startedAtOf(part)
  return startedAt === undefined ? { tool, target, label } : { tool, target, label, startedAt }
}

function pickAction(
  messages: readonly unknown[],
): ActionLabel | undefined {
  let newest: unknown
  let newestAt = Number.NEGATIVE_INFINITY
  for (const message of messages) {
    if (!message || typeof message !== "object") continue
    if (read(message, "type") !== "assistant") continue
    const created = finite(read(read(message, "time"), "created"))
    const rank = created === undefined ? Number.NEGATIVE_INFINITY : created
    // Strictly greater, so ties keep the message seen first: deterministic.
    if (newest === undefined || rank > newestAt) {
      newest = message
      newestAt = rank
    }
  }
  if (newest === undefined) return undefined

  const content = read(newest, "content")
  if (!Array.isArray(content)) return undefined
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const part = content[index]
    if (!part || typeof part !== "object") continue
    if (read(part, "type") !== "tool") continue
    if (!liveStatus(part)) continue
    const label = buildActionLabel(part as ToolPartLike)
    if (label !== undefined) return label
  }
  return undefined
}

/**
 * Derive the current action from a child session's raw messages.
 *
 * Picks the newest assistant message by `time.created` (missing timestamps
 * sort last) and scans its `content` array from the end for the last live tool
 * part. Hostile input — non-arrays, throwing getters, missing fields — yields
 * `undefined` rather than an exception.
 */
export function actionFromMessages(
  messages: readonly unknown[],
): ActionLabel | undefined {
  try {
    if (!Array.isArray(messages)) return undefined
    return pickAction(messages)
  } catch {
    return undefined
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/**
 * Format elapsed seconds against an injected clock.
 *
 * - missing, non-finite or future start times clamp to `0s`
 * - under a minute: `42s`
 * - under an hour: `1m 05s` (seconds zero-padded)
 * - otherwise: `1h 02m`
 */
export function formatElapsed(
  startedAt: number | undefined,
  now: number,
): string {
  if (startedAt === undefined) return "0s"
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return "0s"
  // Host timestamps are epoch milliseconds, so the delta is in milliseconds.
  const elapsedMs = now - startedAt
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return "0s"
  const seconds = Math.floor(elapsedMs / 1000)
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)}m ${pad2(seconds % 60)}s`
  }
  return `${Math.floor(seconds / 3600)}h ${pad2(Math.floor((seconds % 3600) / 60))}m`
}

/**
 * Elapsed cell for any subagent row, active or finished.
 *
 * A finished row measures start to completion (a fixed duration); a live one
 * measures start to now. `fallbackStart` covers hosts that report the action's
 * start but not the session's. No start time means no cell at all, rather than a
 * misleading `0s`.
 */
export function rowElapsed(
  input:
    | { startedAt?: number; completedAt?: number; group?: string }
    | undefined,
  fallbackStart: number | undefined,
  now: number,
): string {
  const started =
    typeof input?.startedAt === "number" && Number.isFinite(input.startedAt)
      ? input.startedAt
      : fallbackStart
  if (typeof started !== "number" || !Number.isFinite(started)) return ""

  const active = input?.group === "active"
  // Only a running row advances with the clock. A finished row with no recorded
  // completion shows nothing: a number that keeps growing is a lie.
  const end =
    active
      ? now
      : typeof input?.completedAt === "number" && Number.isFinite(input.completedAt)
        ? input.completedAt
        : Number.NaN
  if (!Number.isFinite(end)) return ""
  return formatElapsed(started, end)
}
