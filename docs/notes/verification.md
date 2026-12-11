# Verification: opencode-sidebar

Date: 2026-12-11 · OpenCode `v2.5.1` · Node `v26.15.0` · macOS arm64

## Checks

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npx tsc --noEmit -p tsconfig.json` | exit 0, no output |
| Unit | `node --test tests/` | 272 tests, 0 failures |
| Smoke | `EXPECT_SECTIONS=subagents,footer,git,diff bash scripts/smoke.sh` | exit 0, `active=1 frame=11` |
| Smoke self-test | `bash scripts/smoke.selftest.sh` | exit 0, broken plugin rejected |
| Live config | `bash scripts/live-config.sh --dry-run` | exit 0, prints only the `plugins` addition |
| Rollback | `bash scripts/live-config.sh --rollback --dry-run` | exit 0, reports "no change needed" before an apply |

Last smoke line:

```
loaded=true slot=function slots=sidebar.content+sidebar.footer
sections=subagents,footer,git,diff render=true renders=4 width=44
active=1 frame=12 rendered=subagents:4,footer:1,git:2,diff:9
```

The smoke test is not a load-only test: `validate.mjs` requires every expected
section to have rendered at least one row, a numeric `width`, at least one active
subagent row, a spinner frame above zero, and an empty `errors` map — and it
enforces minimum row counts (subagents 3, git 2, diff 2, footer 1), so a section
drawing only its header, or an error-only render, fails. `EXPECT_SECTIONS`
defaults to all four sections so a bare `bash scripts/smoke.sh` still proves
coverage.

Row counts are reported live by each section after state changes, so
`rendered=diff:9` describes the rows on screen (one header plus eight wrapped
file lines), not the empty first frame.

`frame=12` is flushed mid-run (every tenth tick), not only at teardown, so the
value proves the interval advanced while drawing.

## Width

`context.renderer.width` is the terminal width, not the sidebar band. `bandWidth`
subtracts band padding and clamps to **16..44 columns**; sections budget against
that and keep the last column free so band padding cannot wrap a row. At the
smoke geometry (200 columns) the effective width is 44.

Not yet measured: the terminal width at which `session.sidebar: "auto"` shows the
sidebar at all. That needs one interactive run and is part of the manual check
below.

## Live config diff (approval-gated)

`bash scripts/live-config.sh --dry-run` prints exactly this change to
`~/.config/opencode/cli.json`:

```diff
   }
+  "plugins": [
+    "/Users/kshitij/git/opencode-sidebar"
+  ]
 }
