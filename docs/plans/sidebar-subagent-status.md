---
schema: 1
plan: sidebar-subagent-status
status: approved
profile: standard
research: [docs/research/sidebar-subagent-status.md]
created: "2026-12-11"
base_revision: 64abdf0
preexisting_dirty: []
git:
  checkpoints: phase
budget:
  max_phases: 8
  max_repair_attempts: 2
  max_review_rounds: 2
amendments: []
phases:
  - id: P01
    name: Derivation for ordering, collapsing and current action
    depends_on: []
    phase_base: 28d1b6d
    scope:
      - src/derive/subagents.ts
      - src/derive/action.ts
      - tests/subagents.test.ts
      - tests/action.test.ts
    acceptance:
      - Subagent rows carry a status group (active, failed, idle) and sort active first, then failed, then idle; inside a group by start time descending, then id, and the sort is stable across runs.
      - Collapsing is pure and testable: with any active row the idle rows collapse into one summary carrying the hidden count; with no active row the idle rows are listed up to the limit; a failed row is never hidden behind the collapse summary.
      - An action label is derived from the newest assistant message of a child session: the last tool part whose status is running or streaming becomes tool plus target, picking the first present of filePath, path, command, pattern, description, query from its input.
      - A tool part with no usable target renders the tool name alone, a partial streaming input renders the tool name alone, and a child with no running tool falls back to the job description and then to an empty label, never to a literal undefined.
      - Elapsed time is formatted from a tool start timestamp against an injected clock as 0s, 12s, 1m 05s and 1h 02m, is never negative, and tolerates missing or malformed timestamps.
      - No module under src/derive imports solid-js, the client, node builtins or any TUI code.
      - Tests import sources with explicit .ts extensions and run under node --test tests/.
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
  - id: P02
    name: Jobs and message wiring with fallback
    depends_on: [P01]
    phase_base: 4f9bffbdfbc34457e29e15d6cffb50e3b01ffd60
    scope:
      - src/data/jobs.ts
      - src/data/session.ts
      - src/data/index.ts
      - tests/jobs.test.ts
      - tests/refresh.test.ts
    acceptance:
      - The data layer prefers data.job.list for subagent identity, status and description, and falls back to session family plus status when the job list throws or returns no subagents, with both paths covered by tests.
      - Job status maps to the row group: running is active, error and cancelled are failed, completed is idle; an unknown status is idle rather than active.
      - For each active child the data layer exposes the current action by reading that child's messages, and calls message.sync at most once per throttle window per child, coalesced with the existing refresh engine.
      - A throwing job list, a throwing message sync or a throwing message list degrades to the previous rows or an empty action for that row, never to a rejected refresh.
      - The store keeps its existing contract: getState, subscribe, refresh, dispose, deep-frozen snapshots, per-section error flags, and dispose stops every timer and listener it started.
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
    name: Active-first rendering with spinner and collapsed idle
    depends_on: [P02]
    phase_base: 830d8fd066ebf660708154b404cbe82d9eed4ca3
    scope:
      - src/sections/subagents.tsx
      - src/derive/columns.ts
      - tests/columns.test.ts
    acceptance:
      - Active rows render first with a braille spinner that advances on a 100 millisecond tick, and the interval only exists while at least one row is active and is cleared on cleanup.
      - Active rows show the action label and elapsed seconds, truncated through the column budget so status, elapsed and action cannot push a row past the band width.
      - Idle rows collapse into one muted row with the hidden count whenever an active row exists, and are listed normally when nothing is active.
      - The spinner frame is recorded for the smoke marker, so a headless run can prove the tick advanced at least once.
      - Row rendering stays inside the band width at 16, 24 and 44 columns for a deep row with a long action label.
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
    name: Integration, marker evidence and verification
    depends_on: [P03]
    phase_base: null
    scope:
      - src/tui.tsx
      - scripts/smoke.sh
      - docs/notes/verification.md
      - tests/smoke-marker.test.ts
    acceptance:
      - The marker records the last spinner frame index alongside the rendered row counts, and scripts/smoke.sh fails when an expected active section renders without any frame advance.
      - A full smoke run reports all four sections, the frame index greater than zero, and the effective band width.
      - docs/notes/verification.md records the new behaviour, the smoke evidence and what still needs an interactive look.
      - The plan records the outcome and the final checks pass.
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
      - id: smoke
        command: EXPECT_SECTIONS=subagents,footer,git,diff bash scripts/smoke.sh
        cwd: /Users/kshitij/git/opencode-sidebar
        timeout_s: 600
        required: true
    status: pending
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
final_status: pending
---

