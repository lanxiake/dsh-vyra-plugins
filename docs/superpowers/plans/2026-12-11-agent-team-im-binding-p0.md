# Agent 团队 × IM 绑定 · 实施计划（P0）

> 日期：2026-12-11 ｜ 状态：**待批准**
> 设计：[2026-12-11-agent-team-im-binding-design.md](./2026-12-11-agent-team-im-binding-design.md)（决策见 §11，已定）
> 原型：[2026-12-11-agent-team-im-binding-prototype.md](../prototypes/2026-12-11-agent-team-im-binding-prototype.md)
> 涉及插件：`plugins/dsh-im`（IM 侧，正本）、`plugins/dsh-vyra-agent-team`（团队侧，投影）

---

## 0. 怎么读这份计划

七个阶段，**严格串行**（后一个依赖前一个的产物）。每个阶段给：改哪些文件 → 具体怎么做 → 验收命令 → 做完怎么确认。

三条纪律贯穿全程：

1. **每个阶段结束时主分支必须是绿的**。不许"先让它红着，最后一起修"。
2. **每个阶段独立可回滚**。P0-1 只在 IM 侧，P0-2…P0-5 只在团队侧，互不依赖对方的新代码也能跑（靠 `ctx.get('dshIm')` 惰性取）。
3. **先写验收测试，再写实现**。下面每个阶段的"验收"就是那个测试的名字，不是事后补的清单。

### 环境

```sh
# 团队侧（96 个测试文件，node --test）
cd plugins/dsh-vyra-agent-team
node --test test/*.test.mjs

# IM 侧（verify-*.mjs，不是 node --test）
cd plugins/dsh-im
npm run verify
```

> **已实测**：`node --test test/bot-store.test.mjs test/snapshot.test.mjs test/client-overview.test.mjs` → 112 tests / 112 pass / 0 fail（5.6s）。这套基线必须保持全绿。

---

## P0-0 · 升级前置：备份与不可回退声明

**目的**：设计 §3.1 的更正要落地——旧版能读新文件，但**降级保存会静默丢掉 `agents` 段**。所以升级前必须备份，且明确不支持回退。

**这是一个"文档 + 一行代码"的阶段，但它排在最前面**，因为一旦 P0-1 写了 `version: 6`，就再也不能假装这个问题不存在。

### 改哪里

| 文件 | 改动 |
|---|---|
| `plugins/dsh-im/src/channels/shared/bot-workspace-store.mjs` | `writeStoredDocument`（`:456-464`）在 `rename` 之前，把**当前磁盘上的旧文件**备份成 `workspace.json.bak-<version>` |
| `plugins/dsh-im/README.md` | 新增一节"升级到 6.1 · 绑定表"，写明"不支持回退到旧版 dsh-im" |
| 仓库根 `CHANGELOG` 或 `plugins/dsh-im` 的 release note | 同上，一句话 |

### 怎么做

`writeStoredDocument` 现在是 `.tmp` + `rename` 原子写。备份插在中间：

```js
async function writeStoredDocument(path, document) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  // ★ 只在"版本号变了"时备份，不是每次写都备（那是每日几十个文件）
  await backupIfVersionChanges(path, document.version);
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temporary, path);
}
```

`backupIfVersionChanges` 的规则：

- 读旧文件失败（不存在 / 坏 JSON）→ **不备份、不报错**，直接继续（首次安装就是这个路径）。
- 旧 `version` 与新的相同 → 不备份。
- 旧 `version` 与新的不同 → 备份到 `${path}.bak-${oldVersion}`；同名备份已存在则**不覆盖**（保留最原始的那一份，避免连续两次升级把初次备份冲掉）。

**不做运行时降级检测**：那需要旧版代码来写，而旧版不认识这个字段。这一点写进 README，不写进代码。

### 验收

```sh
cd plugins/dsh-im
node -e "
// 手工验证备份生成
" && npm run verify
```

具体检查（手工，3 步）：

1. 把测试 profile 的 `workspace.json` 版本改成 5（或用一个已有 v5 文件）。
2. 触发一次任意配置写入（改个工作区路径）。
3. `ls` 同目录，应出现 `workspace.json.bak-5`。

