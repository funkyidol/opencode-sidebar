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
 *
 * Demo fixture: a headless smoke run has no live subagents, so the active row,
 * the spinner and the collapsed idle row would never be drawn and the harness
 * could not tell this section from a flat list. When, and only when,
 * `OPENCODE_SIDEBAR_DEMO=1` is set in the environment, the section prepends two
 * synthetic rows — one active (`demo subagent`, action `edit src/demo.ts`,
 * elapsed from 65 s ago) and one idle — ahead of the real rows. The exact
 * literal `1` is required, so a live run and a mistyped value both render only
 * real agents. The fixture itself is pure (`demoRows`, `demoActions`), and the
 * marker's row counts and active count go through the same layout, so the
 * harness reads what is actually drawn.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState, SubagentAction } from "../data/index.ts"
import { rowElapsed } from "../derive/action.ts"
import { isActiveSubagentRow, renderSubagentBlock } from "../derive/columns.ts"
import { collapseIdle, type SubagentRow } from "../derive/subagents.ts"
import { truncate } from "../derive/text.ts"
import { safeLines } from "./safe.ts"

export type SubagentsSectionProps = {
  readonly store: SidebarData
  readonly maxRows: number
  /** Effective sidebar band width, already clamped by `bandWidth`. */
  readonly width: () => number
  /** Reports the monotonic tick count so the marker can prove the tick advanced. */
  readonly onFrame?: (ticks: number) => void
  /** Reports the rendered line count so the marker matches the screen. */
  readonly onLines?: (lines: number) => void
}

/** Muted foreground used for the header, placeholders and summary lines. */
const MUTED = "#8b8b8b"

/** Spinner frame interval in milliseconds. */
const TICK_MS = 100

/**
 * Spinner ticks since the plugin started.
 *
 * This counter only ever increases: it is evidence for the smoke marker, so a
 * remount (the slot can re-create the component) must not erase what already
 * happened. The *visual* frame is a component-local signal, so a remount starts
 * the animation at frame zero without touching the evidence.
 */
let ticks = 0

/** Monotonic spinner tick count across mounts; never reset. */
export function spinnerTicks(): number {
  return ticks
}

/** Placeholder rendered instead of an absent value, as in `derive/subagents.ts`. */
const PLACEHOLDER = "–"

/** Ids are reserved: a real row can never collide with a demo row. */
export const DEMO_ACTIVE_ID = "demo-subagent-active"
export const DEMO_IDLE_ID = "demo-subagent-idle"

/** How long the demo's active row claims to have been running. */
const DEMO_ELAPSED_MS = 65_000

/**
 * Synthetic rows for the headless harness: one active, one idle.
 *
 * Pure and clock-free: the same two rows on every call, so the layout the
 * marker counts and the layout the component draws cannot disagree. Adding them
 * is gated by `demoEnabled` in the callers, never here.
 */
export function demoRows(now: number = Date.now()): SubagentRow[] {
  // Real start/completion times so the demo exercises the same elapsed path as a
  // live row: the active row is 65 s old, the idle one ran for 65 s.
  return [
    {
      id: DEMO_ACTIVE_ID,
      depth: 0,
      title: "demo subagent",
      agent: "build",
      cost: "$0.42",
      status: "run",
      group: "active",
      running: true,
      startedAt: now - 65_000,
    },
    {
      id: DEMO_IDLE_ID,
      depth: 0,
      title: "demo idle",
      agent: "explore",
      cost: "$0.42",
      status: "done",
      group: "idle",
      running: false,
      startedAt: now - 125_000,
      completedAt: now - 60_000,
    },
  ]
}

/**
 * Current action for the demo's active row, started 65 s before `now`.
 * Pure: the clock is injected, so elapsed formatting stays in the derive layer.
 */
export function demoActions(
  now: number,
): Record<string, SubagentAction> {
  const startedAt =
    typeof now === "number" && Number.isFinite(now) ? now - DEMO_ELAPSED_MS : 0
  return { [DEMO_ACTIVE_ID]: { label: "edit src/demo.ts", startedAt } }
}

/** Demo rows are opt-in through the exact literal `1`. */
export function demoEnabled(): boolean {
  return process.env.OPENCODE_SIDEBAR_DEMO === "1"
}

