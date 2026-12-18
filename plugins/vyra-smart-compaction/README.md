# dsh-vyra-smart-compaction

**简体中文** · [English](README.en.md)

为 DeepSeek Harness 提供分层、由智能体决定的上下文压缩：先感知上下文压力，在安全范围内确定性地预剪枝可重新获取的工具结果，超过阈值时再提示模型调用压缩工具，或用 `/smart-compact` 主动压缩历史。

## 安装

```sh
dsh plugin --profile web add dsh-vyra-smart-compaction
# DSH Desktop
dsh plugin --profile desktop add dsh-vyra-smart-compaction
```

安装后重启 DSH 并刷新页面。插件以宿主级行 `smart-compaction`（`dsh-vyra-smart-compaction`）挂载，对所有 Agent 和 Agent 预设生效，不额外挂载第二套压缩后端：具体到每个 Agent，通过其预设自己的 compaction 服务执行，未提供时回退到宿主的 `compaction` 服务。

更新与卸载：

```sh
dsh plugin --profile web update dsh-vyra-smart-compaction
dsh plugin --profile web remove dsh-vyra-smart-compaction
```

## 它解决什么

- **便宜的剪枝先做**：重复的工具结果和过长的可重新获取结果，不需要调用模型就能省下大量 token。
- **不破坏前缀缓存**：每轮只在压力进入剪枝段且预计回收量达到门槛时才提交；提交后进入 re-arm 跑道，避免反复改写。
- **智能体有决策依据**：`context_report` 告诉模型当前压力、各阈值、可回收量、token 分布和最大条目；`compact_context` 由模型决定何时压缩以及保留多少最近轮次。
- **不阻塞轮次**：确定性预剪枝只发生在步骤前/命令/工具路径中，出错只记录警告并继续，不会让对话失败。

## 压力分档

每次测量基于会话的 `tokenMeter`，可用窗口 = 上下文窗口 − 预留输出 tokens（下限 1000）；上下文窗口优先取 `tokenMeter.contextPressure(session).contextWindow`，缺失时用 `defaultContextWindow`。压力比例 = 当前 tokens / 可用窗口：

| 档位 | 条件 | 含义 |
|---|---|---|
| `calm` | `< pruneRatio` | 低于剪枝带，不做任何动作 |
| `prune` | `≥ pruneRatio` 且 `< triggerRatio` | 确定性剪枝带；满足回收门槛时自动提交剪枝 |
| `trigger` | `≥ triggerRatio` 且 `< emergencyRatio` | 建议模型调用 `compact_context`，默认低于宿主自动压缩的 0.80 触发线 |
| `emergency` | `≥ emergencyRatio` | 立即调用 `compact_context`，再读大结果可能溢出请求 |

## 配置

在 `cordis.patch.yml` 的 `smart-compaction` 行 `config` 中覆盖以下字段；未写的字段使用代码默认值。未知键会在挂载时直接报错。

| 字段 | 默认值 | 说明 |
|---|---|---|
| `pruneRatio` | `0.48` | 进入确定性剪枝带的比例，取值 (0, 1] |
| `triggerRatio` | `0.72` | 建议压缩的比例，必须大于 `pruneRatio` 且不大于 `emergencyRatio` |
| `emergencyRatio` | `0.9` | 紧急压缩比例 |
| `pruneMinReclaimTokens` | `4096` | 一次非强制剪枝至少需回收的估算 token 数，否则放弃提交 |
| `pruneMinResultChars` | `3000` | 可进入微摘要/截断的结果最小字符数（下限 200） |
| `dedupMinChars` | `200` | 参与重复检测的最小字符数（下限 0） |
| `pruneRearm` | `true` | 提交后是否启用 re-arm 跑道 |
| `protectLastN` | `20` | 最新的 N 个 surface 节点永不改写（下限 0） |
| `keepRecentTurns` | `6` | 模型压缩时按原样保留的最近用户轮数（下限 1） |
| `maxNodesPerPass` | `40` | 单轮最多替换的节点数（下限 1） |
| `headChars` | `1500` | `microSummary: false` 时保留的结果头部字符数（下限 0） |
| `tailChars` | `600` | `microSummary: false` 时保留的结果尾部字符数（下限 0） |
| `microSummary` | `true` | 超长结果用结构化微摘要替换；关闭时改用头尾截断 |
| `reobtainableTools` | 见下 | 允许确定性剪枝的工具名数组，必须是非空字符串数组 |
| `defaultContextWindow` | `128000` | 未声明上下文窗口时的回退值（下限 1000） |
| `reportTopNodes` | `8` | 报告默认列出的最大节点数（下限 1） |
| `pressureContextLine` | `true` | 压力离开 `calm` 后是否注入运行时上下文行 |

