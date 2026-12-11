/**
 * Subagent tree derivation.
 *
 * Input is the plain-object family the data layer assembles from the session
 * family and status endpoints. Nothing here touches the client or the TUI, so
 * this module runs unchanged under `node --test`.
 *
 * Ordering: a depth-first pre-order walk, so a parent always precedes its
 * children and `depth` is the distance from the root.
 *
 * Top-level roots are ordered by status group (`active`, `failed`, `idle`),
 * then by `startedAt` descending (missing start times last), then by `id`
 * ascending. That keeps the live work at the top of the list and is stable
 * across identical inputs. Sibling lists below the top level keep the original
 * ascending start-time order: the tree shape is not reordered by this module.
 * A node whose `parentID` does not resolve is treated as a root at depth 0.
 * Components that never reach a root (parent cycles) are walked from their
 * highest-ranked member, so a node is still never emitted before a node it
 * depends on.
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

/**
 * Render group of a row.
 *
 * The data layer feeds the job vocabulary through `SubagentInput.status`
 * (`running`, `completed`, `error`, `cancelled`) as well as the derived
 * three-state vocabulary, so the plain status string is accepted here and
 * mapped onto the three groups the section renders.
 */
export type SubagentGroup = "active" | "failed" | "idle"

const GROUP_RANK: Readonly<Record<SubagentGroup, number>> = {
  active: 0,
  failed: 1,
  idle: 2,
}

/**
 * Map any status string onto a render group.
 *
 * `running` is the only active status; `error`, `cancelled` and `failed` are
 * failures; everything else — including `pending`, `completed`, unknown and
 * missing values — is idle, so a status this module has never seen can never
 * pose as live work.
 */
export function groupOf(
  status: SubagentStatus | string | undefined,
): SubagentGroup {
  if (status === "running") return "active"
  if (status === "error" || status === "cancelled" || status === "failed") {
    return "failed"
  }
  return "idle"
}

export type SubagentInput = {
  id: string
  parentID?: string
  title?: string
  agent?: string
  model?: string
  cost?: number
  tokens?: number
  /**
   * Derived status or raw job status. Unknown values are treated as idle; see
   * `groupOf`.
   */
  status?: SubagentStatus | string
  startedAt?: number
  /** When this subagent finished, epoch milliseconds; absent while it runs. */
  completedAt?: number
}

export type SubagentRow = {
  id: string
  depth: number
  title: string
  agent: string
  cost: string
  status: string
  group: SubagentGroup
  running: boolean
  /** Start of this subagent, epoch milliseconds; absent when the host omits it. */
  startedAt?: number
  /** End of this subagent, epoch milliseconds; absent while it is still running. */
  completedAt?: number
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
  if (value === "completed") return { label: "done", running: false }
  if (value === "error" || value === "cancelled" || value === "failed") {
    return { label: "err", running: false }
  }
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

/** Start-time order used at the top level: newest first, missing last. */
function compareStartsDescending(a: SubagentInput, b: SubagentInput): number {
  const rankA = startRank(a)
  const rankB = startRank(b)
  const missingA = rankA === Number.POSITIVE_INFINITY
  const missingB = rankB === Number.POSITIVE_INFINITY
  if (missingA !== missingB) return missingA ? 1 : -1
  if (rankA !== rankB) return rankA > rankB ? -1 : 1
  return 0
}

/**
 * Top-level order: group first, then newest start time, then id.
 * `id` is unique after deduplication, so the order is total and stable.
 */
function compareRoots(a: SubagentInput, b: SubagentInput): number {
  const groupDiff = GROUP_RANK[groupOf(a.status)] - GROUP_RANK[groupOf(b.status)]
  if (groupDiff !== 0) return groupDiff
  const startDiff = compareStartsDescending(a, b)
  if (startDiff !== 0) return startDiff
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
    group: groupOf(node.status),
    running: status.running,
    ...(typeof node.startedAt === "number" && Number.isFinite(node.startedAt)
      ? { startedAt: node.startedAt }
      : {}),
    ...(typeof node.completedAt === "number" && Number.isFinite(node.completedAt)
      ? { completedAt: node.completedAt }
      : {}),
  }
}

/**
 * Build tree rows from a flat family list.
 *
 * At most `opts.max` rows are returned; `hiddenCount` reports how many valid rows were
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
  for (const node of list) {
    if (
      !node ||
      typeof node !== "object" ||
      typeof node.id !== "string" ||
      node.id.length === 0
    ) {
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

  roots.sort(compareRoots)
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
  // Only rows that exist but did not fit are "hidden": a malformed entry can
  // never appear, so counting it would make the "+N more" line lie.
  return { rows, hiddenCount: byId.size - rows.length }
}

/** Group of a row, tolerating rows built before `group` existed. */
function rowGroup(row: SubagentRow | null | undefined): SubagentGroup {
  if (!row || typeof row !== "object") return "idle"
  const group = (row as { group?: unknown }).group
  if (group === "active" || group === "failed" || group === "idle") {
    return group
  }
  if ((row as { running?: unknown }).running === true) return "active"
  const status = (row as { status?: unknown }).status
  if (status === "err" || status === "error" || status === "cancelled") {
    return "failed"
  }
  return groupOf(status as string | undefined)
}

/**
 * Collapse idle rows while work is live.
 *
 * Active and failed rows are always kept: a failure is never hidden behind a
 * summary. While at least one row is active, every idle row is dropped and
 * counted in `hiddenIdle`. When nothing is active the idle rows are listed in
 * input order up to the remaining space under `limit` (after the failed rows)
 * and the rest are counted.
 *
 * Pure: the input array and its rows are neither mutated nor reordered.
 */
export function collapseIdle(
  rows: readonly SubagentRow[],
  limit: number,
): { rows: SubagentRow[]; hiddenIdle: number } {
  const list: readonly SubagentRow[] = Array.isArray(rows) ? rows : []
  let activeCount = 0
  let failedCount = 0
  for (const row of list) {
    const group = rowGroup(row)
    if (group === "active") activeCount += 1
    else if (group === "failed") failedCount += 1
  }

  if (activeCount > 0) {
    const kept: SubagentRow[] = []
    let hiddenIdle = 0
    for (const row of list) {
      if (rowGroup(row) === "idle") hiddenIdle += 1
      else kept.push(row)
    }
    return { rows: kept, hiddenIdle }
  }

  const capacity = Math.max(0, normalizeMax(limit) - failedCount)
  const kept: SubagentRow[] = []
  let keptIdle = 0
  let hiddenIdle = 0
  for (const row of list) {
    if (rowGroup(row) === "idle") {
      if (keptIdle < capacity) {
        kept.push(row)
        keptIdle += 1
      } else {
        hiddenIdle += 1
      }
    } else {
      kept.push(row)
    }
  }
  return { rows: kept, hiddenIdle }
}
