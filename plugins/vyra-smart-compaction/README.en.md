# dsh-vyra-smart-compaction

[简体中文](README.md) · **English**

Tiered, agent-decided context compaction for DeepSeek Harness: sense context pressure, deterministically pre-prune re-obtainable tool results while it is safe, then prompt the model to compact when thresholds are crossed, or compact history on demand with `/smart-compact`.

## Installation

```sh
dsh plugin --profile web add dsh-vyra-smart-compaction
# DSH Desktop
dsh plugin --profile desktop add dsh-vyra-smart-compaction
```

Restart DSH and refresh the page after installing. The plugin mounts as the host-plane row `smart-compaction` (`dsh-vyra-smart-compaction`), so it serves every agent and agent preset without mounting a second compaction backend. For each agent it uses that preset's own compaction service and falls back to the host `compaction` service when none is provided.

Update and uninstall:

```sh
dsh plugin --profile web update dsh-vyra-smart-compaction
dsh plugin --profile web remove dsh-vyra-smart-compaction
```

## What It Solves

- **Cheap pruning first**: duplicate tool results and oversized re-obtainable results can free many tokens without a model call.
- **Cache-friendly**: a pass is committed only when pressure is in the prune band and estimated reclaim meets the gate; after a commit a re-arm runway prevents rewriting over and over.
- **The agent has facts to decide**: `context_report` tells the model current pressure, thresholds, reclaimable amount, token distribution and largest items; `compact_context` lets the model choose when to compact and how many recent turns to retain.
- **Never blocks a turn**: deterministic pre-pruning runs on the pre-step/command/tool path; failures warn and continue instead of failing the conversation.

## Pressure Ladder

Each measurement uses the session's `tokenMeter`. Usable window = context window − reserved output tokens (floor 1000); the context window comes from `tokenMeter.contextPressure(session).contextWindow` when available, otherwise `defaultContextWindow`. Pressure ratio = current tokens / usable window:

| Rung | Condition | Meaning |
|---|---|---|
| `calm` | `< pruneRatio` | Below the prune band; no action |
| `prune` | `≥ pruneRatio` and `< triggerRatio` | Deterministic prune band; automatic pruning commits if the reclaim gate passes |
| `trigger` | `≥ triggerRatio` and `< emergencyRatio` | Advises the model to call `compact_context`; below the host backend's 0.80 auto trigger by default |
| `emergency` | `≥ emergencyRatio` | Call `compact_context` now; one more large read can overflow the request |

## Configuration

Override fields in the `config` of the `smart-compaction` row in `cordis.patch.yml`; omitted fields use code defaults. Unknown keys fail at mount time.

| Field | Default | Description |
|---|---|---|
| `pruneRatio` | `0.48` | Ratio entering the deterministic prune band, in (0, 1] |
| `triggerRatio` | `0.72` | Ratio that suggests compaction; must exceed `pruneRatio` and not exceed `emergencyRatio` |
| `emergencyRatio` | `0.9` | Emergency compaction ratio |
| `pruneMinReclaimTokens` | `4096` | Minimum estimated tokens a non-forced prune must reclaim before committing |
| `pruneMinResultChars` | `3000` | Minimum characters for a result to become a micro-summary or truncation (floor 200) |
| `dedupMinChars` | `200` | Minimum characters eligible for duplicate detection (floor 0) |
| `pruneRearm` | `true` | Whether to enable the re-arm runway after a committed pass |
| `protectLastN` | `20` | Newest N surface nodes are never rewritten (floor 0) |
| `keepRecentTurns` | `6` | Recent user turns kept verbatim by agent-decided compaction (floor 1) |
| `maxNodesPerPass` | `40` | Maximum replacements committed per pass (floor 1) |
| `headChars` | `1500` | Head characters kept when `microSummary: false` (floor 0) |
| `tailChars` | `600` | Tail characters kept when `microSummary: false` (floor 0) |
| `microSummary` | `true` | Replace oversized results with a structured micro-summary; when off, use head/tail truncation |
| `reobtainableTools` | see below | Array of tool names eligible for deterministic pruning; must be non-empty strings |
| `defaultContextWindow` | `128000` | Fallback when the model declares no context window (floor 1000) |
| `reportTopNodes` | `8` | Default number of largest nodes listed by the report (floor 1) |
| `pressureContextLine` | `true` | Whether to inject a runtime context line when pressure leaves `calm` |