配置校验还会检查：`headChars + tailChars + 64 ≤ pruneMinResultChars`，否则头尾替换可能让结果变长；`pruneMinReclaimTokens` 下限 0、`pruneMinResultChars` 下限 200。

默认的 `reobtainableTools`：`read`、`list_dir`、`glob`、`grep`、`bash`、`pwsh`、`web_search`、`web_fetch`、`cordis_inspect_query`、`team_task_list`、`team_task_get`、`list_mcp_resources`、`read_mcp_resource`、`memory_search`、`memory_read`、`memory_project`。

## 确定性剪枝

只处理 `tool/result` 事件，且同时满足：工具名在 `reobtainableTools` 中、字符数不小于 `dedupMinChars`、不在最新 `protectLastN` 个 surface 节点内、不是归档/重复/宿主剪枝器留下的标记结果。

- **重复结果**：同一内容的较早结果保留原文且永不进入摘要；后续重复项替换为固定标记，提示与更早的该工具结果相同、完整内容仍在会话日志中、需要时重新运行该工具。
- **超长非重复结果**：字符数达到 `max(pruneMinResultChars, dedupMinChars)` 时改写。`microSummary` 开启时替换为带行数/字符数与重跑提示的微摘要；关闭时保留头 `headChars` 与尾 `tailChars`，中间写入 `[... N characters pruned by smart-compaction ...]`。仅当替换后更短才采用。
- **提交**：追加一条 `compaction/prune` 影子价格记录，并用 `surfaceOp: { op: "replace", startSeq, endSeq }` 与 `sourceEventSeqs` 写入替换结果；单条替换失败只警告并继续。

调度门槛：

- 压力低于 `pruneRatio` 时跳过，除非强制。
- 启用 `pruneRearm` 且当前压力小于 `rearmTokens` 时跳过。提交后 `rearmTokens = 提交后 tokens + max(实际回收, floor(可用窗口 × pruneRatio), pruneMinReclaimTokens)`。
- 同一轮已经剪枝过时不重复执行，除非强制。
- 非强制模式要求本次预计回收 ≥ `pruneMinReclaimTokens`。
- 每次最多提交 `maxNodesPerPass` 条替换。
- 压缩完成、生成摘要或插件销毁时清理该会话的剪枝状态。

## 工具

### `context_report`

报告当前会话的上下文压力。参数：`topNodes`（可选整数，覆盖默认的 `reportTopNodes`）。输出始终包含 `summary`、`usedPercent`、`rung`、`pressureTokens`、`usableTokens`、`contextWindow`、`recommendation`；详细文本还包含阈值、re-arm 跑道、确定性剪枝计划、历史统计、按节点类型的 token 分布、基线 tokens 与最大节点排行。没有宿主会话时返回 `unavailable` 占位结果；测量不可用时给出说明而不是报错。

建议文案随档位变化：低于剪枝带提示无需动作；剪枝带说明自动剪枝还能回收多少或没有便宜可回收项；`emergency` 要求立即调用 `compact_context`；`trigger` 建议在继续大量读取前压缩，并说明会保留最近 `keepRecentTurns` 轮。

### `compact_context`

调用压缩后端把较早历史总结为摘要，并保留最近若干轮原文。参数：

- `mode`：`recommended`（默认）压缩保留尾部之前的全部历史；`range` 只压缩 `startSeq` 到 `endSeq`。
- `keepRecentTurns`：`recommended` 模式下按原样保留的用户轮数。
- `startSeq` / `endSeq`：`range` 模式必填的整数，边界不能拆开 assistant 工具调用与对应结果。

