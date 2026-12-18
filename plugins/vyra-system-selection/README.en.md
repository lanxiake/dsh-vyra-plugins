# dsh-vyra-system-selection · System-wide Selection

[简体中文](README.md) · **English**

Select text in **any application**, release, and a horizontal menu pops up: Translate, Copy, Explain, Summarize.

```sh
dsh plugin --profile web add dsh-vyra-system-selection
```


## Usage

Select text and release → the menu appears next to the selection → click an action. **No right-click needed.**

The menu is a single horizontal row, icons on the left and text on the right, each item sized to its label: `[Translate] [Copy] [Explain] [Summarize]` (the same shape as selection toolbars such as Doubao's — one row high, never covering the text). "Copy" is second because it is the most-used action.

- **Open on selection** (on by default). In **other applications**, the menu opens automatically only after a real drag selection is released; double-click to select a word or triple-click to select a line only primes the cached selection for a subsequent right-click and does not auto-open (to avoid misfires). Inside the **DSH window**, any non-empty selection (except in inputs and editable areas) opens the menu on release.
- **Right-click still works.** The plugin does not take over right-click by default; in other apps you still get the native context menu. After enabling "Take over right-click menu" in settings, right-clicking a selection opens the same menu. "Take over right-click menu" is optional; see below for why and what it costs.
- **After you close the menu, the same text will not reopen from auto-selection**; a new piece of text, or an explicit right-click, opens it again (right-click clears the "dismissed" record).
- **When right-click takeover is enabled, it replaces the application's own context menu** (the same right-click producing two different results leaves people unsure what to expect). **Right-clicking with no selection** still shows the app's native menu — that is what you want over a link, an input, or empty space.
- **Works inside the DSH window too**: select text in an answer or message and release to open the menu; right-click also opens the plugin menu. Selections in `input`, `textarea`, or `contenteditable` are left alone for the browser's own menu.
- **Click outside to close**: both the menu and the result panel close when you click elsewhere, and that click is **not swallowed** — it goes through to whatever is underneath.
- **Typing closes it immediately**: start typing after selecting, or press Backspace/Delete to remove the selection, and the menu disappears at once while the keys still go to the original app — no need to click elsewhere first. The popup never takes focus, so this is detected by **Raw Input** for the keyboard: registered only while the popup is visible, removed as soon as it hides. Modifier combinations such as Ctrl+C / Ctrl+V do not close it (copying right after selecting is common).
- **Translation direction is determined by the source language**: selected **Chinese → translated to English**; selected **English or another language → translated to the target language in settings**. No "let the model decide" — that is exactly what used to translate Chinese into Chinese. The pill in the card's top-left shows the detected source language (Chinese / English / Other).
- Selected text that enters the clipboard **is restored**, so it does not clobber what you had copied before (text formats only).
- **Single clicks don't capture text**: only gestures that might really have selected something, such as a real drag, send Ctrl+C to read the clipboard. A single click just places the caret; reading the clipboard there only stalls input for 220ms — exactly what made the mouse feel sluggish after installation.
- **Copy the result**: "Copy" in the result panel puts the answer body (without source links or follow-up suggestions) on the clipboard and shows "Copied to clipboard" at the bottom; if another program holds the clipboard, it shows the failure reason instead of pretending to succeed.
- **Drag-select to copy inside the answer**: drag over part of an answer and release to automatically put the selected original text on the clipboard ("Copied N selected characters" appears at the bottom). The panel deliberately never takes focus, so there is no Ctrl+C to press — the drag gesture itself is the copy.
- **Scroll wheel works (with right-click takeover enabled)**: because the panel does not take focus, wheel events would never reach it; when the mouse hook is enabled, the hook forwards them. If you only disabled auto-open and did not enable right-click takeover, there is no hook and a long answer cannot be scrolled with the wheel. A scrollbar appears on the right when content overflows.
- **The card grows with the answer**: like a Doubao selection card, a short answer produces a small card, while a long answer grows up to 60% of the screen and only then scrolls — no "Expand" button needed.
- **Markdown rendering**: the model outputs Markdown; the panel renders headings, `- ` lists (with hanging indent), `1. ` numbered lists, and code blocks in matching styles; inline markers such as `**bold**`, `` `code` ``, and links are stripped down to text — GDI cannot draw emphasis, and leaving asterisks would only show garbage.
- **Original text quoted at the top**: a gray vertical bar at the top of the card quotes your selected text (up to 3 lines), so you can see at a glance what is being translated or summarized.
- **Follow-up questions**: at most 3 follow-up suggestions are appended to the answer (" >> question" is parsed into pill buttons). Click a pill or type in the "Ask a follow-up" box and press Enter (Chinese IME works) to continue asking about the same source text. The input is the only place that takes focus on click; clicking elsewhere does not.
- **Action icons**: the card bottom has "Copy" and "Regenerate"; a translation card also has a "source → target" dropdown at the top, and changing the language re-translates immediately.
- **No flicker while streaming**: the answer streams in chunks; the card stays anchored at its open position and only grows downward — each chunk redraws in place without making the window jump.
- **Draggable**: hold the title bar (the grip at top center) to drag the card anywhere; the pointer stays captured outside the screen edge while dragging. After dragging, the card keeps growing downward from the new position and floats up automatically if it reaches the bottom edge so the whole answer stays visible. The body area does not drag — dragging there selects text.
- The menu **never takes focus**: clicking it does not take the selection away from the app being read.
- **Follows the system theme**: light systems get a light menu.
- In terminals, Ctrl+Insert is used instead of Ctrl+C to capture text, avoiding a SIGINT sent to your process.
- Selected text is capped at 4000 characters (`MAX_TEXT_CHARS`); longer selections are rejected rather than truncated so the result cannot silently be wrong.

Settings page: sidebar **Settings → System-wide Selection**. You can enable or disable the plugin, choose the target translation language, pick a model, toggle "Open menu after selecting" (on by default; off leaves only right-click), and toggle "Take over right-click menu" (off by default). Every change is saved immediately without a Save button; target language, model, auto-open, and right-click takeover all apply immediately on the Host side with no client restart.

**When the target language applies**: selecting Chinese always translates to English regardless of this setting; selecting English or another language translates into the language set here. When set to English, selecting English translates to Simplified Chinese — English-to-English is not translation and would just echo the source. Available target languages: Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French, German, Spanish, Russian.

**Take over right-click menu** is the only part of the plugin that reaches into the system input chain: a global `WH_MOUSE_LL` mouse hook makes every mouse event pass through this process first, so it is **off** by default. Turn it on only when you need "right-click in other apps also opens our menu"; turn it off whenever the mouse feels sluggish (especially over Remote Desktop). With it off, right-clicking in other apps restores the system menu, while auto-open on selection and right-click/selection inside the DSH window keep working. If the mouse hook fails to install (usually blocked by security software), the "Right-click interception" badge in settings reads "Not active".

When the hook is installed, Windows only delivers mouse events while this process pumps its message queue, so the pump interval **is** the added latency for system-wide mouse input. Here both modes pump every **16ms** (`PUMP_MS_HOOKED` and `PUMP_MS_IDLE` are both 16). Without the hook, a 30ms poll (`tick()`) is used instead; polling is not in the system input path and adds no system-wide mouse latency.

The "Running status" section of settings shows the **actually loaded version**: after updating without restarting, the disk has the new version while this still shows the old one — easy to spot.

### Where to look when nothing happens

The result panel no longer stays blank: no text from the model, only reasoning with no visible text, no text block in the stream, no selectable model, or an error listing models — each is stated at the bottom of the panel instead of silently showing nothing.

**Last call** at the bottom of settings lists the action, model, duration, and the blocks the model actually emitted (text / reasoning / other); the same record is written to `~/.dsh/storages/system-selection/last-run.json`. `Text 0 blocks` with `Reasoning N blocks` means the model spent its entire budget thinking.

**401 tells you where to fix it**: instead of dumping an English error, the panel says "Model endpoint rejected the request (401)" and points to "Settings → Models" to pick a working model.

## Why not copy lumii

lumii's selection feature is **purely in-app DOM** (`window.getSelection()` plus a renderer overlay); its design doc explicitly postpones system-wide selection as an "independent feature, not an increment of the in-app version". So what is borrowed is its **judgment**, not its code:

| Borrowed | Source |
|---|---|
| Anchor to the **last line** rect of the selection, not the whole bounding box (otherwise the bar floats to the first line on multi-line selections) | lumii `snapshot.ts` |
| Measure before positioning, with `visibility:hidden` beforehand, to avoid a one-frame flash at 0,0 | lumii `SelectionToolbar.tsx` |
| Animate only opacity on the bar, never transform (scale makes `getBoundingClientRect` measure wrong) | lumii `SelectionToolbar.module.css` |
| Edge flipping + clamping to the work area | lumii `floating-position.ts` |
| **Never hold a live Range**; convert everything to plain numbers after measuring | lumii `snapshot.ts` |
| **Reject** overlong input rather than truncating it (a truncated translation is wrong and harder to notice than an error) | lumii `selection-llm.ts` |
| `preventDefault` on press to preserve the selection | lumii `useSelectionWatcher.ts` |

Replaced: the entire input surface and the entire popup layer.

## Architecture

DSH's plugin host is an **Electron Node-mode child process** with no `BrowserWindow`, and Electron IPC has a strict allowlist — a popup cannot be built that way.

But **koffi FFI is available** in that process (DSH itself uses it for its Windows ACL sandbox). Therefore:

```
Host process (dsh-vyra-system-selection)
├── Trigger (optional)  WH_MOUSE_LL hook: installed only when "Take over right-click menu" is on,
│                      intercepts right-clicks and swaps in our menu
├── Trigger (default)   30ms poll of left-button drag releases for auto-open
│                       (not in the system input path)
├── Prefetch            read the selection once on left-button release and cache it
├── Capture             SendInput(Ctrl+C) → clipboard → restore
├── Popup               real Win32 window + GDI drawing (16ms message pump)
├── Dismiss             Raw Input registered while the popup is visible; never steals focus or keys
└── Actions             ctx.llm.stream()
```

**Why right-click takeover needs a hook**: there is no other way to replace an app's native context menu — you cannot ask an arbitrary program to step aside, only swallow the click before it arrives. The cost is that the callback must return within Windows' `LowLevelHooksTimeout` (default 300ms), or the system **silently removes the hook**. So the callback only makes decisions and defers capture and window display until after it returns. And precisely because the hook sits in the system-wide input path, it is **optional** and off by default; auto-open does not depend on it.

**Why auto-open polls by default and uses hook events when installed**: releasing a drag or double-click must be judged at that moment, and the hook callback budget should not take on extra risk. Without a hook, a 30ms `GetAsyncKeyState` poll detects left-button drag release on the ordinary event loop, where waiting out the 110ms capture delay is fine. With a hook, the hook forwards a "drag released" event (`onDragRelease`) only on `WM_LBUTTONUP`, and polling does not run.

Both paths capture once on the same left-button release and cache it in `lastSelection`; auto-open **reuses that cache** (`freshSelection`, accepted for 400ms), so a gesture injects Ctrl+C only once. Right-click capture uses the selection cached at left-button release (trusted for 4000ms).

### In-app (DSH window) selection

Neither path inside the DSH window goes through the hook — when the hook sees the mouse over our own process's window it lets the event through to the browser as usual.

- **Right-click**: the renderer's `contextmenu` listener takes over and calls the Host's `openInApp`.
- **Open on selection**: the `pointerup` listener (left button only) takes over with `auto: true`. `pointerup` is used instead of `selectionchange`: the latter fires continuously while the mouse is still down, so the menu would appear mid-drag and chase the selection. The Host checks `openOnSelect` and whether the same text was just dismissed.

Both already have `window.getSelection()` and `MouseEvent.screenX/screenY`, so the selection text and screen coordinates are on hand — **no clipboard round-trip**. The menu and panel are positioned from the **selection rect** measured by the renderer (falling back to pointer coordinates only if it is unavailable), not just the mouse.

The system-wide path (hook + poll) **skips the DSH window**: it is a Chromium renderer that ignores injected Ctrl+C, so capturing there wastes a 220ms wait. In-window selection therefore has to be handled by the page half.

All three paths converge on the same `openInApp` / `onRightClick` → `showMenu`, so the menu, actions, and result panel are completely shared.

One deliberate exception: **selections inside `input`, `textarea`, or contenteditable areas are not taken over**. Right-clicking there is for cut/paste, so the browser's native menu is the useful one. The plugin's own UI (`[data-system-selection-ui]`) is skipped too.

### Keyboard: why Raw Input

The menu and card **never take focus** (except the follow-up input), so they receive no keystrokes — after selecting and typing, the popup itself has no idea. There is **no global keyboard hook** here: while the popup is visible, Raw Input is registered on the popup's own window via `RegisterRawInputDevices` (`RIDEV_INPUTSINK`), and removed immediately on hide or destroy via `RIDEV_REMOVE`.

On `WM_INPUT`, `GetRawInputData` reads the key, key-up events are skipped (`RI_KEY_BREAK`), and the virtual key plus modifier state from `GetAsyncKeyState` decide the action. It **never consumes a key**: when the rule says dismiss, it only calls `onDismiss`, and the key proceeds to the original application. The rule is the pure function `isDismissingKey`:

| Key | Result |
|---|---|
| Letters, digits, space, punctuation (everything typed with an IME) | Dismiss |
| Backspace / Delete / Enter / Tab / arrows / Home / End / PageUp / PageDown / Insert | Dismiss |
| Ctrl / Alt / Win combinations (Ctrl+C, Ctrl+V, Alt+Tab) | Keep |
| Esc | Handled by the card itself (it receives it when focused) |
| F1–F24, NumLock/CapsLock, a lone modifier, numpad | Keep |

Fallback: `anyKeyPressed()` checks the always-dismiss keys via `GetAsyncKeyState`, but it only runs when **no mouse hook is installed** (so the 30ms poll is running) and Raw Input is not active. With right-click takeover enabled the poll stops, and keyboard dismissal relies on Raw Input alone. `status.keyHookActive` is a legacy field name; it now reports whether Raw Input is registered.

### Theme

The menu follows the Windows app theme (registry `AppsUseLightTheme`); light systems get the light palette. This key is used rather than `SystemUsesLightTheme`: the latter only controls the taskbar, and a user can pair dark apps with a light taskbar.

The theme is **re-read before every popup** and rechecked about once a second while visible, so switching themes requires neither a restart nor reloading the plugin.

**Why a native window instead of Chromium**: the plugin host has no BrowserWindow, and getting Chromium would mean embedding another browser. A layered Win32 popup starts in microseconds, never steals focus, and needs no installation.

### Files

| File | Responsibility |
|---|---|
| `core.js` | Pure logic: action table, prompts, mouse state machine, positioning math, hit testing, keyboard dismiss rules. No FFI, DOM, or timers |
| `native.js` | FFI layer: clipboard, SendInput, Win32 windows and GDI drawing, optional mouse hook, Raw Input |
| `index.js` | Host entry: gesture loop, action execution, RPC routes, settings |
| `store.js` | Settings persistence (`$DSH_HOME/storages/system-selection/settings.json`), including migration of the old right-click default |
| `client.js` | Settings page (browser half) and selection gestures inside the DSH window |
| `locale/*.json` | Name and description in the plugin manager |
| `test/` | Pure-logic tests run by `./verify-run.sh` (not published in the package) |

Defaults: plugin enabled, auto-open enabled, right-click takeover disabled; `last-run.json` also lives in `$DSH_HOME/storages/system-selection/`. Versions 3.1.0 and earlier enabled right-click takeover by default; on upgrade it is forced off (unless the user explicitly set `rightClickExplicit`).

### How popup position is chosen

Both the menu and panel anchor to the **selection rect**, not the mouse.

This is not a detail: the mouse is at the **end** of a drag, so left-to-right and right-to-left selections land at opposite ends. Anchored to the mouse, a right-to-left selection would expand down-right from the selection's right edge, covering the text below — and the two directions would behave differently.

The client measures the selection with `getBoundingClientRect()` and converts to screen coordinates:

```js
const originX = event.screenX - event.clientX   // viewport origin, exact
```

`screenX - clientX` is used instead of `outerWidth - innerWidth` because the latter gives the **total border size**, which cannot separate title bar from frame — a few pixels is the difference between covering text and not.

Positioning rules:

| Window | Position | Reason |
|---|---|---|
| Menu | **Below** the selection, horizontally centered; flips above only if it does not fit | Short, doesn't block reading |
| Panel | Fixed at the top-left of the work area, growing downward, up to 60% of screen height | Long answers stay readable and draggable; streaming chunks don't jump around |

**Why the panel is fixed at the top-left**: a streaming answer would grow dozens of times; recomputing against the selection each time would make the panel jump around the screen. The panel is draggable and keeps growing downward from its new position afterwards.

## Development

```sh
./verify-run.sh          # or DSH_EXE=/path/to/client ./verify-run.sh
```

There are 7 test files and 71 test cases (`core` 44, `client` 6, `imports` 2, `native-once` 1, `plugin` 11, `process-tree` 4, `store` 3), covering **pure logic**: prompt assembly and translation direction, keyboard dismiss rules, mouse drag state machine, menu geometry and hit testing, settings persistence and right-click migration, in-page selection detection, import integrity (one missing import crashes the Host at use time), idempotent imports (koffi type names are process-global), mouse capture gating (no capture on single clicks), process trees, and wiring Raw Input, the mouse hook, and translation direction together (source assertions in `plugin.test.js`). None of them touch the mouse, clipboard, or real windows.

`./verify-run.sh` requires the local DSH desktop app: by default it uses `DeepSeek Harness.exe` under the local install path in Electron Node mode for `core` / `client` / `imports` / `plugin` / `process-tree`, then plain `node` for `native-once.test.js`; override with `DSH_EXE=` on another machine. **Note: the script does not currently run `test/store.test.js`.** Neither `test/` nor `verify-run.sh` is included in the package (see `files`).

**Desktop-facing parts are verified manually**; there is no automation. There used to be a synthetic-mouse e2e test, removed because it seized the real mouse and focus, fought with other programs on the machine, and reported that conflict as a failure — a test that is both untrustworthy and interrupts normal computer use is worse than no test.

Manual checklist:

1. Default settings (right-click takeover off): drag-select in any app → **without right-clicking**, the menu auto-opens; right-click → still the app's native menu
2. Enable "Take over right-click menu" in settings → without restart: right-click a selection in any app → the plugin menu opens and **the app's native menu does not**; right-click with no selection → the app's native menu appears as usual
3. Close the menu → auto-selection on the same text does not reopen it; select new text → auto-opens; explicitly right-click the same text → opens again
4. Click each of the four actions once; headings, lists, and numbered lists in Markdown answers render in matching styles
5. Long answer: the card grows up to 60% of the screen, scrolls with the wheel, and shows a scrollbar on the right (when the mouse hook from right-click takeover is enabled); drag-select in the answer body and releasing puts the selected text on the clipboard
6. Card controls: Copy / Regenerate / follow-up pills / translation language dropdown / "Ask a follow-up" input (Enter submits; Chinese IME works)
7. Dragging: hold the title bar and drag to another corner; the card follows and does not snap back on release; when you continue streaming near the bottom edge, it floats up
8. Clicking outside a menu (default drag menu or in the DSH window) collapses it, and that click passes through to the app below
9. Select text inside the DSH window → menu on release; right-click → same menu; select inside an input and right-click → the browser's own menu
10. Switch the system theme (Settings → Personalization → Colors) → the menu follows
11. Toggle the plugin and toggle right-click takeover from settings → turning takeover off restores native right-click immediately; turning the plugin off stops all menus
12. Hold Ctrl and right-click → **no menu**, and a following Ctrl+V still pastes what you had copied before (verifying capture does not interfere with user combos)
13. Select text in a terminal and release → the menu appears and **no SIGINT is sent to your process** (this uses the Ctrl+Insert path)
14. Select text and release → menu appears → **type directly** → the menu vanishes immediately and the characters go to the original app (Raw Input path)
15. Select text and release → menu appears → **press Backspace** → the menu vanishes immediately and the selected text is deleted
16. Select text and release → menu appears → **Ctrl+C** → the menu **stays**, and the clipboard contains the newly copied selection
17. Translate selected Chinese → the card header reads "Chinese → English" and the answer **contains no Chinese**; translate selected English → translates into the target language in settings

Several bindings in `native.js` **run only on Windows**; always walk through the checklist above after changing them.

### Troubleshooting

`POST /api/system-selection/rpc` `{"op":"status"}` returns runtime state and counters to show where things are stuck:

```json
{
  "supported": true,
  "version": "3.2.1",
  "enabled": true,
  "settings": { "targetLanguage": "简体中文", "openOnSelect": true, "interceptRightClick": false },
  "platform": "win32",
  "maxChars": 4000,
  "hookActive": false,
  "keyHookActive": false,
  "rawInput": { "messages": 0, "dismissed": 0 },
  "stats": { "rightClicks": 0, "gestures": 3, "captured": 2, "empty": 0, "inApp": 1, "lastCapture": "…" },
  "overlayVisible": false
}
```

Supported RPC ops: `status`, `setEnabled`, `setSettings`, `models`, `openInApp`, `capability`, `probe`, `runActionWith`, `clipboard`, `dismiss`.

| Field | Meaning |
|---|---|
| `hookActive` | Whether the mouse hook is installed. With right-click takeover off this is **normally `false`** and does not affect auto-selection; enabled takeover with `false` usually means the hook was blocked by security software |
| `keyHookActive` | Legacy field name: whether Raw Input is registered — `true` only while the popup is visible; always `false` means typing cannot close the menu |
| `stats.rightClicks` | Right-clicks seen by the hook (always 0 with takeover enabled → the hook is not active) |
| `stats.gestures` | Auto-selection gestures detected (drag release or `pointerup` inside DSH) |
| `stats.empty` | Right-clicks with no captured text (nothing selected, or Ctrl+C never arrived) |
| `stats.captured` | Successful captures that opened the menu (including in-DSH) |
| `stats.inApp` | Triggers from selection inside the DSH window (page path, not the hook counters) |
| `rawInput.messages` / `rawInput.dismissed` | Raw Input events received while the popup was visible and how many triggered dismissal |
| `lastRun` | Most recent model call: action, model, duration, returned block kinds, error |
| `overlayVisible` / `overlayRect` | Whether the popup is visible and its screen rect |

### Known limits

- **Windows only**. On other platforms the plugin loads and the settings page explains it is unsupported, but nothing works.
- **The global mouse hook is off by default and can be blocked by security software**. If interception is enabled and the hook is blocked, right-click still opens the app's native menu and the "Right-click interception" badge reads "Not active"; auto-selection does not depend on the hook and still works. Without a hook, wheel events cannot be forwarded to the focus-less panel either, so long answers cannot be scrolled (dragging the title bar does not scroll the body).
- **Clipboard restore is text-only**. Rich text (HTML/RTF) and images are not restored — restoring every format requires `EnumClipboardFormats` round-trips; this may be revisited if someone reports losing formatted content.
- **No capture while any modifier is held**. Capture injects Ctrl+C; if the user is already holding Ctrl (e.g. their own Ctrl+C/Ctrl+V), the injected and real pairs interleave: the injected Ctrl-up ends the user's combo early and the subsequent clipboard restore overwrites what they just copied — presenting as "copy/paste is broken" across all apps. So capture is skipped if Ctrl / Alt / Shift / Win is held: the cost is that one right-click/drag shows no menu, in exchange for not touching the user's clipboard. Manual checklist item 12 guards this.
- **Auto-selection needs at least 2 characters** (`MIN_SELECTION_CHARS`) to avoid a slip selecting one character and popping the panel; explicit right-click is exempt and opens for any non-empty selection.
- **Terminals use Ctrl+Insert**. Some terminals support neither key, in which case capture fails without sending a stray SIGINT.
- **Without the mouse hook, the keyboard fallback beyond Raw Input only runs in the poll**. With right-click takeover enabled, `tick()` stops; if Raw Input registration fails (very rare), typing may not dismiss the menu — click outside or use Esc/close in that case.
- **The last argument to `koffi.encode` is an element count, not a byte count**. Passing bytes writes twice as many UTF-16 units as allocated and corrupts the heap — short strings may survive by alignment luck, long text will crash. After changing clipboard code, manually test a long text (copy a few thousand characters and then select something) to confirm it does not crash.
- **A successful `UnhookWindowsHookEx` does not mean the hook is removed**; removal waits until this thread finishes processing its queue. `destroy()` therefore unhooks first, pumps until removal takes effect, and only then stops the pump — reversing the order leaves the hook swallowing right-clicks system-wide. Manual checklist item 11 guards this.

## Community

Questions, feature requests, or just curious how others use it — join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
