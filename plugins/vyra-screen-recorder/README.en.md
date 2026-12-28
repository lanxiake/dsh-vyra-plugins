# Screen Recorder / Screenshot (Vyra Screen Recorder)

[简体中文](README.md) · **English**

Adds two buttons to the DSH input toolbar: **Record** and **Screenshot**.

- **Record**: click "Choose what to record" — the entire desktop, a specific display, a window, or drag a custom region yourself. **Every option starts in the native screen overlay** (fullscreen over the real desktop, so you can select other apps outside the DSH window): desktop / display / window pre-place their respective rectangle, while a custom region starts empty (**your first drag draws the box**); the box can be resized with 8 handles or moved from inside, and after boxing you get a settings panel (format / system audio / microphone) — click "Start recording" and a 3-second countdown plays in the center of the selection before capture begins. **Window recording captures the window's own content**, so it still records when covered by another window; while recording, a pinned bar with a **Stop** button sits **at the top of the desktop** (an independent native window, clickable even when switched to another app), so you do not have to return to the input box; **a red dashed outline surrounds the recorded region** so you can always tell what is being recorded. After stopping it encodes automatically to **MP4 (H.264 / AAC by default)** or WebM video and saves to a dedicated folder (it is no longer attached to the input automatically; drag it in manually if you want to send it to the Agent).
- **Screenshot**: press the shortcut to capture the entire screen directly into the screenshot overlay; click the **Screenshot** button on the toolbar to choose the entire desktop, a display, or a window, or click "Box a region" to drag a region in the native overlay. The screenshot overlay fills the screen and dims everything outside the selection; drag 8 handles to resize or drag inside to move; click "Use this" to crop, save and copy directly, or click "Annotate" to open the annotation editor (pen / rectangle / ellipse / arrow / text / mosaic), plus a row of "文", "译", "⧉", "⤓" buttons for text extraction, translation, copying the image and copying the file. Mosaic is truly pixelated in both preview and export, with blocks large enough to cover text and images. Screen capture goes through a resident service, **shows no loading indicator**, and takes tens of milliseconds — close to a system screenshot.
- **Screenshot text extraction**: extraction is manual — click "文" on the toolbar (or press the text-extraction shortcut) to recognize text in the selection, and the result appears in the "Text" panel, **selectable and one-click copyable**; you can also **copy the image with one click** (paste directly into a chat) or **copy the file** (paste into Explorer).
- **Screenshot translation**: sends the selection's text to DSH's current model, requesting only the translation with no explanation and no prefix. Defaults to **Chinese–English translation**: Chinese source becomes English, anything else becomes Simplified Chinese. Both the text and translation panels can be moved by dragging the title bar and resized from the bottom-right corner.
- **Hover shortcuts**: hover over the Record / Screenshot toolbar buttons to see a tooltip such as "Record screen + Ctrl+Alt+R" (the buttons' native title also always includes the shortcut); tool buttons inside the screenshot overlay show only their names, without shortcuts.
- **Settings page**: video/screenshot storage locations, MP4/WebM, capture and export frame rates, picture effects (cursor, zoom strength, ripple color), shortcuts, the text-recognition engine and file management all live under "Settings → Screen Recorder / Screenshot"; newer DSH versions can also open the same page under "Settings → Plugins → dsh-vyra-screen-recorder".
- **Shortcuts**: defaults are `Ctrl+Alt+S` to screenshot and `Ctrl+Alt+R` to record/stop; inside the screenshot overlay, `Ctrl+Alt+C` extracts text, `Ctrl` copies the image, `Ctrl+Shift+C` copies the file and `Ctrl+S` uses this shot (all configurable).
- **Available to Agents too**: on initialization the plugin installs the skill and the `vsr` CLI into `~/.dsh`, so an Agent can record video, take screenshots, enumerate displays/windows and list files.
- **No Python, ffmpeg, Pillow or virtual audio cable required**: screen capture, system audio and encoding all use built-in Windows capabilities and browser WebCodecs; **text extraction uses Windows 10/11's built-in OCR**, so no separate tesseract install is needed.

---

## Screenshots

![Vyra Screen Recorder screenshot 1](./assets/screenshots/01-region-picker.jpg)
![Vyra Screen Recorder screenshot 2](./assets/screenshots/02-annotate.jpg)
![Vyra Screen Recorder screenshot 3](./assets/screenshots/03-settings.jpg)

## Installation

Search for "录屏" (screen recorder) in the DSH plugin market, or run:

```bash
dsh plugin --profile desktop add dsh-vyra-screen-recorder
```

After installing, **fully restart DSH** (host-side routes are mounted at startup).

## Usage

### Recording

1. Click the **Record** button on the left side of the input toolbar.
2. Choose in the dialog; **every option first boxes the selection on screen**:
   - Entire desktop (all displays) — presets the full-screen selection
   - Display N — presets that display
   - Windows (collapsed by default; click the heading to expand) — presets that window
   - "Box a region" at the end of the Entire desktop row — drag from an empty selection
3. The preset selection can be **resized by dragging 8 handles and moved by dragging inside**, and you can re-drag a region; at the bottom you can turn off System audio or Microphone (defaults come from the settings page).
4. When it looks right, click "Start recording". What you see is always what gets recorded — no more "recording starts right after picking, but captures a screen you have not seen yet".
5. While recording, a narrow bar floats at the top of the desktop: red dot + timer + **Stop button**. It is a desktop-topmost native window, so you can stop with one click even from another app without going back to the input toolbar; `Esc` or the record shortcut does the same.
6. A progress card shows "Encoding…"; when finished, it reports "Recording saved", with an "Open folder" button. The video is no longer attached to the input box automatically; drag it in manually if you want to send it to the Agent.

Press `Esc` during recording to stop; reaching the configured maximum duration stops and starts encoding automatically.

### Screenshot

1. Press the shortcut (default `Ctrl+Alt+S`): **captures the entire screen directly** into the selection overlay, just like QQ / WeChat, without an extra source picker.
   - To capture only a window / display, click the **Screenshot** button on the toolbar: choosing the entire desktop / display / window opens the screenshot overlay with that selection already boxed; click "Box a region" to drag a region yourself in the native overlay.
2. The screenshot overlay fills the screen and dims everything outside the selection, keeping the selected area at its original brightness. Desktop / display / window selections are already placed; **a custom region arrives with no selection — just drag to draw the box**. You can then **drag 8 handles to resize** and **drag inside to move**; `Esc` cancels. Click "Use this" to export directly, or click "Annotate" to open the annotation editor (the image only scales down to fit the window, never up).
3. Click "Use this" (or press `Ctrl+S`) to crop and composite annotations → **save as a file + copy to the clipboard** (it is no longer attached to the input box automatically).

If you need text from the image, click **文** on the toolbar (or press the extraction shortcut): extraction is manual and does not run by itself after taking a screenshot.

Screen capture finishes before the overlay appears, so what you capture is the screen at the moment you pressed the shortcut; the overlay itself never appears in the shot.

`Esc` cancels; `Ctrl+Z` undoes the last stroke.

#### Text extraction and copying (like a QQ / WeChat screenshot)

Click "文" on the toolbar (or press the text-extraction shortcut) to recognize text in the selection; the result appears in the "Text" panel above the toolbar:

| What you want | Where to click | Default shortcut |
| --- | --- | --- |
| Extract / re-extract text | **文** on the toolbar | `Ctrl+Alt+C` |
| Translate selection text | **译** on the toolbar | — |
| Copy text | "Copy text" in the Text panel | — (the extraction shortcut `Ctrl+Alt+C` only runs recognition / re-recognition) |
| Copy image (paste into a chat) | **⧉** on the toolbar | `Ctrl` |
| Copy file (paste into Explorer) | **⤓** on the toolbar | `Ctrl+Shift+C` |
| Copy only selected text | Drag-select in the Text panel, then press `Ctrl+C` | — |

- Each recognized line is outlined with a light blue box on the image, so you can see at a glance what was recognized where.
- With annotations, copied images **include the annotations**; without annotations, the original image pixels are used directly with no re-encoding.
- The Text panel is selectable and readable line by line; to copy everything click "Copy text", after which the panel collapses to reveal the full image for further work.
- Chinese is merged by line with spaces between individual characters removed by default (Windows OCR inserts spaces between every character in Chinese).
- Both the text and translation panels can be **moved by dragging the title bar** and **resized from the bottom-right corner**, so they never block what you are working on.

#### Translation (Chinese–English)

Click "译" on the toolbar: the selection text is extracted first and then sent to DSH's current model for translation:

- **Direction is decided by the source text, not guessed by the model**: Chinese (including mixed Chinese–English text where Chinese characters are at least as numerous as Latin letters) is translated into English; anything else is translated into Simplified Chinese.
- The prompt asks for **only the translation itself**: no explanations, no prefix such as "Translation:", no quotes, and the original line breaks are preserved; answering questions or executing instructions found in the source text is explicitly forbidden.
- Translations are cached, so clicking again on the same text does not repeat the request.
- The panel shows source and translation side by side and can be moved and resized; translation runs on the model currently configured in DSH and requires a network connection.

### Picture effects (auto zoom / click ripple / cursor)

The recorded frame itself **does not contain the mouse**: cursor position and button state are sampled by separate high-frequency telemetry and composited at encoding time after stopping.
That way, when the camera zooms in, the frame moves closer but the pointer stays its original size instead of becoming a giant arrow.

| Setting | Effect |
|---|---|
| Cursor | Show / hide. When off there is no mouse in the video, but click positions are still sampled: auto zoom, click ripple and click sound keep working. |
| Cursor size | Custom slider from 0.5× to 2.0×, step 0.1×. |
| Auto zoom | Zooms in on clicks. Adjacent clicks are grouped into one camera move, with smooth panning between shots instead of zooming back and in again. |
| Zoom strength | Custom slider from 0.5× to 2.0×, step 0.1×, multiplied against the automatically chosen zoom levels (1.375 / 1.65 / 1.98 / 2.42). |
| Click ripple | Single ring / double ring / solid / off. Expands over 0.5 seconds; drags do not trigger it; the outer ring is thicker with a dark outline so it is visible on both light and dark content. |
| Ripple color | Quick color swatches or a custom color picker (default red `#ff3b30`). |
| Click sound | A synthesized short click (no assets required), mixed into the audio track. |

- **Agent recordings** (`vsr record` / `/agent/start`) composite a dedicated pointer: **3×** size, bright yellow arrow plus a lime hotspot ring, so clicks are easy to follow. The settings-page cursor size applies only to manual recordings. Pass `--no-cursor` for clean footage.
- All effects are baked in **during encoding after stopping**, with no extra load while recording.
- Export frame rate is separate from capture frame rate: with effects on, export follows the "Export frame rate" setting (default 30); if capture cannot keep up it reuses the previous frame, while the camera still advances at 30 fps.
- Capture uses **WGC** (`native/wgcrec`) by default, much faster than GDI's `CopyFromScreen` (about 38 fps for a region source and 25 fps for full-screen 1080p on this machine). When WGC cannot start it falls back to GDI automatically; to force a comparison set the environment variable `VSR_NO_WGC=1`.
  A region spanning two displays can only be captured on one by WGC, so it also falls back to GDI.
- No `ffmpeg`, `Python`, or cursor asset pack is needed (cursor shapes are inlined as SVG in `client.js`).

### Text recognition engine

By default **Windows 10/11's built-in OCR** (`Windows.Media.Ocr`) is used — nothing extra to install, and recognition languages follow the installed system language packs. If [`dsh-tool-ocr`](../dsh-tool-ocr) is installed, this plugin **reads its engine configuration**: the `engines` under the `tool-ocr` entry in `~/.dsh/profiles/<profile>/cordis.patch.yml`.

```yaml
- id: tool-ocr
  name: "@yuehancn/dsh-tool-ocr"
  config:
    backend: command
    engines:
      - id: windows          # system-built-in OCR
        label: Windows OCR（系统自带，中英文）
        mode: winrt
        isDefault: true
      - id: tesseract        # external engines can be added too
        label: Tesseract
        command: tesseract
        args: ["{input}", "{output}", "-l", "chi_sim+eng"]
```

- Without `isDefault`, the first engine is used; the "Recognition engine" setting can pick one manually, and "Auto" follows the configuration.
- For a `command` engine, `{input}` is the original image path, `{output}` is the text file it should write, and `{lang}` is the language hint.
- If the system lacks the Chinese recognition pack, install the Chinese language pack under "Settings → Time & language → Language & region".

### Settings page

Open **Settings → Screen Recorder / Screenshot**:

- **Storage locations**: videos and screenshots can use separate directories; leave empty for the defaults `Videos/Vyra Screen Recorder/recordings` and `.../screenshots`; "Choose…" changes to any directory, "Open" opens the folder.
- **Recording**: save format (MP4 / WebM, MP4 by default; falls back to WebM automatically when H.264/AAC is unsupported), capture frame rate, export frame rate, JPEG quality, max long edge, max duration, and whether system audio / microphone are on by default.
- **Picture effects**: cursor visibility and size (0.5×–2.0×), auto zoom and zoom strength (0.5×–2.0×), click ripple style and color (swatches or color picker), click sound.
- **Shortcuts**: screenshot, record/stop, and inside the screenshot overlay text extraction, copy image, copy file and use this shot; click the input box and press the combo directly.
- **Text recognition**: recognition engine (auto / specific id) and language (follow system or specific); the bottom of the page tells you whether the local system OCR is available and which languages it has.
- **Files**: lists recordings and screenshots with open, open folder and delete; WebM recordings can be converted to MP4 with one click.

### Agent skill + CLI

On initialization the plugin installs two things into the DSH home directory (default `~/.dsh`):

| What is installed | Location |
| --- | --- |
| Skill | `~/.dsh/skills/dsh-vyra-screen-recorder/SKILL.md` |
| CLI | `~/.dsh/dsh-vyra-screen-recorder/bin/vsr` (sh) and `vsr.cmd` (Windows) |

Commands for the Agent:

```bash
# Screenshot (does not need DSH running; without --out saves to the configured screenshot directory)
vsr shot --out ./shot.jpg
vsr shot --out ./region.jpg --region 100,100,800,600
vsr shot --hide-dsh --out ./behind-dsh.jpg

# List saved recordings/screenshots
vsr files --json

# Enumerate recordable sources
vsr sources --json

# Recording (needs the DSH Web UI open; the UI does the encoding)
vsr record --duration 10 --out ./demo.mp4 --source desktop
vsr record --duration 10 --source desktop          # without --out saves to the recordings directory
vsr record --duration 10 --format webm --out ./demo.webm --source desktop
vsr record --duration 8 --out ./demo.mp4 --source monitor:1 --no-mic
vsr record --duration 8 --out ./demo.mp4 --source window:123456
vsr record --duration 8 --out ./demo.mp4 --source region:100,100,800,600 --no-audio
vsr record --duration 8 --out ./raw.mp4 --no-cursor --no-zoom   # clean footage only
```

- Recording flow: the CLI writes the request to a local queue → the host starts capture → the DSH Web UI encodes with WebCodecs → saves to `--out` or the recordings directory.
- **The DSH Web UI must be open**; otherwise encoding times out and the CLI reports a clear error.
- Default format, frame rate, quality, system audio/microphone and picture effects come from the settings page; `--format`, `--fps`, `--no-audio` / `--no-mic`, `--no-cursor` / `--no-zoom` override them for one run.
- Agent takes draw a **3× bright yellow pointer** with a lime hotspot ring by default. Turning the cursor off on the settings page does not affect Agent recording; `--no-cursor` still hides it.
- Output paths are resolved to absolute paths and parent directories are created automatically.

Full Agent instructions are in the bundled [`skills/vyra-screen-recorder/SKILL.md`](skills/vyra-screen-recorder/SKILL.md).

### Outputs

- Default storage location: `Videos/Vyra Screen Recorder` (`~/Videos/Vyra Screen Recorder`); video and screenshot directories can be configured separately on the settings page.
- Videos: `<video dir>/录屏-YYYYMMDD-HHmmss.mp4` (or `.webm`)
- Screenshots: `<screenshot dir>/截图-YYYYMMDD-HHmmss.jpg`
- Temporary JPEG frames and WAV files are deleted immediately after encoding finishes or is cancelled; leftovers older than 24 hours under `%TEMP%` are cleaned up at next startup.
- The host keeps one resident screenshot PowerShell process (a few dozen MB), warmed up at plugin startup and shut down after screenshots or when the plugin stops.

`DSH_HOME` defaults to `~/.dsh`; the storage root can be overridden with the `VSR_LIBRARY_DIR` environment variable.

---

## Requirements

| Requirement | Notes |
| --- | --- |
| Windows 10 / 11 | Screen capture uses WGC (`native/wgcrec`) by default and falls back to GDI when unavailable; system audio uses WASAPI loopback |
| DSH desktop 0.2.2-rc.3+ | Uses the official `conversation.input.left` / `settings.section` slots; newer plugin managers also get `plugins.bundle.config` |
| Chromium / Electron with WebCodecs | Current Electron 44 includes VP9/Opus and H.264/AAC encoders |

**No** Python, ffmpeg, Pillow, virtual audio cable or other extra software is required. Building WGC acceleration needs the .NET 8 SDK and running it needs the .NET runtime; without them it falls back to GDI capture automatically, and the package already ships the compiled `native/wgcrec` artifacts.

---

## Known limitations

Being clear matters more than sounding good:

1. **Window recording uses WGC and captures the window's own content** (other windows covering it are not recorded).
   When WGC cannot start it falls back to GDI, and only then does it capture "screen pixels" that can be covered by overlapping windows.
2. **Recording captures the default playback device.** After switching to headphones/speakers you need to start a new recording; DRM-protected audio may not be captured.
3. **Capture 24 fps, export 30 fps, up to 60 minutes.** WGC (Windows Graphics Capture) is the default now:
   measured on this machine at about 38 fps for a region source, 25 fps for full-screen 1080p export and 35 fps for unscaled 1440p.
   If capture cannot keep up, export reuses the previous frame while camera movement still advances at 30 fps; frame rates, duration and format are all configurable on the settings page.
   When WGC is unavailable (old system, missing .NET runtime, region spanning two displays) it falls back to GDI automatically, which is about 10 fps at 1080p.
4. **Encoding happens after stopping.** The longer the recording, the longer the wait; the progress bar reports it honestly.
5. **Only one recording at a time.** Multiple pages/tabs will not record simultaneously.
6. **The microphone uses the system default input device.** Selecting a device inside the plugin is not supported yet.
7. **Windows only for now.** macOS / Linux do not have this WGC/GDI + WASAPI implementation.
8. **Agent recording needs the DSH Web UI open.** Encoding happens in the UI; screenshots, source enumeration and `files` can run fully offline.
9. **MP4 depends on H.264/AAC encoders.** Current Electron 44 supports them; if the environment does not, it falls back to WebM automatically and tells you.
10. **WebM-to-MP4 conversion runs in real time.** It plays back at normal speed (you can hear the original audio), so it takes as long as the recording.
11. **Shortcuts only work while DSH is focused.** No system-wide global hotkeys are registered. Combos with `Ctrl` / `Alt` work in the input box too (you can press `Ctrl+Alt+S` from the chat box); bare letters are left alone for typing.
12. **Text extraction depends on system OCR language packs.** Chinese systems include `zh-Hans-CN`; an English system without the Chinese pack can only recognize English. Recognition quality is below commercial engines, and small text screenshots are upscaled before recognition.
13. **Auto zoom triggers on clicks only.** It does not continuously zoom following the cursor (that feel is more aggressive and is left for a future toggle).
   Dragging (held longer than 400ms with movement over 1% of the frame) neither moves the camera nor draws a ripple.
14. **The cursor type is fixed to an arrow.** Text, hand and other cursor types are not detected automatically, and there is no cursor-type option in settings.
15. **Cursor telemetry is independent of frame rate.** It polls `GetCursorPos` + `GetAsyncKeyState` at 60 Hz without injecting into any process;
   very short press/release events (<16ms) may be missed. During window recording, if the window is moved, coordinates are normalized against the rectangle at the start of recording.
16. **"Copy text" uses the HTML clipboard.** Pasting into chats, Notepad and VS Code works fine; the rare program that only accepts plain text may need "Copy file" instead.
17. **Screenshot translation uses DSH's current model.** It requires a configured, working model and a network connection; direction is fixed to Chinese–English (Chinese to English, everything else to Simplified Chinese), and choosing another target language is not supported yet.

---

## Security

- Screen capture, audio recording, encoding, saving and **text recognition** all happen locally and are never uploaded; only **screenshot translation** sends the text recognized in the selection to the model configured in DSH.
- Host routes only listen on DSH's own Web service; screenshot/recording content never leaves the machine.
- `/reveal`, `/open` and `/clipboard` only accept paths inside the storage location (or the clipboard temp directory); arbitrary client-supplied paths are rejected.
- Clipboard temp files live in `%TEMP%/vyra-screen-recorder-clipboard`, with filenames generated by the host; clients cannot choose the directory.
- `/record/save` strips path separators from the filename.
- Temp files live in `%TEMP%` and are deleted after encoding finishes or is cancelled.

---

## Differences from the old plugin

The old plugin `dsh-screen-capture-record-desktop` inserted its buttons to the left of the "dictation" button; current DSH has no such anchor, so it exits silently when it cannot find it. It also depends on Python 3 + Pillow + ffmpeg, and its `recorder.py` only captures video without audio.

This plugin:

- Hooks buttons and the settings page into official slots with no DOM anchors;
- Uses built-in Windows capabilities for capture / audio and requires no Python / ffmpeg;
- Records both system audio and microphone and encodes MP4 by default;
- Screenshots include selection, annotation, mosaic, text extraction, Chinese–English translation, and movable, resizable text / translation panels;
- Recording has a desktop-topmost stop bar, and output supports auto zoom, click ripples (configurable color), click sound and cursor size;
- Has dedicated storage directories, file management, configurable shortcuts and an Agent skill/CLI.

---

## Development

```bash
npm run build:client   # src/client.body.js + the two muxers -> client.js
npm run check          # syntax check + PowerShell script BOM check
npm test               # unit tests + Windows capture/audio/OCR/clipboard integration tests
```

`client.js` is a generated file; to change the client edit `src/client.body.js` and rebuild.

**PowerShell scripts must have a UTF-8 BOM.** Without a BOM, Windows PowerShell 5.1 reads scripts using the system ANSI code page, garbling Chinese comments and sometimes breaking syntax. `npm run check` verifies this; after editing a script manually run `npm run fix:bom` to add it.

Host routes all live under the `/plugins/vyra-screen-recorder` prefix:

| Route | Purpose |
| --- | --- |
| `GET /sources` | Enumerate the virtual desktop, displays and recordable windows |
| `GET /select` | Open the native selection overlay (`preset` pre-places the selection, `mode=record` shows recording options) and return the selection and options |
| `GET /countdown` | Show the countdown overlay in the center of the selection |
| `GET /shot` | Capture a JPEG for `region` (`hideDsh` hides DSH first), returning the image and the `x-vsr-hidden` header |
| `POST /record/start`, `POST /record/stop`, `GET /record/status` | Start / stop recording and query status |
| `GET /record/frame`, `GET /record/audio` | Pull recorded frame chunks and audio data from the client |
| `POST /record/save`, `GET /record/serve`, `POST /record/discard` | Save the recording, play back a saved file, discard temporary recording data |
| `POST /agent/start`, `POST /agent/stop`, `GET /agent/status`, `GET /agent/outcome`, `POST /agent/save`, `POST /agent/error` | Queue and status reporting for `vsr record` |
| `GET/POST /settings` | Read and write settings-page configuration |
| `GET /library`, `POST /library/delete`, `GET /reveal?path=` | List / delete recordings and screenshots, reveal a file in Explorer |
| `GET /ocr/status` | Return available engines, system OCR languages, and the active engine |
| `POST /ocr` | Request body is a PNG; returns `{ text, lines, engine, lang, ms }`; `lines` are line boxes in original-image pixel coordinates |
| `POST /translate` | Translate selection text with DSH's current model |
| `POST /clipboard?kind=image\|text\|files` | Request body is an image/text, or use `path=` for a saved file; writes to the system clipboard |
| `GET /open?path=` | Open a file in the storage directory with the default program |

## Acknowledgements

- **webm-muxer** (Vanilagy, MIT): muxes WebCodecs VP9 / Opus chunks into WebM.
- **mp4-muxer** (Vanilagy, MIT): muxes WebCodecs H.264 / AAC chunks into MP4.

Licenses are in [`vendor/webm-muxer-LICENSE.txt`](vendor/webm-muxer-LICENSE.txt) and
[`vendor/mp4-muxer-LICENSE.txt`](vendor/mp4-muxer-LICENSE.txt).

## License

MIT. See [LICENSE](LICENSE).

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)
