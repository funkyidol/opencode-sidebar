# Feasibility: OpenCode sidebar upgrade (subagents, git, diffs)

Date: 2026-12-11
Environment: OpenCode `v2.5.1` (Homebrew, `opencode-v2`), macOS arm64, Node `v26.15.0`, no Bun.

## Question

Can a sidebar showing subagent details and status, git status and a diff summary be built
as an OpenCode extension, and on which surface?

## Verdict

**Feasible for the TUI sidebar. Recommended.** A TUI plugin can append to `sidebar.content`
and `sidebar.footer`, and the plugin context already exposes session hierarchy, session
status, cost, VCS branch and the full server client (session diff, VCS status). A local
plugin needs **no build step and no runtime dependencies** — TypeScript/TSX is loaded and
transformed by the host, and `solid-js` / `@opentui/*` resolve to the host's instances.

Feasible but weaker for OpenCode Desktop: there is no left-sidebar slot, only a tabbed
panel in the session's side region.

Not feasible at all without an upstream change: injecting into the Desktop **left** sidebar
(project/session list). No plugin slot targets it; the only handle is
`ctx.layout.sidebar.opened()`.

## Evidence

### TUI surface

- Slot list includes `sidebar.content` and `sidebar.footer`:
  `app`, `home.footer`, `home.footer.status`, `prompt.footer`, `prompt.footer.status`,
  `prompt.footer.file`, `session.composer.top`, `sidebar.content`, `sidebar.footer`.
  Placements: `prepend`, `append`, `before`, `after`, `replace`; returns an unregister fn.
- The slot render receives `{ sessionID }`, so the sidebar is session-scoped and reactive.
- Session data: `data.session.list/get/root/family/status/cost`, `pending`, `message`,
  `permission`, `form`.
- VCS data: `data.location.vcs.info(location)` → `{ provider?, branch }`.
- Full generated client on `context.client` (works against remote servers too).
- Events: `data.on(type, fn)` / `data.listen(fn)` for `session.execution.started/succeeded/...`,
  `vcs.branch.updated`, `permission.asked`, etc.
- Storage (`storage.store` / `storage.memory`), keymap layers, `ui.panel.open(...)` for a
  full drill-down panel later, `ui.toast`, `ui.dialog`.

Sources: <https://opencode.ai/docs/build/plugins/cli/>, <https://opencode.ai/docs/cli/plugins/>.

### Desktop GUI surface

- Extension point is `Panel` with `region: "side"` — tabs in the session's side region
  (right pane), draggable to a bottom pane. No left-sidebar slot.
- `ctx.use(Changes)` from `@opencode/plugin/gui/review` gives `details(session)` (uncommitted
  changes as `FileDiffInfo[]` with `file`, `additions`, `deletions`, `status`), `diffs()`,
  `kinds()`, `focus()`, `open()`.
- `MountedSession.background` lists the session's running subagents and shell commands.
- Costs a build step: `./gui-experimental` must be one prebuilt CommonJS file via the Vite
  preset (`vite`, `vite-plugin-solid`, `solid-js`), and the API is explicitly experimental.

Sources: <https://opencode.ai/docs/build/plugins/gui/>.

### Server API (surface-independent)

Verified against <https://opencode.ai/docs/openapi.json>:

| Need | Endpoint | Notes |
| --- | --- | --- |
| Git branch | `GET /api/vcs/branch` | `location[directory]` optional |
| Git status + line counts | `GET /api/vcs/status` | `Vcs.FileStatus[]`: `file`, `additions`, `deletions`, `status: added\|deleted\|modified` |
| Working-copy diff | `GET /api/vcs/diff` | same shape with patches |
| Session-turn diff | `GET /api/session/{id}/diff` | `FileDiff.Info[]` with `patch`, `from`/`to` message IDs |
| Subagent sessions | `GET /api/session?parentID=<id>` | `null` = roots only |
| Running sessions | `GET /api/session/active` | map `ses… → { type: "running" }` |
| Session detail | `Session.Info` | `parentID`, `title`, `agent`, `model`, `cost`, `tokens`, `time`, `outcome`, `revert` |

