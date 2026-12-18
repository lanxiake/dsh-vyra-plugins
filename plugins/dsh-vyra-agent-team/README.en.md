# dsh-vyra-agent-team

[简体中文](README.md) · **English**

An Agent team made of one Lead and N resident bots: direct it with `@`, hand out work in parallel, and watch real runtime state in the panel.

```sh
dsh plugin --profile web add dsh-vyra-agent-team
```

## What this is

A DeepSeek Harness plugin that keeps a resident Agent team (one Lead plus members) alive in **one window**. Members are real host sessions (`agents.create`) with their own persona section and tool surface. The Lead uses `team_delegate` to hand out work; members report, speak, and ask with `team_update` / `team_post` / `team_ask`; group chat supports `@name` mentions.

Bots are profile-level entities stored in `bots/<botId>.json`: they outlive a team, can belong to multiple teams, and carry their own name, role, persona, instructions, capability/tool/MCP toggles, skills, model, concurrency limit, duty heartbeat, and default-bot flag. A team (`teams/<teamId>.json`) arranges bots into a roster and maintains the Lead, tasks, plans, and message ledger.

## How this differs from three similarly named things

All four sound like "agent teams", but they solve problems at **different layers**:

| Name | What it is | What it owns | What it does not own |
|---|---|---|---|
| **ds-bot** | A complete bot product (multi-platform ingress, sessions, plugin ecosystem) | "How to bring agents into chat platforms and operate lots of sessions" | An in-process team collaboration model (who delegates to whom, how many levels deep, how results return) |
| **vyra-agent-manager** | DSH's **Agent preset** manager | "Who a new session starts as": packaging and installing prompts / tools / skills | How sessions collaborate; it manages **definitions**, not **relationships** |
| **dsh-agent-teams** | Another team implementation shipped with the host (`dsh-agent-team` + `team_task_*` tools) | The task board lives in the **Lead session's log**; session state carries team state | A process-level data root, cross-window write ownership, and a ledger independent of session lifetime |
| **This plugin (dsh-vyra-agent-team)** | An in-process, file-backed team runtime shareable across windows | Team roster (JSON), coordination ledger (SQLite work/inbox), event ledger (jsonl), delegation generations (attempt tokens), write ownership (`state.lock`) | Chat-platform ingress (ds-bot's job); preset management (agent-manager's job) |

**Why a fourth one?** None of the first three provides team collaboration state that survives **across windows and restarts**. ds-bot is a product layer, agent-manager manages definitions, and the host's built-in agent-teams stores state in **one session's log** — delete that session, close the window, or open the same team in two DSH windows and its state disappears or diverges. This plugin persists the three sources of truth — roster / ledger / events — as files under `$DSH_HOME/agent-team/` and uses `state.lock` to pick a single writer. Close the window, reopen it, and the team is still there with truthful numbers in the panel.

One-line trade-off: **"a product that installs together" → ds-bot; "a pile of selectable Agent personas" → agent-manager; "the host's native team" → dsh-agent-teams; "a reusable team that stays alive after closing and can be viewed from two windows" → this plugin.**

## Installation

**DSH Web (default)**

```sh
dsh plugin --profile web add dsh-vyra-agent-team
```

**DSH Desktop**

```sh
dsh plugin --profile desktop add dsh-vyra-agent-team
```

**From this repository's source**

```sh
git clone https://github.com/lanxiake/dsh-vyra-plugins.git
dsh plugin --profile web add ./dsh-vyra-plugins/plugins/dsh-vyra-agent-team
```

Upgrade / uninstall:

```sh
dsh plugin --profile web update dsh-vyra-agent-team
dsh plugin --profile web remove dsh-vyra-agent-team
```

Restart DSH Web (or the Desktop app) after installation. The panel appears under "Agent 团队" in the left sidebar and defaults to the "bots first" layout:

- On first start (no team in the data root), it automatically creates a minimal team named "智能团队" with a Lead and four members (Requirements Officer 需求官 / Architect 架构师 / Developer 开发 / Reviewer 审核), and creates the matching Bot records. If a team already exists, nothing is changed.
- "我的 Bots" lists every bot with running/queued counts; `+` creates a bot, clicking a bot opens a direct chat, and the footer states which default bot answers when nobody is `@`-mentioned.
- View entries: **Overview** (current bot and its tasks), **Bots**, **Relation map**, **Group chat**, **Settings**, **Diagnostics**, and **History** (archived teams).
- Typing `@BotName do something` in an ordinary session is intercepted by `agent/pre-step` and dispatched to that bot's team.

