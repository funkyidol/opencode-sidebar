#!/usr/bin/env bash
#
# smoke.selftest.sh — negative control for scripts/smoke.sh.
#
# Copies the plugin into .smoke/broken, appends a syntax error, runs the harness
# against that copy, and asserts the harness fails. A harness that passes a
# broken plugin proves nothing, so this check guards the smoke test itself.
#
# It never modifies src/ and never touches ~/.config. The copy is deleted on exit.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BROKEN="$ROOT/.smoke/broken"

cleanup() {
  [ -d "$BROKEN" ] && rm -rf "$BROKEN"
}
trap cleanup EXIT INT TERM

cleanup
mkdir -p "$BROKEN/src"

if [ ! -f "$ROOT/package.json" ]; then
  echo "selftest: FAIL package.json missing" >&2
  exit 2
fi
if [ ! -f "$ROOT/src/tui.tsx" ]; then
  echo "selftest: FAIL src/tui.tsx missing" >&2
  exit 2
fi

cp "$ROOT/package.json" "$BROKEN/package.json"
cp "$ROOT/src/tui.tsx" "$BROKEN/src/tui.tsx"
printf '\nthis is not valid tsx (((\n' >> "$BROKEN/src/tui.tsx"

echo "selftest: running the harness against a deliberately broken plugin copy"
PLUGIN_PATH="$BROKEN" SMOKE_ATTEMPTS=1 SMOKE_KILL_WINDOW=50 bash "$ROOT/scripts/smoke.sh"
code=$?

if [ "$code" -eq 0 ]; then
  echo "selftest: FAIL the harness passed a broken plugin (expected non-zero)" >&2
  exit 1
fi
if [ "$code" -eq 2 ]; then
  echo "selftest: FAIL precondition error ($code), the negative control did not exercise a load failure" >&2
  exit 1
fi

echo "selftest: PASS broken plugin rejected with exit $code"
exit 0