`Session.Info` fields are the source for a subagent row: agent, model, cost, tokens, outcome.

### Empirical spike (run 2026-12-11)

A throwaway plugin at `~/.config/opencode/plugins/paf-feasibility-test/tui.tsx` — one file,
no `package.json`, no `node_modules` — containing:

```tsx
import { writeFileSync } from "node:fs"
import { createSignal } from "solid-js"
import { Plugin } from "@opencode/plugin/tui"

export default Plugin.define({
  id: "paf.feasibility",
  setup(context) {
    const [n] = createSignal(3)
    writeFileSync("/tmp/paf-plugin-loaded.txt", `loaded n=${n()} sidebar=${typeof context.ui.slot}`)
    context.ui.slot({ append: "sidebar.content", render: () => <text>paf feasibility</text> })
  },
})
```

Result: plugin loaded, TSX transformed, `solid-js` resolved to the host instance, slot API
present (`loaded n=3 sidebar=function`). The host was launched in a pseudo-tty
(`script -q /dev/null opencode`) and shut down after 12s. Artifacts removed afterwards.

The binary embeds OpenTUI's runtime plugin support with
`@opencode/plugin/tui → { Plugin, PluginContextProvider, usePlugin }` and preserves
`solid-js`, `solid-js/store`, `@opentui/solid` as shared modules, which is why no local
install is required.

## Design constraints this implies

1. **Renderer only in the sidebar band.** The panel is narrow; each section needs a
   one-line summary plus a bounded row list (`maxSubagents`, `maxDiffFiles`).
2. **`session.sidebar` must not be `hide`.** The user's `~/.config/opencode/cli.json` has
   `{"session": {"sidebar": "hide"}}`; allowed values are `auto` and `hide`. At `auto` the
   sidebar only shows when the terminal is wide enough. Making the new content visible is a
   config change and needs explicit approval.
3. **Refresh cost.** The sidebar updates often. Deriving rows must be pure and cheap, and
   network-backed data (`vcs.status`, `session.diff`) must be throttled and event-driven,
   not polled per render.
4. **Isolation.** A throwing `render`/effect must not take down the sidebar; keep derivation
   pure and wrap data fetch failures into empty sections.
5. **No build, no Bun.** Node 26 runs `.ts` tests natively (verified). Typecheck via `tsc`.

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Sidebar slot is narrow and may not scroll | Sections clipped | Bounded rows + truncation; validate in phase 1 with real content |
| `data.location.vcs.info` may be branch-only, not status | Git counts need the client | Use `client.vcs.status` / `client.session.diff` with throttle |
| Subagent "status" may lag until an event arrives | Stale rows | Seed from `session.status`/`/api/session/active`, refresh on `session.execution.*` |
| Double Solid instance if deps are installed locally | Broken reactivity | Rely on host-shared modules; drop local `solid-js` if phase 1 shows a problem |
| Plugin API is versioned to the CLI | Breakage on upgrade | Pin dev types to `@opencode/plugin@2.5.1`, smoke-test after upgrades |
| Rebuild/reload behaviour on edit | Iteration friction | Config edits reload plugins live; `--watch` not needed |

## Recommendation

Build a TUI-only plugin package, `opencode-sidebar`, in its own repo, loaded from
`cli.json` by absolute path:

- Three independently toggleable sections via plugin `options`
  (`subagents`, `git`, `diff`, plus row limits), defaulting to all on.
- Subagents from `session.family(id)` + `Session.Info` + running status, rendered as an
  indented tree with agent, cost and state.
- Git from `vcs.branch` + `vcs.status` (branch, ahead/behind if available, changed count,
  `+adds/-dels` totals).
- Diff summary from `vcs.status` rows (per-file `+/-`), with the session-turn diff as a
  follow-up option.
- Pure derivation functions in their own module so they are unit-testable with
  `node --test`, with rendering kept thin.
- A previous `ui.panel.open("opencode-sidebar.details")` drill-down can come later; it is
  out of scope for v1.

Non-goals for v1: Desktop GUI panel, editing git state, driving subagents from the sidebar,
injecting into the TUI session list itself.
