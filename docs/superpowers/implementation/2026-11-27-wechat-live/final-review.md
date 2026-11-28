# 微信 Live — final whole-branch review

**Scope**: `bf87ca7..HEAD`, 61 commits, 166 files, `plugins/vyra-wechat-local` (+ the market manifest).
**Method**: read the RPC surface, the eleven pages, the `lib/live` ⇄ `src/live` graph, the sidecar
wrappers (`vyra_live.py`, `vyra_sns.py`, `vyra_sidecar.py`, `vyra_voice.py`) and the README as one
system; then probed the claims that matter (full import-graph walk of the *real* browser graph,
targeted mutations, offline probes of the state machines). Nothing was fixed; every mutation was
restored from a backup copy **outside** the repo and `git status --porcelain` is empty at the end.

**Baseline**: `npm test` **666/666** + `build-client.mjs --check` green (38 s), re-run first.

**Verdict: needs_revision** — one ship-stopper class (C1: two back-to-back exports of the same
conversation share one directory while both report `done`), plus cross-cutting inconsistencies the
per-task rounds structurally could not see. Nothing needs a redesign; every required fix is local.

---

## Summary

The per-task rounds worked. The failure-envelope reduction (`envelope.js`), the 「读不到 ≠ 没有」
discipline and 「做完了不是自己说的」 (`export.js` `confirmDone`, `backup.js` re-verifying the
archive after writing) are real and consistently applied. My most aggressive mutation of that
contract (`isErrorEnvelope → return false`) turned **11 tests across 3 files red** — the contract has
teeth, unlike some "fixed and tested" claims in earlier rounds.

What the per-task reviews could not see, and what this pass found:

1. **Two exports of the same conversation, started back to back, share one output directory and both
   report `done`** (C1 — reproduced offline with the real `exportTask`).
2. **`agent.open` returns a failure envelope as *data***, so the AI Agent page renders
   `[object Object]` instead of the server's message (C2).
3. **「四个状态每页一样处理」 is not true in three places** — resources / sns / analytics differ in
   where and how a failure is surfaced (C3), and two pages disagree about the long-range guard (C6).
4. **The word cloud is not a word cloud**: the sidecar counts whole repeated messages
   (`topWords[].word` is verbatim the full sentence) and both pages label the result 「词云 / 高频词」
   (C5).
5. **The README's 11-page table lists a page (用户画像) that does not exist in `src/live/pages/`, and
   it is the default page** — a fresh install opens on a placeholder (C7).
6. **Dead helpers and stale copy** (C8, C9, C10).

The known-accepted list was checked against the code: with one correction (C5 — the *fact* is
accepted, the *label* is not), it is genuine. See `ACCEPTED (verified)`.

---

## Findings

Ordered by what would hurt a real user first.

### C1 [blocker] `lib/live/export.js:861-872` + `src/live/pages/export/index.js:319` — two exports of the same conversation, started back to back, land in **one** directory and both report `done`

`start()` reserves the output directory once, at submit time:
```js
// lib/live/export.js:861-872
let dir = inside(base, sessionDirName(label))
let n = 2
while (taken.has(dir.toLowerCase()) || holdsExport(dir)) {  // holdsExport = what is on disk NOW
  dir = inside(base, `${sessionDirName(label)}-${n}`)
  n += 1
}
```
`taken` is per-task, and `holdsExport` reads the directory **now**. The page allows a second task to
be submitted while the first is still running: `开始导出` is disabled only by `submitting`
(`pages/export/index.js:297,319`), not by the presence of a running task.

Probe (real `exportTask`, fake sidecar writing a *different* body per call):
```
export-1 done dir= ["…\项目群"]
export-2 done dir= ["…\项目群"]
directories: ["项目群"]
```
Both tasks report `done`; the second sidecar call's `os.replace` overwrote the first task's
`chat.md`. Task 1 is still `done` with `results[0].path` pointing at a file that is now task 2's
export — the failure the comment at :862-864 exists to prevent (“前一个任务还是 done，它的 path 却
已经是别人的文件”).

