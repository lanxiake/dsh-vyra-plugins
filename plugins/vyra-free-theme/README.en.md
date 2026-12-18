# dsh-vyra-free-theme — Themes and Skins for DSH

[![License](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.2.0--rc.1%20%7C%20%3E%3D0.2.1--rc.1-2563eb)](#faq)
[![Status](https://img.shields.io/badge/status-private%20%C2%B7%20source--only-lightgrey)](#installation)
[![Version](https://img.shields.io/badge/version-0.2.0-informational)](./package.json)

[简体中文](README.md) · **English**

Hot-swappable themes and skins for DeepSeek Harness: a compiled built-in skin, `theme.json` file themes, custom light/dark palettes, brand slots, static/animated/video/code wallpapers, sidebar styling and a personal image library, with a one-click return to the official look. Works on both the Web and Desktop profiles.

## Installation

Version **v0.2.0** is maintained as source: `package.json` is marked `private: true`, the plugin was delisted from the marketplace, and it is not distributed through npm or the marketplace, so do not install it remotely with `dsh plugin add dsh-vyra-free-theme`. Mount it from this repository instead:

```sh
# run in the dsh-vyra-plugins repository root
dsh plugin --profile web add ./plugins/vyra-free-theme
# DSH Desktop
dsh plugin --profile desktop add ./plugins/vyra-free-theme
```

Restart DSH and refresh the page after installing. The checkout ships built output in `lib/`, `themes/` and `assets/`; if you change `src/`, run `npm install && npm run build` in the plugin directory first.

Update: `git pull`, rebuild if source changed, and restart DSH; or `dsh plugin --profile web remove ./plugins/vyra-free-theme` and add it again. Uninstall:

```sh
dsh plugin --profile web remove dsh-vyra-free-theme
```

**DSH version requirement**: `dsh.engines.dsh` and peer dependencies require `>=0.2.0-rc.1 || >=0.2.1-rc.1`. Older DSH versions cannot install or load it.

## Available Appearances

| Choice ID | Source | Description |
|---|---|---|
| `official` | Built-in option, default | Restores official DeepSeek Harness branding, backdrop and favicon while keeping the switcher and official light/dark palettes |
| `meirenzhi` | Compiled built-in skin | Mortal's Journey · Beauty Chronicle: vermilion-and-gold light/dark palettes, frosted overlays, ambient motion and 6 bundled wallpapers |
| `lumii` | Bundled file theme (`themes/lumii/theme.json`) | Warm light/dark palette, rounded corners, translucent sidebar and coverage settings; a good starting point for custom themes |
| Any valid ID | User file theme | Placed in `<dataDir>/themes/<id>/theme.json`; discovered and registered at startup |

- **`official`** removes the extension theme's branding, backdrop and favicon and restores the official look. It never changes your Light / Dark / System preference.
- **`meirenzhi` (凡人修仙传 · Mortal's Journey: Beauty Chronicle)**: an **unofficial fan work** with no affiliation with or authorization from the copyright holders. The 6 bundled wallpapers ("Yuntai Gathering" group shot plus Mu Peiling, Ziling, Nangong Wan, Nangong Que and Yinyue) are AI-generated fan art. The brand mark uses owner-provided artwork, the BEAUTY badge is rendered in HTML/CSS, and fireflies use CSS pseudo-elements and radial gradients; no official artwork is bundled. Tagline: 云鬓花颜 · 霞衣夜月 · 凡尘问道.
- **`lumii`**: a schema v1 file theme by lanxiake, version 0.1.0; warm light/dark palette, `radius-lg` 12px, translucency Web 55 / Desktop 72, sidebar `frost` pack, `coverage` `{ shell: true, scopes: ["sidebar"] }`, slogan 天亮了，今天开场。 ("The light is up. So is the day.").
- Each theme ships light/dark palettes and follows the appearance setting automatically.

## Personalization Panel and Library

Click the gear beside a theme card to open that theme's personalization panel. Switching themes retargets the panel with live preview; on narrow windows it stacks below the theme list. The panel exposes these 4 fields directly (other `theme.json` fields are edited in the file or through the CLI):

| Field | What it does | Default |
|---|---|---|
| **Wallpaper** | Pick from the theme's built-in choices (such as the 6 meirenzhi wallpapers) or the personal library; delete library images | The theme's default or `null` |
| **Brand name** | Replaces the displayed brand name, one Chinese and one English copy (≤ 60 chars each) | Theme `brand.title` or `name` |
| **Slogan** | New-session guidance line, one Chinese and one English copy (≤ 40 chars each) | Theme `brand.slogans` |
| **Panel translucency** | 0–100%, driving panel tint, wallpaper scrim and blur; 0% exposes the wallpaper fully, 100% hides it completely | meirenzhi: Web 35 / Desktop 66; other themes use `translucency`, default Web 55 / Desktop 66 |

Notes:

- Edits apply immediately and auto-save after about 0.5 seconds. Two tabs stay in sync; while offline, write controls are disabled with retry, and conflicts show a save-failed notice instead of silently overwriting. Reset restores non-default fields for that theme only and lists the fields to be reset in a confirmation dialog.
- **Reset** appears only when overrides exist. Desktop uses an in-page `<dialog>` confirmation; Web keeps the native browser confirm.
- **Readability**: as translucency drops, text-bearing areas keep a permanent readable backing (text floor). meirenzhi introduces no wallpaper blur or global glass at or below its Web default of 35%; blur ramps smoothly above 35% to 12px at 100%.
- **Recovery mode**: if config files are damaged, the panel becomes read-only and offers recovery. Confirming rebuilds the index and quarantines bad files without deleting images in the personal library.
- **Panel layout**: the `wallpaper` grid shows the first 18 library items inline and folds the rest behind a "N more" button.

### Library Upload Rules

- Multi-select uploads are processed one by one with per-file progress and errors; the library has no count cap and is shared by all themes.
- Accepts PNG / JPEG / WebP / GIF; ≤ 20MB each, ≤ 40 million pixels, GIF ≤ 12 million pixels; animated WebP and SVG are rejected.
- Before deleting a referenced image or clearing the library, the panel lists every affected theme and field and asks for confirmation. The server rebuilds asset paths from trusted metadata and never uses raw request filenames to locate files.

## theme.json (schema v1)

A user theme lives at `<dataDir>/themes/<id>/theme.json`; the directory name must equal `id`. `theme.json` is the single source of truth and the CLI is a careful editor around it. Validation is fail-closed: every problem is reported with a stable code and path, and a theme with any issue is not registered, without affecting other themes. Bundled themes live under the package's `themes/<id>/theme.json` and are read-only; on an ID collision the built-in theme wins.

Only these top-level keys are accepted (unknown keys fail):

| Key | Description |
|---|---|
| `schema` | Must be `1` |
| `id` | 2–40 lowercase letters/digits/hyphens, starting with a letter |
| `name` | `{ zh, en }`, two non-empty strings, ≤ 60 chars each |
| `author` / `version` | Optional metadata |
| `brand` | `{ title?, mark?, favicon?, slogans?, heroMark? }`; `title` and `slogans` are `{zh,en}` (≤ 40 chars each); `mark` / `favicon` / `slogans` are theme assets or inline data; `heroMark` is `auto` (image when `mark` exists, otherwise a neutral ring) / `ring` / `text` / `none` |
| `colors` | Required `{ light, dark }` with identical token sets on both sides; tokens match `--[a-z0-9-]+` and values are ≤ 64 chars; `--dsw-alias-bg-base` is required and must be `#RRGGBB`; riding tokens (`--dsw-alias-bg-base`, `--dsw-alias-bg-layer-1/2/3`, `--dsw-alias-bg-module-platform`, `--dsw-specific-sidebar-fill`) must be `#RRGGBB` so alpha follows translucency |
| `shape` | Optional token table of strings ≤ 64 chars (for example `--dsw-alias-radius-lg`) |
| `translucency` | `{ web?, desktop?, baked? }`, 0–100; defaults `web: 55`, `desktop: 66`; `baked` may only name riding tokens and values are 0–100 |
| `wallpaper` | Static `image`, `animated`, `video` or `code`; see below |
| `coverage` | `{ shell: boolean, scopes: ("sidebar" \| "topbar" \| "rightpanel")[] }`, defaults `{ shell: false, scopes: ["sidebar"] }` |
| `sidebar` | `{ pack?, surface?, blur?, radius?, density?, icon?, states?, divider?, background? }`; `pack` is `inherit` / `frost` / `hairline` / `obsidian` / `neon`, `surface` is `inherit` / `solid` / `frost` / `wallpaper` / `custom`, `density` is `compact` / `cozy` / `comfortable`, `blur` is an integer 0–24, `radius` is `{ card, item }` (integers 0–32), `icon` is `{ light, dark }`, `states` overrides state colors, `divider` is `{ color, style? }` (`solid`/`dashed`/`none`), `background` is `{ light, dark? }` |
| `decorations` | Optional array of theme decoration extensions |

### Wallpaper Kinds

- **`image`**: `{ kind: "image", light?: { src, ... }, dark?: { src, ... } }`, at least one side; image extensions `.webp`, `.png`, `.jpg`, `.jpeg`, `.avif`, `.gif`.
- **`animated`**: same shape as image, but only `.gif` and `.webp` animations are accepted.
- **`video`**: `{ kind: "video", light?, dark? }` where each side is `{ src, poster?, overlay?, blur? }`; `src` must be `.mp4` or `.webm`, `poster` is an optional image path; the player is muted and looping, swaps with light/dark, and stops under `prefers-reduced-motion`.
- **`code`**: `{ kind: "code", entry }` where `entry` is a `.js` file inside the theme directory; mounted as a script-only sandboxed iframe with a watchdog fallback.
- Assets are resolved relative to the theme directory and served through `/dsh-vyra-free-theme/theme/<themeId>/<path>`; theme assets cannot escape the theme directory.

## Sidebar, Coverage and Runtime

- **Sidebar presets** provide 5 packs plus per-field overrides for surface, blur, radius, density, icon colors, state colors, divider and custom background. Unspecified values derive from the theme's own palette. The runtime tags sidebar interactive elements and emits scoped CSS instead of depending on upstream css-module class names that change between builds.
- **Coverage** `coverage.scopes` controls which regions the theme paints (`sidebar`, `topbar`, `rightpanel`); `coverage.shell` controls shell coverage.
- **Wallpaper layers**: static/animated art is painted via `body::before`; video uses a real `<video>` node; code art uses a sandboxed iframe. Switching to an image-less theme or `official` unmounts the corresponding layers.
- **Desktop**: the profile is detected by whether cwd is `$DSH_HOME/profiles/desktop`. On Windows Desktop (`html[data-windows-titlebar]`) the shell uses the opaque skin base color and the wallpaper shows only in the conversation area; fullscreen right panels and plugin panels use the solid skin base, and the scroll-fade seam is removed to avoid stacking; `prefers-reduced-motion` stops ambient animations.
- **Brand seats**: `sidebar.brand.mark` / `sidebar.brand.name` and `conversation.hero.brand.mark` are driven by the theme's `brand` config.

## Switcher and Selection

The sidebar registers `sidebar.footer.action` / `skins-switcher` (order 4), labelled 「主题切换」 / "Theme Switcher". The popover contains:

1. **Appearance**: Light, Dark, System — uses the official theme service and stays in sync with Settings → General → Appearance.
2. **Choose Skin/Theme**: `official` first, then the compiled skin, bundled file theme and user themes, each with a gear button that opens that theme's personalization panel. Clicking applies and persists immediately while the popover stays open.

Selection rules and persistence:

- With no saved choice, the default is `official`.
- The host stores `{ skinId, updatedAt }` in `selection.json`, which is authoritative. The `?skin=<id>` deep link wins over the saved choice, and `?skin=default` is a legacy alias for `official`.
- Local `localStorage` key `dsh-vyra-free-theme:active` is the fallback before host selection syncs. Host selection is adopted again once late-loaded file themes are registered; unknown or removed theme IDs are ignored and selection returns to an available choice.
- URL examples: `/?skin=official`, `/?skin=lumii`, `/?skin=meirenzhi` or any user theme ID.

## Data Directories and Migration

| Profile | Data directory | One-time legacy copy source |
|---|---|---|
| Web | `$DSH_HOME/dsh-vyra-free-theme/` | `$DSH_HOME/dsh-skins` |
| Desktop | `$DSH_HOME/vyra-free-theme-desktop/` | `$DSH_HOME/dsh-skins-desktop`, then `$DSH_HOME/dsh-skins` |

- Legacy data is copied only once, when the target directory does not exist: files go to a same-parent staging directory which is atomically renamed into place. The **legacy directory is never moved or modified**, and the two stores stay independent afterwards. A failed copy leaves no half-published target.
- Data directory contents: `themes/<id>/theme.json` (user themes and assets), `selection.json` (current choice), `state.json` (personalization overrides and library metadata), `assets/u_<hex>.<ext>` (uploaded library files), `quarantine/` (bad files isolated by recovery mode).
- Writes are serialized and revisioned; concurrent edits merge per field, conflicts return 409 for retry. Config and library live in the data directory, physically separate from the plugin install directory, so upgrading or reinstalling the plugin never deletes them.

## CLI (vft)

`vft` is a theme editor for humans and agents. The package's `bin/vft` is a POSIX launcher; on Windows or directly with Node use `node cli/vft.mjs` (or the built `node lib/cli.mjs`). Every command supports `--json` and `--profile web|desktop` (inferred from which data directory exists by default).

```text
vft theme list|show|create|rename|delete|apply|reset|export|import
vft wallpaper list|add|set|gen|video
vft sidebar list|set|tune
vft colors suggest <id> [--apply] [--seed #RRGGBB]
vft brand set <id> --title … --title-en … --slogan … --mark …
vft appearance set <id> --translucency-web 45 --coverage-shell on --scopes sidebar
vft theme check [id…] [--json]
vft reset
```

Common semantics:

- `theme create --from <id> --id <new>` creates a user theme from a built-in or user theme; `theme apply <id>` writes `selection.json`; `theme reset <id>` clears only that theme's personalization overrides; `theme delete` requires `--force`; `theme export` / `theme import` move a theme between directories.
- `theme check` validates a theme and scores its palette; it exits with code 2 on errors or when the color gate fails.
- `wallpaper add/set` adds images to a theme and sets the light/dark sides; `wallpaper list` shows the current wallpaper. Hidden from top-level help are `wallpaper recipes`, `wallpaper art` and `wallpaper anim`: `recipes` lists procedural art recipes, `art` renders stills, and `anim` renders animated wallpapers (needs `ffmpeg`, via `--ffmpeg` or `FFMPEG_PATH`).
- `wallpaper gen` calls a local ComfyUI running Qwen-Image text-to-image; address/auth come from `COMFYUI_URL` / `COMFYUI_AUTH` or `--comfy-url` / `--comfy-auth`.
- `wallpaper video` calls a local ComfyUI running HunyuanVideo 1.5 image-to-video; the input is the theme's existing image or `--image`, with optional `--prompt`, `--seconds`, `--fps`, `--size`, `--seed`; it outputs an `.mp4` plus poster and writes `theme.json`.
- `sidebar list/set/tune` lists or sets sidebar packs and tunes blur, radius, density and icon colors; `colors suggest` proposes palettes; `brand set` edits brand data; `appearance set` edits translucency and coverage; `vft reset` returns to the official theme.
- Exit codes: `0` success; `2` validation or color gate failed; `3` confirmation needed or a dependency is missing (for example `ffmpeg` / ComfyUI); `1` general error.

## HTTP Routes and Security

The plugin registers these local host routes, all guarded by a DSH browser-trust fence:

| Method | Path | Purpose |
|---|---|---|
| GET / PATCH | `/dsh-vyra-free-theme/config` | Read snapshot / apply field operations to personalization and library with revision checks |
| GET | `/dsh-vyra-free-theme/themes` | List discovered, valid file themes plus per-theme problems |
| GET (prefix) | `/dsh-vyra-free-theme/theme/<themeId>/<path>` | Serve assets inside a file theme directory after strict validation |
| GET / POST | `/dsh-vyra-free-theme/selection` | Read / write the host's current theme selection |
| POST | `/dsh-vyra-free-theme/recovery` | Confirm recovery mode: rebuild index and quarantine bad files |
| GET / POST | `/dsh-vyra-free-theme/library` | Read snapshot / upload library images |
| DELETE (prefix) | `/dsh-vyra-free-theme/library/<assetId>` | Delete a library image and report affected themes |
| GET (prefix) | `/dsh-vyra-free-theme/assets/<file>` | Serve bundled wallpapers and library assets |

The trust fence requires a trusted local origin: a loopback `Host` must come from a loopback TCP peer; other hosts must be in the host-provided `trustedHosts`; `Sec-Fetch-Site: cross-site` is rejected; if an `Origin` header is present it must match `Host`; when the official `connection.requestRejection` is available it runs first, and errors fail closed with 403. JSON config responses are `no-store`; asset responses are immutable-cache friendly. Uploads enforce size limits plus magic-number and pixel checks, and all paths are rebuilt from server-side trusted metadata. Routes mount once `webServer` is ready; a mount failure does not prevent the rest of the plugin from starting.

## Build and Tests

```sh
npm run build          # build lib/client.js, lib/index.js and lib/cli.mjs
node cli/vft.mjs --help
npm test               # node --test tests/*.test.mjs
npm run verify:colors  # palette checks
npm run check          # build + syntax checks + tests + verify:colors
```

Keep this README and the Chinese README paired:

```sh
node scripts/verify-readme-pairing.mjs --write   # write hashes after editing both READMEs
node scripts/verify-readme-pairing.mjs           # verify README.i18n.yaml matches
```

## FAQ

**Which DSH versions are supported?**
`package.json` declares `dsh.engines.dsh` and peer dependencies `>=0.2.0-rc.1 || >=0.2.1-rc.1`. Older DSH versions fail the dependency gate; later builds in the same line are not specifically promised unless verified.

**Is the Desktop profile supported?**
Yes. Web and Desktop have independent installs and data directories. Windows Desktop uses opaque chrome plus a conversation-area wallpaper and handles fullscreen right/plugin panels; other desktop platforms fall back to the Web form.

**Why is there no "check for updates" button?**
The switcher does not self-update. In source form, update via `git pull`, rebuild if needed, and restart DSH.

**How do I get fully back to the official interface?**
Pick "DeepSeek Harness (Official)" in the switcher, open `/?skin=official`, or run `vft reset`. It removes extension branding, backdrop and favicon, keeps the switcher, and leaves Light/Dark/System untouched.

**Why do the sidebar and composer keep some backing at 0%?**
That is the readability text floor: the sidebar column, composer and text-bearing areas keep a minimum backing so text stays readable over the exposed wallpaper. 0% means "fully transparent except the text backing".

**Does the appearance preference sync across browsers?**
On the local browser where DSH runs, selection and personalization are persisted by the host and shared; remote browsers fall back to local `localStorage` and adopt the host state once synced.

**Do personalization settings survive upgrades?**
Yes. Themes, selection, overrides and library live in the `$DSH_HOME` data directory, while upgrades only replace the plugin install directory. If disk corruption occurs, recovery rebuilds the index and quarantines bad files without deleting library images.

## Known Limits

- Do not enable multiple visual skin plugins that paint the body background, brand slots or favicon at the same time; they may override each other.
- `meirenzhi` is an unauthorized fan work and its 6 bundled wallpapers are AI-generated fan art with no affiliation to the copyright holders; assess usage accordingly.
- Code wallpapers run as a script-enabled sandboxed iframe, so only load trusted `.js` files. Other wallpapers and uploads pass magic-number/pixel validation, but you remain responsible for the rights to uploaded content.
- Animated and video wallpapers respect `prefers-reduced-motion`: animation/video stops and only a still poster/background is shown.
- `wallpaper gen` / `wallpaper video` require a reachable local ComfyUI with the relevant model/workflow, and `wallpaper anim` requires `ffmpeg`; when missing, the CLI exits with code 3 and creates no fake files.
- Windows Desktop trade-off: fullscreen right panels use the solid skin base and do not show the wallpaper through; non-Windows desktops do not enable that shell alignment.

## License

[MIT](./LICENSE)

## Community

Questions, feature requests or just curious how others use it? Join the QQ group: 1121362543.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
