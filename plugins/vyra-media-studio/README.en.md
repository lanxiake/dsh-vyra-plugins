<p align="center">
  <img src="./icon.svg" width="96" alt="Content Decisions" />
</p>

<h1 align="center">Content Decisions</h1>

<p align="center"><sub>Media Studio · DeepSeek Harness plugin</sub></p>

[简体中文](README.md) · **English**

> **It decides what to write; it does not do the writing.**
> The **Media Desk** plugin (`dsh-vyra-media-desk`) handles generation: scripts, covers, storyboards and finished video. This plugin makes the thinking clear before you start and keeps what you learn after publishing.
> The floating AI assistant in the bottom-right corner runs on a **real DSH session**, with conversation history you can browse, switch to and continue.

---

## The problem it solves

For a solo creator, the expensive part is not writing — it is **starting every piece from zero**:

- You pick topics by gut feel and only realize after writing that you do not know who it is for;
- You scroll past a hit post and only remember "that one was good", unable to say why;
- You glance at the numbers after publishing, close the tab, and repeat the same mistake next time.

This plugin turns that loop into a stateful pipeline and makes **every publish change the next round**.

---

## One main line

The plugin organizes work as an 8-step loop; the **Loop** page lists each step's input, output, page and common blockers:

```
① Account profile → ② Collect (Discover) → ③ Teardown → ④ Research → ⑤ Topics → ⑥ Produce (Drafts) → ⑦ Release packages → ⑧ Review (Attribution)
                                                                                                                                   │
                                                             ┌─────────────────────────────────────────────────────────────────────┴───────────────┐
                                                             ▼                                                                                     ▼
                                                Write back to account "facts" (evidence)                                     Write back "priority"
                                               (what kind of content works for me)                                  (which topics should move up)
```

| Step | Page | Output / where it lands |
| --- | --- | --- |
| ① Account profile | Account profile | Three positioning fields, content pillars, red lines, facts and tone |
| ② Collect | Discover | Leads (hot feed or search), dedupe and AI relevance filtering |
| ③ Teardown | Hit teardown | Five layers (audience, hook, structure, action, distribution); a complete teardown produces a structure model |
| ④ Research | Research | Deterministic pattern mining (groups under 3 samples are marked weak), research questions and findings |
| ⑤ Topics | Topic pool | Audience, problem, angle, structure reference and priority |
| ⑥ Produce | Content drafts | Outline, body and hook; can dispatch to Media Desk and collect results by tag |
| ⑦ Release package | Release packages | Per-platform packages (title, body, tags, schedule), pre-publish checks and publish registration |
| ⑧ Review | Review | Six-step post-publish check, two rounds of metrics, attribution diagnosis, write back to facts or priority |

Navigation is split into four groups with 14 pages:

- **How to use**: Loop, Today
- **Input**: Discover, Teardown, Research, Topics
- **Output**: Drafts, Packages, Schedule, Review
- **Foundation**: Asset library, Account profile, Collection settings, Recycle bin

The **Today** page lays out Discover → Teardown → Research → Topics → Draft → Package → Publish → Attribution as a funnel, shows the number waiting at each stage and points to the earliest bottleneck; if the current account has not published in over 7 days, it shows a stale warning. The page header shows the active account, waiting counts per stage and a **Usage guide**.

---

## Four asset types: making the hundredth post faster than the first

The main line only solves "how to make this one good". Making later content cheaper requires reusable pieces:

| Asset | What it is | Where it is reused |
|---|---|---|
| **Audience** | Who + situation + **the exact words they would search** + pain point | Required for topics, audience layer of teardowns, profile pillars |
| **Angle** | Scene / comparison / demo + hook template | Topic selection |
| **Hook** | ≤25 characters + what it bets on + how the body pays it off + past performance | Picked in drafts, reused across content |
| **Series** | Shared goal of a run of consecutive content | Topic grouping, scheduling |

Audiences carry their "exact words" because hooks are written against what readers actually type, not against labels you summarize for yourself. The asset library also records how many times each asset has been used.

---

## Rules that do not bend

These are **actually enforced in code**, not just prompt copy:

| Rule | Why |
|---|---|
| All three positioning fields are required | Miss one and every later topic turns hollow |
| Pillars must attach to an audience | Otherwise they degrade into column names |
| Topics cannot use vague labels like "office workers" or "low efficiency" | Phrases that fit anyone are phrases readers never search |
| Teardown is not complete until all five layers are filled, and it names what is missing | "Incomplete" alone teaches nothing |
| Drafts must derive from a topic; they cannot be created from thin air | Otherwise each piece has no reason to exist |
| Status only advances step by step (topic → outline → draft → ready → published) | Jumping to "published" means publishing without writing |
| No hook means no dispatch and no ready state | Content without a hook gives no reason to open it |
| The pre-publish check stops absolute/guarantee claims | Fixing after takedown is too late |
| Publish tags must cover all three layers: topic, problem, audience | Missing one drops a whole recommendation pool |
| Read/interaction metrics must be monotonic: exposure ≥ clicks ≥ completions ≥ interactions | Obviously mistyped numbers should not enter review |
| Deleting a source does not clean up references; it only flags them red | You see the broken link instead of it being quietly repaired |
| Profile facts can only be handwritten or explicitly accepted from attribution | If the system stuffs conclusions in itself, the profile stops being trustworthy |
| Pattern mining needs at least 3 samples to count | Two matching pieces are not a pattern |

---

## How it divides work with Media Desk

```
Content Decisions (this plugin)       Media Desk (dsh-vyra-media-desk)
  Topic → Draft                         Inspiration wall → Finished draft
  Dispatch: generate a "writing pack" ───────►  Title / body / cover / storyboard
  Collect: read results back by tag   ◄───────
```

Dispatch generates a writing pack containing audience, situation, exact words, people, problem, angle, structure, hook and red lines; the back-link tag is `studio:<draftId>`, and collection matches on it.

**This plugin only reads Media Desk's state file and never writes it directly** — that document is maintained by Media Desk itself; we are only readers. When Media Desk is not installed, dispatch explains why and keeps the draft pending dispatch instead of pretending to succeed.

---

## Installation

Requires DSH `>=0.2.1-rc.5 <0.3.0` and Node.js `>=20`.

```bash
dsh plugin --profile web add dsh-vyra-media-studio
```

Or install the local copy from this repository:

```bash
dsh plugin --profile web add link:./plugins/vyra-media-studio
```

For the desktop edition, replace `--profile web` with `--profile desktop`. After installing, **restart DeepSeek Harness once**; **Content Decisions** appears in the sidebar.

---

## Pages and capabilities

### Loop and Today

The Loop page puts the inputs, actions, outputs, target pages and common blockers of all 8 steps in one place as a usage guide. Today summarizes the active account's funnel and to-dos: the earliest bottleneck, missing post-publish metrics, and a warning after more than 7 days without publishing, each with a link to the page that resolves it.

### Discover

The top of the Discover page is **Today's hot feed**:

- Hot rounds are shown one round at a time; the newest round is expanded by default and older rounds are collapsed, with earlier rounds loaded as you go up.
- Each round has a summary of at most 120 characters and 10–12 hot items, each with title, summary, source and link; clicking shows the full summary in place without jumping to chat.
- Each item can be saved as a lead or start a teardown; sources are labelled hot push, scheduled push or manual.
- **Refresh** triggers `/feed/refresh`, which runs a real Agent turn to write that round of hot items, and polls `/feed/status` to show progress; when the round is empty it tells you to click refresh or create a daily task.

Below is search: it runs through Agent Reach and then passes through the same AI relevance filter used by the page; filtered-out items explain why, and search history lives in `localStorage` (`ms.discover.searches`, up to 10 entries). You can open the reader, save a lead or create a teardown. "Found 0 items" and "search failed" are reported separately. The old channel switchboard has been removed.

### Hit teardown

A teardown has five layers: **audience, hook, structure, action, distribution**. All five must be filled for it to count as complete; completion produces a structure model used by topics and draft outlines. **Split by audience** generates a separate topic for each audience.

### Research

- **Pattern mining**: built-in deterministic cross-tabs that call no model; groups are computed by sample and compared across click, completion and engagement metrics. Groups with fewer than 3 samples are marked weak and display "groups under 3 items do not count yet".
- **Research projects**: maintain research questions and findings with quotes, sources and confidence; findings can be turned into topics, while invented conclusions are refused.
- **Guided research providers**: besides built-in mining, the page lists `last30days` (skill `last30days-cn`, package `last30days-skill-cn`), `dsh-research-report` and `dsh-lit-harvest`, with availability and install status for each.

