[简体中文](README.md) · **English**

# FFmpeg

**Turn existing media into the output you need.**

Local FFmpeg media plugin for DeepSeek Harness (`>=0.2.2-rc.3`) with 11 tools: media probing, trimming and concatenation, preset transcoding, subtitle burn-in, audio/frame/subtitle extraction, speed/volume adjustments, storyboard contact sheets, and GIF export, with Windows-safe filter path escaping.

[![npm](https://img.shields.io/npm/v/dsh-ffmpeg)](https://www.npmjs.com/package/dsh-ffmpeg) [![downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ffmpeg-downloads.svg)](https://www.npmjs.com/package/dsh-ffmpeg) [![total downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ffmpeg-total-downloads.svg)](https://www.npmjs.com/package/dsh-ffmpeg)

**[Install](#install) · [Workflow](#start-using-it) · [Full guide](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.en.md)**

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-en-mobile-dark.svg">
  <source media="(max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-en-mobile-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-en-dark.svg">
  <img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ffmpeg/master/docs/assets/intro/workflow-en-light.svg" alt="Turn existing media into the output you need. · workflow illustration" width="100%">
</picture>

## Features

- **11 tools**: `ffmpeg_probe` (stream info including multiple video streams), `ffmpeg_cut` (stream-copy or re-encode trimming), `ffmpeg_concat` (2–20 clips; fills silence for silent clips when mixing audio/no-audio sources, and can re-encode to a unified canvas and frame rate), `ffmpeg_encode` (`bilibili-1080p` / `bilibili-4k` / `vertical-1080p` / `web-720p` presets with optional CRF, fps, and scale overrides), `ffmpeg_subtitle` (SRT/ASS burn-in), `ffmpeg_extract` (audio, frame sequence, single frame, subtitle stream), `ffmpeg_gif` (two-pass palette), `ffmpeg_frames` (batch stills by interval or time list, defaulting to an isolated `run-*` folder per run), `ffmpeg_storyboard` (contact sheet), `ffmpeg_adjust` (speed, volume, mute, rotation), and `ffmpeg_health` (ffmpeg / ffprobe self-check).
- **Look before cutting**: The storyboard contact sheet uniformly samples across the duration and assembles a PNG; configurable count (2–36, default 12), columns (1–6, default 4), cell width (160–640, default 320), and start/end range. It returns **requested seek times** per cell, not exact frame timecodes; it is not shot detection and may miss very short shots.
- **Source protection**: Never overwrites same-name outputs by default; appends `_1`, `_2`… instead. Even with `overwrite` enabled, inputs, subtitle sources, and their aliases (symlinks, junctions, hard links) are never overwritten.
- **Direct subprocess calls**: Every command is launched as an argument array with no shell; storyboard PNGs are assembled in a private temporary directory before publishing, and scratch files are cleaned up on failure or cancellation.

## Install

Open **Plugins** in the DSH desktop app and install `dsh-ffmpeg`. If the CLI is available:

```bash
dsh plugin --profile desktop add dsh-ffmpeg
```

For the web profile, replace `desktop` with `web`. Restart that DSH profile after installation. The package’s DSH requirement is `>=0.2.2-rc.3`.

## Start using it

No need to memorize raw FFmpeg flags — follow three natural steps:

1. **Check setup & drop media**: Ensure `ffmpeg` and `ffprobe` are installed locally (run `ffmpeg_health` first, or ask *"Check whether FFmpeg is ready"*) and place your video, audio, or `.srt` subtitle files in the workspace.
2. **Preview sampled frames visually (great for long recordings)**: When you don't know exact cut points, ask for a **contact sheet with sampled timestamps** first so you can pick start/end times visually.
3. **Describe the outcome & play back**: Ask in plain language to trim, join, compress, burn in subtitles, extract audio/subtitles, export a GIF, or adjust speed/volume/rotation. Same-name outputs are not overwritten by default (a numeric suffix is added); open and play the returned path to confirm video and audio.

Ready-to-copy prompts:

- **Find cut points**: `Generate a contact sheet with sampled timestamps for demo.mp4 first so I can pick which segment to keep.`
- **Trim & compress**: `Trim 01:15 to 03:40 from recording.mp4 and encode a lightweight H.264 720p MP4 for messaging/web sharing, keeping the original file.`
- **Burn subtitles & make a GIF**: `Burn subtitles.srt into talk.mp4, and export the first 6 seconds as a moderate-quality preview GIF.`

## Before you start

- Requires local FFmpeg / ffprobe; relative input/output paths resolve against the current session workspace and must be in an accessible location.
- Configure the `dsh-ffmpeg` row in the profile's `cordis.patch.yml`: when unset, `ffmpegPath` / `ffprobePath` fall back to `DSH_FFMPEG_PATH` / `DSH_FFPROBE_PATH`, then to `ffmpeg` / `ffprobe`; `timeoutMs` defaults to 300000 ms (5 minutes, range 10000–7200000); `graceMs` defaults to 15000 ms (1000–120000); `overwrite` defaults to `false` and only allows replacing ordinary same-name outputs when explicitly set to `true` (source files are still never overwritten).
- A custom frame-sequence output name must contain exactly one `%d` or `%0Nd` placeholder; `times` accepts at most 20 timestamps, and `every` mode defaults to a 100-frame limit (`maxFrames` 1–500).

Configuration, detailed tools and troubleshooting: [full reference](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.en.md).

## Plugin updates

Check updates at the bottom of the workbench or native plugin details. Automatic checks are on by default; **automatic installation is off**. You choose whether to install and when to restart. Suite-managed components update with their bundle. [Update behavior](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.en.md).

## Documentation

- [Full usage, configuration and limits](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/REFERENCE.en.md)
- [Release notes](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/CHANGELOG.md)
- [Validation scope and history](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/docs/VALIDATION.md)

## Feedback and contributions

If the plugin helps, a Star makes it easier for others to discover. Report problems or suggest improvements in [Issues](https://github.com/STARDUSTLC666/dsh-ffmpeg/issues); code and documentation [PRs](https://github.com/STARDUSTLC666/dsh-ffmpeg/pulls) are welcome. Include versions and reproduction steps, and remove credentials from reports.

## License

[MIT](https://github.com/STARDUSTLC666/dsh-ffmpeg/blob/master/LICENSE)

## Community

Questions, feature requests, or curious how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

<a id="what-it-does"></a>
<a id="requirements-and-configuration"></a>
