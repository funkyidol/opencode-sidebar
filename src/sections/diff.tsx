/**
 * Diff section: the second `sidebar.content` contribution added in P05.
 *
 * `derive/diff.ts` already caps rows at `options.maxDiffFiles` and reports the
 * remainder through `hiddenCount`; this component re-applies the cap defensively
 * and formats at most that many rows as `M path +12 −4`, then one overflow row
 * with the hidden count.
 *
 * States are distinct: an empty diff gets a quiet `no changes` row, and a failed
 * fetch gets a muted `! <message>` row instead of an empty-looking summary.
 * Every row is laid out through `derive/columns.ts`, so the path truncates
 * before the add/delete counts and no row exceeds the band width.
 *
 * Subscription shape matches the other sections: seed a signal, subscribe once
 * in an effect, dispose with `onCleanup`, refresh once per store.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import { renderFileBlock } from "../derive/columns.ts"
import type { DiffRow } from "../derive/diff.ts"
import { truncate } from "../derive/text.ts"
import { safeLines } from "./safe.ts"

export type DiffSectionProps = {
  readonly store: SidebarData
  /** `options.maxDiffFiles`: the row cap this section will ever render. */
  readonly maxRows: number
  /** Effective sidebar band width, already clamped by `bandWidth`. */
  readonly width: () => number
  /** Reports the rendered line count so the marker matches the screen. */
  readonly onLines?: (lines: number) => void
}

/** Muted foreground used for the header, placeholders and error rows. */
const MUTED = "#8b8b8b"

/** Unicode minus, matching the footer and the git section. */
const MINUS = "−"

/** Whole, non-negative count; malformed values count as zero. */
function limitOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

/** One-character status marker, fixed-width so paths stay aligned. */
function marker(status: DiffRow["status"]): string {
  if (status === "added") return "A"
  if (status === "deleted") return "D"
  return "M"
}

/** One file row: status marker, path, then add and delete counts. */
function rowLines(row: DiffRow, columns: number): string[] {
  return renderFileBlock(
    {
      prefix: `${marker(row.status)} `,
      path: row.file,
      numerics: [`+${row.additions}`, `${MINUS}${row.deletions}`],
    },
    columns,
  )
}

/**
 * Rendered row count for the marker: header, the visible file rows, an error or
 * empty placeholder, and the overflow row. Derived from the same conditions the
 * component uses.
 */
export function diffLineCount(
  state: SidebarState,
  maxRows: number,
  width: number,
): number {
  const section = state.diff
  const visible = section.rows.slice(0, limitOf(maxRows))
  const total = section.rows.length + section.hiddenCount
  const hidden = section.hiddenCount + section.rows.length - visible.length
  let lines = 1 + visible.reduce((sum, row) => sum + rowLines(row, width).length, 0)
  if (state.errors.diff !== undefined) lines += 1
  else if (total === 0) lines += 1
  if (hidden > 0) lines += 1
  return lines
}

export function DiffSection(props: DiffSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())

  createEffect(() => {
    const store = props.store
    // `subscribe` does not replay, so read the snapshot on (re)subscription.
    setState(store.getState())
    let off: (() => void) | undefined
    onCleanup(() => off?.())
    off = store.subscribe((next) => setState(next))
    // Once per store, coalesced with the other sections by the data layer.
    void store.refresh()
  })

  const columns = () => limitOf(props.width())

  const limit = () => limitOf(props.maxRows)

  const visible = () => state().diff.rows.slice(0, limit())

  const total = () => {
    const section = state().diff
    return section.rows.length + section.hiddenCount
  }

  const hidden = () => {
    const section = state().diff
    return section.hiddenCount + section.rows.length - visible().length
  }

  const error = () => state().errors.diff

  const view = () =>
    safeLines(() => {
      const lines = [truncate(total() > 0 ? `diff ${total()}` : "diff", columns())]
      if (error() !== undefined) lines.push(truncate(`! ${error()}`, columns()))
      else if (total() === 0) lines.push(truncate("no changes", columns()))
      for (const row of visible()) lines.push(...rowLines(row, columns()))
      if (hidden() > 0) lines.push(truncate(`+${hidden()} more`, columns()))
      return lines
    }, "diff", columns())

  // Report the live count: the marker must describe the rows on screen, not the
  // empty first frame recorded at mount.
  createEffect(() => {
    props.onLines?.(view().length)
  })

  return (
    <box>
      {view().map((line) => (
        <text>{line}</text>
      ))}
    </box>
  )
}
