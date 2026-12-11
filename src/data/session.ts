/**
 * Session data -> `SubagentInput` mapping.
 *
 * Everything the daemon gives us is untrusted: `get` may return undefined, a
 * getter may throw, and `agent` / `model` may be an id string or an object.
 * This module flattens all of that into the plain inputs `buildSubagentRows`
 * expects and never throws. No client, TUI or JSX code is imported here, so
 * `node --test` covers it with fakes only.
 *
 * Status vocabulary (`@opencode/client` 2.5.1):
 *  - `data.session.status(id)` returns the *per-session* value,
 *    `"idle" | "running"` (tolerated here as `{ type: "running" }` too).
 *  - `GET /api/session/active` returns a *map*,
 *    `{ [sessionID]: { type: "running" } }`.
 *
 * Only the per-session value is understood. A whole map passed in is not a
 * status for one session, so `{[id]: { type: "running" }}` yields `"idle"`;
 * callers holding a map must index it by session id first. `running` ->
 * `"running"`; `idle`, undefined and anything unrecognised -> `"idle"`.
 * Nothing maps to `"pending"`: the daemon exposes no queued state we can trust,
 * and claiming an idle session is running (or vice versa) is worse than a
 * stale-but-honest label.
 *
 * Family: rows come from the routed session's family minus the routed session
 * itself. The host's `family()` already returns ids, so this module only keeps
 * the ones with a usable non-empty string id, preserving host order and
 * dropping duplicates.
 */

import type { SubagentInput, SubagentStatus } from "../derive/subagents.ts"

/** The subset of `SessionInfo` (and `data.session.get`) this layer reads. */
export type SessionLike = {
  id?: string
  parentID?: string
  title?: string
  agent?: unknown
  model?: unknown
  cost?: number
  time?: { created?: number }
}

/**
 * The injected session surface. It mirrors `data.session` from
 * `@opencode/plugin` v2.5.1, with `status` widened because `/api/session/active`
 * style object values are tolerated at runtime.
 */
export type SessionSource = {
  get(id: string): SessionLike | undefined
  family(id: string): string[]
  status(id: string): string | undefined
  cost(id: string): number | undefined
}

/** Read one property from untrusted input without ever throwing. */
export function readField(input: unknown, key: string): unknown {
  if (typeof input !== "object" || input === null) return undefined
  try {
    return (input as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Short, safe rendering of an unexpected object so a row is never blank. */
function jsonLabel(value: unknown): string | undefined {
  try {
    const encoded = JSON.stringify(value)
    if (typeof encoded !== "string") return undefined
    const trimmed = encoded.trim()
    return trimmed.length > 0 ? trimmed.slice(0, 40) : undefined
  } catch {
    return undefined
  }
}

/**
 * Map one per-session status value onto the derived three-state vocabulary.
 *
 * Accepts the string from `data.session.status(id)` and, defensively, the
 * single-session `{ type: "running" }` shape. The `/api/session/active` map
 * (`{ [sessionID]: { type } }`) is *not* a per-session value: it has no `type`
 * of its own, so it maps to `"idle"` and must be indexed by id first. See the
 * module header.
 */
export function normalizeStatus(value: unknown): SubagentStatus {
  if (value === "running") return "running"
  if (typeof value === "object" && value !== null) {
    // `/api/session/active` -> `{ [sessionID]: { type: "running" } }`.
    return readField(value, "type") === "running" ? "running" : "idle"
  }
  return "idle"
}

/**
 * Family ids in host order, excluding the routed session and duplicates.
 *
 * A malformed return value is an empty family, but a source that *throws* is
 * propagated: the caller (`createSidebarData`) turns that into an empty section
 * plus a `subagents` error instead of silently hiding a broken store.
 */
export function familyOf(
  source: SessionSource,
  sessionID: string,
): string[] {
  const ids: unknown = source.family(sessionID)
  if (!Array.isArray(ids)) return []
  const seen = new Set<string>()
  const family: string[] = []
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0) continue
    if (id === sessionID || seen.has(id)) continue
    seen.add(id)
    family.push(id)
  }
  return family
}

function agentLabel(value: unknown): string | undefined {
  if (typeof value === "string") return text(value)
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  if (typeof value === "object" && value !== null) {
    for (const key of ["name", "id", "agentID", "value"]) {
      const candidate = text(readField(value, key))
      if (candidate !== undefined) return candidate
    }
    return jsonLabel(value)
  }
  return undefined
}

function modelLabel(value: unknown): string | undefined {
  if (typeof value === "string") return text(value)
  if (typeof value === "object" && value !== null) {
    const provider = text(readField(value, "providerID"))
    const model =
      text(readField(value, "modelID")) ?? text(readField(value, "id"))
    if (provider !== undefined && model !== undefined) {
      return `${provider}/${model}`
    }
    if (model !== undefined) return model
    return jsonLabel(value)
  }
  return undefined
}

export function sessionCost(
  source: SessionSource,
  id: string,
  session: SessionLike | undefined,
): number | undefined {
  let fromSource: unknown
  try {
    fromSource = source.cost(id)
  } catch {
    fromSource = undefined
  }
  if (typeof fromSource === "number" && Number.isFinite(fromSource)) {
    return fromSource
  }
  const own = readField(session, "cost")
  return typeof own === "number" && Number.isFinite(own) ? own : undefined
}

function sessionStatus(
  source: SessionSource,
  id: string,
): SubagentStatus {
  let value: unknown
  try {
    value = source.status(id)
  } catch {
    value = undefined
  }
  return normalizeStatus(value)
}

/**
 * Flatten one family member into a `SubagentInput`.
 *
 * A member known only by id still yields a row (`{ id }`) so the tree never
 * silently loses an entry when its session data has not loaded; the deriver
 * renders placeholders for the missing fields.
 */
export function toSubagentInput(
  source: SessionSource,
  id: string,
): SubagentInput {
  const input: SubagentInput = { id }
  let session: SessionLike | undefined
  try {
    session = source.get(id)
  } catch {
    session = undefined
  }
  if (!session || typeof session !== "object") {
    input.status = sessionStatus(source, id)
    return input
  }

  const parentID = text(readField(session, "parentID"))
  if (parentID !== undefined) input.parentID = parentID

  const title = text(readField(session, "title"))
  if (title !== undefined) input.title = title

  const agent = agentLabel(readField(session, "agent"))
  if (agent !== undefined) input.agent = agent

  const model = modelLabel(readField(session, "model"))
  if (model !== undefined) input.model = model

  const cost = sessionCost(source, id, session)
  if (cost !== undefined) input.cost = cost

  const time = readField(session, "time")
  const created = readField(time, "created")
  if (typeof created === "number" && Number.isFinite(created)) {
    input.startedAt = created
  }
  // `Session.Info.time` has no `completed`: the last idle timestamp is the
  // closest thing to a finish time for a subagent session.
  const completed = readField(time, "completed") ?? readField(time, "idle")
  if (typeof completed === "number" && Number.isFinite(completed)) {
    input.completedAt = completed
  }

  input.status = sessionStatus(source, id)
  return input
}

/** Family members of the routed session, flattened to inputs, in host order. */
export function collectSubagentInputs(
  source: SessionSource,
  sessionID: string,
): SubagentInput[] {
  return familyOf(source, sessionID).map((id) => toSubagentInput(source, id))
}
