/**
 * Footer section: the `sidebar.footer` contribution.
 *
 * One `<text>` row holding the bounded summary from `derive/footer.ts`, cut to
 * the available width. Like the subagent section it seeds a signal, subscribes
 * once in an effect, disposes with `onCleanup` and refreshes once per store.
 *
 * `git` and `diff` are the section toggles: the footer's clean/dirty verdict and
 * totals follow whichever sources are enabled, so it cannot say "clean" while a
 * visible diff section lists changes. `width` is the effective band width.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import { buildFooter } from "../derive/footer.ts"
import { safeText } from "./safe.ts"
import { truncate } from "../derive/text.ts"

export type FooterSectionProps = {
  readonly store: SidebarData
  /** Effective sidebar band width, already clamped by `bandWidth`. */
  readonly width: () => number
  /** `options.git`: whether the footer may claim a git verdict. */
  readonly git: boolean
  /** `options.diff`: fallback source for the verdict and totals. */
  readonly diff: boolean
  /** Reports the rendered line count so the marker matches the screen. */
  readonly onLines?: (lines: number) => void
}

/**
 * Rendered row count for the marker.
 *
 * The footer is always exactly one row: the band width has a documented minimum
 * of 16 columns and `buildFooter` always yields a branch placeholder, so the
 * line is never empty. A non-empty footer string counts as 1.
 */
export function footerLineCount(): number {
  return 1
}

export function FooterSection(props: FooterSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())

  createEffect(() => {
    const store = props.store
    setState(store.getState())
    // Register the cleanup before subscribing, so a throw from `subscribe` cannot
    // leave the effect without a disposer.
    let off: (() => void) | undefined
    onCleanup(() => off?.())
    off = store.subscribe((next) => setState(next))
    void store.refresh()
  })

  const columns = () => {
    const value = props.width()
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  }

  // `buildFooter` truncates already; truncating again is idempotent and keeps
  // the single-row guarantee independent of the deriver.
  // Guarded: a formatter bug degrades to the footer's own error row instead of
  // unwinding the host's update effect.
  const line = () =>
    safeText(
      () =>
        truncate(
          buildFooter(state(), {
            width: columns(),
            git: props.git,
            diff: props.diff,
          }),
          columns(),
        ),
      "footer",
      columns(),
    )

  createEffect(() => {
    props.onLines?.(1)
  })

  return <text>{line()}</text>
}
