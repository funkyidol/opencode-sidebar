/**
 * OpenCode sidebar plugin.
 *
 * The real shell: a bounded per-session store map, a single ordered registration
 * table, and four contributions — `subagents`, `git` and `diff` on
 * `sidebar.content`, plus `footer` on `sidebar.footer`.
 *
 * Registration table (`SECTIONS`):
 *  - order is stable and is the order the marker records
 *    (`subagents,footer,git,diff`)
 *  - `enabled` is the only toggle rule (one field per section)
 *  - one append per section, one kept unregister function per append
 *  - `rows` reports the section's rendered row count for the marker
 *
 * Width: `context.renderer.width` is the whole terminal, not the sidebar band.
 * Rows are budgeted against `bandWidth(rendererWidth)` (see
 * `derive/columns.ts`), and that effective width is written to the marker so a
 * live run can be compared against the manual check.
 *
 * Data: stores are created lazily per routed `sessionID` and are bounded — the
 * previous route's store is disposed when the route changes, the map is capped,
 * and teardown sets a flag before disposing so a late render cannot resurrect an
 * undisposed store. `ctx.data.on` is cast because the host's `on` is generic
 * over event types, narrower than the injected `SidebarDeps["on"]` contract.
 *
 * Marker: written only when `OPENCODE_SIDEBAR_MARKER` is set. A live run with
 * the variable unset therefore does no filesystem I/O and never writes into the
 * project. When it is set, the marker is written at registration with the
 * section ids, again on render with the effective width, the per-section
 * rendered row counts, the active subagent row count and the spinner frame
 * index, and once more on teardown with `disposed: true`.
 */

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"

import { Plugin } from "@opencode/plugin/tui"

import {
  createSessionStores,
  type SidebarData,
  type SidebarDeps,
  type SidebarState,
} from "./data/index.ts"
import { bandWidth } from "./derive/columns.ts"
import { parseOptions, type SidebarOptions } from "./derive/options.ts"
import { diffLineCount, DiffSection } from "./sections/diff.tsx"
import { footerLineCount, FooterSection } from "./sections/footer.tsx"
import { gitLineCount, GitSection } from "./sections/git.tsx"
import { SubagentsSection, spinnerTicks, subagentActiveCount, subagentLineCount } from "./sections/subagents.tsx"
import { ERROR_MUTED, errorLine, safeRender } from "./sections/safe.ts"

/** Stable plugin id; the live config and the smoke harness rely on it. */
const PLUGIN_ID = "opencode-sidebar"

/** Terminal width used when the renderer does not report a usable one. */
const DEFAULT_WIDTH = 80

/**
 * Marker path, defined only when the harness sets `OPENCODE_SIDEBAR_MARKER`.
 * A live TUI run leaves it unset, so it never writes into the project and never
 * does synchronous filesystem work from the render loop.
 */
const MARKER_PATH =
  typeof process.env.OPENCODE_SIDEBAR_MARKER === "string" &&
  process.env.OPENCODE_SIDEBAR_MARKER.length > 0
    ? resolve(process.env.OPENCODE_SIDEBAR_MARKER)
    : undefined

type SectionID = "subagents" | "footer" | "git" | "diff"

type Marker = {
  id: string
  loaded: boolean
  slot: string
  slots: string[]
  sections: string[]
  render: boolean
  renders: number
  pid: number
  /** Effective sidebar band width the rows are budgeted against. */
  width: number
  /** Row counts actually rendered per section. */
  rendered: Record<SectionID, number>
  /**
   * Active subagent rows in the last subagents render, and the spinner tick
   * count that render drew. Both stay `0` until that section renders, so a
   * marker claiming an active row without a frame advance is a harness failure.
   */
  active: number
  frame: number
  /**
   * Per-section error strings from the last render. A smoke run that reports
   * errors is a failed fetch dressed up as a working section.
   */
  errors: Record<string, string>
  disposed?: boolean
}

/** Live evidence a section can add to the marker on every render. */
type MarkerEvidence = {
  readonly active?: number
  readonly frame?: number
}