### Topic pool

A topic must state audience, problem and angle; vague audiences are rejected. Topics can carry a structure reference, priority and source (manual, teardown and so on), and are shown by priority.

### Content drafts

The draft board has five columns: **Topic / Outline / Draft / Ready / Published**; status advances one step at a time. A draft without a hook cannot be dispatched and cannot become ready.

Dispatching to **Media Desk** first shows whether Media Desk is installed and what will be written, and generates a writing pack tagged `studio:<draftId>`; afterwards you can collect Media Desk's output back into the draft by tag. When Media Desk is unavailable, the draft stays pending dispatch and states the reason.

### Release packages and schedule

Release packages are kept per **draft + platform**, covering Xiaohongshu, Douyin, Bilibili, Zhihu, WeChat Official Accounts and Weibo. Each package has a title, body, tags and scheduled time; it can become ready only after the pre-publish check passes. The schedule queue puts overdue items first.

**Copy** exports the text; **Register published** asks for the published URL and tags and records it as published. **The plugin never auto-publishes and never logs into platform accounts.**

### Review

The Review page contains:

- **Pre-publish check**: a built-in dictionary of sensitive/risky wording (absolutes, guarantees, miracles, misleading claims), plus optional custom words; it checks the title and body.
- **Six-step publish plan**: title, cover, body, tags and topics, initial time slot, and after publishing; each step records whether it was done and its effect. Tag validation requires tags in all three layers: topic, problem and audience.
- **Two rounds of metrics**: first hour and 24 hours, requiring exposure ≥ clicks ≥ completions ≥ interactions; comments can also be recorded.
- **Attribution**: computes click-through, completion and engagement rates against the account's historical average (or a heuristic baseline when there is no history), finds the layer that trails most relative to baseline, and advises changing only one thing next round. The conclusion can be written back:
  - **Evidence (facts)**: written into the account profile for you to confirm the next time you view it;
  - **Priority**: directly adjusts the priority of topics from the same source;
  - You can also archive only without writing back; each write-back is recorded separately and can be undone.

### Collection settings and collection sources

The **Collection settings** page currently only handles **ParseHub login**: view the platform list, log in with the login worker, and enter or delete cookies.

The login worker runs `uv run --with playwright python` with a dedicated Edge profile, waits up to 180 seconds, verifies that the named session cookie actually exists, allows only one login job at a time, and can be cancelled.

Collection sources themselves are currently managed through the Agent tool `media_studio_collect` and the HTTP API (see below); the page no longer offers a source list or channel switchboard. Available collection modes:

| Mode | Description |
| --- | --- |
| `feed` | Built-in RSS/Atom fetch, no login needed; 15-second timeout per run, 4MB response cap, up to 60 items per round, deduped by URL then by `platform + title` |
| `search` | Search through Agent Reach; requires `agent-reach` |
| `cli` | Invoke an external CLI with a command template supporting `{query}` / `{limit}` placeholders and parsing JSON or JSONL |
| `adapter` | Accept pushed external rows with dedupe and normalization (`{title,url,platform,excerpt,stats}`) |
| `mediacrawler` | Permanently retired (the upstream project was discontinued/deleted); still shown in the list with an explanation and cannot run |

All collection failures return `{ ok: false, errors }` and are never silently swallowed.

**Scheduling**: there is **no in-plugin timer**. Scheduled tasks for sources and hot-feed pushes are built as host automation task parameters via `buildScheduleTask` / `buildFeedTask`: default time `09:00`, timezone `Asia/Shanghai`, a daily or weekly RRULE based on the interval; `onlyScheduled` is explicitly `true`; shorter or longer intervals fall back honestly to a representable schedule. The host creates the tasks; the plugin only builds the parameters.

### Asset library, account profile and recycle bin

- **Asset library**: manage audiences, angles, hooks and series; angles are scene / comparison / demo, hooks are at most 25 characters, audiences keep their exact words, and usage counts are shown.
- **Account profile**: three positioning fields, content pillars (must attach to an audience), red lines, facts (handwritten only, or accepted from attribution) and tone.
- **Recycle bin**: restore, purge, empty, plus full JSON export and import.

