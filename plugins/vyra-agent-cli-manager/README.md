> [!IMPORTANT]
> 这是 [dsh-ccgui](https://github.com/zhukunpenglinyutong/dsh-ccgui) 的**二次开发分支**
> `dsh-vyra-agent-cli-manager`，随 [dsh-vyra-plugins](https://github.com/lanxiake/dsh-vyra-plugins) 维护。
> 下文的功能说明与用法沿用上游；本分支改了什么、为什么改、授权归属，见本仓库的提交记录。
> 本分支新增的 Agent CLI 管理能力（升级、MCP、技能、提示词、模型来源、CLI 列表）见下文
> 「Agent CM 设置」等章节。**安装和卸载 CLI 有意不在插件内提供**，仍通过 DSH 插件管理或
> 终端完成。上游文档里的 `dsh-ccgui` 安装命令对本分支不适用。

**简体中文** · [English](README.en.md)

---

<div align="center"><a name="readme-top"></a>

<img width="120" alt="dsh-vyra-agent-cli-manager logo" src="./assets/logo.png" />

# DSH CCGUI

**在 DeepSeek Harness 里直接使用 Claude Code、Kimi、Codex、PI、OMP、OpenCode、CodeBuddy 等 Agent CLI，并集中管理它们**

[![License][license-shield]][license-link] ![DSH][dsh-shield]

![][stars-shield] ![][forks-shield] ![][issues-shield] ![][contributors-shield]

[快速开始](#快速开始) · [功能](#功能) · [Agent CM 设置](#agent-cm-设置) · [配置项](#配置项) · [HTTP 路由](#http-路由) · [已知限制](#已知限制) · [开发](#开发)

</div>

在输入框旁选一个 CLI，就像用模型一样和它对话。工具调用、审批和改动摘要都走 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的原生界面。同一个插件还在设置页提供 `Agent CM`：升级 CLI、管理 MCP、技能和提示词、为 CLI 选择模型来源，以及调整输入框 CLI 菜单。

---

## 功能截图

![Agent CLI 管理功能截图 1](./assets/screenshots/01-agent-cli.jpg)

## 快速开始

需要 DSH `>=0.2.2-rc.1 <0.3.0`、Node.js `>=22`，以及已安装并登录的 CLI。

1. 点 DSH 左侧栏的「插件」，再点右上角「添加插件」，输入 `dsh-vyra-agent-cli-manager`，点「安装」。
2. 提示“请重启 DSH 加载它”时，Cmd+Q 完全退出再打开，不要点“立即启用”，否则新旧代码混在一个进程里会启动失败。
3. 新建会话，点输入框 `+` 右边的 CLI 按钮选一个 CLI。

<details>
<summary>用命令行安装</summary>

```sh
# DSH 桌面版：先 Cmd+Q 完全退出，再用应用内置的 dsh 安装
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add dsh-vyra-agent-cli-manager@1.4.0

# DSH 命令行版（dsh web）
dsh plugin --profile web add dsh-vyra-agent-cli-manager@1.4.0
```

卸载把 `add ...` 换成 `remove dsh-vyra-agent-cli-manager`。

</details>

> [!TIP]
> 从本仓库或源码安装时，`lib/` 是已提交的运行产物，**不需要**安装依赖、构建或 `pnpm run build`；在「添加插件」里填仓库本地路径（命令行则把 `dsh-vyra-agent-cli-manager@1.4.0` 换成仓库路径或 `link:./plugins/vyra-agent-cli-manager`）即可。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

| 功能 | Claude<br>Code | Kimi<br>CLI | Codex<br>CLI | PI<br>CLI | OMP<br>CLI | Open<br>Code | CodeBuddy<br>CLI |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 真实账号验证 | ✅ | 尚未验证 | ✅ | 尚未验证 | 尚未验证 | ✅ | 尚未验证 |
| 免安装（`npx` 自动拉取） | ✅ | ✅ | ✅ | ✅ | 先装 `omp` | 先装 `opencode` | 先装 `codebuddy` |
| 会话中途换模型<br><sub>输入框右侧的模型菜单</sub> | ✅ | 尚未验证 | ✅ | ✅ | ✅ | ✅ | 尚未验证 |

> 「尚未验证」来自内置 CLI 目录的验证标记：对应 CLI 仍会出现在菜单和管理页里，只是没有用真实账号逐项验证。「DSH 自身」也在 `Agent CM → Agent CLI` 和技能/提示词管理里，但它不经过 ACP 桥接，也没有升级命令。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
