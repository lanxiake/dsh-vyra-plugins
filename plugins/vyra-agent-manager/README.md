# DSH Agent Manager

**简体中文** · [English](README.en.md)

面向 DeepSeek Harness 的可视化 Agent 管理与创建面板：在界面里定制每个 Agent 的提示词、能力、工具限制、技能与协作成员，也提供 `agent_manager` 工具，让主 Agent 按同一套规范在对话中创建和管理 Agent。

## 安装

```sh
dsh plugin --profile web add dsh-vyra-agent-manager
# DSH Desktop
dsh plugin --profile desktop add dsh-vyra-agent-manager
```

安装后重启 DSH 并刷新页面。侧栏会新增「Agent 管理」入口（`sidebar.panellist` 中的 `agent-manager` 面板）。

更新与卸载：

```sh
dsh plugin --profile web update dsh-vyra-agent-manager
dsh plugin --profile web remove dsh-vyra-agent-manager
```

## 功能特性

- **可视化创建与编辑**：右侧抽屉编辑器按「概览 / 基本信息 / 提示词 / 能力 / 工具与 MCP / 技能 / 团队」分区；实时显示必填项、状态摘要，并可预览将要安装的插件行。
- **统一的详情页**：系统预设与自建 Agent 共用同一套查看版式；系统预设展示可推断的能力、模块、提示词，未公开部分如实标注，完整 YAML 折叠在末尾。
- **动态发现**：能力、全局工具、MCP 服务与技能均从当前 DSH 运行时读取，不维护硬编码清单；运行时缺失的能力会被禁用并在服务端拒绝保存。
- **预设安装**：每个保存的 Agent 都作为真实的 `@deepseek-ai/dsh-agent-preset` bundle 安装，新建会话时可直接选择；已安装记录丢失时支持「修复安装」，删除时也会清理悬空链接。
- **AI 起草**：卡片、详情与编辑器提供「AI 创建」「AI 修改」，打开一个预填目标与当前配置的新会话，由模型使用 `agent_manager` 工具按 `catalog → preview → create/update` 流程完成；插件同时注册 `agent-builder` 技能说明字段规范。
- **内置模板**：新建时提供代码审查员、研究助手、文档写作者三套模板，分别预置常用能力组合。
- **对话中管理**：主 Agent 可通过 `agent_manager` 工具列出、读取、预览、创建、更新、删除 Agent。
- **调用统计**：独立的「统计」标签页读取宿主的会话投影缓存，按 Agent 汇总会话数（区分队长与团队成员）、轮次、步骤、模型/工具耗时与均值、输入/输出/缓存 tokens、首次与最近使用时间；支持导出 `agent-stats.csv`，窗口重新获得焦点时自动刷新。
- **一键进入会话**：卡片与详情里的「新建会话」通过 DSH 原生 `startSession` 以该 Agent 启动新会话。
- **界面风格**：渐变头像、卡片悬停效果、语义色与 DSH 主题 token 保持一致。

## Agent、团队与预设

- **Agent 预设**由本插件管理，决定会话创建时的初始配置（系统提示词 + 能力 + 工具 + 技能）。保存后可在新会话中选择，同一预设可在多个会话中独立使用。
- **团队**是在 Agent 配置中勾选若干已有 Agent 作为成员：需要同时启用 `delegation` 能力，成员必须是已存在的其他 Agent，且不能包含自己。启用后，生成预设会在 `tool-subagent` 的 spawn 行上设置 `allowedAgentPresets`，并在系统提示词里追加团队协调提示，引导通过 `subagent` 工具的 `agent_preset` 参数调用成员。
- **系统预设**（如 `standard`、`ptc`、`minimal`、`cordis`）只读展示，不能编辑或删除。新建 Agent 的 ID 不能与系统预设或已有自建 Agent 冲突。

## 能力清单

能力定义与内置 `standard` 预设的结构保持一致，并在保存时对照当前运行时组合检查是否可用：

