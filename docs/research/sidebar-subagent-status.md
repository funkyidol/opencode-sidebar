# Feasibility: live subagent status, ordering and current action

Date: 2026-12-11 · OpenCode `v2.5.1` · plugin repo `~/git/opencode-sidebar`

## Question

Can the sidebar (a) order subagents active-first, (b) collapse the idle list,
(c) animate an active indicator, and (d) show what the active subagent is doing
right now — all from the TUI plugin API, without touching OpenCode itself?

## Verdict

Yes, for all four. Two data sources carry the content, and animation is a local
Solid signal, not a host feature.

## Evidence

### Subagent identity and status

`data.job.list(sessionID)` — "Running background jobs owned by the session or any
session below it. Experimental."
(`node_modules/@opencode/plugin/dist/tui/context.d.ts:81-84`)

`JobSubagent` (`@opencode/client` generated types, `types.d.ts:1441-1451`):

```ts
{ kind: "subagent", id, sessionID, status, title?, time, childSessionID, agent, description }
```

- `JobStatus = "running" | "completed" | "error" | "cancelled"` (`types.d.ts:505`)
- `JobTime = { started: number; completed?: number }` (`types.d.ts:506-509`)

Backed by a real endpoint: `GET /api/experimental/job` (and
`POST /api/experimental/job/{id}/cancel`). Being experimental, it needs a
fallback to the current `session.family` + `session.status` path if the list is
empty or the call throws.

`description` gives the task text the parent handed the subagent, which is a
better idle label than the session title.

### Current action

`data.session.message.list(childSessionID)` →
`SessionMessageInfo[]` (`context.d.ts:52-57`), where an assistant message carries:

```ts
content: Array<Text | Reasoning | Tool>
```

and a tool part is (`types.d.ts:4147-4159`):

```ts
{ type: "tool", name: string, state: { status: "streaming"|"running"|"completed"|"error", input }, time: { created, ran?, completed? } }
```

So "current action" = the last tool part in the newest assistant message whose
state is `running` or `streaming`: `name` plus one target field from `input`
(`filePath`, `path`, `command`, `pattern`, `description`, `query`), and elapsed
time from `state`/`time` against a clock.

`data.session.message.sync(sessionID)` exists to pull a child session's messages
that the TUI has not loaded yet; it must be coalesced, not called per render.

### Animation

Nothing in the slot API animates. The plugin is plain Solid over OpenTUI, so a
`createSignal` frame counter advanced by `setInterval` re-renders just that
component; `onCleanup` clears the interval. The interval must only run while at
least one subagent is active, or the sidebar re-renders forever for nothing.

The smoke harness can observe it: the plugin already writes per-section rendered
row counts to the marker; recording the last frame index proves the tick runs.

## Risks

| Risk | Mitigation |
| --- | --- |
| `job.list` is experimental and may be absent | Fall back to `family` + `status`; test both paths |
| Child messages unsynced → no action text | Coalesced `message.sync` for running children only; label degrades to the job description |
| Animation wakes the renderer constantly | Tick only while active; 100 ms; stop on idle and teardown |
| Elapsed time drifts or freezes | Derive from an injected clock; the tick advances it while active |
| Ordering flicker when a subagent finishes | Stable sort keys (status group, then start time, then id) |

## Recommendation

Extend the existing plugin rather than a new one: keep the section, feed it a
richer row (status group, action label, elapsed), and render the active rows with
a spinner. Pure derivation stays in `src/derive` so ordering, collapsing and
action parsing are unit-tested; only the frame tick lives in the component.
