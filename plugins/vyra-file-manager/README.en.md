# File Manager (`dsh-vyra-file-manager`)

[简体中文](README.md) · **English**

Browse, preview, and manage every file in the workspace from DSH's right sidebar, with in-place audio and video playback.

> Renamed from `dsh-vyra-media-studio`. Everything except the id has changed, while `/api/vyra-media/*` routes and stored preference keys remain unchanged, so upgrading loses no settings.

```sh
dsh plugin --profile web add dsh-vyra-file-manager
```

## Screenshots

![File Manager screenshot 1](./assets/screenshots/01-grid-images.jpg)
![File Manager screenshot 2](./assets/screenshots/02-grid-videos.jpg)
![File Manager screenshot 3](./assets/screenshots/03-grid-audio.jpg)
![File Manager screenshot 4](./assets/screenshots/04-grid-documents.jpg)
![File Manager screenshot 5](./assets/screenshots/05-media-carousel.jpg)

## Features

- Browse every file in the current workspace from the right sidebar: images, videos, audio, documents, archives, code, and other types
- **Grid and list views**; the grid supports global thumbnail zoom (slider + `Ctrl` wheel)
- **"Current session only" is on by default**, rendering a **conversation timeline**: one node per user message with the files produced in that turn, grouped by Today / Yesterday / date. **Turns that produced no files are hidden automatically.** The timeline supports grid (real thumbnails: image originals, first video frames) and list (type icons) layouts, and **follows the type filter** (turns emptied by the filter are hidden entirely)
- Turning off "current session only" returns to the full file view: list supports **tree (default) / flat**, and the grid shows all files; list has "compact / detailed" modes (compact shows name, extension, and path; detailed adds modified date, type, and size)
- **Filters and search**: type filters are single-select by default and multi-select with `Ctrl / Cmd + click` (types include "HTML", covering `.html` / `.htm`); the search box matches name, path, or type; time (Today / Last 7 days / Last 30 days), size (under 10 MB / 10–100 MB / over 100 MB), sorting (name / time / size / type, ascending / descending), and folder navigation are supported
- Hidden files are shown by default; dependency / build directories are excluded by default and can be included in the filter panel (slower)
- **Default-open behaviour**: when the right sidebar holds only the lone `guide` tab and no other plugin has registered a rival `files` tab, expanding the right sidebar opens File Manager as the first tab (switches once per session, so a tab you closed manually is not reopened); "open File Manager by default when the right sidebar expands" can be turned off in the filter panel
- **Drag and drop**: drag a file / folder onto another folder to move it; drag it onto the chat composer to insert an `@relative/path ` reference
- Right-click "Copy file / Copy folder" puts files on the **system clipboard**, ready to paste in Explorer; "Open in file manager" selects the file on Windows and opens folders directly
- Clicking an **image / video / audio** in a turn's changed-files card opens it directly in this panel for preview/playback (instead of falling into a "cannot compare binary files" text diff); video / audio right-bar tabs are registered
- `Ctrl / Cmd + click` batch selection up to 200 items, with batch reference, copy to folder, copy to system clipboard, and delete; folders support the same context actions: expand / collapse, locate, reference, copy, rename, copy to folder, reveal, open with system app, delete, move to folder…
- **In grid, list, and preview**, right-click or the "More" button offers: reference in composer, move to folder…, copy to folder, copy address, rename, reveal in file manager, open with system app, delete
- Grid / list thumbnails: text documents get real content thumbnails; PDF / Office / archives / code get type-coloured icon thumbnails
- **Rich preview**: Markdown rendering, code syntax highlighting, formatted JSON, CSV / TSV tables, sandboxed HTML rendering (with a source toggle), plain text; PDF previews in-panel; Office / archives open with the system app
- Video / audio play in place on cards; clicking a card opens the in-panel lightbox (zoom, thumbnails, counter, fullscreen); audio keeps playing while switching tabs; audio and video have draggable seek bars
- The preview overlay offers: reference in composer, open in tab, download original, and more actions; non-previewable files offer "open with system app"
- Large local files stream through a Range-capable Host route, so seeking works

