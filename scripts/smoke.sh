#!/usr/bin/env bash
#
# smoke.sh — prove that opencode-sidebar loads inside the real OpenCode TUI and
# that its `sidebar.content` slot render function actually runs.
#
# Mechanism (recorded in docs/notes/plugin-loading.md):
#   * OPENCODE_CLI_CONFIG_CONTENT carries the whole CLI config inline as JSON.
#     The config key is `plugins` (plural) and the entry is the absolute path of
#     the plugin DIRECTORY, not of a file. No check reads or writes ~/.config.
#   * A bare `opencode` launch lands on Home, where `sidebar.content` is not
#     mounted, so the plugin loads but never renders. The harness therefore
#     routes into a real session with `opencode -s <session id>`.
#   * `-s <id>` only CONTINUES an existing session in this build; it does not
#     create one (a missing id yields GET /api/session/<id> -> 404 and the TUI
#     falls back to Home). The harness therefore creates one empty session via
#     `opencode api POST /api/session` (no model turn, no tokens) and caches its
#     id in .smoke/session-id so later runs reuse it instead of accumulating
#     sessions. An explicit SMOKE_SESSION_ID is used as-is.
#   * The TUI is started under a pseudo-tty (`script -q /dev/null`) with a wide
#     `stty cols 200 rows 50` and `session.sidebar = "auto"`, then terminated
#     inside a fixed window.
#   * The plugin writes the marker only when OPENCODE_SIDEBAR_MARKER is set (this
#     harness always sets it): at registration, again on its first render with
#     the effective band width and the per-section rendered row counts, and once
#     on teardown with `disposed: true`. The harness polls for it, validates it
#     with node, and fails when the marker is missing, malformed, or the TUI
#     printed a plugin-load error.
#   * A run only passes when the marker reports `render: true` AND every expected
#     section reports `rendered[id] >= 1`, so slot registration alone cannot
#     pass. The footer always renders one row, so a non-empty footer string
#     counts as 1. Registration without a render is a harness failure (exit 3),
#     not silently downgraded; the fallback decision belongs to the coordinator.
#   * The subagent view is proved by evidence, not by a live agent: the launched
#     TUI gets OPENCODE_SIDEBAR_DEMO=1, which makes the section prepend one
#     active and one idle synthetic row. validate.mjs then requires
#     `active >= 1` (an active row was drawn) and `frame > 0` (the spinner tick
#     advanced), alongside the existing row-count and width checks. Unset the
#     variable and the section draws only real agents, so a normal run can never
#     show the fixture.
#
# Only the repo-local .smoke/ working directory is written. The TUI started here
# is the only process ever signalled: its pid and that process tree. Shared or
# background OpenCode services are never touched (no `pkill opencode`).
#
# Documented plugin-load error patterns (case-insensitive, extended regex):
#   failed to load plugin | plugin load failed | error loading plugin
#   cannot find module | ERR_MODULE_NOT_FOUND | syntaxerror
#   uncaught exception
#
# Tunables (environment):
#   PLUGIN                  plugin directory entry      (default repo root)
#   PLUGIN_PATH             alias for PLUGIN, used by smoke.selftest.sh
#   OPENCODE_SIDEBAR_MARKER marker file                 (default .smoke/marker.json)
#   SMOKE_SESSION_ID        session to route into       (default ses_sidebarplugin,
#                           created or reused via POST /api/session)
#   SMOKE_ATTEMPTS          in-script attempts          (default 3)
#   SMOKE_LOAD_WAIT         max seconds to wait for a valid marker (default 35)
#   SMOKE_RENDER_WAIT       extra seconds to wait for a render (default 20)
#   SMOKE_KILL_WINDOW       hard TUI lifetime in seconds (default 45)
#   SMOKE_COLS / SMOKE_ROWS pseudo-tty geometry          (default 200x50)
#   EXPECT_SECTIONS         exact comma-separated section ids the marker must
#                           report, in registration order
#
# Exit: 0 only when an attempt loaded the plugin, the marker validated, a render
# ran, and no plugin-load error pattern appeared in the captured output.
#       1 when no attempt produced a valid marker.
#       2 for a harness/tooling precondition failure.
#       3 when the plugin loaded every time but the slot render never ran.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$ROOT/.smoke"
MARKER="${OPENCODE_SIDEBAR_MARKER:-$WORK_DIR/marker.json}"
PLUGIN="${PLUGIN_PATH:-${PLUGIN:-$ROOT}}"
SESSION_ID="${SMOKE_SESSION_ID:-ses_sidebarplugin}"
ATTEMPTS="${SMOKE_ATTEMPTS:-3}"
LOAD_WAIT="${SMOKE_LOAD_WAIT:-35}"
RENDER_WAIT="${SMOKE_RENDER_WAIT:-20}"
KILL_WINDOW="${SMOKE_KILL_WINDOW:-45}"
COLS="${SMOKE_COLS:-200}"
ROWS="${SMOKE_ROWS:-50}"
# Every shipped section, so a plain `bash scripts/smoke.sh` still proves coverage
# instead of certifying whatever the plugin happens to claim.
EXPECT_SECTIONS="${EXPECT_SECTIONS:-subagents,footer,git,diff}"
EXPECT_SLOT="${EXPECT_SLOT:-sidebar.content}"

