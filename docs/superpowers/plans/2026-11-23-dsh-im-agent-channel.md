# dsh-im 与 Agent 打通：Skill + CLI + 发送工具

**Goal:** 让任何 DSH Agent 不用翻 100 多 MB 源码，就知道 IM 插件怎么配、怎么发文字/文件、发送时要注意什么；并给 Agent 一个可直接调用的发送通道。

**Scope:** 文字投递面向全部渠道；主动文件先做**飞书**（2026-11-23 已完成），其他国内渠道随后补齐。

## 根因（已核实）

| # | 现状 | 证据 |
|---|---|---|
| 1 | Agent 没有主动发消息的工具 | 只注册了 `dsh_im_return_file`、`dsh_im_group_history`、`dsh_im_group_file`；见 `plugin-src/host/index.mjs:200`、`src/channels/shared/semantic/artifact.mjs:7` |
| 2 | 三条发送通道都不面向 Agent | HTTP `POST /api/dsh-im/delivery/messages`（外部进程）、`ctx.dshIm.send()`（仅插件）、RPC `message.send`（需 connection 客户端） |
| 3 | 目标 ID 无法发现 | `botId` / `targetId` 只能在设置页手工复制；HTTP 只有 send，没有 list |
| 4 | 插件自带的说明 Agent 读不到 | 没有 `skills/`，没有 skill 挂载；README 83KB、PROACTIVE_DELIVERY 30KB |
| 5 | 文件仅限当前 IM Turn | `outboundArtifactRegistry.hasActiveConsumer()` 门控；主动投递文档明确「只发送非空文字」 |

## 方案

### 1. 三个 Agent 工具（同进程，不走 HTTP）

新增 `src/channels/shared/delivery-tools.mjs`：

- `dsh_im_send_message({ botId, targetId, text, format? })` — 调 `deliveryService.send()`；返回 `{ sent: true }`。
- `dsh_im_delivery_targets({ botId? })` — 无 botId 时列全部机器人 `{botId, channel}`；有 botId 时列目标 `{targetId, name?, kind}`（**不返回 route**，避免平台 ID 泄露给模型）。
- `dsh_im_delivery_guide()` — 可选，返回本渠道能力和限制摘要；若 skill 已覆盖可省略（YAGNI）。

注册点：`plugin-src/host/index.mjs` 现有 `ctx.inject(['tools','systemPrompt'], ...)` 分支内，复用同一 `deliveryService`。

描述文案必须写死边界：
- 只在用户明确要求通知/推送，或定时任务指令要求时使用。
- 不要用它回复当前聊天（当前聊天走正常回复，避免重复）。
- `sent: true` 只代表平台接受，不代表送达/已读。
- 失败时按错误码处理，不要盲目重试。

动态提示：`ctx.systemPrompt.context()` 仅在存在已连接机器人时输出一行「要推送到 IM 用 `dsh_im_send_message`，目标需先在设置页创建」。零配置时不占 token。

### 2. Skill（插件加载时挂载，不写用户目录）

- 新增 `plugins/dsh-im/skills/dsh-im-delivery/SKILL.md`
- 挂载方式对齐 `plugins/dsh-superpowers/lib/index.js`：
  `ctx.plugin(SkillFileSystem, { providerName: 'dsh-im', includeDefaultRoots: false, customSkillDirs: [<pkg>/skills], watch: false })`
- 新 peerDependency：`@deepseek-ai/dsh-skill-filesystem`（与 superpowers 一致）
- `package.json > files` 增加 `skills`

SKILL.md 内容（压缩版，指向 `references/`）：
1. 能力矩阵：哪些渠道支持主动投递、Markdown、文件、长文本分段
2. 配置路径：设置 → IM机器人 → 齿轮 → 调用标识 / 新建目标 / 测试 / 复制参数
3. 三种调用方式的选择顺序：工具 > CLI > HTTP
4. 发送注意事项：重复消息、离线 503、目标不存在 404、群聊礼仪、语言设置、微信 context_token
5. 错误码 → 处理动作表
6. 文件：当前会话内 `dsh_im_return_file`；主动文件暂不支持

`references/channels.md`（九渠道字段与限制）、`references/errors.md`（错误码与排障）。

### 3. CLI（复用现有 `bin/dsh-im.mjs`）

```
dsh-im install|uninstall            # 保留
dsh-im send --bot <id> --target <id> [--text ...|--stdin] [--format plain|markdown] [--url ...]
dsh-im bots [--url ...]
dsh-im targets --bot <id> [--url ...]
dsh-im endpoint                     # 打印当前发现的 Host 地址
```

