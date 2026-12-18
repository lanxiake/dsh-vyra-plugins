# dsh-vyra-plugin-market · Plugin Market

[简体中文](README.md) · **English**

**A plugin market in the left sidebar that is also a tab on the plugins page.** Three top-level segments — Market / Workbench / Installed: multi-source aggregation and cross-source search across Veyra, dsh.so, dshmarket.com, DSH Open Market and DSH Go Market; Apple-style cards with stars and npm downloads; batch install, update, uninstall, enable and disable; a Workbench segment that packages a set of plugins, entry points and Agent capabilities into a workbench you can install, switch and edit in one step; and a `vyra-market` CLI.

## What it solves

DSH's built-in Discover browses one market source at a time and installs one plugin at a time. Community market plugins (`dsh-plugin`) add yet another install channel.

This plugin brings **browsing**, **aggregation** and **batch operations** together:

- **Two entry points**: left sidebar and the plugins page tab; each can be toggled separately in the "Manage market sources" dialog
- **Multiple market sources**: Veyra Picks, dsh.so, dshmarket.com, DSH Open Market and DSH Go Market work out of the box; the source list is the same configuration as "Settings → Plugins → Index sources"; in "Manage market sources" each entry has a one-click copy-URL button and can be dragged to reorder, with the order reflected in the source dropdown
- **Cross-source install detection**: search matches installed bundles in the profile by package name, scoped short name, repo + directory and Git install spec; a plugin installed from another market shows "Installed" directly and never gets an install button again
- **Rename detection (root fix)**: when a plugin is renamed or moves directory (e.g. `vyra-media-studio` → `dsh-vyra-file-manager`), an old-named bundle installed before the rename cannot recognise the new entry — it shows "Not installed", gets missed by "Only updatable", and an update looks for the new name and finds no package. The fix is to record `metadata.aliases` (former package names / directories) on the new entry in `docs/market-manifest`; the index carries it and the client treats those old names as matching keys too: the old bundle recognises the new entry, updatability is decided from the installed version, and an update uninstalls under the old name and installs under the new spec. **Any renamed plugin should add an alias entry to its manifest.** In addition, the Host only marks `update` for "another commit in the same directory", never for renamed or cross-source plugins, so the client compares semantic versions against the locally installed version as a fallback for updatability.
- **Cross-source search**: the "Cross-source search" button beside the search box queries every configured source in parallel, deduplicates by package name and labels each card with its sources; with a query each source returns up to 60 hits, and browsing without a query takes 20 per source
- **Workbench**: the second segment, "Workbench", installs a workbench from a template in the index — install once and member plugins, entry points and enabled state all arrive together; it provides install/switch plans, My workbenches, editing, undo, JSON import/export and deletion that removes only the definition, not plugins; without the optional workbench service you can still browse templates and queue all members with one click
- **One-click translation**: the button at the top of the Market view translates English descriptions in the current list into Chinese and caches them in localStorage; it tries the Host translation route first and falls back to the browser on failure
- **Startup check and update all**: when the client UI loads it checks for updatable plugins in the background (on by default, can be turned off in the source menu), read-only and non-intrusive; after confirmation, "Update all (n)" in the Market toolbar queues every updatable plugin at once
- **Agent-ready**: the `vyra-market` CLI offers cross-source search, version lookup, download and install/update/uninstall plans; in a session you can directly use the Host's `plugin_market` / `plugin_manager` tools
- **Apple-style interface**: large title, segmented pills, rounded cards, hover lift, skeleton loaders, automatic light/dark theming
- **Popularity metrics**: cards show `★ stars` and `↓ npm downloads` (dsh.so tooltips also show downloads from the past week); format-1 sources use native `metadata.sortKeys` sorting, while third-party sources use a compact `stats.json` overlay. The index does not provide install or view counts, so cards do not invent those numbers
- **Card previews**: icon, name, version, author, publish date and status tags (Installed / Updatable / Bundled / Incompatible / Prerelease); sources without icons get a rounded square with the first character and a name-derived background colour so entries stay distinguishable; clicking a card opens details, with no extra button
- **Search and filtering**: full-text search, quick status filters (All / Only market-installed / Only updatable / Not installed) and category all sit in one toolbar row, with Default / Best match / Publish date / numeric sort keys declared by the source (such as stars and npm downloads), ascending/descending toggle, and pagination. "Only market-installed" filters only within the market index; to see what is actually installed in the profile, use the "Installed" tab
- **Lazy loading and caching**: first page is 40 entries, with "Show more" on demand; pages are cached for 5 minutes by source/query so switching back to a source you just viewed restores instantly
- **Background install queue**: installs and updates enter a queue that runs one at a time and keeps going when you switch to chat or another panel. When the queue empties a completion toast shows successes, failures and restart needs at a glance; when a restart is needed it offers "Restart now" (if the client provides a restart bridge) or manual steps
- **Collapsible queue**: "N more in queue" on the progress bar is a toggle; more than 3 queued items are collapsed by default, and expanded the list scrolls on its own at a 180px maximum so cards below are not pushed off screen; the batch bar's selected list is collapsible too when many items are selected
- **Real cancellation**: cancelling the current install/update calls the Host's `cancelInstall`, stops pnpm and rolls back profile files; queued items can be removed directly; the `applying` phase may return `too-late`, which the UI reports faithfully
- **Installed view**: independent of market sources, it lists every bundle from the Host's `listBundles()` — manually installed, installed from other markets, and bundled/optional with the client; it supports search, batch mode, uninstall, enable/disable and reading the local README. The header summary shows "N installed · enabled · disabled", and the tab no longer carries a duplicate count
- **Agent hint**: below the page header is a row, "Use the plugin market directly in an AGENT session"; opening it shows an explanation and 4 use cases (Search & install / Check updates / Uninstall & disable / Batch install), and clicking one copies a ready-to-paste prompt for any session
- **Batch operations**: once selected, you can **install/update, uninstall, enable or disable** multiple plugins at once, with a confirmation dialog listing every target first