---

## Tools (Agent / MCP tools)

When the host supports tool registration, the plugin registers 14 tools so the Agent can invoke the same business rules directly:

| Tool | Main operations / notes |
| --- | --- |
| `media_studio_state` | Read the current workspace, account, table counts and positioning. |
| `media_studio_assets` | List / save / delete audiences, angles, hooks and series; hooks ≤25 characters, audiences must include the exact words readers search. |
| `media_studio_discover` | Probe / search via Agent Reach / read / save / list leads; search uses the same AI relevance filter as the page. |
| `media_studio_teardown` | List / get / create / save layer / complete / split by audience / delete teardowns; the five layers are audience, hook, structure, action and distribution. |
| `media_studio_idea` | List / get / create / update / delete / change status; requires audience, problem and angle, and rejects vague labels such as "office workers" or "low efficiency". |
| `media_studio_draft` | List / get / create / update / advance / dispatch / collect / delete drafts; dispatch requires a hook and integrates with Media Desk via `studio:<draftId>`. |
| `media_studio_publish` | List / weekly view / check / schedule / plan / `go` (runs the pre-publish check) / record first-hour and 24-hour metric rounds / record comments / delete; includes the six-step check and three-layer tag validation. |
| `media_studio_attribute` | Diagnose / apply / undo / list attribution; write-back targets are evidence (facts) or priority. |
| `media_studio_today` | Funnel counts, priority topics, missing metrics and stale warnings. |
| `media_studio_collect` | Provider list, source CRUD, run, bulk run, push, build schedule task, bulk interval; source kinds are feed/search/cli/mediacrawler/adapter/manual. |
| `media_studio_research` | Pattern mining, add/update/remove research projects and questions, add/remove findings, finding-to-topic; findings need quote, source and confidence, sample floor 3. |
| `media_studio_package` | Outline generation/save, package preview, list, per-platform build, update, delete, schedule, copy text, register publish; never auto-publishes. |
| `media_studio_feed_write` | Write one hot-feed round: summary ≤120 characters, 10–12 items of `{title,summary,source,href}`, source agent / cron / manual; an empty round is better than fabrication. |
| `media_studio_feed_read` | Read recent hot-feed rounds (default 5) for deduplication. |

## Configuration and data

Fields supported under `config` in `cordis.patch.yml`:

| Field | Description |
| --- | --- |
| `file` | Override the SQLite database path; defaults to `<DSH_HOME or ~/.dsh>/storages/media_studio.db`. |
| `durable` | Flush to disk immediately on every write. |
| `trace` | Writes `<file>.trace` only when `true`; off by default, so no trace file is produced on every boot. |

- The database is SQLite (WAL mode); every write commits inside an explicit transaction, so **a killed process does not lose committed writes**.
- It can be opened and inspected with any SQLite tool.
- Export/import lives on the **Recycle bin** page; exported JSON can be imported again.
- The plugin registers itself with the host's storage hub (`storage.backend.register`), so the host manages backend lifecycle; all six methods the host requires are implemented. If the hub does not accept it, the plugin keeps its own backend.
- The assistant panel's session mapping is stored in `media-studio-panel-sessions.json` next to the database.
- The default export directory is `<webServer.dataDir or cwd>/media-studio-downloads`.

### AI assistant panel

The **Assistant** button in the bottom-right of the panel opens a unified AI assistant window (same icon, header-drag, resize and double-click-to-dock behavior as Xianyu Hunter and Xianyu Butler; double-click hint reads "Drag the title bar to move, double-click to return to the bottom-right"; local position key `dsh.vyra.assist.media.box.v1`, `BOX_VERSION = 2`, so old size records re-land under v2). Behind the window is a **real DSH session**: the transcript and composer embed the host session component directly, and input, model selection, upload, streaming and permissions are all provided by the host. The window title is "Content Decisions · AI Assistant", and the subtitle says "The backend is a real DSH session that can modify plugin data".