**Where data lives**: `$DSH_HOME/agent-team/` (`DSH_HOME` is usually `~/.dsh`). Point it elsewhere with `config.dataRoot` in `cordis.patch.yml`. Upgrades replace only the plugin install directory, never this data directory.

**Workspace**: all teams share one workspace at `<root>/workspace`, registered in the host Workspace list under the team name. Member sessions are titled with the member name or `Agent · task title`, and are attached to this shared workspace. Legacy per-team registrations under `<root>/workspaces/...` are pruned and deduplicated at startup.

**Logs**: NDJSON in `<root>/logs/agent-team.log`, rotated once to `.1` at 4 MB. By default it logs a body preview (length + first 80 characters); with `logBodies: true` it records up to 1000 characters.

**Lock**: write ownership lives in `$DSH_HOME/agent-team/state.lock`. Whoever holds it is this window's writer; other windows are read-only (normal, not a failure — see [Troubleshooting](#troubleshooting)).

## Configuration

Set `config` on the `agent-team` row in `cordis.patch.yml` (the default is an empty object `{}`):

```yaml
- id: agent-team
  name: 'dsh-vyra-agent-team'
  config:
    dataRoot: D:/agent-team   # default: $DSH_HOME/agent-team
    writeRetryMs: 15000       # how often a read-only window retries the lock (1000–3600000)
```

| Key | Default | Meaning |
|---|---|---|
| `dataRoot` | `$DSH_HOME/agent-team` | Data root; invalid values fall back to the default and log a warning |
| `writeRetryMs` | `15000` | Interval for a read-only window to retry acquiring `state.lock`, clamped to 1 s–1 h |
| `resetData` | `false` | **Dangerous**: wipes teams / bots / tasks / events / workspace / `work.sqlite*` at startup, then reinitializes |
| `log` | `true` | Whether to write `<root>/logs/agent-team.log` |
| `logLevel` | `'info'` | `error` / `warn` / `info` / `debug` |
| `logBodies` | `false` | When `true`, logs up to the first 1000 characters of bodies (default: length + 80-character preview) |
| `sessionSweepMs` | unset | Idle task-session sweep interval; **only enabled when explicitly set and ≥ 1000**, off by default |
| `sessionIdleMs` | `1800000` (30 minutes) | Idle threshold for task sessions |
| `stallSweepMs` | `300000` (5 minutes) | Stalled-task sweep interval (minimum 1000 ms) |
| `stallMs` | `600000` (10 minutes) | How long a task may make no progress before being marked `stalled` (positive milliseconds) |
| `dutyTickMs` | `60000` (1 minute) | Duty heartbeat sweep interval (minimum 5000 ms) |

## Capabilities

### Tools (12 for the Lead / 5 for members)

**Lead-only (7)**

| Tool | What it does |
|---|---|
| `team_lead` | Claims the current session as a team's Lead. Without `teamId` it prefers a team with no bound Lead, or creates a new team. `takeover: true` is required to displace an already-claimed Lead |
| `team_list` | Lists team members, roles, live activity, open task counts/subjects, and the available capability catalog |
| `team_status` | Team summary and progress. `tasks: true` pages task details (`limit` max 20, `offset`); responses have a hard 16 KiB cap and task titles truncate at 80 characters; filter with `agent` |
| `team_halt` | Halts the whole team; **requires `confirm: true`**; cancels unfinished tasks and stops running work; deletes no data |
| `team_resume` | Resumes a halted team; clears `halted`/`haltReason` and **does not restore** cancelled tasks |
| `team_plan` | Submits a work plan (`summary?`, `members[]`, `tasks[]`, at least one required); sets the team to `staged` with **no sessions created and nothing dispatched** |
| `team_approve` | Approves the `team_plan` plan and starts it; requires a real user message after the plan (or panel approval), so the model cannot self-approve in the same turn; idempotent |

**Member / shared (5; the Lead has all five, members have exactly these five)**