Validation also requires `headChars + tailChars + 64 ≤ pruneMinResultChars` so a head/tail rewrite cannot grow a result; `pruneMinReclaimTokens` floor is 0 and `pruneMinResultChars` floor is 200.

Default `reobtainableTools`: `read`, `list_dir`, `glob`, `grep`, `bash`, `pwsh`, `web_search`, `web_fetch`, `cordis_inspect_query`, `team_task_list`, `team_task_get`, `list_mcp_resources`, `read_mcp_resource`, `memory_search`, `memory_read`, `memory_project`.

## Deterministic Pruning

Only `tool/result` events are considered, and only when the tool name is in `reobtainableTools`, the character count is at least `dedupMinChars`, the event is not among the newest `protectLastN` surface nodes, and it is not an archive/duplicate/host-pruner marker result.

- **Duplicate results**: the earliest verbatim copy stays and is never summarized; later copies are replaced with a fixed marker saying the result is identical to an earlier result of that tool, the full text remains in the session log, and the tool can be re-run if needed.
- **Oversized non-duplicates**: rewritten when characters reach `max(pruneMinResultChars, dedupMinChars)`. With `microSummary` on, the result becomes a micro-summary with line/character counts and a re-run hint; with it off, the head (`headChars`) and tail (`tailChars`) stay and the middle becomes `[... N characters pruned by smart-compaction ...]`. The replacement is only adopted if shorter.
- **Commit**: appends a `compaction/prune` shadow-price record and writes the replacement as a `tool/result` with `surfaceOp: { op: "replace", startSeq, endSeq }` and `sourceEventSeqs`. A failed replacement warns and continues.

Scheduling gates:

- Skip when pressure is below `pruneRatio`, unless forced.
- When `pruneRearm` is on and pressure is below `rearmTokens`, skip. After a commit, `rearmTokens = afterTokens + max(reclaimed, floor(usableWindow × pruneRatio), pruneMinReclaimTokens)`.
- Do not prune twice in the same turn unless forced.
- Non-forced passes require estimated reclaim ≥ `pruneMinReclaimTokens`.
- Commit at most `maxNodesPerPass` replacements per pass.
- Prune state for a session is cleared on compaction, summary, or disposal.

## Tools

### `context_report`

Reports current context pressure for the session. Parameter: `topNodes` (optional integer overriding the default `reportTopNodes`). Output always contains `summary`, `usedPercent`, `rung`, `pressureTokens`, `usableTokens`, `contextWindow`, `recommendation`; the detailed text also includes thresholds, the re-arm runway, deterministic prune plans, history, token distribution by node type, baseline tokens and the largest nodes. Without an owning session it returns an `unavailable` placeholder; when measurement is unavailable it explains that instead of throwing.

Advice changes by rung: below the prune band no action is needed; in the prune band it reports how much automatic pruning can still free or that nothing cheap remains; `emergency` says to call `compact_context` now; `trigger` recommends compacting before more large reads and notes that the latest `keepRecentTurns` turns stay verbatim.

### `compact_context`

Calls the compaction backend to summarize earlier history while keeping recent turns verbatim. Parameters:

- `mode`: `recommended` (default) compacts everything before the retained tail; `range` compacts only `startSeq` through `endSeq`.
- `keepRecentTurns`: user turns kept verbatim in `recommended` mode.
- `startSeq` / `endSeq`: required integers for `range`; edges must not split an assistant tool call from its result.