PLUGIN_ERROR_PATTERNS='failed to load plugin|plugin load failed|error loading plugin|cannot find module|ERR_MODULE_NOT_FOUND|syntaxerror|uncaught exception'

if ! command -v opencode >/dev/null 2>&1; then
  echo "smoke: FAIL opencode binary not found on PATH" >&2
  exit 2
fi
if ! command -v node >/dev/null 2>&1; then
  echo "smoke: FAIL node not found on PATH" >&2
  exit 2
fi
if [ ! -e "$PLUGIN" ]; then
  echo "smoke: FAIL plugin entry not found: $PLUGIN" >&2
  exit 2
fi
if [ ! -d "$PLUGIN" ]; then
  echo "smoke: FAIL plugin entry must be a DIRECTORY, not a file: $PLUGIN" >&2
  exit 2
fi
if ! command -v script >/dev/null 2>&1; then
  echo "smoke: FAIL script(1) not available, cannot allocate a pseudo-tty" >&2
  exit 2
fi

mkdir -p "$WORK_DIR"

# `-s <id>` only continues an existing session in this build; a missing id makes
# the TUI fall back to Home, where sidebar.content never mounts. POST /api/session
# with an explicit id is idempotent ("returned unchanged, so retries are safe"),
# so one stable smoke session is created or reused without accumulating sessions.
SESSION_BODY="$(node -e 'process.stdout.write(JSON.stringify({ id: process.argv[1], title: "sidebar smoke" }))' "$SESSION_ID")"
if ! opencode api post /api/session --data "$SESSION_BODY" > "$WORK_DIR/session.json" 2> "$WORK_DIR/session.err"; then
  echo "smoke: FAIL could not create or fetch the smoke session $SESSION_ID" >&2
  sed -n '1,5p' "$WORK_DIR/session.err" >&2
  exit 2
fi

CONFIG="$(node -e 'process.stdout.write(JSON.stringify({ plugins: [process.argv[1]], session: { sidebar: "auto" } }))' "$PLUGIN")"

cat > "$WORK_DIR/validate.mjs" <<'NODE'
// Validates the marker the plugin wrote. Prints one summary line on success.
import { readFileSync } from "node:fs"

const [file, expectSlot, expectSections] = process.argv.slice(2)
const fail = (reason) => {
  console.log(`FAIL ${reason}`)
  process.exit(1)
}

let raw
try {
  raw = readFileSync(file, "utf8")
} catch {
  fail(`marker-missing ${file}`)
}

let marker
try {
  marker = JSON.parse(raw)
} catch {
  fail("marker-not-json")
}

