# dsh-vyra-skill-mcp-manager · Skills & MCP Manager

[简体中文](README.md) · **English**

**A single management UI for skills and MCP** — browse, search and install without editing profile config lines by hand.

```sh
dsh plugin --profile web add dsh-vyra-skill-mcp-manager
```

## What problem it solves

DSH manages skills and MCP servers in different plugins: installing a skill means editing `cordis.yml`, installing an MCP server means editing somewhere else, and you still have to find the paths yourself. This plugin brings both into one interface:

- **Skills**: list installed skills and their usage, view `SKILL.md`, upload folders / zips, enable or disable, open the directory, uninstall
- **MCP**: list configured servers, configure manually or paste JSON, edit config files, expand tools and disable them individually
- **Market**: aggregated search for the skill and MCP markets, category sidebar, source filtering, usage-count filters, and one-click Chinese translation for descriptions and bodies
- **Unified browsing**: four tabs "My Skills / My MCP / Skill Market / MCP Market" share the same search, categories, usage filters and sorting

## Aggregated market

The skill market and MCP market **no longer ask you to pick a source first**. One search queries every built-in source in parallel, deduplicates results by `slug`, and shows which sources each card came from:

| Market | Built-in sources |
|---|---|
| Skills | skills.sh, ClawHub, skillsmp, trusttools, browse.sh, SkillHub, ModelScope (SkillNet optional, off by default) |
| MCP | Official MCP Registry, Smithery, npm (`keywords:mcp-server`), awesome-mcp-servers |

**Each source returns only 10 rows per page**, queried concurrently; **a source taking longer than 4 seconds is marked "unreachable"** instead of holding up the whole page.
Measured on the same machine: skill first page 8.0s → 0.46s, next page 13.8s → 2.3s, searching `pdf` 11.4s → 4.0s.
When paging, already-rendered slugs are passed along, so entries never repeat across pages.

**Two sources that never returned data were removed.** LobeHub returned 0 rows every time as either a skill source or an MCP source
(missing credentials on the skill side, the CLI failing outright on the MCP side), so it was removed from both — keeping it only made the header permanently
show "1 source unreachable".

The source pills in the toolbar now only **filter** results already fetched; they no longer decide which source to query. The header shows
"Hit N rows · M sources"; if a source is down it shows "N sources unreachable" and lists the concrete errors —
previously that looked exactly like "nothing found".

**SkillNet is off by default.** In testing its public API returned 504 for about half of requests, so including it in the first-page search
would slow down or break the market. It can be enabled in settings (`skillnet: true` in `settings.json`).

### Search, filtering and sorting

- **Mixed Chinese–English search**: English is split on whitespace, while Chinese also gets a sliding two-character window (e.g. "语音合成" → "语音" "音合" "合成"); every term must match the name / slug / server name / description, case-insensitively. It applies to local filtering on both "My" tabs and to secondary filtering of already-loaded market results.
- **Source filter**: skill market has "All sources / SkillHub / browse.sh / ClawHub / skills.sh"; MCP market has "All sources / Official MCP / Smithery / npm / awesome-mcp"; it only filters results already fetched.
- **Usage filter**: every tab's toolbar has "All counts / Used / Never called / High frequency (≥5)", plus "Default order / Most called / Least called".
- **Category sidebar**: shown when the list contains at least two categories and no custom market is loaded; see the next section.

### One-click translation (list, description and body)

