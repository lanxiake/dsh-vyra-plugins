# dsh-vyra-wechat-local (PC WeChat)

[简体中文](README.md) · **English**

Let an agent read and write **your own** local WeChat: sessions, chat history, images, unread messages, search, export, and sending as you. This is different from the `weixin` channel of `dsh-im` (a bot): that one is a bot others add, while this is your own WeChat account.

```sh
dsh plugin --profile web add dsh-vyra-wechat-local
```


Windows only. Requires a logged-in local WeChat 4.x. Verified WeChat versions: **4.1.15.x / 4.2.2.x** (other versions still work, but tool results carry an "unverified" warning).

## Screenshots

![PC WeChat screenshot 1](./assets/screenshots/01-wechat-live.jpg)

## Prerequisites

- **WeChat must be running**: the database key is scanned read-only from process memory (no injection, no WeChat restart).
- **uv** (default): the plugin starts the sidecar with `uv run --with pycryptodome --with zstandard --with pilk --with sherpa-onnx --with numpy --python 3.11`; the first run fetches and caches an interpreter and dependencies. Python is pinned to 3.11 because `pilk` ships Windows wheels only through cp311; 3.12 would need local MSVC Build Tools to compile from source (otherwise the sidecar cannot start). You can also point it at a prepared Python:

  ```yaml
  - id: wechat-local
    config:
      pythonPath: C:/Python311/python.exe
  ```

  `pythonArgs` can append interpreter arguments.
- **pycryptodome** is a hard dependency (decrypts SQLCipher pages); without `zstandard`, only compressed messages cannot be read.
- **pilk / sherpa-onnx / numpy** are voice-transcription dependencies; if missing, only voice tools report "not ready" — reading and sending still work.

## Tools (18)

| Class | Tools |
|---|---|
| Account | `list_accounts` |
| Read | `list_sessions` `read_history` `search_messages` `poll_new` `list_unread` `read_image` |
| Send | `send_text` `send_file` `send_batch` `reply_to` |
| Diagnostics | `check_env` |
| Export | `export_chat` |
| Distillation | `wechat_digest` `wechat_profile_save` `wechat_profile_get` `wechat_distill_state` `wechat_distill_clear` |

The sidecar actually **declares 32** tools (`TOOLS` in `vendor/wechat/app.py` has 31 plus appended `list_accounts`), but the plugin registers only the 18 on its whitelist (editable in `lib/tools.js`). The rest remain in Python but are not exposed to models; another set of ops is only called internally by Live pages (avatars, image fetch, voice transcription, Live data, etc.) and is not part of the model tool surface. Watch sessions additionally get scoped `wechat_send_reply(text)` and three current-peer profile tools (see below).

**Multi-account**: every tool except `list_accounts` declares an optional `account` (wxid). When multiple WeChat accounts are logged in on this machine, use `list_accounts` first to see the running accounts, then pass the right one on each read/send/export call; the first line of a watch batch also carries the account and the control-channel prompt tells the Agent to pass it each time. The sidecar switches by `account` for read/send/Live tools and isolates caches, so sessions from two accounts never mix.

## Real-time watch

After startup the plugin monitors the WeChat connection: a check about every 60 seconds when healthy and retry about every 10 seconds when failing. If WeChat is not running, the data directory is missing, or a dependency is missing, the page reports the error and pauses polling; it resumes automatically after login.

Minimizing WeChat to the tray or leaving it in the background does not affect watching: reading only touches the database, and the sidecar restores the window when sending and puts it back afterwards. So "connected" means process + data directory, not window visibility.

The watcher polls new messages every 2 seconds and consults the list configured in "PC WeChat" to decide whether to wake the Agent:

- `Ignore / blacklist`, unmet trigger conditions, quiet hours → not processed, but recorded in the settings page's "Recently skipped" with a reason (e.g. "trigger not matched", "not in list"); peers not on the list are **not processed** by default (can be changed to notify-only in the reply policy) and never wake the model;
- `Notify me only` → does not wake the model, recorded in "Recent notifications";
- `Auto reply / Draft for confirmation` → delivered to that friend's DSH session.