## Built-in aggregated sources

| Source | Type | Data |
|---|---|---|
| Veyra Picks | format-1, Host-read | This repository's plugins and listings |
| dsh.so Plugin Market | client adapter | 32,000+ installable entries with stars, npm downloads, security scans and L1–L5 verification levels |
| dshmarket.com catalog | format-1, Host-read | 6,000+ curated entries (`dsh-plugin-catalog`) |
| DSH Open Market | format-1, Host-read | 1,340 community plugins (`dshopen.org`), passing official format-1 validation |
| DSH Go Market | format-1, Host-read | 41 curated plugins with a caching worker (`go.dshtui.com`) |

The three Host catalogs are added automatically the first time the page opens; once deleted they are not re-added automatically. dsh.so is a client-side virtual source and is not written into the profile's index source list.

> We also tested dshbase, LivXue Plugin Shop and dsh.market: the first uses a custom schema, and the latter two carry about 28MB / 72MB of plugin data respectively, which would noticeably slow first paint as built-in sources, so they were not included.

## Usage

Click "Plugin Market" in the left sidebar, or switch to the "Plugin Market" tab on the plugins page. The top of the page has the three segments Market / Workbench / Installed, with "Cross-source search", one-click translation, the search box and the refresh button on the right.

Select some cards and a batch bar appears above; "Install / Update" and "Uninstall" open a confirmation dialog listing every item that will change.

### Search, filtering and sorting

- **Search**: full-text match against names, descriptions and other text provided by the source index; recent search terms stay in a native datalist, up to 5 entries.
- **Quick filters**: the toolbar segment `All / Only market-installed / Only updatable / Not installed` applies only to the current list.
- **Categories**: a category menu appears when the current source declares `categories` (cross-source aggregation uses the categories declared by the aggregate); switching sources clears the category filter.
- **Sorting**: the sort menu offers `Default`, `Publish date` and numeric sort keys declared by the source in `metadata.sortKeys` (for example `stars`, `downloads`); when the search box is non-empty it also offers `Best match`. Directed sorts get a direction button showing the target direction, "Switch to ascending / Switch to descending".
- **Pagination**: a regular single-source view loads 40 entries at a time, and "Show more" appends another page.

### One-click translation

