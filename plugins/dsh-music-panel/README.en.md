<div align="center">

<img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/icon.svg" alt="dsh-music-panel" width="96" height="96" />

# dsh-music-panel

**Local library, online music, and your own self-hosted server — all inside one player for DeepSeek Harness.**

Local music · NetEase · QQ Music · KuGou (incl. KuGou Concept) · Bodian · Qishui · Navidrome / Subsonic  
Lyrics · Folia lyric stages · Online playlists · Listening stats · Volume leveling · Equalizer

[![npm](https://img.shields.io/npm/v/dsh-music-panel.svg?color=%235686fe)](https://www.npmjs.com/package/dsh-music-panel)
[![release](https://img.shields.io/badge/release-0.42.0-5686fe)](https://github.com/Aliboder/dsh-music-panel/releases)
[![CI](https://github.com/Aliboder/dsh-music-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/Aliboder/dsh-music-panel/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/dsh-music-panel.svg)](LICENSE)

[Install](#installation) · [Features](#features) · [Quick start](#quick-start) · [Config & API](#configuration-and-api) · [Screenshots](#screenshots) · [Privacy](#privacy-and-boundaries) · [简体中文](README.md)

<img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/library-grid.webp" alt="dsh-music-panel library" width="100%" />

</div>

[简体中文](README.md) · **English**

---

## Why this one

Most music plugins stop at "it plays". dsh-music-panel aims to be a **player that truly belongs to DSH**: local library, online platforms, lyric stages, cache, and listening stats share one interface and one queue, with no jumping between apps.

- **One queue, every source**: local disk, NetEase, QQ, KuGou (incl. Concept), Bodian, Qishui, and Navidrome tracks can sit in the same queue; switching source never clears what is playing.
- **A player, not a file list**: album grid, draggable queue, resume playback, listening stats, light/dark host theme, keyboard shortcuts.
- **Lyrics do more than scroll**: 14 selectable Folia lyric stages with word-level timing, translations / romanization, cover-derived themes, and dynamic backgrounds; the default is "Monet", with random rotation.
- **Online playlists as smooth as local ones**: after QR sign-in browse cloud playlists, liked songs, recent plays, recommendations, and cloud drive; playlist caching, prefetching, and background refresh are all built in.
- **The library maintains itself**: match tags and covers online, calibrate lyrics, detect duplicates, move deletions to the recycle bin — no third-party tools needed.
- **The Agent can pick songs too**: a built-in `music_control` tool lets the model play by title/artist, pause, or skip next/previous.
- **Your data stays local**: cookies, cache, and playback records are kept on this machine by the Host; the browser never talks to external domains directly.

> The lyric stages, backgrounds, lyric parsing, and parts of the online architecture draw heavily on and are ported from **[Folia](https://github.com/chthollyphile/folia-major)**. See [Credits](#credits) for full attribution.

## Features

| Module | What you can do |
| :--- | :--- |
| **Local music** | Multi-folder scanning, songs / albums / artists / folders / favorites / stats, resume playback, recycle bin, right-click details. |
| **Online music** | NetEase, QQ, KuGou / KuGou Concept, Bodian, Qishui; QR sign-in, cloud playlists, recommendations, cloud drive, VIP detection. |
| **Navidrome** | Connect a self-hosted Navidrome / Subsonic server: search, playback, lyrics, covers, favorites, and playlists. |
| **Lyrics** | LRC / KRC / QRC / YRC / TTML / VTT, word-by-word highlight, translation, romanization, offset, and font size. |
| **Folia stages** | 14 lyric styles, cover-derived colors, dynamic backgrounds, word clock, with random rotation. |
| **Playback experience** | 10-band equalizer, AutoEQ, EBU R128 volume leveling (ReplayGain modes), smart transitions (crossfade), audio focus ducking. |
| **Organizing** | Online tag completion, cover replacement, lyric matching, duplicate detection, bulk favorites / playlists. |
| **DSH native** | Sidebar entry, lyric bar above the composer, in-conversation playback, the `music_control` tool, host theme, and settings page. |

## Installation

**Requires: DSH Web / Desktop.** The plugin needs a browser carrier to play audio and relies on DSH for networking and storage.

### Plugin marketplace (recommended)

Search **dsh-music-panel** in the DSH **plugin marketplace**, or ask the Agent to run:

```text
plugin_manager install_bundle dsh-music-panel
```

### npm

In your DSH profile directory:

```bash
pnpm add dsh-music-panel
```

**Fully quit and restart DSH** after installing. npm package: <https://www.npmjs.com/package/dsh-music-panel>

## Quick start

**Local music**: open Music from the left sidebar → Settings → Library → Add folder → Scan → double-click to play.

**Online music**: switch the top bar to NetEase / QQ / KuGou / Bodian / Qishui → Settings → Online → QR sign-in. Free tracks on each platform play without signing in.

**Navidrome**: Settings → Online → Navidrome → enter server address and account → Connect.  
Tick "Save password, enable full library" when you need the complete library; by default all songs are accessed through a random sample.

**Settings page**: 7 tabs — Appearance, Lyrics, Playback, Online, Library, Storage, About.

## Configuration and API

### Configuration keys

Install-time seeds come from the profile's `cordis.patch.yml` (`id: music` row); values saved from the settings page are written to
`$DSH_HOME/music/settings.json` (default `~/.dsh/music/settings.json`) and take precedence over the seed.

| Key | Default | Description |
| :--- | :--- | :--- |
| `roots` | `[]` | Local music folders (up to 32) |
| `hiddenRoots` | `[]` | Folders hidden in the sidebar (must be a subset of `roots`) |
| `depth` | `4` | Scan depth, 0–8 |
| `extensions` | `mp3, flac, m4a, wav, ogg, oga, opus, aac, mp4` | Extensions to scan; empty means the default list; supported extensions are `mp3, flac, m4a, wav, ogg, oga, opus, aac, mp4, m4b` |
| `cacheDir` | `''` (`cache/` under the plugin data directory) | Media cache folder, `~` supported; switching does not migrate caches in the old folder |
| `watchFolders` | `false` | Watch imported folders and rescan when they change |
| `dshHome` | `$DSH_HOME` or `~/.dsh` | Data root override (read from the patch seed only) |
| `onlineQuality` | fixed `standard` | Online quality is currently fixed at standard; there is no user-facing option |

Online caching (audio / covers / lyrics) is off by default; enable it under Settings → Storage and set a limit (default 5 GB, 0 = unlimited).

### Agent tool

**`music_control`**: a tool the host registers for the model; the panel does not need to be open (actions are queued and applied by the player within about 2 seconds).

| Argument | Values | Description |
| :--- | :--- | :--- |
| `action` | `play` / `pause` / `next` / `previous` | Play, pause, next, previous |
| `query` | string | Title or artist to look for when `play` |
| `source` | `local` / `netease` / `qq` / `kugouLite` / `bodian` / `qishui` / `navidrome` | Source, default `local`; online sources play free tracks without signing in |

### HTTP API

The host registers the `/music` prefix through DSH `webServer`; **loopback access only, with same-origin checks** (remote access is refused, cross-site requests get 403). Every file path parameter is re-validated against the configured `roots`.

| Area | Representative routes |
| :--- | :--- |
| Configuration & library | `GET/POST /music/config`, `GET /music/browse`, `GET /music/library`, `GET /music/library/revision`, `GET /music/stream` (Range-capable), `GET /music/cover` |
| Lyrics | `GET /music/lyrics`, `/music/lyrics/search`, `/lyrics/fetch`, `/lyrics/save`, `/lyrics/auto`, `/lyrics/choice`, `/lyrics/import`, `/lyrics/calibrate`, `/lyrics/match-apply`, `/lyrics/pure-music`, `/lyric-match/*` |
| Playback & state | `/music/state`, `/music/play`, `/music/playback`, `/music/position`, `/music/stats`, `/music/control/pending`, `/music/audio-focus/*` |
| Management & data | `/music/favorites`, `/music/playlists`, `/music/remove`, `/music/trash`, `/music/trash/restore`, `/music/tags`, `/music/replaygain`, `/music/online-search`, `/music/data`, `/music/data/clear`, `/music/data/export-lyrics`, `/music/reveal`, `/music/reveal-dir`, `/music/eq/presets` |
| Online platforms | `/music/online/*`: `providers`, `search`, `stream`, `login/*`, `account*`, `liked`, `my-playlists`, `cloud`, `discover`, `album`, `artist`, `cover`, `cache*`, `lyric*`, `navidrome/login`, `subsonic-cover`, `report-playback`, etc. |
| Static assets | `/music/assets/lyric-style-thumbs/*`, `/music/assets/icu-folia/*` |

## Screenshots

| Local library | Now playing |
| :---: | :---: |
| <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/library-grid.webp" alt="Local library" /> | <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/now-playing-lyrics.webp" alt="Now playing" /> |

| Playback queue | Folia lyric stage |
| :---: | :---: |
| <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/queue.webp" alt="Queue" /> | <img src="https://raw.githubusercontent.com/Aliboder/dsh-music-panel/main/docs/screenshots/folia-stage.webp" alt="Folia stage" /> |

## Privacy and boundaries

- Cookies, tokens, caches, login data, and playback records are stored in `$DSH_HOME/music/` (default `~/.dsh/music/`); online requests are proxied by the Host, and `/music` endpoints are loopback-only and reject cross-site requests.
- Navidrome stores only a salted token by default; ticking "Save password, enable full library" additionally writes the password in plaintext to the local login data `sessions.json` (mode 0600), and the native API is Navidrome's internal interface and may change between versions — use it only on trusted devices.
- Online platforms use unofficial APIs that may break, rate-limit, or change; failures are shown in the UI and do not affect local playback.
- Library scanning and playlists each keep at most 5000 tracks; the UI tells you when only the first 5000 are shown.
- Folia's Automix (beat / stem) engine is not wired into playback yet, so transitions are crossfade only; some analysis modules (loudness leveling, beat/drum analysis, etc.) are ported for volume balance and beat effects.
- Platform icons are used for identification only; trademarks belong to their respective owners.

## Development

This repository is a release snapshot: the root directory runs as-is (`index.js` + `client.js` + `src/host/`) and ships no build scripts or test directory.
The upstream development tree lives in `source/`:

```bash
cd source
npm install
npm run build        # scripts/build-client.mjs: builds client.js from src/client/**
npm run check        # syntax check, i18n key check, --check on built artifacts
```

The `test/` directory referenced by `source/package.json`'s `npm test` is not included in this snapshot; the root release snapshot is version 0.42.0 while `source/package.json` is 0.43.0, and the root is what actually ships. `source/src/` contains the client, the Folia port layer, and host sources, while root `src/host/` is the host half of the release snapshot. See [SOURCE.md](./SOURCE.md), [Chinese usage details](docs/使用详情.md), and [English usage details](docs/使用详情-英文.md).

## Credits

This project **draws heavily on and ports code from [Folia](https://github.com/chthollyphile/folia-major)** (folia-major-main, AGPL-3.0-only):

- src/folia/**: lyric stages, backgrounds, word-by-word lyric rendering;
- src/client/utils/lyrics/**: lyric parsing, staff / chorus / line filtering, icu-folia segmentation;
- the online layer's capability flags, registry, unified facade, and failure classification follow Folia's architecture;
- the port only changes host boundaries (React props, playback clock, theme, audio graph, storage / worker shims), keeping rendering and parsing as close to upstream as possible.

Platform APIs, AutoEQ data, and other third-party sources are listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## License

[AGPL-3.0-only](LICENSE) © Aliboder.  
Because it includes AGPL-licensed ported code from Folia, the project as a whole stays AGPL-3.0-only.

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