/** Everything a section render needs; the shell owns store and width access. */
type SectionContext = {
  readonly store: SidebarData
  readonly options: SidebarOptions
  readonly width: () => number
  /** Report the spinner tick count so the marker can prove the tick advanced. */
  readonly onFrame: (ticks: number) => void
  /** Report the section's current line count so the marker matches the screen. */
  readonly onLines: (lines: number) => void
}

type SectionSpec = {
  /** Short id recorded in the marker and compared by `EXPECT_SECTIONS`. */
  readonly id: SectionID
  /** Slot to append to. Exactly one claim per section. */
  readonly slot: "sidebar.content" | "sidebar.footer"
  /** The single toggle rule. */
  readonly enabled: (options: SidebarOptions) => boolean
  /**
   * Rendered line count for a given band width, from the same helpers the section
   * draws with, so the marker cannot drift from the screen.
   */
  readonly rows: (state: SidebarState, options: SidebarOptions, width: number) => number
  /** Optional live evidence recorded next to the row count. */
  readonly evidence?: (
    state: SidebarState,
    options: SidebarOptions,
  ) => MarkerEvidence
  readonly render: (context: SectionContext) => unknown
}

/**
 * Registration order is the marker order: `subagents`, `footer`, `git`, `diff`.
 *
 * The footer is always registered (it summarises whichever sections are on),
 * and it sits before the git and diff sections, so the combined expectation
 * stays `subagents,footer,git,diff`. Content order is therefore subagents, git,
 * diff, with the footer completing the sidebar band.
 */
