/**
 * Git section: one of the two `sidebar.content` contributions added in P05.
 *
 * The data layer owns fetching and keeps the last good summary on failure; this
 * component only subscribes and formats. Shape:
 *
 *  - a header row carrying the branch, the changed-file count and the add and
 *    delete totals (numeric cells never shrink, the branch truncates first)
 *  - one quiet `clean` row when the tree has no changes
 *  - a distinct muted `! <message>` row when `state.errors.git` is set, so a
 *    failed fetch can never read as a clean tree
 *
 * Subscription shape matches the subagent and footer sections: seed a signal
 * from `getState()`, subscribe once in an effect, dispose with `onCleanup`, and
 * call `refresh()` once per store — never per render.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import { renderColumns, renderFileBlock } from "../derive/columns.ts"
import { truncate } from "../derive/text.ts"
import { safeLines } from "./safe.ts"

export type GitSectionProps = {
  readonly store: SidebarData
  /** Effective sidebar band width, already clamped by `bandWidth`. */
  readonly width: () => number
  /** Reports the rendered line count so the marker matches the screen. */
  readonly onLines?: (lines: number) => void
}

/** Muted foreground used for the header, the clean row and the error row. */
const MUTED = "#8b8b8b"

/** Whole, non-negative column count; malformed values yield an empty row. */
function columnsOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

/**
 * Rendered row count for the marker: header, then either the error row or the
 * clean row. Derived from the same conditions the component uses.
 */
export function gitLineCount(state: SidebarState, width: number): number {
  const git = state.git
  const failed = state.errors.git !== undefined
  if (failed || git.changed === 0) return 2
  return renderFileBlock(
    {
      prefix: LABEL,
      path: `${git.branch} · ${git.changed} ${git.changed === 1 ? "file" : "files"}`,
      numerics: [`+${git.additions}`, `${MINUS}${git.deletions}`],
    },
    width,
  ).length
}

/** Unicode minus, matching the footer and the diff section. */
const MINUS = "−"

/** Section label; also the fixed leading cell of a detailed header row. */
const LABEL = "git "

export function GitSection(props: GitSectionProps) {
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

  const columns = () => columnsOf(props.width())

  const summary = () => state().git
  const error = () => state().errors.git

  /**
   * One header row. A dirty tree shows the changed-file count and the add and
   * delete totals; a clean tree (or one whose fetch failed) shows the branch
   * alone, because the state row below carries the verdict.
   */
  const header = () => {
    const git = summary()
    if (error() !== undefined || git.changed === 0) {
      return truncate(`${LABEL}${git.branch}`, columns())
    }
    const files = git.changed === 1 ? "file" : "files"
    return renderColumns(
      {
        prefix: LABEL,
        path: `${git.branch} · ${git.changed} ${files}`,
        numerics: [`+${git.additions}`, `${MINUS}${git.deletions}`],
      },
      columns(),
    )
  }

  // One guarded derivation: rows are computed as text inside the accessor, so a
  // throw lands here rather than in the host's update effect.
  const view = () =>
    safeLines(() => {
      const git = summary()
      if (error() !== undefined) {
        return [header(), truncate(`! ${error()}`, columns())]
      }
      if (git.changed === 0) {
        return [header(), truncate("clean", columns())]
      }
      // The counts wrap with the branch instead of being squeezed onto one line.
      return renderFileBlock(
        {
          prefix: LABEL,
          path: `${git.branch} · ${git.changed} ${git.changed === 1 ? "file" : "files"}`,
          numerics: [`+${git.additions}`, `${MINUS}${git.deletions}`],
        },
        columns(),
      )
    }, "git", columns())

  // Report the live count: the marker must describe the rows on screen, not the
  // empty first frame recorded at mount.
  createEffect(() => {
    props.onLines?.(view().length)
  })

  return (
    <box>
      {view().map((line) => (
        <text fg={MUTED}>{line}</text>
      ))}
    </box>
  )
}