- "Translate" in the Market view's top action row translates **English descriptions that contain no Chinese** in the current list into Chinese; entries already containing Chinese, empty strings and cached originals are skipped. The button tooltip reads "Translate the English descriptions on this page to Chinese (results are cached)".
- It first POSTs all currently pending descriptions to the Host `/api/skill-mcp-manager/translate` route in one batch (the route accepts at most 40 texts per request, so more than that fails) and only accepts translations containing Chinese; when the Host route is unavailable, the limit is exceeded or entries remain untranslated, it falls back to direct browser calls with 3 concurrent workers, trying MyMemory first and Google second per text, each with a 6-second timeout. A MyMemory response containing `MYMEMORY WARNING` is treated as a failure; after Google times out or fails on the network it is not tried again for the rest of the run.
- Progress appears on the button ("Translating n/N"). If the whole batch yields no translation at all, the button changes to "Translation failed (engine unavailable)", and originals are never cached as translations.
- Results are cached in localStorage `vyra-market.translations` keyed by the English original, up to 2000 entries; beyond that the earliest entries are dropped.

### Startup check and update all

- The client UI runs one update check in the background when it loads (rather than waiting for the Market page to be opened). It is on by default; the bottom of the source dropdown has a "Check updates at startup" toggle stored in localStorage `vyra-market.autoCheck` (`on` / `off`).
- The check prefers the Veyra index among configured sources and otherwise uses the first configured source; it reads the first 500 entries and compares against `listBundles()` by installed version to count what can be updated. A system notification, "N update(s) available", appears only when browser notification permission is already `granted`; every failure is silent so startup is never interrupted.
- The Market toolbar shows "Update all (n)" when the current list has updatable entries and the quick filter is not "Only updatable"; after the confirmation dialog lists the changes, they are updated one by one through the same install queue.

## Workbench

The "Workbench" segment groups the plugins a job needs into one installable, switchable and editable definition (schema `vyra.workbench/1`). It relies on the optional workbench service `dsh-vyra-workbench`, but still works in a degraded mode without it.

### Templates and install plan

- **Workbench templates**: with a service they are read from the service's `GET /vyra-workbench/api/templates`; without one the page falls back to the top-level `workbenches` of the market index (trying the current source, then the Veyra domestic and overseas indexes in turn). Templates are grouped by `audience.roles[0]`.
- **Template card**: shows the icon (relative paths in the index resolve against the index URL that carried it), title, description, member count or installed coverage (`h/t installed`), a `Current` badge (when the active workbench comes from this template), the `source` tag, and the entry list — each entry only shows the hint `Open "{title}" in the left panel`; it is not a clickable live entry. After installation, entries are provided by the member plugins.
- **Install plan**: when the service is available, the template button reads "View install plan"; it reads the profile first and lists a plan row for every member without writing anything. The primary button "Install this workbench" is disabled when a required member is missing.
  - Plan row states: `Enable after download` (not installed and present in the index), `Installed · enabled` (installed and currently running), `Installed · will enable` (installed but currently disabled), `Not on this platform` (`when.platforms` does not match the current platform), and `This member is not in the index; installing it will fail`. If the platform cannot be read while a member has a platform restriction, it shows `Platform unknown — not installed yet` and a summary note at the top.
  - Top KPIs: To download, Already installed (skipped), Enabled on apply, and Need a restart (all downloads, without HMR).
  - A required member missing from the index blocks the whole install; a missing optional member only warns.
- **Installing**: members to download and members that are installed but disabled and planned to be enabled are queued on the market's own install queue; the workbench definition is then written (`origin` points at the template, `dirty: false`, `lastEdit.by: template-sync`) and `POST /apply` makes it current, with the notice `Installed "{title}" and made it active`.
- **Degraded one-click install**: when the service is unavailable the template button becomes "Install this workbench"; pressing it only queues the members and shows `Sent the members of "{title}" to the install queue`. No workbench definition is stored and "My workbenches" is not shown. A missing required member still blocks the action.

### My workbenches

- Shown only when the service is available. A card lists the name, `N members · N enabled · origin` (`From template "…"` / `Imported` / `Blank`), the `Current` badge, and the provenance marker `Following the template` / `Changed by an Agent` / `Changed by you`.
- Actions: non-current cards can "Switch"; every card can be "Edit", "Export" or "Delete". Deletion requires pressing twice in a row; the prompt makes clear that only your definition is removed, no plugin is uninstalled, the template remains and can be reinstalled at any time.

### Switching workbenches