- The toolbar's "One-click translate" translates the **English descriptions** in the current list into Chinese: entries already containing Chinese are skipped, cache hits are reused, and only uncached entries are sent; the button shows "Translating n/N". Results are cached in localStorage `vyra-skill-mcp.translations` (kept up to 2000 entries) and reused across tabs and pages.
- It first calls the host route `/api/skill-mcp-manager/translate` (up to 40 texts per call; DSH's built-in `translator` service tries bing then google, 10 seconds each). If the host is unavailable it falls back to the browser calling MyMemory (8 seconds) and Google (6 seconds; after the first timeout Google is skipped for the rest of the session). When MyMemory's quota is exhausted (`MYMEMORY WARNING` or 429) it honestly reports "free translation quota exhausted" and treats it as a failure — the original text is never stored as a translation in the cache.
- In **entry details**, an English description can be translated separately with "Translate description / Retranslate", toggling with "Show translation / Show original"; it shares the same cache as the list. On failure it shows "Translation engine temporarily unavailable".
- **Skill body translation**: details offer "Translate body", which translates the Markdown body of `SKILL.md` line by line while preserving prefixes
  (`#`, `>`, `-`, `*`, `1.`), skipping code blocks, lines containing Chinese, bare links and separator lines, and only translating lines with 3+ Latin letters; batches of 20 lines go through the host translation route, falling back to the browser if needed, and results are cached by original text. During translation it shows
  "Translating n/N"; afterwards you can "Show original / Show translation" or "Retranslate body"; if everything fails it shows "Translation failed".

### Custom market

The skill market and MCP market toolbars each have a "Custom market" input: enter a JSON index URL starting with `http://` or `https://`
to replace the built-in sources; clear it or click "Clear" to restore them. The index is fetched by the host (avoiding browser
CORS), cached for 5 minutes, limited to 8MB / 25s timeout / 3000 entries; skill rows support `repo` or `url`,
and MCP rows accept the Official Registry's `server` / `packages` / `remotes` structure.

## Categories

"My Skills", "My MCP" and both market pages have a category sidebar (shown when at least two categories appear in the list), using
**SkillNet's ten categories**, with Chinese labels mapped one-to-one to the upstream values:

| Chinese label | SkillNet value |
|---|---|
| 软件开发 | Development |
| 测试质量 | Testing |
| AI 与生成 | AIGC |
| 效率办公 | Productivity |
| 商业运营 | Business |
| 学术研究 | Research |
| 科学计算 | Science |
| 安全合规 | Security |
| 生活娱乐 | Lifestyle |
| 其他 | Other |

Classification prioritizes **domain words over tool words**: purpose first (documents, research, healthcare, marketing…), then implementation
(python, git, docker…), falling back to "Other" if neither matches. That way `pdf` lands in Productivity instead of being pulled into Development by `python`
in the description. Skills that declare `category` in their `SKILL.md` frontmatter follow that declaration.

Two known granularity limits, documented here so they are not mistaken for bugs:

- **Upstream categories are coarse to begin with.** `pdf / docx / pptx / excel` all sit in Productivity; `git / shell / sql /
  docker` all sit in Development. Filtering stops at that level.
- **Installed skills have no category field.** Categories are inferred from keywords and are occasionally off.

Keywords match on word boundaries — `test` inside `@latest` does not count as a testing word, otherwise an image-generation server would land in
"Testing".

## My Skills

- **Upload / import**: drag a skill folder or `.zip` into the dashed box, or click to pick a local folder; a folder is read as a whole,
  and a zip is automatically extracted and installed (host limit 40MB). The folder must contain `SKILL.md`, otherwise nothing is installed.
- **Cards**: show the skill name, description, category tags, source, installed badge, and usage "Called N times"; clicking a card opens the
  skill's directory directly.
- **Actions**: each card supports "Disable / Enable", "Directory", "Uninstall" and "Preview". Uninstall moves it to the trash directory.
- **Details dialog**: shows description, source, version and other tags; the body supports "Preview" Markdown and "Source" views,
  can "Copy" the full text, open the "Source page", and translate the description and body (see above). When installed the bottom button is
  "Uninstall", otherwise "Install".
- **Local preview**: only allows reading `SKILL.md` under configured skill roots (`~/.agents/skills`, `~/.dsh/skills`,
  `~/.dsh/market/skills`, plus skill directories containing `SKILL.md` under the active profile's `node_modules`);
  path prefix and filename are validated, and anything over 200KB is rejected. Remote preview reads `SKILL.md` from GitHub, up to 200KB.

## My MCP

- **Configure MCP manually**: fill in the server name, transport (`stdio 命令` or `HTTP 地址`), start command and arguments
  or service URL, plus optional environment variable JSON (e.g. `{"API_KEY":"xxx"}`), then click "Save and connect".
- **Paste MCP JSON**: accepts `{ "mcpServers": { ... } }` or a single server object; batch import installs each one and
  summarizes successes / failures. A card's "Edit JSON" pre-fills that server's config and turns the button into "Save changes".
- **Edit config file**: open a `.json` file under the MCP config directory, edit it directly and save; the host only allows `.json`
  files under MCP config directories, with an object at the top level. After saving it says "Config file saved; toggle a switch or reconnect to take effect".
- **Cards**: show server name, transport, source, enabled status, usage "Called N times" and category tags; clicking a card opens the
  directory containing its definition. Actions include "Disable / Enable", "Directory" and "Uninstall".
- **View tools (N)**: expands the MCP tools provided by that server, showing "N tools · about X context",
  "K disabled", and about how much context each tool takes (estimated as name + description + parameters character count divided by 3.5).
  Each tool can be individually disabled / enabled; the choice is stored in
  `~/.dsh/storages/skill-mcp-manager/tools.json` and applied through each Agent's `tools.restrict`.

## Usage statistics

The panel counts real tool invocations and persists them to `~/.dsh/storages/skill-mcp-manager/usage.json`:
skills are counted by slug, MCP servers accumulate a total and per-tool counts by server prefix. The "Called N times" on cards, the
count filters (Used / Never called / High frequency ≥5) and sorting (Most called / Least called) all read this data; counting is
best-effort local counting and starts over from 0 if the file is lost.

## Agent-ready: `vyra-skill` CLI

The package includes `cli.mjs`, available as the `vyra-skill` command after installation. **Read-only by default**; write operations require `--apply`:

```sh
vyra-skill search "pdf" --json
vyra-skill search "视频" --category="AI 与生成" --json
vyra-skill info <slug> --json
vyra-skill list --json
vyra-skill categories --json
vyra-skill open-dir <slug>
vyra-skill install <slug|url> --json        # print a plan, don't write
vyra-skill install <slug|url> --apply
vyra-skill uninstall <slug> --apply
vyra-skill enable|disable <slug> --apply
vyra-skill mcp search|list|install|uninstall|enable|disable|open-dir …
```

- Options: `--category=<Chinese label or value>`, `--limit=<n>` (default 25), `--source=<id>`,
  `--skillnet` (include SkillNet in this search), `--skills-dir=<dir>` (repeatable),
  `--mcp-dir=<dir>`, `--apply`, `--json`, `--help`.
- Default skill directory order matches the panel: `$AGENTS_HOME/skills` → `$DSH_HOME/skills` →
  `$DSH_HOME/market/skills` → `skills` / `design-system-skills` roots under the active profile's `node_modules`,
  deduplicated by shallowest root.
- Prefer the CLI for market search and category filtering; alternatively prefer the host's `skill_market_*` / `mcp_market_*` tools
  (`skill_market_search`, `skill_market_install`, `skill_market_list`, `mcp_market_search`,
  `mcp_market_install`, etc.). Search before installing and state the source.
- `skill_market_list` defaults to `scope: "all"`, matching all roots shown in the panel's "My Skills" tab;
  passing `scope: "market"` lists only the install directories in `settings.skillDirs`.

**There is no upgrade command.** Skills and MCP servers only have install and uninstall; when a user asks to "upgrade", the Agent should explain
that this requires uninstalling and reinstalling, rather than pretending an in-place upgrade exists.

## Usage

Open the "技能 & MCP" panel from the main window sidebar. The panel reads and writes the skill directories and MCP config under the profile directly;
routine operations (upload, enable/disable, uninstall, config editing) need no restart. After editing an MCP config file directly, toggle a
switch or reconnect for it to take effect.

## Panel location

**Main window sidebar → 技能 & MCP** (`sidebar.panellist`, order 15)

## Privacy and boundaries

- **Local parts**: installed-skill management, MCP config reading/writing, upload/import, usage counting and tool toggles only touch local directories and
  `~/.dsh/storages/skill-mcp-manager/`; the usage file contains counters only, not conversation content.
- **Market queries go online**: skill sources are skills.sh, ClawHub, skillsmp, trusttools, browse.sh, SkillHub and
  ModelScope (SkillNet off by default; enable with `skillnet: true` in `settings.json`); MCP sources are
  Official MCP Registry, Smithery, npm and awesome-mcp-servers. Custom markets are fetched by the host on your behalf. The market is unavailable offline, while
  both "My" tabs keep working.
- **Translation sends English text**: list one-click translation, description translation and body translation send the English description / body lines to
  the host `/api/skill-mcp-manager/translate` (DSH's built-in translator or the MyMemory public API).
- **Remote preview goes online**: reading a remote skill preview has the host call the GitHub API to fetch `SKILL.md`.
- **Installing an MCP server runs commands you confirmed** — **it modifies your profile config**, listing the exact changes beforehand;
  tool disabling takes effect through the Agent's `tools.restrict`.

## Installation

In the client, add this to "Settings → Plugins → Index sources":

```
https://lanxiake.github.io/dsh-vyra-plugins/index.json
```

Then search for "技能 & MCP" and install.

## Known limitations

- The panel shows **config state** and does not replace authoring the skill content itself; the actual MCP server connection is handled by DSH's MCP
  plugin, and this plugin only manages configuration.
- Search only matches name / slug / server name / description — **source labels and category labels are not searchable**
  (e.g. searching "用户目录" or "插件提供" finds nothing).
- Categories are inferred from SkillNet's keyword table; upstream is coarse and installed skills have no category field, so results are occasionally off.
- Local preview is limited to configured skill roots; uninstall moves to the trash directory, and the panel does not currently offer a restore-from-trash entry.
- Translation depends on the host translator or free public APIs; it can fail when quota is exhausted or the network is restricted, and failures are not cached.
- **No in-place upgrade**: skills and MCP servers only support install, uninstall and enable/disable; upgrading requires uninstalling and reinstalling.

## Where the data comes from

Installing one plugin is enough — **the data layer is bundled inside this package** (`vendor/dsh-skill-mcp-market`), so you do not need to separately install
`dsh-skill-mcp-market`.

The bundled code is the host half of [dsh-skill-mcp-market](https://github.com/kuailexiaozixin/dsh-skill-mcp-market)
(MIT, `vendor/dsh-skill-mcp-market/LICENSE`). It provides:

| Component | Role |
|---|---|
| Skill provider | Mounts the `skills` provider so installed skills actually appear to the model |
| `/api/dsh-market/rpc` | Data API for the panel to list, search and install (including aggregated channels `skills.aggregate` / `mcp.aggregate`) |
| 12 `skill_market_*` / `mcp_market_*` / `market_*` tools | Let the model search and install on its own (`market_get_settings`, `market_set_paths`, `skill_market_search`, `skill_market_install`, `skill_market_list`, `skill_market_uninstall`, `mcp_market_search`, `mcp_market_install`, `mcp_market_list`, `mcp_market_probe`, `mcp_market_set_enabled`, `mcp_market_uninstall`) |

This package's own `index.js` provides the 10 panel routes (skill preview, custom market, zip import, health check,
usage, tool list, tool toggle, MCP config read/write, translation, plus the legacy-compatible `lobehub-register`),
`lib/` provides the category, aggregation, paging, SkillNet and MCP source logic shared by the panel and CLI
(`classify.mjs`, `aggregate.mjs`, `paging.mjs`, `skillnet.mjs`, `mcp-sources.mjs`), and
`cli.mjs` is the Agent-facing `vyra-skill`.

## Changelog

### 1.5.1

**Better search and translation, CLI and preview roots aligned.**

- Added mixed Chinese–English search (whitespace terms for English, two-character sliding windows for Chinese, every term must match).
- "One-click translate" now prefers the host: `/api/skill-mcp-manager/translate` first uses DSH's built-in translator
  (bing → google), falling back to MyMemory; MyMemory quota exhaustion is treated as failure, and results are cached in
  `vyra-skill-mcp.translations` (max 2000 entries).
- Entry details gained description translation and line-by-line `SKILL.md` body translation (preserving Markdown prefixes, skipping code blocks).
- Added usage-count filters (All / Used / Never / High frequency ≥5) and sorting (Default / Most called / Least called),
  plus "Called N times" on cards.
- Fixed local preview only allowing the two market directories, which made preview fail for every plugin-provided / host-bundled skill;
  it now allows all configured skill roots (still checking path prefix, `SKILL.md` and 200KB).
- The `vyra-skill` skill root order now matches the panel, fixing `list` seeing only a handful of skills;
  `skill_market_list` gained a `scope` parameter, defaulting to `all` to match the panel, while `market` lists install directories only.
- Fixed source providers whose skill name is not a valid slug throwing and breaking the whole run's listing.

### 1.5.0

**Mixed Chinese–English search and one-click translation.** English descriptions in the list can be translated to Chinese with one click; added usage counting,
filters and sorting; the CLI now enumerates the same skill roots as the panel.

### 1.4.1

**Faster paging + MCP switched to 4 sources that actually work.**

- 10 rows per source per page, queried concurrently, with a 4-second budget per source; timed-out sources are marked "unreachable" without holding up the page.
  Paging passes already-rendered slugs so entries never repeat across pages. Skill first page 8.0s → 0.46s.
- MCP sources switched to Official MCP Registry, Smithery, npm and awesome-mcp-servers, all verified working,
  with 10 rows per source per page, 40 rows/page in total.
- Removed LobeHub (returned 0 rows on both the skill and MCP sides).

### 1.4.0

**The market became aggregated and gained categories.**

- Skill market and MCP market now use the aggregated channel by default; users no longer need to click a source first. Source pills now filter
  results already fetched, and the header shows hit count, source count and details of unreachable sources.
- Added SkillNet as an optional ninth skill source, off by default.
- "My Skills", "My MCP" and both market pages have a Chinese category sidebar with SkillNet's ten categories; cards show
  category tags, and multiple sources show `+N`.
- Renamed the skill card button "Open directory" to "Directory".
- Added the `vyra-skill` CLI, covering search, install, uninstall, enable/disable and open directory; no upgrade.

Also fixed a categorization mistake: keywords used to match as bare substrings, so `comfyui-mcp@latest` was classified as
"Testing" because `latest` contains `test`. ASCII keywords now match on word boundaries.

### 1.2.0

**Became self-contained.** Versions 1.1.0 and earlier were only a UI shell; all data came from the external `dsh-skill-mcp-market`
plugin. Without that plugin the panel was empty and market requests all returned 404 — and **the error message gave no hint what was missing**. The data layer
is now bundled.

**Also fixed a defect that could kill the host.** Upstream's `await mcp.init()` was unguarded:

```js
await mcp.init();     // throws if any MCP config has a problem
```

It mounts a `dsh-mcp-client` instance for every installed MCP server, so a single server whose client cannot be resolved throws;
and since nothing handled that Promise, the exception escaped `apply` as a **process-level uncaught exception**, which DSH treats as fatal:

```
dsh: fatal uncaught exception
```

As a result the skill provider, 12 tools and `/api/dsh-market/rpc` were never registered — empty panel, 404 market.
Failures now degrade to warnings, the panel keeps working, and the broken server is simply absent from the list for the moment.

### 1.1.0

**Fixed a defect that prevented the entire DSH from starting.** Restoring tool toggles read `ctx.agents`:

```js
const direct = ctx.agents && typeof ctx.agents.list === 'function' ? ctx.agents : null
```

In cordis, reading a service name not declared in `inject` throws while **evaluating the operand**
(`vendor/cordis/src/reflect.ts`), so the `typeof` guard never had a chance to help. This code was also called from a
top-level Promise and an `agent/created` listener, so the throw bypassed every try/catch in the file
and crashed the host directly:

```
dsh: fatal load failure: Error: cannot get property "agents" without inject
```

Changed to use only `ctx.get('agents')` (a method on the Context class; property access does not trigger the reflection guard).

## Development

`index.js` is the panel half (10 routes + tool toggles + usage counting + MCP config file read/write);
`vendor/dsh-skill-mcp-market/` is the data half (skill provider + RPC + 12 tools). Upstream code lives in the
original files, but is **not kept completely unchanged**: every change is marked with a `VENDORED PATCH (vyra)` comment, including:
removing the LobeHub source, the `SOURCE_BUDGET_MS=4000` per-source budget, adding smithery / npm /
awesome to `EXTRA_MCP_IDS`, `mcp.init()` failure degradation, the `settings.skillnet` switch, aggregated read channels,
the `dispatchForTest` test seam, `skill_market_list`'s `scope`, the non-slug provider name fix,
and importing shared modules from `lib/`.

Tests live under `test/`:

```sh
node --test plugins/vyra-skill-mcp-manager/test/*.test.mjs
node plugins/vyra-skill-mcp-manager/test/search-matcher.check.mjs
```

They cover aggregation, categories, paging, SkillNet, MCP sources, translation, usage and body translation, CLI, host RPC and panel rendering;
`search-matcher.check.mjs` self-checks `matchesAllTerms` character-for-character identical to the client.

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