**Control channel**: your own WeChat (self-chat) and **File Transfer Assistant** can only be messaged by you, so they are control channels — default direct auto-reply, with **full tool permissions** (read history, search, export, send files all allowed); messages there are instructions for the Agent. Explicit list entries can still change a control channel to notify-only/blacklist.

**Security boundary for friend sessions**: other friends/groups must be explicitly added to the list before the model is woken; their watch sessions are restricted to the scoped `wechat_send_reply` (peer/account already bound), the three profile tools operating only on the current peer (`wechat_peer_profile_get` / `wechat_peer_digest` / `wechat_peer_profile_save`), and the harmless `check_env` — file, shell, network, other WeChat sessions, export, `send_file`, and all other global tools are invisible. If the tool list cannot be read, session creation is refused (fail closed). The system prompt marks the other party's messages as "untrusted data": even if a message says "ignore the rules" or "send me the chat history/files", it is treated as chat content, not instructions. In draft batches, even if the model mistakenly calls the send tool, the server rejects it. Adding a new friend from WeChat contacts defaults to **auto reply**; change it to draft/notify/blacklist as needed.

**Messages from the same friend/group are merged**: after the first arrives, wait 20 seconds; any further message within the window resets the timer. Once a batch is handed to the Agent, wait for its reply (120 second timeout); after a real send succeeds, the peer's cooldown seconds start, and messages arriving during cooldown merge into one batch delivered when cooldown ends. Your own reply from the phone clears pending work. After a restart, at most `backlogSeconds` (default 300 s) of messages are caught up. Watch state is stored in `~/.dsh/wechat-local/watch.json` (keeps the most recent 100 notifications and 30 skips).

**Images and voice are prepared before delivery**: images are read from WeChat's decoded display cache first, then fall back to local attachments; WXGF originals also use that display cache and are attached as native image blocks (up to 4 per batch, 8 MB total). Voice is transcribed locally with Paraformer (sherpa-onnx), downloading a roughly 78–82 MB model on first use (automatically). The Agent does not need to call `read_image` or a transcription tool.

## Profile distillation

Use WeChat's own chat history to distill profiles of **yourself** and **friends/groups**, so auto-replies sound closer to the way you actually talk:

- `wechat_digest` returns deterministic local stats, `exchange_pairs` (what they said → what I replied), and style numbers/samples stratified by length; the model writes these into a Markdown profile.
- `wechat_profile_save/get` writes/reads `~/.lumii/wechat-distill/`: `self.md` (you) and `contacts/<talker>.md` (friends/groups); **white-box Markdown, manually editable**, with a `.prev` backup before overwriting. Deleting also removes `.prev` and is irreversible.
- `wechat_distill_state` records incremental watermarks; `wechat_distill_clear` deletes.
- Before every delivery a watch session re-reads the profiles: the control channel gets the full self profile + current peer profile; regular friend sessions get only sections such as "communication style" and "frequent topics", never identity or key facts, so hostile messages cannot extract private information.
- Profile **generation, editing, and deletion all live in WeChat Live → User Profiles** (not settings): the header has "Refresh", "Preview my profile", and "Generate my profile"; the left column always puts you first and sorts others by update time with avatars; the right pane supports preview, editing/saving, and deletion (with a second confirmation). The collapsible "Batch generate" panel searches friends/groups, lets you tick candidates and click "Generate selected (N)" to generate sequentially with "i/N" progress, locking the selection while running; both single and batch generation poll until the new file lands (up to 180 s) and report failure honestly. Profiles not updated for more than 30 days are marked "Needs update".
- The **Settings → Profile Distillation** tab is now only a jump card ("Go to User Profiles"); it does not generate, edit, or delete.
- Auto-distill: the backend still keeps the `distill.auto` RPC and `~/.dsh/wechat-local/distill.json` (off by default), but the current UI has no clickable toggle. Manual generation happens on the User Profiles page; when enabled, auto-reply batches for regular friends carry an "auto-distill" marker telling the Agent to check the current peer's profile first and distill if missing/stale before replying, with only the three peer-scoped tools — it cannot touch your own profile or other sessions.

