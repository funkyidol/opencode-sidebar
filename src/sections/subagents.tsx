/**
 * Subagent section: the `sidebar.content` contribution.
 *
 * Pure formatting lives in `derive/subagents.ts`; this component only subscribes
 * to the injected store and lays rows out as text elements. It renders at most
 * `maxRows` rows, then one overflow line, and never shows an empty tree as if it
 * were healthy: a recorded error becomes its own muted line.
 *
 * Subscription shape is deliberately the same as the footer's: seed a signal
 * from `getState()`, subscribe in one effect, dispose with `onCleanup`, and call
 * `refresh()` once per store. `refresh()` is not called per render, so the
 * client is not polled from the UI.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import type { SubagentRow } from "../derive/subagents.ts"
import { displayWidth, truncate } from "../derive/text.ts"

export type SubagentsSectionProps = {
  readonly store: SidebarData
  readonly maxRows: number
  readonly width: () => number
}

/** Muted foreground used for the header, placeholders and error lines. */
const MUTED = "#8b8b8b"

/** Two columns per depth level, so a tree reads as a tree without borders. */
const INDENT = "  "

/**
 * One row: depth indentation, then the title, then the fixed tail of agent,
 * cost and status. The title is truncated against the space the tail needs, so
 * the numeric/status columns survive a narrow band instead of being pushed off
 * the end by a long title.
 */
function rowText(row: SubagentRow, columns: number): string {
  const depth = Number.isFinite(row.depth) && row.depth > 0 ? row.depth : 0
  const indent = INDENT.repeat(depth)
  const tail = `${row.agent}  ${row.cost}  ${row.status}`
  const used = displayWidth(indent) + displayWidth(tail) + INDENT.length
  const budget = columns - used
  if (budget <= 0) return truncate(`${indent}${row.title}  ${tail}`, columns)
  return truncate(`${indent}${truncate(row.title, budget)}  ${tail}`, columns)
}

export function SubagentsSection(props: SubagentsSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())

  createEffect(() => {
    const store = props.store
    // Read the current snapshot on (re)subscription: `subscribe` does not replay.
    setState(store.getState())
    const off = store.subscribe((next) => setState(next))
    onCleanup(off)
    // Once per store, not per render: P04 renders subagents only, and the
    // data layer coalesces this with the footer's initial pass.
    void store.refresh()
  })

  const columns = () => {
    const value = props.width()
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  }

  const limit = () => {
    const value = props.maxRows
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  }

  const total = () => {
    const section = state().subagents
    return section.rows.length + section.hiddenCount
  }

  const visible = () => state().subagents.rows.slice(0, limit())

  const hidden = () => {
    const section = state().subagents
    return section.hiddenCount + section.rows.length - visible().length
  }

  const error = () => state().errors.subagents

  return (
    <box>
      <text fg={MUTED}>
        {truncate(total() > 0 ? `subagents ${total()}` : "subagents", columns())}
      </text>
      {error() ? (
        <text fg={MUTED}>{truncate(`! ${error()}`, columns())}</text>
      ) : null}
      {visible().map((row) => (
        <text>{rowText(row, columns())}</text>
      ))}
      {!error() && total() === 0 ? (
        <text fg={MUTED}>{truncate("no subagents", columns())}</text>
      ) : null}
      {hidden() > 0 ? (
        <text fg={MUTED}>{truncate(`+${hidden()} more`, columns())}</text>
      ) : null}
    </box>
  )
}
