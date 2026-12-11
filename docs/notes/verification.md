# Verification: opencode-sidebar

Date: 2026-12-11 · OpenCode `v2.5.1` · Node `v26.15.0` · macOS arm64

## Checks

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npx tsc --noEmit -p tsconfig.json` | exit 0, no output |
| Unit | `node --test tests/` | 177 tests, 0 failures |
| Smoke | `EXPECT_SECTIONS=subagents,footer,git,diff bash scripts/smoke.sh` | exit 0 |
| Live config | `bash scripts/live-config.sh --dry-run` | exit 0, prints only the `plugins` addition |
| Rollback | `bash scripts/live-config.sh --rollback --dry-run` | exit 0, reports "no change needed" before an apply |

Last smoke line:

```
loaded=true slot=function slots=sidebar.content+sidebar.footer
sections=subagents,footer,git,diff render=true renders=4 width=44
rendered=subagents:2,footer:1,git:2,diff:2
```

The smoke test is not a load-only test: `validate.mjs` now requires every
expected section to have rendered at least one row, plus a numeric `width`, so a
plugin that registers four sections and draws nothing fails.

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
