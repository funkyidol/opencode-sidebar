/**
 * P01 spike: package skeleton and load proof.
 *
 * This module intentionally does no derivation and renders no real sidebar
 * content. It registers exactly one marker section on `sidebar.content` so the
 * smoke harness can observe the load path end to end:
 *
 *  - the host transformed this TSX file and resolved `@opencode/plugin/tui`
 *  - `setup` ran with a working slot API (`typeof ctx.ui.slot`)
 *  - which slot paths were claimed
 *  - whether the slot `render` function ever ran in a headless pseudo-tty
 *
 * Findings are written to the marker file (default `.smoke/marker.json`,
 * overridable with `OPENCODE_SIDEBAR_MARKER`) and documented in
 * `docs/notes/plugin-loading.md`. Real sections land in P04+.
 */

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"

import { Plugin } from "@opencode/plugin/tui"

/** Stable plugin id; the live config and the smoke harness rely on it. */
const PLUGIN_ID = "opencode-sidebar"

/** Stable id of the spike's single slot claim. */
const MARKER_SECTION_ID = "opencode-sidebar.marker"

const MARKER_PATH = resolve(
  process.env.OPENCODE_SIDEBAR_MARKER ?? ".smoke/marker.json",
)

type Marker = {
  readonly id: string
  readonly loaded: boolean
  readonly slot: string
  readonly slots: string[]
  readonly sections: string[]
  readonly render: boolean
  readonly renders: number
  readonly pid: number
}

export default Plugin.define({
  id: PLUGIN_ID,
  setup(context) {
    const marker = {
      id: MARKER_SECTION_ID,
      loaded: true,
      slot: typeof context.ui.slot,
      slots: [] as string[],
      sections: [] as string[],
      render: false,
      renders: 0,
      pid: process.pid,
    }

    const writeMarker = () => {
      try {
        mkdirSync(dirname(MARKER_PATH), { recursive: true })
        writeFileSync(MARKER_PATH, `${JSON.stringify(marker, null, 2)}\n`)
      } catch {
        // A marker write failure must never take down the sidebar.
      }
    }

    const unregister: Array<() => void> = []

    // One append, one section, one kept unregister function.
    unregister.push(
      context.ui.slot({
        append: "sidebar.content",
        render: () => {
          marker.renders += 1
          marker.render = true
          // First render proves observability; later writes stay bounded so a
          // hot slot cannot turn into a write storm.
          if (marker.renders === 1 || marker.renders % 50 === 0) writeMarker()
          return <text>sidebar spike renders={marker.renders}</text>
        },
      }),
    )
    marker.slots.push("sidebar.content")
    marker.sections.push(MARKER_SECTION_ID)

    writeMarker()

    return () => {
      for (const off of unregister.splice(0)) {
        try {
          off()
        } catch {
          // Teardown must be best-effort.
        }
      }
      writeMarker()
    }
  },
})