/** Rows prepended to the real ones: none unless the demo variable is set. */
function demoLayoutRows(): readonly SubagentRow[] {
  return demoEnabled() ? demoRows() : []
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
function layoutOf(
  state: SidebarState,
  maxRows: number,
  extra: readonly SubagentRow[] = [],
): SubagentLayout {
  const limit = limitOf(maxRows)
  const all = [...extra, ...state.subagents.rows]
  const live = all.some((row) => isActiveSubagentRow(row))
  const collapsed = collapseIdle(all, limit)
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
  const demo = demoLayoutRows()
  const layout = layoutOf(state, maxRows, demo)
  let lines = 1
  if (state.errors.subagents !== undefined) lines += 1
  else if (totalRows(state) + demo.length === 0) lines += 1
  // Every subagent row is a two-line block.
  lines += layout.rows.length * 2
  if (layout.hiddenIdle > 0) lines += 1
  if (layout.overflow > 0) lines += 1
  return lines
}

/**
 * Rows in the last would-be render that are active.
 *
 * Read from the same layout the component draws, including the opt-in demo
 * rows, so the marker's `active` count is evidence about the screen and not
 * about the source state. `0` is an honest answer.
 */
export function subagentActiveCount(
  state: SidebarState,
  maxRows: number,
): number {
  return layoutOf(state, maxRows, demoLayoutRows()).rows.filter((row) =>
    isActiveSubagentRow(row),
  ).length
}

export function SubagentsSection(props: SubagentsSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())
  const [frame, setFrame] = createSignal(0)

  let timer: ReturnType<typeof setInterval> | undefined

  const stopTicking = (): void => {
    if (timer === undefined) return
    clearInterval(timer)
    timer = undefined
  }

  createEffect(() => {
    const store = props.store
    // Read the current snapshot on (re)subscription: `subscribe` does not replay.
    setState(store.getState())
    let off: (() => void) | undefined
    onCleanup(() => off?.())
    off = store.subscribe((next) => setState(next))
    // Once per store, not per render: P04 renders subagents only, and the
    // data layer coalesces this with the footer's initial pass.
    void store.refresh()
  })

  // One interval for the whole section. Reading `state` here keeps the timer in
  // step with what is live; it never reads `frame`, so a frame change does not
  // restart the timer or re-subscribe to the store.
  createEffect(() => {
    // The same layout that renders: demo rows are injected after the store, so
    // checking only `state()` would leave a demo active row without a spinner.
    const live = layout().rows.some((row) => isActiveSubagentRow(row))
    if (!live) {
      stopTicking()
      return
    }
    if (timer !== undefined) return
    timer = setInterval(() => {
      ticks += 1
      // Local frame for the animation; the shared counter is the evidence.
      setFrame((value) => value + 1)
      props.onFrame?.(ticks)
    }, TICK_MS)
  })

  onCleanup(() => {
    // Stop the timer but keep the counter: it is evidence, and a remount must
    // not lose what an earlier mount already proved.
    stopTicking()
  })

  // Live line count: mount-time counting would describe the empty first frame.
  createEffect(() => {
    props.onLines?.(subagentLineCount(state(), props.maxRows))
  })

  const columns = () => limitOf(props.width())

  const layout = () => layoutOf(state(), limitOf(props.maxRows), demoLayoutRows())

  const total = () => totalRows(state()) + (demoEnabled() ? demoRows().length : 0)


  const error = () => state().errors.subagents

  /**
   * Visible row lines, with the spinner frame and elapsed time read once per
   * pass: `now` is the only wall-clock read in the whole module, so every active
   * row in one frame shows the same elapsed seconds and the derive layer stays
   * clock-injected.
   */
  const rowLines = () =>
    safeLines(() => {
      const width = columns()
      const now = Date.now()
      const actions = demoEnabled()
        ? { ...demoActions(now), ...state().subagents.actions }
        : state().subagents.actions
      const tick = frame()
      let activeIndex = 0
      // An active row is a two-line block: the name gets a full-width line
      // before the action and elapsed compete for it.
      return layout().rows.flatMap((row) => {
        const active = isActiveSubagentRow(row)
        const action = active ? actions[row.id] : undefined
        const index = active ? activeIndex++ : 0
        return renderSubagentBlock(
          {
            ...row,
            action: active ? (action?.label ?? "") : "",
            // Runtime of the subagent, not of the current tool. A finished row
            // measures start to completion; a live one start to now. The action
            // start is only a fallback when the host gave no session start.
            elapsed: rowElapsed(row, action?.startedAt, now),
          },
          width,
          { tick, index },
        )
      })
    }, "subagents", columns())

  const rows = () => rowLines().map((line: string) => <text>{line}</text>)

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
