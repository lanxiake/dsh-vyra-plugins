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

## Screenshots

![Agent CLI Manager screenshot 1](./assets/screenshots/01-agent-cli.jpg)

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

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)