const SECTIONS: readonly SectionSpec[] = [
  {
    id: "subagents",
    slot: "sidebar.content",
    enabled: (options) => options.subagents,
    rows: (state, options) => subagentLineCount(state, options.maxSubagents),
    evidence: (state, options) => ({
      active: subagentActiveCount(state, options.maxSubagents),
      frame: spinnerTicks(),
    }),

    render: ({ store, options, width, onFrame, onLines }) => (
      <SubagentsSection
        onFrame={onFrame}
        onLines={onLines}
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
    rows: () => footerLineCount(),
    render: ({ store, options, width, onLines }) => (
      <FooterSection
        onLines={onLines}
        store={store}
        width={width}
        git={options.git}
        diff={options.diff}
      />
    ),
  },
  {
    id: "git",
    slot: "sidebar.content",
    enabled: (options) => options.git,
    rows: (state, _options, width) => gitLineCount(state, width),
    render: ({ store, width }) => <GitSection store={store} width={width} />,
  },
  {
    id: "diff",
    slot: "sidebar.content",
    enabled: (options) => options.diff,
    rows: (state, options, width) => diffLineCount(state, options.maxDiffFiles, width),
    render: ({ store, options, width, onLines }) => (
      <DiffSection
        onLines={onLines}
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

    // The effective width every section budgets against: the sidebar band, not
    // the whole terminal.
    const width = () => bandWidth(rendererWidth())
    const widthOf = () => width()

    const marker: Marker = {
      id: PLUGIN_ID,
      loaded: true,
      slot: typeof context.ui.slot,
      slots: [],
      sections: [],
      render: false,
      renders: 0,
      pid: process.pid,
      width: width(),
      rendered: { subagents: 0, git: 0, diff: 0, footer: 0 },
      errors: {},
      active: 0,
      frame: 0,
    }

    const writeMarker = () => {
      // No env var, no file: a live run must not write into the project.
      if (MARKER_PATH === undefined) return
      try {
        mkdirSync(dirname(MARKER_PATH), { recursive: true })
        writeFileSync(MARKER_PATH, `${JSON.stringify(marker, null, 2)}\n`)
      } catch {
        // A marker write failure must never take down the sidebar.
      }
    }

    /**
     * Record one render: bump the counter, record the section's rendered row
     * count, the effective width and any evidence the section supplies (the
     * subagent active count and spinner frame), and rewrite the marker so the
     * smoke harness can observe `render: true`. Writes are sparse — the first
     * render, the first spinner tick and every 50th render — so a hot slot
     * cannot become a write storm. This only ever runs with a marker path, i.e.
     * under the harness.
     */
    /** Record the snapshot's error flags: a failed fetch must not look healthy. */
    const noteErrors = (state: SidebarState) => {
      const next: Record<string, string> = {}
      for (const [section, message] of Object.entries(state.errors)) {
        if (typeof message === "string" && message.length > 0) next[section] = message
      }
      marker.errors = next
    }

    /**
     * Record a spinner tick and flush it while the run is still live. Waiting for
     * teardown to write the frame would make `frame > 0` a lie about drawing.
     */
    const noteFrame = (ticks: number) => {
      if (!Number.isFinite(ticks) || ticks <= marker.frame) return
      marker.frame = Math.floor(ticks)
      if (marker.frame % 10 === 0) writeMarker()
    }

    /**
     * Sections report their live line count after each state change. The slot
     * render runs once at mount, when the first snapshot is still empty, so the
     * registration-time count alone would describe a screen nobody sees.
     */
    const noteLines = (sectionID: SectionID) => (lines: number) => {
      if (!Number.isFinite(lines) || lines < 0) return
      const next = Math.floor(lines)
      if (marker.rendered[sectionID] === next) return
      marker.rendered[sectionID] = next
      writeMarker()
    }

    const noteRender = (
      sectionID: SectionID,
      lineCount: number,
      evidence?: MarkerEvidence,
    ) => {
      marker.renders += 1
      marker.render = true
      marker.width = width()
      marker.rendered[sectionID] = lineCount
      if (evidence?.active !== undefined) marker.active = evidence.active
      if (evidence?.frame !== undefined) marker.frame = evidence.frame
      if (
        marker.renders === 1 ||
        marker.renders % 50 === 0 ||
        marker.frame === 1
      ) {
        writeMarker()
      }
    }

    // Structurally assignable to SidebarDeps; `on` needs the documented cast.
    const deps: Omit<SidebarDeps, "sessionID"> = {
      session: context.data.session,
      vcs: context.data.location.vcs,
      client: context.client,
      on: context.data.on as SidebarDeps["on"],
      location: context.location ?? context.data.location.default(),
    }

    // Bounded and route-aware: see `createSessionStores`.
    const stores = createSessionStores(deps, options)

    const unregister: Array<() => void> = []

    for (const spec of SECTIONS) {
      if (!spec.enabled(options)) continue
      const render = (input: { sessionID: string }) => {
        const store = stores.storeFor(input.sessionID)
        // After teardown there is no store to render into; returning nothing is
        // the only honest answer, and it never creates an undisposed store.
        if (store === undefined) return null
        // One bad section becomes one error row; its siblings keep drawing.
        return safeRender(
          () => {
            const state = store.getState()
            const band = widthOf()
            noteRender(spec.id, spec.rows(state, options, band), spec.evidence?.(state, options))
            noteErrors(state)
            return spec.render({
              store,
              options,
              width,
              onFrame: noteFrame,
              onLines: noteLines(spec.id),
            })
          },

          (error) => (
            <text fg={ERROR_MUTED}>{errorLine(spec.id, error, width())}</text>
          ),
          spec.id,
          width(),
        )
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
      // The store registry sets its own torn-down flag before disposing, so a
      // render that races teardown cannot resurrect a store.
      stores.dispose()
      for (const off of unregister.splice(0)) {
        try {
          off()
        } catch {
          // Teardown must be best-effort.
        }
      }
      // Only with the env var set: a passing marker is not rewritten in a live
      // run, and `disposed` is recorded for the harness.
      if (MARKER_PATH !== undefined) {
        marker.disposed = true
        // Read the count after the sections unmount: the timer stops, the counter
        // stays, so the harness can prove the spinner ran.
        marker.frame = spinnerTicks()
        writeMarker()
      }
    }
  },
})
