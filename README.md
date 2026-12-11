# opencode-sidebar

A TUI plugin for [OpenCode](https://opencode.ai) that turns the sidebar into a live
view of what your agents are doing.

- **Subagents** — active first, with a braille spinner, the tool call they are in
  right now, how long they have been running, their cost and status. Idle and
  failed agents stay visible as two-line blocks with their duration; while
  something is active, the idle rows fold into a `▸ N idle` summary.
- **Git** — branch, changed-file count and `+adds / −dels`.
- **Diff** — per-file rows with status markers and counts; long paths wrap instead
  of losing their numbers.
- **Footer** — one line summarising whichever sections are enabled.

Everything is drawn inside the OpenCode sidebar band, so rows wrap to two lines
before they ellipsize.

## Screenshots

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/sidebar-active.png" alt="Two subagents running, each with a spinner, its current tool call, elapsed time and cost, above a collapsed idle summary" width="100%"></td>
    <td width="33%"><img src="docs/screenshots/sidebar-git-diff.png" alt="One running subagent, git showing main with four changed files and totals, and diff listing an added and three modified files" width="100%"></td>
    <td width="33%"><img src="docs/screenshots/sidebar-idle.png" alt="Twenty finished subagents listed as two-line rows with their duration and cost, git clean and no diff" width="100%"></td>
  </tr>
  <tr>
    <td><sub><b>Active</b> — spinner, current tool call, elapsed, cost; idle rows already folded behind <code>▸ N idle</code>.</sub></td>
    <td><sub><b>Git and diff</b> — branch, file count, <code>+adds −dels</code>, then per-file rows that wrap instead of clipping their counts.</sub></td>
    <td><sub><b>Idle</b> — every finished agent keeps a two-line row with a fixed duration, so nothing grows after it ends.</sub></td>
  </tr>
</table>

Captured in OpenCode `2.5.1` at a 200-column terminal, which is why the band is
clamped to its widest.

## Requirements

- OpenCode `2.5.x` (the plugin pins its type dependency to `2.5.1`)
- `session.sidebar` set to `auto` — with `hide` the sidebar never shows
- For development only: Node 24+ (tests run `.ts` directly via Node's type stripping)

No build step, no bundler, no runtime dependencies. OpenCode transforms the TSX at
load time and shares its own `solid-js` instance.

## Install

```sh
git clone https://github.com/funkyidol/opencode-sidebar.git
```

Add the plugin to `~/.config/opencode/cli.json` (the plugin directory, not a file):

```jsonc
{
  "plugins": ["/absolute/path/to/opencode-sidebar"],
  "session": { "sidebar": "auto" }
}
```

Reload OpenCode (`/reload`) — no restart needed. With an object entry you can pass
options:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-sidebar",
      "options": { "maxSubagents": 5, "diffSource": "session" }
    }
  ],
  "session": { "sidebar": "auto" }
}
```

## Options

| Option | Values | Default | Meaning |
| --- | --- | --- | --- |
| `subagents` | boolean | `true` | Show the subagent section |
| `git` | boolean | `true` | Show the git section |
| `diff` | boolean | `true` | Show the diff section |
| `maxSubagents` | 1–50 | `8` | Rows before the overflow summary |
| `maxDiffFiles` | 1–50 | `6` | Files before the overflow summary |
| `diffSource` | `working` / `session` | `working` | Working copy, or the session's turn diff |

Malformed values fall back to the defaults; a section that is turned off makes no
requests.

## How it works

| Data | Source |
| --- | --- |
| Subagent identity, status, task | `data.job.list` (experimental), falling back to `session.family` + `session.status` |
| Current action | the newest session message's live tool part (`name` + `filePath`/`command`/`pattern`/…) |
| Elapsed | start to completion for finished rows, start to now only while running |
| Cost | joined from the child session — the job payload carries none |
| Git + diff | `client.vcs.status`, `client.session.diff` |

Fetches are event-driven (`session.execution.*`, `vcs.branch.updated`) with a
250 ms throttle, a 15 s fallback interval, a 10 s per-call timeout, and
last-good-on-error so a failed fetch never renders as a clean tree. A per-session
store is created lazily and disposed when you switch sessions.

## Development

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test tests/
npm run smoke       # boots the real TUI in a pseudo-tty and asserts it renders
npm run smoke:selftest  # negative control: a broken plugin must fail the smoke test
```

`npm run smoke` starts OpenCode with `OPENCODE_CLI_CONFIG_CONTENT`, routes into a
throwaway session, and checks the marker the plugin writes: section ids, rendered
line counts, active rows, spinner frame and width. It fails if a section registers
and draws nothing, if a section reports an error, or if the spinner never ticks.
The demo fixture (`OPENCODE_SIDEBAR_DEMO=1`) supplies one active and one idle row
for that run only; a normal run never shows synthetic agents.

Design records live in [`docs/`](docs): the feasibility research, the two phased
plans, and the measured loading facts for OpenCode 2.5.1.

## Known limits

- The sidebar slot API exposes no band width, so rows are budgeted against a
  clamped 16–44 column band rather than the measured band.
- `job.list` is marked experimental upstream; the family fallback is tested but
  gives less detail (no task description).
- A subagent that finishes without a recorded completion renders no duration
  rather than a number that keeps growing.
- JSX props are loosely typed through `src/env.d.ts`, so a wrong prop name is a
  runtime surprise rather than a type error.

## License

MIT — see [LICENSE](LICENSE).
