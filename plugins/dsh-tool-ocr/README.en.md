# dsh-tool-ocr

> **Read text straight out of images inside dsh** — hand screenshots, scans, invoices, or contract PDFs to the Agent; it decides whether a text layer exists, calls the OCR engine you configured when there isn't one, and returns the text.

A self-built tool plugin for **DeepSeek Harness**: image OCR + PDF text extraction.

[简体中文](README.md) · **English**

> **Compatibility**: built and tested against dsh `0.2.0-rc.2` (preview).
> The `apply(ctx)` plugin spec is stable; verify against your own dsh version if newer.

---

## One-line install

```bash
dsh plugin --profile desktop add github:yuehancn/dsh-tool-ocr
```

**Supported profiles**: `desktop` / `web`. Restart dsh after installing.

---

## What problem it solves

The Agent can read text files, but it cannot read **text inside images**. Send it an invoice screenshot, a scanned contract, or a photographed table and it can only guess. This plugin fills that gap:

| Input | How the plugin handles it |
|---|---|
| PDF with a text layer (digital contracts, exported reports) | Read the text layer directly; no OCR call, fast and accurate |
| Scan / image-only PDF | Text layer is empty → rasterize automatically → call the OCR engine |
| Image (screenshot, photo, table) | Hand it straight to the OCR engine |

Key points: **(1) it checks whether the PDF is digital first**, so it never wastes a full OCR pass on a digital PDF; **(2) the engine is yours to configure** — tesseract, PaddleOCR, or an internal API client all work; **(3) on Windows you can read text with zero installs** using the built-in `Windows.Media.Ocr`.

Supported input extensions:

- Images: `.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`, `.tif`, `.tiff`, `.gif`
- PDF: `.pdf`

---

## The two tools

### `ocr_read`

```
ocr_read(path, engine?, lang?, pages?, saveAs?)
```

- `path` — **absolute path** to the image or PDF
- `engine` — which OCR engine to use; omit for the default
- `lang` — language hint such as `chi_sim+eng`; for `mode: winrt` engines it selects the recognizer language, and empty or `system` follows the OS
- `pages` — page range for a PDF, e.g. `1-3` or `2,5` (for PDFs the current implementation processes the contiguous span from the lowest to the highest requested page, so `2,5` reads pages 2–5; pages beyond `maxPages` are clamped and noted in `note`)
- `saveAs` — save the extracted text under this filename in the output directory (`outputDir`)

**Returns**: `source` (resolved absolute path) + `text` (the extracted text) + `kind` (`image` / `pdf`) + `engine` (the engine actually used) + optional `pages` (only for PDFs when `pages` was passed) + `textPath` (when `saveAs` was passed) + `note` (which path was taken and any caveats).

`note` is exposed on purpose: the Agent can use it to judge how trustworthy the result is instead of accepting a wall of text blindly. Typical notes include: no text layer, rasterized and OCR'd N page(s), converted to PNG for winrt, `pdftotext` / `pdftoppm` missing, or page range clamped by `maxPages`.

### `ocr_status`

Reports which engines actually work on this machine (each command engine is probed with `--version`; `mode: winrt` reports the recognition languages installed on the system, e.g. `languages: zh-Hans-CN`) and which backend is active.
**Ask before running OCR** to avoid a wasted job that takes seconds to tens of seconds.

---

## Configuring engines

The default is `backend: native` — only poppler reads PDF text layers; no OCR installation is required.

**Don't want to install anything? Use the OCR built into Windows.** Windows 10/11 ships `Windows.Media.Ocr`; recognizer languages follow the system language packs, and the plugin drives it with `mode: winrt`. With `backend: winrt`, even an empty `engines` list implicitly uses the system OCR:

```yaml
# ~/.dsh/profiles/<profile>/cordis.patch.yml
- id: tool-ocr
  name: "@yuehancn/dsh-tool-ocr"
  config:
    backend: winrt        # empty engines still uses system OCR; or use `command` and declare a winrt engine explicitly
    engines:
      - id: windows
        label: Windows OCR (built in, Chinese + English)
        mode: winrt
        lang: system      # or pin zh-Hans-CN / en-US
        isDefault: true
```

`ocr_status` reports which recognition languages are installed (`languages: zh-Hans-CN`). Chinese systems usually include `zh-Hans-CN`; on an English system that needs Chinese, add a Chinese language pack under Settings → Time & Language → Language & Region. The Windows engine strips the per-character spaces it inserts between Chinese characters, so `ocr.Text` is directly usable.

**To plug in another engine**, switch to `backend: command` and add an entry under `engines`:

```yaml
# ~/.dsh/profiles/<profile>/cordis.patch.yml
- id: tool-ocr
  config:
    backend: command
    outputDir: C:/Users/you/Documents/ocr-output
    engines:
      - id: tesseract
        label: Tesseract (chi_sim+eng)
        command: tesseract
        args: ["{input}", "{output}", "-l", "chi_sim+eng"]
        isDefault: true
```