## Performance

- Scanning collects only names, extensions, and types, and does **not `stat` every file**
- Sizes and modification times are read in visible-page batches via `POST /api/vyra-media/stat` (up to 200 per batch)
- Scan results are cached in Host memory for 15 seconds (up to 8 entries); manual refresh or any write operation invalidates them immediately
- `.git`, `node_modules`, `dist`, `build`, and similar directories are skipped by default; they can be included in the filter panel
- Thumbnails and text snippets load only when scrolled into view

## Configuration

Under **Settings → Plugins → dsh-vyra-file-manager**, tune single-scan limits for your machine (explicit query parameters still override them):

| Key | Default | Description |
| --- | --- | --- |
| `maxEntries` | `20000` | Maximum number of file entries returned in one scan (100–200000) |
| `maxDepth` | `16` | Maximum recursion depth (1–32) |
| `budgetMs` | `12000` | Time budget in milliseconds for one scan; returns what was scanned so far and marks truncation when time runs out (500–60000) |

## Host routes

All routes are registered on `ctx.connection.fetch` under `/api/vyra-media/*` and inherit the browser token, desktop private cookie, and source checks. Every request resolves the session workspace through `workspaceFiles.scopeOf` and verifies containment.

| Route | Method and purpose |
| --- | --- |
| `/api/vyra-media/list` | `GET` scan workspace files; supports `includeHidden`, `includeBuild`, `refresh`, and scan-limit overrides |
| `/api/vyra-media/file` | `GET` / `HEAD` stream one file; supports ETag / `If-None-Match`, Range, and `If-Range` |
| `/api/vyra-media/diagnose` | `GET` report the workspace the media routes can actually see and the cause of failures |
| `/api/vyra-media/session-changes` | `GET` read session events to build per-turn changes and timeline nodes |
| `/api/vyra-media/stat` | `POST` batch-read size and modification time (up to 200) |
| `/api/vyra-media/text` | `GET` read text preview, 256 KB by default, capped at 1 MB |
| `/api/vyra-media/html-asset` | `GET` resolve and inline CSS / JS / image / font assets for sandboxed HTML previews |
| `/api/vyra-media/rename` | `POST` rename a file or folder |
| `/api/vyra-media/copy` | `POST` copy into a destination folder inside the workspace |
| `/api/vyra-media/move` | `POST` move into a destination folder inside the workspace |
| `/api/vyra-media/delete` | `POST` delete (system recycle bin by default; `permanent: true` deletes permanently) |
| `/api/vyra-media/reveal` | `POST` reveal in the system file manager |
| `/api/vyra-media/open` | `POST` open with the system default application |
| `/api/vyra-media/batch` | `POST` batch copy / delete (up to 200; each path independent) |
| `/api/vyra-media/clipboard` | `POST` place files on the system clipboard (up to 100; workspace paths only) |

## Built on mature open-source projects

No reinventing wheels: heavy UI goes to established libraries and the Host side to mature base packages.

