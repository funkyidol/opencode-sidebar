/**
 * Footer section: the `sidebar.footer` contribution.
 *
 * One `<text>` row holding the bounded summary from `derive/footer.ts`, cut to
 * the available width. Like the subagent section it seeds a signal, subscribes
 * once in an effect, disposes with `onCleanup` and refreshes once per store.
 */

import { createEffect, createSignal, onCleanup } from "solid-js"

import type { SidebarData, SidebarState } from "../data/index.ts"
import { buildFooter } from "../derive/footer.ts"
import { truncate } from "../derive/text.ts"

export type FooterSectionProps = {
  readonly store: SidebarData
  readonly width: () => number
}

export function FooterSection(props: FooterSectionProps) {
  const [state, setState] = createSignal<SidebarState>(props.store.getState())

  createEffect(() => {
    const store = props.store
    setState(store.getState())
    const off = store.subscribe((next) => setState(next))
    onCleanup(off)
    void store.refresh()
  })

  const columns = () => {
    const value = props.width()
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  }

  // `buildFooter` truncates already; truncating again is idempotent and keeps
  // the single-row guarantee independent of the deriver.
  const line = () => truncate(buildFooter(state(), { width: columns() }), columns())

  return <text>{line()}</text>
}
