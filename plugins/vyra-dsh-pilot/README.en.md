# DSH Pilot

[简体中文](README.md) · **English**

> **In one line**: lets **external command-line tools or other AI clients operate a running DSH remotely** ("someone else operates you").

Once this plugin is installed, whether you write scripts yourself or use another AI client such as **Claude Code, Cursor, or Codex**, you can drive the running DSH on this machine through the `vyra-pilot` CLI:

- **Remote conversations**: create sessions, send prompts to DSH, wait for the AI reply and extract `replyText`, read session state and events
- **Remote UI and configuration**: call every capability of `DSH Console` through the `console.*` proxy (open settings, click UI buttons, switch models/themes, manage plugins, etc. — **requires `dsh-vyra-dsh-console` installed too**)
- **DSH-specific capabilities**: call Agent Teams (`dsh-vyra-agent-team`), inspect or kill background jobs, safely relaunch a standalone `dsh web` instance
- **Automated replay**: write a sequence of operations as a JSON script with `vyra-pilot run`, execute steps with assertions and captures, and export a report

### How is this different from `DSH Console`?

| Plugin | Primary scenario | Who operates DSH | Typical use |
|---|---|---|---|
| **DSH Console** | **Operate yourself** | The AI inside DSH | Ask the AI in a DSH conversation to click the UI, change settings, switch models |
| **DSH Pilot (this plugin)** | **Operate yourself from outside** | External terminals, scripts, or other AI clients | Use the external `vyra-pilot` CLI to drive DSH, hold conversations, and control the UI |

### Quick start

1. **Install the plugin** (from the plugin panel, or have the Agent run):

```sh
plugin_manager install_bundle plugins/vyra-dsh-pilot
```

> To operate DSH's UI, models, or plugin settings from outside, also install `dsh-vyra-dsh-console`. On hosts that provide the `connection` auth service, the CLI needs a credential (see "Endpoint, authentication, and discovery"). The plugin normally writes the launch token into its discovery file, so the CLI can exchange it automatically and you usually do not need to copy anything by hand.

2. **Drive DSH from an external terminal or another AI client**:

```sh
vyra-pilot status                                                      # DSH status and available capabilities
vyra-pilot actions                                                     # list all supported actions (with descriptions/examples/risk)
vyra-pilot call session.run --arg content="summarize this directory" --arg title="quick task" # one-shot: create → prompt → wait → replyText
vyra-pilot call session.create --json                                  # create a DSH session
vyra-pilot call session.prompt --arg sessionId=s_abc --arg content=hello # send a message to that session
vyra-pilot call jobs.list --json                                       # aggregates background jobs across recent sessions when sessionId is omitted
vyra-pilot call console.ui.open --arg target=settings                  # open DSH settings remotely (needs DSH Console)
vyra-pilot call console.ui.act --arg name=Models --arg action=click    # click by name without a snapshot first
vyra-pilot call console.ui.screenshot --arg scope=modal                # capture the current dialog to a PNG
vyra-pilot run ./walkthrough.json --report=./out                       # replay an automation script and export a report
```

> **Windows PowerShell users**: writing `'{"target":"settings"}'` directly lets PowerShell swallow the double quotes and break JSON parsing. Use `--arg key=value` (repeatable; numbers, booleans, objects, and arrays are parsed as JSON, everything else stays a string) or put the arguments in a JSON file and use `--args-file=./args.json`. Neither requires wrestling with quotes.

---

## Security boundary

External calls have `allowPrivileged: true` by default, allowing the CLI / external Agent to call every capability, including the four privileged actions `permission.setPreset`, `sandbox.setMode`, `credentials.set`, and `approval.answer`, as well as setting namespaces such as `console.settings.set` for permissions/credentials. To tighten the boundary, set `allowPrivileged` to `false` in the plugin settings to restore permanent refusal (`status: forbidden`) for those four actions; the `console.`-prefixed spelling is constrained too.

`plugin.remove`, `jobs.kill`, and proxied actions that Console marks irreversible **ask for confirmation by default**: without `confirm: true` they return `confirm-required` with a plain-language `impact` description and a complete ready-to-retry `retry` call; retry with `--confirm` (or `confirm: true`) after the user agrees. Set `confirmDestructive` to `false` in the plugin settings only if you fully trust every caller for this profile. Calls with missing arguments are reported by the action domain first, rather than returning a confirmation prompt for a call that cannot run anyway.

## Why it can write

The `vyra-console` CLI is read-only because a CLI editing files directly would bypass the profile lock, activation, and rollback.
`vyra-pilot` does not touch files: it POSTs each action to the running DSH and lets DSH's own services execute it.
The host always does the real work; the CLI only asks.

## Endpoint, authentication, and discovery

```
POST /api/vyra-pilot/rpc   { action, args, confirm? }
other methods              405
```

The endpoint applies both:

- **loopback / origin checks** (cross-origin or non-local sources get 403);
- **the host's own auth fence** `connection.requestRejection` (fail-closed): missing credentials return 401, cross-origin returns 403, a missing `connection` service returns 503, and a throwing fence or invalid return value returns 500.

Credential sources (matching the CLI's actual behaviour):

1. `--token=<launch-token>` (the `?token=` value printed when `dsh web` starts);
2. environment variable `$DSH_PILOT_TOKEN`;
3. the `token` field in the discovery file (written by the plugin after the port binds and `connection` mounts, retrying up to 20 times at 250 ms intervals);
4. a previously exchanged and cached cookie (keyed by origin; the current implementation always caches under `~/.dsh/pilot/cookie.json`, independent of `$DSH_HOME`).

With a launch token, the CLI exchanges it at `GET /connect?token=…` for a signed API cookie and keeps only the `name=value` part. The discovery file `$DSH_HOME/pilot/endpoint.json` is written by the plugin after the port binds and contains `{ origin, pid, startedAt, rpcPath, plugin, token }`. Host resolution order is `--url` → `$DSH_PILOT_URL` → discovery file. If the PID recorded in the discovery file is gone, the CLI reports the stale record explicitly rather than silently dialling a dead port.

## Actions

`pilot.actions` lists every action with its `mutating` / `destructive` / `requiresClient` / `riskLevel` fields.

### Self-description and Console proxy

| Action | Description |
|---|---|
| `pilot.actions` | Lists all actions, whether they mutate, whether they need the browser half, and which capabilities are currently degraded |
| `console.*` | Proxies every `DSH Console` action (requires `dsh-vyra-dsh-console`). Removing the `console.` prefix gives the Console action name, e.g. `console.plugin.list` → `plugin.list`, `console.ui.open`, `console.settings.set`; `console.map` / `console.actions` keep their original names. Irreversible flags and the confirmation gate come from Console's own action table; when Console is not active it returns `unavailable`. With `allowPrivileged: false`, the four privileged actions are refused under both the bare and `console.`-prefixed spelling |

### Sessions (`session.*`)

| Action | Description |
|---|---|
| `session.list` | List existing sessions; get `sessionId` first |
| `session.create` | Create a real session (optional `workspaceId` / `cwd` / `sessionId` / `agentPreset`), returning `sessionId` |
| `session.rename` | Rename a session |
| `session.prompt` | Send a message (`content` string or PromptContentPart array; `mode`: `queue` default / `steer`) |
| `session.cancel` | Cancel an in-progress reply |
| `session.state` | Read current session state |
| `session.wait` | Wait for the turn to finish. By default compacts the verbose `stream` chunks in `assistant/message` and adds a top-level `replyText`; pass `includeStream: true` to keep the raw chunks |
| `session.events` | Read session events (supports `throughSeq` / `beforeSeq` / `maxMessages`) |
| `session.selectModel` | Switch the model for this session only (`provider`, `model`, optional `reasoningEffort`); does not change the global default |
| `session.search` | Search session content by keyword |
| `session.fork` | Fork a new session from a point in time (optional `atSeq`, `allowMigration`) |
| `session.run` | One-shot task: creates a session when `sessionId` is omitted or reuses the given one; optionally renames it via `title`, switches model via `provider`/`model`/`reasoningEffort`, sends the content, then waits for the reply (default `timeoutMs: 120000`). Returns `sessionId`, `created`, `replyText`, and compacted records; `includeStream: true` keeps stream chunks. `title`, `cwd`, and `agentPreset` apply on creation, and `title` also renames an existing session |

### Agent Teams (`team.*`)

The HTTP surface of `dsh-vyra-agent-team`:

| Action | Description |
|---|---|
| `team.list` | List all Agent Teams (get `teamId` first) |
| `team.snapshot` | View a team snapshot (`teamId`) |
| `team.op` | Run a team operation such as `create-task`, `send-user-message`, or `halt` (`op` + `body`) |

### Background jobs (`jobs.*`)

| Action | Description |
|---|---|
| `jobs.list` | With `sessionId`, lists jobs started by that session. **When `sessionId` is omitted and the unowned job list is empty**, it checks the 20 most recently active sessions and aggregates their jobs, returning `{ status:'ok', aggregated:true, sessionsChecked, jobs }`. If aggregation is impossible it returns `unavailable` with `fix` and `example`, rather than pretending there are no jobs |
| `jobs.read` | Read job details and output (`id`, preferably with `sessionId`) |
| `jobs.kill` | Kill a background job (`id`, irreversible, requires user confirmation); cross-session access returns `JOB_FOREIGN_SESSION` |

### Host lifecycle (`host.*`)

| Action | Description |
|---|---|
| `host.status` | Shows the runtime shape: `kind` is `standalone` or `desktop-shell`, plus `hosted`, `reasons`, `origin`, `pid`, `platform`, `relaunch`, and (on desktop) `notice` |
| `host.relaunch` | On `standalone`: starts a new detached `dsh web` process replaying the original arguments with the actual port pinned; the current process exits gracefully about 800 ms after responding. On desktop-shell hosting (`desktop-shell`) it refuses and tells you to fully quit and reopen via the official client menu |

## CLI

`vyra-pilot <command> [options]` has exactly four commands: `actions`, `status`, `call <action> [args-json]`, and `run <steps.json|->`.

| Command | Purpose |
|---|---|
| `actions` | List all actions (description, example, risk) |
| `status` | Show the Host location and whether it answers |
| `call <action> [args-json]` | Dispatch one action; the positional argument may be a JSON object, or use `--arg` / `--args-file` |
| `run <steps.json\|->` | Replay an automation script step by step; `-` reads from stdin. Each step supports `action`, `args`, `confirm`, `label`, `expect` (default `ok`, or `error` / `forbidden` / `refused` / `unavailable` / `confirm-required`), `capture` (`name` or `name=field`, where `field` supports dotted paths like `value.teams.0.id`), `sleepMs`, and `stopOnFail` (default `true`). Later steps' `args` reference captured values with `$name` or `${name}`; `--report=<dir>` writes `report.md` and `steps.json` |

| Option | Description |
|---|---|
| `--url=<origin>` | Target Host, e.g. `http://127.0.0.1:49503` |
| `--token=<launch-token>` | The `?token=` value printed by `dsh web`, exchanged for a cookie |
| `--arg <key=value>` | Set one argument; repeatable. Values are parsed as JSON (numbers, booleans, objects, arrays), otherwise kept as strings |
| `--args-file=<path>` | Read the args object from a JSON file |
| `--confirm` | Set `confirm: true` for the action to pass the irreversible-action gate |
| `--timeout=<ms>` | Per-request timeout, default `120000` |
| `--json` | Machine-readable JSON on stdout |
| `--quiet` | Suppress the per-step summary of `run` |
| `--report=<dir>` | Write `report.md` and `steps.json` |
| `--help` | Usage text |

Exit codes: `0` success, `1` real failure (Host unreachable, action refused, assertion failed), `2` usage error.

## Configuration

Under **Settings → Plugins → dsh-vyra-dsh-pilot**:

| Key | Default | Description |
|---|---|---|
| `confirmDestructive` | `true` | Whether irreversible actions require `confirm: true` |
| `allowPrivileged` | `true` | Whether Pilot may call the four privileged actions; set to `false` to restore permanent refusal |
| `clientTimeoutMs` | `5000` | How long to wait for the browser reply over the Console channel before reporting `unavailable` |
| `longPollMs` | `25000` | Idle long-poll duration of the Console channel |

## Skill and tool

The plugin also registers inside DSH:

- the tool `dsh_pilot` (`{ action, args, confirm? }`), sharing the same `dispatch` as the CLI and HTTP endpoint;
- the runtime skill `vyra-dsh-pilot` (`source: 'dsh-vyra-dsh-pilot'`), explaining how to drive another session or inspect the installation from within a turn.

> Note: the bundled `skills/SKILL.md` still says the four privileged actions are permanently refused for every caller, which conflicts with the code's default `allowPrivileged: true`. The code and the configuration table above are authoritative.

## Layout

```
vyra-dsh-pilot/
├── index.js            Host entry: config, action wiring, RPC endpoint, discovery file, tool and skill registration
├── core.js             FORBIDDEN / ACTIONS / dispatch: the single dispatcher and boundary
├── core.entry.js       Stable export entry for core
├── tool.js             dsh_pilot tool definition
├── domains/pilot.js    Self-description: actions, boundary, currently degraded domains
├── domains/console-proxy.js  Forwards to the console plugin's dispatcher
├── domains/session.js  All sessionController actions plus session.run / compact wait
├── domains/team.js     HTTP surface of dsh-vyra-agent-team
├── domains/jobs.js     Background jobs (including cross-session aggregation)
├── domains/host.js     Runtime shape detection and detached relaunch of standalone instances
├── domains/privileged.js  Executes the four privileged actions when allowPrivileged is on
├── cli.mjs             vyra-pilot: actions / status / call / run (with captures, assertions, reports)
├── bench.mjs           Benchmark script
├── skills/SKILL.md     Runtime skill body
├── docs/DETAIL.md      Supplementary notes (some auth descriptions are older; this README and the code are authoritative)
├── docs/SKILL-REGISTRATION.md  Skill registration conventions
├── locale/             Marketplace card and detail-page text
├── cordis.patch.yml    Host plugin row
├── test/               core / domains / host / cli / skill tests
└── assets/             QQ group QR code
```

## Development

```sh
npm test --prefix plugins/vyra-dsh-pilot
node --test plugins/vyra-dsh-pilot/test/skill.test.mjs   # skill registration test (not yet in package.json's test script)
```

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (group number 1121362543).

QQ group QR code: `assets/qq-group.png` (same image as the other plugins).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