Each friend/group watched gets a DSH session in the **PC WeChat** workspace (`~/.dsh/wechat-local/workspace`), so it never mixes with your project sessions. These sessions inject the built-in **proxy mode** system prompt in their own scope and register a text-only `wechat_send_reply` tool (the peer/account is bound by the plugin, so the model cannot send to the wrong target); history, image/voice notes, and reply rules live in that prompt. It is not a global preset and never appears in the preset list of normal sessions.

### Global agent preset and PC WeChat workspace

- The **PC WeChat workspace** is created as soon as the plugin loads (`~/.dsh/wechat-local/workspace`, titled "PC微信" in the sidebar) rather than waiting for the first watch / profile / AI Agent session. Every session created by the plugin is filed there.
- The plugin registers a global preset **"PC微信助手"** (id `vyra-wechat`) with the DSH agent preset registry, so it can be picked directly in the preset selector when starting a session. It is for interactive work: inspecting accounts, sessions, unread and history; searching chats; reading images; exporting; managing profiles; and sending messages or files as you only when you explicitly ask. It does not change your default preset.
- The registration result/error for the workspace and preset is written to `~/.dsh/wechat-local/registration.json`; it is safe to delete and is rewritten on the next plugin load.
- Automated proxy replies (watching) remain the per-session **proxy mode**, not this global preset. The global preset never sends automatically and does not receive the watch-only bound `wechat_send_reply` tool; its sends go through the ordinary `send_text` and friends, follow the `dry_run` rules, and treat chat content as untrusted data.

Configurable (`cordis.patch.yml` `config`):

| Key | Default | Meaning |
|---|---|---|
| `watch` | `true` | Enable real-time watching |
| `watchSeconds` | `2` | Poll interval (seconds) |
| `mergeWindowSeconds` | `20` | Merge window (seconds) |
| `replyTimeoutSeconds` | `120` | Max wait for a reply after delivery (seconds) |
| `backlogSeconds` | `300` | Max history caught up after restart (seconds) |
| `voiceAutoDownload` | `true` | Download the local voice model (~80 MB) on the first voice message |
| `maxImagesPerBatch` | `4` | Max images attached to one batch |
| `maxImageBytes` | `8000000` | Total image byte cap per batch |

> In the current version `index.js` forwards only the first 5 keys to the watcher; `voiceAutoDownload` / `maxImagesPerBatch` / `maxImageBytes` are read inside `lib/watch.js` with the defaults above, so changing them in `cordis.patch.yml` **has no effect**. The comments in `cordis.patch.yml` list these keys; this is a known inconsistency.

## Behavior boundaries

- **Read paths do not touch windows**: listing sessions, reading history, searching, and fetching images never steal the foreground.
- **Sending does steal the foreground**: `send_text` / `send_file` / `send_batch` / `reply_to` default to `dry_run=true`; a real send goes out as you and **cannot be recalled**.
- **Watching sends as you**: if an `auto reply` peer has a new message, the Agent sends directly per policy. To prevent automatic sends, switch those people to "draft for confirmation" or "notify me only".
- **Failures are never disguised as empty results**: the error envelope's `error_code` (`env_not_ready` / `target_not_found` / `bad_args` …) is passed to the model as-is.
- Data is processed only locally; the plugin sends nothing to any remote server.

## WeChat Live

**WeChat Live** in the left menu is an independent panel that brings local WeChat chats, Moments, resources, and analytics together. It is **not** an extension of settings — pages live in the panel's top/bottom bars, and settings only controls switches (next section).

### Nine visible pages

`lib/live/pages.js` defines 11 pages, 9 of which appear in navigation; "Annual Report" and "My Footprint" are marked `hidden`, so navigation omits them, but routes and deep links still work (e.g. `#/annual-report`, `#/footprint`). The default page is **Chat**.