新增一个 verify 脚本 `scripts/verify-workspace-backup.mjs`（照 `verify-service-file.mjs` 的写法，2.9 KB 那种小脚本）：

- 第一次写入（无旧文件）→ 不产生备份，不抛错。
- 同版本写入两次 → 无备份。
- 跨版本写入 → 产生 `.bak-<old>`，内容等于旧文件。
- 再跨一次版本 → **不覆盖**已存在的 `.bak-5`。

### 完成标志

- [ ] `workspace.json.bak-<old>` 能在版本变化时出现
- [ ] `npm run verify` 全绿
- [ ] README 有"不支持回退"的明确说明

---

## P0-1 · IM 侧：`agents` 表（正本）

**目的**：建立绑定的**唯一写入点**。这一阶段结束时，IM 能存、能读、能校验"哪个团队 Bot 接了哪个 IM 机器人、接了哪些对话"，但**团队侧还完全不知道它的存在**（不接线）。

### 改哪里

| 文件 | 改动 |
|---|---|
| `src/channels/shared/bot-workspace-store.mjs` | 新增 `agents` 段的读写 + 校验；`CURRENT_DOCUMENT_VERSION` 5 → 6 |
| `plugin-src/host/delivery-service.mjs` | 新增 `bindAgent` / `unbindAgent` / `listAgents` / `agentRevision` |
| `plugin-src/host/delivery-adapter.mjs` | 复用已有的 `ownsBot` / `listTargets` 做校验 |
| `plugin-src/host/delivery-rpc.mjs` | 新增 3 个端点 + 入参校验 + 错误码 |
| `plugin-src/host/index.mjs` | `ctx.provide('dshIm', …)` 里暴露新方法，`contractVersion` 2 → 3 |

### 数据结构

```jsonc
// workspace.json
{
  "version": 6,
  "agents": {
    "b_7f3a21c0": {
      "schemaVersion": 1,
      "channel": "feishu",
      "imBotId": "cli_a1b2c3",
      "targets": { "p2p:ou_9f8e7d": "t_9f21", "group:oc_5a4b3c": "t_3c7d" },
      "primary": "p2p:ou_9f8e7d",
      "boundAt": 1765000000000,
      "updatedAt": 1765003600000
    }
  }
}
```

### 校验（全部在 IM 侧，团队侧不重复实现）

| 字段 | 规则 | 错误码 |
|---|---|---|
| key | `/^[A-Za-z0-9_-]{1,128}$/`（复用 `botIdOf`） | `invalid-agent-id` |
| `channel` | `/^[a-z][a-z0-9-]{0,31}$/` 且命中已注册适配器 | `invalid-channel` |
| `imBotId` | `adapter.ownsBot(imBotId) === true` | `unknown-im-bot` |
| `targets` | 非空对象；每个 key 过 `parseConversationKey(key, { channel })`；每个 value 在 `adapter.listTargets(imBotId)` 里 | `invalid-conversation-key` / `unknown-target` |
| `primary` | 必须在 `targets` 里，否则置 `null`（不报错） | — |

### `revision` 计算（**必须排序**）

设计 §3.2 已定：**整条 Bot 一个指纹**。放在 IM 侧单一实现，团队侧只比较不重算。

