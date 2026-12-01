# Host capability probes (T-1 … T-6)

These probes answer six questions about the **installed** DeepSeek Harness that
the `dsh-vyra-agent-team` design depends on. They run against the Host the app
ships — not a mock — and they report **measurements**, never pass/fail:

```
{"t1":{"idempotencySupported":false,"followupArity":1,...}}
```

`idempotencySupported: false` is a **correct, accepted** answer. The probes exist
to report what the Host does, not to confirm what the design hoped.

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

| Variable | Meaning |
|---|---|
| `DSH_PROBE` | master switch; unset = every probe exits 0 immediately |
| `DSH_PROBE_APP_ROOT` | Electron install root (the dir containing `resources/app.asar`); auto-detected from `execPath` and `%LOCALAPPDATA%` when unset |
| `DSH_PROBE_KEEP_TMP=1` | keep the extracted tree and work dirs for inspection |

Host discovery (`_tooling/locate-host.mjs`): `DSH_PROBE_APP_ROOT` → `DSH_APP_ROOT`
→ `process.execPath`'s directory → `%LOCALAPPDATA%\Programs\DeepSeek Harness`.

A probe that cannot read what it needs prints
`{"tN":{"unavailable":"<reason>"}}` and stops; it never substitutes a guess.

## What every run does

`_tooling/host-boot.mjs`:

1. reads `resources/app.asar` **read-only** and verifies each extracted body
   against the archive's own `integrity.hash` (SHA-256) — a body that does not
   match is refused. The bodies sit at a **3-byte offset** from where the asar
   header numbers imply (`baseShift` in `t0`); the reader *derives* that shift
   from the hashes instead of assuming it;
2. extracts the Host packages into a temp `node_modules` tree — **once per
   process** (a module-level singleton; six probes do not extract six copies);
3. boots a `cordis` Context with session / projection / system-prompt / llm /
   tools / native tool executor / agent / agent-loop;
4. registers a **local fake `LlmAdapter`** (fixed reply, no network, no
   credentials) and creates Agents in a temp work directory.

**Cleanup:** `host.dispose()` tears down every Agent it created, then the
fibers, then the work dir; an `exit` hook removes the extracted tree. Empty
trees left by an earlier crash are swept at the next run. Nothing outside the
system temp directory is written, and the running Desktop instance is never
touched.

`t0-host-identity.mjs` prints the install path, the archive layout
(`baseShift`) and the version of every package the probes load — run it first
when a result looks surprising.

## The probes

| File | Question | Key fields |
|---|---|---|
| `t0-host-identity.mjs` | which Host is being probed? | `versions` (all `0.2.2-rc.5`), `archiveLayout.baseShift` |
| `t1-followup-idempotency.mjs` | does `followup` support an idempotency key? | `idempotencySupported`, `followupArity`, `evidence` |
| `t2-setup-sync.mjs` | does a `setup` section reach the first request (sync **and** async)? | `firstRequestHasSection`, `asyncSetupFirstRequestHasSection` |
| `t3-section-probe.mjs` | do both `setup` sections reach the assembled prompt, in order? | `hasProbeIdentity`, `sectionsInOrder` |
| `t4-restrict-scope.mjs` | which names may a `deny` list contain? | `anyUnresolvableNameFailsWholeBatch`, `cases` |
| `t5-agent-status.mjs` | does `agent/status` fire on a root Agent, and how? | `statuses` |
| `t6-route-auth.mjs` | does `connection.requestRejection` reject anonymous requests? | `hasRequestRejection`, `rejectsAnon`, `rejection` |

## What T-1 established (read this before using an idempotency key)

Verified against the sources inside the installed packages:

| Fact | Source |
|---|---|
| `followup(message: UserMessage): void` — **one argument, no options** | `dsh-agent/src/runtime-types.ts:252` |
| `followup(input) { this.send(input, 'next-turn', true) }` — a second argument is discarded | `dsh-agent-loop/lib/index.js:579` |
| De-duplication happens **only in the inbox** and keys on **`message.id`** | `dsh-agent-loop/lib/index.js:43` — `if (ids.has(message.id)) throw new Error(...)` |
| `createUserMessage` mints a fresh uuid per call | `dsh-llm/lib/index.js:60` |
| A turn claims **one** pending `next-turn` message (`claim()`), so a second queued follow-up waits for the next turn | `dsh-agent-loop/lib/index.js:103-105` |

**Consequence:** `message.source.idempotencyKey` is only a local label the Host
stores verbatim; the Host never compares keys. Re-sending "the same logical
message" with a fresh id produces a second delivery. Restart-time
reconciliation must therefore **scan the session events for the key itself**.
Do not pass a second argument to `followup` — it is silently ignored.

## What T-4 established

`tools.restrict({ deny })` validates every name against
`tools.view(scope).restrictableNames` (pre-restriction **global** tool names)
and throws for the **whole batch** if any name does not resolve:

```
tools.restrict() names unknown global tool "probe_local"; known global tools: probe_global
```

Both a scope-local name and a never-registered name land in that same
validation path — there is no special case for scope-local tools. Filter the
deny list through `restrictableNames` first, then apply it. Also note that
scope-local tools stay visible after a restriction; hide them with their
registration disposer instead.

## Layout

```
harness.mjs                 runProbe(id, fn) + printProbe(); the DSH_PROBE guard lives in each probe
tN-*.mjs                    one probe per file, plain node --test module
_tooling/host-boot.mjs      Host boot, verified extraction, fake LLM adapter, temp cleanup
_tooling/asar-reader.mjs    the only asar implementation (host-boot imports it)
_tooling/locate-host.mjs    install discovery
_tooling/probe-errors.mjs   ProbeUnavailable
```