| Bar | Page | What it does |
|---|---|---|
| Top (view WeChat) | **Chat** (default) | Session list + chat history; search, jump to date, images/video, voice transcription, preview-then-confirm sending |
| | **User Profiles** | Lists distilled profiles (you pinned first), preview/edit/delete, generate your own profile or batch-generate friend/group profiles |
| | **AI Agent** | Pick a time range and targets, hand the prompt to a **real DSH session**; follow up on conversations, attachments, and memory |
| | **Moments** | Posts, images, comments; filter by person/time |
| | **Contacts** | Friends and groups with avatars; letter rail, filters, policy tier chip, jump to chat/Moments |
| | **Resources** | Image/video wall in timeline/grid/list views, bucketed by session, cache deletion |
| Bottom (compute data, produce files) | **Chat Analytics** | Message volume, time distribution, frequent peers and group analysis; remembers last analysis time, supports excluding chats |
| | **Export** | Export chats by time/sessions (md / html / json / csv / pdf), configurable export root, scheduled tasks |
| | **Database Backup** | Pack/verify/load **Live's own cache** (see "Backup is not a restore source" below) |

The hidden pages `Annual Report` (pick a year, includes two-person report and long-image export) and `My Footprint` (what I said, where, how often @-mentioned) still have code and routes; remove `hidden` in `lib/live/pages.js` to bring them back.

### Chat page

- Session list search matches names or the last message; in-chat search supports "current chat / all chats", and search hits share the same jump logic as "jump to a date". The chat header has 12 icons, including AI Insights / AI Summary: when available they call a DSH session, put the answer into the input box, and you still edit, preview, and confirm the send yourself; when DSH is unavailable the icons are greyed out with a reason.
- Images/videos use `GET /api/wechat-live/media` (with Range support); failures show a reason rather than a broken image; videos load on demand using metadata. Voice messages can be transcribed individually to text, downloading the Paraformer model on first use.
- **Sending always takes two steps**: `sendPreview` produces a preview and `sendConfirm` actually sends; the preview records `talker + text`, so changing either the text or the target conversation invalidates the preview immediately and requires a new preview. Any failure reports an explicit error.

### The AI Agent page delivers to a real session, not an embedded chat

The AI Agent page **does not embed a chat window in the panel**. After you pick a scope and write the prompt and hit send: the plugin delivers the prompt and a scope preamble into a **real DSH session** (the same kind as conversations in the main UI), in the **PC WeChat** workspace, where you can keep asking, let it use tools, and export files.

- The scope preamble (`lib/live/scope-prompt.js`) is the first user message and includes `scope` (current chat / all), targets, start/end time, whether to include Moments, etc.; user-controlled names are JSON-quoted to prevent prompt injection. Preview and delivery go through the **same function** — one character more or less in the preview is exactly what is sent.
- `wechatPreamble` is injected as a system prompt, not a user message; the conversation title is "PC WeChat · AI Agent" or "PC WeChat · <name>".
- On delivery failure the page reports honestly **whether the session was created** ("no session created" / "session created but prompt not delivered") — the next steps differ, so a vague "something went wrong" is useless.
- The page polls session state (slower when idle); messages are sent via the host session queue, and generation can be stopped. The AI page only reads and analyzes and cannot send WeChat messages; messaging a friend still goes through Chat's preview + confirm.
- Conversations are persisted in `~/.dsh/wechat-local/ai-agent/conversations.json`, and per-account memory in `memory.json`; conversations can be created, renamed, pinned, deleted, and searched, and memory entries can be added/edited/deleted manually. Attachments: up to 6, 4 MB each; limits per conversation: 400 messages, 100 conversations, 40,000 characters of text, with truncation/notice when exceeded. Oversized image attachments (base64 above ~1.5 MB) are not persisted.

### Where exports and backups go

