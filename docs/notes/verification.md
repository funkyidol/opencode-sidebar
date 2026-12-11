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

After `--apply`, one interactive run should show the three sections and the
footer line in the sidebar. Record here: terminal size, whether the sidebar
appeared, and what the sections showed. Without this, "the sidebar works" rests on
the headless marker alone.

## Rollback

```sh
bash scripts/live-config.sh --rollback --apply
```

Removes the `plugins` entry and restores `session.sidebar` from the recorded
state. Deleting the repo is also sufficient: nothing is installed globally and
there is no build output.
