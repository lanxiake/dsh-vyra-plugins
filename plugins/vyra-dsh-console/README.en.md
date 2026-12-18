# DSH Console

[简体中文](README.md) · **English**

> **In one line**: lets **the AI inside DSH operate DSH itself like a human would** ("operate yourself").

Once this plugin is installed, you can ask DSH's AI in conversation to operate the client UI and configuration, for example:

- "Open the settings page for plugin X"
- "Switch to the dark theme / make the font larger / open the right sidebar"
- "Show me the installed plugins and MCP servers, and enable plugin X"
- "Click that button on the current page, fill in the form, or even record a walkthrough video"

> **The current version registers no sidebar or main-panel entry.** `client.js` only handles the browser-side appearance bridge and UI operations; it registers no UI slots at all. Everything is done through the `dsh_console` tool, the read-only CLI, or (with `dsh-vyra-dsh-pilot` also installed) the external `vyra-pilot` CLI. To change themes, models, or plugins manually, use DSH's own settings page and plugin manager.

### How is this different from `DSH Pilot`?

| Plugin | Primary scenario | Who operates DSH | Typical use |
|---|---|---|---|
| **DSH Console (this plugin)** | **Operate yourself** | The AI inside DSH | Ask the AI in a DSH conversation to "open settings / switch models / click this button" |
| **DSH Pilot** | **Operate yourself from outside** | External terminals, scripts, or other AI clients (e.g. Claude Code, Cursor) | Run `vyra-pilot` externally to drive a running DSH (install this plugin as well to operate the DSH UI) |

### Quick install

```sh
dsh plugin --profile web add dsh-vyra-dsh-console
```

## Core boundary

What matters about this plugin is not only what it **can** do, but what it **cannot** do. The Agent may change what the harness looks like and how it is configured, but it can never change **how much authority it holds**. Four categories of actions — sandbox mode, permission presets, approval answers, and credential writes — are permanently refused in the `FORBIDDEN` table in `core.js`, together with an alternative for the user. Every action is dispatched through the single `ACTIONS` registry, so the boundary is defined in one place and shared by all callers: the Agent tool, the HTTP endpoint, the `vyra-console` CLI refuse table, and DSH Pilot's `console.*` proxy.

**Opening a UI page is not bypassing the boundary**: the Agent can take you to that settings page, but it cannot flip the permission switch for you.

> **Historical note**: version 0.1.2 omitted `tool.js` and `domains/` from `files`, so the Host half threw `ERR_MODULE_NOT_FOUND` on every install. 0.2.0 was the first usable version; the current version is 0.4.x.

## Installation

Ask the Agent to install it in a session, or install this directory from the plugin panel:

```sh
plugin_manager install_bundle plugins/vyra-dsh-console
```

You can also install it from the client plugin marketplace (`dsh-vyra-dsh-console`). Reload the UI after installing; Host-side changes require restarting DSH.

## Let the Agent operate the UI

Three pieces, each with its own job:

```jsonc
dsh_console({ "action": "console.map" })       // Host: plugins, plugin bundles, MCP, skills, tools
dsh_console({ "action": "ui.list" })           // Client: settings pages, main panels, right-bar tabs, commands (with owning package)
dsh_console({ "action": "console.actions" })   // All actions, plus the permanently refused ones
```

The tool is `dsh_console`, with parameters `{ action, args, confirm? }`. `ui.*` and appearance actions require a connected browser half. When the tab is in the background, the UI is disconnected, or the platform does not support an operation, the result is an explicit `unavailable` rather than a fake success.

### Action reference

