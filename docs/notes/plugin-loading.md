# Plugin loading: measured facts (P01 spike)

Date: 2026-12-11 · OpenCode `v2.5.1` (Homebrew) · macOS arm64 · Node `v26.15.0`

Everything here was measured against the installed binary, not inferred from docs.

## How a local TUI plugin is loaded

`~/.config/opencode/cli.json` (the CLI config) has a `plugins` key — **plural**:

```json
{ "plugins": ["/Users/kshitij/git/opencode-sidebar"] }
```

- The entry is the **plugin directory**, not a file. Passing `.../src/tui.tsx` loads
  nothing and prints no error; the run simply has no plugin.
- A directory entry resolves through its `package.json` when it has a `name` and
  `exports` (here `"./tui": "./src/tui.tsx"`); without them, the loader looks for
  `tui.tsx` / `tui.ts` at the directory root.
- `OPENCODE_CLI_CONFIG_CONTENT` carries the whole CLI config as inline JSON and is
  merged over `cli.json`, so automated checks never read or write `~/.config`.
  Verified: `{"plugins":["<repo dir>"],"session":{"sidebar":"auto"}}` loads the plugin.
- Do not confuse this with the legacy `tui.json` schema, whose key is `plugin`
  (singular) and whose entries are `[package, options]` tuples. The migration code
  converts those into the `plugins` list. Schema introspection of `plugin` is what
  produced a wrong first hypothesis; the runtime probe settled it.

## Routing into a session so the sidebar renders

A bare `opencode` launch lands on **Home**, where `sidebar.content` is not mounted:
the plugin loads and registers its slot, but `render` stays `false`.

`opencode -s <sessionID>` routes into a session and the slot mounts. It **only
continues an existing session** in this build — a well-formed but unknown id gets
`GET /api/session/<id> -> 404` and the TUI falls back to Home.

Creating the session idempotently:

```sh
opencode api post /api/session \
  --data '{"id":"ses_sidebarplugin","title":"sidebar smoke"}'
```

`POST /api/session` accepts an explicit `id` and returns the existing session
unchanged on retry, so the harness reuses one stable session. Side effect: a session
titled `sidebar smoke` exists in the session list after the first run.

Launch shape used by `scripts/smoke.sh`:

```sh
OPENCODE_CLI_CONFIG_CONTENT='{"plugins":["<repo dir>"],"session":{"sidebar":"auto"}}' \
  script -q /dev/null sh -c \
    'stty cols 200 rows 50 2>/dev/null; exec opencode -s ses_sidebarplugin'
```

`script -q /dev/null` allocates the pseudo-tty OpenTUI needs. The 200×50 geometry
matters because `session.sidebar: auto` hides the sidebar on narrow terminals.

## Observed marker

Plugin writes `.smoke/marker.json` from `setup` and again on its first render.

Home, no session routed:

```json
{ "loaded": true, "slot": "function", "slots": ["sidebar.content"],
  "sections": ["opencode-sidebar.marker"], "render": false, "renders": 0 }
```

Routed into the smoke session:

```json
{ "loaded": true, "slot": "function", "slots": ["sidebar.content"],
  "sections": ["opencode-sidebar.marker"], "render": true, "renders": 1 }
```

The captured TUI screen contains `sidebar spike renders=1` inside the sidebar band,
so `sidebar.content` content really draws — not just registration.

Other signals:

- Log (`~/.local/share/opencode/log/opencode.log`, `role=cli`):
  `plugin reconciliation completed ... plugins=15` with the plugin, `plugins=14`
  without it.
- A plugin that fails to load is surfaced in the UI, not silently dropped:
  `Plugin failed: <path>` plus `Run /plugins to view details.`

## Negative control

`scripts/smoke.selftest.sh` copies `package.json` and `src/tui.tsx` into
`.smoke/broken`, appends `this is not valid tsx (((`, and runs the harness against
that directory with `PLUGIN_PATH`.

Result: harness exits `1` with `marker: FAIL marker-missing`, and the captured screen
shows `Plugin failed: .../.smoke/broken`. The copy is deleted afterwards; `src/` is
untouched. A harness that passed this case would prove nothing.

## Consequences for later phases

- Live use is the same `plugins` entry in `~/.config/opencode/cli.json`; the P06
  script must write the directory path, not the entry file.
- `session.sidebar` is `auto` in the current config. The sidebar is width-gated, so
  the exact threshold is still to be measured in P06.
- The plugin id is `opencode-sidebar`; section ids are prefixed with it, which is what
  `EXPECT_SECTIONS` compares against.
