---
schema: 1
plan: sidebar-subagent-status
status: complete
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
amendments:
  - phase: P04
    paths:
      - src/sections/subagents.tsx
      - src/derive/action.ts
      - tests/action.test.ts
    reason: formatElapsed treated a millisecond delta as seconds, so a 65 s subagent reported 18h 03m; the P04 fixture test caught it and the fix belongs with the phase that exposes it. Headless smoke has no live subagents, so the spinner and collapse row would never render. A demo fixture, opt-in through an environment variable, lets the harness prove the new rows and the frame advance without pretending a real run produced them.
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
      - docs/notes/verification.md
      - src/data/index.ts
      - docs/notes/verification.md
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
    phase_base: d01c60fee838471cf325687dc3f287302053384d
    scope:
      - src/tui.tsx
      - scripts/smoke.sh
      - docs/notes/verification.md
      - tests/smoke-marker.test.ts
    acceptance:
      - The marker records the last spinner frame index and the number of active rows alongside the rendered row counts, and scripts/smoke.sh fails when it reports active rows without any frame advance.
      - With OPENCODE_SIDEBAR_DEMO=1 the section renders two synthetic subagents, one active with an action and elapsed time and one idle, so the harness can prove the active row, the spinner advance and the collapsed idle row. The fixture is inert unless that variable is set, so a real run never shows synthetic agents.
      - A full smoke run reports all four sections, an active count of at least one, a frame index greater than zero, and the effective band width.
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
    status: verified
  - id: P06
    name: Live cost and elapsed from the subagent start
    depends_on: [P04]
    phase_base: 61c3a17d0dd93496c7149b37b77885ad22a9bbf1
    scope:
      - src/data/jobs.ts
      - src/data/index.ts
      - docs/notes/verification.md
      - src/derive/subagents.ts
      - src/sections/subagents.tsx
      - tests/jobs.test.ts
      - tests/subagents.test.ts
      - tests/columns.test.ts
      - tests/refresh.test.ts
      - scripts/smoke.sh
    acceptance:
      - Job-derived rows carry the child session's cost, read from the session store, instead of a hard zero; a job entry whose cost cannot be read falls back to 0 without failing the section.
      - Subagent rows expose their start time, taken from the job or session start, and an active row's elapsed time is measured from that start so it advances between tool calls rather than only while a tool runs.
      - The action label keeps the tool's own start for context, but the visible elapsed on an active row is the subagent's runtime.
      - Elapsed is recomputed on every spinner tick, so a row that stays active visibly counts up instead of freezing at 0s.
      - The demo fixture reports a non-zero elapsed (1m 05s) proving the elapsed path end to end in the smoke run.
      - Unit tests cover the cost join, the startedAt plumbing, elapsed from row start with a fixed clock, and the existing single-line layout is otherwise unchanged.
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
    status: verified
  - id: P05
    name: Two-line subagent names
    depends_on: [P06]
    phase_base: db9b511798f9d42e50372e025ade5f97bcfdc8cf
    scope:
      - src/derive/text.ts
      - src/derive/columns.ts
      - src/sections/subagents.tsx
      - tests/text.test.ts
      - tests/columns.test.ts
    acceptance:
      - A pure wrapColumns(text, width, maxLines) returns at most maxLines lines, measures terminal columns, breaks on spaces where possible and mid-word when a single token exceeds the line, and ellipsizes only the last line when the text does not fit.
      - wrapColumns never returns a line wider than width, handles width 0 and 1 deterministically, and is safe for CJK and emoji.
      - An active subagent row renders exactly two lines. Line one is spinner, indent, agent and as much of the name as the band allows, with nothing else competing for width; line two is indented under the name and carries the rest of the name, then the action, then the elapsed time.
      - The name ellipsizes only after both lines are full, so a name shows materially more text than the current single-line row at the same width; a short name leaves line two for the action and elapsed.
      - Cost and status stay visible on line two when the band allows, and are dropped whole rather than clipped at narrow widths; no rendered line exceeds the band width at 16, 24 or 44 columns.
      - Idle and failed rows stay single-line, and the collapsed idle summary row is unchanged.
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
  - id: P07
    name: Two-line rows for every subagent, git and diff
    depends_on: [P05]
    phase_base: 1d01737
    scope:
      - src/derive/subagents.ts
      - src/derive/action.ts
      - src/derive/columns.ts
      - src/data/jobs.ts
      - src/data/session.ts
      - src/data/index.ts
      - docs/notes/verification.md
      - src/sections/subagents.tsx
      - src/sections/git.tsx
      - src/sections/diff.tsx
      - tests/subagents.test.ts
      - tests/columns.test.ts
      - tests/jobs.test.ts
      - tests/action.test.ts
      - src/tui.tsx
      - src/sections/footer.tsx
    acceptance:
      - Idle and failed subagent rows are two-line blocks like active rows, without a spinner, and show cost, status and elapsed.
      - Elapsed is shown for every subagent that has a start time; a finished row measures start to completion, an unfinished one measures start to now, and a row with no start time shows nothing rather than 0s.
      - Rows carry a completion time sourced from the job payload or the session, and a missing completion falls back to now without throwing.
      - Diff rows wrap the file path onto a second line before ellipsizing, with the add and delete counts kept whole and visible on the second line.
      - The git section header wraps the branch and counts onto a second line before ellipsizing, and a clean or error state still renders as it does today.
      - Every rendered line stays inside the band width at 16, 24 and 44 columns, and the marker row counts match the lines actually drawn.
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
    status: verified
  - id: P08
    name: Finished rows must not advance
    depends_on: [P07]
    phase_base: 4027578922c49d171a5d9a9f1cc54f2bd63ac038
    scope:
      - src/derive/action.ts
      - src/data/session.ts
      - src/data/index.ts
      - tests/action.test.ts
      - docs/notes/verification.md
    acceptance:
      - Only an active row advances with the clock; a finished row shows a fixed duration or nothing.
      - A finished row with no completion timestamp renders no elapsed cell, instead of a number that keeps growing or a misleading 0s.
      - Completion is taken from the job payload when present, otherwise from the session's last idle timestamp, because Session.Info.time has no completed field.
      - A job row that omits start or completion inherits them from its child session.
      - Tests cover a fixed duration across a large clock jump, a missing completion, the active case, and the session/job plumbing.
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
final_status: verified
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