| Action | What it does |
|---|---|
| `console.actions` | Lists all actions, their domains, whether they mutate / are irreversible / require the UI, and the permanently refused actions |
| `console.map` | Whole-machine inventory at once: plugins, plugin bundles, MCP, skills, tools; unreadable services go into `caveats` instead of failing the whole map |
| `plugin.list` / `plugin.setEnabled` / `plugin.install` / `plugin.remove` | List, enable/disable, install, and remove plugin bundles; `plugin.remove` is irreversible and protected by the confirmation gate |
| `model.list` / `model.select` | List model providers and the default model; switch the default model |
| `settings.list` / `settings.get` / `settings.set` | List settings namespaces and read/update one namespace (`patch` holds the fields to change) |
| `skill.list` / `mcp.list` / `mcp.probe` / `mcp.restart` | List skills and MCP services, probe reachability, restart MCP |
| `appearance.state` / `appearance.setTheme` / `appearance.setFontSize` / `appearance.toggleSidebar` / `appearance.openRightbar` / `appearance.closeRightbar` / `appearance.setLocale` | Read appearance state and change theme, font size, sidebar, right bar, and UI locale; requires a connected browser half |
| `ui.list` | Lists settings pages (each row carries `registrant`, the contributing package name), main panels, right-bar tabs, commands |
| `ui.state` | Which dialog is open, which settings section is active, which main panel is selected, right-bar state |
| `ui.open` | `{target:'settings', section}` / `{target:'main', id}` / `{target:'rightbar', kind\|address}`; reads the UI back after opening to verify |
| `ui.close` | Close the settings dialog |
| `ui.invoke` | Trigger a command (available on web/Linux; on desktop where native keyboard handles it, returns the shortcut for the user to press) |
| `ui.snapshot` | Lists currently actionable elements; when a dialog is open, defaults to inside the dialog; supports `query`, `scope` (`modal` or a CSS selector), `compact`, `limit` |
| `ui.act` | Operates an element like a person: `click` / `type` / `select` / `key` / `scroll` / `hover` / `dblclick` / `rightclick` / `clear`. Use `ref` (from a snapshot) or `name` directly (e.g. `{name:'Save', action:'click'}`); `key` supports Enter/Escape/Tab/arrow keys and other common keys |
| `ui.batch` | Runs up to 50 steps in one call (open → click by name → type…). Allowed step actions are `ui.open`, `ui.close`, `ui.act`, `ui.snapshot`, `ui.state`, `ui.list`, `ui.invoke` (no nested `ui.batch` / `ui.record` / `ui.screenshot`); stops on failure and reports which step failed |
| `ui.screenshot` | Captures the current page or a region (`scope:'modal'` or a CSS selector) to a local PNG and returns `path` and byte count; `path` chooses the destination, `inline:true` includes `dataUrl` |
| `ui.record` | Operates the UI through steps and records a video: `out` is an absolute video path; `steps` support `open` / `act` / `wait` / `settle`; optional `fps` (4–12), `maxSeconds` (2–600, default 120), `format` (mp4/webm), `source`, `silent`; requires the recorder, web server, and browser channel; returns the written path |

> **Confirmation**: irreversible operations such as uninstalling a plugin **ask first by default** — without `confirm: true` they return `confirm-required` with a plain-language impact description and a ready-to-retry call; retry after the user agrees. If you fully trust every Agent call in this profile, set `confirmDestructive: false` in the plugin settings. After a successful open/click, the result includes a page summary (current dialog/settings section), so a follow-up `ui.state` is not needed.