- Clicking "Switch" on a non-current card opens a switch plan first: target members that are enabled but not running appear under "Enabled after switching"; members unique to the current workbench that are running appear under "Disabled after switching (from "{title}")"; members shared by both stay untouched and are not stopped and started again.
- Members the Host marks `management-required` are never disabled and appear in the blocked list with the reason. The plan notes that plugin files remain, so switching back downloads nothing.
- Applying queues enable/disable orders on the same queue and calls `POST /apply` to switch the active workbench.

### Editing, undo, import and export

- **Edit**: change the workbench name and each member's `Enabled` / `Required` flags; saving writes the whole document (`dirty: true`, `lastEdit.by: user`) and shows `Saved "{title}"`. Editing changes only your own copy; the template stays unchanged.
- **Undo**: after a write an undo bar appears; "Undo" calls `POST /vyra-workbench/api/undo` to return to the state before the last write and reapplies members from that definition.
- **Export**: downloads `vyra.workbench/1` JSON (file name `<id>.json`); if the Host environment cannot download, the JSON text is shown on the page instead. Importing it restores the same state.
- **Import**: "Import JSON" at the top of the Workbench page accepts pasted JSON or a chosen `.json` file; the workbench service validates it and strips credential fields, reporting which fields were stripped. An invalid document shows `That JSON is not a valid workbench: reason`.

### Workbench service

- The workbench page talks to `dsh-vyra-workbench` only through the same-origin HTTP prefix `/vyra-workbench/api`, with an 8-second timeout per request; it never imports the service code. If the service is absent, refuses or is removed, the page degrades instead of breaking.
- Workbench ids are 2–40 characters: the first is a letter or digit and the rest are `[a-z0-9-]`; each workbench definition also maps to a record bundle (`dsh-vyra-workbench-<id>-local`).
- **Not installed**: a banner reads "The workbench service is not installed. For now you can browse templates and install one in a single step; customising, switching and Agent edits need it." Pressing "Install it" installs the service via `pluginManager.installBundle('dsh-vyra-workbench', { enabled: true })` and then probes `GET /state`; "The workbench service is ready" appears only after the probe confirms `available`, while an installed but silent service says a client restart is needed.
- **Refused**: when the service is running but rejects the request, its reason is shown separately (commonly a page origin mismatch on desktop, such as `dsh-app://`), with no repeat-install button, to avoid a reinstall loop.
- Platform rules use client platform names (`win32`, `darwin`, `linux`, `wsl` and so on; the list is in `workbench/when-platforms.json`); when the platform is unknown, members with platform restrictions are held back.

## Using the plugin market in AGENT sessions

Below the page header is a row, "Use the plugin market directly in an AGENT session"; opening it shows an explanation and a row of use cases, and clicking one copies the prompt to the clipboard so it can be pasted into any session.

You do not need to remember tool names: **just say what you want and the Agent picks the channel**.

| Use case | Copied prompt | What actually happens |
|---|---|---|
| Search & install | Search the DSH plugin market for a screen recorder and install a highly rated one | The Agent installs with the Host `plugin_manager` (`list_bundles` / `install_bundle`); use `vyra-market search` when looking for the same plugin across sources |
| Check updates | See which installed DSH plugins can be updated, list them, then update them all | For each entry with `update` in `plugin_manager list_bundles`, call `install_bundle`; anything not applied immediately returns `nextStep` |
| Uninstall & disable | Remove DSH plugins I no longer use; disable anything that takes too much space instead of uninstalling | `remove_bundle` / `set_bundle` (`enabled: false`) |
| Batch install | Install the SSH terminal, OCR and music panel plugins at once and tell me which need a restart | Call `install_bundle` in turn; for read-only work let the Agent run `vyra-market install --json` first to show an install plan for confirmation |

Notes:

- Every write through `plugin_manager` needs `danger-full-access` or approval for that call; approval does not change the session permission mode.
- Installs that need a restart carry `restart-required`, and the Agent will tell you explicitly to restart the client.
- To look without installing, use `vyra-market search|info|download --json`; these are read-only by default throughout.

## Background install queue