- 地址发现顺序：`--url` > `DSH_IM_URL` > `~/.dsh/integrations/dsh-im/delivery-http.json` > `http://127.0.0.1:3080`
- Host 在 `installDeliveryHttp()` 成功注册时写 `delivery-http.json`（`ctx.webServer.port`，参考 `plugins/dsh-sync` 的用法）
- 新增只读查询路由 `POST /api/dsh-im/delivery/query`，body `{ op: 'bots' | 'targets', botId? }`，复用 `createDeliveryRpcHandler`
- 不新增依赖，Node 22 自带 `fetch`

### 4. 文档与兼容性

- `PROACTIVE_DELIVERY.md` 增加「Agent 工具」一节；README 安装节增加「会自动挂载 skill」
- 更新 `package.json > dsh.compatibility`（当前停在 `0.2.1-rc.2`，Desktop 已是 `0.2.2-rc.5`；先核对 market 判定再改）
- 版本号 `5.11.0`

## 其他问题（按优先级，另行排期）

| 优先级 | 问题 | 建议 |
|---|---|---|
| P1 | 无幂等/去重/发送历史；调用方超时重试会重复发 | 工具层不接受 retry；文档写明；P2 再加 `idempotencyKey` |
| P1 | HTTP 无鉴权、无 CORS | 保持仅回环，文档强提示；需要远程时再加 token |
| P1 | 长消息分段、各渠道 Markdown 差异对 Agent 不可见 | 由 SKILL 能力矩阵覆盖 |
| P2 | 主动投递不支持文件/图片 | 扩展 adapter `sendFile`，逐渠道实现，先飞书 |
| P2 | 无 `dsh-im doctor` 自检 | 检查 endpoint、bot 连接、目标测试 |
| P2 | 无「当前会话 ↔ 目标」映射 | 供 Agent 判断是否已在聊天内 |

## 实施顺序（小步快跑）

- [x] 1. 抽出 `delivery-tools.mjs` + 自检（fake service，验证参数校验/错误透传/不泄露 route）
- [x] 2. 注册工具；重建 `lib/index.js`；bundle 导入冒烟通过
- [x] 3. 写 SKILL.md + references；`SkillFileSystem` 挂载；挂载参数有自检
- [x] 4. CLI `send|bots|targets|endpoint` + endpoint 文件 + `query`/`files` 路由
- [x] 5. 主动文件：服务层 + HTTP + CLI + Agent 工具 + 飞书 runtime/controller
- [x] 6. 文档（README、PROACTIVE_DELIVERY 中英）
- [x] 7. 真机验收：飞书文字/Markdown/文件/图片、微信文字、QQ 文字全部通过（2026-11-23）
- [x] 8. 其他国内渠道的主动文件代码：微信、企业微信机器人、企业微信应用、钉钉、QQ
- [x] 9. 真机验收：微信/QQ 主动文件与图片通过（2026-11-23）
- [x] 10. 幂等：`idempotencyKey`（进程内 24h，按 bot+target+key 去重，失败释放），工具/CLI/HTTP/服务全覆盖
- [x] 11. 真机验收：同一 `idempotencyKey` 第二次返回 `{sent:true,duplicate:true}`（2026-11-23）

## 验收

- Agent 在 Web 会话问「给飞书 release-alerts 发一条构建完成」→ 直接调用工具成功，无需读源码（待真机）
- 未配置机器人时，工具返回可读的 unknown-bot（已由自检覆盖）
- CLI 在任意目录 `dsh-im targets --bot <id>` 能列出目标（已由自检覆盖）
- `npm run verify`（插件内）全绿：`verify-agent-tools`、`verify-cli`、`verify-service-file`

## Review（2026-11-23）

- 工具名：`dsh_im_send_message`、`dsh_im_send_file`、`dsh_im_delivery_targets`
- 不新增运行时依赖；`@deepseek-ai/dsh-skill-filesystem` 为可选 peer，旧 Host 软失败
- 主动文件已实现：飞书、微信、企业微信机器人、企业微信应用、钉钉、QQ；上限 30 MB，其余渠道 `capability-unavailable`（HTTP 501）
- 真机验证（2026-11-23）：飞书文字/Markdown/文件/图片、微信文字/文件/图片、QQ 文字/文件/图片全部 `sent:true`
- 未真机验证：企业微信、钉钉（本机未接入机器人）
- 幂等：可选 `idempotencyKey`，Host 进程内 24h 去重，重复返回 `{sent:true,duplicate:true}`；失败释放 key；不跨重启
- 未做：发送历史、远程鉴权、企业微信/钉钉真机验证
