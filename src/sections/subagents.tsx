/**
 * Subagent section: the `sidebar.content` contribution.
 *
 * Pure formatting lives in `derive/subagents.ts` and `derive/columns.ts`; this
 * component only subscribes to the injected store, owns the 100 ms spinner tick
 * and lays rows out as text elements.
 *
 * Active rows come first (the data layer already orders them), each with a
 * braille spinner, its current action and elapsed time. While anything is live,
 * the idle rows fold into one muted `▸ N idle` line; with nothing live they are
 * listed normally. Failed rows are never folded away. A recorded error becomes
 * its own muted line, and an empty tree says so instead of looking healthy.
 *
 * Rows go through `renderSubagentRow`, so cost, status and elapsed are protected
 * numeric cells and only the title and action shrink. `props.width` is the
 * sidebar band width already computed by `bandWidth`, never the terminal width.
 *
 * Subscription shape is deliberately the same as the footer's: seed a signal
 * from `getState()`, subscribe in one effect, dispose with `onCleanup`, and call
 * `refresh()` once per store. `refresh()` is not called per render, so the
 * client is not polled from the UI.
 *
 * The tick is conditional: one interval, created when the first active row
 * appears and cleared when the last one finishes or the section unmounts. The
 * interval writes the frame signal, so advancing a frame neither re-subscribes
 * to the store nor allocates another timer.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import { formatElapsed } from "../derive/action.ts"
import { isActiveSubagentRow, renderSubagentRow } from "../derive/columns.ts"
import { collapseIdle, type SubagentRow } from "../derive/subagents.ts"
import { truncate } from "../derive/text.ts"

export type SubagentsSectionProps = {
  readonly store: SidebarData
  readonly maxRows: number
  /** Effective sidebar band width, already clamped by `bandWidth`. */
  readonly width: () => number
}

/** Muted foreground used for the header, placeholders and summary lines. */
const MUTED = "#8b8b8b"

/** Spinner frame interval in milliseconds. */
const TICK_MS = 100

/**
 * Spinner ticks since the section mounted.
 *
 * Module-level on purpose: the tick belongs to the mounted section, not to a
 * render, and the smoke harness reads this counter to prove the interval fired
 * at least once. It is reset when the section unmounts.
 */
let ticks = 0

/** Monotonic spinner tick count of the mounted section (0 when unmounted). */
export function spinnerTicks(): number {
  return ticks
}

/** Whole, non-negative row limit; malformed values render no rows. */
function limitOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

type SubagentLayout = {
  /** Rows actually drawn, after collapsing and the row limit. */
  readonly rows: SubagentRow[]
  /**
   * Idle rows folded into the summary row. Only non-zero while something is
   * live: with nothing active the idle rows are listed normally.
   */
  readonly hiddenIdle: number
  /**
   * Rows not drawn at all: those beyond the limit, the idle rows that did not
   * fit while nothing was active, and rows the data layer already omitted.
   */
  readonly overflow: number
}

/**
 * Everything the section draws, from the same helpers the marker counts.
 *
 * `collapseIdle` keeps every active and failed row and folds the idle ones while
 * something is live; the row limit is then applied to what is left. Idle rows
 * that do not fit while nothing is active join the overflow count instead of a
 * summary row, so an idle list looks exactly as it did before this section had
 * a collapse behaviour.
 */
function layoutOf(state: SidebarState, maxRows: number): SubagentLayout {
  const limit = limitOf(maxRows)
  const live = state.subagents.rows.some((row) => isActiveSubagentRow(row))
  const collapsed = collapseIdle(state.subagents.rows, limit)
  const rows = collapsed.rows.slice(0, limit)
  const beyondLimit = state.subagents.hiddenCount + collapsed.rows.length - rows.length
  return {
    rows,
    hiddenIdle: live ? collapsed.hiddenIdle : 0,
    overflow: beyondLimit + (live ? 0 : collapsed.hiddenIdle),
  }
}

function totalRows(state: SidebarState): number {
  return state.subagents.rows.length + state.subagents.hiddenCount
}

/**
 * Rendered row count for the marker.
 *
 * Derived from the same layout the component draws: header, one error or empty
 * placeholder, the visible rows, the idle summary and the overflow line. The
 * count the smoke harness reads therefore cannot drift from what is drawn.
 */
export function subagentLineCount(
  state: SidebarState,
  maxRows: number,
): number {
  const layout = layoutOf(state, maxRows)
  let lines = 1
  if (state.errors.subagents !== undefined) lines += 1
  else if (totalRows(state) === 0) lines += 1
  lines += layout.rows.length
  if (layout.hiddenIdle > 0) lines += 1
  if (layout.overflow > 0) lines += 1
  return lines
}

export function SubagentsSection(props: SubagentsSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())
  const [frame, setFrame] = createSignal(0)

  let timer: ReturnType<typeof setInterval> | undefined

  // A fresh mount starts its own count; the interval below increments it.
  ticks = 0

  const stopTicking = (): void => {
    if (timer === undefined) return
    clearInterval(timer)
    timer = undefined
  }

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

  // One interval for the whole section. Reading `state` here keeps the timer in
  // step with what is live; it never reads `frame`, so a frame change does not
  // restart the timer or re-subscribe to the store.
  createEffect(() => {
    const live = state().subagents.rows.some((row) => isActiveSubagentRow(row))
    if (!live) {
      stopTicking()
      return
    }
    if (timer !== undefined) return
    timer = setInterval(() => {
      ticks += 1
      setFrame(ticks)
    }, TICK_MS)
  })

  onCleanup(() => {
    stopTicking()
    ticks = 0
  })

  const columns = () => limitOf(props.width())

  const layout = () => layoutOf(state(), limitOf(props.maxRows))

  const total = () => totalRows(state())

  const error = () => state().errors.subagents

  /**
   * Visible row lines, with the spinner frame and elapsed time read once per
   * pass: `now` is the only wall-clock read in the whole module, so every active
   * row in one frame shows the same elapsed seconds and the derive layer stays
   * clock-injected.
   */
  const rows = () => {
    const width = columns()
    const actions = state().subagents.actions
    const tick = frame()
    const now = Date.now()
    let activeIndex = 0
    return layout().rows.map((row) => {
      const active = isActiveSubagentRow(row)
      const action = active ? actions[row.id] : undefined
      const index = active ? activeIndex++ : 0
      const line = renderSubagentRow(
        {
          ...row,
          action: active ? (action?.label ?? "") : "",
          elapsed: active ? formatElapsed(action?.startedAt, now) : "",
        },
        width,
        { tick, index },
      )
      return <text>{line}</text>
    })
  }

  return (
    <box>
      <text fg={MUTED}>
        {truncate(total() > 0 ? `subagents ${total()}` : "subagents", columns())}
      </text>
      {error() ? (
        <text fg={MUTED}>{truncate(`! ${error()}`, columns())}</text>
      ) : null}
      {rows()}
      {!error() && total() === 0 ? (
        <text fg={MUTED}>{truncate("no subagents", columns())}</text>
      ) : null}
      {layout().hiddenIdle > 0 ? (
        <text fg={MUTED}>
          {truncate(`▸ ${layout().hiddenIdle} idle`, columns())}
        </text>
      ) : null}
      {layout().overflow > 0 ? (
        <text fg={MUTED}>{truncate(`+${layout().overflow} more`, columns())}</text>
      ) : null}
    </box>
  )
}
