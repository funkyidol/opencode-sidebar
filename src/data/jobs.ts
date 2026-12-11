/**
 * `data.job.list` -> `SubagentInput` normalisation.
 *
 * `data.job.list(sessionID)` is the primary source for subagent identity,
 * status and description: one call carries the child session id, the agent, the
 * task description, the status and the start time. It is marked *experimental*
 * in `@opencode/plugin`, so nothing here may assume it exists, returns an array,
 * or returns well-formed entries:
 *
 *  - a missing source, a non-array result or a throwing `list` is an empty list,
 *    which the data layer treats as "no job data" and falls back on the session
 *    family (see `createSidebarData`);
 *  - entries whose `kind` is not `"subagent"` are dropped, because a background
 *    job that is not a child session must never become a row;
 *  - entries without a usable non-empty `childSessionID` are dropped, because a
 *    row without an id cannot be rendered, deduplicated or keyed;
 *  - the status vocabulary is the job one (`running`, `completed`, `error`,
 *    `cancelled`); anything else becomes `"idle"`, so an unknown status can
 *    never masquerade as live work. `groupOf` in `derive/subagents.ts` maps
 *    those strings onto the render groups.
 *
 * Wire shape (`@opencode/client` generated types, `JobSubagent`):
 *
 * ```ts
 * { kind: "subagent", childSessionID, agent, description, title?, status,
 *   time: { started, completed? } }
 * ```
 *
 * Every read is defensive: a hostile entry (throwing getter, proxy, wrong type)
 * is skipped instead of throwing out of the data layer. No client, TUI or JSX
 * code is imported, so `node --test` covers this module with fakes only.
 */

import type { SubagentInput } from "../derive/subagents.ts"
import { readField } from "./session.ts"

/** The injected job surface: `data.job` with its experimental `list`. */
export type JobSource = {
  list(id: string): unknown
}

/**
 * A normalised job row. `description` is kept alongside the plain
 * `SubagentInput` fields so callers can use the task text as an action
 * fallback; `buildSubagentRows` ignores the extra field.
 */
export type JobSubagentInput = SubagentInput & {
  description?: string
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Map a job status onto the derived vocabulary.
 *
 * `running` stays active; `completed` is idle; `error` and `cancelled` are kept
 * so `groupOf` can rank them as failures. Unknown, missing or malformed values
 * become `"idle"` — an unrecognised status is never treated as live work.
 */
export function jobStatusOf(value: unknown): string {
  if (value === "running") return "running"
  if (value === "completed") return "completed"
  if (value === "error") return "error"
  if (value === "cancelled") return "cancelled"
  return "idle"
}

/**
 * Flatten one job entry into a `JobSubagentInput`, or `undefined` when it is not
 * a usable subagent. Never throws: a hostile getter reads as absent.
 */
export function toJobInput(
  entry: unknown,
  sessionID: string,
): JobSubagentInput | undefined {
  if (readField(entry, "kind") !== "subagent") return undefined

  const id = text(readField(entry, "childSessionID"))
  if (id === undefined) return undefined

  const description = text(readField(entry, "description"))
  const title = text(readField(entry, "title")) ?? description
  const input: JobSubagentInput = {
    id,
    parentID: sessionID,
    status: jobStatusOf(readField(entry, "status")),
  }
  if (title !== undefined) input.title = title
  if (description !== undefined) input.description = description

  const agent = text(readField(entry, "agent"))
  if (agent !== undefined) input.agent = agent

  const time = readField(entry, "time")
  const started = readField(time, "started")
  if (typeof started === "number" && Number.isFinite(started)) {
    input.startedAt = started
  }
  const completed = readField(time, "completed")
  if (typeof completed === "number" && Number.isFinite(completed)) {
    input.completedAt = completed
  }

  return input
}

/**
 * Normalise a whole `job.list` result.
 *
 * Returns an empty array when the source is absent, the call throws, or the
 * result is not an array — the caller falls back to the session family in all
 * of those cases. Duplicate child ids keep the first entry, mirroring
 * `buildSubagentRows`, so a job list that repeats a child cannot duplicate a
 * row. The routed session is not filtered out by id: the deriver already has no
 * notion of "self", and a job list that reports the routed session as its own
 * child is a host bug the row ordering tolerates.
 */
export function jobSubagentInputs(
  source: JobSource | undefined,
  sessionID: string,
): JobSubagentInput[] {
  if (!source || typeof source.list !== "function") return []

  let raw: unknown
  try {
    raw = source.list(sessionID)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []

  // A proxy can throw on `length` or on an index read; both are treated as
  // "nothing to normalise" rather than an error.
  let length = 0
  try {
    length = raw.length
  } catch {
    return []
  }

  const inputs: JobSubagentInput[] = []
  const seen = new Set<string>()
  for (let index = 0; index < length; index += 1) {
    let entry: unknown
    try {
      entry = raw[index]
    } catch {
      continue
    }
    let input: JobSubagentInput | undefined
    try {
      input = toJobInput(entry, sessionID)
    } catch {
      input = undefined
    }
    if (input === undefined || seen.has(input.id)) continue
    seen.add(input.id)
    inputs.push(input)
  }
  return inputs
}