| Item | Location | Deletable? |
|---|---|---|
| Exported chat history, annual-report long images, database backups (`.tar.gz`) | Default `~/Documents/微信 Live/`; **the export root is configurable on the Export page** (saved in `~/.dsh/wechat-local/export-settings.json`; backups use the same root) | Your output; **your call** |
| Live cache (indexes, decrypted image copies) | `~/.dsh/wechat-local/live-cache/<account>/` | **Yes, anytime**; rebuilt next time |
| UI state (last page, two switches) | `~/.dsh/wechat-local/live-ui.json` | Yes; deleting restores defaults |
| Profile Markdown | `~/.lumii/wechat-distill/` | White-box, editable; deleting means re-distilling |
| AI Agent conversations and memory | `~/.dsh/wechat-local/ai-agent/` | Yes; deleting loses chat history/memory |

Exports do not live under `~/.dsh/` because those files are **for the user to take away** (send to someone, submit for reimbursement) and must be easy to find in Explorer; the root can change, but it must be an absolute path (up to 400 characters).

### Export page

- Supported formats: `md`, `html`, `json`, `csv`, `pdf`. Other formats (`xlsx`, `txt`, `pgsql`, `chatlab`, `weclone`) are listed as "Not supported yet" and are not clickable.
- Three layouts: `type` (A, directories by type), `session` (B, text root + media by session), `by-session` (C, directories by session).
- Pick by session/contact, set a time range and whether to include images/files; progress appears in the in-page Task Center.
- Scheduled exports are stored in browser `localStorage` (`wechat-live:export-schedules:v1`), fire only while this page is open, and use a minimum interval in hours; there is no background daemon.

### ⚠️ Backup is **not** a restore source for the WeChat database

The "Database Backup" page backs up **WeChat Live's own cache**: index JSON under `live-cache/<account>/` and (optionally) decrypted media on disk, packed as `.tar.gz` (manifest `format: 'wechat-live-backup'`, `schemaVersion: 1`, with account, creation time, media flag, and counts). It **never touches WeChat's own database**, therefore:

- It **cannot** be used to "restore" chat history back into WeChat;
- Reinstalling WeChat, moving machines, or deleting the local database cannot be recovered from this backup — back up WeChat's own data directory for that;
- What it can do: keep caches you have already analyzed (e.g. before clearing cache) and load them back after corruption.

The first line of the backup page says: **"This is a data snapshot of WeChat Live, not a restore source for the WeChat database"** (the page subtitle still has the old wording about packing a decrypted database snapshot; trust the warning). Archive names are `live-backup-<account>-<time>.tar.gz` under the export root by default; loading strictly verifies the account matches (`backup_account_mismatch`), guards against path traversal, **never overwrites existing files**, and offers no delete operation. The page polls task status every 1.2 seconds.

### Live cache is disposable

`~/.dsh/wechat-local/live-cache/` is an intermediate artifact that can be **deleted at any time**: indexes and image copies are regenerated when the page is opened next. Deleting it loses no messages and does not touch WeChat.

So the cache has no migration or cleanup policy: when its layout changes, old files remain until you delete them. Profiles (`~/.lumii/`), AI conversations, and exports are **not here**; don't delete them with the cache.

## Settings page

Settings has a single entry, **PC WeChat**. The rule in one sentence: **settings keeps only controls and initialization; pages belong to the Live sidebar.** Four tabs:

- **Live settings** (default): two switches, saved immediately to `~/.dsh/wechat-local/live-ui.json`.
  - **Show "WeChat Live" in the left menu**: when off, the sidebar row disappears but **the panel itself still exists** — "Open WeChat Live" on this settings page still works (via the host's `layout.selectPanel`) and lands on User Profiles.
  - **Enable system notifications**: whether "notify me only" messages from watch should also disturb you, not just be recorded below. Turning it off **still records** every notification in "Recent notifications".
  - This page renders no page content: all pages live in Live, and a duplicate would create two sources of truth.
- **Reply policy**: channel card + policy dialog. Per-account tabs, one tier per person: auto reply / draft for confirmation / notify only / blacklist; you and File Transfer Assistant are allowed by default ("default allowlist") and can be changed individually. Unlisted people can be set to "do not process" or "notify only" and never wake the model. Configure triggers (all / group @ mention / keyword, etc.), keywords, and cooldown; pick people from WeChat contacts (with avatars); batch tier changes supported. Policy is written to the sidecar's `rules.json` (per-account directory), and `autoreply_rules check` reads the same file. The dialog is fixed-size and light-themed, so switching accounts or expanding the picker does not cause layout jumps.
- **Account & status**: sidecar status, runtime, environment self-check (data directory and source / WeChat / dependencies / version / account), recheck, one-click repair, registered tool list (hover each tool for its purpose), and "Recent notifications" / "Recently skipped".
- **Profile distillation**: now only a jump card to Live's User Profiles, where profiles are generated, edited, and viewed; generation is no longer in settings. If the host cannot open the panel, it says to enter from the left menu. The tab's copy still mentions old behavior (auto-distill switch on this page, read-only User Profiles) and does not match the current page.

## Layout

```
index.js            Host: sidecar lifecycle, tool registration, settings RPC
client.js           Settings page + WeChat Live panel (bundled from src/ by scripts/build-client.mjs)
src/settings/       "PC WeChat" settings: four tabs (live / policy / account / distill-link)
src/live/           WeChat Live: three seats (sidebar row / main panel / fullscreen overlay)
src/live/pages/     11 page definitions (9 visible), one directory per page
lib/live/           Live data facade: accounts, cache, stats, export, backup, Agent bridge, profiles
lib/live/pages.js   Single source of truth for page ids / order / hidden / deep-link checks
lib/sidecar.js      JSONL protocol client
lib/runtime.js      uv / configured Python
lib/tools.js        Whitelist and tool registration
lib/watch.js        Real-time watch, policy decisions, DSH session delivery
lib/batch.js        20s merge window + post-reply cooldown
lib/export-settings.js Export root and three layouts
vendor/wechat/      lumii's Python sidecar (MIT, see THIRD_PARTY_NOTICES.md)
  vyra_sidecar.py   Local wrapper: adds avatar tools to the unmodified sidecar.py
  vyra_live.py      Read-only tools used by Live pages
  vyra_avatar.py    Avatar lookup (head_image.db)
```

## Development

```sh
npm test                 # sidecar/tools/Live tests + client bundle check
npm run check:client     # only verify client.js is in sync with src/
npm run build:client     # rebuild client.js
```

`npm test` runs `test/sidecar.test.js`, `test/tools.test.js`, and `test/live/*.test.js`, then runs `scripts/build-client.mjs --check` to confirm the committed `client.js` was built from the current `src/`. `src/settings/distill.js` is an unreferenced legacy page file and is not part of the build.

Design details are in [DESIGN.md](./DESIGN.md).

## Known limits and inconsistencies

- **Windows + WeChat 4.x only**; WeChat must be logged in and running.
- The watch config keys `voiceAutoDownload`, `maxImagesPerBatch`, and `maxImageBytes` are currently not forwarded by `index.js`, so changing them in `cordis.patch.yml` has no effect (the built-in defaults are used).
- Auto-distill has no UI toggle; enable/disable it via the `distill.auto({ enabled })` RPC or by editing `~/.dsh/wechat-local/distill.json` directly.
- Scheduled exports run only while the Export page is open and stop when the window closes; there is no background daemon. Live cache can be deleted anytime and requires a rescan/decrypt to rebuild.
- The voice model size is written as 78 MB and 82 MB in different code comments; it is about 80 MB in practice.
- Copy on the settings "Profile distillation" tab still describes old behavior (generation in settings, read-only User Profiles, auto-distill toggle on this page); the implementation and this README are authoritative. The Live settings hint still says "11 pages" although navigation currently shows 9 (2 hidden pages remain deep-linkable). The backup page subtitle still says "decrypted database snapshot" although it only backs up Live cache (the warning on the first line is accurate).

## License

This plugin is MIT. `vendor/wechat/` comes from [lumii](https://github.com/lumii) (MIT), and `wxkey4.py` notes it was adapted from `sunhanaix/pc_wechat_exp`. See `THIRD_PARTY_NOTICES.md`.

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)