**Required fix:** let the task registry do the reserving (module-level `taken`, or refuse a second
`running` task with `bad_args`「已经有一个导出任务在跑」), and disable 开始导出 on the page while a
task is running. Test: start two tasks for the same talker back to back, settle, assert the two
`dirs` differ.

### C2 [high] `lib/live/rpc.js:712-720` — `agent.open` returns the failure envelope as data; the AI Agent page renders `[object Object]`

Header rule (rpc.js:7-15): *handlers return plain data; failure must `throw`.*
`bridge.openScope` returns `{ ok:false, error_code, suggestion, sessionId }` for
`session_failed` / `prompt_failed` / `not_available`. `agent.open` passes it through as **data**;
`liveRpc` (`src/live/rpc.js:68`) only checks the *top-level* `payload.ok` (which is `true`) and hands
the envelope to `api.agentOpen`, which hands it to the page. `OpenReport` then renders `result` as
the session note → `[object Object]`, where the user should read 「会话建了，但第一条消息没投进去」
(the exact distinction 复审 C5 was written to protect).

**Required fix:** after `bridge.openScope(...)`, if `isErrorEnvelope(result)` rethrow with
`error_code` / `suggestion` / `sessionId` attached so it goes through `envelopeFromError`. Add a
page-level smoke case (`ai-page.mjs`): a `session_failed` from `agent.open` must render
「没开成会话」, never the string `[object Object]`.

### C3 [high] `src/live/pages/resources/index.js:267` + `lib/live/analytics.js:629-635` — a failed *account list* is rendered as 「还没有可以看的微信账号」 (the genuinely-empty state) on 资源浏览 and 聊天分析, because both test "no account" before asking whether the account list failed

The media grid's own failure path is correct (`components/resources-grid.js:349` → `FailureReport`;
my first suspicion was wrong). The gap is one state earlier: when `accounts` itself fails (sidecar
down, no WeChat), `useAccount` stores
`useAccount` stores `status: 'error'`, `accounts: []`, `active: null` (`components/account-bar.js:78-83`);
every page renders `AccountBar` for the error and the body then falls through `!account → no-account`.
`pages/resources/index.js` passes the error only into `AccountBar` (`:267`) and never renders
`FailureReport` for it; `lib/live/analytics.js:629-635` (`pageStage`) checks `state.account`
(= `account.active`, i.e. `null` on error) **after** the error branch, so the 分析 page likewise
shows 「还没有可以看的微信账号」 rather than 「读不到本机微信账号」. Only the chat page gets this right
— it swaps the account bar for a `FailureReport` banner (`pages/chat/index.js:986-988`).

**(b) The failure placement differs**: 资源页 → inside `MediaBody` (`resources-grid.js:349-355`);
分析页 → `StageBody` (`pages/analytics/index.js:79-81`); 聊天 → banner; 备份 → its own `stage ===
'error'` branch. Four positions for one state.

**Required fix:** one branch in the stage helpers: `if (!account) return accountStatus === 'error'
? 'error' : 'no-account'`. Feed `account.status` / `account.error` into every page's stage
computation so the account-list failure becomes a `FailureReport`, not an empty state. One
render-smoke case: `accounts` rejects → the visible text contains 「读不到本机微信账号」.

### C4 [high] `src/live/pages/analytics/index.js:229-256` + `src/live/pages/sns/index.js:130,354` — choosing a range while a result is on screen re-scans immediately, and the screen then shows the **old** result under the **new** range label; a failed re-query also destroys what the user was reading

`pickPreset` (`:229-245`) and `applyCustom` (`:251-257`) both end with `if (state.view) void run([], resolved)`
— i.e. picking a range **always** starts a fresh scan, even while a cached/loaded view is on screen.
`run` starts with `setState(prev => ({ ...prev, busy: true }))`; until the new result arrives,
`ResultBody({ view, range })` (`:283-292`) is given `range` = the **newly selected** range while
`view` is still the **old** one. `cacheMismatch` (which exists precisely to say this:
「这份是「11-22 至 11-28」，你现在选的是「10-30 至 11-28」」) is only rendered on the *welcome* block
(`components/analytics-blocks.js:48`), never on the result body. And if the re-scan fails, the
`catch` (`:176-178`) sets `status: 'error'` — the already-shown view is replaced by the error block.

