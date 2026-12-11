/**
 * OpenCode sidebar plugin.
 *
 * The real shell: one data store per routed session, a single ordered
 * registration table, and four contributions — `subagents`, `git` and `diff` on
 * `sidebar.content`, plus `footer` on `sidebar.footer`.
 *
 * Registration table (`SECTIONS`):
 *  - order is stable and is the order the marker records
 *    (`subagents,footer,git,diff`)
 *  - `enabled` is the only toggle rule (one field per section)
 *  - one append per section, one kept unregister function per append
 *
 * Data: `createSidebarData` is built lazily per `sessionID`, because the slot
 * input can change while the plugin lives. Every store is disposed on teardown.
 * `ctx.data.on` is cast because the host's `on` is generic over event types,
 * narrower than the injected `SidebarDeps["on"]` contract.
 *
 * The marker file (default `.smoke/marker.json`, overridable through
 * `OPENCODE_SIDEBAR_MARKER`) is written at registration time with the section
 * ids in registration order, so a headless run proves coverage without relying
 * on a render. Render invocations only bump a counter; the marker is rewritten
 * on the first render (and sparsely after) so the harness can observe
 * `render: true`.
 */

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"

import { Plugin } from "@opencode/plugin/tui"

import {
  createSidebarData,
  type SidebarData,
  type SidebarDeps,
} from "./data/index.ts"
import { parseOptions, type SidebarOptions } from "./derive/options.ts"
import { DiffSection } from "./sections/diff.tsx"
import { FooterSection } from "./sections/footer.tsx"
import { GitSection } from "./sections/git.tsx"
import { SubagentsSection } from "./sections/subagents.tsx"

/** Stable plugin id; the live config and the smoke harness rely on it. */
const PLUGIN_ID = "opencode-sidebar"

/** Width used when the renderer does not report a usable one. */
const DEFAULT_WIDTH = 80

const MARKER_PATH = resolve(
  process.env.OPENCODE_SIDEBAR_MARKER ?? ".smoke/marker.json",
)

type Marker = {
  id: string
  loaded: boolean
  slot: string
  slots: string[]
  sections: string[]
  render: boolean
  renders: number
  pid: number
}

/** Everything a section render needs; the shell owns store and width access. */
type SectionContext = {
  readonly store: SidebarData
  readonly options: SidebarOptions
  readonly width: () => number
}

type SectionSpec = {
  /** Short id recorded in the marker and compared by `EXPECT_SECTIONS`. */
  readonly id: string
  /** Slot to append to. Exactly one claim per section. */
  readonly slot: "sidebar.content" | "sidebar.footer"
  /** The single toggle rule. P05 reuses it for git and diff. */
  readonly enabled: (options: SidebarOptions) => boolean
  readonly render: (context: SectionContext) => unknown
}

/**
 * Registration order is the marker order: `subagents`, `footer`, `git`, `diff`.
 *
 * The footer is always registered (it summarises whichever sections are on),
 * and it sits before the git and diff sections added in P05, so the combined
 * expectation stays `subagents,footer,git,diff`. Content order is therefore
 * subagents, git, diff, with the footer completing the sidebar band.
 */
const SECTIONS: readonly SectionSpec[] = [
  {
    id: "subagents",
    slot: "sidebar.content",
    enabled: (options) => options.subagents,
    render: ({ store, options, width }) => (
      <SubagentsSection
        store={store}
        maxRows={options.maxSubagents}
        width={width}
      />
    ),
  },
  {
    id: "footer",
    slot: "sidebar.footer",
    enabled: () => true,
    render: ({ store, width }) => (
      <FooterSection store={store} width={width} />
    ),
  },
  {
    id: "git",
    slot: "sidebar.content",
    enabled: (options) => options.git,
    render: ({ store, width }) => <GitSection store={store} width={width} />,
  },
  {
    id: "diff",
    slot: "sidebar.content",
    enabled: (options) => options.diff,
    render: ({ store, options, width }) => (
      <DiffSection
        store={store}
        maxRows={options.maxDiffFiles}
        width={width}
      />
    ),
  },
]

export default Plugin.define({
  id: PLUGIN_ID,
  setup(context) {
    // Parsed once, at setup; sections never re-parse.
    const options = parseOptions(context.options)

    const marker: Marker = {
      id: PLUGIN_ID,
      loaded: true,
      slot: typeof context.ui.slot,
      slots: [],
      sections: [],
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

    /**
     * Terminal width, read defensively: `CliRenderer.width` is the host's
     * current column count. Falls back to a documented default rather than
     * returning an unbounded line.
     */
    const rendererWidth = (): number => {
      try {
        const value = (context.renderer as unknown as { width?: unknown }).width
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
          return Math.floor(value)
        }
      } catch {
        // A throwing getter falls through to the default.
      }
      return DEFAULT_WIDTH
    }

    /**
     * The only render-time side effect: bump the counter, and rewrite the marker
     * on the first render so the smoke harness can observe `render: true`.
     * Later writes are sparse, so a hot slot cannot become a write storm.
     */
    const noteRender = () => {
      marker.renders += 1
      marker.render = true
      if (marker.renders === 1 || marker.renders % 50 === 0) writeMarker()
    }

    // Structurally assignable to SidebarDeps; `on` needs the documented cast.
    const deps: Omit<SidebarDeps, "sessionID"> = {
      session: context.data.session,
      vcs: context.data.location.vcs,
      client: context.client,
      on: context.data.on as SidebarDeps["on"],
      location: context.location ?? context.data.location.default(),
    }

    const stores = new Map<string, SidebarData>()
    const storeFor = (sessionID: string): SidebarData => {
      const existing = stores.get(sessionID)
      if (existing) return existing
      const store = createSidebarData({ ...deps, sessionID }, options)
      stores.set(sessionID, store)
      return store
    }

    const unregister: Array<() => void> = []

    for (const spec of SECTIONS) {
      if (!spec.enabled(options)) continue
      const render = (input: { sessionID: string }) => {
        noteRender()
        return spec.render({
          store: storeFor(input.sessionID),
          options,
          width: rendererWidth,
        })
      }
      // Literal paths, so each claim matches one SlotClaim variant; the toggle
      // rule above stays the single place a section is skipped.
      if (spec.slot === "sidebar.content") {
        unregister.push(
          context.ui.slot({ append: "sidebar.content", render }),
        )
      } else {
        unregister.push(context.ui.slot({ append: "sidebar.footer", render }))
      }
      marker.sections.push(spec.id)
      if (!marker.slots.includes(spec.slot)) marker.slots.push(spec.slot)
    }

    // Registration-time write: section ids are final from here on, so a
    // headless run proves coverage even when nothing renders.
    writeMarker()

    return () => {
      for (const off of unregister.splice(0)) {
        try {
          off()
        } catch {
          // Teardown must be best-effort.
        }
      }
      for (const store of stores.values()) {
        try {
          store.dispose()
        } catch {
          // A hostile store must not make teardown throw.
        }
      }
      stores.clear()
      writeMarker()
    }
  },
})