```

`session.sidebar` is already `"auto"`, so no other key changes. Nothing is
written without `--apply`, and `--apply` records the previous state in
`.smoke/live-config-state.json`.

## Manual check (pending)

Applied on 2026-12-11 (see below). `~/.config/opencode/cli.json` now contains:

```json
{
  "plugins": ["/Users/kshitij/git/opencode-sidebar"],
  "session": { "sidebar": "auto" }
}
```

A live launch with no environment override reconciles `plugins=15` (14 without the
plugin) and reports no `Plugin failed` line, so the plugin loads from the real
config.

Still pending: the interactive look. Open a session, toggle the sidebar with the
`session.sidebar.toggle` keybind (`<leader>b`), and record here the terminal size,
whether the sidebar appeared, and what the three sections and footer showed. Until
then "the sidebar is visible" rests on the headless pseudo-tty, not on a person
looking at it.

## Rollback

```sh
bash scripts/live-config.sh --rollback --apply
```

Removes the `plugins` entry and restores `session.sidebar` from the recorded
state. Deleting the repo is also sufficient: nothing is installed globally and
there is no build output.

## Incident: default mode

`scripts/live-config.sh` shipped with `mode="apply"` as its initial value while its
header claimed dry-run by default, so invoking it with no flags wrote the config
instead of printing the diff. The default is now `dry`; `--apply` is the only way
to write. The check `bash scripts/live-config.sh --dry-run` could not catch this
because it passes the flag explicitly.

## Subagent status upgrade (sidebar-subagent-status)

The subagent section now orders rows active-first, folds idle rows behind a
`▸ N idle` summary while something is running, and shows the active row's current
tool action and elapsed time with a braille spinner.

Smoke evidence (headless, demo fixture):

```
sections=subagents,footer,git,diff render=true width=44
active=1 frame=334 rendered=subagents:4,footer:1,git:2,diff:2
```

`active` and `frame` are written by the marker in `src/tui.tsx`. The harness fails
with `active-rows-not-rendered` or `spinner-frame-not-advanced` when they are
wrong, so the smoke test proves the new view renders and animates, not just that
the section registered.

`OPENCODE_SIDEBAR_DEMO=1` prepends one synthetic active row and one idle row. It
is read as the literal string `"1"` only, and the smoke harness is the only caller
that sets it; a normal run never shows synthetic agents. Without it a headless
session has no subagents at all, so the active row, the spinner and the collapse
row would never be exercised.

Still needs an interactive look: spinner smoothness, and whether the action label
is readable at 44 columns. The P03 layout note records that title and action share
the flexible remainder, which is tight at the band maximum.

## Review round (all changes)

Two independent read-only reviews covered derive/data and render/integration. Findings fixed:

- **Stale commit**: `task()` computed the subagent section before awaiting git/diff, so an event landing during the fetch was overwritten and a live row reverted to idle. Recomputed after the awaits; a regression test now fails if it regresses (verified by temporarily reverting the fix).
- **Spinner evidence**: the tick counter was module-global but reset in the component body, and the marker only flushed at teardown. The counter is now monotonic across mounts, the visual frame is component-local, and the marker writes every tenth tick.
- **Line-count drift**: `subagentLineCount` ignored demo rows, so the marker reported 5 while 4 lines were drawn. Both now share the demo-aware total.
- **Weak negative control**: the self-test copied only `tui.tsx`, so it failed on a missing import rather than a parse error. It now copies the whole `src` tree and asserts the plugin actually failed to load.
- **Smoke could certify nothing**: `EXPECT_SECTIONS` defaulted to empty, errors were ignored, and a header-only render passed. Now defaults to all sections, fails on any reported error, and enforces per-section row floors.
- **Footer lied with `diffSource: session`**: a clean working tree above a diff listing changes. The footer now takes the larger change count when both sections are on.
- **Cost join inconsistency**: the job path read only the session object while the family path preferred `cost(id)`. Both use `sessionCost` now.
- **Unreachable LRU cap**: a route change already disposes the previous store, so the cap and its test were vacuous. Removed; the test asserts exactly one live store.
- **`live-config.sh`**: preview now diffs the bytes on disk instead of a re-serialized object, writes are atomic with a `.bak`, rollback warns when no state was recorded, and an emptied `session` object is removed.
- **Reactive throws**: `safeRender` only guards construction, so sections now guard their own derivations (`safeText`/`safeLines`) inside the accessor, where the host's update effect runs.
- **`hiddenCount` semantics**: malformed entries are no longer counted as hidden rows, so `+N more` only ever refers to rows that exist but did not fit.
- **Job path vs family errors**: when `family()` throws while a job list wins, the previous family set is kept and job ids are added, so events for family members without a live job are still honoured.
- **Small fixes**: `onCleanup` is registered before `subscribe` in every section; the per-child sync timestamp is read once; the coalescing flag is hoisted above the seed path that uses it; the footer test now asserts `3 files` rather than a bare `3`.

Everything from both review rounds is now fixed. Not changed by design: multi-store support is gone (a route change disposes the previous store), and the demo fixture stays in the smoke pass path because the marker's `errors`, per-section row floors and `1m 05s` grep make an error-only or empty render fail.

## Fix: finished rows no longer advance

Reported symptom: an idle subagent's elapsed time kept increasing. Cause: `rowElapsed`
used `now` whenever a completion timestamp was missing, and `Session.Info.time` has no
`completed` field at all — only `created`, `updated`, `busy`, `idle`, `viewed`,
`archived` — so every session-derived row was treated as still running.

Now: only an `active` row reads the clock. A finished row renders its duration from
`job.time.completed`, else the session's `time.idle`, and renders **nothing** when
neither exists rather than a growing number or a `0s`. Job rows that omit start or
completion inherit both from their child session. Covered by four `rowElapsed` tests,
including a 12-day clock jump that must not change the value.