朋友圈 has the mirror problem: a failed re-query replaces the whole feed
(`pages/sns/index.js:130` `setState({ ...INITIAL_FEED, status: 'error', error: err })`) while a
failed `loadMore` deliberately keeps every post (`:181-186`). Two "keep what the user is looking at"
rules on one page, and the destructive one is the one with no visible failure history.

**Required fix:** render `cacheMismatch(view.range, selectedRange)` in `ResultBody` (or hide the
range label until the fresh result arrives); make a failed *re-query* keep the current view and put
the error in a banner — the pattern the chat page uses for the account error
(`pages/chat/index.js:986-988`); and make 朋友圈's re-query failure keep the posts the same way
`loadMore` already does.

### C5 [high] `vendor/wechat/vyra_live.py` (`tool_reports` → `top_words`) + `lib/live/reports.js` (`wordRows`) + `components/wordcloud.js` — the 「词云」 counts whole repeated messages, and both pages present it as words

The **fact** is accepted (segmentation without a dictionary was tried twice; neither attempt is in
the tree; the sidecar's docstring is explicit: “`word` **就是原样发过的那一整句**… **它不是词频**”).
The **packaging** is not: `components/wordcloud.js` sizes entries with `wordScale` / `wordTone`, and
`pages/annual-report/index.js` labels the block 「高频词」. A 15-character sentence drawn at cloud
scale is unreadable (scale makes long strings tiny), and the ranking means "how many times you sent
this exact sentence" — a different claim from "your most-used words". `_REPORT_MAX_PHRASE`
truncation also silently makes two different full sentences look identical.

**Required fix:** stop calling it a word cloud. Rename both blocks to 「说得最多的话」 and render the
full sentence in a ranked list with its count (reuse `wordRows`, drop `wordScale`/`wordTone`), or
keep the cloud but only after an offline segmentation pass — the option the project already
rejected. Test: the rendered label is the new one and the entry text equals the stored `word`.

### C6 [medium] `src/live/pages/annual-report/index.js:341` vs `pages/footprint/index.js:53` — the long-range guard exists only on 我的足迹, and the two pages disagree on the same span

`FOOTPRINT_MAX_DAYS = 400` (`lib/live/footprint-data.js:27`, exposed as `maxDays`), and the footprint
page trims the daily chart to `DAILY_MAX = 62`. 年度报告 resolves custom ranges with no guard
(`:341`) and 分析页's custom range is unguarded too (`:250-255`). On a real archive, picking
2015→2025 on 「年度报告」 submits `live_reports` for eleven years of tables as one synchronous RPC; the
page says nothing about the cost and shows no progress, while 「我的足迹」 refuses the same span with a
reason.

**Required fix:** one `MAX_RANGE_DAYS` in `lib/live/time-range.js` (or a Host-side `bad_args` with a
suggestion), used by 年度报告 / 分析 / 足迹, with copy that says why (a full-library scan). One
`time-range.test.js` case per page.

### C7 [medium] `plugins/vyra-wechat-local/README.md` (十一个页面 table) + `lib/live/pages.js:24,38` — the README lists **用户画像** as page 1, it is the **default** page, and `src/live/pages/` has no `profile/` directory

`src/live/pages/` has ten directories; `lib/live/pages.js` `PAGES` has eleven, the first being
`profile`, and `DEFAULT_PAGE` is `profile`. `shell/pages.js` `pageComponent('profile')` returns
`undefined` → `MissingPage` renders 「页面「profile」不在这个版本里」. The settings tab
`src/settings/distill-link.js:30` says 「画像蒸馏已搬到「微信 Live → 用户画像」」 — pointing at a page
that renders a placeholder. On a fresh install with no `live-ui.json`, the panel's **first screen**
is that placeholder.

**Required fix:** implement `src/live/pages/profile/index.js` before the merge, or change
`DEFAULT_PAGE` to a real page and change the settings link copy (and the README) to say where
distillation actually lives today. Do not leave the default landing on a placeholder.

### C8 [medium] `lib/live/chat-ops.js:320` (`nextVoiceModelAction`) and `lib/live/export-file.js:117` (`stamp`) — helpers **tested but never called**; `chat-ops.js`'s decision lives in two places and the tested one is not the one running

```
$ grep -rn "nextVoiceModelAction" src/ lib/   → lib/live/chat-ops.js:320 (definition only)
$ grep -rn "nextVoiceModelAction" test/       → test/live/chat-ops.test.js (the only consumer)
```
`chat/index.js:689-728` (`ensureModel`) re-implements the same download / poll / blocked / retry
decision inline, and its branches differ from the tested helper's (e.g. `state.done === true` with
`error === ''` is treated as "still downloading" and polled, where the helper would return
`'download'`). Two sources of truth for one behaviour is exactly what the per-task rounds hunt; it
survived here because the tests live next to the helper, not at the call site.

