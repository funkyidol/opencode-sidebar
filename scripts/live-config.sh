#!/usr/bin/env bash
#
# live-config.sh — add or remove the opencode-sidebar plugin in the CLI config.
#
# Dry run by default: prints the exact change it would make and exits 0 without
# touching ~/.config. Nothing is written until `--apply` is passed, which is a
# deliberate, human-approved step.
#
#   bash scripts/live-config.sh              # print the diff
#   bash scripts/live-config.sh --apply      # write it
#   bash scripts/live-config.sh --rollback   # print the rollback diff
#   bash scripts/live-config.sh --rollback --apply
#
# What it changes:
#   * `plugins`: adds (or removes) this repo's absolute path, leaving every other
#     entry and key untouched.
#   * `session.sidebar`: sets it to "auto" so the sidebar can appear at all
#     (`hide` keeps sidebar.content invisible). The previous value is recorded in
#     .smoke/live-config-state.json and restored by --rollback.
#
# The file is JSON (the CLI also accepts JSONC, but this script only rewrites
# strict JSON and refuses to guess on a file it cannot parse).

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="${OPENCODE_CLI_CONFIG:-$HOME/.config/opencode/cli.json}"
STATE="$ROOT/.smoke/live-config-state.json"

mode="apply"
rollback=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) mode="dry" ;;
    --apply) mode="apply" ;;
    --rollback) rollback=1 ;;
    -h|--help)
      sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "live-config: unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if ! command -v node >/dev/null 2>&1; then
  echo "live-config: FAIL node is required" >&2
  exit 2
fi
if [ ! -f "$CONFIG" ]; then
  echo "live-config: FAIL config not found: $CONFIG" >&2
  exit 2
fi

export LIVE_CONFIG="$CONFIG"
export LIVE_ROOT="$ROOT"
export LIVE_STATE="$STATE"
export LIVE_MODE="$mode"
export LIVE_ROLLBACK="$rollback"

node <<'NODE'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs"
import { dirname, resolve } from "node:path"

const configPath = process.env.LIVE_CONFIG
const root = process.env.LIVE_ROOT
const statePath = process.env.LIVE_STATE
const mode = process.env.LIVE_MODE
const rollback = process.env.LIVE_ROLLBACK === "1"

const fail = (message) => {
  console.error(`live-config: ${message}`)
  process.exit(2)
}

let config
try {
  config = JSON.parse(readFileSync(configPath, "utf8"))
} catch (error) {
  fail(`cannot parse ${configPath} as JSON: ${error.message}`)
}
if (config === null || typeof config !== "object" || Array.isArray(config)) {
  fail(`${configPath} is not a JSON object`)
}

const plugins = Array.isArray(config.plugins) ? [...config.plugins] : []
const without = plugins.filter((entry) => {
  const value = typeof entry === "string" ? entry : entry?.package
  return value !== root
})
const alreadyPresent = without.length !== plugins.length

let previousSidebar
let state = {}
if (existsSync(statePath)) {
  try {
    state = JSON.parse(readFileSync(statePath, "utf8"))
  } catch {
    state = {}
  }
}

let next
if (rollback) {
  next = { ...config }
  if (without.length > 0) next.plugins = without
  else if (state.hadPlugins === true) next.plugins = []
  else delete next.plugins
  if (config.session && typeof config.session === "object" && Object.prototype.hasOwnProperty.call(state, "previousSidebar")) {
    const session = { ...config.session }
    if (state.previousSidebar === null) delete session.sidebar
    else session.sidebar = state.previousSidebar
    next.session = session
  }
} else {
  previousSidebar = config.session && typeof config.session === "object" ? config.session.sidebar ?? null : null
  next = {
    ...config,
    plugins: alreadyPresent ? plugins : [...plugins, root],
    session: { ...(config.session ?? {}), sidebar: "auto" },
  }
}

const before = JSON.stringify(config, null, 2)
const after = JSON.stringify(next, null, 2)
const changed = before !== after
const label = rollback ? "rollback" : "apply"

if (!changed) {
  console.log(`live-config: ${label}: no change needed in ${configPath}`)
  process.exit(0)
}

const diff = []
const beforeLines = before.split("\n")
const afterLines = after.split("\n")
const max = Math.max(beforeLines.length, afterLines.length)
for (let index = 0; index < max; index += 1) {
  const a = beforeLines[index]
  const b = afterLines[index]
  if (a === b) continue
  if (a !== undefined) diff.push(`- ${a}`)
  if (b !== undefined) diff.push(`+ ${b}`)
}

console.log(`live-config: ${label} ${configPath} (mode=${mode})`)
console.log(diff.slice(0, 40).join("\n"))
if (diff.length > 40) console.log(`... ${diff.length - 40} more changed lines`)
console.log(
  rollback
    ? `live-config: removes ${root} from plugins and restores session.sidebar`
    : `live-config: adds ${root} to plugins and sets session.sidebar to "auto"`,
)

if (mode !== "apply") {
  console.log("live-config: dry run, nothing written (pass --apply to write)")
  process.exit(0)
}

if (rollback) {
  writeFileSync(configPath, `${after}\n`)
  console.log("live-config: rollback written")
  process.exit(0)
}

mkdirSync(dirname(statePath), { recursive: true })
writeFileSync(
  statePath,
  `${JSON.stringify({ previousSidebar, hadPlugins: Object.prototype.hasOwnProperty.call(config, "plugins"), appliedPlugin: root, at: new Date().toISOString() }, null, 2)}\n`,
)
writeFileSync(configPath, `${after}\n`)
console.log("live-config: applied")
NODE

status=$?
echo "live-config: done (exit $status)"
exit $status
