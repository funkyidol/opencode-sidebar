/**
 * Subagent tree derivation.
 *
 * Input is the plain-object family the data layer assembles from the session
 * family and status endpoints. Nothing here touches the client or the TUI, so
 * this module runs unchanged under `node --test`.
 *
 * Ordering: a depth-first pre-order walk. Roots and siblings are sorted by
 * `startedAt` ascending (missing start times last), then by `id` so the output
 * is deterministic. A node whose `parentID` does not resolve is treated as a
 * root at depth 0. Components that never reach a root (parent cycles) are walked
 * from their highest-ranked member, so a node is still never emitted before a
 * node it depends on.
 */

import { ROW_LIMIT_CEILING } from "./options.ts"

/** Placeholder rendered instead of an absent value. */
const PLACEHOLDER = "–"

/**
 * Derived status vocabulary.
 *
 * This is the module's own three-state model, not a wire format. The data layer
 * (P03) is responsible for mapping the daemon onto it: `data.session.status`
 * and `/api/session/{id}/active` reporting `{ type: "running" }` both map onto
 * `"running"`, and anything unrecognised must fall back to `"idle"` rather than
 * being silently mislabelled as running or pending.
 */
export type SubagentStatus = "running" | "idle" | "pending"

export type SubagentInput = {
  id: string
  parentID?: string
  title?: string
  agent?: string
  model?: string
  cost?: number
  tokens?: number
  status?: SubagentStatus
  startedAt?: number
}

export type SubagentRow = {
  id: string
  depth: number
  title: string
  agent: string
  cost: string
  status: string
  running: boolean
}

function label(value: unknown): string {
  if (typeof value !== "string") return PLACEHOLDER
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : PLACEHOLDER
}

function formatCost(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return PLACEHOLDER
  }
  return `$${value.toFixed(2)}`
}

function statusOf(value: unknown): { label: string; running: boolean } {
  if (value === "running") return { label: "run", running: true }
  if (value === "idle") return { label: "idle", running: false }
  if (value === "pending") return { label: "wait", running: false }
  return { label: PLACEHOLDER, running: false }
}

function startRank(node: SubagentInput): number {
  return typeof node.startedAt === "number" && Number.isFinite(node.startedAt)
    ? node.startedAt
    : Number.POSITIVE_INFINITY
}

function compareNodes(a: SubagentInput, b: SubagentInput): number {
  const rankA = startRank(a)
  const rankB = startRank(b)
  if (rankA !== rankB) return rankA < rankB ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Depth of a node whose ancestors never reach a root (e.g. a cycle). */
function chainDepth(
  node: SubagentInput,
  byId: Map<string, SubagentInput>,
): number {
  const seen = new Set<string>([node.id])
  let depth = 0
  let parentID = typeof node.parentID === "string" ? node.parentID : undefined
  while (parentID !== undefined && !seen.has(parentID)) {
    const parent = byId.get(parentID)
    if (!parent) break
    seen.add(parentID)
    depth += 1
    parentID =
      typeof parent.parentID === "string" ? parent.parentID : undefined
  }
  return depth
}

function normalizeMax(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return ROW_LIMIT_CEILING
  }
  const floored = Math.floor(value)
  if (floored <= 0) return 0
  return Math.min(floored, ROW_LIMIT_CEILING)
}

function toRow(node: SubagentInput, depth: number): SubagentRow {
  const status = statusOf(node.status)
  return {
    id: node.id,
    depth,
    title: label(node.title),
    agent: label(node.agent),
    cost: formatCost(node.cost),
    status: status.label,
    running: status.running,
  }
}

/**
 * Build tree rows from a flat family list.
 *
 * At most `opts.max` rows are returned; `hiddenCount` reports how many rows were
 * omitted so callers can render an overflow line instead of dropping data
 * silently. Entries that are not objects, or whose `id` is not a non-empty
 * string, are skipped and counted as hidden so no row can carry an undefined id
 * and no two entries collapse. Duplicate ids keep the first occurrence.
 */
export function buildSubagentRows(
  inputs: readonly SubagentInput[],
  opts: { max: number },
): { rows: SubagentRow[]; hiddenCount: number } {
  const list = Array.isArray(inputs) ? inputs : []
  const byId = new Map<string, SubagentInput>()
  let invalidCount = 0
  for (const node of list) {
    if (
      !node ||
      typeof node !== "object" ||
      typeof node.id !== "string" ||
      node.id.length === 0
    ) {
      invalidCount += 1
      continue
    }
    if (!byId.has(node.id)) byId.set(node.id, node)
  }

  const children = new Map<string, SubagentInput[]>()
  const roots: SubagentInput[] = []
  for (const node of byId.values()) {
    const parent =
      typeof node.parentID === "string" ? byId.get(node.parentID) : undefined
    if (parent) {
      const siblings = children.get(parent.id)
      if (siblings) siblings.push(node)
      else children.set(parent.id, [node])
    } else {
      roots.push(node)
    }
  }

  roots.sort(compareNodes)
  for (const siblings of children.values()) siblings.sort(compareNodes)

  const ordered: Array<{ node: SubagentInput; depth: number }> = []
  const visited = new Set<string>()

  const walk = (node: SubagentInput, depth: number): void => {
    if (visited.has(node.id)) return
    visited.add(node.id)
    ordered.push({ node, depth })
    for (const child of children.get(node.id) ?? []) walk(child, depth + 1)
  }

  for (const root of roots) walk(root, 0)
  // Nodes inside a parent cycle have no root; walk each such component from its
  // highest-ranked member so dependencies still precede their dependants.
  const remaining = [...byId.values()]
    .filter((node) => !visited.has(node.id))
    .sort(compareNodes)
  for (const node of remaining) {
    if (visited.has(node.id)) continue
    walk(node, chainDepth(node, byId))
  }

  const max = normalizeMax(opts?.max)
  const visible = ordered.slice(0, max)
  const rows = visible.map(({ node, depth }) => toRow(node, depth))
  return { rows, hiddenCount: invalidCount + byId.size - rows.length }
}