`export-file.js:117` `stamp(ms)` is reachable only when `exportName` gets a name that neutralises to
empty; the annual-report page always passes `exportFileName(view)` (`export-image.js:296-301`), so
production never hits it. Keep it, but mark the test as "fallback only — no production path reaches
this".

**Required fix:** wire `chat/index.js` to `nextVoiceModelAction` (or delete it and move its cases to
the page smoke), and annotate the `export-file` fallback test.

### C9 [medium] `src/live/pages/backup/index.js:192` — the user-facing note claims an archive directory that exists nowhere in the code

`h('p', …, '备份的是当前账号的缓存；归档会出现在「PC微信」设置里填的归档目录（默认是「微信 Live」的
导出目录）。')` — `src/settings/*` has **no** archive-directory input; `backup.js` defaults to
`liveExportRoot()`. The README (`### 导出与备份落在哪`) says 「（也可指定目录）」. Both are false. The
user will look for the setting and not find it. This is a stale comment in *user copy*.

**Required fix:** say what the code does — 归档在 `~/Documents/微信 Live/`（与导出的长图同一处）;
or add the setting and wire it. One of the two.

### C10 [medium] `lib/live/failure.js:251-257` — unmapped codes lose the envelope's suggestion, and the codes that hit this branch are actionable

Probed `describeFailure` on the real codes from `lib/live/*.js`:

| code | user sees |
|---|---|
| `spawn_failed` | 「出错了」 / 「点「重试」；若反复失败，把下面的原文反馈给开发者。」 |
| `export_empty` / `export_format` / `export_write_failed` | 「出错了」 / same |
| `backup_corrupt` / `backup_account_mismatch` / `backup_version` / `backup_path_escape` | 「出错了」 / same |
| `session_failed` / `prompt_failed` | 「出错了」 / same |

The envelope already carries the right suggestion (「这份备份是「wxid_a」的，不是「wxid_b」的」) but
the fallback entry drops it and sends the user to 「反馈给开发者」.

**Required fix:** add `BY_CODE` entries for `export_*`, `backup_*`, `session_failed`,
`prompt_failed`, `spawn_failed` (title + `suggestionFirst: true`), and add a test that iterates the
codes the JS modules can raise and asserts each has a non-fallback title.

---

## ACCEPTED (verified) — the known-accepted list, checked

- **`safeSegment` not injective** (`wxid_a` ≡ `wxid/a`, `segment.js:9-18`). Real `wxid_*` never
  contains `/`; the other consumers (`cache.js` `fileFor` names, `backup.js` `fileSafe` archive
  names) never receive `/` either. The comment at `segment.js:9-11` states the assumption, which is
  what makes it safe. **Agreed.**
- **`policy.save` whole-overwrite** (`index.js` `writePolicy`). The only writer reads the whole
  policy, edits a field, writes it back; there is no partial-write path. **Agreed.**
- **`liveExportRoot()` → `~/Documents/微信 Live/`** (`paths.js:47-58`). Single definition; only
  `export.js`, `export-file.js`, `backup.js` consume it; none re-joins it. **Agreed** — see C9 for
  the copy that promises configurability.
- **Word cloud counts whole repeated messages.** The fact is accepted (see C5): neither failed
  segmentation attempt is in the tree, and the sidecar's docstring is explicit. **The label is
  not** — C5.