| Dependency | Purpose |
|---|---|
| [`yet-another-react-lightbox`](https://github.com/igordanchenko/yet-another-react-lightbox) | In-panel lightbox, video slide, zoom, thumbnails, counter, fullscreen (MIT) |
| [`lucide-react`](https://github.com/lucide-icons/lucide) | Icons (ISC) |
| [`fast-glob`](https://github.com/mrmlnc/fast-glob) | Workspace file scanning (MIT) |
| [`mime-types`](https://github.com/jshttp/mime-types) | Response media types (MIT) |
| [`range-parser`](https://github.com/jshttp/range-parser) | HTTP Range parsing (MIT) |
| [`markdown-it`](https://github.com/markdown-it/markdown-it) | Markdown rendering (MIT) |
| [`highlight.js`](https://github.com/highlightjs/highlight.js) | Code syntax highlighting (BSD-3-Clause) |

Playback controls use native browser `<video>` / `<audio controls>` rather than a second player. Full license text is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Installation

It is already in this repository's marketplace manifest — search for "File Manager" in the plugin marketplace to install.

You can also install directly from Git (use the commit pinned in the marketplace manifest for `<commit>`):

```sh
dsh plugin add "git+https://github.com/lanxiake/dsh-vyra-plugins.git#<commit>&path:/plugins/vyra-file-manager"
```

For local development, point the dependency in the profile's `package.json` at this directory:

```json
"dsh-vyra-file-manager": "link:E:/my-project/dsh-vyra-plugins/plugins/vyra-file-manager"
```

After installing, enable `dsh-vyra-file-manager` in the profile's bundles and restart DSH (Host-side `lib/` changes do not hot-reload).

## Development

```sh
# Install dependencies
pnpm install

# Rebuild the browser bundle (required after editing src/client)
pnpm run build:client

# Host route + client registration tests
pnpm test
```

`client.js` is the esbuild output of `src/client/`; do not edit it directly.

## File operation boundaries

- Rename, copy, move, and delete use the Host process filesystem, so they target the **local filesystem backend**; remote SSH backends are not supported for writes (scanning is local too).
- "Copy to…" and "Move to folder…" destinations must be folders inside the workspace; same-volume moves rename, cross-volume moves copy then remove the source; moving into itself or an existing target is refused, and the workspace root cannot be operated on
- "Copy file / Copy folder" writes the file list to the **system clipboard**: Windows uses `lib/clipboard.ps1` (WPF `SetFileDropList` + `Flush`), macOS uses `osascript` with `POSIX file`, Linux uses `xclip -t text/uri-list`; other platforms return an error rather than pretending success. Clipboard accepts only **workspace-relative paths** and at most 100 items per request
- "Reveal in file manager" and "open with system app" accept workspace paths only. On Windows, Explorer receives an **encoded file URL** (never a bare path): `explorer.exe` splits its own command line on commas and equals signs, so a bare path with spaces, `,`, `=`, or CJK characters opens "Documents" instead of the target folder — the old root cause of "nothing happened / wrong folder opened". Folders are opened directly; Explorer exit code 1 is treated as success
- Paths may be workspace-relative or **absolute** (session cards and `dsh-resource://file/absolute/…` addresses supply absolute paths); absolute paths go through the same containment check and anything outside the workspace is refused
- Delete uses the system recycle bin by default: Windows uses .NET `Microsoft.VisualBasic.FileIO` `SendToRecycleBin`, macOS moves to `~/.Trash` (renaming on collision), Linux uses `gio trash`; only when recycling fails does it return a hint allowing permanent deletion. `permanent: true` deletes permanently
- "Reference in composer" inserts an `@relative/path ` mention through the `conversation.input.left` composer bridge; dropping a file on the chat composer triggers the same reference
- Folder operations use the Host process filesystem too: copy / move recurse, delete goes to the system recycle bin
- Timeline thumbnails request images and videos only if they **still exist in the workspace**; missing files fall back to type icons without issuing empty requests
- HTML preview runs in an opaque-origin sandbox (`allow-scripts allow-forms allow-popups allow-modals allow-downloads`, **without** `allow-same-origin`): scripts run but cannot read this page's DOM, storage, or cookies
- External `<link rel=stylesheet>` / `<script src>` / `<img src>` references are proxied and inlined as `data:` URLs by the `html-asset` route: 2 MB per asset, 8 MB total, 5 s timeout per fetch, at most 32 occurrences of the same asset, CSS / JS / image / font types only, and remote fetches follow at most one HTTP redirect manually without credentials; failures keep the original reference so the page still renders
- Streaming responses are capped at 8 GiB, emitted in 1 MiB chunks, and support ETag and Range

## Docs and prototype

- [Design document](docs/设计文档.md)
- [Frontend prototype](prototype/index.html) (plain HTML/CSS/JS; open directly or with a static server)
- Prototype notes and screenshots: [prototype/README.md](prototype/README.md)

## Current limitations

Does not include server-side thumbnail generation, PDF first-page rendering, Office content parsing, drag-and-drop upload (only in-workspace drag-to-move / drag-to-composer reference is supported), remote SSH file writes, or audio waveforms (audio still shows a type icon in the timeline).

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)
