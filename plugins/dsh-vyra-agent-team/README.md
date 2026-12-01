# dsh-vyra-agent-team

A resident agent team for DeepSeek Harness: one Lead plus N members that keep their sessions
alive. Address the team in a group chat with `@name`, the Lead plans, members work in parallel,
and the panel shows what is actually running.

> **Status: P0, host half only.** The plugin entry, scheduler, group logic, snapshot and HTTP
> routes are in place. The tools (Lead / member) and the client panel land in later tasks —
> until then the plugin loads, holds the data directory and serves the snapshot endpoint, but
> registers no tools and ships no browser bundle.

## What is installed

| Piece | What it does |
|---|---|
| entry (`index.js`) | assembles every module into one Cordis plugin; one shared `rt`, one `agent/status` subscription |
| team store (`lib/state/`) | `teams/<id>.json` (atomic writes), `work.sqlite` (work ledger), `events/<id>.jsonl` (chat ledger) |
| single-writer lock | the first window to start owns `state.lock`; others run read-only and take over when the owner exits |
| scheduler | event-driven dispatch, one member at a time, no polling |
| group logic | `@` mentions, who answers, idle edge → promote the queued task to a work item |
| HTTP routes | `GET /api/agent-team/snapshot`, `POST /api/agent-team/<op>` — behind the host's `connection` gate |

## Data location

```
$DSH_HOME/agent-team/            (default: ~/.dsh/agent-team)
├── state.lock                   the write owner's pid
├── teams/<teamId>.json          roster + task table
├── work.sqlite                  work items
├── events/<teamId>.jsonl        append-only conversation ledger
└── workspaces/<workspaceId>/    per-team cwd for materialized member sessions
```

Override with `config.dataRoot` in the `agent-team` row of your profile's Cordis config.

## Read-only window

A second DSH window on the same data directory starts **read-only**: reads work, writes are
refused with `409 read-only`. That is normal, not a fault. The window that holds `state.lock`
writes; it retries the lock before every write and on a timer (15 s by default), so when the
other window quits this one starts writing on its own.

**If the owner crashed and the lock is stale, reset it:**

```
# Windows
del "%USERPROFILE%\.dsh\agent-team\state.lock"
# macOS / Linux
rm ~/.dsh/agent-team/state.lock
```

Only do this when you are sure no other DSH window is managing agent teams — deleting a live
window's lock lets a second one write at the same time.

(`state.lock` records a pid. If that pid was reused by an unrelated process, the plugin still
reports "another window is managing" — the message is about the lock, not about a real window.
Deleting the file is the fix.)

## Common questions

**"I dispatched a task and nothing happened."** Check, in order: (1) the member's tool call
finished and the session went idle — the idle edge is what promotes a queued task; (2) the panel
shows a work item for that member (none means the task was never queued to it); (3) `events.jsonl`
has no `dispatch` row. If the host has no `agents` service, every idle edge is refused as
`blocked` and one warning is logged.

**"The panel is empty."** The routes need the host's `webServer` service. Open DevTools and check
`GET /api/agent-team/snapshot` — `503` means the auth gate (`connection`) is not ready yet.

## Development

```
node --test plugins/dsh-vyra-agent-team/test/*.test.mjs
```

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