| Tool | What it does |
|---|---|
| `team_delegate` | Hands out work: `to` (name or id) + `goal`. The Lead is not depth-limited; members can delegate at most 2 levels. Rejects self, removed/unknown targets, and cycles. If the target's concurrency is full, creates only a queued task and returns `queued` |
| `team_update` | Reports task progress: `task_id`, `attempt_id`, `status` (`claimed` / `in_progress` / `completed` / `failed` / `cancelled` / `note`), plus optional `summary` / `error` / `note`. The token is a CAS credential; mismatch returns `stale`. At most 50 evidence entries; terminal states settle work and reply to the Lead |
| `team_post` | Posts to the group: `text` or `pass: true`; zero-echo, creates no work; `pass` sends only `PASS_TOKEN` and settles nothing; rejected while `halted` / `staged` |
| `team_ask` | Asks another member a question (`to`, `question`); creates a task + work, and the answer comes back as the work's result; rejected while `halted` / `staged` |
| `team_cancel` | Cancels **your own** task (`task_id`, `reason?`); idempotent if already terminal; interrupts the session and settles work |

The Lead owns all 12 tools; members own the 5 shared ones and **cannot see** any of the 7 Lead-only tools. Isolation has three layers: ① the tool definitions are **not registered at all** for members; ② `tools.restrict({ deny })` masks inherited global tools with the same names; ③ a synchronous `tools.guard` re-checks Lead identity at execution time (fail-closed when identity cannot be determined).

`team_update` has a loop breaker: three consecutive calls with identical parameters, or four consecutive failures, mark the member `blocked` in the roster (reason `tool-loop`); the panel can clear the block. Member status is re-derived from owned tasks, and terminal task states release concurrency slots according to `maxConcurrentTasks`.

### Delegation depth limit: 2 levels

```
User → Member A (level 1) → Member B (level 2) → ✗
Lead → Member A (level 1) → Member B (level 2) → ✗
```

The Lead **does not consume a level**. A level-2 member that tries to delegate again is rejected, and the message tells it to finish the work itself. This gate exists because `wouldCycle` only prevents **cycles** (A→B→A), not **chains** (A→B→C→D…): a "D thinks someone else is needed" task can keep spawning real LLM turns. Use `team_ask` or `team_post` when coordination is actually needed.

### Duty heartbeats

The bot's `duty` field (`{ everyMs, prompt, quiet? }`, or a plain string used as `prompt`) wakes it periodically while idle to run an inspection round: `prompt` is required, the interval is limited to 1 minute–24 hours (default 5 minutes), and `quiet` defaults to `true` (stay silent when there is nothing to report). It only wakes a bot when the team is `running`, the window is writable, the bot is not `removed` / `blocked` / `paused` / `stopping`, and its status is `idle`, to prevent pile-ups and busy loops. Every heartbeat really spends one turn of tokens. Configure it through the `create-bot` / `save-bot` API field; the panel editor has no dedicated duty form yet.

### Panel

The panel defaults to the "bots first" layout; the host can also load the classic roster view (`view: 'classic'`).

| Section | Contents |
|---|---|
| My Bots | Bot avatar/initial, default badge, running/concurrency-limit readout, queued count, IM binding; `+` creates a bot, clicking opens a direct chat |
| Bot editor | Name (also the `@` name), role, persona (required), instructions, capability/tool/MCP toggles, skills, denied tools, model (follows the host by default), reasoning effort, concurrency limit (1–16), face/avatar |
| Overview | Current bot card, tasks and status badges (working / failed / waiting / delivered / pending / unassigned / removed), progress, current task, unread count |
| Relation map | Member / task nodes and dispatch / dependency / report / working-on edges; filters for all, live, running, pending, needs attention, or members only; collapses overflow nodes and reports how many were hidden |
| Group / direct chat | Group history, `@` mentions, control messages, markdown rendering, message navigation ("locate my message" / back to latest); history can be cleared per group and per bot |
| Settings | Host default model selection; bots default to "follow host"; the model catalog comes from the host plugin and shows an empty state when unavailable |
| Diagnostics | Host log tail (`log-tail`) and diagnostic actions such as clearing member blocks |
| History | Archived teams. Archiving only moves a team out of the main list; no data is deleted and it can be restored any time. Archiving is blocked while unfinished tasks remain or a plan is still staged |
| Plan review | Shown at the top of Overview while a team is `staged`: member/task lists, "Approve and start", "Ask for changes", and "Discard this plan" (discard requires two-step confirmation) |
| Errors / empty / loading | Each has a dedicated view (`read-only`, `team-not-found`, `409`, etc.) |

