/**
 * Subagent section: the `sidebar.content` contribution.
 *
 * Pure formatting lives in `derive/subagents.ts` and `derive/columns.ts`; this
 * component only subscribes to the injected store and lays rows out as text
 * elements. It renders at most `maxRows` rows, then one overflow line, and never
 * shows an empty tree as if it were healthy: a recorded error becomes its own
 * muted line.
 *
 * Rows go through `renderSubagentRow`, so cost and status are protected numeric
 * cells and the title is the only cell that shrinks. `props.width` is the
 * sidebar band width already computed by `bandWidth`, never the terminal width.
 *
 * Subscription shape is deliberately the same as the footer's: seed a signal
 * from `getState()`, subscribe in one effect, dispose with `onCleanup`, and call
 * `refresh()` once per store. `refresh()` is not called per render, so the
 * client is not polled from the UI.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import { renderSubagentRow } from "../derive/columns.ts"
import { truncate } from "../derive/text.ts"

export type SubagentsSectionProps = {
  readonly store: SidebarData
  readonly maxRows: number
  /** Effective sidebar band width, already clamped by `bandWidth`. */
  readonly width: () => number
}

/** Muted foreground used for the header, placeholders and error lines. */
const MUTED = "#8b8b8b"

/** Whole, non-negative row limit; malformed values render no rows. */
function limitOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

function visibleRows(state: SidebarState, maxRows: number) {
  return state.subagents.rows.slice(0, limitOf(maxRows))
}

function totalRows(state: SidebarState): number {
  return state.subagents.rows.length + state.subagents.hiddenCount
}

function hiddenRows(state: SidebarState, maxRows: number): number {
  return (
    state.subagents.hiddenCount +
    state.subagents.rows.length -
    visibleRows(state, maxRows).length
  )
}

/**
 * Rendered row count for the marker.
 *
 * Derived from the same helpers the component uses, so the count the smoke
 * harness reads cannot drift from what is drawn: header, one error or empty
 * placeholder, the visible rows, and the overflow line.
 */
export function subagentLineCount(
  state: SidebarState,
  maxRows: number,
): number {
  let lines = 1
  if (state.errors.subagents !== undefined) lines += 1
  else if (totalRows(state) === 0) lines += 1
  lines += visibleRows(state, maxRows).length
  if (hiddenRows(state, maxRows) > 0) lines += 1
  return lines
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

  const columns = () => limitOf(props.width())

  const limit = () => limitOf(props.maxRows)

  const total = () => totalRows(state())

  const visible = () => visibleRows(state(), limit())

  const hidden = () => hiddenRows(state(), limit())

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
        <text>{renderSubagentRow(row, columns())}</text>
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
