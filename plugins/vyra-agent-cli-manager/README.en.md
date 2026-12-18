> [!IMPORTANT]
> This is a **fork** of [dsh-ccgui](https://github.com/zhukunpenglinyutong/dsh-ccgui) maintained as
> `dsh-vyra-agent-cli-manager` in [dsh-vyra-plugins](https://github.com/lanxiake/dsh-vyra-plugins).
> The feature descriptions and usage below follow upstream; see the repository history for what this
> fork changed, why, and the attribution details. The fork's added Agent CLI management features
> (upgrades, MCP, skills, prompts, model sources, CLI list) are described under **Agent CM settings**
> and related sections. **Installing and uninstalling CLIs is intentionally not offered inside the
> plugin**; use DSH's plugin management or a terminal instead. The upstream `dsh-ccgui` installation
> commands do not apply to this fork.

[简体中文](README.md) · **English**

---

<div align="center"><a name="readme-top"></a>

<img width="120" alt="dsh-vyra-agent-cli-manager logo" src="./assets/logo.png" />

# DSH CCGUI

**Use Claude Code, Kimi, Codex, PI, OMP, OpenCode, CodeBuddy and other Agent CLIs directly inside DeepSeek Harness — and manage them in one place**

[![License][license-shield]][license-link] ![DSH][dsh-shield]

![][stars-shield] ![][forks-shield] ![][issues-shield] ![][contributors-shield]

[Quick start](#quick-start) · [Features](#features) · [Agent CM settings](#agent-cm-settings) · [Configuration](#configuration) · [HTTP routes](#http-routes) · [Known limitations](#known-limitations) · [Development](#development)

</div>

Pick a CLI next to the composer and chat with it just like you would with a model. Tool calls, approvals and change summaries use [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH)'s native UI. The same plugin also adds **Agent CM** to DSH settings: upgrade CLIs, manage MCP servers, skills and prompts, pick a model source for each CLI, and adjust the composer CLI menu.

---

## Quick start

Requires DSH `>=0.2.2-rc.1 <0.3.0`, Node.js `>=22`, and a CLI that is installed and logged in.

1. In DSH's left sidebar, open **Plugins**, click **Add plugin** in the top right, enter `dsh-vyra-agent-cli-manager`, and click **Install**.
2. When prompted that DSH must restart to load it, press Cmd+Q to quit completely and reopen it. Do not click "Enable now", or old and new code may end up in the same process and fail to start.
3. Start a new session, then click the CLI button to the right of `+` in the composer and choose a CLI.

<details>
<summary>Install from the command line</summary>

```sh
# DSH desktop: quit completely with Cmd+Q first, then install using the bundled dsh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add dsh-vyra-agent-cli-manager@1.4.0

# DSH CLI edition (dsh web)
dsh plugin --profile web add dsh-vyra-agent-cli-manager@1.4.0
```

To uninstall, replace `add ...` with `remove dsh-vyra-agent-cli-manager`.

</details>

> [!TIP]
> When installing from this repository or source, `lib/` is a committed runtime artifact — **no** dependency install, build or `pnpm run build` is needed. Enter the repository's local path in **Add plugin** (on the command line, replace `dsh-vyra-agent-cli-manager@1.4.0` with the repository path or `link:./plugins/vyra-agent-cli-manager`).

<div align="right"><a href="#readme-top">Back to top ↑</a></div>

| Feature | Claude<br>Code | Kimi<br>CLI | Codex<br>CLI | PI<br>CLI | OMP<br>CLI | Open<br>Code | CodeBuddy<br>CLI |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Verified with a real account | ✅ | Not yet verified | ✅ | Not yet verified | Not yet verified | ✅ | Not yet verified |
| No install needed (`npx` fetches automatically) | ✅ | ✅ | ✅ | ✅ | Install `omp` first | Install `opencode` first | Install `codebuddy` first |
| Switch models mid-session<br><sub>model menu to the right of the composer</sub> | ✅ | Not yet verified | ✅ | ✅ | ✅ | ✅ | Not yet verified |

> "Not yet verified" comes from the verification flag in the built-in CLI catalog: those CLIs still appear in the menu and management pages, but have not been verified item by item with a real account. DSH itself also appears in **Agent CM → Agent CLI** and in skills/prompts management, but it does not go through the ACP bridge and has no upgrade command.

## Features

### Switching CLIs and models

CLI selection and model selection each have a menu. In a CLI session the model menu lists the models that CLI actually reports: the first entry is its own default, search appears above 4 items, and changing the model mid-session takes effect on the next message. When the CLI reports duplicate model names, the multiplier note on the right tells them apart; if that still does not distinguish them, the id is appended after the name, with the reasoning effort beside it. A vendor icon precedes each model row; models whose vendor cannot be identified use a neutral question-mark icon rather than borrowing any brand's mark. Sessions not on a CLI (such as native DeepSeek) keep DSH's own model picker, including reasoning effort and the agent-teams toggle; the native menu uses the global model catalog, and the plugin only hides the other CLI entries (such sessions cannot switch to them anyway), leaving DeepSeek's own models and switches in place. A CLI can only be switched before the first message; start a new session to change it — once a session has started, hovering shows "To change CLI, start a new session".

<details>
<summary>Details</summary>

- CLIs that are not installed are still listed; sending a message reports that they cannot start.
- The plugin starts a CLI to ask for its models only after you select it. Right after selection the menu contains only its name, usually replaced by the real list in about a second; a CLI launched through `npx` also has to download the package the first time.
- Billing and accounts use the CLI's own configuration. For example, if Codex is configured with a relay service, not every model in the menu is necessarily usable, and errors are shown as-is.
- Both standard mode and PTC mode work. PTC mode only accepts `run_code`, so each tool call from the CLI is wrapped in a `run_code` program and the tool card appears as `run_code`, not as a terminal or diff card. A single tool call (including time spent waiting for your approval) is subject to the PTC runtime timeout; on timeout the CLI's turn is cancelled. For long builds or tests, switch back to standard mode. If the PTC runtime is not in TypeScript function-body form, the call cannot be wrapped and the plugin tells you to switch back to standard mode.
- Model names are kept exactly as the CLI reports them. The small note on the right shows the CLI's brief description, such as CodeBuddy's cost multiplier (e.g. `x0.29 credits`), so free and paid tiers and other models' multipliers are visible in the menu; duplicate names also rely on it for distinction. Only numeric descriptions of at most 20 characters that do not read like sentences are shown — slogans and long lines stay off the menu; if a duplicate model's description is not shown, the id is appended after the name. The current model name shown in the session does not include the multiplier.
- To the right of the CLI name is the **CLI mode** button, listing modes the CLI reports itself over ACP (such as accept edits or plan). Ids and names are used verbatim and have nothing to do with DSH's access mode (`/permission`). If the process is running, the selection takes effect immediately; if it has not started yet, the choice is remembered and sent with the next message, and the button says "Takes effect when the next message is sent". If the CLI rejects the mode, the message is still sent; the reply starts by explaining that the mode was not switched and which mode this message ran in, and the selection is discarded without retrying on later messages. A session that has not started shows the CLI's fresh-start default mode, unaffected by switches in other sessions. When the CLI reports no modes at all, the button does not appear and DSH's access mode is shown in the composer as usual.

</details>

### Letting a CLI use a model already configured in DSH

CLIs such as Claude Code only recognize their own vendor's environment variables and login state, and do not work without logging in. In **Agent CM → Model sources**, you can choose **Follow DSH** or **Use the CLI's own configuration** for each CLI: with Follow DSH, the plugin points the CLI at a model provider you already configured in DSH (reading credentials from DSH without copying them elsewhere), so the CLI no longer needs its own account. Only CLIs whose plugin configuration includes `models` appear on this page.

<details>
<summary>Details</summary>

- The setting is stored in the browser's `localStorage` and takes effect for CLIs **started afterwards**; already-running sessions must be recreated to use it. The CLI's default row in the model menu displays the DSH model name.
- The endpoint URL and credential name may be omitted; when omitted they are read from the provider's configuration in DSH (for example `llm-pi-ai.providers.<name>`'s `baseURL` and `apiKeyEnv`). Credentials are read fresh at each startup, so rotating a key does not require a restart.
- The variable names that must be present are `baseURLEnv` and `modelEnv` (plus optional `apiKeyEnv` / `apiKeyEnvs`). Claude Code reads `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_MODEL`; Codex reads `OPENAI_*`. A CLI without variable names starts with its own configuration even when Follow DSH is selected, with the reason logged — otherwise the plugin would hand another vendor's variable names to that CLI.
- `defaultModel` is the model id written when you pick "default" in the menu, in the `vendor/model` form every CLI accepts, for example `ydy-ds/deepseek-v4.1-flash-1017`.
- Routes that cannot be resolved (the provider does not exist in DSH, the provider has no URL, or credentials cannot be read) are never guessed: the CLI starts as-is, the reason is written to the log, and the page flags the problem.
- This page never displays or uploads credential contents; it only shows which variable name was read.
- The model list cache lives at `<DSH_HOME>/dsh-vyra-agent-cli-manager/models.json`.

</details>

<details>
<summary>Configuration example (profile's <code>cordis.patch.yml</code>)</summary>

```yaml
- id: dsh-vyra-agent-cli-manager
  name: dsh-vyra-agent-cli-manager
  config:
    agents:
      - id: claude
        name: Claude Code
        command: npx
        args: [-y, '@agentclientprotocol/claude-agent-acp@0.101.0']
        models:
          provider: ydy-ds                              # provider configured in DSH
          model: deepseek-v4.1-flash-1017               # model under that provider
          baseURLEnv: ANTHROPIC_BASE_URL                # variable name Claude Code reads
          apiKeyEnv: ANTHROPIC_AUTH_TOKEN                # variable that receives the credential
          modelEnv: ANTHROPIC_MODEL
          defaultModel: ydy-ds/deepseek-v4.1-flash-1017 # written when "default" is selected
```

When omitted, `baseURL` and `apiKeyEnv` (the provider-side credential name) are read from DSH. Write them only to override, for example `baseURL: https://your.proxy/v1`.

</details>

### Launch scripts

Save frequently used commands in the session title bar; they are remembered per working directory (`localStorage` key `dsh-vyra-agent-cli-manager.launchScripts:<cwd>`). Clicking a script runs it in a separate terminal tab; clicking again closes the previous terminal first and opens a fresh one. Script names are limited to 40 characters and commands to 4000 characters.

### New worktree

Right-click a project in the left sidebar and choose **New Worktree…** to create a Git worktree from a new branch, an existing branch, or a PR. Worktrees default to `<repo-name>-worktrees/<branch>` next to the repository, and you can open a new session inside them right away.

Worktrees are grouped under their project in a **Worktrees · N** group. Expanding it shows one row per worktree; expanding a row shows its sessions. Right-clicking a worktree or session opens DSH's own menu, so rename, delete, pin and archive all work as usual.

<details>
<summary>Details</summary>

- A new branch is created from the selected base without tracking it; when the base is a remote branch it is fetched first. An existing remote branch gets a local branch of the same name tracking it.
- **From PR** accepts `123`, `#123` or a PR URL, and fetches from GitHub's published `refs/pull/<number>/head` without requiring `gh`. When an `upstream` remote exists it is preferred (fork PRs live there); when a URL is given, the repository in the URL is matched against remotes.
- Grouping is decided by Git: when a workspace is a worktree of a repository and that repository is itself a workspace, the worktree is placed in its group — including worktrees created outside the plugin (for example from the command line or Agent CLI Manager). Worktrees whose repository is not added as a workspace appear at the top level as usual.
- Each worktree remains an independent DSH workspace titled "repository / branch"; the workspace name above the composer shows it.
- DSH's sidebar has no nested extension point for workspaces, so the plugin inserts the group by following the sidebar's structure. If DSH changes its sidebar structure, the group disappears and worktrees fall back to the top level; nothing breaks.

</details>

### Files and terminal

In **Workspace files**, right-click **Add to chat** to insert `@path` at the cursor; the terminal button in the title bar toggles the right-sidebar terminal. Tabs are compact by default, and session files are shown as workspace files by default.

### Session status

Each session in the session list is preceded by the icon of the CLI it uses; while a turn is running, a breathing blue dot appears beside it.

### Changes panel (no UI in this version)

The old right-sidebar **Changes** UI is **not registered** in this version. The plugin still keeps the `/dsh-vyra-agent-cli-manager/git/<op>` backend routes (`status`, `branches`, `diff`, `stage`, `unstage`, `discard`, `commit`, `push`, `pull`, `checkout`, `create-branch`, `worktree-info`, `worktree-add`, `worktree-of`), and the client currently calls only the worktree operations among them. If another plugin provides a changes-panel tab, this plugin recognizes it via `CHANGES_KIND = "vyra-agent-cli-manager-changes"` and opens it.

### Other UI enhancements

- Launch scripts, worktrees, file right-click **Add to chat**, the terminal toggle and compact tabs are controlled by feature flags saved in browser local storage (`dsh-vyra-agent-cli-manager.features`); the current settings page offers no UI to change these flags, and they default to on.
- The feature-flag object also recognizes `filesDefault`, `gitChanges`, `compactTabs`, `terminalEntry`, `launchScripts`, `worktree` and similar keys as retained local settings.

### Agent CM settings

The **Agent CM** page in DSH settings handles CLI upgrades and unified management. It is registered as the settings section `dsh-vyra-agent-cli-manager.settings` with `order: 50`. This version has five tabs:

| Tab | What you can do |
| --- | --- |
| **Agent CLI** | See each CLI in the built-in catalog and its install/version state: not installed / local version / latest version / update available / not probed. When a CLI is installed and a newer version exists, an **Upgrade** button appears. Every CLI (including DSH itself) also expands **Skills** and **Prompts** panels to view, edit or create its prompt file (up to 200k characters, atomic writes, parent directories created automatically). **Installing and uninstalling are not offered here.** |
| **Model sources** | Lists only CLIs whose configuration includes `models`; choose **Follow DSH** or **Use the CLI's own configuration**, and see the endpoint, credential variable names and resolution problems. The setting lives in browser local storage. |
| **MCP** | Shows the MCP matrix for each CLI with search, adding stdio/http servers, and copying or removing entries across CLIs. Codex is managed as TOML through `codex mcp` and cannot be read here; OpenCode can only have remote MCP servers added here, and removals are governed by its JSON file; disabled CLIs show the reason. |
| **Skills** | Shows each CLI's skill matrix with search; enable/disable skills by link (real directories are never deleted by the plugin); add a skill from pasted `SKILL.md`, a GitHub repository (with an optional repository path) or a local directory into `~/.agents/skills`; **Consolidate** merges scattered same-name copies into the shared library and backs up differing copies as `.replaced`. |
| **CLI list** | Adjusts the order and visibility of the composer's CLI switcher menu. Listed CLIs come from sessions you have opened; open any session once before first use. DeepSeek is a built-in provider, always shown and locked. CodeBuddy CLI is off by default and can be turned on when needed. Disabled CLIs no longer appear in the menu and are marked "Disabled" in the row. |

The About popover has a version pill, a QQ group entry (group 1121362543, QR image `assets/qq-group.png`) and a GitHub link. CLI preferences are stored in `localStorage` under `dsh-vyra-agent-cli-manager.cli-prefs`.

<details>
<summary>Upgrade and probe details</summary>

- Status probing checks whether the CLI is installed locally and reads its version (about 10s timeout), and queries npm for the latest version (about 8s timeout); both feed the "local version / latest version / update available / not probed" states.
- Upgrade commands follow the CLI catalog: Claude Code `claude update`, Codex `codex update`, OpenCode `opencode upgrade`, Kimi `kimi upgrade`, PI `pi update`, OMP `omp update`, CodeBuddy `codebuddy update`; DSH has no upgrade command. Upgrades run for up to 10 minutes and return the last 8KB of output.
- The skills matrix merges `.agents/skills` with each CLI's own skill directories: Claude Code `.claude/skills`, Codex `.codex/skills`, OpenCode `.config/opencode/skill`, Kimi `.kimi-code/skills`, PI `.pi/agent/skills`, OMP `.omp/agent/skills`, CodeBuddy `.codebuddy/skills`, DSH `.dsh/skills` (plus shared `.agents/skills`). Because enabling/disabling by link operates on directories, the plugin never deletes real directories.
- Prompt file paths: Claude Code `.claude/CLAUDE.md`, Codex `.codex/AGENTS.md`, OpenCode `.config/opencode/AGENTS.md`, Kimi `.kimi-code/AGENTS.md`, PI `.pi/agent/AGENTS.md`, OMP `.omp/agent/AGENTS.md`, CodeBuddy `.codebuddy/CODEBUDDY.md`, DSH `.dsh/AGENTS.md`.
- MCP configuration uses JSON per CLI (such as `opencode.json`); Codex reads and writes only through the `codex mcp` subcommand, so its read state is unavailable. Adding a skill validates the frontmatter `name` / `description`, limits each skill to 256KB, and replaces a same-name directory.
- Secret fields are redacted in the MCP matrix and UI output; credential contents are never returned by the Model sources page or API.

</details>

<div align="right"><a href="#readme-top">Back to top ↑</a></div>

## Approvals and stopping

> [!WARNING]
> **DSH's sandbox does not govern CLIs.** A CLI decides for itself which operations to ask about; operations it allows never show an approval card. To block operations, configure the CLI's own permissions.
>
> When a CLI reports its own modes, DSH's **Access mode** is hidden in that CLI session's composer; use `/permission` to inspect or change it when needed. The access mode does not decide whether the CLI asks, but decides who answers when it does: with **EXP auto-review** selected, the review model answers (see [Known limitations](#known-limitations)); even with **Full access**, questions the CLI itself raises still open approval cards (DSH's "ask nobody, deny everything" rule only applies to DSH's own questions). The mechanism temporarily switches the session to "ask" while the CLI is asking and restores "full access" afterwards; both switches appear in the session log. When the session later returns to DSH's own model, your original setting applies.

| CLI | Writing files and running commands | Stop button |
| --- | --- | --- |
| Claude Code | Auto mode does not ask; manual mode uses DSH approval cards | Ends the command; **commands sent to the background keep running** |
| Kimi CLI | Not yet verified | Not yet verified |
| Codex CLI | Does not ask, runs directly | Ends the turn; **commands already started keep running** |
| PI CLI | Does not ask, runs directly | Ends the command |
| OMP CLI | Does not ask, runs directly | Ends the turn |
| OpenCode | Asks according to its own permission configuration, using DSH approval cards | Ends the command |
| CodeBuddy CLI | Not yet verified | Not yet verified |

Background commands that keep running end when the session closes. The table reflects measurements on one machine with default configurations; results may vary with configuration and version.

<details>
<summary>Make Claude Code / OpenCode ask before running</summary>

Claude Code (the project's `.claude/settings.json`; it also applies when running `claude` directly):

```json
{ "permissions": { "defaultMode": "default" } }
```

OpenCode (the project's `opencode.json`):

```json
{ "permission": { "edit": "ask", "bash": "ask" } }
```

</details>

## Adding other CLIs

Add an agent to your profile's `cordis.patch.yml` and it appears in the CLI menu. This `config` block replaces the default configuration as a whole, so include the defaults too:

```yaml
- id: dsh-vyra-agent-cli-manager
  name: dsh-vyra-agent-cli-manager
  config:
    agents:
      - { id: claude, name: Claude Code, command: npx, args: [-y, '@agentclientprotocol/claude-agent-acp@0.101.0'] }
      - { id: kimi, name: Kimi CLI, command: npx, args: [-y, '@moonshot-ai/kimi-code@2.5.2', acp] }
      - { id: codex, name: Codex CLI, command: npx, args: [-y, '@agentclientprotocol/codex-acp@2.5.0'] }
      - { id: pi, name: PI CLI, command: npx, args: [-y, 'pi-acp@0.0.34'] }
      - { id: omp, name: OMP CLI, command: omp, args: [acp] }
      - { id: opencode, name: OpenCode, command: opencode, args: [acp] }
      - { id: codebuddy, name: CodeBuddy CLI, command: codebuddy, args: [--acp] }
      - { id: my-cli, name: My CLI, command: my-cli, args: [acp] }
```

> [!TIP]
> Pin the version when launching through `npx`. From the second launch on, the plugin runs the cached package directly, skipping the npm lookup `npx` otherwise performs each time (measured at 4 to 26 extra seconds for Pi). Do not use `--prefer-offline`: it fails to start when cached metadata is older than the pinned version, and it leaks through environment variables into npm commands the Agent runs in your project.

<div align="right"><a href="#readme-top">Back to top ↑</a></div>

## Configuration

Fields supported under `config` in `cordis.patch.yml`:

| Field | Default / description |
| --- | --- |
| `agents` | CLIs exposed to DSH. Each entry has `id`, `name`, `command`, `args`, optional `env`, and optional `models`. Each agent is registered as model provider `cli-<id>`. |
| `agents[].models` | Lets that CLI use a model already configured in DSH: `provider`, `model`, `baseURLEnv`, `apiKeyEnv`, `apiKeyEnvs`, `modelEnv`, `defaultModel`, and an optional `baseURL` override; see "Letting a CLI use a model already configured in DSH". |
| `disposeGraceMs` | Default `3000`; time to wait for a child process to exit gracefully on close. |
| `disposeEofGraceMs` | Default `6000`; time to wait for input EOF on close. |
| `cancelGraceMs` | Default `10000`; grace period when cancelling a turn. |
| `startTimeoutMs` | Default `120000`; CLI startup timeout. Increase it if Claude Code starts slowly the first time. |
| `reviewProvider` | Non-CLI model provider used by **EXP auto-review**; if omitted, that preset asks you to configure it or choose another preset. |
| `reviewModel` | Review model; if omitted, the provider's first model is used. |

The built-in catalog also includes `dsh` (DSH itself) for **Agent CLI** and skills/prompts management; it is not an ACP CLI started through the `agents` configuration. The default CLI launch commands (`claude`, `kimi`, `codex`, `pi`, `omp`, `opencode`, `codebuddy`) can be overridden in `cordis.patch.yml`.

## HTTP routes

When the web server is enabled, the plugin registers these prefix routes (all require an authenticated same-origin connection):

- **`/dsh-vyra-agent-cli-manager/cli/<op>`** (`POST` only, 8KB request body limit, checked via `connection.requestRejection`): `status`, `upgrade`, `mcp`, `mcp-matrix`, `mcp-add`, `mcp-copy`, `mcp-remove`, `skills`, `skills-matrix`, `skill-enable`, `skill-disable`, `skill-install`, `skill-consolidate`, `prompt`, `prompt-write`, `model-sources`. Oversized requests return 413, invalid parameters 400, upstream failures 502, and unknown errors 500. CLI installation/uninstallation is not exposed on the route.
- **`/dsh-vyra-agent-cli-manager/git/<op>`** (`POST` only, 1MB request body limit, same authentication): `status`, `branches`, `diff`, `stage`, `unstage`, `discard`, `commit`, `push`, `pull`, `checkout`, `create-branch`, `worktree-info`, `worktree-add`, `worktree-of`.
- **`/dsh-vyra-agent-cli-manager/modes`**: serves CLI mode data.

The plugin registers exactly one model tool, **`cli_tool`**, and exposes it only on CLI-routed steps (via the `when` condition passed to `tools.register`, which checks whether the current model provider is a CLI). It only records tool calls reported by the CLI into the DSH session and UI and **never executes the command again**; the real tool runs inside the CLI, and other models never see this tool. The plugin injects DSH's `llm`, `agents`, `subprocess` and `tools` services, and hooks CLI tool calls and approvals into DSH's native UI.

<div align="right"><a href="#readme-top">Back to top ↑</a></div>

## Known limitations

- `/compact`, fork, rollback and interjecting while a turn is running are not supported; messages sent mid-run are queued until the turn finishes.
- CLI sessions run in **the CLI's own native modes**; DSH permission presets (`/permission`) apply only to DSH's own model routing and the two systems never convert into each other. The plugin reads and caches per CLI the mode set reported over ACP with `category: "mode"`, preserving option ids and names verbatim; when the CLI asks for permission is decided by its own mode, and the plugin only forwards requests to DSH approval cards without allowing them on its own. The auto / manual modes in the "Approvals and stopping" table above are each CLI's own modes, and results may vary with configuration and version. That set is the **CLI mode** button to the right of the CLI name on the left of the composer: options are listed by the names the CLI reports, and selecting one sends that id to the CLI verbatim. It takes effect immediately if the session's CLI process is running; if the process has not started it is sent with the next message (noted on the button). When the CLI reports no modes the button does not appear and DSH's access mode control remains shown; when modes are reported, the access mode control gives way to it and `/permission` still works. Whether the CLI asks is decided by its own mode; access mode only affects who answers once it asks (see [Approvals and stopping](#approvals-and-stopping)).
- **EXP auto-review** sends reviewer requests to a non-CLI stateless model route that never enters CLI session history. That route must be specified in plugin configuration with `reviewProvider` (required, must not be a CLI) and `reviewModel` (optional; the provider's first model when omitted). The plugin will not pick one for you, because review requests carry conversation content and automatic selection would hand code and cost to a provider you did not choose. When unconfigured, the preset says so and suggests configuring it or choosing another preset. The CLI model's reasoning effort is not carried over; the review model runs at its own default effort. This is a technical compatibility arrangement for request routing, not a sign that CLI sessions use DSH permission presets.
- User messages are forwarded to the CLI; images uploaded by the user are forwarded as base64 image blocks when the CLI accepts images (ACP reports `acceptsImages`), and become a text placeholder when the image was already offloaded to text or the CLI does not support images. Internal DSH reminders written to DSH's own model are not sent to the CLI.
- CLI sessions do not show tok/s, token usage or cache hits: ACP reports only a cumulative usage figure per turn, which cannot be converted into DSH's per-request accounting and would display incorrectly. Context usage is also inaccurate because the CLI manages its own context; the window is declared as 1000M so DSH compaction never starts.
- DSH-side context compaction does not affect CLI sessions, including automatic compaction from plugins such as billion-context, compaction reminders, and tools such as compress / search_context. The CLI receives only newly sent messages each turn and keeps conversation history on its own side; DSH compacts a copy the CLI never reads, so compacting does not shrink the context the CLI sends to the model. The CLI compacts its own context (for example Claude Code's auto-compaction). To route a CLI's model requests through a proxy, set the vendor variable the CLI recognizes in the agent configuration's `env`, such as Claude Code's `ANTHROPIC_BASE_URL`.
- Every open session holds one CLI process, which ends only when the session closes or DSH exits.
- The settings page currently has no "Interface interactions", "More features" or "Version history" tabs; browser-local feature flags left by older versions are still read, but there is no UI to change them, and no Changes panel UI is registered (see "Changes panel").
- The MCP matrix can write but not read Codex (managed by `codex mcp`); OpenCode remote MCP servers can be added here, while removal is done in `opencode.json`; skill link toggles never delete real skill directories.
- Installing and uninstalling CLIs is not offered inside the plugin; use DSH plugin management or a terminal.

<details>
<summary>More limitations</summary>

- The `/model` command still lists all providers, including CLIs. Do not use it to switch between DeepSeek and a CLI within one session: switching to the CLI leaves it without prior context, and switching out may make the compaction summary fail. Changing models within the same CLI is fine.
- Auxiliary model requests carrying `purpose` (summaries, compaction, etc.) are still rejected (except auto-review) and never forwarded to the CLI as new user input; otherwise conversation history would be treated as instructions and start a turn that actually executes actions.
- Auto-review sees call information mirrored from the CLI through `cli_tool`. When the reviewer rejects, the pending ACP permission request for that call is rejected too; if the CLI executes before reporting, rejection cannot undo changes already made.
- The first use of a CLI after each DSH start briefly launches it to ask for models. Temporary sessions live in the DSH home's `dsh-vyra-agent-cli-manager/model-probe`; they are deleted when possible, except OMP only supports closing, leaving about 4KB of records each time.
- The CLI startup time limit is `startTimeoutMs`, default 120 seconds. Claude Code's adapter plus dependencies is about 400MB, measured around 100 seconds on first start; increase it on slow connections.
- CodeBuddy CLI must be logged in or configured with an API key, otherwise it reports `Authentication required`.
- Kimi CLI fetches `@moonshot-ai/kimi-code` through `npx` and requires Node.js 22.19 or newer; first run `npx @moonshot-ai/kimi-code@2.5.2` (or your installed `kimi`) in a terminal and log in with `/login`.
- The model name after "default" comes from querying user-level configuration; if project configuration (such as `opencode.json`) specifies another model the name may not match, though the CLI's own setting still governs execution.
- After stopping Codex, commands already started remain in the background until DSH exits; ACP offers no way to stop them. Claude Code backgrounds commands expected to run over 10 minutes, with the same result; it also rejects a bare `sleep`.
- Messages from a failed turn are not resent automatically (see [How it works](#how-it-works)); send them again.
- Raw CLI error text is shown and enters the session log, and may include paths or other information.
- When a CLI ends its turn with `refusal`, the error message includes a reason: first its explanatory text from this turn (if over 400 characters, only the tail is kept), otherwise the error note attached to the response `_meta` (for example CodeBuddy's `codebuddy.ai/errorMessage`), otherwise the last two lines it wrote to stderr this turn. Model thinking content and prompts inserted by the plugin itself (such as a mode not switching) do not count as a reason; whole-package diagnostic JSON, trace headers and similar content are never shown. When no readable reason exists anywhere, the message says "No reason given". ACP's `session/prompt` response itself has no error field.
- Collapsed rows show the internal name `cli_tool`; the status text is still DSH's "Deep thinking".

</details>

## How it works

The CLI registers as a DSH model provider, so the agent loop needs no changes. One CLI turn spans multiple DSH steps: each tool call ends the current step, and the next step continues after the CLI reports the result. All tools are executed by the CLI itself; the DSH side only records them.

<details>
<summary>Expand details</summary>

- `cli_tool` is record-only, exposed only on CLI steps, and shares its name with no real tool, so it never runs the command again.
- Claude Code does not report "running". The plugin shows the command one second after reporting stops, otherwise the UI stays blank while long commands run. Other tools are shown only when asking for approval or on completion, avoiding a frozen card with no diff.
- The model list comes from ACP's `configOptions`. It is reported only on a session, so the first time a CLI is selected the plugin opens a temporary session to ask — sending no messages and calling no model — and cleans up in the background. CLIs never selected are never started. Changing models uses `session/set_config_option` before each turn.
- A pinned, cached `npx` package runs directly; an incomplete cache, version mismatch, changed `.npmrc` cache directory, or Windows still goes through `npx`.
- On Windows, DSH does not start processes through a command line and cannot start `.cmd` shims such as `npx` or `codebuddy`. The plugin locates the real file through `PATH` and `PATHEXT`: `.exe` runs directly; for a `.cmd` generated by npm / pnpm, it reads the script and interpreter it targets (`node`, or `bun` for packages such as OMP CLI) and launches the interpreter directly; if the interpreter is itself a `.cmd` it keeps looking. Other batch scripts cannot start this way — set `command` to an `.exe` or the full path of the script interpreter.
- When the CLI exits before the protocol starts (common when `npx` hits a half-installed cache directory; npm exits with code -4058 without reinstalling), its stderr is the only place that states the reason. The plugin collects the tail of stderr and shows it with the exit code; unsigned exit codes reported on Windows get their signed value attached too. An incomplete-install error containing an `_npx/<hash>` path tells you to delete that directory and retry.
- On macOS, DSH opened from the Dock sees only the system default `PATH`, not node installed via nvm, fnm or Volta, and `npx` CLIs fail with exit code 127. At startup the plugin reads `PATH` from the login shell once in the background; before that finishes or if it fails, it appends common directories such as Homebrew, nvm, Volta and bun to the original `PATH`. An `env` `PATH` in the agent configuration takes precedence.
- Permission requests go to DSH's approval UI. The CLI session id is stored in the session log, and `session/resume` is preferred to reconnect after a restart.
- A user message is sent to the CLI at most once; resending could make it repeat work, so retries are off.
- As soon as the DSH turn ends (including pressing stop between steps), the plugin cancels the CLI turn and discards remaining output.

</details>

## Accounts and terms

The plugin does not handle logins or touch tokens; it only uses the CLI's existing login state. Whether each CLI's subscription account may be used in third-party tools is governed by its own terms.

When starting a CLI, DSH strips environment variables whose names contain `KEY`, `PASSWORD`, `SECRET` or `TOKEN`; variables such as `ANTHROPIC_API_KEY` must be written in the agent configuration's `env`. Choosing [Follow DSH](#letting-a-cli-use-a-model-already-configured-in-dsh) is the exception: the plugin then reads DSH credentials fresh at launch and passes them under the variable names you wrote, without writing them to disk.

<details>
<summary>About Claude Code</summary>

- **Dependency**: runs through [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp) (Apache-2.0), which is based on the Claude Agent SDK. The SDK is not open source, and this plugin neither depends on nor bundles it — `npx` downloads it from npm on your machine.
- **Account**: usage of a subscription account [counts toward the subscription](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan). Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) require developers building products on the Agent SDK to use API keys, do not allow sending requests on users' behalf with subscription credentials, and reserve the right to take action without notice. Confirm this before distributing a version with this default option.
- **Icon**: the Claude icon is the same as Agent CLI Manager's, drawn from lobe-icons. The terms allow plain-text mentions of Claude Code; other uses of Anthropic's name and logo require written permission — confirm before distributing.

</details>

<div align="right"><a href="#readme-top">Back to top ↑</a></div>

## Development

This plugin needs no build step: `lib/` is committed JavaScript runtime output in the repository, so after editing code just run the checks. The repository currently has no `src/`, typecheck, lint or e2e test scripts.

```sh
cd plugins/vyra-agent-cli-manager
node --test test/               # currently test/model-source.test.mjs and test/prompt-write.test.mjs
```

When contributing or editing, update `lib/` and the corresponding tests directly, then run `node --test test/` to confirm this plugin's tests pass. Do not claim to have run gates or end-to-end scripts that do not exist in this repository.

## Contributors

<a href="https://github.com/lanxiake/dsh-vyra-plugins/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=lanxiake/dsh-vyra-plugins" alt="Contributors" />
</a>

<details>
<summary><kbd>Star History</kbd></summary>

[![Star History Chart](https://star-history.dera.page/svg?repos=lanxiake/dsh-vyra-plugins&type=date&legend=top-left)](https://star-history.dera.page/#lanxiake/dsh-vyra-plugins&type=date&legend=top-left)

</details>

---

## License

MIT (© 2026 zhukunpenglinyutong and lanxiake). The stdio transport layer is adapted from DSH's `subagent-acp` (also MIT); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party notices and icon attribution. ACP behavior follows the [public specification](https://agentclientprotocol.com/protocol/overview) and packet captures of real CLIs.

<!-- LINK GROUP -->

[license-shield]: https://img.shields.io/github/license/lanxiake/dsh-vyra-plugins?color=white&labelColor=black&style=flat-square
[license-link]: ./LICENSE
[dsh-shield]: https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1%20%3C0.3.0-4d6bfe?labelColor=black&style=flat-square
[stars-shield]: https://img.shields.io/github/stars/lanxiake/dsh-vyra-plugins?color=ffcb47&labelColor=black&style=flat-square
[forks-shield]: https://img.shields.io/github/forks/lanxiake/dsh-vyra-plugins?color=8ae8ff&labelColor=black&style=flat-square
[issues-shield]: https://img.shields.io/github/issues/lanxiake/dsh-vyra-plugins?color=ff80eb&labelColor=black&style=flat-square
[contributors-shield]: https://img.shields.io/github/contributors/lanxiake/dsh-vyra-plugins?color=c4f042&labelColor=black&style=flat-square

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