行为：若当前压力已达到 `pruneRatio`，先强制执行一次确定性预剪枝，降低随后摘要请求的读入量。`recommended` 模式会拒绝用户轮数不超过保留轮数、或切分会拆开工具调用/结果的区间；`range` 模式先做参数校验再调用压缩引擎。输出 `summary`、被替换项数 `replacedItems`（阴影序列数）与 `replacedTokens`（阴影 token 数），摘要中给出压缩前后压力与释放量；失败时返回可操作的错误说明，不抛出。

## 命令与界面

### `/smart-compact`

无参数命令（带参数会报 `Usage: /smart-compact (no arguments)`）。需要会话与压缩后端；压缩正在运行或 Agent 不空闲时返回不可用错误。压力达到 `pruneRatio` 时先强制剪枝，然后调用 `compactNow`；没有可压缩历史时返回提示；成功时报告压缩条数、估算摘要 tokens、压缩前后压力，并附带预剪枝说明。

### 输入框压力条

客户端在 `conversation.composer.dock` 注册 `smart-compaction-pressure`（order 20），每 5 秒轮询一次 `GET /api/smart-compaction/pressure?session=<id>`，带上浏览器凭据。无会话、报告不可用、`ok !== true` 或档位为 `calm` 时隐藏；否则显示按钮 `◱ Context <百分比> · <档位>`，展开后显示建议、`<pressureTokens> / <usableTokens> tokens of a <contextWindow>-token window`，以及提示用户运行 `/smart-compact` 或让 Agent 用 `compact_context` 决策。紧急档位用错误色、触发档位用警告色，其余用次级色；请求失败时隐藏。

### HTTP 接口

`GET /api/smart-compaction/pressure?session=<id>` 通过 `connection.fetch.register` 注册（挂载时连接服务尚未就绪时，会在 `ctx.inject(['connection'])` 后补注册）：

- 未知会话：HTTP 404 `{ ok: false, reason: "unknown-session" }`。
- 测量不可用：返回报告内容（`ok` 不为 true）。
- 正常：`{ ok: true, usedPercent, usedRatio, rung, pressureTokens, usableTokens, contextWindow, recommendation }`。

### 运行时上下文行

`pressureContextLine` 开启且档位不是 `calm` 时，注入 `smart-compaction:pressure` 上下文行：`Context pressure X/Y tokens (P% of the usable window): ...`。`trigger` 及以下提示按需调用 `context_report`，紧急档位提示调用 `context_report` 后再 `compact_context`（保留最近 `keepRecentTurns` 轮原文）。

## 项目结构

```text
vyra-smart-compaction/
├── package.json          # 包清单与导出（. / ./client / ./locale/*.json / ./icon）
├── cordis.patch.yml      # 宿主行与默认配置注释
├── index.js              # 配置校验、压力测量、剪枝规划/提交、工具、命令、路由、上下文行
├── client.js             # 输入框压力条（轮询与展开面板）
├── icon.svg              # 图标
├── assets/qq-group.png   # 交流群二维码
└── locale/{en,zh}.json   # 插件元数据
```

## 开发自检

```sh
node --check index.js
node --check client.js
```

## 已知边界

- 确定性剪枝只改写 `tool/result`，不会改用户消息、assistant 消息或最新 `protectLastN` 个节点。
- 仅对 `reobtainableTools` 中的工具生效；默认清单可按项目实际工具集覆盖。
- 没有 `tokenMeter` 时无法测量压力，工具和命令返回明确的不可用说明；没有压缩后端时 `compact_context` 只会说明无法总结，不会回退执行其他压缩。
- 非强制剪枝如果达不到 `pruneMinReclaimTokens` 会放弃本次提交，以保留前缀缓存收益；需要立即回收时可使用强制路径（例如达到剪枝带后调用 `compact_context` 或 `/smart-compact`）。
- `triggerRatio` 默认 0.72，刻意低于宿主压缩后端自带的 0.80 自动触发线，让建议段先于宿主自动压缩出现。

## License

[MIT](./LICENSE)

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
