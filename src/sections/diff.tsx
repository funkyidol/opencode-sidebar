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
import { renderColumns } from "../derive/columns.ts"
import type { DiffRow } from "../derive/diff.ts"
import { truncate } from "../derive/text.ts"

export type DiffSectionProps = {
  readonly store: SidebarData
  /** `options.maxDiffFiles`: the row cap this section will ever render. */
  readonly maxRows: number
  readonly width: () => number
}

/** Muted foreground used for the header, placeholders and error rows. */
const MUTED = "#8b8b8b"

/** Unicode minus, matching the footer and the git section. */
const MINUS = "−"

/** One-character status marker, fixed-width so paths stay aligned. */
function marker(status: DiffRow["status"]): string {
  if (status === "added") return "A"
  if (status === "deleted") return "D"
  return "M"
}

/** One file row: status marker, path, then add and delete counts. */
function rowText(row: DiffRow, columns: number): string {
  return renderColumns(
    {
      prefix: `${marker(row.status)} `,
      path: row.file,
      numerics: [`+${row.additions}`, `${MINUS}${row.deletions}`],
    },
    columns,
  )
}

export function DiffSection(props: DiffSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())

  createEffect(() => {
    const store = props.store
    // `subscribe` does not replay, so read the snapshot on (re)subscription.
    setState(store.getState())
    const off = store.subscribe((next) => setState(next))
    onCleanup(off)
    // Once per store, coalesced with the other sections by the data layer.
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

  return (
    <box>
      <text fg={MUTED}>
        {truncate(total() > 0 ? `diff ${total()}` : "diff", columns())}
      </text>
      {error() !== undefined ? (
        <text fg={MUTED}>{truncate(`! ${error()}`, columns())}</text>
      ) : null}
      {visible().map((row) => (
        <text>{rowText(row, columns())}</text>
      ))}
      {error() === undefined && total() === 0 ? (
        <text fg={MUTED}>{truncate("no changes", columns())}</text>
      ) : null}
      {hidden() > 0 ? (
        <text fg={MUTED}>{truncate(`+${hidden()} more`, columns())}</text>
      ) : null}
    </box>
  )
}