if (marker.loaded !== true) fail("loaded-not-true")
if (marker.slot !== "function") fail(`slot-not-function got=${JSON.stringify(marker.slot)}`)
if (!Array.isArray(marker.slots) || !marker.slots.includes(expectSlot)) {
  fail(`slot-not-claimed want=${expectSlot} got=${JSON.stringify(marker.slots)}`)
}
if (!Array.isArray(marker.sections) || marker.sections.length === 0) {
  fail(`no-sections got=${JSON.stringify(marker.sections)}`)
}
// A section that reports an error is a failed fetch, not a working section.
if (marker.errors && typeof marker.errors === "object") {
  const failed = Object.entries(marker.errors).filter(([, value]) => typeof value === "string")
  if (failed.length > 0) {
    fail(`sections-reported-errors ${failed.map(([key]) => key).join(",")}`)
  }
}
// Headers alone are not a rendering: git and diff must draw at least one change
// row, and the subagent section its active block plus the collapsed summary.
const floors = { subagents: 3, git: 2, diff: 2, footer: 1 }
for (const [id, floor] of Object.entries(floors)) {
  if (!marker.rendered || typeof marker.rendered[id] !== "number") continue
  if (marker.rendered[id] < floor) fail(`section-too-shallow ${id}=${marker.rendered[id]} want>=${floor}`)
}
if (expectSections) {
  const want = expectSections.split(",").filter(Boolean)
  const got = marker.sections
  if (got.join(",") !== want.join(",")) {
    fail(`sections-mismatch want=${want.join(",")} got=${got.join(",")}`)
  }
}
if (typeof marker.render !== "boolean") fail("render-not-boolean")
if (!Number.isInteger(marker.renders) || marker.renders < 0) fail("renders-not-counter")

// `render: true` must mean rows were actually drawn, not just registered.
// Each expected section reports the row count it rendered; the footer's single
// non-empty line counts as 1.
if (marker.render === true) {
  const rendered = marker.rendered
  if (!rendered || typeof rendered !== "object" || Array.isArray(rendered)) {
    fail(`rendered-missing got=${JSON.stringify(rendered)}`)
  }
  const ids = expectSections
    ? expectSections.split(",").filter(Boolean)
    : marker.sections
  for (const id of ids) {
    const count = rendered[id]
    if (!Number.isInteger(count) || count < 1) {
      fail(`rendered-empty section=${id} got=${JSON.stringify(count)}`)
    }
  }
  if (!Number.isInteger(marker.width) || marker.width < 1) {
    fail(`width-not-reported got=${JSON.stringify(marker.width)}`)
  }
  // The subagent view has to be proved, not assumed: an active row must have
  // been drawn and the spinner tick must have advanced. Both stay 0 when the
  // section only renders a flat list or the tick never fires.
  if (!Number.isInteger(marker.active) || marker.active < 1) {
    fail(`active-rows-not-rendered want>=1 got=${JSON.stringify(marker.active)}`)
  }
  if (!Number.isInteger(marker.frame) || marker.frame < 1) {
    fail(`spinner-frame-not-advanced want>0 got=${JSON.stringify(marker.frame)}`)
  }
}

console.log(
  [
    `id=${marker.id}`,
    `loaded=${marker.loaded}`,
    `slot=${marker.slot}`,
    `slots=${marker.slots.join("+")}`,
    `sections=${marker.sections.join(",")}`,
    `render=${marker.render}`,
    `renders=${marker.renders}`,
    `width=${marker.width}`,
    `active=${marker.active}`,
    `frame=${marker.frame}`,
    `rendered=${marker.sections
      .map((id) => `${id}:${marker.rendered?.[id] ?? 0}`)
      .join(",")}`,
  ].join(" "),
)
NODE

pid=""

