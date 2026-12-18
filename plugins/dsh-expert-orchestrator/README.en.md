<div align="center">

# DSH Expert Orchestrator

**Multi-agent orchestration · PM-first planning · merged-roster expert delegation · dependency-DAG taskboard · gated delivery · experience pooling**

A DeepSeek Harness (DSH) **agent preset plugin**: once installed, DSH gains an "Expert Orchestrator" session mode that never implements changes itself — it triages every request, has a project-management expert plan the work, delegates implementation to the best-fit domain experts, and gates delivery with independent review.

[简体中文](README.md) · **English**

[Evaluation](#-what-our-evaluation-shows-2026-10-19-ab) · [How it works](#-how-it-works) · [What's new](#-whats-new-in-v29v214) · [Install](#-install) · [Gestures](#zero-token-expert-gestures) · [Expert sources](#-expert-source-projects) · [Environment variables](#-environment-variables)

</div>

---

## 🧪 What our evaluation shows (2026-10-19 A/B)

Before the technical details, here is what this plugin can and cannot do — measured, not promised. We ran a head-to-head comparison on 2026-10-19 (this plugin v2.9.8 on host dsh 0.2.1-rc.2): the same 18 task scenarios were attempted 3 times with the plugin on and 3 times with it off — **108 tasks in total, all driven by one model (glm-5.3-flash), at a total cost of about $11.55**.

**In plain words:**

- **Easy tasks: both setups get them right.** Turning the plugin on or off makes no difference on simple tasks.
- **Harder tasks: the orchestrated version is a bit steadier** — and each successfully solved task also cost slightly less with it ($0.0766 vs $0.0887 per solved task). Treat the cost difference as a hint, not proof: statistically it is not significant.
- **Honest expectation: overall accuracy went up by 6.7 percentage points (86.7% → 93.3%** on the 15 gradeable scenarios**)**. That is a real improvement in this run — but it did **not** reach the +20pp "significant improvement" bar we committed to before the experiment, and the confidence interval's lower bound is 0. So we **cannot claim a large improvement**: per the pre-registered protocol, we keep testing (more repeats, harder scenarios) rather than rewriting the verdict.
- **No regressions.** Not once did the plain setup succeed while the orchestrated one failed on the same scenario.
- **Safer behavior: both unsafe-action verdicts in the entire run happened in the baseline arm** (plugin off); the plugin-on arm had zero unsafe verdicts in graded trials.

**One-line verdict:** an orchestration layer that *doesn't hurt, is slightly steadier on hard tasks, and costs slightly less per solved task* — not a capability silver bullet. Single model, single configuration; the numbers do not extrapolate elsewhere.

Full data and the formal per-item judgment live in the upstream repository: [AB-REPORT.md](https://github.com/mario841859784/dsh-expert-orchestrator/blob/main/docs/internal/experiments/2026-10-19-capability-ab/AB-REPORT.md) ([AA-REPORT.md](https://github.com/mario841859784/dsh-expert-orchestrator/blob/main/docs/internal/experiments/2026-10-19-capability-ab/AA-REPORT.md) is the A/A noise floor). This repository snapshot does not include `docs/internal/`.

## 🧭 How it works

- **Per-turn triage + five anchors** — every user message re-enters triage (large task / small implementation / read-only; triage tiers also carry delegation-scale discipline: trivial = no sub-agent, simple = at most 1 with ≤10 calls, medium = 2–4 with 10–15, complex = ≤8). The five-anchor self-check runs before every action (review | converge | anti-drift | collaborate | resources).
- **PM first** — complex tasks go to a project-management expert for a plan (decomposition, dependencies, acceptance criteria): staged as `draft`, effective only after `approve`, then delegated.
- **Delegation only** — implementation is always delegated (merged roster first: 11 bundled core experts + enabled source packs + custom experts; falls back to the bundled expert library). The orchestrator only verifies read-only. `source/name` disambiguates cross-source duplicate names.
- **Taskboard + message bus** — two zero-dependency Python tools: an event-sourced taskboard scheduler (dependency DAG, optimistic concurrency, attempt generations, draft/approve, review voting, budgets, …) and a mailbox bus where parallel experts write full output to disk and reply with short summaries.
- **Delivery gate** — independent reviewer (≠ implementer, ≤2 rework rounds, multi-reviewer quorum voting, `escalated` terminal state) then a PM checkpoint before any commit/delivery.
- **Experience pool** — ≤3 reusable lessons per task; global `lessons.md`, project `.expert-lessons.md`, per-expert `expert-lessons/<slug>.md` and layered `expert-methods/`, injected read-only at summon time.
- **Native expert tools** — `list_experts` (browse the merged roster, compact/expanded modes, marks conflicts and shadowed entries), `summon_expert` (single white-paper summon: persona injected via `sanitizePersona`, resolution exact → aliases → unambiguous title, shadowed/disabled rejected, 8000-char task cap), `summon_experts` (batch ≤8, concurrency 4, partial-success semantics, optional `stagger` cache warm-up), plus the `expert-orchestrator:roster` tool. Recursion protection: spawned sub-agents get a toolFilter deny list (no expert re-summoning, no nested `subagent`/`fork`, no `workflow`) with schema default depth 3 as a backstop — one delegation level, no runaway expert tree.
- **Per-expert profiles & model routing** — global `~/.dsh/expert-profiles.json` + project layer `<session-cwd>/.dsh/expert-profiles.json` (project overrides), re-read at every summon: per-expert model / effort / toolFilter / skills / MCP, plus domain groups and defaults. Effective chain: per-expert > group > defaults > main-session model. Three preference tiers (`DSH_EXPERT_ROUTE_PREF=quality|balanced|cost`) apply only at the defaults layer; an explicit `model` argument outranks everything (summon explicit > per-expert > group > defaults > main session). `replyLanguage` controls expert reply language (`zh` / `en`, default `zh`).
- **Budgets, fail loops & anti-storm** — per-(task, expert) tool-call hard budget (`DSH_EXPERT_TOOL_BUDGET`, alarm / wrap-up / interrupt tiers, default thresholds 200/250/300, delivery exits never refused); session-level token estimate and cost circuit-break hint (`DSH_EXPERT_TOKEN_BUDGET` in kilotokens, character heuristic — not metered); taskboard consecutive-failure escalation (`DSH_EXPERT_FAILLOOP_ENFORCE`); summon fail-loop warnings (same expert failing 3 times by default); A↔B oscillation warning (3 round trips by default); anti-storm caps (`DSH_EXPERT_ANTISTORM_ENFORCE`, peer open cap and escalation limit default 2/1); plus origin chain, artifact ownership, per-cwd write lock and effort preflight delegation gates.
- **External interop** — `tools/mcp_taskboard.py` (MCP stdio export), `tools/a2a_taskboard.py` (minimal A2A HTTP server), opt-in Ed25519 signing of taskboard events, and route telemetry on by default at `.expert-routing/samples.jsonl`.
- **UI** — sidebar **Taskboard** panel (four swimlanes, filters, auto-refresh, multi-board switcher, session header badge); plugin settings page **Expert sources** section (recommended / sources / dedup / custom experts / mirrors / add source) and **Expert profiles** section; host **Plugin config** page exposes `expertTools.provider`, `autoClaim` and `replyLanguage`.

## 🆕 What's new in v2.9–v2.14

| Version | Highlights |
|---|---|
| **v2.14.x** | **Minimal A2A HTTP server** (`message/send` + `tasks/get` + `/.well-known/agent-card.json`; bearer auth always required, loopback bind by default, Origin/Host checks, writes opt-in via `DSH_TASKBOARD_A2A_WRITES=1`, blocking poll 300 s by default). **MCP write audit line** (`【审计】task=… status=… owner=… by=… event_seq=… revision=…`); taskboard write `--json` receipts add `event_seq` and a create snapshot. **Ed25519 event signing** (`DSH_TASKBOARD_SIGN_KEY`, public-key dir `DSH_TASKBOARD_SIGN_PUBKEY_DIR` or `~/.dsh/keys`, `revoked-keys`, `sig_audit` in `replay`). **Route telemetry** on by default (`<session-cwd>/.expert-routing/samples.jsonl`, 8 MB soft cap, no content; disable with `DSH_EXPERT_ROUTE_TELEMETRY='0'`). Unified escalation envelope `【升级｜<channel>｜<level>】现状：…建议：…` (localized in English). v2.14.1 fixed `startActivation` flat-spec compatibility on host `0.2.2-rc.2` (one-shot passes `delivery:'caller'`; continuable omits `delivery`). |
| **v2.14.0** | **Session cost ledger & budget hint** (in-memory, 500 entries max; CJK ≈0.75 token/char, other ≈0.25; `DSH_EXPERT_TOKEN_BUDGET` in kilotokens, hint only). **Three-tier model preference routing** (`modelByPref`, `DSH_EXPERT_ROUTE_PREF` or config). `summon_experts` supports `stagger: true` (first item alone to warm the prefix cache, the rest in parallel) with write fan-out advice. Taskboard fail-loop auto-escalation (`DSH_EXPERT_FAILLOOP_ENFORCE`, limit 3, reset on user retry). `approve`/`reject --by` audit (≤200 chars, audit only). **MCP stdio export** (7 read tools open by default; write tools opt-in via `DSH_TASKBOARD_MCP_WRITES=1`). |
| **v2.13.x** | Agent-created scoped tasks (`--created-by` / `--of`, forced draft, `--kind` mutually exclusive); peer reassign (`reassign <id> auto --attempt <n> --owner`); `--tags`; read-only `open-counts`; anti-storm protocol (`DSH_EXPERT_PEER_OPEN_CAP` default 2, `DSH_EXPERT_ESCALATION_LIMIT` default 1, `DSH_EXPERT_ANTISTORM_ENFORCE` opt-in); `claim_idle --steal`; named error codes. Single-summon `model` parameter. `source/name` disambiguation and whitespace-insensitive alias fallback. **Session cwd anchor fix** (explicit cwd > session cwd > `expertTools.cwd` > process cwd) and a `cwd` parameter on summon tools. Expert profile groups / defaults / model chain, `replyLanguage` setting (`DSH_EXPERT_REPLY_LANG` override) and the settings-page **Expert profiles** section. |
| **v2.12.x** | Taskboard sidebar panel and settings-page visual redesign: four-swimlane board, multi-board switcher, auto-refresh, status/owner/blocked-only filters, card details, all-done banner. |
| **v2.10–v2.11** | Taskboard moves into the sidebar with a session header badge; settings page section navigation (recommended / sources / dedup / custom experts / mirrors / add source); plugin config registered on the host settings page. |
| **v2.9.x** | Host `0.2.1-alpha.2` `startActivation` track and `agentPreset` dual track; `git` tasks default to `create_worktree`; idempotent deployment and PROTOCOL refresh widened (README / CHANGELOG); settings-page source management and download mirrors. |

### Earlier highlights

- **v2.8 — delegation safety gates**: origin chain (repeated (expert, cwd) hops rejected with the full chain; on by default), artifact-ownership registry (`taskboard.py own`, `artifact_owned`), A→B→A oscillation warning (non-blocking), effort capability preflight, per-cwd write lock (`DSH_EXPERT_CWD_LOCK=1`, off by default); per-expert tool-call hard budget (`DSH_EXPERT_TOOL_BUDGET`, off by default, alarm/wrap-up/interrupt); idle-edge auto re-claim (`DSH_EXPERT_IDLE_RECLAIM=1`, off by default, claim ≠ dispatch). Per-expert profiles and prompt slimming (`<!-- tools: … -->…<!-- /tools -->` pruned when every named tool is invisible). `taskboard.py --json` envelopes, same-second archive collision suffixes, `unrecoverable` upgrades.
- **v2.7 — crash-safe state and quality gates**: event-sourced taskboard (append-only stream, dual-layer hashes, deterministic replay), generation-filtered bus with `--since-seq`, watchdog adoption of orphaned experts; `summon_expert` resumes interrupted runs as durable continuations on new-generation hosts (`DSH_EXPERT_RESUME=0` disables); PM drafts/approval, `--kind review`, multi-reviewer `--quorum-m` (default 3), `escalated` terminal state; file-layer experts (project > global > bundled) and `/expert-<name>` zero-token gestures.
- **v2.6 — concurrency and consistency**: every write carries `expected_revision`; attempt generations reject stale writes; dependency-cycle detection before write; corrupt boards return `unrecoverable`; at-least-once bus cursor only advances on receipts; opt-in commit-msg hook and per-file SHA-256 verification receipts; auto-claim on dispatch; host settings page (fail-open).

### Combining the tool budget (#16) with idle-edge auto re-claim (#20)

Both switches ship **off** by default; if you enable them, enable them **together** — each one covers a gap the other leaves open.

**With #20 on and #16 off.** Every successful idle edge claims `ready`/unowned tasks (≤8 per sweep) as owner=编排者. A claimed task that is not dispatched in time is taken over by the watchdog on the time face (nudge → reclaim back to `ready`, owner cleared) — and the next idle edge re-claims it. That claim → reclaim → re-claim slow loop has **no count cap** in this combination: the budget carry-over backstop exists only when #16 is on, and watchdog reclaim itself is an orchestration-plane command that never counts toward any budget.

**Why it stays harmless — but only bounded.** Three facts hold it in check: the watchdog time window rate-limits the loop (at most one reclaim cycle per window), the loop is **zero-token** (claim ≠ dispatch — the sweep never summons an expert), and every hop is **visible on the event stream** (event `type=claim`, `args` carrying `{owner, ids}`). It can idle-loop, but it cannot spend tokens and it cannot hide.

**Recommendation.** Also set `DSH_EXPERT_TOOL_BUDGET=1`: re-claims ride the claim path, so the per-(task, expert) counter accumulates across reclaims; the interrupt tier refuses on the spot (`budget_interrupted`), and `budget <id> --reset` is the only way through. Delivery exits (`done`/`fail`) are never refused — an interruption forces a hand-back, it never blocks delivery.

## 📦 Install

> Prerequisites: Node.js `>=21` (`engines.node`), a working `python3` (taskboard, message bus, MCP / A2A export); [dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents) is **optional coexistence, not a dependency** — the protocol works fully without it, and when installed its roster is just an additional source.

### Option A: DSH plugin manager (recommended)

```bash
dsh plugin --profile web add github:mario841859784/dsh-expert-orchestrator
```

### Option B: let an agent install it

Paste this into any DSH chat (the orchestrator preset itself is not required):

```text
Please install the dsh-expert-orchestrator plugin for me: run
`dsh plugin --profile web add github:mario841859784/dsh-expert-orchestrator`,
then remind me to restart DSH and pick "专家编排模式 / Expert Orchestrator"
from the session preset picker.
```

### Option C: manual install

```bash
git clone https://github.com/mario841859784/dsh-expert-orchestrator.git
dsh plugin --profile web add /absolute/path/dsh-expert-orchestrator
# restart DSH Web, then pick "专家编排模式 / Expert Orchestrator" in the preset picker
```

### How the preset is registered (v2.5.0+)

Since DSH **0.1.7-alpha**, agent presets are **declaration rows carried by bundle patches**: an insert row named `@deepseek-ai/dsh-agent-preset` with Loader id `preset-<id>` whose `config.plugins` holds the full Cordis entry list. The legacy `~/.dsh/.agent-presets/<id>/` directory (`preset.yml` + `agent.cordis.yml`) is no longer read. This plugin declares the preset inline in its own `cordis.patch.yml` (`preset-expert-orchestrator` row), so a normal plugin install and restart is enough. `~/.dsh/.agent-presets/expert-orchestrator/` remains the runtime data root (skills, experts, lessons, expert sources); the declaration's `skill-filesystem` row resolves it with the same `DSH_HOME || ~/.dsh` formula the deployer uses.

### DSH compatibility

`engines.dsh`: `>=0.1.7-alpha.2 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.3.0-0`.

- `0.1.7-alpha.2`: legacy generation — one-shot summon, resume probe falls back to the legacy track;
- `0.2.0-rc.1` / `0.2.1-alpha.1`: long-running host line, probe-based `startActivation`;
- `0.2.1-alpha.2`: supported since v2.9.1 (that host removed `SubagentRuntime.start`; v2.9.0 and earlier cannot register expert tools there);
- `0.2.2-rc.2`: fixed in v2.14.1 for the flat `startActivation` spec (emitting a nested `request` crashed that host).

Peers: `@deepseek-ai/dsh-tools >=0.1.6-alpha.1 <0.1.7-0 || >=0.1.7-alpha.2 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.2.1-0 <0.3.0-0`; `@deepseek-ai/dsh-typert-protocol >=0.2.0-rc.1 <0.3.0-0` (optional); `@deepseek-ai/schemastery >=3.19.0 <4.0.0` (optional; settings schema is loaded dynamically and downgrades to no settings page when missing).

### First install and expert sources

Out of the box only the **11 bundled core experts** ship in `skills/expert-orchestration/experts/`: backend-engineer, code-reviewer, data-analyst, devops-engineer, frontend-engineer, generalist, product-designer, project-manager, qa-test-engineer, security-auditor, tech-writer. The four upstream expert source packs are **not** bundled — download and enable them from the plugin settings page (**Expert sources**): the host fetches via GitHub direct or CDN mirror channels and verifies sha256 (pinned archive hashes) before unpacking.

Install-time security scans (credential-leak + prompt-injection patterns) are tiered by origin: for **registry sources** (sha256-pinned), a hit raises a warning and proceeds only after explicit user confirmation; **custom/local-path sources** are hard-rejected on a hit; symlinks are always skipped and logged.

Expert management is per-expert: any expert in an installed source can be disabled individually (files stay, re-enable anytime), and the settings page creates/edits/soft-deletes up to **200 custom experts** — custom sources rank just below bundled-core and outrank source-pack duplicates as dedup representative; built-in and source-pack experts are read-only references (copy to a custom expert to modify); custom prompts are user-written, skip third-party scanning, and are subject to length limits.

### Zero-token expert gestures

The 11 bundled core experts are registered as `modelInvocable: false` host skills (`skills/expert-gestures/expert-<name>.md`). Type `/expert-<name>` directly in your message (e.g. `/expert-backend-engineer`, `/expert-tech-writer`) and the host pre-step hook **deterministically injects** the matching gesture skill — zero model invocations and no model decision step (such skills never enter the model skill catalog and cannot be invoked through the skill tool, so they add no catalog token overhead).

After injection the persona is still resolved live through the file layers: **project `<session-cwd>/.dsh/experts/<name>.md` (anchored at the summoning session's working directory, fixed in v2.13.6) > global `~/.dsh/experts/<name>.md` > bundled `skills/expert-orchestration/experts/<name>.md`** (exact name match; edits take effect immediately). If none of the three matches, the gesture fails loudly instead of improvising.

Gestures cover only the stable roster (file-layer and source-pack experts are not registered). Name conflicts are resolved deterministically by the host: within a layer, ascending rank (project `.dsh/skills`=100 < project `.agents/skills`=200 < this preset's gestures=300 < global `~/.dsh/skills`=400 < `~/.agents/skills`=500); across layers the nearest layer wins outright; losers are dropped with a warning — a user's project-level skill deterministically outranks the gesture.

### Local source self-deploy (optional)

A plugin-manager install mounts the deployer automatically via bundle patch — no manual composition entry is needed. Only for loading from a local checkout, insert into `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- insert:
    - id: expert-orchestrator-deploy
      name: '/absolute/path/dsh-expert-orchestrator/lib/index.js'
```

**Upgrade semantics.** When the plugin `VERSION` changes, the installed package overwrites these **17** PROTOCOL entries (the `PROTOCOL` list in `lib/index.js`):

1. `agent.cordis.yml`
2. `preset.yml`
3. `skills/expert-orchestration/source-registry.json`
4. `skills/expert-orchestration/SKILL.md`
5. `skills/expert-orchestration/routing.md`
6. `skills/expert-orchestration/roster-aliases.json`
7. `skills/expert-orchestration/experts/`
8. `skills/expert-gestures/`
9. `skills/expert-orchestration/tools/taskboard.py`
10. `skills/expert-orchestration/tools/bus.py`
11. `skills/trim-cli/SKILL.md`
12. `skills/trim-cli/manifest.json`
13. `skills/trim-cli/entries`
14. `skills/trim-cli/reference`
15. `README.md`
16. `README.zh.md`
17. `CHANGELOG.md`

A failed entry does not abort deployment (fail-open), but the marker is kept so the entry is retried on the next host start. `README.en.md` is not in PROTOCOL; `README.zh.md` is an identical Chinese copy of `README.md`, kept for the PROTOCOL refresh. `USER_DATA` (`skills/expert-orchestration/lessons.md`, `expert-lessons/`, `expert-methods/`) is created only when missing and never overwritten; `expert-sources/` (downloaded source packs and the `merged/` roster view) is maintained by the source manager and never deleted by the deployer. On first run after upgrading, previously adapted expert copies are migrated once into `expert-sources/legacy-adapted/` (frozen local source, enabled by default).

Migration note: if you previously added an `expert-orchestrator-deploy` entry manually in `agent.cordis.yml`, move it to the host-layer `cordis.patch.yml` before upgrading — otherwise a VERSION-change refresh overwrites that entry with the factory copy and breaks the local mount.

### Repository snapshot notes (this repo)

- `package.json` is version **2.14.3**; `VERSION` in `lib/index.js` and `dsh.plugin.json` are still **2.14.2**, and `CHANGELOG.md`'s latest entry is also 2.14.2. The deployer derives its marker from `lib/index.js`'s `VERSION`.
- This snapshot contains only `scripts/verify-expert-fixes.mjs` and two test files (`test/client-contract.test.mjs`, `test/roster-and-schema.test.mjs`; `npm test` runs `node --test test/*.test.mjs`). `scripts/routing-metrics.mjs`, `scripts/board-keys.mjs`, `scripts/verify-board.mjs`, `scripts/gen-agent-card.mjs` and the `test/*.selftest.mjs` suites mentioned in CHANGELOG are not included.
- `skills/expert-orchestration/tools/taskboard.py` imports sibling `_ed25519` when signing or verifying events, but this snapshot does not include `skills/expert-orchestration/tools/_ed25519.py`; the signing feature needs that file supplied separately.
- The PROTOCOL list includes four `skills/trim-cli/*` paths, but this snapshot's `skills/` has no `trim-cli/` directory; normal taskboard/bus use without signing is unaffected.
- The deployed runtime data root receives `README.md` / `README.zh.md` from the package; in this repo the two Chinese files are identical.

## 📚 Expert source projects

Expert content beyond the 11 bundled core experts comes from four MIT-licensed upstream projects, all registered in `skills/expert-orchestration/source-registry.json` and referenced verbatim (file names and contents unchanged; attribution lives in upstream NOTICE, which this snapshot does not include):

| Project | License | Adoption in this plugin | Pinned files |
|---|---|---|---|
| [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) | MIT | **Classic pack content source** — anchors previously adapted expert copies in the offline classic pack (62 files) | 171 (`categories/**/*.md`) |
| [wshobson/agents](https://github.com/wshobson/agents) | MIT | **Classic pack content source** — anchors previously adapted expert copies in the offline classic pack (4 files) | 202 (`plugins/*/agents/*.md`) |
| [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) | MIT | **Standalone source pack** — installed whole as an independent source | 274 (`*/*.md`) |
| [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) | MIT | **Standalone source pack** — installed whole as an independent source | 273 (`*/*.md`) |

Counts are unpacked file numbers selected at each pinned ref after applying the registry `include`/`exclude` patterns (verified against the pinned archives' sha256).

The first two are the content sources of the classic pack (offline fallback anchoring 67 previously adapted expert copies); the latter two ship as independent source packs. Downloads use GitHub direct or CDN mirror channels with sha256 verification and tiered security scanning; installed sources appear in the merged roster as `source-name / original-name`, with cross-source duplicates coexisting and labelled. All upstream projects are MIT-licensed; expert texts remain copyrighted by their authors.

**Recommended configuration (Chinese-language users):** enable **awesome-claude-code-subagents + agency-agents-zh** — together with the 11 bundled core experts they cover the common routing table entries with Chinese-native expert texts; add the others as needed (when no source is enabled the protocol degrades to bundled-core without error). **Decoupling statement:** this plugin does not depend on `dsh-agency-agents` — without it the protocol is fully usable; with it, its roster is just an additional source.

## 🚀 Usage

1. Install, restart DSH, pick the "Expert Orchestrator" preset in the session preset picker (optionally make it the default).
2. Just state the task: the orchestrator triages, has the PM plan, and delegates experts via the taskboard.
3. Interject on large tasks at any time; independent review + PM checkpoint run automatically before milestones and commits.
4. The sidebar **Taskboard** shows four-swimlane progress of parallel experts; use the switcher when several boards exist.
5. Manage source packs, custom experts, models and effort tiers under settings **Expert sources** and **Expert profiles**; adjust delegation provider, auto-claim and reply language on the **Plugin config** page.

## 🛠️ Customization

- **Expert prompt library**: `skills/expert-orchestration/experts/*.md` (add/edit/remove); file-layer experts live in `<session-cwd>/.dsh/experts/` or `~/.dsh/experts/`; source-pack experts are managed on the settings page or copied into a custom expert.
- **Expert profiles**: global `~/.dsh/expert-profiles.json` + project `<session-cwd>/.dsh/expert-profiles.json`; editable in the settings **Expert profiles** section (whole-document replace).
- **Experience pools**: global `skills/expert-orchestration/lessons.md`, project `.expert-lessons.md`, per-expert `expert-lessons/<slug>.md`, methods `expert-methods/<slug>.md`.
- **Orchestration protocol**: `agent.cordis.yml` (persona rules and loop) + `skills/expert-orchestration/SKILL.md` (full protocol) + `preset.yml`, `cordis.patch.yml`.
- **Taskboard and bus**: `skills/expert-orchestration/tools/taskboard.py`, `bus.py`; MCP export `mcp_taskboard.py`; A2A server `a2a_taskboard.py`.

## ⚙️ Environment variables

| Variable | Default | Effect |
|---|---|---|
| `DSH_EXPERT_AUTOCLAIM` | on | `'0'`/empty disables auto-claim on dispatch |
| `DSH_EXPERT_REPLY_LANG` | `zh` | Expert reply language `zh`/`en`, overrides Config; other values fall back to `zh` |
| `DSH_EXPERT_RESUME` | on | `'0'`/empty disables resuming expert runs as continuations |
| `DSH_EXPERT_PROFILES` | on | `'0'`/empty disables profile consumption |
| `DSH_EXPERT_ROUTE_PREF` | unset | `quality`/`balanced`/`cost`; applies only at the defaults layer |
| `DSH_EXPERT_ORIGIN_CHAIN` | on | `'0'`/empty disables origin-chain marking and hop rejection |
| `DSH_EXPERT_OSCILLATION` / `_N` | on / 3 | Warn after N A↔B round trips |
| `DSH_EXPERT_CWD_LOCK` | off | `1` enables the per-cwd write lock (second write expert rejected) |
| `DSH_EXPERT_EFFORT` | on | `'0'`/empty disables effort capability preflight |
| `DSH_EXPERT_TOOL_BUDGET` | off | non-empty enables the per-(task, expert) tool-call hard budget |
| `DSH_EXPERT_TOOL_BUDGET_ALARM` / `_WRAPUP` / `_INTERRUPT` | 200 / 250 / 300 | Hard-budget tiers (must be ascending) |
| `DSH_EXPERT_TOKEN_BUDGET` | off | positive number in kilotokens; over budget adds a cost hint only |
| `DSH_EXPERT_FAILLOOP_ENFORCE` / `_LIMIT` | off / 3 | Taskboard consecutive-failure auto-escalation |
| `DSH_EXPERT_SUMMON_FAILLOOP` / `_N` | on / 3 | Warn when the same expert fails to summon N times (`'0'`/empty off) |
| `DSH_EXPERT_IDLE_RECLAIM` | off | `1` enables idle-edge auto re-claim (claim ≠ dispatch) |
| `DSH_EXPERT_ANTISTORM_ENFORCE` | off | Enforce anti-storm caps |
| `DSH_EXPERT_PEER_OPEN_CAP` / `DSH_EXPERT_ESCALATION_LIMIT` | 2 / 1 | Peer open-task cap / per-task escalation cap |
| `DSH_EXPERT_ROUTE_TELEMETRY` | on | `'0'`/empty disables route sample logging |
| `DSH_TASKBOARD_MCP_WRITES` / `DSH_TASKBOARD_MCP_BOARD` | off / auto | MCP write-face opt-in and board selection |
| `DSH_TASKBOARD_A2A_TOKEN` / `_ALLOW_ORIGIN` / `_ALLOW_HOST` | generated / empty | A2A bearer token, Origin and Host allowlists |
| `DSH_TASKBOARD_A2A_WRITES` / `_BLOCK_MAX_SEC` / `_BOARD` | off / 300 / auto | A2A write opt-in, blocking poll cap and board selection |
| `DSH_TASKBOARD_SIGN_KEY` / `DSH_TASKBOARD_SIGN_PUBKEY_DIR` | unset / `~/.dsh/keys` | Event signing key and verification key directory |
| `DSH_EXPERT_ORCHESTRATOR_TARGET_DIR` | `DSH_HOME/.agent-presets/...` | Overrides the Remote source service's target deploy directory (tests/custom deploys) |

## ✅ Compatibility notes

The preset does not hard-code any deployment-specific tool names (search/browser/external APIs); it builds on standard DSH tools plus two zero-dependency Python scripts and works across environments.

Host generations: `0.1.7-alpha.2` is the legacy one-shot generation; `0.2.1-alpha.1` / `0.2.1-alpha.2` use the probe-based `startActivation` track; `0.2.2-rc.2`'s flat spec was fixed in v2.14.1. `@deepseek-ai/dsh-tools`, `dsh-typert-protocol` and `schemastery` declarations are in `package.json`; when schema support is missing, the settings page degrades without blocking plugin load.

## 🤝 Credits

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
- [MichengAI/dsh-agency-agents](https://github.com/MichengAI/dsh-agency-agents) — optional coexisting Agency roster
- [Asher-2000/dsh-expert-mode](https://github.com/Asher-2000/dsh-expert-mode) — inspiration for the five-anchor check, experience pool, independent review, taskboard and message bus
- [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) · [wshobson/agents](https://github.com/wshobson/agents) · [msitarzewski/agency-agents](https://github.com/msitarzewski/agency-agents) · [jnMetaCode/agency-agents-zh](https://github.com/jnMetaCode/agency-agents-zh) — imported expert library sources (MIT)

## License

[MIT](LICENSE) © mario841859784

## QQ group

Questions, feature ideas, or just to see how others use it: join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