- 2026-12-11: verified, 3/3 checks (typecheck, 247 tests, smoke with `active=1 frame=334`). Marker records `active` and `frame`; the harness fails when an active row renders without a frame advance; `OPENCODE_SIDEBAR_DEMO=1` gives the headless run one synthetic active and one idle row, inert in normal runs.
- Two defects were found and fixed while finishing the phase: the tick effect only inspected store rows, so a demo active row never started the interval; and the counter was zeroed on unmount, so the teardown marker always reported `frame=0`. The counter now survives unmount and teardown reads it.
- Also fixed here (amended scope): `formatElapsed` treated a millisecond epoch delta as seconds, so a 65 second subagent reported `18h 03m`. Its tests used second-scale numbers and could not catch it; they now use epoch milliseconds.

## Outcome

Follow-up (P07): all subagent rows are two-line with elapsed, and git/diff rows wrap before ellipsizing.

Shipped and verified: P01-P06, 261 unit tests, and a smoke run that asserts all
four sections render, an active row exists, the spinner advances, and the elapsed
cell shows `1m 05s`.

The subagent section now orders active first, folds idle rows behind `▸ N idle`
while anything runs, animates a braille spinner on active rows, shows the current
tool action, the subagent's runtime and its cost, and gives the name two full
lines before ellipsizing. `job.list` supplies identity and status with the session
family as fallback; cost is joined from the child session because the job payload
carries none.

Not proven: the interactive look. Spinner smoothness, whether the action is
readable at 44 columns, and the sidebar's `auto` width threshold still need one
human run; `docs/notes/verification.md` records what to check.
