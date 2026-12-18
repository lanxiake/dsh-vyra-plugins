[简体中文](README.md) · **English**

# Remotion

> **Build, preview, and export 720p MP4 videos from React projects inside DeepSeek Harness.**

Ships with the **OP-DSH Hardware Multi-Track Director Console**, 13 official Remotion skills, 3 templates, official Studio preview, local rendering, and editable source archives.

[![npm](https://img.shields.io/npm/v/dsh-remotion)](https://www.npmjs.com/package/dsh-remotion) [![downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-remotion-downloads.svg)](https://www.npmjs.com/package/dsh-remotion) [![total downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-remotion-total-downloads.svg)](https://www.npmjs.com/package/dsh-remotion)

**[Features](#features) · [Install](#install) · [Workflow](#start-using-it) · [Full guide](https://github.com/STARDUSTLC666/dsh-remotion/blob/master/docs/REFERENCE.en.md)**

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-remotion/master/docs/assets/intro/workflow-en-mobile-dark.svg">
  <source media="(max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-remotion/master/docs/assets/intro/workflow-en-mobile-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-remotion/master/docs/assets/intro/workflow-en-dark.svg">
  <img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-remotion/master/docs/assets/intro/workflow-en-light.svg" alt="Turn React projects into videos from DSH. · workflow illustration" width="100%">
</picture>

## Features

| Pillar | Capabilities |
| :--- | :--- |
| **OP-DSH Director Console** | Recessed Live Stage Monitor (`16:9`/`9:16`/`1:1`, `TC` timecode & 24-LED matrix), tactile parameter strip & scrubbable Video/Caption/Pace timeline; one-click toggle to classic **Form** |
| **Official Skills & Templates** | 13 bundled official Remotion skills (pinned `4.0.545`) and 3 templates (Title card / Product card / Slideshow), project search, media ordering, archive restore, Recycle Bin move, and damaged-folder cleanup |
| **Studio Preview & Export** | Managed renderer setup (official CLI + `chrome-headless-shell`), official Remotion Studio motion checks, local 720p MP4 rendering & editable project backups |
| **Unified Themes & Fonts** | Adapted for DSH `>=0.2.2-rc.3` with 13 bright studio themes and 8 dual-layer font pairings (default: YouYuan Mono) synced across plugins |

<details>
<summary>See a workbench example</summary>

![Remotion workbench](https://raw.githubusercontent.com/STARDUSTLC666/dsh-remotion/master/docs/assets/intro/screen-en.webp)

Captured in a local DeepSeek Harness environment (Bright 8-Bit theme) with sample data.

</details>

## Install

Open **Plugins** in the DSH desktop app and install `dsh-remotion`, or use the CLI:

```bash
dsh plugin --profile desktop add dsh-remotion
```

For the web profile, replace `desktop` with `web` and restart DSH. Requires DSH `>=0.2.2-rc.3`.

## Start using it

1. **Create or open a project**: Open Remotion from the sidebar, click **New video** in the top bar or open an existing project, and enter the **OP-DSH Director Console** by default (toggle to **Form** mode anytime with one click in the top bar).
2. **Direct & scrub scenes**: Pick a canvas (`16:9` / `9:16` / `1:1`, all 720p at 24fps), template, and whole-second duration of 3–30s; edit lines in **Script**, then press `▶ Play` or scrub the Video / Caption / Pace tracks live.
3. **Organize media**: Save the project, then upload images in **Media**, optionally adding one background audio track and/or one muted background video; image order can be adjusted (slideshows follow that order, with at least two seconds per image).
4. **Prepare renderer & Studio**: Initialize the official renderer (CLI and `chrome-headless-shell`) in **Environment** on first use, then open Remotion Studio to verify motion.
5. **Export MP4 & keep backups**: Review title, canvas, duration, media count, revision, and renderer before rendering 720p MP4 locally; play or download it on the monitor, and find editable project backups and earlier exports in **Exports**.

### Example prompt

> Create a React video project. Confirm the structure and script, preview in Studio, then export MP4.

## Before you start

- Prepare the managed rendering environment in **Environment** on first use (downloads the official CLI and `chrome-headless-shell`; set `REMOTION_BROWSER_EXECUTABLE` to use a local browser); re-render after editing a project.
- **Projects & capacity**: Projects, media copies, and exports live in `DSH_HOME/data/dsh-remotion` (`~/.dsh` when `DSH_HOME` is unset). Up to 30 active projects can be kept; archiving frees an active slot while retaining media and exports; **Move to Recycle Bin** and **Clear archived** send items to your OS Recycle Bin where they can be restored; detected damaged project folders can be inspected and moved to the Recycle Bin without touching other projects.
- **Format & limits**: Landscape 1280×720, portrait 720×1280, square 720×720, all at 24fps, with whole-second durations from 3 to 30; project titles up to 72 characters and body text up to 360 characters; images support PNG/JPEG/WebP, plus one background audio track and one muted background video, with ≤20 MB per file and ≤40 MB per project; exports over 200 MB are rejected while the project is preserved.
- **Skills & runtime**: Bundled skills and renderer are pinned to `4.0.545` (all 13 official skills + license guide); plugin updates never overwrite existing user projects or lockfiles.
- If Desktop cannot detect installed Node/npm, verify its launch `PATH` (e.g., `/opt/homebrew/bin` or `/usr/local/bin`) and restart DSH. See [usage guide](docs/USAGE.en.md) and [skill sync](docs/SKILL-SYNC.md).

## Plugin updates

Check updates at the bottom of the workbench or native plugin details. Automatic checks are on by default; **automatic installation is off**. Suite-managed components update with their bundle.

## Documentation & feedback

- [Full usage, configuration and limits](https://github.com/STARDUSTLC666/dsh-remotion/blob/master/docs/REFERENCE.en.md) · [Release notes](https://github.com/STARDUSTLC666/dsh-remotion/blob/master/CHANGELOG.md) · [Validation history](https://github.com/STARDUSTLC666/dsh-remotion/blob/master/docs/VALIDATION.md)
- Stars, [Issues](https://github.com/STARDUSTLC666/dsh-remotion/issues), and [PRs](https://github.com/STARDUSTLC666/dsh-remotion/pulls) are welcome (strip credentials first).

## License

[MIT](https://github.com/STARDUSTLC666/dsh-remotion/blob/master/LICENSE)

## Community

Questions, feature requests, or curious how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

<a id="what-it-does"></a>
<a id="requirements-and-configuration"></a>
<a id="skills-and-runtime-versions"></a>
