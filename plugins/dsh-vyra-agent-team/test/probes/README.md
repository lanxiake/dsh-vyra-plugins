# Host capability probes (T-1 … T-6)

These probes answer six questions about the **installed** DeepSeek Harness that
the `dsh-vyra-agent-team` design depends on. They run against the Host the app
ships — not a mock — and they report **measurements**, never pass/fail:

```
{"t1":{"delivered":1,"deduplicated":true,"adapterCalls":1}}
```

## Running them

They need a real Host, so they are off by default. Without `DSH_PROBE` every
file exits with status 0 immediately (CI and a plain `node --test test/*.mjs`
never read or start a Host):

```powershell
$env:DSH_PROBE = '1'
node --test plugins/dsh-vyra-agent-team/test/probes/t1-followup-idempotency.mjs
# or one at a time, which prints just the JSON line:
node plugins/dsh-vyra-agent-team/test/probes/t1-followup-idempotency.mjs
```

Host discovery (first hit wins):

1. `DSH_PROBE_APP_ROOT` — the Electron install root, i.e. the directory that
   contains `resources/app.asar`.
2. `DSH_APP_ROOT` — same thing under its usual name.
3. `process.execPath` — when the probes run under the packaged app.

A probe that cannot read what it needs prints
`{"tN":{"unavailable":"<reason>"}}` and stops; it never substitutes a guess.

## What every run does

`_tooling/host-boot.mjs`:

1. reads `resources/app.asar` **read-only** and verifies each extracted body
   against the archive's own `integrity.hash` (SHA-256) — a body that does not
   match is refused, because the archive's bodies sit at a constant 3-byte
   offset from the position the asar spec suggests (`baseShift` in `t0`);
2. extracts the Host packages into a throw-away `node_modules` tree under the
   system temp directory;
3. boots a `cordis` Context with session / projection / system-prompt / llm /
   tools / native tool executor / agent / agent-loop;
4. registers a **local fake `LlmAdapter`** (fixed reply, no network, no
   credentials) and creates Agents in a temp work directory.

Nothing outside the system temp directory is written, and the running Desktop
instance is never touched.

`t0-host-identity.mjs` prints the install path, the archive layout and the
version of every package the probes load — run it first when a result looks
surprising.

## The probes

| File | Question | Success signal in the output |
|---|---|---|
| `t0-host-identity.mjs` | which Host is being probed? | `versions` — all `0.2.2-rc.5`, `baseShift: 3` |
| `t1-followup-idempotency.mjs` | does `followup(msg,{idempotencyKey})` dedupe? | `delivered` — 1 = deduped, 2 = not |
| `t2-setup-sync.mjs` | is `setup` synchronous and before the first request? | `setupSync`, `firstRequestHasSection` |
| `t3-section-probe.mjs` | does a `setup` section reach the assembled prompt, in order? | `hasProbeIdentity`, `sectionsInOrder` |
| `t4-restrict-scope.mjs` | how does `tools.restrict({deny})` treat scoped / unknown / global names? | `denyScopedThrows`, `denyUnknownThrows`, `denyGlobalThrows` |
| `t5-agent-status.mjs` | does `agent/status` fire on a root Agent, and which sequence? | `statuses` |
| `t6-route-auth.mjs` | is `connection.requestRejection` real, and does it reject anonymous requests? | `hasRequestRejection`, `rejectsAnon`, `rejection` |

Measured results and the implementation branch each one selects are recorded in
`.superpowers/sdd/2026-12-01-dsh-vyra-agent-team-p0/task-0-report.md`.

## Layout

```
harness.mjs                 runProbe(id, fn) + printProbe(); DSH_PROBE guard lives in each probe
tN-*.mjs                    one probe per file, plain node --test module
_tooling/host-boot.mjs      asar reader, verified extraction, Host boot, fake LLM adapter
_tooling/locate-host.mjs    install discovery
_tooling/asar-reader.mjs    asar directory parsing (also re-exported by host-boot)
_tooling/probe-errors.mjs   ProbeUnavailable
```