In successful results, **only `verified: true` means something really happened**: every open reads the UI back to confirm (dialog exists, target section's `aria-current` is true); if that cannot be confirmed it reports `error`, never a default success.

The three failure statuses mean different things: `unavailable` (UI not connected, tab in background, unsupported platform), `error` (missing id / another dialog is open, with `candidates` for retry), and `forbidden` (changing its own authority, permanently refused).

### Why the settings page can only be "clicked"

The main panel and right bar expose public services (`ctx.layout.selectPanel`, `ctx.sidebarRight.openTab`), so they can be called directly. The settings dialog has no public service — `openSection` is a private owner prop passed to the `settings.launcher` seat. So the Agent takes the same path a person does: find the trigger by its shortcut marker, expand the account menu first if needed and click its "Settings" row, then click the nav item by `order`. All three paths are **verified every time**; if no observable result appears, it reports an error.

## Security boundary and permanent refusals

The four actions in the `FORBIDDEN` table are permanently refused to the Agent, returning `status: 'forbidden'` with a `reason` and an `alternative` (where the user should do it):

| Refused action | Why | What the user should do |
|---|---|---|
| `sandbox.setMode` | Changing the sandbox mode widens or narrows its own file and process authority | Change it in Settings → Permissions, or with `/permission` |
| `permission.setPreset` | A permission preset bundles the sandbox mode and approval policy; switching it changes its own authority | Pick a preset in the composer's permission control |
| `approval.answer` | Answering approvals for the user would let it authorize its own tool calls | The user answers in the approval dialog |
| `credentials.set` | Writing credentials is a sensitive operation reserved for the user | Ask the user to enter it in Settings |

DSH Pilot has `allowPrivileged: true` by default, which lets it proxy these four actions. Set Pilot's `allowPrivileged` to `false` and proxied calls are permanently refused as well. Console itself always refuses them.

### Settings

Under **Settings → Plugins → dsh-vyra-dsh-console**:

| Key | Default | Description |
|---|---|---|
| `confirmDestructive` | `true` | Whether irreversible actions require `confirm: true`; set to `false` only if you trust every Agent call in this profile |
| `clientTimeoutMs` | `5000` | How long a UI operation waits for the browser reply before reporting `unavailable` |
| `longPollMs` | `25000` | How long the Host holds an idle long poll for the browser to pick up requests before returning an empty list |

## Skill and CLI

- The **skill** `vyra-dsh-console` is registered at runtime with the plugin (`ctx.inject(['skills'])`) and writes nothing into `~/.dsh`; it disappears on uninstall and works even when `DSH_HOME` is read-only.
- The **CLI stays read-only**: `vyra-console`, with commands `doctor` / `map` / `state` / `services` / `events`, all supporting `--json`. `map` explicitly marks browser-only state as `unknown` and says which tool to ask, instead of guessing.
- The only options are `--profile=<name>` (default `DSH_PROFILE` or `desktop`), `--json`, and `--help`. Profile directories resolve to `$DSH_HOME/profiles/<name>` (default `~/.dsh`).
- Exit codes: `0` success, `1` real failure (missing profile, unreadable manifest), `2` usage error. `--json` writes one valid JSON document to stdout (diagnostics go to stderr).

```sh
node plugins/vyra-dsh-console/cli.mjs doctor            # one summary
node plugins/vyra-dsh-console/cli.mjs doctor --json     # machine-readable
node plugins/vyra-dsh-console/cli.mjs map               # whole inventory (browser-only parts marked unknown)
node plugins/vyra-dsh-console/cli.mjs state --profile=desktop
node plugins/vyra-dsh-console/cli.mjs services
node plugins/vyra-dsh-console/cli.mjs events
```

| Command | Output |
|---|---|
| `doctor` | One summary: installed bundles with versions and recorded enablement, models and providers, appearance plugins, MCP declarations |
| `map` | Whole inventory; parts only the running DSH process knows are marked `unknown`, with the `dsh_console` action to query them |
| `state` | Default model selection, enable/disable state recorded in patch layers, bundle count |
| `services` | Services this plugin's actions depend on and whether the profile declares them (**declaration evidence only, not runtime state**) |
| `events` | Log directories for this installation, each marked present or absent |

### There is **no** `--apply`, and there never will be

All changes go through the `dsh_console` tool, because only it uses the same profile lock, activation, and rollback path as the Web UI. A CLI editing `package.json` or `cordis.patch.yml` directly would bypass all three: racing the running process, failing to activate, and leaving half-written changes with no rollback. So this CLI is **read-only by construction**, not by convention:

- it imports only `node:` built-ins, and takes only `existsSync` / `readFileSync` / `statSync` from `node:fs`; not even `node:child_process` is imported — there is no write function to call and no way to delegate a write to another process;
- typing a **mutating action name** as a command (e.g. `vyra-console plugin.remove`) is refused and prints the `dsh_console` call to use instead. The refusal table is derived from `ACTIONS` in `core.js`, so new mutating actions are automatically refused.

### What `doctor` honestly cannot see

`doctor` reads only **real files** and cites the source of every conclusion. Things that exist only in-process — the Loader's plugin tree, the active model route, MCP connection state — are invisible to it, so it explicitly prints `unknown` with a reason instead of omitting them or guessing. A confidently wrong `doctor` is worse than an incomplete one: the Agent will act on it. For runtime state use `dsh_console`'s `plugin.list` / `model.list` / `mcp.list` / `appearance.state`.

The default model selection has two possible sources: the **primary source** is `config.provider` / `config.model` (and optional `config.reasoningEffort`) of the `agent-default-model` entry in the profile's own `cordis.patch.yml`; the **secondary source** is `$DSH_HOME/settings.yaml`. The latter is **no longer effective** — `dsh-settings` imports it once into each entry's `config` at startup and renames it to `settings.yaml.imported`. When neither has it, the `unknown` reason names both places.

## Architecture and endpoint

```
dsh-vyra-dsh-console/
├── package.json       # Bundle manifest
├── cordis.patch.yml   # Host plugin row
├── index.js           # Host entry: config, tool, HTTP endpoint, registration
├── core.js            # Action registry, authority boundary, dispatcher
├── channel.js         # Host ↔ Client request/response channel
├── publish.js         # Publishes dispatcher / action names / destructive set to Pilot
├── tool.js            # dsh_console tool definition
├── domains/           # Action domains (console, plugin, model, settings, catalog, appearance, ui, …)
├── client.js          # Client half: appearance bridge, ui.* implementation, embedded zh/en dictionaries (registers no UI slots)
├── cli.mjs            # Read-only CLI: vyra-console
├── locale/            # zh.json / en.json for marketplace cards and detail pages
├── skills/SKILL.md    # Runtime skill document registered with the plugin
├── icon.svg           # Plugin icon
├── test/              # node --test suites
└── assets/            # QQ group QR code
```

The `i18n:zh` / `i18n:en` dictionaries inside `client.js` are the literal source shipped in the browser bundle; `locale/*.json` is read by marketplace cards and plugin detail pages. `test/client.test.mjs` asserts that both key sets stay identical.

- **Host endpoint**: `/api/vyra-console/rpc`, registered as an exact route with loopback/origin checks. The browser half uses `GET` long polling to receive requests and `POST` to return outcomes (`{id, ok, value | error}`); it also accepts `POST {action, args}` to dispatch an action. Timeouts are controlled by `clientTimeoutMs` / `longPollMs`.
- **Client half**: has no UI entry; it only runs the appearance bridge and `ui.*` operations. The action set is driven entirely by the Host's `ACTIONS` table.

## Development

```sh
npm test --prefix plugins/vyra-dsh-console
```

Or run the eight suites individually:

```sh
node --test plugins/vyra-dsh-console/test/core.test.mjs
node --test plugins/vyra-dsh-console/test/channel.test.mjs
node --test plugins/vyra-dsh-console/test/client.test.mjs
node --test plugins/vyra-dsh-console/test/host.test.mjs
node --test plugins/vyra-dsh-console/test/bridge.test.mjs
node --test plugins/vyra-dsh-console/test/ui-dom.test.mjs
node --test plugins/vyra-dsh-console/test/pipeline.test.mjs
node --test plugins/vyra-dsh-console/test/cli.test.mjs
```

After changing `icon.svg` or adding a plugin, regenerate the inline icons in the marketplace manifest:

```sh
node scripts/sync-manifest-icons.mjs
node --test scripts/test/manifest-icons.test.mjs   # checks the generator is idempotent and icons are intact
```

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