- **History** in the top-right lists sessions created or used by this panel; click to switch back and continue. **New chat** starts a new session without deleting the old one; **Stop** aborts the current turn.
- The account → current session mapping and session list are stored in `media-studio-panel-sessions.json`; after a DSH restart the previous session reconnects automatically, and a new one is created only if it was deleted.
- Each account uses its own session when you switch accounts; the transcripts themselves remain in the host and can also be found in the left session list.
- The panel keeps the most recent 80 messages of the host conversation window and hides the host system context; without a session controller it clearly degrades to unavailable.

See [`docs/media-studio/design-assistant-panel.md`](../../docs/media-studio/design-assistant-panel.md) for the detailed design.

---

## HTTP API and file downloads

- **API prefix**: `/api/media-studio`, request body limit **256KB**.
- Every request passes the same-origin fence (`fenceAllows`) before the body is read; paths match on single decoded segments; errors use the uniform JSON envelope `{ "error": { "code": "...", "message": "..." } }`.
- 500 responses never expose stack traces; 403 responses include diagnostics (method, path, Origin, Host, Sec-Fetch-Site, bind address) to help debug local access problems.
- Route families cover: shell/state; accounts, active account and profile facts; assets; preview; discoveries (probe, search, bulk, read, parse, refresh, download, local); Agent Reach channels; ParseHub login/platforms/cookies; hot feed read, refresh, status and schedule task; teardowns, topics, drafts, publishes and attributions; research providers; collection sources, run, bulk interval, scheduling and push; draft outline preview and package preview; package CRUD/schedule/copy/publish; today; recycle-bin restore/purge/empty; full export/import; assistant session state/send/stop/reset/session list/switch.
- **File download prefix**: `/api/media-studio-files`, read-only `GET` / `HEAD`, verifies after path resolution that the file remains under the media root, protected by the same-origin fence, supporting Range requests and a MIME type map.

---

## External dependencies

| Dependency | Required | What happens without it |
|---|---|---|
| Agent Reach (`agent-reach`) | No | You can only paste leads manually; the Discover page shows install instructions. Search timeout 30s, read 20s, probe 8s, output cap 4MB; failures explain whether it is login, shell, timeout or a missing CLI. |
| Media Desk (media-desk) | No | Dispatch is skipped and drafts can be written locally; the plugin only reads `~/.dsh/media-desk/state.json` and never writes it. |
| ParseHub (`ph` command) | No | The login feature on **Collection settings** is unavailable; it supports 25 platforms (including Douyin, Zhihu, Weibo and WeChat Official Accounts), parse timeout 90s, download 15 minutes; it cannot be used for search. |
| `uv` (Python environment) and Playwright | No | The ParseHub browser login worker cannot start; you can still enter cookies manually. |
| Host model | No | AI relevance filtering for Discover search, hot-feed pushes and assistant chat all need an available host model; without one these features are unavailable. |

Every degradation is **clearly reported**, never a silent failure.

---

## Known limitations

- **No auto-publishing and no platform account login**: publish registration only records the link; packages prepare the text.
- **No built-in scheduler**: collection and hot-feed pushes only build host automation task parameters; the host performs the actual scheduling.
- **No page for collection source management**: sources can currently only be managed through the Agent tool `media_studio_collect` or the HTTP API; the **Collection settings** page only offers ParseHub login.
- Without Media Desk installed you can only write drafts locally and copy packages manually; Media Desk output cannot be read back.
- Pattern mining in Research is deterministic statistics with a 3-sample floor; below the floor it only flags weak groups instead of drawing a "pattern" conclusion.
- The assistant panel depends on the host's session controller and clearly degrades when the DSH version is incompatible or the controller is missing.
- Local single-user storage: data lives in local SQLite; use the Recycle bin's export/import to migrate between machines.

## Development

```bash
cd plugins/vyra-media-studio
npm test                        # runs 8 audit scripts, then node --test "test/*.test.mjs"
node --test "test/*.test.mjs"   # tests only
node scripts/build-client.mjs   # builds dist/client.js and client.js
```

`dist/client.js` and `client.js` **must** be build artifacts: the host reads them as text into the page and requires them to register via `window.__ModuleLoader__.load({ id, factory })`. `test/client-bundle.test.mjs` guards that convention — otherwise the plugin shows as enabled while the panel never appears. The test directory also contains audit scripts for CSS, structure, wiring, theme variables, buttons and copy; `npm test` runs them first.

---

## License

MIT (see [LICENSE](LICENSE)).

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
