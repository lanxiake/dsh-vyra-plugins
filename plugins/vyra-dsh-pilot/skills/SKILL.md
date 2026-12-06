# vyra-pilot

Drive a real DeepSeek Harness from outside the window.

This skill covers the `vyra-pilot` CLI and the `dsh_pilot` agent tool, which
share one dispatcher. Every action runs inside the live Host process through
its own services — the same ones the Web UI calls — so what you drive is a
real conversation, not a mock.

## Orient first

```sh
vyra-pilot status          # where the Host is, whether it answers, standalone or desktop-hosted
vyra-pilot actions         # every action, with mutating/destructive flags and degraded domains
```

`status` reads `$DSH_HOME/pilot/endpoint.json` (written by the plugin). Pass
`--url=http://127.0.0.1:<port>` when several instances are running.

## The five things people ask for

```sh
# 1. operate the harness itself (proxied to the console plugin's own dispatcher)
vyra-pilot call console.map
vyra-pilot call ui.open '{"target":"settings","section":"models"}'

# 2. drive a real conversation
SESSION=$(vyra-pilot call session.create --json | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).sessionId")
vyra-pilot call session.prompt "{\"sessionId\":\"$SESSION\",\"content\":\"summarise this repo\"}"
vyra-pilot call session.wait   "{\"sessionId\":\"$SESSION\",\"timeoutMs\":600000}"

# 3. call an agent team
vyra-pilot call team.snapshot
vyra-pilot call team.op '{"op":"send-user-message","body":{"teamId":"t_xxx","text":"status?"}}'

# 4. inspect background jobs
vyra-pilot call jobs.list

# 5. restart a standalone instance (refused on desktop-shell hosts by design)
vyra-pilot call host.relaunch
```

## Replayable walkthroughs — the reason this exists

`run` executes a steps document, one step per line, capturing values and
asserting the status of each step. That is what turns a manual click-through
into a regression test.

```json
{
  "name": "session smoke test",
  "steps": [
    { "action": "session.create", "capture": "sid=sessionId", "label": "new conversation" },
    { "action": "session.prompt", "args": { "sessionId": "$sid", "content": "reply with OK" } },
    { "action": "session.wait", "args": { "sessionId": "$sid", "timeoutMs": 120000 }, "expect": "ok" },
    { "action": "console.map", "label": "inventory still readable" }
  ]
}
```

- `capture` names what to keep: `"sid"` stores a `{ status, value }` envelope's
  payload, `"sid=sessionId"` stores the answer's `sessionId`, and a dotted path
  digs in (`"tid=value.teams.0.id"`). If a step has nothing to store the next
  `$name` fails locally instead of sending the literal to the host.
- `expect` defaults to `ok`; assert `forbidden` / `unavailable` / `error` on purpose.
- `stopOnFail: false` continues after a failed assertion.
- `--report=<dir>` writes `report.md` + `steps.json`.

## console actions are spelled `console.<name>`

`vyra-dsh-console`'s own table is mostly BARE names (`plugin.list`, `ui.open`,
`settings.set`); only `console.map` and `console.actions` already carry the
prefix. The proxy resolves the spelling the console plugin actually publishes,
so `console.plugin.list` reaches `plugin.list`:

```sh
vyra-pilot call console.map
vyra-pilot call console.plugin.list
vyra-pilot call console.settings.list
```

The browser-bound families (`ui.*`, `appearance.*`) answer `unavailable` when no
page is open — that is the honest answer for a headless host, not a failure.

## Boundaries that do not move

- Sandbox mode, permission presets, approval answers and credential writes are
  **forbidden for every caller** — ask the user to change them in the UI.
- `plugin.remove` and `jobs.kill` honour `confirmDestructive`: pass `--confirm`
  only after the user has agreed.
- `host.relaunch` on a desktop-shell-hosted instance refuses with guidance;
  it never kills or spawns there. The official restart is the user's own.

## Troubleshooting

| Symptom | Meaning |
|---|---|
| `no discovery file at …` | The host is not running with this plugin, or `$DSH_HOME` differs. Use `--url`. |
| `[STALE: recorded pid is gone]` | The host restarted; the file was not rewritten. Use `--url` on the live port. |
| `console.* → unavailable` | `dsh-vyra-dsh-console` is not enabled. |
| `team.* → unavailable` / non-JSON answer | `dsh-vyra-agent-team` is not enabled. |
| `refused by the loopback fence` | You targeted a non-loopback origin, or a cross-site browser request hit the endpoint. |