| 能力 ID | 名称 | 分组 | 风险 | 包含工具 |
|---|---|---|---|---|
| `files` | 文件读写与搜索 | 文件与命令 | write | `read`、`write`、`edit`、`glob`、`grep` |
| `shell` | PowerShell 命令 / Shell 命令 | 文件与命令 | exec | `pwsh` / `bash` |
| `jobs` | 后台任务 | 文件与命令 | none | `job_list`、`job_output`、`job_kill` |
| `web` | 联网搜索与网页读取 | 网络与信息 | none | `web_search`、`web_fetch` |
| `skills` | 技能 | 网络与信息 | none | `skill` |
| `delegation` | 子 Agent 与工作流 | 协作与自动化 | exec | `subagent`、`subagent_fork`、`workflow` |
| `schedule` | 定时任务 | 协作与自动化 | none | 定时任务相关工具 |
| `goal` | 长期目标 | 协作与自动化 | none | 目标相关工具 |
| `todo` | 任务清单 | 会话与交互 | none | `todo_write` |
| `ask-user` | 向用户提问 | 会话与交互 | none | `ask_user_question` |
| `present` | 交付文件 | 会话与交互 | none | `present` |
| `plugin-manager` | 插件管理 | 扩展 | admin | `plugin_manager`（仅在 profile 上下文可用） |

界面中显示的具体工具、MCP 服务与技能以当前运行时为准；缺失模块的能力不可保存。

## 配置字段与校验

编辑 Agent 时需要填写 ID、名称、描述、摘要、使用说明与系统提示词，并可配置能力、技能、团队、禁用工具和禁用的 MCP 服务。服务端校验规则：

- `id`：`^[a-z][a-z0-9-]{1,39}$`，不能使用保留 ID（`standard`、`ptc`、`minimal`、`cordis`）或与已有自建 Agent 重复。
- 长度上限：名称 ≤ 40，描述 ≤ 300，摘要 ≤ 600，使用说明 ≤ 1200，系统提示词 ≤ 20000。
- 系统提示词中不允许出现 `{{` 或 `}}`，避免被模板引擎解析。
- 能力 ID 必须存在且在当前运行时可用；团队必须同时启用 `delegation`，成员必须存在且不能是自身。
- `denyTools` / `denyMcp` 中未知的全局工具或 MCP 服务会被过滤，并在保存结果中返回警告。
- 无法移除的受保护 bundle、由客户端安装提供的 Agent、以及正在运行中的 Agent 会被拒绝删除或覆盖，并给出原因。

保存结果中会返回 `application`：`applied` 表示立即可用；`restart-required` 表示需要重启 DSH 后才会出现在预设列表，并附带相应警告。删除时会移除 bundle、清理 profile `node_modules/@local` 下的陈旧 `@local/agent-preset-<id>` 链接以及预设目录；若 bundle 本就不存在，则返回 `pruned: true`。

## 生成的 Agent Bundle

自建预设写入 `$DSH_HOME/agent-manager/presets/<id>/`，包名为 `@local/agent-preset-<id>`，包含：

```text
<id>/
├── package.json
├── cordis.patch.yml      # 一行 preset-<id>，使用 @deepseek-ai/dsh-agent-preset
├── locale/en.json
├── locale/zh.json
├── icon.svg              # 按 id 哈希生成色相的首字母图标
├── agent.json            # 完整可编辑规格
└── README.md             # 名称、描述、模式说明与使用方式
```

插件行会以基础行（`agent-instructions`、`time-context`、上下文压缩组）为底，加上所选能力对应的模块；系统提示词前缀会拼接所选技能提示（遇到相关任务时优先加载这些技能）与团队协调提示；配置了 `denyTools` 或 `denyMcp` 时还会追加 `tool-policy` 行。

## 界面说明