- **Backup is explicitly not a WeChat DB restore source.** `SnapshotNotice` is the first child of
  `BackupBody` (`pages/backup/index.js:154`); `SNAPSHOT_WARNING` / `SNAPSHOT_DETAIL` are rendered
  unconditionally; the README has a dedicated section. **Agreed.**
- **`test/live/time-range-probe.mjs` is a cross-timezone oracle spawned by two tests.** Both spawns
  use the current `node` and a pinned path, and compare identical output under `TZ=UTC` and
  `TZ=America/New_York`; the probe writes nothing to the repo. **Agreed.**
- **Render smokes cannot represent hook order or post-mount setState** (`internals.cursor` is reset
  per render; documented in `src/live/state.js`). The classes they miss (block comment before a
  `function`, `setState` in the wrong callback) are guarded at source level
  (`registry-guard.test.js`, `build-guard.test.js`, `resources-hooks.test.js`) or by the real-React
  probes (`sidebar-switch.test.js`, `settings-live.test.js`). **Agreed.**

## Also verified (not in the original accepted list)

- **The `lib/live` ⇄ `src/live` boundary is structural, not just guarded.** I walked the *actual*
  browser graph — `entry.js` **plus every `src/live/pages/*/index.js`**, the modules the build
  script attaches as the virtual `wechat-live:page-components` (a plain `entry.js` walk cannot see
  them, which is why this needed a separate check) — 66 modules. The only `lib/live` modules
  reachable from the browser are `contacts.js`, `footprint.js`, `pages.js`, `reports.js`,
  `resources.js`, `scope-prompt.js`, `sns.js`, `stats.js`, `time-range.js`; **none imports
  `node:*`**. No `src/settings/*` file imports `lib/live/*`. Adding `import 'node:…'` to a shared
  module would be caught, but it is *structurally* impossible without first editing a pure module —
  which is what the brief asked to verify. **Confirmed.**
- **The sidecar dispatch is completely reachable and has no unimplemented entries.** `vyra_live.py`
  `DISPATCH` = 7 tools; every one is reached by Host code (`live_contacts` / `live_media_index` →
  `data.js`; `live_stats` → `analytics-data.js`; `live_reports` → `reports-data.js`;
  `live_footprint` → `footprint-data.js`; `live_sns_*` → `_sns_lazy` → `vyra_sns.py`). The only
  `_not_ready` entry is `live_sns_annual`, which **nothing calls** (grep: zero hits outside
  `vyra_live.py` + `vyra_sidecar.py` + the smoke) — dead but harmless; it is pinned by
  `vyra_live_smoke.py` so it cannot silently rot. `_ACCOUNT_SCOPED` in `vyra_sidecar.py` is applied
  on top of `sidecar.py`'s own `core.set_account`, so account scoping has one authority. Error
  envelopes (`live_fail`) match `envelope.js`'s `isErrorEnvelope` / `parseErrorText` contract — the
  `not_ready` code is even listed in `failure.js:79`. **Accepted.**
- **`npm test` 666/666 and the bundle is current** (re-run: `client.js` 564.3 KiB, `--check` green).

## Restored state

- Mutations applied and restored (each from a `%TEMP%\wl-mut-backup\*` copy, then re-read):
  1. `lib/live/envelope.js` — `isErrorEnvelope → false` (11 tests red across 3 files). **Restored.**
  2. `lib/live/export-file.js` — `exportName(name, now)` → `exportName(name)` and `stamp(now)` →
     `Date.now()` (2 tests red). **Restored.**
  3. `lib/live/chat-ops.js` — `nextVoiceModelAction` renamed to an unused name (1 suite red).
     **Restored.**
- Probes were written inside the plugin dir, run, and **deleted**; the only files they wrote were
  under `%TEMP%`. `%TEMP%\wl-mut-backup` and the `%TEMP%\wl-probe-*` files were removed.
- `git status --porcelain` is **empty** at the end; no backup copy remains in the worktree (the one
  `envelope.js.probe-backup` created by an early harness was removed).