Behaviour: if pressure is already at `pruneRatio`, a forced deterministic pre-prune runs first to reduce what the later summary request must read. `recommended` mode declines spans where the user-turn count is at or below the retained turns or where cuts would split a tool call/result pair; `range` validates its arguments before calling the engine. Output: `summary`, `replacedItems` (shadowed seq count) and `replacedTokens` (shadowed token count); the summary reports before/after pressure and freed tokens. Failures return an actionable message without throwing.

## Command and UI

### `/smart-compact`

Takes no arguments (extra arguments produce `Usage: /smart-compact (no arguments)`). Needs a session and a compaction backend; returns an unavailable error while compaction is running or the agent is not idle. If pressure is at `pruneRatio` it forces pruning first, then calls `compactNow`. If there is no compactable history it says so; success reports compacted item count, estimated summarized tokens, pressure before/after, and any pre-prune note.

### Composer Pressure Chip

The client registers `smart-compaction-pressure` (order 20) in `conversation.composer.dock`. It polls `GET /api/smart-compaction/pressure?session=<id>` every 5 seconds with browser credentials. It hides when there is no session, the report is unavailable, `ok !== true`, or the rung is `calm`; otherwise it shows the button `◱ Context <percent> · <rung>`. Expanding shows the recommendation, `<pressureTokens> / <usableTokens> tokens of a <contextWindow>-token window`, and a hint to run `/smart-compact` or let the agent decide with `compact_context`. Emergency uses the error color, trigger uses warning, and the other rungs use secondary; errors hide the chip.

### HTTP Endpoint

`GET /api/smart-compaction/pressure?session=<id>` is registered via `connection.fetch.register` (if the connection service is not ready at mount, registration is retried after `ctx.inject(['connection'])`):

- Unknown session: HTTP 404 `{ ok: false, reason: "unknown-session" }`.
- Measurement unavailable: returns the report content (`ok` is not true).
- Normal: `{ ok: true, usedPercent, usedRatio, rung, pressureTokens, usableTokens, contextWindow, recommendation }`.

### Runtime Context Line

When `pressureContextLine` is enabled and the rung is not `calm`, a `smart-compaction:pressure` context line is injected: `Context pressure X/Y tokens (P% of the usable window): ...`. Up to the trigger rung it suggests calling `context_report` when appropriate; emergency says to call `context_report` then `compact_context` (keeping the latest `keepRecentTurns` turns verbatim).

## Project Layout

```text
vyra-smart-compaction/
├── package.json          # manifest and exports (. / ./client / ./locale/*.json / ./icon)
├── cordis.patch.yml      # host row and annotated default config
├── index.js              # config validation, pressure measurement, prune planning/commit, tools, command, route, context line
├── client.js             # composer pressure chip (polling and expanded panel)
├── icon.svg              # icon
├── assets/qq-group.png   # community QR code
└── locale/{en,zh}.json   # plugin metadata
```

## Development Checks

```sh
node --check index.js
node --check client.js
```

## Known Limits

- Deterministic pruning only rewrites `tool/result`; it never touches user messages, assistant messages, or the newest `protectLastN` nodes.
- It only applies to tools in `reobtainableTools`; override the default list to match your tool set.
- Without `tokenMeter` pressure cannot be measured and tools/commands return clear unavailable messages; without a compaction backend `compact_context` only explains that summarization is unavailable and does not fall back to another compactor.
- A non-forced prune that cannot reach `pruneMinReclaimTokens` is abandoned to preserve prefix-cache gains; for an immediate reclaim use a forced path (for example, calling `compact_context` or `/smart-compact` once in the prune band).
- `triggerRatio` defaults to 0.72, intentionally below the host compaction backend's own 0.80 auto trigger so the advisory band appears before automatic compaction.

## License

[MIT](./LICENSE)

## Community

Questions, feature requests or just curious how others use it? Join the QQ group: 1121362543.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
