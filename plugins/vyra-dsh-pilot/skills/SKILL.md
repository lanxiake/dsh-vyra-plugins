# vyra-pilot

Drive a **real, running** DeepSeek Harness from outside the window.

Two entry points, one dispatcher:

- the **`dsh_pilot` tool** — you are an agent, so this is your normal path;
- the **`vyra-pilot` CLI** — for scripts, CI, and external programs.

Every action runs inside the live Host process through its own services — the
same ones the Web UI calls. What you drive is a real conversation, not a mock.

## Start here

Use the tool, not the shell:

```
dsh_pilot { "action": "pilot.actions" }
```

That returns every action with `mutating` / `destructive` / `requiresClient`
flags plus a `degraded` list naming any surface that is not mounted. Read it
before acting — it is the authoritative answer for **this** profile.

For the CLI, resolve the executable first (see "Calling the CLI" below).

## What you can drive

| Domain | Actions | Use it when |
|---|---|---|
| `session.*` | list, create, rename, prompt, wait, state, events, cancel, selectModel, search, fork | a task needs a **separate** conversation, or one that outlives your own turn |
| `console.*` | the `vyra-dsh-console` catalog: `map`, `plugin.*`, `model.*`, `settings.*`, `skill.list`, `mcp.*`, `appearance.*`, `ui.*` | operate DSH itself — inventory, settings, plugin enable/disable, theme |
| `team.*` | `snapshot`, `op` | work with an Agent Team: list, create, assign, message, halt |
| `jobs.*` | list, read, kill | inspect or stop background jobs |
| `host.*` | `status`, `relaunch` | which shape is this host; restart a standalone instance |
| `pilot.actions` | — | enumerate everything above |

## Common patterns

### Drive a real conversation

```
dsh_pilot { "action": "session.create" }
→ { "sessionId": "session-…" }

dsh_pilot { "action": "session.prompt", "args": { "sessionId": "session-…", "content": "summarise this repo" } }
dsh_pilot { "action": "session.wait",   "args": { "sessionId": "session-…", "timeoutMs": 600000 } }
```

`session.wait` returns the turn's records — read the assistant text from
`output.records[].event.data.message.content`. A wait that returns
`reason: "idle"` means the turn finished; it does **not** by itself mean the
model answered well.

### Operate the interface

`ui.*` drives the real browser page and needs one to be open:

```
console.ui.snapshot   → elements with ref / role / name / coordinates
console.ui.act        { "action": "click", "ref": "e4" }
```

`unavailable` means **no page is connected** — that is the honest answer, not a
failure. `appearance.*` behaves the same way.

### Call an Agent Team

```
team.op { "op": "list-teams" }
team.op { "op": "send-user-message", "body": { "teamId": "t_…", "text": "status?", "idempotencyKey": "msg-1" } }
```

Two things bite here:

- **`send-user-message` needs `idempotencyKey`.** Same key = same sentence
  only; a different text under the same key is refused. Use a fresh key per
  message, reuse it only to retry.
- **`create-task` alone does not dispatch.** A task ticket carries `workId:
  null` by contract; the message is what creates work and wakes the agent.

### Inspect background jobs

Jobs are **owned by the session that started them**. Pass `sessionId`:

```
dsh_pilot { "action": "jobs.list", "args": { "sessionId": "session-…" } }
```

A caller-less `jobs.list` answers `unavailable` with an explanation — "I could
not look" is deliberately different from "nothing ran".

## Replayable walkthroughs

`run` executes a steps document, capturing values and asserting each step. This
is what turns a manual click-through into a regression test.

```json
{
  "name": "smoke",
  "steps": [
    { "action": "session.create", "capture": "sid=sessionId" },
    { "action": "session.prompt", "args": { "sessionId": "$sid", "content": "reply with OK" } },
    { "action": "session.wait", "args": { "sessionId": "$sid", "timeoutMs": 120000 } },
    { "action": "sandbox.setMode", "expect": "forbidden" }
  ]
}
```

- `capture` — `"sid"` stores a `{status,value}` envelope's payload;
  `"sid=sessionId"` stores that field; a dotted path digs in
  (`"tid=value.teams.0.id"`). If a step has nothing to store, the next `$name`
  fails **locally** instead of sending the literal `$x` to the host.
- `expect` — defaults to `ok`; assert `error` / `forbidden` / `unavailable` /
  `confirm-required` on purpose. Assert the **specific** status: `forbidden`
  and `error` are different facts.
- `stopOnFail: false` — keep going after a failed assertion.
- `sleepMs` — pause **after** a step. Needed after opening a browser page,
  before the first `console.*` call (~2000ms), or the channel returns
  `unavailable`.

## CALLING THE CLI — read this before shelling out

The CLI is `cli.mjs` in this plugin's directory. **`vyra-pilot` may not be on
PATH** (a `link:` install does not always create a shim). Resolve it:

```sh
# the plugin lives in the DSH profile's node_modules as a link
node "<plugin-dir>/cli.mjs" status
```

If `vyra-pilot` does answer `--help`, it is on PATH and behaves identically.
**Do not assume the short name works** — a `command not found` here is an
environment fact, not a broken plugin.

Credentials are automatic on the same machine: the plugin writes the launch
token into `$DSH_HOME/pilot/endpoint.json` and the CLI exchanges it for a
cookie. Pass `--token` / `$DSH_PILOT_TOKEN` only when targeting another
instance (`--url`).

## Boundaries that do not move

- `sandbox.setMode`, `permission.setPreset`, `approval.answer`,
  `credentials.set` are **forbidden for every caller**. Ask the user to change
  them in the UI; no config makes them confirmable.
- `jobs.kill` and `plugin.remove` are destructive. They run immediately unless
  the profile sets `confirmDestructive: true`, in which case pass
  `confirm: true` **only after the user agreed**.
- `host.relaunch` refuses on a desktop-shell-hosted instance and returns the
  official guidance. It never kills or spawns there.
- Settings namespaces that hold credential material are refused; so is any
  namespace the plugin inventory cannot attribute to an entry.

## Troubleshooting

| Symptom | Meaning |
|---|---|
| `no discovery file at …` | This plugin is not running in that Host, or `$DSH_HOME` differs. Use `--url`. |
| `[STALE: recorded pid is gone]` | The Host restarted; use `--url` on the live port. |
| `the pilot endpoint requires the host session credential` | No token on this run: pass `--token`, set `$DSH_PILOT_TOKEN`, or let the discovery file supply it. |
| `console.* → unavailable` | `dsh-vyra-dsh-console` is not enabled. |
| `team.* → unavailable` / non-JSON | `dsh-vyra-agent-team` is not enabled. |
| `team.op → 409 read-only` | Another DSH window holds the team write lock. Give this profile its own `dataRoot`. |
| `ui.* / appearance.* → unavailable` | No browser page is connected. Open the Web UI first. |
| `refused by the loopback fence` | Non-loopback origin, or a cross-site browser request. |

## console actions are spelled `console.<name>`

`vyra-dsh-console`'s own table is mostly BARE names (`plugin.list`, `ui.open`,
`settings.set`); only `console.map` and `console.actions` already carry the
prefix. The proxy resolves the spelling that plugin actually publishes, so
`console.plugin.list` reaches `plugin.list`:

```
console.map
console.plugin.list
console.settings.list
```