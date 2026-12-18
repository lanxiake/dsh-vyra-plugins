# @weibaohui/dsh-sync

[![DSH plugin](https://img.shields.io/badge/dsh-plugin-green)](https://github.com/topics/dsh-plugin)
[![npm version](https://img.shields.io/npm/v/@weibaohui/dsh-sync)](https://www.npmjs.com/package/@weibaohui/dsh-sync)

**Multi-machine sync plugin**: keep dsh on several machines in step through one private Git repository (GitCode / GitHub / GitLab / Gitee / self-hosted, since 0.4.5) — skills, sessions, settings, and plugin manifests can all be synced. GitCode and Gitee (since 0.4.12) get the full "branch → PR → merge" semantics; GitHub / GitLab / self-hosted hosts get the branch-only fallback. Besides Git, it also supports **WebDAV** and **local folder** as pure backup protocols, each with its own tab and switch.

![Multi-machine sync: repository configuration, sync switches, and conflict handling](https://cdn.jsdelivr.net/gh/weibaohui/dsh-sync@main/docs/demo.gif)

[简体中文](README.md) · **English**

## Core features

- **Multi-protocol backup, one tab and one switch per protocol**:
  - **Git repository** (on by default): on GitCode / Gitee this is the full branch → PR → merge sync semantics with surfaced conflicts and AI semantic merging; GitHub / GitLab / self-hosted hosts use the "branch-only" fallback (no PR; entry points return explicit errors)
  - **WebDAV** (off by default): just fill in URL / username / password / subdirectory; works with any standard WebDAV service such as Jianguoyun, Nextcloud, or Alist; each sync uploads incrementally from a sha1 manifest (only changed files, deletions propagate)
  - **Local folder** (off by default): just pick a directory (`~` supported); each sync atomically mirrors the whole directory (tmp-swap, so an interruption never leaves a half-written backup)
  - Disabled protocols show only their switch; once enabled, address settings and "Test connection" appear
  - Pure backup protocols use exactly the same content and layout as Git's backup strategy: `backup/<instanceId>/…`, never read back to overwrite local files; a failure in one protocol does not affect the others
- **Four kinds of content, each with its own switch and strategy**:
  - Skills (on by default, strategy=union): covers the three roots `~/.dsh/skills`, `~/.agents/skills`, `~/agents/skills`, plus the single file `~/.agents/.skill-lock.json`; additions from either side are kept, and changes from both sides go to AI semantic merging (the two roots under `~/.agents` dereference symlinks into real files)
  - Sessions (off by default, strategy=backup): written to `backup/<instanceId>/`, independent per machine in the cloud, local sessions are never overwritten
  - Settings `settings.yaml` (on by default, strategy=backup): machine-specific config does not conflict; to share keys use "AI smart align" to merge key by key
  - Plugin manifests (on by default, strategy=backup): bundle/dependency manifests on each machine never overwrite each other (cross-machine whole-file overwrites once caused the host to crash-loop)
  - Four strategies: **backup** (independent per machine, never overwritten) / **union** (keep additions, per-file three-way merge, conflicts go to AI) / **remote wins** (local read-only mirror, deleting remotely also deletes locally) / **local wins** (push only, never pull)
- **Snapshots: local first, cloud via any protocol, uploaded only when ticked**
  - "Snapshot now" stores locally by default (`$DSH_HOME/dsh-sync/snapshots/`, default `~/.dsh/dsh-sync/snapshots/`, rolling 30 copies, pruned copies are really deleted and freed); tick "Upload to cloud" to also write to **every enabled cloud protocol** (git → `backup/<instanceId>/snapshots/`, same layout for WebDAV / local folder), permanently archived
  - The first sync each day automatically takes a local snapshot; scope = settings + plugin manifests (optionally including skills), never sessions (the big volume)
  - One-click restore: local snapshots restore directly; if local is missing, fall back in order **git → WebDAV → local folder**; before restoring, the current state is snapshotted again (`pre-restore-*`)
- **Branch → PR → merge**: each machine's changes are submitted as a PR; conflicts are surfaced as a PR waiting to be merged, never silently overwritten
- **Automatic backfill before sync**: before each push, new remote content that the local machine has not touched is pulled back first, so local snapshots do not accidentally delete new skills/config pushed by other machines
- **AI smart align**: click "AI smart align" to backfill new remote content first, then let AI semantically merge files changed on both sides (local files are backed up automatically first); the system pushes automatically after merging
- **AI one-click conflict resolution**: when a conflict appears, an "AI resolve conflict" button shows up in the settings page; clicking it fetches the conflict branch and main to build a conflict working tree, AI resolves the conflict only locally, and pushing and merging the PR are done automatically by the system
- **Browse remote backups**: click "Browse remote" to view the full directory tree of the cloud repository; it automatically detects each machine's backup under `backup/<instanceId>/` and marks the local one; select files in the tree and "Preview pull" returns a safety verdict (what can be pulled, what is blocked and why), and only after confirming is anything written locally — a `pre-remote-pull` safety snapshot is taken first
  - Cross-machine safety warnings (do not block pulling): pulling another machine's **plugin manifests** (when present locally) and **settings.yaml** across machines shows a ⚠ warning (overwriting machine-specific config may crash the host), but lets the user decide whether to pull; **skill files** can be pulled across machines safely; pulling the local machine's own backup shows no warning (restore semantics)
  - Browsing is read-only: remote main is fetched into a private ref (`refs/dshsync/browse`, **force-updated** — that ref is often behind remote main, see 0.4.7); it does not touch the working tree or branches and does not race with the sync loop (a fetch with a destination refspec does write `FETCH_HEAD`, which is the same branch tip the sync loop fetches itself)
- **Security (multi-provider since 0.4.5)**: four providers GitCode (default) / GitHub / GitLab / Gitee; on save the plugin calls the provider's REST API by host to determine whether the repository is private, and **public repositories are always refused**; for self-hosted/unknown hosts privacy **cannot be verified**, so the user must explicitly confirm in a risk dialog before saving (see "Provider support and leakage risk"); the access token is write-only and never echoed
- **Credentials never leave the host**: prompts for AI agents (conflict handling / smart align / remote align) **contain no access token** — every credential-requiring step (git push, PR query/merge) is done by the plugin host, so the token is never sent to the model service with prompts (fixed in 0.4.1). Git child processes also no longer carry the token in argv (argv is visible to `ps` system-wide); it is injected through the `GIT_ASKPASS` environment variable instead (0.4.1); when `conflictMode=manual`, all AI entry points (auto triggers and manual buttons) are disabled; only `ai` enables them
- **Residual risk notice**: "smart align" essentially hands the content of files to be merged to a model for semantic judgment — if `settings.yaml` or similar files contain other secrets (such as model apiKeys), those values still enter the model context (this is inherent to semantic merging and cannot be removed while keeping the feature); if that concerns you, set `conflictMode` to `manual` or turn off the corresponding sync switches
- **Pull safety**: pull only writes back remote changes the local machine has not touched; locally modified content is never overwritten

## Installation

```bash
dsh plugin --profile web add @weibaohui/dsh-sync -w
```

Restart `dsh web` after installing and it takes effect.

## Local packaging and build

This repository is a release snapshot: the root directory runs as-is (`src/index.js` + `client/bundle.js` + `cordis.patch.yml`), and **the root has no `scripts` or `test/` directory**, so do not run npm build or test scripts from the root.

- The upstream development tree lives in `source/`: it contains `source/src`, `source/client`, `source/scripts/build-client.mjs`, and `source/package.json`.
- Rebuild the client bundle: `node source/scripts/build-client.mjs` (generates `source/client/bundle.js` from `source/client/index.js`, no extra dependencies needed); to update the root release snapshot, copy the output to `client/bundle.js` or edit root `client/` directly.
- `npm run check` in `source/package.json` works as-is; the `test/` directory referenced by `npm test` and the full test suite required by `prepublishOnly` are not included in this snapshot (upstream 0.4.12 records 94 offline tests).
- `npm pack` contents follow `package.json`'s `files`: `src`, `client`, `assets`, `cordis.patch.yml`, `README.en.md`; npm also automatically includes `package.json`, `README.md`, and `LICENSE`.

### 1. Install into a local profile for verification

The Desktop profile is named `desktop`; **fully quit Desktop first** (the profile's `package.json` is file-locked):

```bash
dsh plugin --profile desktop add file:C:\path\to\weibaohui-dsh-sync-<version>.tgz
# or install the published version from npm: dsh plugin --profile desktop add @weibaohui/dsh-sync -w
# regular web profile: dsh plugin --profile web add @weibaohui/dsh-sync -w
```

Restart after installing and it takes effect. This snapshot does not include the upstream `.repro/` end-to-end harness; for real-machine verification, install into a test profile and use the settings page.

### 2. No "edit then reinstall" during development

Replace the installed copy in the profile with a **junction** pointing to the source directory (on Windows this needs Developer Mode or Administrator):
after that, edit `src/index.js` → restart dsh; edit `client/index.js` → regenerate `client/bundle.js` (in the upstream tree: `cd source && npm run build:client`; in this snapshot: `node source/scripts/build-client.mjs` then copy) → refresh the page:

```powershell
$dst = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\@weibaohui\dsh-sync"
Rename-Item $dst "$dst.bak"
New-Item -ItemType Junction -Path $dst -Target "D:\GfKaifaApplication\dsh-sync"
```

Rollback: delete the junction and rename `dsh-sync.bak` back.

### 3. Verification and troubleshooting

- After saving in the settings page, `persist.fileOk` in `GET /dsh-sync/api/status` should be `true`, and `$DSH_HOME/dsh-sync/settings.json` (default `~/.dsh/dsh-sync/settings.json`) should appear; values should survive a dsh restart.
- `GET /dsh-sync/api/diag` shows `schemaKind` / `descriptorVisible` / `lastPersist`: when the host write-back fails, `persist.hostOk=false` and the UI shows "saved locally".
- Runtime requires `node >= 22.5` and `dsh >= 0.1.7-rc.2`; the Git protocol also needs a working `git` executable (use `gitBinary` to point at a path).

## Usage

1. Create a **private** repository on GitCode (default) / Gitee / GitHub / GitLab / a self-hosted host (the plugin does not create it); choose GitCode or Gitee if you need the PR flow
2. Open the Web UI → **Settings → dsh-sync → Git tab**, first pick a provider in the "Repository provider" button group (GitCode by default; switching only changes the URL prefix and keeps the owner/repo already entered), then fill in the repository URL and access token and save
3. Toggle the four sync groups and their strategies as needed
4. On each change, a sync operation pushes local changes as a PR (GitCode / Gitee) or a branch (GitHub / GitLab / self-hosted); machines stay in step
5. Day to day, click "AI smart align" to let AI backfill new remote content and semantically merge both sides; when a conflict appears, the settings page shows an "AI resolve conflict" button — one click
6. To restore individual files from another machine, click "Browse remote" → select files in the remote tree → confirm the safety verdict in "Preview pull" → "Apply" writes them locally (a safety snapshot is taken automatically)

## Configuration and HTTP API

### Configuration keys

Install-time seeds come from the profile's `cordis.patch.yml` (the `sync` field of the `id: dsh-sync` row); saving from the settings page writes both to the host settings document and to the self-managed file `$DSH_HOME/dsh-sync/settings.json` (`0600`, default `~/.dsh/dsh-sync/settings.json`).

| Key | Default | Description |
| :--- | :--- | :--- |
| `repoUrl` | `''` | Git repository URL (required for the Git protocol) |
| `branch` | `main` | Target sync branch |
| `gitBinary` | `git` | Path or name of the git executable |
| `token` | `''` | Repository access token, write-only; `null` or `''` clears it |
| `autoSync` | `true` | Enable automatic sync (interval + optional startup) |
| `syncOnStartup` | `false` | Run one sync at startup (requires `autoSync`) |
| `intervalMinutes` | `30` | Automatic sync interval in minutes; effective minimum is 5 minutes |
| `conflictMode` | `ai` | `ai`: enables AI conflict handling/align and auto-align when 1–50 files changed on both sides; `manual`: disables all AI entry points |
| `syncSkills` | `true` | Sync the skills group |
| `syncSessions` | `false` | Sync the sessions group |
| `syncSettings` | `true` | Sync the settings group (whole `settings.yaml`) |
| `syncPlugins` | `true` | Sync the plugin manifest group (`profiles/`) |
| `skillsStrategy` | `union` | Skills group strategy: `backup` / `union` / `remote` / `local` |
| `sessionsStrategy` | `backup` | Sessions group strategy (semantics above) |
| `settingsStrategy` | `backup` | Settings group strategy |
| `pluginsStrategy` | `backup` | Plugin manifest group strategy |
| `snapshotSkills` | `false` | Whether snapshots include skills (by default only settings + plugin manifests) |
| `snapshotAuto` | `true` | Take a local snapshot automatically on the first sync each day |
| `snapshotLocalKeep` | `30` | Number of local snapshots kept in rotation |
| `gitEnabled` | `true` | Enable the Git protocol |
| `webdavEnabled` | `false` | Enable WebDAV backup |
| `webdavUrl` | `''` | WebDAV URL (empty string allowed to clear) |
| `webdavUsername` | `''` | WebDAV username |
| `webdavPassword` | `''` | WebDAV password, never echoed; `null` clears, `''` keeps the current value |
| `webdavDir` | `dsh-sync` | Subdirectory for backups on WebDAV (relative to the DAV root; created segment by segment on first backup if missing) |
| `localEnabled` | `false` | Enable local folder backup |
| `localDir` | `''` | Local backup directory (`~` supported) |

On-disk paths: shadow repository at `$DSH_HOME/dsh-sync/repo`, snapshots at `$DSH_HOME/dsh-sync/snapshots/`, settings file at `$DSH_HOME/dsh-sync/settings.json` (default `~/.dsh/...`).

`PUT /dsh-sync/api/settings` semantics: non-empty string = write; `null` = explicit clear (removed from all three layers and recorded as a tombstone so the config layer cannot resurrect it after restart); `''` = keep unchanged, but recorded in `ignored` (`webdavUrl` / `webdavUsername` / `webdavDir` / `localDir` are exceptions and accept empty strings); for `token`, both `null` and `''` clear; for `webdavPassword`, only `null` clears and `''` keeps. The response returns `settings` (redacted), `hasToken`, `persist`, `applied`, `cleared`, `ignored`.

### HTTP API

The host registers the `/dsh-sync/api` prefix through `ctx.webServer.register`; requests pass through the host's `ctx.connection.requestRejection` check; the client derives the API base from `document.baseURI`, so subpath reverse-proxy deployments are supported. Job endpoints start with `POST` and poll status/output with `GET ?id=`.

| Method and path | Purpose |
| :--- | :--- |
| `GET /dsh-sync/api/status` | Sync status, switches, strategies, protocol states, persistence, and pending conflicts |
| `POST /dsh-sync/api/sync` | Run one sync now |
| `GET /dsh-sync/api/diag` | Host settings channel and persistence diagnostics |
| `PUT /dsh-sync/api/settings` | Save/clear settings (includes private-repo check and `allowUnverifiedRepo` confirmation) |
| `POST /dsh-sync/api/protocol/test` | Test Git / WebDAV / local folder connectivity |
| `POST /dsh-sync/api/conflict/run`, `GET ?id=` | Start / query the AI conflict-resolution job |
| `POST /dsh-sync/api/align/run`, `GET ?id=` | Start / query the AI smart-align job |
| `POST /dsh-sync/api/prune-branches` | Clean up merged leftover `sync/*` branches |
| `POST /dsh-sync/api/snapshot/run` | Take a snapshot (optionally upload to cloud) |
| `GET /dsh-sync/api/snapshot/list` | List local and cloud snapshots |
| `POST /dsh-sync/api/snapshot/restore` | Restore a snapshot (takes a `pre-restore-*` snapshot first) |
| `GET /dsh-sync/api/remote/browse` | List remote instances and the root tree |
| `GET /dsh-sync/api/remote/tree?path=` | Browse remote subdirectories (read-only) |
| `POST /dsh-sync/api/remote/pull` | Preview a plan / apply selective pull |
| `POST /dsh-sync/api/remote/align`, `GET ?id=` | Start / query the remote-file AI align job |
| `GET /dsh-sync/api/remote/preview?path=` | Preview a remote text file (64 KB limit) |

## Windows users: path conversion

In Git Bash on Windows, the MSYS2 runtime performs POSIX→Windows path conversion on **arguments passed to native `.exe` programs**.
If a path contains a **directory name with a dot** (such as `C:\Users\x\.dsh\dsh-sync\repo`), the dot is treated as a path separator,
the path is rewritten to `C:\Users\x\dsh\dsh-sync\repo` (dot gone, one extra level), and git runs in a nonexistent directory and reports `fetch failed`.

This is existing Git for Windows behavior, classified as wontfix upstream ([git-for-windows#685](https://github.com/git-for-windows/git/issues/685)).
Since 0.4.2 the plugin applies two layers of protection:

- **Host side**: on Windows, git child processes automatically get `MSYS_NO_PATHCONV=1` and `MSYS2_ARG_CONV_EXCL='*'` (for that child process only; never written to the global environment)
- **AI side**: all three AI prompts carry a Windows preflight — determine the platform, self-check whether the path was rewritten, prefix every git command with the switches,
  and confirm the directory is actually reachable with `git -C <shadow repo> rev-parse --show-toplevel` before acting; stop and report if verification fails

> ⚠️ **Do not** put `MSYS_NO_PATHCONV=1` into `.bashrc` or the global environment — a global setting affects other programs,
> and Git for Windows explicitly warns about this ([build-extra#376](https://github.com/git-for-windows/build-extra/issues/376)).
> Use it only temporarily in your own terminal, prefixed to each command.

## Settings persistence and troubleshooting (0.4.3)

After clicking "Save", settings are written to **two places**; either one succeeding is enough to survive a restart:

1. **Host settings document** (the profile's `cordis.patch.yml`) — written back by dsh's settings/config-editor service; when it succeeds it matches the host settings page exactly;
2. **Self-managed file** `$DSH_HOME/dsh-sync/settings.json` (default `~/.dsh/dsh-sync/settings.json`, `0600`, local only) — does not depend on the host settings channel; written as soon as you save.

Merge precedence after restart: **built-in defaults < plugin config.sync < host document < self-managed file < in-memory overrides for this run**.
If the host channel was confirmed to have been written during this run (document mtime updated), the host document wins; otherwise the self-managed file wins — precisely so settings survive a restart when the host write-back fails (see below).

- When the host write-back fails (host log shows `No configurable plugin entry "dsh-sync"` or `Plugin entry "dsh-sync" is no longer configurable`), settings are **still** written to the self-managed file, and the UI shows
  "settings saved locally (host settings write-back failed; still effective after restart)" instead of silently succeeding.
- `Config` is never `undefined`: when schemastery is unavailable (versions < 3.18.4 lack `.volatile()`), a self-built Config is used, and the host still recognizes the plugin's settings and projects fields.
  schemastery loading is hardened: every candidate is checked for `.volatile()`, falling back only when all fail, and a warning line is **always** printed.
- **Diagnostic endpoints**: `GET /dsh-sync/api/diag` returns `schemaKind` / `schemasterySource` / `schemasteryError` / `descriptorVisible` / `documentPath` / `lastPersist` / `settingsFile` / `fileSettingsKeys` and more;
  the `persist` field of `GET /dsh-sync/api/status` gives `fileOk` / `fileError` / `hostOk` / `hostError`.
- token / webdavPassword are stored in the self-managed file in plaintext, local only, `0600`, **never echoed** (same as in the host document); `token` clears on `null` or `''`, `webdavPassword` clears on `null` (`''` keeps the current value).
- When uninstalling or moving machines it is safe to delete `$DSH_HOME/dsh-sync/settings.json` (default `~/.dsh/dsh-sync/settings.json`); the plugin returns to defaults.

## Provider support and leakage risk (0.4.5)

- **Supported: GitCode (default) / GitHub / GitLab / Gitee**: switch with the "Repository provider" button group on the page; switching only changes the URL prefix and keeps the owner/repo already entered. On save the provider's REST API is called by host to determine privacy (GitCode `PRIVATE-TOKEN`, GitHub `Authorization: Bearer`, GitLab `PRIVATE-TOKEN`, Gitee `access_token`); **a repository detected as public is always refused**.
- **Self-hosted/unknown hosts cannot be verified**: the "private-repo check" is the only gate against leakage, and it only works for the four providers above. With a self-hosted/unknown host (such as `https://git.internal.corp/...`) the plugin **cannot tell whether the repository is private**; saving returns `400 UNVERIFIED_REPO` and shows a risk confirmation:

  > If this is a public repository, uploading risks leaking secrets: the settings sync group uploads the local `~/.dsh/settings.yaml` whole file (which may contain plaintext secrets for other plugins). Confirm that the repository is private and accept this risk before continuing.

  Only after confirming is this save allowed (`allowUnverifiedRepo` is not persisted; every save must confirm again). **Always make sure the repository is private.**
- **Provider capability differences**: PR creation/merge, "AI conflict handling" (`conflict/run`), and "clean up leftover branches" (`prune-branches`) are fully available on GitCode and Gitee (Gitee since 0.4.12 / issue #18, using `access_token` query auth); GitHub / GitLab / self-hosted hosts take the "branch-only" fallback (`prSkipped`), and these entry points return explicit errors instead of silently failing. PR creation/merge failures no longer throw and interrupt sync; they return structured results (`prFailed` / `mergeRejected` + `branch` / `prNumber` + the business reason from the response body), preventing orphan branches from piling up.
- **Login username per provider**: GitHub needs `x-access-token`, the rest use `oauth2` (passed to the askpass helper via `DSH_SYNC_USER`; the token still only travels in the environment, never argv).

## Changelog (0.4.3 → 0.4.12)

0.4.3–0.4.5 all circle the same problem chain: **"click Save → success message → settings return to defaults after restarting dsh"**. 0.4.3 fixes the root cause, 0.4.4 adds the panel state layer and save semantics, 0.4.5 expands providers and makes the leakage-risk gate explicit; 0.4.6 cleans up issues exposed in the same Windows environment (mirror overwrite not taking effect + test fixture environment assumptions); 0.4.7 fixes a separate line: "Browse remote" returning 400 (git rejecting a non-fast-forward update of the browse ref); 0.4.8 fixes desktop AI align being unusable (apiproxy base hard-coded to 3080) and "remote main rewritten → sync baseline stale → session logs permanently stuck". 0.4.9 and 0.4.10 fix issue #14 / #15; 0.4.12 fixes issue #18 (Gitee PR never created) and abstracts the provider layer.

> Note: version numbers skip from 0.4.10 straight to 0.4.12; this repository has no change notes or version-table entry for 0.4.11. The "N offline tests" figures below are historical records from upstream releases; this snapshot does not include a `test/` directory.

### 0.4.3 — Fix "settings revert to defaults after restart"

**Symptom**: clicking "Save" reports success, but after restarting dsh the repository URL, token, sync switches, etc. are back to defaults.

**Root cause**: the plugin exported `Config` as `undefined` — the loadable `@deepseek-ai/schemastery` was 3.18.1, which lacks `.volatile()` introduced in 3.18.4. The host's `ctx.settings.describe()` therefore no longer listed `dsh-sync`; saving through the host channel threw `No configurable plugin entry "dsh-sync"` (also logged as `Plugin entry "dsh-sync" is no longer configurable`); the exception was caught into one warn line, the endpoint still returned 200, and settings only lived in memory for the run and were lost on restart.

**Changes**:

1. Moved `@deepseek-ai/schemastery` from devDependencies to dependencies;
2. `loadSchemastery()` checks each candidate for `typeof S.object({}).volatile === 'function'`, falls back only when all fail, and **always** prints a warning (no more silent failure);
3. `Config` is never `undefined`: when schemastery is unavailable, a self-built Config is used (plain JSON structure + `toJSON()` + `'~standard'.validate`, no schemastery dependency), so the host still recognizes the plugin's settings;
4. Self-managed persistence layer `~/.dsh/dsh-sync/settings.json` (`0600`, local only): written on save, independent of host write-back; merge precedence after restart is **built-in defaults < plugin config.sync < host document < self-managed file < in-memory overrides for this run**;
5. Observability: `PUT /dsh-sync/api/settings` returns `persist{fileOk,hostOk}`, plus new `GET /dsh-sync/api/diag` and `status.persist`; when the host write-back fails the UI shows "settings saved locally (host settings write-back failed; still effective after restart)" instead of pretending success.

**Verification**: 69 offline tests (45 passed + 24 in-sandbox `spawn EPERM`, unrelated to this change); on a real machine, Desktop's `desktop` profile "save → fully quit → restart" no longer loses values.

### 0.4.4 — Panel/state layer and save semantics

**Problem**: the panel looked "unsaved" — after the first status request failed the form stayed empty forever, input was overwritten by polling during editing, and because the token is not echoed you could not tell whether it was configured. Save semantics were also vague: an empty string could mean "clear" or "not filled".

**Changes**:

- Status polling failures are no longer silent: a top error line + retry entry; successful polling refills the form, but only if the user has not touched it (`dirtyRef` is set by native input/change capture), protecting work in progress;
- The token input shows a "configured" marker (plaintext is never echoed); added a "Clear repository URL" button (with confirmation);
- `PUT /dsh-sync/api/settings` semantics fixed: `null` = **explicit clear** (removed from in-memory overrides, self-managed file, and host document, and written into a `clearedKeys` tombstone layer so the host config layer cannot resurrect it after restart); `''` = **keep unchanged** (compatible with old clients submitting the whole form); the response returns `applied`/`ignored`/`cleared`/`persist`, and when no key was written it reports "no changes to save (empty fields skipped)";
- `status` gains a `persist` field; `gitAvailable` gets a 60s cache (fewer git probes during polling); `acquireLock` tolerates the ENOENT race on first install.

**Verification**: 72 offline tests (48 passed + 24 in-sandbox `spawn EPERM`).

### 0.4.5 — Multiple providers and the leakage-risk gate

**Changes**:

- Added a "Repository provider" button group to the Git tab of the settings page: **GitCode (default) / GitHub / GitLab / Gitee / Other · self-hosted**; switching only changes the URL prefix and keeps the owner/repo already entered;
- On save, privacy is determined by host: GitCode (`PRIVATE-TOKEN` + `api.gitcode.com/api/v5`), GitHub (`Authorization: Bearer` + `api.github.com`), GitLab (`PRIVATE-TOKEN` + urlencoded project path), Gitee (`access_token` query parameter); **public repositories are always refused** (returning `isPublic`);
- **Self-hosted/unknown hosts cannot be verified**: returns `400 { code: 'UNVERIFIED_REPO', needConfirm: true, host }`; a risk dialog lets the user explicitly confirm and resend with `allowUnverifiedRepo: true`; that flag is not persisted and every save must confirm again;
- Capability boundary outside GitCode: PR creation/merge, `conflict/run` (AI conflict handling), and `prune-branches` (clean up leftover branches) are GitCode-only; other providers take the "branch-only" fallback (`prSkipped`) and entry points return explicit errors rather than silently failing (as of **0.4.12 Gitee also fully supports these entry points**; only GitHub / GitLab / self-hosted still use the fallback);
- askpass username per provider: GitHub uses `x-access-token`, the rest use `oauth2` (passed to the askpass helper via `DSH_SYNC_USER`; the token still only lives in the environment, never argv).

**Leakage risk (must-read for users)**: see "Provider support and leakage risk (0.4.5)" above — the settings group uploads the local `~/.dsh/settings.yaml` whole file, which may contain plaintext secrets for other plugins, so "is the repository private" is the only gate against leakage; when using a self-hosted/unknown host, confirm for yourself that the repository is private.

**Verification**: 78 offline tests (54 passed + 24 in-sandbox `spawn EPERM`), of which `test/providers.test.mjs` has 4 cases covering "public repo refused, private repo allowed, self-hosted host needs confirmation, token not in URL".

### 0.4.6 — Windows mirror overwrite and test environment

**Symptom**: on Windows, after setting the skills/sessions strategy to "remote wins (read-only mirror)", locally modified files were not overwritten by the remote version — the mirror looked read-only but did not work.

**Root cause**: the overwrite group loop in `runPull` used `git diff --no-index --name-status` to list differences between the live and mirror directories, then filtered live-side paths with `m[2].startsWith(src.from)`. On Windows, git's default output **double-quotes and escapes** paths containing backslashes (`"D:\\...\\feed/SKILL.md"`, even with `core.quotePath=false`), and joins directories and filenames with `/`, so the prefix comparison was always false and the entire overwrite loop silently did nothing (the first sync still pulled remote files only because the normal three-way pull path wrote files that did not exist on live).

**Changes**:

- `gitDiffNameStatus` now uses `git diff --no-index --name-status --no-renames -z`, returning `[status, path]` arrays (NUL-separated, unquoted, unescaped);
- Added `normGitPath()` (strip quotes + normalize separators to `/`), and both prefix comparison and `relFrom` now work on normalized paths; removed the unused `remoteHave` probe in the loop.

**Verification**: an in-process harness drives `runPull` with **real git output** (child processes stubbed): with live `SKILL.md` set to "locally messed up", `applied=1` and the content is overwritten with the remote version; after the test-side fix, rerunning `npm test` on a real machine (normal Windows terminal): first 78 tests = 77 passed + 1 failed (CRLF line endings, see next item), after fix `0230b10` reran **78 tests = 78 passed + 0 failed** (81.2s). The 5 failures at 0.4.5 were all pre-existing Windows environment issues on upstream `main` and were fixed one by one.

**Line-ending/byte consistency (the second problem in the same loop)**: the overwrite loop originally used `fs.copyFile` to copy directly from the shadow working tree, while Git for Windows defaults to `core.autocrlf=true`, so checkout converts LF to CRLF — inside the same `runPull`, the two paths wrote different bytes: the normal path used `gitShowBuf('FETCH_HEAD:path')` to write repository bytes (LF), while the mirror path wrote working-tree bytes (CRLF). This is exactly what a user reported at `test/multi-instance.test.mjs:169`: `actual 'from r1 v1\r\n'` / `expected 'from r1 v1\n'` (the content was indeed reverted to the remote version, only the line endings were wrong).

**Changes**: added `shadowFileBuf(binary, repoDir, repoRel, worktreeFile)`, preferring `git show HEAD:<repoRel>` for the original bytes and only falling back to the working-tree file when unavailable (untracked content, etc.); both the directory branch and the `file: true` single-file branch now use it + `atomicWriteFile` instead of `fs.copyFile` from the working tree.

**Verification**: the harness sets the shadow working tree to CRLF while `git show` returns LF — before the change `AFTER live = "from r1 v1\r\n"` (exactly reproducing the real-machine failure), after the change `AFTER live = "from r1 v1\n"` and the call log shows `show HEAD:skills/dsh/feed/SKILL.md`; the `file: true` single-file branch passes the same check.

**The same batch of Windows fixes (test side, no product behavior change)**: the remote-overwrite case in `test/multi-instance.test.mjs` + three cases in `test/conflict-ai.test.mjs` + the askpass case in `test/sync.test.mjs` previously always failed on Windows (upstream `main` failed the same way, unrelated to 0.4.3–0.4.5):

- `test/conflict-ai.test.mjs`: fixtures rewrote the path with `join(seed,'skills','foo.md').replace('skills/foo.md','foo.md')`; on Windows `join` produces backslashes and replace does not match → changed to `join(seed,'foo.md')` directly; the bare repo path was also used as `eff.repoUrl`, while `parseRepoUrl` only recognized `gitcode.com/<owner>/<repo>`, so a Windows backslash path parsed to null and made `finalizeConflictBranch` return `merged:true` early → convert separators to `/` before passing to `eff.repoUrl`;
- `test/sync.test.mjs`: the askpass case hard-coded `execFile('/bin/sh', ...)`; Windows has no `/bin/sh` (Git for Windows ships `usr/bin/sh.exe`) → probe `/bin/sh` and `usr/bin/sh.exe` next to `git.exe` in PATH, skipping the case only when neither is found.

### 0.4.7 — Fix "Browse remote" returning 400 (non-fast-forward ref update rejected)

**Symptom**: clicking "Browse remote" on the Git tab only popped a single line `HTTP 400` with no reason; changing the installation method (local build, tgz, npm) made no difference.

**Root cause**: browsing fetches remote main into the plugin-private ref `refs/dshsync/browse` with refspec `<branch>:refs/dshsync/browse` (no `+`). That ref "rewinds" relative to remote main — every PR merge/rebase moves main to a commit that is no longer a descendant of the cached commit. Git then rejects the update with `! [rejected] main -> refs/dshsync/browse (non-fast-forward)` (observed: remote objects fetched, `FETCH_HEAD` still written, only the local ref unchanged), `fetchBrowseRef` throws → the server's `catch` returns `400 {error}`.

Field evidence (local shadow repo `~/.dsh/dsh-sync/repo`): `refs/dshsync/browse` stayed at `75b890bf…` (first written at 22:06:15), while remote main was already `2603c1a4…` (fetched after a local 22:54 sync was merged via PR); `git merge-base --is-ancestor 75b890bf… 2603c1a4…` exited 1 (not an ancestor); the 22:56:25 fetch wrote `FETCH_HEAD` and changed `.git/objects`, but the ref did not move — exactly the signature of "non-fast-forward rejected". So this is a "works once, breaks sooner or later" bug, independent of installation method.

**Changes**:

1. `fetchBrowseRef` in `src/index.js`: refspec changed to `+<branch>:refs/dshsync/browse` (force update). The ref is a plugin-private namespace, so force-updating has no side effects; also corrected the wrong comment and doc claim that "browsing does not touch FETCH_HEAD" (a fetch with a destination refspec does write `FETCH_HEAD`, and it is the same branch tip the sync loop fetches itself);
2. `getJson` in `client/index.js`: on failure it reads the response body and throws the server's `error` (or `code`) text as the error message (truncated at 300 chars). Previously it only threw `'HTTP ' + r.status`, so any 400 showed up in the UI as nothing but a status code.

**Verification**: added a regression case "Browse remote: still browsable after remote main advances non-fast-forward" (`test/remote-browse.test.mjs`); on the mechanism side, git bundle internal transfer reproduced the non-fast-forward rejection (`! [rejected] … (non-fast-forward)`, `FETCH_HEAD` still written, ref unchanged), and adding `+` to the refspec turned it into `(forced update)`.

**Temporary workaround (before 0.4.7)**: `git -C "$env:USERPROFILE\.dsh\dsh-sync\repo" update-ref -d refs/dshsync/browse`; the next browse succeeds as a "first write".

### 0.4.8 — Desktop AI align unavailable + stale sync baseline leaves sessions stuck forever

**Symptom 1 (desktop)**: clicking "AI smart align" in the settings page showed only one line `fetch failed` in the output box (same for "AI resolve conflict"); it worked under `dsh web`.

**Root cause 1**: the apiproxy base was hard-coded to `http://127.0.0.1:3080` (only the `DSH_WEB_URL` env var could override it, and only the `dsh web` CLI injects that into session environments). The desktop host's web service uses a random port (measured locally at `127.0.0.1:43120`), while the plugin process still used 3080 → undici threw `fetch failed`, and the agent task's `catch` wrote the exception verbatim into `job.output`, leaving only that line in the UI with no reason visible.

**Change 1**:

- Added `setApiproxyPort(port)`; `apply()` overrides the base with `ctx.webServer.port` (same convention as the host's own `authenticatedUrl(desktopLoopbackBrowserUrl(webServer.port))`), with `DSH_WEB_URL` and 3080 kept as fallbacks;
- Network failures are wrapped as `apiproxy connection failed (base http://127.0.0.1:43120): …` instead of a bare `fetch failed`.

**Symptom 2 (Windows / multi-machine)**: after sync, cloud `sessions/` stayed at a very old commit, local session logs could not be pushed, and the plugin's own state showed a `session.v4.jsonl.zstd` stuck in `pendingBoth` — "files awaiting semantic merge" was it on every round.

**Root cause 2**: after the old remote main in `state.lastSyncedCommit` was rewritten (force-push, or the platform merging a PR and discarding the old tip), the old commit still existed in the local object store but was no longer an ancestor of the new main. `reconcileRemote` used `git diff lastSynced FETCH_HEAD` directly to determine "which files changed remotely" — any file whose content differed from the old tip counted as "changed remotely", so the session log constantly being appended to was misclassified as bothModified → on push, `preserve` reverted it in the shadow repo to the remote version (`git checkout FETCH_HEAD -- <path>`) → written into `pendingBoth` and carried round after round, only cleared when AI align succeeded; and AI align was exactly the path broken by symptom 1 ⇒ permanently stuck (each sync could only push plugins).

**Change 2**:

- Added `resolveSyncBase()`: when `git merge-base --is-ancestor <lastSynced> FETCH_HEAD` fails, fall back to `git merge-base` (the true common ancestor); if there is no common ancestor at all (unrelated history), treat it as a "baseline rebuild" and do not treat local files as remote changes; both reconcile and pull now use it;
- Added `revalidatePendingBoth()`: when a pending file's baseline is stale, re-check — if the remote truly did not change the file on the corrected baseline, **clear it automatically** (the local version pushes normally next sync), and if the remote did change it, correct the tracked baseline to the common ancestor; **after upgrading to 0.4.8, existing stuck entries on a machine resolve themselves**;
- The unmerged/error return paths of `runPush` (no new commits, PR conflicts, thrown errors) all go through `restoreBaseline()`: restore shadow repo HEAD to remote main and sync `lastSyncedCommit`, preventing baseline/`FETCH_HEAD` mismatch next round.

**Verification**: 82 offline tests, with 3 new cases in `test/baseline-guard.test.mjs` — baseline reachability (reachable / discarded old tip / unrelated history / unsynced), pending re-check (stale entries auto-cleared + truly changed entries get a corrected baseline), apiproxy base (3080 fallback, host port override, failure message includes base); git-side semantics checked against a local repo (`merge-base --is-ancestor` exit code, `merge-base` fallback value, `diff --name-only <common ancestor> FETCH_HEAD -- <path>` empty for files unchanged remotely).

**Real-machine verification (2026-10-07, Windows + DSH Desktop, installed 0.4.8)**:

- "AI smart align" no longer reported `fetch failed` (base took the host's random port, measured at `http://127.0.0.1:43120`);
- After upgrading, the existing stuck entry resolved itself: `state.pendingBoth` became empty, a new commit `2e930da` (2026-10-07 00:32:48) appeared in the shadow repo's `sessions/`, merged into remote main via PR `!25` (`d6b1a13`), and `lastSyncedCommit` updated accordingly; the session had been stuck for about 3 hours 45 minutes, during which only `plugins/` could be pushed each round;
- The user confirmed locally: "AI smart align" works on the settings page, and `session` syncs after clicking sync.

### 0.4.9 — Settings page first-frame crash + subpath reverse proxy all 404 (issue #14)

Both issues were reported by user SDWSXXR with full analysis and patches (issue #14); this release builds on their patches.

**Symptom 1**: opening "Settings → dsh-sync" rendered nothing but an error card `Cannot read properties of null (reading 'instanceId')`, always.

**Root cause 1**: in `SettingsSection`, the four arrays `generalEl/gitEl/webdavEl/localEl` were built unconditionally and read `status.instanceId` etc. directly; on the first frame `status` is always `null`, so construction threw `TypeError`, caught by the outer `catch` and rendered as an error card. The existing `body = status === null ? loading : …` guard came **after** construction and could never run.

**Change 1**: inserted an early-return branch after all hooks and before building `generalEl` — when `status === null`, render the loading state (with error text + retry button if the request failed).

**Symptom 2**: when DSH Web is behind a reverse proxy under a subpath (e.g. `https://host/app/dsh/`), "Save" returned 404 and status failed to read; requests dropped the proxy prefix and hit the site root.

**Root cause 2**: the client hard-coded the API base as the absolute path `const API = '/dsh-sync/api'`, which is unaffected by `<base href>` and therefore always 404s under subpath deployment.

**Change 2**: the API base is now derived from `document.baseURI` (same convention as the host's official client); root-path deployments derive the same value; extreme environments fall back to the original absolute path.

**Verification**: added 2 regression tests in `test/client-settings-null-status.test.mjs` — first frame renders loading state with no `__skErrors` entry (the test fails as expected without the fix), and once status arrives instanceId and tabs render normally; all 84 tests pass. The diff of `client/bundle.js` against 0.4.8 was checked through the build pipeline and contains only these two changes.

### 0.4.10 — First backup returns 409 when webdavDir does not exist (issue #15)

Reported by an external user (issue #15, with direct Jianguoyun testing and root-cause analysis): when webdavDir was set to a **not-yet-existing** remote subdirectory, "Test connection" returned success but "Sync now" failed, with `state.json` recording `MKCOL backup: HTTP 409`; manually creating a folder with the same name in the Jianguoyun web UI made sync resume.

**Root cause**: `basePath` (i.e. webdavDir) was only prepended to the URL root, and `mkdirs()` only issued per-level MKCOL for the relative path — **basePath itself was never created**. Measured on Jianguoyun: MKCOL returns **409 Conflict** when the parent collection does not exist (RFC 4918; 405 means the target already exists), while the plugin only tolerated 405/301 → the first segment `MKCOL <root>/backup` of `mkdirs('backup/<instanceId>')` got 409 immediately. probe treated 404 as a healthy connection (reading a missing remote root as "service online"), so "Test connection" passed while backup failed.

**Changes**:
- Added `ensureBase()` to `src/webdav.js`: at the entry of `mkdirs()`, create basePath first — segment-by-segment MKCOL relative to the **DAV root**, tolerating 405/301 and caching on success (later mkdirs calls do not replay it); when basePath is empty the loop runs zero times and makes zero requests. `request()` gains an `abs` override parameter (rel resolved against `<root>` cannot reach ancestors above basePath; the issue's suggested `request('MKCOL', cum)` would MKCOL `<root>/<basePath>` instead of basePath itself).
- probe() 404 now carries a `baseMissing` flag; the client's test-connection result line renders "remote subdirectory does not exist yet; it will be created automatically on first backup" (Chinese + English).

**Verification**: the fake WebDAV server gains a `strictParents` mode replicating Jianguoyun's 409 behavior; regression covers basePath-first creation order (MKCOL log asserts `/dsh-sync` before `/dsh-sync/backup`), ensureBase caching, first sync succeeding, and zero behavior change for an empty basePath; all 86 tests pass.

### 0.4.12 — Gitee remote PR never created (issue #18) + provider layer

**Symptom**: syncing to a Gitee remote only pushed branches; a PR was never created, causing orphan branches to pile up.

**Root cause**: `parseRepoUrl` only recognized `gitcode.com`; a Gitee URL parsed to `null` → always went through `prSkipped`. Also measured that Gitee's `PRIVATE-TOKEN` header returns 401; `access_token` query auth is required.

**Changes**:

- Introduced a provider abstraction: `PROVIDER_API_BASE`, `providerSupportsPr`, `providerRequest` (Gitee uses `access_token` query, GitCode keeps the `PRIVATE-TOKEN` header), `detectRepoProvider`, and a multi-platform `parseRepoUrl` (returns `{provider, owner, repo}`, keeps the path-substring fallback; GitHub / GitLab / self-hosted still return null, preserving the old fallback behavior);
- PR creation/merge, `conflict/run` (AI conflict handling), and `prune-branches` are fully available on Gitee;
- PR creation/merge failures no longer `throw` (no longer interrupt sync); they return structured results (`prFailed` / `mergeRejected` + `branch` / `prNumber`) plus the business reason from the response body (such as Gitee 405 "this Pull Request does not pass the configured review");
- `finalizeConflictBranch` no longer falsely reports `merged:true` when there is no PR surface; `createPullRequest` passes through `prune_source_branch`;
- Frontend `tokenLabel` / hint copy no longer hard-codes GitCode; URL placeholders follow the selected provider;
- 94 offline tests (7 new Gitee adaptation cases).

## Contact me: Feishu group

![link](https://foruda.gitee.com/images/1774880015525784725/4fd67005_77493.png "link")

## Version compatibility

Version correspondence between this plugin and [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`@deepseek-ai/dsh`):

> Detailed changes for each version are in the "Changelog" above. "N offline tests" in the table are historical upstream release records; this repository snapshot does not include a test directory; 0.4.11 has no separate record.

| Plugin version | Tested dsh version | Notes |
|---------|--------------|------|
| 0.4.12 | 0.1.7-rc.2 | Fix issue #18: Gitee remote PR never created (`parseRepoUrl` only recognized gitcode.com → always `prSkipped`, orphan branches piled up). Provider abstraction layer: `PROVIDER_API_BASE`/`providerSupportsPr`/`providerRequest` (Gitee uses `access_token` query — `PRIVATE-TOKEN` header measured 401; GitCode kept verbatim), multi-platform `parseRepoUrl` (returns `{provider, owner, repo}`; keeps path-substring fallback; GitHub/GitLab/self-hosted still null, same as old behavior); PR creation/merge, `conflict/run` (AI conflict handling), `prune-branches` fully available on Gitee; PR creation/merge failures no longer `throw` (the orphan-branch root cause), returning structured results (`prFailed`/`mergeRejected` + `branch`/`prNumber`) with the business reason from the response body (Gitee 405 "this Pull Request does not pass the configured review"); `finalizeConflictBranch` no longer falsely reports `merged:true` without a PR surface; `createPullRequest` passes through `prune_source_branch`; frontend tokenLabel/hint copy drops GitCode hard-coding, URL placeholders follow the provider; 94 offline tests (7 new gitee adaptation cases) |
| 0.4.10 | 0.2.1-rc.2 | Fix issue #15: first backup 409 when webdavDir (basePath) does not exist — Jianguoyun returns 409 Conflict on MKCOL when the parent collection is missing (RFC 4918), and basePath itself was never created; added `ensureBase()` to create basePath segment by segment relative to the DAV root at the entry of `mkdirs()` (tolerates 405/301, caches on success, zero requests for empty basePath), `request()` gains an `abs` override; probe 404 carries `baseMissing`, client test-connection line shows "remote subdirectory does not exist yet; it will be created automatically on first backup"; fake server `strictParents` mode replicates Jianguoyun behavior; 86 offline tests |
| 0.4.9 | 0.1.7-rc.2 | Fix issue #14 (both reported by user SDWSXXR with patches): (1) settings page first-frame crash — `status === null` early-returns the loading state; (2) all 404 under subpath reverse proxy — client API base derived from `document.baseURI`; 84 offline tests |
| 0.4.8 | 0.1.7-rc.2 | Fix two independent Windows/desktop issues: (1) **desktop AI smart align/conflict resolution only reported `fetch failed`** — apiproxy base was hard-coded to `http://127.0.0.1:3080`, while the desktop host web service uses a random port (measured 43120); `apply()` now overrides it with `ctx.webServer.port` (`DSH_WEB_URL`/3080 kept as fallbacks), and network errors include the attempted base; (2) **remote main rewritten → stale sync baseline → session logs stuck forever** — when `lastSyncedCommit` is no longer an ancestor of the remote tip, `git diff baseline FETCH_HEAD` misclassifies files the local machine is writing as bothModified (reverted to remote on push via preserve, only cleared via AI align); added `resolveSyncBase()` falling back to `git merge-base`, `revalidatePendingBoth()` auto-clearing stale entries, and `restoreBaseline()` on `runPush` unmerged paths; 82 offline tests (3 new baseline-guard/apiproxy regressions) |
| 0.4.7 | 0.1.7-rc.2 | Fix: "Browse remote" on the Git tab returning 400. The browse ref (`refs/dshsync/browse`) is often behind remote main; without `+` in the refspec git rejects it as `non-fast-forward` (remote objects fetched, `FETCH_HEAD` written, only local ref unchanged) → now force-updated; client `getJson` reads response `error` on failure instead of showing only `HTTP 400`; 79 offline tests (1 new browse regression) |
| 0.4.6 | 0.1.7-rc.2 | Windows fixes: the overwrite loop for the remote-wins (read-only mirror) strategy silently did nothing because of git path quoting/escaping + separator mismatch (`gitDiffNameStatus` now parses `-z` + `normGitPath` normalized comparison); mirror writes now take raw repository bytes from HEAD, immune to `core.autocrlf`; also fixed 4 test environment assumptions that always failed on Windows (conflict-ai fixture paths, askpass `/bin/sh`); 78 offline tests |
| 0.4.5 | 0.1.7-rc.2 | Added GitHub / GitLab / Gitee providers (page button group, default GitCode); provider-aware private-repo check (GitHub/GitLab/Gitee use their own REST APIs; self-hosted/unknown hosts cannot be verified → risk confirmation on save + `UNVERIFIED_REPO`/`allowUnverifiedRepo`); on non-GitCode providers `prune-branches`/`conflict/run` return accurate errors; askpass username per provider (GitHub `x-access-token`); 78 offline tests |
| 0.4.4 | 0.1.7-rc.2 | Panel/state layer and save semantics: status polling failures no longer silent (error line + retry), editing no longer overwritten by polling, token "configured" marker, "Clear repository URL" button; PUT supports `null` explicit clear (empty string = keep unchanged) and returns `applied`/`ignored`/`cleared`/`persist`; cleared keys are written to a self-managed file tombstone (`cleared`) so the host config layer cannot resurrect them after restart; `gitAvailable` gets a 60s cache; 72 offline tests |
| 0.4.3 | 0.1.7-rc.2 | Fix: saved config reverts to defaults after restarting dsh. Added self-managed settings file `~/.dsh/dsh-sync/settings.json` (written on save, effective after restart, independent of host settings write-back); `Config` never undefined (self-built Config fallback, still recognized by host); schemastery loading hardened (rejects copies < 3.18.4 lacking `.volatile()`, failures no longer silent); PUT /settings response includes `persist`, UI shows "saved locally" when host write-back fails; added `GET /dsh-sync/api/diag` and `status.persist`; 69 offline tests (7 new settings-persist + 2 cross-restart regressions) |
| 0.4.2 | 0.1.7-rc.2 | Fix issue #10 (Windows): Git Bash's POSIX→Windows path conversion splits the **dot** in a directory name into a path segment (`C:\Users\x\.dsh\...` → `C:\Users\x\dsh\...`), so git ran in a nonexistent directory and reported `fetch failed`. Git child processes on win32 get `MSYS_NO_PATHCONV=1` + `MSYS2_ARG_CONV_EXCL='*'` (child process only, never global); all three AI prompts get a Windows preflight (detect platform → path self-check → prefix every command → verify directory reachability with `rev-parse --show-toplevel`, stop on failure); 60 offline tests all passing |
| 0.4.1 | 0.1.7-rc.2 | Security fix (issue #9): AI agent prompts no longer carry the GitCode access token (prepare/finalize moved to host side); git child processes inject credentials via `GIT_ASKPASS` env, token no longer in argv; `conflictMode=manual` now disables all AI entry points (including manual button endpoints); 52 offline tests all passing |
| 0.4.0 | 0.1.7-rc.2 | Added WebDAV / local folder backup protocols (one tab and switch per protocol), multi-protocol cloud snapshots and restore fallback; 45 offline tests all passing (including wire-level integration tests against a fake WebDAV server) |
| 0.3.5 | 0.1.7-rc.2 | Added the `~/agents/skills` (no-dot directory) skill root, synced/snapshotted along with the skills switch and strategy |
| 0.3.2 | 0.1.7-rc.2 | Fix settings poisoning when the host materializes volatile fields as {} (`saneConfigValues` cleanup + removal of Config compatibility string fields) |
| 0.3.1 | 0.1.7-rc.2 | Adapted to the 0.1.7 settings model (export volatile `Config`, persist via `ctx.settings.update`), panel changes no longer lost after restart |
| 0.2.3 | 0.1.7-rc.2 | Verified running under @deepseek-ai/dsh@0.1.7-rc.2 |
| 0.3.0 | 0.1.7-rc.2 | Added remote backup browsing + selective pull + AI align + file preview; verified running under @deepseek-ai/dsh@0.1.7-rc.2 |

> **Release convention**: when publishing a new version, append a row to the table above recording the `@deepseek-ai/dsh` version actually used for verification. `engines.dsh` in `package.json` declares the minimum supported version; this table records the actually verified version, and the two work together.

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