- Installs and updates enter a FIFO queue and run one at a time; clicking install while one is running appends to the tail instead of replacing the current item.
- The queue belongs to the plugin module, not the page component: switching to chat or another panel, or closing the plugins page, does not stop it.
- The progress bar shows the current item, its queue position, the Host phase (installing / cancelling / applying) and elapsed time; pnpm logs can be expanded.
- "N more in queue" is the queue toggle: more than 3 queued items are collapsed to a single row by default; expanded, the list is at most 180px high and scrolls on its own, and clicking again collapses it. Installing dozens at once therefore never pushes the cards below off screen.
- "Cancel" does the following:
  - removes queued items that have not started;
  - calls `cancelInstall(requestId)` for the current install/update, so the Host kills the process and rolls back `package.json` / `pnpm-lock.yaml`;
  - once the `applying` phase is reached it returns `too-late`, and the UI says "the apply phase has started; this install cannot be aborted".
- When the queue empties an in-app toast appears with successes, failures and restart needs; if a `layout` service exists, it can open the sidebar market panel in one click.
- When a restart is needed the toast no longer auto-dismisses and offers a "Restart now" button — provided the desktop client exposes a restart bridge (see below). Without a bridge it is replaced by a full sentence of manual steps, never a button that does nothing when pressed.

**The restart button's boundary**: restarting DSH is the Electron main process's job (`app.relaunch()`); the plugin market runs in the renderer and cannot stop or start the Host itself. The UI therefore probes `window.dshDesktop.restartApp()` and shows the button only when it exists; the installed view's enable/disable/uninstall notice bar does the same. The current official desktop client does not yet provide this bridge, so you see manual instructions; on a client that provides it the same spot becomes a clickable button without any change on the market side. The system tray is not owned by the plugin, so no restart entry can be added there.

**Boundary**: the queue is only guaranteed to survive page switches within one client session. Refreshing or closing the client loses the in-memory queue; the Host may still finish that pnpm run, but the client cannot reconnect to a `requestId` it has lost.

## Installed view

The top of the market page has the segments Market / Workbench / Installed:

- "Installed" does not depend on any market source; it reads `pluginManager.listBundles()` directly. It supports search and a batch mode, and splits the list into "Installed plugins" and "Bundled with DSH".
- Counts are no longer attached to the tab: the header summary shows "N installed · enabled · disabled", and the tab just says "Installed". The Market toolbar filter "Only market-installed" filters only within the current market index and is not the same as everything installed in the profile.
- So plugins added manually with `dsh plugin add`, installed from other markets, bundled with the client or optional all appear with the corresponding tags.
- Each card supports **details, uninstall, enable/disable**; buttons are hidden or disabled with a reason when a bundle is not uninstallable or read-only. Batch mode can uninstall, enable or disable several at once.
- Details call `readBundleDetail(name, lang)` first to read the installed package's local README; older Hosts without that method fall back to the manifest description.
- After an operation the `plugin-manager/changed` event refreshes the list; no manual re-entry is needed.

This round does not include "check for updates/update non-market-installed plugins", to avoid mixing the discovery, install and update channels.

## Display locations

The plugin market is no longer in Settings (the settings menu is too narrow for the market UI). The "Manage market sources" dialog has a "Show in" toggle:

- **Sidebar**: controls the `sidebar.panellist` row; when off the sidebar no longer shows the row, but the `main` panel remains and the completion toast's "View" can still open it.
- **Plugins page**: controls the "Plugin Market" tab on the plugins page.

At least one of the two switches always stays on: turning one off automatically keeps the other, so both entry points can never be closed at once. The switches are stored in browser localStorage. The dialog also notes that the plugin market is no longer in Settings and its entry points are only these two.

## Managing market sources

At the bottom of the source dropdown is "Manage market sources…", which lets you:

- view the configured source list, copy each source's URL, add a custom index URL, remove sources, and drag to reorder (the order is reflected in the source dropdown).
- add built-in community catalogs from "Recommended" with one click.
- change "Show in" (see above) and "Network line" (see below).
- read the dialog's note that this edits the same list as "Settings → Plugins → Index sources", and that indexes are third-party content, so add only sources you trust.

## Network line

The "Manage market sources" dialog also has "Network line":

- **Auto**: when the market opens it probes latency to domestic endpoints (npmmirror / GitCode) and overseas endpoints (npmjs / GitHub); it prefers domestic when domestic is reachable, switching overseas only when overseas is at least 1.5× faster. The result is cached for 24 hours.
- **Domestic**: the Veyra index uses `docs/index.json`, and plugins install from GitCode.
- **Overseas**: the Veyra index uses `docs/index-github.json`, and plugins install from GitHub.
- "Check again" re-probes immediately; when a market source fails to load, the error page offers a direct "Switch to domestic/overseas line" button.
- This switch applies only to the single logical Veyra source; install sources for third-party sources are declared by their own indexes and are not rewritten.