**Argument placeholders** (usable in `args`):

| Placeholder | Expands to |
|---|---|
| `{input}` | Absolute path of the image handed to the engine |
| `{output}` | Absolute path the engine should write plain text to |
| `{lang}` | The `lang` argument of this call (may be empty) |

Engines may write text to `{output}` **or** print it to stdout — both are recognized.

Adding another engine (e.g. PaddleOCR for tables, tesseract for prose) is just another entry:

```yaml
    engines:
      - id: tesseract
        command: tesseract
        args: ["{input}", "{output}", "-l", "chi_sim+eng"]
        isDefault: true
      - id: windows
        label: Windows OCR
        mode: winrt
      - id: paddle
        label: PaddleOCR (better for tables/layout)
        command: python
        args: ["-m", "paddleocr", "--image_dir", "{input}", "--use_angle_cls", "true"]
```

Entries with `mode: winrt` need neither `command` nor `args`; they can also be selected by id under `backend: command` (`ocr_read(path, engine: "windows")`).

> **Relationship with the screen recorder plugin**: the screenshot overlay in `vyra-screen-recorder` reads the `engines` config here, so extracting text from a screenshot and the Agent's `ocr_read` use the same engines; without this plugin installed it falls back to system OCR directly.

---

## Configuration keys

Plugin config lives in the profile's `cordis.patch.yml`, under the `config` of the `tool-ocr` row:

| Key | Default | Description |
|---|---|---|
| `backend` | `native` | Default backend: `native` (PDF text layer only) / `command` (external command engines) / `winrt` (Windows built-in OCR) |
| `engines` | `[]` | Engine list (fields below) |
| `outputDir` | `ocr-output` | Directory for extracted text, rasterized PDF pages, and per-page engine output; relative paths resolve against the plugin process working directory |
| `keepIntermediate` | `false` | Keep the `.ocr.png` conversion prepared for winrt when `true` |
| `timeoutMs` | `300000` | Time budget per call (milliseconds) |
| `maxPages` | `50` | Maximum pages processed in one PDF call; larger ranges are clamped and reported in `note` |
| `read` | `true` | Register the `ocr_read` tool |
| `status` | `true` | Register the `ocr_status` tool |

`engines` entry fields:

| Field | Required | Description |
|---|---|---|
| `id` | yes | The model selects an engine by id through the `engine` argument |
| `label` | no | Human-readable name shown in `ocr_status` output |
| `mode` | no | `command` or `winrt`; when omitted, no `command` means `winrt`, otherwise `command` |
| `command` | when `mode: command` | Executable spawned directly (no shell concatenation) |
| `args` | no | Argument template; defaults to `["{input}", "{output}"]` when omitted, supports the placeholders above |
| `lang` | no | Default language hint; for winrt engines, empty or `system` follows the OS |
| `isDefault` | no | Used when the model names no engine; otherwise the first configured engine |
| `timeoutMs` | no | Per-engine override of the call budget (the smaller of this and the global `timeoutMs` wins) |

The `OCR_POWERSHELL` environment variable overrides the PowerShell executable invoked by the Windows OCR driver (default `powershell.exe`).

---

## Dependencies

The plugin itself runs only in Node and installs **no Python packages**. External dependencies are on demand:

| Dependency | Purpose | If missing |
|---|---|---|
| `mode: winrt` (built into Windows) | Text from images / scans | Unavailable on non-Windows |
| `pdftotext` (poppler) | Read a PDF's text layer | Even digital PDFs cannot be read; `note` tells you |
| `pdftoppm` (poppler) | Rasterize PDF pages to images | Scanned PDFs cannot be OCR'd |
| Any OCR engine | Recognize text in images | With `backend: native` and no engine, image input fails and tells you to configure one |

**Installing poppler on Windows**: download poppler-windows, unzip it, and add its `bin` to `PATH`.
The current version resolves `pdftotext` / `pdftoppm` by name from `PATH`; there is no separate config key for a poppler path.
**Installing tesseract on Windows**: use the UB-Mannheim installer and tick the Chinese language data (`chi_sim`), otherwise `-l chi_sim` fails with missing traineddata.

---

## Security notes

- The plugin **only reads the file you pass**, never scans directories, uploads, or goes online.
- OCR engines are **local commands you configure**; the plugin calls them with `spawn` directly (`shell: false`), without shell concatenation — spaces, quotes, and CJK characters in paths are safe.
- Disk writes happen only under `outputDir`: extracted text (with `saveAs`), rasterized PDF page images, per-page engine text output, and the `.ocr.png` conversion for winrt (deleted after use when `keepIntermediate` is false).
- Rasterized PDF pages and per-page engine output remain in `outputDir`; clean them up periodically.

---

## Verification

This repository snapshot does not include the upstream test directory (`_test/`). After installing, ask the Agent to call `ocr_status` to confirm the active backend, configured engines, and whether `pdftotext` / `pdftoppm` are available, then try `ocr_read` on an image or PDF.

---

## License

MIT

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