kill_tree() {
  local parent="$1" child
  for child in $(pgrep -P "$parent" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill -TERM "$parent" 2>/dev/null || true
}

cleanup() {
  if [ -n "$pid" ]; then
    kill_tree "$pid"
  fi
  pid=""
}
trap cleanup EXIT INT TERM

attempt=1
loaded_status=1
render_seen=0
valid_summary=""
last_log=""

while [ "$attempt" -le "$ATTEMPTS" ]; do
  echo "smoke: attempt $attempt/$ATTEMPTS plugin=$PLUGIN session=$SESSION_ID"
  rm -f "$MARKER"
  log="$WORK_DIR/attempt-$attempt.log"
  last_log="$log"
  : > "$log"

  (
    cd "$ROOT" || exit 1
    OPENCODE_CLI_CONFIG_CONTENT="$CONFIG" \
      OPENCODE_SIDEBAR_MARKER="$MARKER" \
      OPENCODE_SIDEBAR_DEMO=1 \
      script -q /dev/null sh -c \
        "stty cols $COLS rows $ROWS 2>/dev/null; exec opencode -s $SESSION_ID" \
      < /dev/null > "$log" 2>&1
  ) &
  pid=$!

  start=$SECONDS
  loaded=0
  loaded_at=$start
  while [ $((SECONDS - start)) -lt "$KILL_WINDOW" ]; do
    if [ "$loaded" -eq 0 ] && [ $((SECONDS - start)) -le "$LOAD_WAIT" ] && [ -f "$MARKER" ]; then
      if node "$WORK_DIR/validate.mjs" "$MARKER" "$EXPECT_SLOT" "$EXPECT_SECTIONS" >/dev/null 2>&1; then
        loaded=1
        loaded_at=$SECONDS
      fi
    fi
    if [ "$loaded" -eq 1 ]; then
      if grep -q '"render": true' "$MARKER" 2>/dev/null; then
        break
      fi
      if [ $((SECONDS - loaded_at)) -ge "$RENDER_WAIT" ]; then
        break
      fi
    elif [ $((SECONDS - start)) -ge "$LOAD_WAIT" ]; then
      break
    fi
    sleep 0.25
  done

  # Fixed kill window: terminate the TUI we started, and only that one.
  kill_tree "$pid"
  wait "$pid" 2>/dev/null
  pid=""

  failure=""

  if grep -E -i -q "$PLUGIN_ERROR_PATTERNS" "$log"; then
    failure="plugin-load-error-pattern: $(grep -E -i -m 3 "$PLUGIN_ERROR_PATTERNS" "$log" | tr '\n' '|')"
  fi

  summary=""
  if [ -z "$failure" ]; then
    summary="$(node "$WORK_DIR/validate.mjs" "$MARKER" "$EXPECT_SLOT" "$EXPECT_SECTIONS" 2>&1)"
  fi
  if [ -z "$failure" ] && [ "${summary#FAIL }" != "$summary" ]; then
    failure="marker: $summary"
  fi
  # The demo fixture starts its active row 65 s in the past, so the rendered
  # elapsed cell proves the elapsed path end to end, not just the marker fields.
  if [ -z "$failure" ] && ! grep -q "1m 05s" "$log"; then
    failure="demo-elapsed-not-rendered (expected 1m 05s on the active row)"
  fi

  if [ -n "$failure" ]; then
    echo "smoke: attempt $attempt failed: $failure"
    echo "smoke: captured output: $log"
    attempt=$((attempt + 1))
    loaded_status=1
    continue
  fi

  loaded_status=0
  valid_summary="$summary"
  if grep -q '"render": true' "$MARKER" 2>/dev/null; then
    render_seen=1
  fi

  echo "smoke: attempt $attempt loaded: $summary"
  if [ "$render_seen" -eq 1 ]; then
    echo "smoke: render observed in headless pseudo-tty: yes"
    break
  fi

  echo "smoke: attempt $attempt load-only: slot render did not run (session route)"
  attempt=$((attempt + 1))
done

if [ "$loaded_status" -ne 0 ]; then
  echo "smoke: FAIL no attempt loaded the plugin cleanly (see $WORK_DIR/attempt-*.log)"
  exit 1
fi

if [ "$render_seen" -ne 1 ]; then
  echo "smoke: FAIL plugin loaded but the sidebar.content render never ran after $ATTEMPTS attempts." >&2
  echo "smoke: the session route (-s $SESSION_ID) was expected to mount the slot." >&2
  echo "smoke: this is a harness/route problem, not a pass; the coordinator decides any fallback." >&2
  echo "smoke: last marker: $valid_summary" >&2
  echo "smoke: captured output: $last_log" >&2
  exit 3
fi

echo "smoke: PASS"
exit 0