## Loading and caching

- The first page loads 40 entries; each "Show more" adds another 40.
- Pages are cached for 5 minutes by `source + query + category + sort + offset`; switching back to a source/query just viewed restores it immediately without another Host round trip.
- The Host index itself has a cache of about 10 minutes; parsed dsh.so data is cached for 6 hours within a session.
- The refresh button clears both the client page cache and makes the Host bypass the index cache.
- `plugin-manager/changed` clears the page cache so install states do not go stale.

## Cross-source search

The search box has a "Cross-source search" button next to it, and the source menu also has "All market sources":

- Each configured source is queried in parallel (Veyra, dsh.so, dshmarket.com, DSH Open Market, DSH Go Market and custom sources).
- Cards are deduplicated by package name; when several sources carry the same plugin, installed/updatable entries are preferred, then the newer version.
- Card tags show the sources; at most two duplicate sources are shown and the rest collapse into `+N`.
- With text, each source returns up to 60 hits; browsing without text takes 20 per source; cross-source mode does not offer infinite pagination. As results stream in, the page shows "Aggregating sources (done/total)…".
- A failing source does not affect the others; the page reports how many sources failed and their specific errors, entering the error state only when all fail.
- Normal single-source browsing still keeps full pagination and that source's category/popularity sorting.

## Agent CLI

The plugin package ships `cli.mjs`, which is also available as the `vyra-market` command once installed. It is read-only by default:

```sh
node plugins/vyra-plugin-market/cli.mjs search "context" --limit 10 --json
node plugins/vyra-plugin-market/cli.mjs info <package-name> --json
node plugins/vyra-plugin-market/cli.mjs list --profile desktop --json
node plugins/vyra-plugin-market/cli.mjs sources --json
node plugins/vyra-plugin-market/cli.mjs download <package-name> --dest ./vendor --json
node plugins/vyra-plugin-market/cli.mjs install <package-name> --json   # prints an install plan
node plugins/vyra-plugin-market/cli.mjs update <package-name> --json    # prints a remove+add plan
node plugins/vyra-plugin-market/cli.mjs uninstall <package-name> --json # prints an uninstall plan
```

- Commands: `search`, `info`, `download`, `install`, `update`, `uninstall`, `list`, `sources`.
- Built-in source ids: `veyra`, `dshmarket`, `dshopen`, `dshgo`; `--source=<id|URL>` is repeatable and restricts which sources are queried.
- `--region=domestic|overseas` selects the Veyra index edition (default `domestic`).
- `--limit=<n>` (default 25), `--version=<v>`, `--dest=<dir>` (default `~/.dsh/market-downloads`), `--profile=<name>` (default `DSH_PROFILE` or `desktop`), `--dsh=<path>` (default `DSH_BIN` or `dsh` on PATH), `--spec`, `--apply`, `--refresh`, `--json`, `--lang=zh|en`.
- Only `--apply` runs the official `dsh plugin --profile <p> add/remove`; it needs `--dsh`, `DSH_BIN` or a `dsh` on PATH.
- Without `--apply` it prints the `installSpec` and the equivalent `plugin_manager` tool call (such as `install_bundle` / `remove_bundle`), so the Agent can go through the Host tools.
- The CLI uses a 10-minute index cache in `~/.dsh/vyra-market-cache.json`; `--refresh` skips the cache.

Recommended flow for Agents:

- Search/versions: CLI cross-source search plus the `plugin_market` tool.
- Install/uninstall/enable/disable: prefer the Host `plugin_manager` tools (the same profile lock, activation and rollback).
- Updates: the market UI update keeps the Git source; the CLI `update` is remove+add, which may reset configuration and needs confirmation.
- Confirm the source and trust of third-party code and build scripts before installing.

## How it can install plugins

**It does not install plugins itself.** Every read and change goes through the client's own Remote APIs:

| What it does | Which one |
|---|---|
| Read market sources, search, paginate | `remote.pluginMarket` |
| Install, update, uninstall, enable, disable | `remote.pluginManager` |

Therefore:

- **There is only one index source configuration**. Switching sources here edits "Settings → Plugins → Index sources", not a separate copy
- **Install results match the official path**. It uses the same plugin manager, the same profile lock and the same pnpm channel
- **format-1 indexes are still fetched and parsed by the Host** (so an index source works even without CORS); only the dsh.so adapter and the `stats.json` overlay are fetched directly by the client, both with `Access-Control-Allow-Origin: *`, and both degrade silently on failure

## Boundaries

- **Indexes are third-party content**: titles, icons and install sources are declared by the index itself, and the client only validates the format. Add only sources you trust
- **Updates only take effect for Git-installed plugins**: `updateBundle` only accepts versions the Host marks `update: true` (another commit in the same repository directory); for local `file:`/`link:` directory installs, npm-name installs, or Git installs without a full commit, the Host refuses before acting, and the market automatically falls back to "uninstall the old version + install the new version of the entry from the market index", reinstalling the old version if the install fails
- **Bundled (`provided`) plugins never get an uninstall button** — they were not installed by this profile and should not be removed here
- **A workbench only orchestrates members, it does not replace them**: switching only disables members unique to the current workbench, never uninstalls; deleting a workbench removes only the definition, never plugins; the actual opening of entries and actions are provided by member plugins
- **The workbench service is optional**: without `dsh-vyra-workbench` you can only browse templates and send their members to the install queue with one click; saved, switched or edited workbench definitions are unavailable

## Installation

**Install from npm (recommended)** — the package is published to npm and does not depend on a git commit in this repository:

```sh
dsh plugin --profile <profile> add dsh-vyra-plugin-market
```

Or have an Agent install it with the Host `plugin_manager` (`install_bundle`, with `target` set to `dsh-vyra-plugin-market`). You can also run `npm i dsh-vyra-plugin-market` directly to install the `vyra-market` CLI.

> After a first publish a version spends some time in **Validating** (npm's automated review), during which `npm install` may not pick up the new version — only when the package page on npmjs.com shows **Published** under "Version History" is it installable.

**Install from the market index** — add this under "Settings → Plugins → Index sources" in the client:

```
https://lanxiake.github.io/dsh-vyra-plugins/index.json
```

Then search for "Plugin Market" and install it.

> **In-place updates in "Market → Installed" only work for git-installed plugins** (the Host marks `update` for another commit in the same repository directory). For npm-installed versions, uninstall and reinstall, or reinstall over the top with the `dsh plugin add` command above.

## Why there is no Host half

Fetching, parsing, searching and paginating format-1 indexes, and annotating install state, all live in the Host-side `pluginMarket`; plugin changes live in `pluginManager`. dsh.so's index format is not format-1, so the client adapter reads, filters and paginates it; it still hands the final install spec to `pluginManager`. There is no second index source configuration, profile lock or install channel. Workbench definitions and templates are provided by the optional `dsh-vyra-workbench` service, which the market page calls only over HTTP and does not fold into the Host APIs.

## Development

```sh
pnpm run test:market        # pure-logic self-checks + a render pass with stub React/Remote
pnpm run test:workbench     # workbench pure-logic and service-side tests
pnpm run build:stats        # regenerate docs/stats.json (needs access to awesome-dsh-plugin.com)
pnpm run build:index        # regenerate docs/index.json (reads stats.json to write sortKeys)
```

`test.mjs` covers card states, batch plans, queue append/cancel, `requestId`, the dsh.so adapter, stats matching, translation helpers, the workbench pure layer (install/switch plans, state parsing, definition derivation and id validation), checks that the inlined modules match their source, and installed tags; `render-check.mjs` renders the tab for real against stubs, verifying registration in `plugins.tab`, `sidebar.panellist` and `main`, automatic source adoption on an empty list, card Install going through `installBundle`, details/enable/disable/uninstall for non-market bundles in the Installed view, and the Workbench segment's template shelf, install plan, My workbenches, missing/refused service and degraded flows.

The pure-logic modules under `workbench/` (`api.mjs`, `config.mjs`, `derive.mjs`, `plan.mjs`) are inlined into `client.js` through `workbench/client-inline.mjs` and cannot be imported directly; `test.mjs` checks that the inlined copy matches the source. `workbench/*.test.mjs` runs the module-level tests; `test:workbench` also runs the `dsh-vyra-workbench` service-side tests and build tests.

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