- **列表视图**：支持搜索与范围筛选（全部 / 我的 / 系统）；卡片显示状态（系统预设、外部预设、已生效、未生效、需要修复等）、技能/团队/禁用项数量；无工具时显示「仅对话，无工具」。
- **操作**：新建会话、编辑、删除（需二次确认）、详情、修复安装、查看详情、AI 创建、AI 修改。
- **统计**：按 Agent 展示调用汇总，区分队长会话与团队成员会话；数据来自宿主的会话投影缓存（`$DSH_HOME/storages/session_projcache/sessions/*.json`），随每轮对话更新，导出文件名为 `agent-stats.csv`。

## RPC 接口

宿主注册精确路由 `POST /api/agent-manager/rpc`，需要已认证的浏览器会话（否则返回 401），响应为 `no-store`；业务错误同样以 HTTP 200 返回 `{ "ok": false, "error": "..." }`。

```json
// 目录：能力、全局工具、MCP 服务、技能与平台
{ "op": "meta" }

// 列表：自建与系统预设
{ "op": "agents" }

// 读取：自建返回 managed 详情；系统预设返回模块、YAML 与能力
{ "op": "get", "id": "<agent-id>" }

// 预览：校验并返回将生成的插件行
{ "op": "preview", "agent": { /* 规格 */ } }

// 创建或更新
{ "op": "save", "agent": { /* 规格 */ }, "create": true }

// 删除
{ "op": "delete", "id": "<agent-id>" }

// 统计
{ "op": "stats" }
```

`meta` 返回 `{ capabilities, tools, mcpServers, skills, platform }`；`save` 返回 `{ id, application, dir, warnings, spec }`；`delete` 返回 `{ id, pruned }`；`stats` 在投影缓存目录不存在时返回带 `unavailable: true` 的空结果。

## Agent 工具

主 Agent 调用 `agent_manager({ action, ... })`，`action` 支持 `catalog`、`list`、`get`、`preview`、`create`、`update`、`delete`：

- 输入字段：`id`、`name`、`description`、`summary`、`usage`、`system_prompt`、`capabilities`、`deny_tools`、`deny_mcp`、`skills`、`team`。
- 输出包含当前全局工具、MCP 服务与技能列表；读取系统预设时 YAML 最长截断为 8000 字符。
- `create` / `update` 成功后会提示「新建会话时可选择该 Agent」。

## 项目结构

```text
vyra-agent-manager/
├── package.json          # 包清单与导出（. / ./client / ./tool-policy / ./locale/*.json / ./icon）
├── cordis.patch.yml      # 宿主插件行
├── index.js              # 宿主入口：RPC 路由与 agent_manager 工具注册、技能注入
├── core.js               # Agent CRUD、校验、bundle 生成、系统预设读取、统计
├── tool.js               # agent_manager 工具定义
├── tool-policy.js        # 可挂载进生成预设的插件：按 Agent 禁用全局工具
├── client.js             # 侧栏面板：列表、详情、抽屉编辑器、统计页
├── test/                 # node --test 用例
├── icon.svg              # 侧栏图标
├── assets/qq-group.png   # 交流群二维码
└── locale/{en,zh}.json   # 插件元数据
```

## 开发与测试

```sh
npm test                  # node --test test/core.test.mjs test/client.test.mjs
node --check index.js && node --check core.js && node --check tool.js && node --check client.js
```

## 常见问题

**RPC 返回 401**：该路由要求已认证的浏览器会话；命令行直接请求需要带上登录凭据，或在已登录页面上下文中调用。

**保存后新预设没有出现**：查看返回的 `application`；若为 `restart-required`，需要完整重启 DSH 后才会出现在预设列表。

**能力是灰色不可选**：当前运行时预设组合中缺少该能力对应的模块，或当前环境不提供该能力（例如仅 profile 可用的 `plugin-manager`）。

**卡片显示需要修复**：profile 恢复等操作丢失了 bundle 记录，点击「修复安装」重新登记即可；不再需要的 Agent 删除时会同时清理目录和悬空链接。

**删除被拒绝**：Agent 包含受保护的插件、由客户端安装提供，或仍有会话正在运行；根据提示处理后再试。

## License

[MIT](./LICENSE)

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
