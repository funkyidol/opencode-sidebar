---
schema: 1
plan: opencode-sidebar
status: complete
profile: standard
research: [docs/research/opencode-sidebar-feasibility.md]
created: "2026-12-11"
base_revision: HEAD
preexisting_dirty: []
git:
  checkpoints: phase
budget:
  max_phases: 8
  max_repair_attempts: 2
  max_review_rounds: 2
amendments:
  - phase: P06
    paths:
      - src/sections/subagents.tsx
      - src/sections/git.tsx
      - src/sections/diff.tsx
      - src/sections/footer.tsx
      - src/derive/columns.ts
      - src/derive/footer.ts
      - src/data/index.ts
      - scripts/smoke.sh
      - tests/columns.test.ts
      - tests/footer.test.ts
      - tests/refresh.test.ts
    reason: P04/P05 render review defects (band width, store eviction, teardown race, marker honesty, subagent column budget) plus the marker instrumentation that makes the smoke test meaningful.
phases:
  - id: P01
    name: Package skeleton and load spike
    depends_on: []
    phase_base: 9cb37e145321621a58640549cd6f84265ef7a03b
    scope:
      - package.json
      - package-lock.json
      - tsconfig.json
      - .gitignore
      - src/tui.tsx
      - src/env.d.ts
      - scripts/smoke.sh
      - scripts/smoke.selftest.sh
      - docs/notes/plugin-loading.md
    acceptance:
      - npm install succeeds with npm only and produces a lockfile; typescript and @opencode/plugin pinned at 2.5.1 are the only devDependencies and dependencies is empty. npm 11 skips the peer set (solid-js, @opentui/*, electron, vite), verified on 2026-12-11, so no peer package lands in node_modules.
      - The package declares exports with the subpath ./tui mapped to ./src/tui.tsx and declares no build, bundler or postinstall script.
      - tsconfig.json sets target ES2022, module preserve, moduleResolution bundler, jsx preserve with no jsxImportSource, strict, noEmit, skipLibCheck, allowImportingTsExtensions and erasableSyntaxOnly, and includes only src.
      - src/env.d.ts declares the ambient JSX.IntrinsicElements the sections use plus a module "solid-js" shim for the primitives it uses, and nothing under src imports solid-js or @opentui at runtime. Verified 2026-12-11: this configuration typechecks a TSX slot component with no solid-js or @opentui package installed.
      - npx tsc --noEmit -p tsconfig.json passes against the skeleton module.
      - The default export is Plugin.define with a stable id, and setup appends one marker section to sidebar.content and keeps the returned unregister function.
      - With the TUI launched in a pseudo-tty under OPENCODE_CLI_CONFIG_CONTENT, the marker file (inside the repo, default .smoke/marker.json, overridable through OPENCODE_SIDEBAR_MARKER) reports loaded true, typeof ctx.ui.slot, the registered slot names, whether a render ran and a render-call counter.
      - The spike records in docs/notes/plugin-loading.md which cli.json shape loads a local plugin by absolute path, and whether the sidebar.content render function is observable in a headless pseudo-tty.
      - If the render is not observable in a pseudo-tty, that record states it plainly and the automated proof downgrades to slot registration plus a successful append call; rendered output is then proven once by the approval-gated manual check in P06 and recorded in docs/notes/verification.md.
      - The recorded loading shape must be expressible in cli.json as a plugin entry by absolute path. If only the plugins/ discovery directory works, P01 stops and escalates with an amendment instead of letting the live-config step fail at P06.
      - If no tested config shape loads the plugin, P01 stops and escalates instead of drifting toward P06.
      - scripts/smoke.sh retries inside the script, making up to 3 attempts with a bounded marker wait, deleting the marker before each attempt, terminating the TUI after a fixed window, and failing only when all attempts fail.
      - scripts/smoke.sh fails on any captured line matching its documented plugin-load error patterns, and it touches no path outside the repo and the temp config directory it creates.
      - Three consecutive runs of bash scripts/smoke.sh pass and a deliberately broken src/tui.tsx copy makes it fail, so the harness is not a pass-through. The negative control ships as scripts/smoke.selftest.sh, which builds the broken copy inside the temp directory and asserts a non-zero exit; it never modifies src/.
    checks:
      - id: typecheck
        command: npx tsc --noEmit -p tsconfig.json
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 180
        required: true
      - id: smoke-load
        command: bash scripts/smoke.sh
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 600
        required: true
      - id: smoke-selftest
        command: bash scripts/smoke.selftest.sh
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 600
        required: true
    status: verified
  - id: P02
    name: Pure derivation layer
    depends_on: [P01]
    phase_base: f4ed96fabbfb88c321abab8cf80cd741fae4054b
    scope:
      - src/derive/options.ts
      - src/derive/text.ts
      - src/derive/subagents.ts
      - src/derive/git.ts
      - src/derive/diff.ts
      - tests/options.test.ts
      - tests/text.test.ts
      - tests/subagents.test.ts
      - tests/git.test.ts
      - tests/diff.test.ts
    acceptance:
      - parseOptions accepts undefined, a partial object and a hostile object, and always returns booleans for subagents, git and diff plus integer row limits, defaulting to all three enabled.
      - Limits are clamped so zero, negative, non-integer, NaN and oversized values fall back to a documented default or ceiling, and each case has a test.
      - buildSubagentRows turns plain objects carrying id, parentID, agent, model, cost, status and start time into rows with a depth field, parents before children, siblings ordered by start time and a short status label.
      - buildSubagentRows honours maxSubagents and reports a hidden-row count instead of dropping rows silently.
      - buildGitSummary takes a branch string and a plain file list and returns branch text, changed-file count and add and delete totals, and an empty file list returns a clean row without throwing.
      - buildDiffSummary returns at most maxDiffFiles rows with per-file add and delete counts plus an overflow count (rendered as a row in P05) when the input is longer, and tolerates missing numeric fields.
      - Truncation helpers in src/derive/text.ts measure display columns, with tests covering exact width, over-width with an ellipsis and a width below the ellipsis.
      - No module under src/derive imports solid-js, @opencode/plugin, node builtins or the server client, so the layer is testable from plain objects.
      - Tests import sources with explicit .ts extensions and run under node --test tests/ on Node v26 with no transpiler.
    checks:
      - id: typecheck
        command: npx tsc --noEmit -p tsconfig.json
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 180
        required: true
      - id: unit
        command: node --test tests/
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 300
        required: true
    status: verified
  - id: P03
    name: Data wiring with injected context
    depends_on: [P02]
    phase_base: f8199848aa141d654ae67f458a58b2846a3ef0dd
    scope:
      - src/data/session.ts
      - src/data/vcs.ts
      - src/data/refresh.ts
      - src/data/index.ts
      - tests/session.test.ts
      - tests/vcs.test.ts
      - tests/refresh.test.ts
    acceptance:
      - createSidebarData takes an injected context and options, so tests can supply fakes for data.session.family, data.session.status, data.session.cost, data.location.vcs.info, data.on and the client methods vcs.status and session.diff.
      - Subagent rows are seeded from family and status for the active session ID and recomputed when session.execution.started or session.execution.succeeded fires for a session inside that family.
      - The git summary takes branch from location.vcs.info(location) and counts from client.vcs.status, refreshing on vcs.branch.updated plus a fallback interval governed by a documented throttle window.
      - Diff rows default to the working copy from client.vcs.status, matching the research recommendation, and use client.session.diff only when options.diffSource is "session".
      - Refreshes coalesce, so two triggers inside one throttle window produce one client call and concurrent calls share one in-flight promise, asserted by call counts on the fake client.
      - A rejected client promise or rejecting event handler yields an error flag for that section only, keeps the previous section data so the UI can mark it stale, and never throws out of the data layer, with tests covering rejection for both client methods plus a timeout for a client call that never settles.
      - Every subscription exposes a dispose function that removes the fake listeners, asserted in tests.
      - No module under src/data imports TUI or JSX code, so node --test covers it without a renderer.
    checks:
      - id: typecheck
        command: npx tsc --noEmit -p tsconfig.json
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 180
        required: true
      - id: unit
        command: node --test tests/
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 300
        required: true
    status: verified
  - id: P04
    name: Subagent section and footer summary
    depends_on: [P03]
    phase_base: 6183f2f7a503d47ac569c82ee0d602de18aadeec
    scope:
      - src/sections/subagents.tsx
      - src/sections/footer.tsx
      - src/derive/footer.ts
      - src/tui.tsx
      - tests/footer.test.ts
    acceptance:
      - src/derive/footer.ts turns derived state into one bounded line with branch, changed-file count and add and delete totals, with unit tests for clean, dirty and error states.
      - The subagent section renders a header plus at most maxSubagents rows showing depth indentation, truncated title, agent, cost and status, and renders one quiet placeholder when the family is empty.
      - With options.subagents false the section is not registered at all, and that toggle rule is expressed once so the P05 sections reuse it.
      - src/tui.tsx registers exactly one append handler on sidebar.content for the subagent section and one on sidebar.footer for the summary, keeps both unregister functions and calls them on teardown.
      - Registration order is stable, each section id is written to the marker file at registration time (not render time, so a headless run still proves coverage), and render invocations only increment a counter.
      - The footer line is truncated to the current width and never exceeds one row.
      - The smoke harness compares registered ids against EXPECT_SECTIONS and fails when an id is missing or unexpected.
    checks:
      - id: typecheck
        command: npx tsc --noEmit -p tsconfig.json
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 180
        required: true
      - id: unit
        command: node --test tests/
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 300
        required: true
      - id: smoke-sections
        command: EXPECT_SECTIONS=subagents,footer bash scripts/smoke.sh
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 600
        required: true
    status: verified
  - id: P05
    name: Git and diff sections with width budget
    depends_on: [P04]
    phase_base: 9ade73a47e3ee03a75b49b0ce21c1836dcfad679
    scope:
      - src/sections/git.tsx
      - src/sections/diff.tsx
      - src/derive/columns.ts
      - src/tui.tsx
      - tests/columns.test.ts
    acceptance:
      - The git section shows one header row with branch, changed-file count and add and delete totals, and renders a single clean row when the tree is clean.
      - The diff section lists at most maxDiffFiles files with per-file add and delete counts, a status marker per file and an overflow row reporting the hidden count.
      - src/derive/columns.ts computes the file column width from an available column count, and tests cover 24, 40, 60 and 120 columns, asserting that numeric columns survive while the path column shrinks first.
      - Every rendered row respects the available width as measured by the truncation helper, and the narrow-width tests assert no row exceeds that width.
      - Both sections are independently toggleable through options.git and options.diff, default on, and are skipped entirely when disabled.
      - src/tui.tsx appends the two new handlers to sidebar.content in a documented order with the subagent section first, keeping all unregister functions.
      - The smoke harness reports four section ids, proving every section registers together with no load error.
    checks:
      - id: typecheck
        command: npx tsc --noEmit -p tsconfig.json
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 180
        required: true
      - id: unit
        command: node --test tests/
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 300
        required: true
      - id: smoke-all-sections
        command: EXPECT_SECTIONS=subagents,footer,git,diff bash scripts/smoke.sh
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 600
        required: true
    status: verified
  - id: P06
    name: Live integration, isolation and performance guard
    depends_on: [P05]
    phase_base: 9f019471e9ba8eaba2f7342e647aef616ab76b66
    scope:
      - src/sections/safe.ts
      - src/tui.tsx
      - scripts/live-config.sh
      - tests/safe.test.ts
      - tests/perf.test.ts
      - docs/notes/verification.md
    acceptance:
      - Every section is registered through a safe wrapper that catches a throw from derivation or render and substitutes one error row, so one failing section cannot take down the sidebar or its siblings.
      - A test feeds a deriver that throws and asserts the wrapper returns an error row while the other sections still register.
      - Plugin options are parsed once at setup by the P02 parseOptions function, with no second parser added in P06, and a test asserts the client call count does not grow with render count.
      - A performance test derives 200 subagent rows and 500 diff files 50 times, takes the median, and fails above 5 ms per subagent derivation and 8 ms per diff derivation, naming the measured value in the failure message.
      - scripts/live-config.sh is dry-run by default and prints the exact edit it would apply to ~/.config/opencode/cli.json, writing only when invoked with --apply, which is a manual step performed by the user after explicit approval.
      - The script uses the cli.json shape recorded by the P01 spike and adds the plugin entry by absolute path while setting session.sidebar to auto, leaving other keys unchanged.
      - The script supports --rollback and --rollback --dry-run, printing or applying removal of the plugin entry and the restore of session.sidebar to hide.
      - docs/notes/verification.md records the commands run, their results, the measured sidebar width threshold, the approved live config diff and the rollback procedure.
      - After the approved apply, one interactive run at a documented terminal size shows the three sections and the footer line in the sidebar, and the result is recorded in docs/notes/verification.md with the terminal size and the width threshold at which auto hides the sidebar.
      - No check in this plan modifies a file outside the repo; the only out-of-repo write is the approval-gated manual apply.
    checks:
      - id: typecheck
        command: npx tsc --noEmit -p tsconfig.json
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 180
        required: true
      - id: unit
        command: node --test tests/
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 300
        required: true
      - id: smoke-all-sections
        command: EXPECT_SECTIONS=subagents,footer,git,diff bash scripts/smoke.sh
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 600
        required: true
      - id: live-apply-dry-run
        command: bash scripts/live-config.sh --dry-run
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 60
        required: true
      - id: live-rollback-dry-run
        command: bash scripts/live-config.sh --rollback --dry-run
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 60
        required: false
    status: verified
final_checks:
  - id: final-typecheck
    command: npx tsc --noEmit -p tsconfig.json
    cwd: /Users/kshitij/git/opencode-sidebar
    timeout_s: 180
    required: true
  - id: final-tests
    command: node --test tests/
    cwd: /Users/kshitij/git/opencode-sidebar
    timeout_s: 300
    required: true
  - id: final-smoke
    command: EXPECT_SECTIONS=subagents,footer,git,diff bash scripts/smoke.sh
    cwd: /Users/kshitij/git/opencode-sidebar
    timeout_s: 600
    required: true
  - id: final-live-dry-run
    command: bash scripts/live-config.sh --dry-run
    cwd: /Users/kshitij/git/opencode-sidebar
    timeout_s: 60
    required: false
final_status: verified
---

# OpenCode TUI sidebar: subagents, git and diff sections

## Notes

- **Dev vs live loading (measured in P01).** `cli.json` uses a `plugins` list — plural — and each local entry is the absolute path of the plugin **directory**, not of `src/tui.tsx`. Every automated check sets `OPENCODE_CLI_CONFIG_CONTENT` to `{"plugins":[absolute plugin directory],"session":{"sidebar":"auto"}}`, so no check reads or writes `~/.config`. Live use is the same entry in `~/.config/opencode/cli.json`, written only by the approval-gated P06 step. Details: `docs/notes/plugin-loading.md`.
- **`session.sidebar` is `auto` in the current config** (the earlier `hide` no longer applies). At `auto` the sidebar is width-gated, so the exact threshold is measured in P06 and the manual check records its terminal size.
- **Rollback.** Remove the plugin entry from `~/.config/opencode/cli.json` (or run `bash scripts/live-config.sh --rollback`) and set `session.sidebar` back to `hide`. Deleting the repo is also sufficient: nothing is installed globally and there is no build output.

## Goal

Ship `opencode-sidebar`, a TUI-only OpenCode plugin in this repo, that appends three independently toggleable sections to the `sidebar.content` slot plus a one-line summary to `sidebar.footer`: a subagent tree with status, agent and cost; a git line with branch, changed-file count and add and delete totals; and a per-file diff summary. The package has no build step, no runtime dependencies and no local SolidJS install, is loaded from `cli.json` by absolute path, and keeps derivation pure so it is unit-testable under `node --test`.

## Scope

- In scope: the plugin package (`package.json` with a `./tui` export, `tsconfig.json`, `src/`), pure derivation modules, data wiring over the plugin context and server client, thin TSX rendering, a pseudo-tty smoke harness driven by `OPENCODE_CLI_CONFIG_CONTENT`, unit tests on Node v26, and a dry-run live config script.
- In scope: plugin `options` for section toggles and row limits, with defaults and clamps.
- Out of scope: any bundler or build output, Bun, a local `solid-js` install, and runtime dependencies.
- Out of scope: writing `~/.config/opencode/cli.json` automatically or changing it without explicit user approval.

## Non-goals

- The OpenCode Desktop GUI panel and any attempt to inject into the Desktop left sidebar, documented as infeasible in the research.
- Driving or spawning subagents from the sidebar, editing git state, staging or committing.
- A `ui.panel.open` drill-down view, keymap layers, or persistence through `storage`.
- Polling the server per render.

## Assumptions

- The installed CLI is OpenCode v2.5.1 on `PATH` as `opencode` on macOS arm64, and the research spike still reflects its behaviour.
- Node is v26.15.0, so `.ts` type stripping and `node --test` work without a transpiler and `node --test tests/` discovers the `*.test.ts` files.
- `npm install` has network access in P01 to fetch `typescript` and `@opencode/plugin` at 2.5.1.
- The host transforms `.tsx` at load and shares its `solid-js` instance, so no local install is needed; the spike showed this for `solid-js` and `@opencode/plugin/tui`, and P01 re-verifies it. `@opentui/solid` sharing and the available JSX intrinsics are recorded by P01 rather than assumed.
- Proven in P01 rather than assumed here: the `cli.json` shape that loads a local plugin by absolute path, that the installed binary honours `OPENCODE_CLI_CONFIG_CONTENT`, that the `sidebar.content` render function runs in a headless pseudo-tty, and which JSX intrinsics are available for layout.
- A terminal wide enough for `session.sidebar: auto` exists for the P06 manual check.

## Decisions

- **Pure derivation separated from rendering.** `src/derive/*` maps plain objects to rows and `src/sections/*` only formats them into elements. That is the only way to get real coverage without a renderer, and it bounds render-time cost.
- **No local `solid-js`.** The host shares its instance and a second copy would break reactivity. If P01 shows a resolution problem, the fallback lands as an amendment rather than a silent dependency.
- **Ambient JSX and `solid-js` types instead of installed types.** `src/env.d.ts` declares `JSX.IntrinsicElements` and a minimal `solid-js` module shim. Verified 2026-12-11: with only `typescript` and `@opencode/plugin` installed, `tsc` passes on a TSX slot component. Cost: JSX attributes are loosely typed; gain: one Solid instance and no bundled dependencies. Upgrade path: add `@opentui/solid` and `solid-js` as devDependencies and restore `jsxImportSource` if the looseness hides a real bug.
- **Working-copy diff by default.** `options.diffSource` defaults to `"working"` (`client.vcs.status`), which is what a diff summary means outside a review; `"session"` switches to the turn diff. The research recommended working copy first.
- **One small append per section instead of one large append.** Independent toggles then mean "do not register", and a broken section can be skipped at registration time.
- **Network data is throttle-gated and event-driven.** `client.vcs.status` and `client.session.diff` are fetched on events plus a bounded fallback interval, never per render, and concurrent refreshes coalesce.
- **`@opencode/plugin` stays a devDependency for types only.** The runtime import is satisfied by the host.
- **The smoke harness retries inside the script.** The runner sees one command with a 600 second timeout, and flakiness is absorbed by 3 in-script attempts with marker polling.
- **Live config is a script with a dry run**, so the diff is reviewable and the apply is a deliberate, approved action.

## Risks

- The sidebar band may be narrow or non-scrolling and clip rows. Mitigation: bounded rows, a width budget in P05, truncation tests at 24 columns.
- A headless harness may never render the sidebar, so "content renders" cannot be proven from pixels. Mitigation: P01 establishes what is observable and the plan falls back to registration-plus-marker evidence recorded in `docs/notes/plugin-loading.md`.
- Subagent status can lag until an event arrives. Mitigation: seed from `family` plus `status` and refresh on `session.execution.*`.
- A throwing render or effect could break the sidebar. Mitigation: the P06 safe wrapper plus tests.
- Plugin API churn between CLI versions. Mitigation: dev types pinned at 2.5.1 and a smoke run after every upgrade.
- `OPENCODE_CLI_CONFIG_CONTENT` may not be the supported hook. Mitigation: P01 proves it, and P06 stops instead of writing the real config if it does not.

## Research

- `docs/research/opencode-sidebar-feasibility.md` holds the documented slot list and data surface (re-checked empirically in P01), the server endpoints, the empirical spike and the constraints this plan encodes.

## Review log

- 2026-12-11, author, draft. No verdict yet.
- 2026-12-11, reviewer, block. Blocking: P01 typecheck criterion contradictory with no local `solid-js`; npm peer auto-install; unproven loading mechanism and circular render proof. Major: type-stripping syntax, negative control without a command, unfixed perf budget, diff source inverted against research, two option parsers, `@opentui` overclaim, escalation gap for non-`cli.json` shapes.
- 2026-12-11, coordinator, resolved. Re-ran the checks: npm 11 installs no peer package (verified), `node --test tests/` discovers `.test.ts` on Node v26 (verified), `src/env.d.ts` shims typecheck with zero peers (verified). Per-phase checks now cover the negative control (`scripts/smoke.selftest.sh`), a numeric perf ceiling, a manual render proof in P06, `erasableSyntaxOnly`, a single options parser, `cli.json`-expressible loading with escalation, and working-copy diff as the default. Remaining reviewer minors are folded in or accepted as notes.
- 2026-12-11, reviewer, P02, approve-with-changes. Blocking none. Major: `displayWidth` counted code points, not terminal columns, while P05's width assertion depends on it; cycle members could be emitted before their parent and the cycle test could not detect it. Minor: unguarded ids collapsed rows, git `changed` disagreed with the diff row set, non-finite `max` meant three different things, status vocabulary undocumented, plan phase log stale. All fixed and re-verified except the documentation-only items.
- 2026-12-11, measurement, P01/P02: evidence and review both read the runner logs, not worker summaries.
- 2026-12-11, reviewer, P04/P05, changes requested. Blocking: rows budgeted against the terminal width instead of the sidebar band; the store map grew per session with listeners and a 15s timer that were never disposed; teardown could be followed by a render that recreated an undisposed store. Major: marker written into the project on live runs and inside the render path; footer claimed "clean" with git disabled; subagent rows bypassed the width budget; a failed section looked clean instead of stale. Also: the smoke test passed if every section rendered an empty string.
- 2026-12-11, coordinator, resolved in P06 (amended scope). Band width, bounded store registry with a teardown guard, marker instrumentation asserting per-section rendered rows plus width, subagent column routing, footer source gating, last-good rows on subagent failure, and column edge cases. Perf and isolation landed in P06 proper. Re-verified at 177 tests and a smoke pass that now fails on empty sections.

## Phase log

### P01

- 2026-12-11: verified, 3/3 checks (typecheck, smoke-load, smoke-selftest). Loading contract measured and recorded in `docs/notes/plugin-loading.md`: `cli.json` `plugins` (plural) with a plugin **directory** entry; `-s <id>` only continues an existing session, so the harness creates one idempotently with `POST /api/session`. Render is observable headlessly (`render: true`, `renders: 1`, `sidebar spike renders=1` on screen). A deliberately broken copy fails the harness, so the negative control holds.
- Two plan assumptions were corrected during the phase before verification: the loading shape (`plugins` + directory, not a file) and `session.sidebar` (currently `auto`, not `hide`).

### P02

- 2026-12-11: verified, 2/2 checks (typecheck, 80 unit tests). Delivered `src/derive/{options,text,subagents,git,diff}.ts` with a stable API: `parseOptions`, `displayWidth`/`truncate`, `buildSubagentRows`, `buildGitSummary`, `buildDiffSummary`. No TUI, client or node imports, so `node --test` covers the layer honestly.
- Review round 1 (approve-with-changes) found: code-point width instead of terminal columns, cycle members emitted before their parent, unguarded ids collapsing rows, `changed` counting entries the diff section skips, and three different meanings for a non-finite `max`. All five fixed plus throwing-getter hardening; re-verified at 80 tests. `truncate` is now column-correct: a CJK/emoji row can no longer overflow the width P05 asserts.

### P03

- 2026-12-11: verified, 2/2 checks (typecheck, 128 unit tests). `createSidebarData(deps, options)` with `getState`/`subscribe`/`refresh`/`dispose`, all dependencies injected so tests use fakes and an injected clock. Real client signatures confirmed against `@opencode/client` 2.5.1: `vcs.status` returns `{location, data: VcsFileStatus[]}`, `session.diff` resolves to a bare `FileDiffInfo[]`.
- Review round 1 (changes requested) found a hung client wedging refresh forever, a failed fetch rendering as a confidently clean tree, unbounded subagent event commits, an untested dispose guard, and detached HEAD reporting the default branch. All fixed: per-call timeout, last-good data kept with an error flag, one commit per event burst, deep-frozen snapshots, `branch.default` no longer treated as current. Added the lifecycle tests that would have failed without the guards (dispose mid-flight, sibling listener isolation, nested freezing, detached HEAD).
- Known integration seams for P04/P06: `deps.on` needs a cast from the host's generic `data.on`; `vcs.status({location: ctx.location})` must be checked against a live daemon; `diffSource: "session"` calls `session.diff` with no `from`/`to`, so it is a cumulative diff rather than one turn.

### P04

- 2026-12-11: verified, 3/3 checks (typecheck, 141 unit tests, smoke with `EXPECT_SECTIONS=subagents,footer`). `src/tui.tsx` is now the real plugin shell: options parsed once, one data store per routed session (lazily created, disposed on teardown), a single ordered `SECTIONS` table where one `enabled` field owns each toggle, and section ids written to the marker at registration, not render.
- Subagent section renders header, bounded rows with depth, agent, cost and status, an overflow count, an empty placeholder and a distinct error line so a failed fetch cannot masquerade as "no subagents". Footer is one truncated line: branch, changed count, totals and an error marker.
- `solid-js` shim has no `For`/`Show`, so sections use `.map` and ternaries; no `env.d.ts` change was needed.

### P05

- 2026-12-11: verified, 3/3 checks (typecheck, 155 unit tests, smoke with all four sections). `columns.ts` owns the row budget (path shrinks first, numerics protected) with tests at 24/40/60/120 columns; git and diff sections have clean, empty, overflow and error states.
- Render-path review (changes requested) found live-only defects that the unit tests structurally cannot see: the budget used the terminal width instead of the sidebar band, the per-session store map never evicted (listeners and 15s timers accumulate per session switch), teardown could be followed by a render that recreates an undisposed store, the marker wrote into the project on live runs, and subagent rows bypassed the width budget. Rework is folded into P06 with an amended scope, because P06 already owns isolation and the marker instrumentation.

### P06

- 2026-12-11: verified, 5/5 checks (typecheck, 177 unit tests, smoke with all four sections, live-config dry-run, rollback dry-run).
- Rework from the P04/P05 render review (amended scope): rows budget against the sidebar band (`bandWidth`, 16..44) instead of the terminal; the per-session store map is bounded and disposes the abandoned route, with a `tornDown` guard so a late render cannot resurrect an undisposed store; the marker is written only under `OPENCODE_SIDEBAR_MARKER` and now records per-section rendered row counts plus the effective width, which `scripts/smoke.sh` validates — four sections that draw nothing now fail the smoke test; subagent rows go through the column budget so status and cost survive at depth 3 in 24 columns; the footer no longer claims clean when git is disabled; subagent failures keep the last good rows.
- New in this phase: `src/sections/safe.ts` isolation wrapper wired into the shell (one bad section becomes one error row), `tests/perf.test.ts` (200 rows / 500 files, median over 50 runs, ceilings 5 ms and 8 ms against measured 0.055 ms and 0.078 ms), and `scripts/live-config.sh` (dry-run by default, `--apply`, `--rollback`, previous state recorded in `.smoke/live-config-state.json`).
- Not done, deliberately: the live apply and the interactive look. The dry-run diff is recorded in `docs/notes/verification.md`; the apply needs a human step, and the sidebar's `auto` width threshold is only measurable interactively.

## Outcome

Shipped in this repo, verified by the runner: all six phases and the final checks
(4/4). `opencode-sidebar` is a TUI-only plugin with no build step and no runtime
dependencies, loaded from `cli.json` by absolute directory path.

What it does: appends three independently toggleable sections to `sidebar.content`
— subagent tree with status/agent/cost, git branch with changed-file count and
+adds/−dels, per-file diff summary with overflow — plus a one-line summary on
`sidebar.footer`. Options: `subagents`, `git`, `diff`, `maxSubagents`,
`maxDiffFiles`, `diffSource` (`working` default, `session` for the turn diff).

Evidence: 177 unit tests, a pseudo-tty smoke test that fails if a section
registers but draws nothing, a self-test proving the harness rejects a broken
plugin, a perf guard (200 rows / 500 files, measured ~0.06 ms / ~0.08 ms against
5 ms / 8 ms ceilings), and a live-config script with dry-run and rollback.

Not done here: the live apply. `bash scripts/live-config.sh --apply` writes the
`plugins` entry into `~/.config/opencode/cli.json` and needs a human step; the
interactive look that proves the sidebar is visible (and the `auto` width
threshold) is recorded as pending in `docs/notes/verification.md`. Rollback is
`bash scripts/live-config.sh --rollback --apply`, or deleting the repo.

Known limits: the sidebar API exposes no band width, so `bandWidth` clamps to a
documented 16..44 range rather than measuring; subagent rows are recomputed from
`session.family` plus `session.execution.*` events, so a status change without an
event can lag until the next refresh; `JSX` intrinsics are loosely typed through
`src/env.d.ts`, so a wrong prop name is a runtime surprise, not a type error.
