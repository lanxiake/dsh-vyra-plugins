# dsh-claude-artifacts

[简体中文](README.md) · **English**

The part the baoyu-design plugins (Claude Slides, Claude Design, Claude Design System, Claude Data, Claude Docs, Claude Motion, Claude Whiteboard, Claude Sheets) share for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): the **Artifacts** page in the sidebar, comments from their editors reaching the agent, and update notices for new plugin releases.

Each skill plugin (`dsh-claude-slides`, `dsh-claude-design`, …) depends on this package and its bundle patch mounts a row of it, so it comes with them and you normally never install it yourself.

It keeps running when a skill's own row is off, which is what lets a skill stay in one agent preset. See [docs/DETAIL.md](docs/DETAIL.md) (Chinese: [docs/DETAIL.zh.md](docs/DETAIL.zh.md)).

## What it does

- **The Artifacts page.** Adds **Artifacts** to the left sidebar: everything the agent has opened with one of these skills, each a click away from its conversation and editor.
- **Comments.** After the agent opens an editor, this package runs `comments <root> --wait` (again after each batch) and hands comments plus requests from page buttons to the agent, showing them as cards in the chat.
- **Updates.** When this package or a published baoyu-design skill plugin has a newer release, it offers the update and installs it through the app's plugin manager.
- **Remote devices.** When Harness is used from a browser on another device, opening an artifact or a comment thread gives a link that device can open as the editor's owner.

## Install it yourself

Only for plugins added from a folder, whose dependencies the app does not install. Add this folder first, then the others:

```sh
dsh plugin --profile web add link:/path/to/baoyu-design/dsh-plugins/dsh-claude-artifacts
```

Requires Node.js `>=20` and DSH `>=0.2.0-0`.

## What is inside

### Host half: `lib/index.js`

- **Artifact registry.** After an agent's skill `open` succeeds, the Host records the root folder, skill, session and time from the command result. Metadata lives in `$DSH_HOME/baoyu-design/artifacts`, thumbnails in `$DSH_HOME/baoyu-design/thumbnails`, and deleted items in `$DSH_HOME/baoyu-design/trash` (undoable). If the folder contains other files, deleting only removes it from the page and leaves the folder in place.
- **Comment watcher.** Runs `comments <root> --wait` for the opened editor and delivers comments and page-button requests (`requests`) through `commentMessage`: followup when the session is idle, inject otherwise. Retries after 5 seconds, gives up after 3 quick failures, and stops when the original session is gone. An existing wait for the same root is reused.
- **HTTP routes.** Serves `list`, `.open`, `.preview`, `.release`, `.thumbnail`, `.update`, `.delete`, `.restore`, `.updates` and `.install` under `/api/baoyu-design.artifacts`.
- **Skill script lookup.** Finds `skills/<skill>/scripts/artifact.mjs` inside the skill plugin's package even when that skill's own plugin row is off, so existing work still runs.
- **Update checks.** Asks the npm registry about this package and published skill plugins (the profile's configured registry with fallbacks, 8 s timeout, 6 min cache), supports the `dsh-claude-dashboard → dsh-claude-data` rename move, and reads release notes from each package's `baoyuDesign.releaseNotes`.
- **Node executable resolution.** Order: `config.node` on this package's row (must be an absolute path to an executable file) → Electron's bundled desktop runtime → `node` on `PATH` → the current Electron binary with `ELECTRON_RUN_AS_NODE=1`.
- **Remote device link.** Detects a non-loopback Host (or `x-forwarded-host`) and converts the editor's local link into one the current device can reach. `BAOYU_DESIGN_REMOTE_HOST` sets the hostname explicitly; `off` disables it.

### App window half: `lib/client.js`

- **Artifacts panel** (sidebar `sidebar.panellist`, order 20): grid/list view, search, sort and filter by type / date opened / sharing / pinned, type tiles for starting new work (with one-click install and prompt templates for missing skill plugins), pin, rename, copy link, delete with undo, thumbnails, open in the sidebar or a new tab, and remote-device notices.
- **Comment card**: the `baoyu-design-comment` node in a conversation, with **View thread** to open its editor.
- **Update offer**: the `baoyu-design.update` slot checks every 6 hours, installs through the app's plugin manager, and remembers dismissed versions in `localStorage`.
- Inline English and Chinese copy; `locale/*.json` provides plugin metadata.

### Other files

- `cordis.patch.yml`: the bundle layer that mounts the row `id: claude-artifacts`.
- `docs/DETAIL.md`, `docs/DETAIL.zh.md`: short feature descriptions.
- `SOURCE.md`, `NOTICE.md`, `LICENSE`: upstream source and licensing.

### Skill plugins covered

| Skill | Plugin package | Comments | Page requests | Published |
|---|---|---|---|---|
| `claude-slides` | `dsh-claude-slides` | yes | yes | yes |
| `claude-design` | `dsh-claude-design` | yes | yes | yes |
| `claude-design-system` | `dsh-claude-design-system` | yes | yes | yes |
| `claude-data` | `dsh-claude-data` | yes | yes | yes |
| `claude-docs` | `dsh-claude-docs` | yes (only when `@`-mentioned) | yes | no |
| `claude-motion` | `dsh-claude-motion` | yes | yes | yes |
| `claude-whiteboard` | `dsh-claude-whiteboard` | yes | no | yes |
| `claude-sheets` | `dsh-claude-sheets` | yes | yes | no |

## Configuration

In your profile's Cordis config or patch, on this package's row:

```yaml
- id: claude-artifacts
  config:
    node: /absolute/path/to/node   # optional; Node executable used for skill scripts and comments
```

Environment variables:

- `BAOYU_DESIGN_REMOTE_HOST`: hostname other devices use to reach Harness; `off` turns remote links off.
- `DSH_HOME`: if you use a custom DSH data directory, artifacts, thumbnails and trash move with it under `$DSH_HOME/baoyu-design/`.

## Known limits

- This repository carries a snapshot of upstream [baoyu-design](https://github.com/JimLiu/baoyu-design) `v2.16.0` (commit `ed5972b364f58c44fdc8777473ef038f5ca002c8`); see `SOURCE.md`. Upstream publishes build output only, so `lib/index.js` and `lib/client.js` are readable, unminified bundles rather than sources, and re-importing upstream replaces this directory wholesale.
- The license is not plain MIT in full: this package's own code is MIT, while Anthropic material (skill text, reference docs, the reconstructed editors, bundled engines and icon fonts) and third-party components are listed in `NOTICE.md`. Do not strip `NOTICE.md`.
- There is no test directory in this snapshot; upstream release notes live in `package.json`'s `baoyuDesign.releaseNotes`.
- The `comments` command belongs to each skill plugin's own script; this package only starts and forwards it.

## License

This package's own code and files are MIT; see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for the full terms and exceptions.

## QQ group

Questions, feature ideas, or just to see how others use it: join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