```js
// src/channels/shared/agent-revision.mjs（新文件，纯函数，好测）
import { createHash } from 'node:crypto'

/**
 * 一条 agent 绑定的指纹。**targets 必须先排序**再序列化 ——
 * `agents` 表里 targets 是对象，`Object.entries` 的顺序跟着写入历史走；
 * 不排序的话，同样的绑定关系会因为"先加哪个"算出不同值，
 * 团队侧每秒都会判定投影过期、重拉一次。
 */
export function agentRevision(record) {
  const canonical = {
    channel: record.channel,
    imBotId: record.imBotId,
    targets: Object.entries(record.targets)
      .map(([conversationKey, targetId]) => ({ conversationKey, targetId }))
      .sort((a, b) => (a.conversationKey < b.conversationKey ? -1 : a.conversationKey > b.conversationKey ? 1 : 0)),
    primary: record.primary ?? null,
  }
  return `sha256:${createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex')}`
}
```

### RPC

```js
// delivery-rpc.mjs 的 DELIVERY_ENDPOINTS 新增
bindAgent:   'agent.bind',     // { agentId, channel, imBotId, targets, primary? }
unbindAgent: 'agent.unbind',   // { agentId }
listAgents:  'agent.list',     // {}
```

入参用现有的 `exactKeys` 严格校验（与 `target.create` 同风格）。错误码进 `PUBLIC_ERRORS`。

### 验收（新增 `scripts/verify-agent-binding.mjs`）

| 用例 | 期望 |
|---|---|
| 正常绑定 | `agent.list` 能读到，`revision` 有值 |
| 非法 channel（`"Feishu"` 大写） | `invalid-channel` |
| `imBotId` 在 IM 侧不存在 | `unknown-im-bot` |
| targetId 不在 `listTargets` 里 | `unknown-target` |
| conversationKey 形状解析不出 | `invalid-conversation-key` |
| **同样内容、不同插入顺序** | **`revision` 相同**（这条是本节的核心回归） |
| 改一个 targetId | `revision` 变化 |
| 解绑 | `agent.list` 里没有了，`revision` 不再可查 |
| `primary` 指向不存在的 key | 存成 `null`，不报错 |

```sh
cd plugins/dsh-im && node scripts/verify-agent-binding.mjs && npm run verify
```

### 完成标志

- [ ] `agents` 段可读可写，校验全在 IM 侧
- [ ] `revision` 排序回归用例通过
- [ ] `npm run verify` 全绿（含新脚本）

---

## P0-2 · 团队侧：`registry` 第四层 + 事件订阅 + 兜底扫描

**目的**：让团队知道"这条 IM 会话是哪个 Bot 的"。这一阶段**只动内存索引和事件**，不写 `bots/*.json`（那是 P0-3）。

### 改哪里

| 文件 | 改动 |
|---|---|
| `lib/bot/registry.js` | 新增 `imOwners` 层；`index()` 接收 `imBindings`；`ownerOf` 带 `viaIm` |
| `lib/bot/im-bindings.js` | **新文件**：IM 绑定的运行时索引（事件 + 扫描） |
| `index.js` | `apply()` 里订阅两个事件 + 启动扫描 + 定时扫描 |
| `lib/constants.js` | 新增 `IM_SCAN_INTERVAL_MS = 5 * 60 * 1000` |

### `registry` 的第四层（设计 §4.2）

优先级**不得改变现有语义**：

```
taskOwners（任务会话）            ← 不动
  └ chatOwners（前台会话）        ← 不动
      └ imOwners（新增）          ← 真正要补的一层
          └ pastOwners（搬家前旧会话）
              └ undefined
```

放在 `chatOwners` 之后、`pastOwners` 之前：IM 对话绑的往往是当前前台会话，那时 `chatOwners` 已经答得出来；IM 层真正兜的是"前台会话换了、IM 还指向旧的那条"——这个场景 `pastOwners` 也可能命中，但它不知道 `conversationKey`，所以必须排在它前面。

**两个问句的不对称必须保持**（`registry.js:5-27` 的模块注释，与 I-3 一起）：

| 调用 | 结果 |
|---|---|
| `ownerOf(sessionId)` | 照答，额外带 `viaIm: { channel, imBotId, conversationKey }` |
| `deliveryTargetOf(address)` | **绝不因 IM 绑定回退**；已结算任务仍然 `undefined` |

### 事件订阅（`index.js`）

```js
// ★ 可选依赖：IM 不在时整段跳过，不影响任何现有功能
const onImBind = (p) => {
  try {
    if (!isRecord(p) || typeof p.sessionId !== 'string' || p.sessionId === '') return
    imBindings.upsert(p)
  } catch (error) {
    warn(`处理 dsh-im/session-pre-bind 失败（不影响消息处理）：${error?.message ?? error}`)
  }
}
const offBind = ctx.on?.(SESSION_PRE_BIND, onImBind)      // 'dsh-im/session-pre-bind'
const offUnbind = ctx.on?.(SESSION_UNBIND, onImUnbind)    // 'dsh-im/session-unbind'
```

**三条纪律**：

1. **处理必须同步、非阻塞**——事件在 IM 侧同步发出，团队侧不能 await 任何网络。
2. **永不抛错**——IM 会吞掉订阅方的异常（`binding-events.mjs:38-46`），但那不代表我们该抛；基线是"团队功能不能被 IM 的状态弄坏"。
3. **只记不绑**——`ownerOf` 答不出身份时进 `imPending`，**不写盘**（I-5）。

### 兜底扫描（**必须有，不是锦上添花**）

`binding-events.mjs:38-46` 原文：*"every announce swallows its own failure"* —— 反过来说 **IM 不保证团队侧收到事件**（插件加载顺序、渠道没连上、团队插件晚加载都会漏）。只靠事件，绑定会静默消失。

```js
// 启动 + 每 5 分钟
async function scanImBindings() {
  const dshIm = ctx.get('dshIm')
  if (typeof dshIm?.describeConversationSync !== 'function') return   // 没有 IM：静默返回
  for (const sessionId of knownSessionsOf()) {                        // 只扫已知会话
    const described = dshIm.describeConversationSync(sessionId)
    if (described) imBindings.upsert({ ...described, sessionId })
  }
}
```

**只补不删**：一次扫描没答出来 ≠ 绑定没了（可能只是 IM 那一刻没加载好）。删除只来自 `session-unbind` 事件。

### 验收（新增 `test/im-bindings.test.mjs`）

| 用例 | 期望 |
|---|---|
| 事件进来、`ownerOf` 答得出 | `imOwners` 有这条，`ownerOf().viaIm` 正确 |
| **事件进来、`ownerOf` 答不出** | 进 `imPending`，**不绑**（I-5） |
| 同一 session 换 imBotId | 后者赢，前者记 `imConflict` 日志 |
| `session-unbind` | `imOwners` 移除这条 |
| **事件全丢，只靠扫描** | 扫描后能重建（这条是关键回归） |
| **扫描返回 null** | 不清空已有绑定（只补不删） |
| 没有 dshIm 服务 | 全部静默，`ownerOf` 行为与改动前逐字一致 |
| **已结算任务 + 有 IM 绑定** | `deliveryTargetOf` 仍 `undefined`（I-3 不回退） |

```sh
cd plugins/dsh-vyra-agent-team && node --test test/im-bindings.test.mjs test/bot-registry.test.mjs test/snapshot.test.mjs
```

### 完成标志

- [ ] `imOwners` 层工作，两个问句的不对称未被破坏
- [ ] 事件丢光后扫描能补
- [ ] 没有 IM 时全绿（`git stash` 掉 IM 插件再跑一遍）

---

## P0-3 · 团队侧：`im` 投影 + 形状校验 + 快照派生

**目的**：把 P0-2 的内存态落盘到 `bots/<botId>.json`，并让面板能读到。这一阶段修掉**现状的三个 bug**（D-1/D-2/D-4）。

### 改哪里

| 文件 | 改动 |
|---|---|
| `lib/bot/store.js` | `assertBotShape` 校验 `im`（D-4）；`normalizeBot` 对坏 `im` 降级为 `null` |
| `lib/bot/im-projection.js` | **新文件**：`project(record)` → 写 `bots/*.json` 的 `im` |
| `lib/snapshot.js` | `:601` 从 `{ channel }` 改为派生字段 |
| `lib/web-routes.js` | 新增 `bot/im` 读操作（面板"消息"分页用它） |
| `lib/client/overview.js` | `:96` 判据改成读服务端派生值 |

### 形状（设计 §3.2）

```jsonc
"im": {
  "schemaVersion": 1,
  "source": "dsh-im",
  "revision": "sha256:9f1e…",
  "channel": "feishu",
  "imBotId": "cli_a1b2c3",
  "targets": [
    { "conversationKey": "p2p:ou_9f8e7d", "targetId": "t_9f21", "primary": true },
    { "conversationKey": "group:oc_5a4b3c", "targetId": "t_3c7d", "primary": false }
  ],
  "boundAt": 1765000000000,
  "syncedAt": 1765003600000
}
```

`targets` 用数组不用对象：快照是 1 Hz 热路径，`.length` 直接出"接到几个对话"。

### 写盘纪律

1. **先确认持有写权**（`lib/state/lock.js`），没有就跳过，下次扫描再补——现有 `store.js:236` 已有"本窗口没有写权，拒绝写 Bot"的先例。
2. **`revision` 相同就不写**（避免每秒一次无意义写盘）。
3. **坏 `im` 降级为 `null`，不抛错**——与 `listBots` 的"坏文件不连坐"同一纪律。老数据里如果有个 `im: { channel: "x" }` 的残留，直接当成没绑，而不是让面板 500。

### 快照派生（`snapshot.js:601`）

```js
im: deriveIm(bot, imRuntimeState)
// → null（未绑） 或
// {
//   bound: true,
//   source: 'dsh-im',
//   channel, imBotId,
//   targetCount: 2,
//   primaryTarget: 'p2p:ou_9f8e7d',
//   stale: false,
//   missingImBot: false,      // IM 侧该机器人已删
// }
```

**`bound` 是唯一的绑定判据**，客户端不自己推。

### 验收（扩 `test/snapshot.test.mjs` + 新增 `test/im-projection.test.mjs`）

| 用例 | 期望 |
|---|---|
| 正常投影 | `bots/*.json` 出现完整 `im` |
| `revision` 未变 | **不写盘**（用 mtime 或写次数断言） |
| 无写权 | 跳过，不抛错 |
| `im` 是垃圾对象（`{channel:"x"}`） | 读出时降级为 `null`，不连坐 |
| 快照 | `im.bound === true`、`targetCount` 正确、`stale` 正确 |
| **IM 侧机器人删了** | `missingImBot: true`，`bound` 仍为 `true`（绑定关系还在，只是目标坏了） |

```sh
cd plugins/dsh-vyra-agent-team && node --test test/im-projection.test.mjs test/snapshot.test.mjs test/bot-store.test.mjs
```

### 完成标志

- [ ] `bots/*.json` 的 `im` 有值且形状稳定
- [ ] 快照 `im.bound` 正确
- [ ] 三个现状 bug（D-1/D-2/D-4）关闭

---

## P0-4 · 面板：判据、耳机图标、消息分页、待认领

**目的**：把 P0-3 的数据显示出来。**核心是修 D-3**——那个读了服务端永不产出字段名的判据。

### 改哪里

| 文件 | 改动 |
|---|---|
| `lib/client/overview.js` | `:96` 改成 `bot?.im?.bound === true` |
| `lib/client/bot-card.js` | `:108-112` 图标 `title` 补 targetCount / stale |
| `lib/client/bot-first.js` | `:793` `imText` 用服务端派生值 |
| `lib/client/locales.js` | `bots.imBound`（保留 `{channel}`）、`bots.imNone`、**新增** `bots.imStale` / `bots.imTargets` |
| `lib/client/bot-manager.js` | Bot 抽屉新增"消息"分页 |
| `lib/client/index.js` / `lib/client/panel.js` | 概览顶部 IM 条 + 待认领入口 |
| `lib/constants.js` | 面板路由名新增 `bot/im` |

### 关键改动：判据

```diff
-// lib/client/overview.js:96
-      imBound: bot?.im?.bound === true || bot?.im?.configured === true,
+// 服务端派生，客户端不推。`configured` 这个名字服务端从来没产出过 ——
+// 读它等于读 undefined，于是图标恒不亮且没人报错（真机现象）。
+      imBound: bot?.im?.bound === true,
```

### 文案（两种语言都要）

```js
// lib/client/locales.js  zh
'bots.imBound':    '已绑定 {channel}',
'bots.imNone':     '未接 IM',
'bots.imStale':    '目标可能已失效',
'bots.imTargets':  '已绑定 {channel} · {n} 个对话',

// en
'bots.imBound':    'bound to {channel}',
'bots.imNone':     'no IM',
'bots.imStale':    'target may be stale',
'bots.imTargets':  'bound to {channel} · {n} conversation(s)',
```

`{channel}` / `{n}` 占位符必须逐字保留（现有 `bots.imBound` 已有 `{channel}`，改的时候别丢）。

### 验收

**必须改的现有断言**：`test/client-overview.test.mjs` 里那条断言 `imBound === false` 的用例——它现在钉的是 bug 行为。改成"服务端给 `im.bound: true` 时为 true"。

| 新用例 | 期望 |
|---|---|
| `bot.im = null` | `imBound: false`，不渲染图标 |
| `bot.im.bound = true` | `imBound: true`，渲染 `imchip on` |
| `bot.im.stale = true` | 渲染 `imchip stale`，title 含"失效" |
| **旧数据 `im: { channel: 'x' }`（没有 bound）** | `imBound: false`（不再误判为绑定） |
| Bot 抽屉"消息"分页 | 未绑定 → 展示说明；已绑定 → 展示 targets 表 |
| 待认领 0 条 | 不显示入口条 |

```sh
cd plugins/dsh-vyra-agent-team && npm run check:client && npm run build:client && node --test test/client-*.test.mjs
```

> `client.js` 是浏览器经典脚本（无打包器），改完 `lib/client/*` 必须 `build:client`，否则线上是旧代码。

### 完成标志

- [ ] 耳机图标在真绑定后亮起
- [ ] 旧数据不再误判
- [ ] `check:client` + `build:client` 通过
- [ ] 中英文案齐全，占位符未丢

---

## P0-5 · 发送：`sendToOwner` + `team_notify` 工具 + 限流

**目的**：把"发消息"从"模型背 `botId`/`targetId`"换成"代码按身份解析"。修 D-6。

### 改哪里

| 文件 | 改动 |
|---|---|
| `lib/bot/notify.js` | **新文件**：`sendToOwner(runtime, {botId, text, prefer})` + 限流 |
| `lib/tools/member.js` | 新增 `team_notify` 工具定义（**参数里没有 `botId`**） |
| `lib/tools/index.js` | `memberTools` 列表加 `team_notify` |
| `lib/duty.js` | `:157` 提示语改写 |
| `lib/constants.js` | `NOTIFY_MIN_INTERVAL_MS = 10 * 60 * 1000` |

### `sendToOwner`

```js
// lib/bot/notify.js
export async function sendToOwner(runtime, { botId, text, prefer = 'primary' }) {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, code: 'empty-text' }
  const bot = await runtime.readBot(botId).catch(() => null)
  const im = bot?.im
  if (im?.source !== 'dsh-im') return { ok: false, code: 'not-bound' }

  const dshIm = runtime.service('dshIm')          // 没有 IM 插件时 undefined
  if (typeof dshIm?.sendChecked !== 'function') return { ok: false, code: 'im-unavailable' }

  const target = pickTarget(im.targets, prefer)   // primary 优先，否则第一个非 stale
  if (!target) return { ok: false, code: 'no-target' }
  if (target.stale === true) return { ok: false, code: 'target-stale' }

  const limited = rateLimiter.check(botId)        // 同一 Bot 每 10 分钟至多一条
  if (!limited.ok) return { ok: false, code: 'rate-limited', retryAfterMs: limited.retryAfterMs }

  return dshIm.sendChecked(im.imBotId, target.targetId, text)
}
```

**关键**：`pickTarget` 只在这个 Bot **自己的** `im.targets` 里选。没有"回退到别的 Bot"，没有"回退到别的主对话"（I-6）。

### `team_notify` 工具（设计 §6.2 已定）

```js
// lib/tools/member.js
{
  name: 'team_notify',
  description: '给用户发一条消息（会发到这个 Bot 绑定的聊天软件里）。'
    + '发给谁由系统按你所属的 Bot 决定，你**不需要也不能**指定 botId/targetId。'
    + '只用于真正需要用户知道的事；不要为了"证明自己在跑"而发消息。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '要发的内容（纯文本）' },
    },
    required: ['text'],
    additionalProperties: false,     // ★ botId/targetId 进来会直接被 schema 拒绝
  },
  output: {
    schema: {
      type: 'object',
      properties: { ok: { type: 'boolean' }, code: { type: 'string' }, message: { type: 'string' } },
      required: ['ok'],
    },
    render: (value) => /* 与现有工具同风格的一句话 */,
  },
  async execute(args, agentCtx) {
    // ★ 身份从会话反推，不从参数取 —— 与 identity-section.js 同一个 ownerOf
    const sessionId = sessionIdOf(agentCtx)
    const owner = registry().ownerOf(sessionId)
    if (owner === undefined) return { ok: false, code: 'unknown-session' }
    return sendToOwner(rt, { botId: owner.botId, text: args.text })
  },
}
```

### `duty.js` 提示语

```diff
-    '需要让用户在他的聊天软件里收到时，用 dsh_im_send_message（botId / targetId 从 dsh_im_delivery_targets 取）。',
+    '需要让用户收到时，用 team_notify（只填 text）；**不要**自己取 botId/targetId。',
```

### 限流

```js
// 同一 Bot 每 10 分钟至多一条主动消息。按 Bot 限流，不按 target ——
// team_notify 没有 target 参数，限流键只能是 Bot（设计 §8.6）。
```

### 验收（新增 `test/notify.test.mjs` + `test/tools-notify.test.mjs`）

| 用例 | 期望 |
|---|---|
| 正常发送 | 调 `sendChecked(imBotId, targetId, text)` 一次 |
| IM 未安装 | `im-unavailable`，不抛错 |
| 未绑定 | `not-bound` |
| `im.targetMissing` | 返回失败，**不尝试发送** |
| 连续发两条 | 第二条 `rate-limited` |
| **`team_notify` 传 `botId`** | **schema 拒绝**（`additionalProperties: false`） |
| **Bob 的会话调 `team_notify`** | 发到 **Bob 的**主对话，不是 Lead 的 |
| `ownerOf` 答不出 | `unknown-session` |

```sh
cd plugins/dsh-vyra-agent-team && node --test test/notify.test.mjs test/tools-notify.test.mjs
```

### 完成标志

- [ ] `team_notify` 参数表里没有 `botId`
- [ ] 跨 Bot 身份错位的用例通过
- [ ] 限流生效
- [ ] D-6 关闭

---

## P0-6 · 兜底回归：没有 IM 时一切照旧

**目的**：证明 IM 是**增益不是前置**（设计 §9 降级矩阵最后一行）。

### 怎么做

**不写新功能，只做验证**。三条：

1. **临时禁用 dsh-im 插件**，跑团队侧全量测试：

```sh
cd plugins/dsh-vyra-agent-team && node --test test/*.test.mjs
```

必须全绿，且**与改动前逐字一致的用例数**（基线 96 个文件 / 当前 112 tests 在 3 个文件里，全量跑一次记录基线数）。

2. **真机冒烟**：起 DSH → 建团队 → 派活 → 看板刷新 → 群聊，全程不碰 IM。确认无报错、无"IM 不可用"的弹窗式噪音。

3. **装上 IM 但一个机器人都没配**：面板显示"IM 未配置机器人"（不是"未安装"），不阻塞任何操作。

### 验收

```sh
# 团队侧全量
cd plugins/dsh-vyra-agent-team && node --test test/*.test.mjs

# IM 侧全量
cd plugins/dsh-im && npm run verify
```

### 完成标志

- [ ] 无 IM 时团队侧全绿且用例数不低于基线
- [ ] 真机冒烟无异常
- [ ] 装了 IM 但没配机器人时降级正确

---

## 附录 A · 文件改动总表

| 插件 | 文件 | 阶段 | 性质 |
|---|---|---|---|
| dsh-im | `src/channels/shared/bot-workspace-store.mjs` | P0-0, P0-1 | 改 |
| dsh-im | `src/channels/shared/agent-revision.mjs` | P0-1 | **新增** |
| dsh-im | `plugin-src/host/delivery-service.mjs` | P0-1 | 改 |
| dsh-im | `plugin-src/host/delivery-rpc.mjs` | P0-1 | 改 |
| dsh-im | `plugin-src/host/index.mjs` | P0-1 | 改 |
| dsh-im | `scripts/verify-workspace-backup.mjs` | P0-0 | **新增** |
| dsh-im | `scripts/verify-agent-binding.mjs` | P0-1 | **新增** |
| dsh-im | `README.md` | P0-0 | 改 |
| agent-team | `lib/bot/registry.js` | P0-2 | 改 |
| agent-team | `lib/bot/im-bindings.js` | P0-2 | **新增** |
| agent-team | `lib/bot/im-projection.js` | P0-3 | **新增** |
| agent-team | `lib/bot/store.js` | P0-3 | 改 |
| agent-team | `lib/snapshot.js` | P0-3 | 改 |
| agent-team | `lib/web-routes.js` | P0-3 | 改 |
| agent-team | `lib/bot/notify.js` | P0-5 | **新增** |
| agent-team | `lib/tools/member.js` | P0-5 | 改 |
| agent-team | `lib/tools/index.js` | P0-5 | 改 |
| agent-team | `lib/duty.js` | P0-5 | 改 |
| agent-team | `lib/constants.js` | P0-2, P0-5 | 改 |
| agent-team | `index.js` | P0-2 | 改 |
| agent-team | `lib/client/overview.js` | P0-4 | 改 |
| agent-team | `lib/client/bot-card.js` | P0-4 | 改 |
| agent-team | `lib/client/bot-first.js` | P0-4 | 改 |
| agent-team | `lib/client/locales.js` | P0-4 | 改 |
| agent-team | `lib/client/bot-manager.js` | P0-4 | 改 |
| agent-team | `client.js` | P0-4 | **重新构建**（`build:client`） |

新增测试：`im-bindings.test.mjs`（P0-2）、`im-projection.test.mjs`（P0-3）、`notify.test.mjs` + `tools-notify.test.mjs`（P0-5）。

---

## 附录 B · 现有断言要动的地方

**这些是"会变红"的既有测试，必须一起改，否则 CI 会因为它钉住了旧 bug 而失败**：

| 文件 | 断言 | 现状 | 改成 |
|---|---|---|---|
| `test/client-overview.test.mjs` | `imBound === false` | 钉的是 bug（服务端无 `bound` 字段） | 服务端给 `im.bound: true` 时为 true |
| `test/snapshot.test.mjs` | `im` 字段形状 | 只断言 `{ channel }` | 断言派生字段全套 |

---

## 附录 C · 风险与回滚

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| `version: 6` 写入后降级丢 `agents` | 中（人会手贱回退） | 绑定表丢失 | P0-0 备份 + release note |
| 兜底扫描在大会话量下变慢 | 低 | 每 5 分钟一次卡顿 | 只扫已知团队会话（不是所有会话）；先上线观察 |
| 事件处理阻塞 IM 消息 | 低 | IM 消息延迟 | 处理必须同步且永不 await 网络（P0-2 纪律 1） |
| `team_notify` 被滥用刷屏 | 中 | 用户体验 | 10 分钟限流 + duty 提示语保留"不要证明自己在跑" |
| 子代理 `origin` 陷阱 | 低（当前不通） | 绑定链整体失效 | P0-2 测试里加一条：团队会话被 IM adopt 时给出可理解错误，见设计 §8.1 |

**每个阶段的回滚方式**：P0-1 之后回滚 = `git revert` 该阶段提交 + 恢复备份的 `workspace.json`；P0-2…P0-5 回滚 = `git revert` 即可（团队侧只读 IM，不写 IM 的数据）。

---

## 附录 D · 不做的事（与设计 §10 一致）

- 不做"IM 消息直接驱动团队派活"
- 不做双向多写
- 不做跨 profile 共享
- 不做群聊自动同步到 IM
- 不做移动端布局
- **不做** `agents` 表的编辑表单（那是 IM 设置页的活，P0 不碰 `plugin-src/client`）