# Sidebar subagents: active-first ordering, collapsed idle, live action

## Notes

- Builds on the shipped plugin in this repo; the plan `opencode-sidebar` is complete and untouched. This plan extends the subagent section only.
- Behaviour chosen by the user: auto-collapse (idle hides behind a count row only while something is active), braille spinner, and action shown as tool plus target plus elapsed.
- Dev loop is unchanged: automated checks load the plugin through `OPENCODE_CLI_CONFIG_CONTENT` with the repo directory, and the smoke harness routes into a session so `sidebar.content` mounts. See `docs/notes/plugin-loading.md`.
- The plugin is already live in `~/.config/opencode/cli.json`, so a reload picks up each build; nothing in this plan writes that file.

## Goal

Turn the subagent section from a flat list into a live view: active subagents at the top with a spinner, what they are doing right now and for how long, and the idle ones folded into a single count row unless nothing is running.

## Non-goals

- Cancelling or messaging a subagent from the sidebar.
- Showing tool output or message history.
- Animating anything outside the active rows.
- Changing the git, diff or footer sections.

## Assumptions

- `data.job.list` exists in the running build and returns subagents for the routed session; the fallback covers the case where it does not.
- A running subagent's messages are reachable through `data.session.message.list` after a `sync`, with tool parts in `running` or `streaming` state while work is in flight.
- The section re-renders when a Solid signal changes, so an interval-driven frame counter animates without host support.

## Decisions

- **Pure derivation first.** Ordering, collapsing, action parsing and elapsed formatting live in `src/derive` with no Solid import, so they are covered by `node --test`; only the tick lives in the component.
- **Jobs as the primary source.** `job.list` carries status, start time, agent and description in one shape; the session family path stays as a documented fallback.
- **The tick is conditional.** No active rows means no interval, so an idle sidebar does no work.
- **Elapsed uses an injected clock.** Tests stay deterministic and the render never reads `Date.now` directly.

## Risks

- Job list is experimental: the fallback path is tested, not assumed.
- Child message sync can be slow: it is coalesced per child per throttle window and never blocks a render.
- Animation cost: 100 ms tick, active rows only, cleared on cleanup.

## Research

- `docs/research/sidebar-subagent-status.md` records the job and message shapes, the tool-state contract, the endpoint behind `job.list`, and the risks above.

## Review log

- 2026-12-11, coordinator, approved from the feasibility note; no reviewer round yet.

## Phase log

### P01

- 2026-12-11: verified, 2/2 checks (typecheck, 208 tests). `groupOf` (running active, error/cancelled failed, everything else idle), group-then-start-desc ordering on roots, `collapseIdle` that never hides a failed row, `buildActionLabel`/`actionFromMessages` over real tool parts, and `formatElapsed` (`42s`, `1m 05s`, `1h 02m`). Rows gained `group`; job statuses `completed`/`error`/`cancelled` now map to labels `done`/`err`.

### P02

- 2026-12-11: verified, 2/2 checks (typecheck, 231 tests). `job.list` is preferred when it yields at least one subagent, with the family + status path as the tested fallback; a throwing or empty job list falls back instead of erroring. Active children get an `actions` entry built from their own messages; per-child `message.sync` is coalesced on the existing throttle window and never blocks a commit. Unknown job statuses map to idle, never active.

### P03

- 2026-12-11: verified, 2/2 checks (typecheck, 239 tests). Braille spinner advancing on a 100 ms interval that only exists while a row is active, per-row frame offset, action and elapsed in the active row, and a `▸ N idle` collapse row when something is running. The tick writes its own signal and never re-subscribes to the store.
- Layout note: below ~20 columns the row drops whole protected cells from the right (status, then cost) rather than clipping a value; title and action share the flexible remainder, which is visibly tight at 44 columns and is worth tuning after the interactive look.

### P04

- Not started.

## Outcome

- Not shipped yet.