**Refreshing**: when work is in flight it refreshes every second; when everything is idle it probes every 5 seconds. Snapshots carry a revision and polling uses ETag/304 to avoid re-rendering unchanged data. **A failed turn settles itself**: when a model exits with an error (`turn/end` with `reason.kind = 'error'`), tasks running on that session are marked `failed`, the reason (the host's message) is shown on the task row, and the slot is released immediately. User-initiated abort (`aborted`) is not a failure, and normal ends (`stop` / `tool-calls`) change nothing. If a task never even started (no `turn/end` at all), the stall sweep marks it `failed` after 10 minutes without progress (`failure.code = 'stalled'`).

### Group chat and `@` mentions

- Typing `@Alice take a look at this` in the group dispatches only to Alice; Chinese names work. `@all` / `@所有人` / `@全体` broadcast to all live non-Lead members. Without an `@`, routing goes "currently selected bot → default bot"; if neither exists it refuses to guess rather than pick someone at random.
- Typing `@AgentName` in an ordinary session (not a team-owned session): `agent/pre-step` parses the name and dispatches it to that bot's team, then rejects the current step so the current session's Agent does not answer it again. It only intercepts when dispatch actually happened.
- Members post with `team_post`, which may include `@` mentions. Bot speech is **zero-echo** (a present `fromBotId` never triggers new dispatch), so one group sentence cannot fan out into a turn for everyone. Unknown names produce an explicit notice instead of silently falling through to the default bot.
- A member's main chat runs at most one turn at a time (two quick messages are answered in order in the same session); concurrency limits apply to **tasks**.

## Known limitations

| Limitation | Fact | Impact / handling |
|---|---|---|
| **No cross-store transaction between roster and work** | The roster is written under the team lock (JSON), while work lives in the ledger (SQLite, a separate connection), so they are not one transaction. This permits a direction-safe intermediate state: roster says `completed` while the ledger still says `running`. The reverse order (settling work before writing the roster) is unsafe because the member would look idle and redo the same job | Allowed intermediate state; use the roster to judge "the work is done" and the ledger to judge "can we dispatch more" |
| **Single writer** | One writer per data root (the `state.lock` holder). Other windows are read-only: writes return `read-only` (409), reads keep working | Normal. After the owning window closes, other windows take over within 15 seconds (`writeRetryMs`) |
| **Resetting the lock** | If the holder crashes or is killed, the lock file remains; PID reuse can make the "another window is managing this" message misleading. Manual reset:<br>1. Close **all** DSH windows;<br>2. Delete `$DSH_HOME/agent-team/state.lock`;<br>3. Open any one window again.<br>PowerShell: `Remove-Item "$env:USERPROFILE\.dsh\agent-team\state.lock"` | Only do this when you are sure no other window is running |
| **`MAX_AGENTS_PER_TEAM` is not enforced** | The constant exists (12), but adding or materializing members does not validate it; teams can exceed the limit | The panel warns but does not block; to be enforced in P1 |
| **`setup-skipped` degradation** | If the host does not run `setup` in `agents.create`, the session exists but has no persona section, capability tools, or team tools. Materialization reports `degraded: ['setup-skipped']` with a warning | Only happens when host behavior changes; an empty tool surface is the signal |
| **Member tool surface depends on capability declarations** | A member with `capabilities: []` gets no capability tools (`read` / `write` / `pwsh`, etc.), only team tools. This is legal (`degraded: ['no-capabilities']`) | Tick capabilities in the panel for the bot, or accept "it only talks and cannot act" |
| **`denyTools` does not understand capability ids** | `denyTools: ['files']` has no effect (the server has no blockable "capability" object); remove the capability from `capabilities` instead; materialization warns `ignored-deny` | Uncheck the capability in the Bot editor |
| **Live activity is `unknown` after restart** | `activity` comes from the host registry (live sessions), and old sessions are absent in a new process, so every member reads `activity: 'unknown'` after restart and badges fall back to the roster | Truthful value, not a bug; delivered facts such as `completed` tasks remain |
| **Chat shares a session; tasks each get one** | User chat (`kind: 'chat'`) always reuses the bot's foreground session; only truly dispatched tasks (`kind: 'task'`) create a new session named `Agent · task name` | A bot's N tasks each have independent context; sessions attach to the shared workspace |
| **A duty post is a "heartbeat", not a resident process** | Host Agents are turn-based: inject a message → run a turn → `idle`. So "always running" means waking it every `everyMs` for an inspection round; gaps between rounds are resting. A hand-rolled `while(true)` would fight the host's inbox, leases, and write ownership | Configure via the duty field; interval 1 minute–24 hours, default 5 minutes; must stay silent when idle; heartbeats only wake idle bots and never queue |
| **Idle task-session sweep is off by default** | Only enabled when `sessionSweepMs ≥ 1000` is set explicitly; default `sessionIdleMs` is 30 minutes | Avoids disturbing just-finished task sessions; turn it on when you need to reclaim resources |
| **The event ledger is read in full** | Every snapshot reads all of `events.jsonl` (`messageCount` needs the total rather than just the tail); measured knee: ~100k events / 58 MB ≈ 285 ms | Fine for dozens of members / tens of thousands of events; larger ledgers need incremental or paged reads |
| **Plan approval boundaries** | `team_plan` only writes `staged` and dispatches nothing; `team_approve` requires a real user message after the plan or panel approval; `team_halt` cancels unfinished tasks, and `team_resume` does not restore them | Do not halt if you need to keep tasks; dispatch again or re-plan |
| **Archive and relation map are derived** | Archiving only flips a roster flag and deletes no files; the relation map is derived from dispatch/task data, and overflow nodes are collapsed with a hidden count | Finish unfinished tasks before archiving; use the map for current collaboration, not as an audit ledger |
| **`team_status` / panel size caps** | `team_status` has a hard 16 KiB cap and truncates task titles at 80 characters; `tasks: true` pages with `limit` / `offset` | Use paging for large teams; full task details live in the panel drawer or diagnostic scripts |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Panel says "read-only" / write buttons are grey / writes return 409 | Another DSH window holds `state.lock`. This is **normal**: one team has one writer | ① Operate in the owning window; ② or close that window and this one takes over within 15 seconds; ③ if neither works, reset the lock as above |
| Read-only but **no** other window is open | The holder crashed and the lock file remained; PID reuse can also make the message misleading | Delete `state.lock` using the reset steps |
| `denyTools` with a capability id has no effect | The server has no blockable "capability" object, so `denyTools: ['files']` reports `ignored-deny` | Remove the item from `capabilities`, or uncheck it in the editor |
| `team_update` returns `stale` | ① `attempt_id` is missing; ② it is the previous generation's token (re-dispatched or already settled) | Use the `令牌：att_...` from **this** dispatch message; if re-dispatched, wait for the next dispatch rather than retrying |
| `team_update` reports missing parameters / a member is marked `blocked` | The model repeatedly sent the same invalid parameters and tripped the loop breaker (`tool-loop`) | Clear the block in the panel; confirm dispatch messages include the `attempt_id` example |
| Group post returns `no-group` | The group module is unavailable (`group.js` did not export `postToGroup`) — a plugin issue | Reinstall the plugin; does not occur under normal assembly |
| Route returns `idempotency-key-reused` | The same idempotency key was submitted a second time with different text (only same key + same text is a safe replay) | Reuse the same key and text, or use a new key |
| Route returns `401` | Not logged in / rejected by the `Connection` fence | Log in through DSH first; auth is fail-closed (missing auth returns 401/503 rather than bypassing auth) |
| Snapshot returns `409` | The roster is not JSON, has a newer version, or has an invalid shape (`broken-json` / `schema-too-new` / `invalid-team`) | Inspect `error.code`; when the roster is unreadable, `readTeam` keeps a backup |
| A member "cannot do anything" | Its `capabilities` is empty (`degraded: ['no-capabilities']`) | Tick capabilities for it in the panel |
| Everyone in the panel shows `unknown` | The host was just restarted and old sessions are not in the new process | Normal; dispatch once (or wait for an idle edge) and live activity repopulates |
| **A task stays "in progress" and the bot keeps "working"** | ① That turn failed (there is a `turn/end`) — settled live; ② that turn never started (no `turn/end` at all) — caught by the stall sweep (every 5 minutes; over 10 minutes without progress marks `failed` with `failure.code = 'stalled'`) | Wait up to 15 minutes and it will fail and free the slot, then resend; to check immediately, use the diagnostic scripts below |
| Nobody answers without an `@` | The router refuses to guess when there is neither a current bot nor a default bot | Select a bot, mention `@Name` explicitly, or set a default through the `isDefault` field of the `create-bot` / `save-bot` API |
| `DSH_PROBE=1` e2e is skipped | No installed DSH was found (`locate-host.mjs`) | That is a skip, not a failure; install DSH and rerun |

### Diagnosing a stuck task (read-only scripts)

```sh
node scripts/inspect-ledger.mjs <teamId> <taskId>    # state of task / work / inbox
node scripts/peek-session.mjs <sessionId> [--tail N] # last lines of that session log (including turn/end stack)
node scripts/team-review-deadlock.mjs --port <port>  # dispatch "review this change" work to a real team (only with --apply)
node scripts/post-task-utf8.mjs --port <port> --team <id> --assignee <agentId> "title" "body"
```

`inspect-ledger` distinguishes three very different failures: mail still in the inbox (delivery never happened), mail delivered but `acked_at` empty (the host accepted it, the model never read it), and `acked_at` set with no progress (the model read it but did not run — the case caught by the stall sweep).

⚠️ **Do not send Chinese bodies from PowerShell.** `Invoke-WebRequest -Body <string>` does not default to UTF-8; Chinese turns into `?` **before** leaving. Use `post-task-utf8.mjs` (it uses `fetch`, always UTF-8), or `JSON.stringify` yourself and convert with `[System.Text.Encoding]::UTF8.GetBytes()`.

---

## Development: tests

**One command runs everything** (installability check + client bundle check + profile consistency + all unit tests + **real-host e2e**), from the plugin directory:

```sh
npm test
```

Equivalent to:

```sh
node ../../scripts/check-installable.mjs   # every plugin is installable (exports / files / hooks)
node scripts/build-client.mjs --check      # client.js is in sync with lib/client/**
node scripts/check-profiles.mjs            # installed profiles link to the source (no reinstall needed)
node --test test/*.test.mjs                # all unit tests
node scripts/run-e2e.mjs                   # real-host end-to-end (8 suites, 180s cap each)
```

> **e2e is part of the default gate.** Without an installed DSH, those 8 suites `⊘ skipped` instead of failing (the difference between "could not verify" and "verified and failed"). To run only the fast part, use `DSH_SKIP_E2E=1 npm test`.

**e2e only**:

```sh
npm run test:e2e                      # all 8 suites
node scripts/run-e2e.mjs --only multi-bot   # only suites whose name contains multi-bot
DSH_SKIP_E2E=1 npm test               # skip e2e
```

You can also run a single suite directly (POSIX shell; cmd/PowerShell does not accept inline `VAR=value`):

```sh
DSH_PROBE=1 node --test --test-force-exit test/e2e-p0.mjs
```

> `test:e2e` only works **in this repository**: `scripts/` and `test/` are not in `package.json`'s `files`, so npm-installed copies do not have this script (that copy is for the host, not development).

`npm run test:all` runs `npm test` followed by `test:e2e`.

> The current runner's 8 suites are `p0` / `crud` / `session-lead` / `multi-bot` / `model-settings` / `tool-scope` / `multi-task` / `ack`. `test/e2e-bot-tasks.mjs` also exists in the repository but is not yet listed in `scripts/run-e2e.mjs`'s `SUITES`.

e2e does the following:

1. Sets one **fixed directory**, `%TEMP%/dsh-agent-team-e2e`, as `DSH_HOME` (**never reads or writes `~/.dsh`**).
   - On a real host, `host.dispose()` does not run the plugin's `ctx.effect` dispose hook (probed), and on Windows an open SQLite handle prevents deleting its directory (`EPERM`). So each run clears the contents and reuses the fixed directory, bounding leaks to one directory.
   - The plugin fallback chain still runs: `rt.dispose()` + process-level ledger + `process.on('exit')`; its counter is asserted in `__ledgerFallbackStats()` by `t06`.
   - To clean up, delete this one directory (after confirming no e2e is running):
     `Remove-Item -Recurse -Force (Join-Path $env:TEMP 'dsh-agent-team-e2e')`;
2. Extracts the host package from the installed DSH, starts a real Host, and installs the plugin with the **real `apply()`**;
3. Creates a team → dispatches work → plays members with a scripted fake model → goes through real sessions, real tools, and real routes;
4. Prints one line `[tNN] {...}` JSON per assertion, pasting real output into error messages on failure.

`--test-force-exit` is necessary: the host leaves its own timers/handles behind, so `node --test` does not exit by itself.

### Notes for the next person: real-host protocol details (things we got wrong)

1. **`LlmAdapter`'s stream must yield bare chunks.** `agent-loop`'s `AssistantStreamAttempt.push(chunk)` passes the value directly to `AssistantStreamAccumulator.push({ time, chunk })`. Yield `{ type: 'text-delta', index, text }`, **not** `{ type: 'chunk', chunk }` — the latter produces `unreachable variant in AssistantStreamAccumulator.push: {...}` with only that one line in the session log.
2. **`prepareCall` has the shape `{ model, stream: (options) => generator }`.** `prepareCall(provider, model, signal)` only receives model identity; the request (`messages` / `tools`) is available in `stream(options)`. `stream` must be a function.
3. **An agent must have a provider and a model.** A session created with `agents.create({ agentOptions: {} })` answers `has no provider/model` on its first turn.
4. **Whether a session or work actually arrived is in `agent.session.log`.** When `turn/end`'s `reason.kind` is `error`, `data.error.message` is the real cause; `turn/end: {"reason":{"kind":"completed"}}` is a normal ending.
5. **`ctx.readOnly` does not exist.** Read-only state comes from who holds `state.lock` (`isHeld`) or from route 409s.
6. **`routes.handle('snapshot', …)` returns the HTTP answer directly** (`{ status, headers, body }`). Do not wrap it in `routes.respond()` — that treats it as an envelope, swallows `etag`, and turns the body into `{}`. `respond()` is only for other ops' envelope answers.
7. **Routes are fail-closed**: every request returns 503 when the probe Host has no `connection` service. `t04` substitutes a `{ requestRejection: () => undefined }` stub.
8. **`team_delegate` writes `task.outgoing.workId`**; settling work when a task reaches a terminal state relies on this pointer. Creating work by hand without the pointer is not the product's shape.
9. **Tool guards must be synchronous**: the host's `checkGuards` calls guards synchronously, and a Promise is treated as a denial. Lead identity uses the synchronous mirror `rt.leadSessions`; `team_delegate`'s depth and cycle checks run in its async `execute`.
10. **`inputTriggers` can only be obtained via `ctx.inject(['inputTriggers'])`**. Do not call `ctx.get` directly in `apply()` or instantiate a Service yourself; the `@` category registration would fail silently.

## Layout

```
plugins/dsh-vyra-agent-team/
├── index.js                 # host entry: apply(ctx, config) → rt (assembly layer)
├── client.js                # panel bundle (generated by build-client.mjs from lib/client/**; do not edit)
├── cordis.patch.yml         # host plugin row (one insert only; the client half loads by package name)
├── assets/qq-group.png      # community QR code
├── lib/
│   ├── state/               # paths / team / db / events / lock / atomic: three sources of truth + write ownership
│   ├── bot/                 # bot persistence, registry, routing, identity section, tasks, team-sync, migration
│   ├── members/             # materialize / capabilities / presence
│   ├── session/             # session claiming, assembly hook, stopping
│   ├── tools/               # lead.js / member.js / index.js (role registration + three-layer isolation)
│   ├── client/              # panel components, pure functions, data layer, i18n (zh/en)
│   ├── scheduler.js         # dispatch, tokens, parked marks, kick
│   ├── group.js             # group chat, @ parsing, work backfill, reconciliation
│   ├── staging.js           # plan review state machine
│   ├── duty.js              # duty heartbeat decision and text
│   ├── turn-failure.js      # failure settlement, stall sweep, block self-healing
│   ├── idle-sessions.js     # idle task-session sweep (opt-in)
│   ├── idle-release.js      # idle slot release
│   ├── mention-dispatch.js  # ordinary-session @Agent dispatch (agent/pre-step)
│   ├── snapshot.js          # snapshot + revision (ETag)
│   ├── web-routes.js        # /api/agent-team/* routes and auth fence
│   ├── tasks.js             # task state machine, depth, halt
│   ├── log.js               # NDJSON log and rotation
│   ├── constants.js / ids.js / catalog.js / delivery.js / ack-delivery.js / reconcile.js / ...
└── test/
    ├── *.test.mjs           # unit tests (run by default)
    ├── e2e-*.mjs            # real-host end-to-end suites (run with DSH_PROBE=1)
    └── probes/              # host probes and e2e helpers
```

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

## License

MIT
