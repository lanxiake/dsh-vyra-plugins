# Agent 团队 × IM · 绑定设计

> 日期：2026-12-11 ｜ 状态：**设计定稿；决策已定（§11），实施见 P0 计划**
> 原型：[2026-12-11-agent-team-im-binding-prototype.html](../prototypes/2026-12-11-agent-team-im-binding-prototype.html) ｜ 评审说明：[同名 .md](../prototypes/2026-12-11-agent-team-im-binding-prototype.md)
> 实施计划：[2026-12-11-agent-team-im-binding-p0.md](../plans/2026-12-11-agent-team-im-binding-p0.md)
> 前置：[2026-12-02-bot-first-class-design.md](./2026-12-02-bot-first-class-design.md)（Bot 一等公民 / I-1…I-3b）
> 涉及插件：`plugins/dsh-vyra-agent-team`（团队侧）、`plugins/dsh-im`（IM 侧）

---

## 0. 一句话

**IM 侧 `botId` 是"机器人应用"，团队侧 `botId` 是"常驻身份"，两者不能靠 id 相等来认亲；绑定必须是一张显式的关系表，正本在 IM，团队只投影。**

现状是这条链**断在这一张表**：团队侧的 `bots/<botId>.json` 里静静躺着一个 `im: null` 字段（`lib/bot/store.js:84`），设计稿注释写着 `{ channel, target }`，但**全仓没有一处写入它**。于是面板上那个耳机图标永远不亮（`lib/client/overview.js:96` 的判据恒为 `false`），`duty.js:157` 只能交代成员"自己去 `dsh_im_delivery_targets` 里找 botId/targetId"。

---

## 1. 问题：两个同名不同义的 `botId`

| | agent-team `bots/<botId>.json` | dsh-im `botId` |
|---|---|---|
| 含义 | 一条**常驻身份**（名字 / 人设 / 能力目录 / 并发上限 / 前台会话） | 一个**已在 IM 平台配好的机器人应用**（飞书应用 / 微信扫码号 / Telegram Bot Token） |
| 存储 | `$DSH_HOME/agent-team/bots/<b_xxx>.json`，`state.lock` 单写者 | IM 的 workspace document（`CURRENT_DOCUMENT_VERSION = 5`），`workspace-store` 自管 |
| 谁创建 | 团队面板 / `team_*` 工具 | IM 设置页（扫码 / 填凭据） |
| 有没有渠道凭据 | 没有，也不该有 | 有，而且凭据是它存在的理由 |
| 数量关系 | 一支团队最多 4–8 个 | 同一台机器可以有 N 个，**一个团队 Bot 可以同时接多个 IM 机器人**，**一个 IM 机器人也可以服务多个团队 Bot**——但**同一个对话只能由一个绑定方接管** |

因此：

- **禁止** `imBotId = b_xxx` 这种"猜 id"的绑定。
- **禁止**两边各自维护一份对方的事实（必然分叉）。
- 允许的只有：一张显式的关系表 + 一个方向的投影。

### 1.1 现状盘点（哪些已经就绪，哪些是洞）

已经就绪、可以直接用的（全部核过源码，不是猜的）：

| 能力 | 位置 | 用途 |
|---|---|---|
| `ctx.provide('dshIm', …)` 服务，`contractVersion: 2` | `plugins/dsh-im/plugin-src/host/index.mjs:231` | 团队侧取到 IM 的发送 / 反查能力 |
| `ctx.emit('dsh-im/session-pre-bind' \| 'dsh-im/session-unbind', payload)` | `plugin-src/host/channels/shared/binding-events.mjs:40-76`，`production.mjs:103` | **原生 Cordis 事件总线**，团队侧 `ctx.on(...)` 直接订阅 |
| `describeConversation(sessionId)` / `describeConversationSync(sessionId)` | `plugin-src/host/delivery-service.mjs:520-560` | 反查"这条会话属于哪个 IM 对话/机器人" |
| `sendChecked(botId, targetId, text, opts)` | 同上 | 带校验的发送（团队侧唯一允许的发送入口） |
| `ownsBot(botId)` | `plugin-src/host/delivery-adapter.mjs:428` | 校验"这个 IM 机器人真的配好了" |
| 通道严格的 route 形状校验 | `delivery-adapter.mjs:82-160`（`exactKeys`） | 防止团队侧自造 route |

洞（本次要补的）：

| # | 洞 | 位置 | 现象 |
|---|---|---|---|
| D-1 | `bots/<botId>.json` 的 `im` 字段**从没被写过** | `lib/bot/store.js:84` | `im` 恒为 `null` |
| D-2 | 快照只投影 `{ channel }`，丢了 `imBotId` / `targets` | `lib/snapshot.js:601` | 面板无法显示"接到哪" |
| D-3 | 面板判据 `bot?.im?.bound === true \|\| bot?.im?.configured === true` 读的字段**服务端从没产生过** | `lib/client/overview.js:96` | 耳机图标永远不亮（`bot-card.js:111`） |
| D-4 | `assertBotShape` **完全不校验 `im`** | `lib/bot/store.js:104-130` | 任意垃圾都能写进去 |
| D-5 | IM 的 `botId` 在团队侧**无处可查** | `lib/bot/registry.js` 三层索引都没有 IM 维度 | `ownerOf` 答不出"这条 IM 会话是哪个 Bot"，身份段直接空 |
| D-6 | 成员发送只能"背参数" | `lib/duty.js:157` | 模型要自己记 `botId` / `targetId`，记错就发错人 |

---

## 2. 不变量（违反任何一条都是 bug）

沿用 `2026-12-02-bot-first-class-design.md` 的 I-1…I-3b，**只增不改**。新增三条：

| # | 不变量 | 为什么 | 怎么守 |
|---|---|---|---|
| **I-4** | **正本唯一**：绑定关系只允许由 IM 侧写入，团队侧只读 + 投影 | 两边都可写必然分叉，且无法判断谁对 | IM 侧 `agent.bind` / `agent.unbind` 是唯一写入口；团队侧 `bots/*.json` 的 `im` 是**投影缓存**，带 `source` 标记与 `revision` |
| **I-5** | **反查先行**：只有 `ownerOf(sessionId)` 答得出身份时才建立绑定 | 否则 IM 里每一条普通对话都会挂到某个 Bot 上（真机踩过：每个 Bot 都带一个 IM 图标） | 投影写入前必须 `ownerOf() !== undefined`；答不出就只记"待认领"不绑定 |
| **I-6** | **发送目标不可推导**：团队侧永远不能自己拼 route，只能用 IM 已存在的 `targetId` | `delivery-adapter.mjs` 的 `exactKeys` 按通道严格校验（飞书 `openId`/`chatId`、微信 `toUserId`…），拼错就是投递到错误的人 | 只能通过 `dshIm.sendChecked(imBotId, targetId, …)`；团队侧不持有 `route` |

并且 **I-3 在 IM 层必须原样成立**：`deliveryTargetOf()` **绝不允许**因为"这个会话有 IM 绑定"就回退。往已结算任务发消息落到私聊，是 `registry.js:15-16` 引的 DS-BOT `threads.js:217-218` 那条 `HARD INVARIANT`。

---

## 3. 数据模型

### 3.1 IM 侧：新增 `agents` 一档（正本）

`bot-workspace-store.mjs` 的 document 从 `version 5` 升到 `version 6`，新增顶层键 `agents`。只加字段、不删、写时保持向后可读——参照 `migrate.js` 的"只加字段"纪律。

#### 版本兼容：旧版能读，但**降级会静默丢 `agents`**

早先的稿子写的是"旧版读新文件会 `unsupported-version` 失败，所以升级不可逆"。**这个判断是错的**，已核源码更正：

`bot-workspace-store.mjs:318` 收的是一个**白名单**，不是"只认当前版本"：

```js
if (![1, DELIVERY_DOCUMENT_VERSION, SESSION_SYNC_DOCUMENT_VERSION, DS_BOT_DOCUMENT_VERSION, CURRENT_DOCUMENT_VERSION].includes(value.version))
  return invalidWorkspaceConfig('version', 'unsupported-version')
```

并且 `normalizeDocument` 对不认识的顶层字段**既不报错也不删除**（只有 `version === 1` 时的 `deliveryTargets` 有一条 `unexpected-field` 例外，见 `:368`）。所以真实后果是：

| 场景 | 实际发生什么 | 是否需要防 |
|---|---|---|
| 新版写 → 旧版读 | 旧版正常打开，只是**看不到** `agents` 段，其余配置照常 | 否 |
| 旧版改配置并保存 | **`agents` 段被静默丢掉**（旧版不知道它存在，写回时不带） | **是** |

**处置**：

1. **升级前备份** `workspace.json`（与现有 `writeStoredDocument` 的 `.tmp` + `rename` 原子写保持一致，备份落在同目录）。
2. 文档明确 **不支持回退到旧版 dsh-im**：回退一次，绑定表就没了。写进 release note，不写进代码注释——这是运维约束，不是运行时分支。
3. **不加**"降级检测"逻辑：检测本身需要旧版代码，而旧版已经不认识这个字段，做不了。承认这一点比写一个永远触发不了的保护更好。


```jsonc
// $DSH_HOME/integrations/dsh-im/workspace.json（形状示意，字段名与现有 deliveryTargets 同风格）
{
  "version": 6,
  "agents": {
    // ★ 键 = agent-team 的 Bot id，必须过 /^[A-Za-z0-9_-]{1,128}$/（同 botIdOf）
    "b_7f3a21c0": {
      "schemaVersion": 1,
      "channel": "feishu",                 // 必须命中已注册适配器（CHANNEL_PATTERN）
      "imBotId": "cli_a1b2c3",             // ★ 必须通过 ownsBot()，即 IM 侧真的配好了
      "targets": {
        // conversationKey → targetId（IM 侧已存在的投递目标）
        "p2p:ou_9f8e7d": "t_9f21",
        "group:oc_5a4b3c": "t_3c7d"
      },
      "primary": "p2p:ou_9f8e7d",          // 主动消息（日终回报 / 岗位自查）默认发这里
      "boundAt": 1765000000000,
      "updatedAt": 1765003600000
    }
  }
}
```

约束（全部在 IM 侧校验，团队侧不重复实现）：

| 字段 | 规则 | 违反时 |
|---|---|---|
| key | `/^[A-Za-z0-9_-]{1,128}$/` | `invalid-slug` |
| `channel` | `/^[a-z][a-z0-9-]{0,31}$/` 且已注册适配器 | `invalid-channel` |
| `imBotId` | `adapter.ownsBot(imBotId) === true` | `unknown-im-bot` |
| `targets[*]` | 必须已存在于 `adapter.listTargets(imBotId)`（`targetId` 形状 `/^[A-Za-z0-9._:@-]{1,128}$/`） | `unknown-target` |
| `targets` 的 key | 必须能被 `parseConversationKey(key, { channel })` 解析出 `chatType` | `invalid-conversation-key` |
| `primary` | 必须是 `targets` 里已有的 key，否则置 `null` | 静默降级，不报错 |

### 3.2 团队侧：`bots/<botId>.json` 的 `im` 定型（投影）

字段形状在今天之前**从没被定义过**（`snapshot.js:601` 只读 `channel`，`overview.js:96` 读 `bound`/`configured`——三个名字互相不认识）。现在定型：

```jsonc
{
  "id": "b_7f3a21c0",
  "name": "lead",
  // …其余字段不变…
  "im": {
    "schemaVersion": 1,
    "source": "dsh-im",                       // ★ 谁是正本。不是 'dsh-im' 的值一律当"未知来源"，只读展示、不参与发送
    "revision": "sha256:9f1e…",               // ★ 整条 Bot 一个指纹（见下），不是每条 target 一个
    "channel": "feishu",
    "imBotId": "cli_a1b2c3",
    "targets": [
      { "conversationKey": "p2p:ou_9f8e7d", "targetId": "t_9f21", "primary": true },
      { "conversationKey": "group:oc_5a4b3c", "targetId": "t_3c7d", "primary": false }
    ],
    "boundAt": 1765000000000,
    "syncedAt": 1765003600000
  }
}
```

为什么 `targets` 是数组不是对象：`snapshot.js` 是 1 Hz 热路径，数组能直接 `.length` 出"接到几个对话"，对象要遍历；而且数组在 JSON 序列化后的差异更稳定，适合做 `revision` 摘要。

#### `revision` 的粒度：**整条 Bot 一个指纹**（已定）

`revision` 回答一个问题："我这份投影还新不新鲜？" IM 侧算出指纹，团队侧存副本时记下同一个指纹；两者不一致说明有人在 IM 侧动过，重新拉一次。

| 方案 | 指纹数量 | 改动一个对话时 | 复杂度 |
|---|---|---|---|
| **A（选定）** | 每条 Bot 一个，覆盖 `channel` + `imBotId` + 全部 `targets` + `primary` | 整条重新拉 | 一次比较 |
| B（否决） | 每条 target 一个 | 只重拉变化的那条 | 逐条比较，多一层版本号 |

选 A 的理由：**一个 Bot 接的对话是个位数（1–3 个，最多十几个群），不会到几百**。为了省"重拉 2 条而不是 3 条"的功夫引入逐条指纹，是拿真实的复杂度换想象中的性能。真出现"一个 Bot 接了几十个群"再拆不迟——那时 `targets` 本身也要分页了，拆指纹是那时顺带的事。

计算方式（IM 侧唯一实现，团队侧只比较不重算）：

```js
// canonical：字段顺序固定、targets 按 conversationKey 排序后再序列化
revision = 'sha256:' + sha256(JSON.stringify({
  channel, imBotId,
  targets: targets.slice().sort((a, b) => a.conversationKey.localeCompare(b.conversationKey)),
  primary,
}))
```

**必须排序**：`agents` 表里 `targets` 是个对象，`Object.entries` 的顺序跟着写入历史走；不排序的话，同样的绑定关系会因为"先加的哪个"算出不同指纹，投影会被无端判定为过期，每秒重拉一次。

`assertBotShape` 新增校验（D-4）：`im` 必须是 `null` 或满足上面形状的对象；`source` 不在允许集合里时**降级为 `null`**而不是抛错（老数据不连坐，与 `listBots` 的"坏文件不连坐"同一纪律）。

---

## 4. 反查链路：`registry` 的第四层

### 4.1 两个问句，答案仍然可以相反

`registry.js` 现有的纪律是"身份照答、投递绝不回退"。加 IM 层时**必须**保持这个不对称：

| 问题 | 方法 | 有 IM 绑定的会话 |
|---|---|---|
| "这条会话是谁在跑？" | `ownerOf(sessionId)` | **照答**，且额外带 `viaIm: { channel, imBotId, conversationKey }` |
| "往哪个会话投递？" | `deliveryTargetOf(address)` | **绝不因为 IM 绑定而回退**；IM 会话本身**不是**团队内投递目标 |

新增第四层 `imOwners: sessionId → { channel, imBotId, conversationKey }`，来源两处（缺一不可）：

1. **事件**：`dsh-im/session-pre-bind` / `session-unbind` 实时维护（同步、无 await）。
2. **扫描兜底**：插件启动 + 每 N 分钟（默认 5）调一次 `dshIm.describeConversationSync` 对**已知的** Bot 会话反查一遍。

为什么必须有第 2 条：`binding-events.mjs:40-46` 明确写了 **"A subscriber that throws must not break the message being handled, so every announce swallows its own failure"**——反过来说，**IM 不保证团队侧收到事件**（插件加载顺序、渠道没连上、团队插件晚加载都会漏）。只靠事件，绑定会静默消失。

### 4.2 `ownerOf` 的优先级（不得改变现有语义）

```
taskOwners（任务会话）                               ← 不动
  └ chatOwners（前台会话）
      └ imOwners（IM 绑定会话，新增）                ← 新增的一层
          └ pastOwners（搬家前旧会话）
              └ undefined
```

**为什么要放在 `chatOwners` 之后、`pastOwners` 之前**：IM 对话绑定的往往是 Bot 的**当前前台会话**，那时 `chatOwners` 已经答得出来，不需要 IM 层。IM 层真正要兜的是"前台会话换了、IM 还指向旧的那条"——这个场景里 `pastOwners` 也可能命中，但 `pastOwners` 不知道 `conversationKey`，所以 IM 层要排在它**前面**才能补上"从哪个 IM 对话来的"。

---

## 5. 绑定生命周期

```
                ┌──────────────── 用户在 IM 里首次给机器人发消息 ────────────────┐
                ▼                                                            │
      IM 创建/复用 Harness 会话 ──► setSession(key, sessionId)                │
                │                                                            │
                ├─► ctx.emit('dsh-im/session-pre-bind', {channel,botId,botName,│
                │              sessionId, conversationKey, chatType, chatId})  │
                ▼                                                            │
  团队侧 onImBind(p):                                                        │
      1. owner = registry.ownerOf(p.sessionId)                               │
      2. owner === undefined ? 记入 imPending（不绑定，I-5） ─────────────────┘
         : 继续
      3. 查 IM 侧 agents[owner.botId]：
         a. 不存在 → 需要用户确认才建（见 §5.2），默认进"待认领"
         b. 存在且 channel/imBotId 一致 → 把 conversationKey→targetId 补进 targets
         c. 存在但 channel/imBotId 不同 → 拒绝，记 conflict（见 §5.3）
      4. 投影：写 bots/<botId>.json 的 im（带 revision）
      5. 广播 agent-team/im-changed（面板 1 Hz 快照下一拍就能看到）
```

### 5.1 四类事件的处理

| 事件 | 处理 | 关键点 |
|---|---|---|
| `session-pre-bind` | 见上图 | 同步发出，团队侧处理必须**非阻塞**（不 await 任何网络） |
| `session-unbind` | 从 `imOwners` 删这条会话；若 `bots/*.json` 的这个 `conversationKey→targetId` 没有别的会话在用，**保留 target 但标 `stale: true`** | 解绑不代表身份消失（IM 文档原话），删 target 会让下次绑回来又要重配 |
| 用户手动 `agent.bind` | 整条覆盖 | 用户动作优先级最高，覆盖自动发现 |
| 兜底扫描 | 对已知 Bot 会话调 `describeConversationSync` | 只**补**不删：不因为一次扫描没答出来就清空绑定 |

### 5.2 自动建的边界：默认不自动建

`session-pre-bind` 只证明"这条会话被 IM 绑定了"，不证明"用户希望这个 Bot 接这个 IM 机器人"。自动建会让"用户在 IM 里随便说了句话"变成"这个 Bot 从此有了一个 IM 入口"——**副作用太大，默认不建**。

默认策略（**待评审确认的唯一产品判断**）：

| 场景 | 默认 | 理由 |
|---|---|---|
| 团队 Lead 的 Bot，IM Bot 已配置但 `agents` 里没有这条 | **静默建立（`auto`）** | Lead 是用户主动建的第一个身份，绑定它符合直觉；且不绑定就没人能收到消息 |
| 非 Lead 的成员 Bot | **进待认领列表，不建** | 用户可能只想让 Lead 接 IM |
| 用户在 IM 侧显式执行 `/bind <Bot名>` | 强制建 | 明确意图 |

`/bind` 命令的实现落在 IM 侧（`src/channels/shared/`），需要新增 i18n 词条（见 §8.2）。

### 5.3 冲突：同一条会话被两个 IM 机器人绑定

`registry` 的 `imOwners` 是 `sessionId → 一个`。若两次 pre-bind 给出不同 `imBotId`，规则：

1. **后到的赢**（IM 的 `sessionFor` 本来就是"最后一次写入生效"，团队侧不擅自发明第三套语义）。
2. 被挤掉的那条记一条 `imConflict` 日志（`events/<teamId>.jsonl`），并在面板 Bot 卡的悬停文案里给一句提示，但不阻断。
3. **绝不**把同一个 `conversationKey` 同时挂在两个 Bot 上——`agents` 表以 `botId` 为键，天然不会重复，这一点由数据结构保证。

---

## 6. 发送：唯一入口 `dshIm.sendChecked`

### 6.1 为什么要换掉现在的"背参数"

`duty.js:157` 现在写的是：

> 需要让用户在他的聊天软件里收到时，用 `dsh_im_send_message`（botId / targetId 从 `dsh_im_delivery_targets` 取）。

这句话把"这个 Bot 接到哪"这件**确定性事实**交给了模型去回忆。模型记错 `targetId` 的后果是**消息发到别人那里**，而且是用户看不见的（发出去就是发出去了）。

### 6.2 两层入口：内部函数 + 一个受限工具（已定）

发送拆成两层，**两者都只有一个决定论的目标**：

| 层 | 谁用 | 能否指定目标 | 用途 |
|---|---|---|---|
| `sendToOwner(runtime, {botId, text, prefer})` | 代码（duty 定时器、任务结算） | 传 `botId`，由代码反查绑定 | 内部链路 |
| **`team_notify` 工具** | 模型 | **不能**——它连 `botId` 参数都没有 | 模型想主动通知用户时 |

```js
// 语义示意，不是最终代码
async function sendToOwner(runtime, { botId, text, prefer = 'primary' }) {
  const bot = await runtime.readBot(botId)
  const im = bot?.im
  if (im?.source !== 'dsh-im') return { ok: false, code: 'not-bound' }
  const dshIm = runtime.service('dshIm')          // 没有 IM 插件时 undefined，不报错
  if (typeof dshIm?.sendChecked !== 'function') return { ok: false, code: 'im-unavailable' }
  const target = pickTarget(im.targets, prefer)   // primary 优先，否则第一个非 stale
  if (!target) return { ok: false, code: 'no-target' }
  return dshIm.sendChecked(im.imBotId, target.targetId, text)
}
```

#### 为什么做成工具（而不是只留内部函数）

只留内部函数的话，模型**只能在**结算、定时自查这些既定时刻通知用户；对话中途想说"活干完了"就没有手段。这个能力缺口在真实使用中一定会被要求补上（"让某个成员主动发一条"）。

#### 为什么必须限制成"只能发给自己"

`team_notify` 的**参数表里没有 `botId`**：

```jsonc
// team_notify 的入参只有这些
{ "text": "活干完了，3 个测试全绿" }
```

目标由**调用者身份**推出来，不是参数传进来的：

```
会话 id → registry.ownerOf(sessionId) → botId → bots/<botId>.json.im → 主对话
```

这条路径与身份段（`identity-section.js`）用的是同一个 `ownerOf`，所以"模型以为自己是 Bob、实际是 Lead"这类错位在这里无处发生——它发出去的消息永远属于**真正拥有这条会话的 Bot**。

三条硬约束：

1. **无 `botId` / `targetId` 参数**。想给"别人的 Bot"发消息，`team_notify` 做不到——这是它与裸调 `dsh_im_send_message` 的本质区别。
2. **未绑定或 stale 时明确失败**：返回 `not-bound` / `unknown-im-bot`，并告诉模型"这个 Bot 没接 IM"，**不回退到任何其它 Bot 的对话**（I-6）。
3. **默认限流**：同一 Bot 默认每 10 分钟至多一条主动消息（可配置）。IM 绑定会降低发送成本，进而放大刷屏风险——见 §8.6。

`duty.js` 的提示语改成：

> 需要让用户收到时，用 `team_notify`；**不要**自己取 `botId`/`targetId`，也不要直接调 `dsh_im_send_message`。

模型只需要说"要通知用户"，绑定关系由代码解析。

### 6.3 该改口的地方还有哪些

`team_update` 的任务结算回报、`duty` 的岗位自查、未来的定时任务——**凡是要落到"用户能看见的地方"的，都必须经过 `sendToOwner`**。群聊（`bot-first.js` 的面板群聊）**不**自动同步到 IM：那是两个不同的人类群体，自动同步会把团队的内部过程泄漏给外部群。

模型手上的 `dsh_im_send_message` **保留**（它在 IM 插件里，团队侧无权摘掉），但团队协议与 duty 提示语都不再引导它使用——那条路要求模型自己掌握 `targetId`，是 §6.1 描述的误发根源。团队内的正确姿势只有 `team_notify`。

---

## 7. 面板改动

| 位置 | 现状 | 改成 |
|---|---|---|
| `lib/client/overview.js:96` | `bot?.im?.bound === true \|\| bot?.im?.configured === true`（服务端从没产出过这两个字段） | 读服务端统一算好的 `im.bound`（`snapshot` 里派生，客户端不算） |
| `lib/snapshot.js:601` | `{ channel }` | `{ bound, channel, imBotId, targetCount, primaryTarget, stale, source }` |
| `lib/client/bot-card.js:108-112` | 耳机图标 `title` 只有 `{channel}` | 悬停出"已绑定 飞书 · 3 个对话 · 主对话 p2p:ou_9f…"；`stale` 时图标降饱和 + 文案"目标可能已失效" |
| Bot 编辑抽屉 | 无 IM 段 | 新增"消息"分页：显示 IM 侧绑定的全部 target，可设 `primary`，可点"重新同步"（触发一次兜底扫描） |
| 概览顶部 | 无 | 一个轻量条："IM：飞书 2 个 Bot 已接 · 1 个待认领"，点开进待认领列表 |

**面板不许自己推"是否绑定"**：D-3 就是这么来的——客户端读了一个服务端永远不会产出的字段名，结果恒 `false`，而且没人报错。绑定判据一律由 `snapshot` 派生。

---

## 8. 注意事项（逐条都有对应的代码位置）

### 8.1 三个子代理陷阱（`session-subagent-unsupported`）

`plugins/dsh-im/plugin-src/host/modern-harness-api.mjs:370-372` 与 `src/channels/shared/harness-session-binding.mjs:81-88` 都拒绝 `origin !== undefined` 的会话：

> `throw adoptionError('session-subagent-unsupported', 'Only ordinary Sessions can be adopted')`

而团队侧的成员/任务会话恰恰是 `agents.create()` 出来的（`lib/members/materialize.js:1008`、`lib/bot/spawn.js`）。**目前这条路是通的**，因为绑定只传 `sessionId`，不传创建方式；IM 采用会话时看到的是会话头 `origin === undefined`。但这是一个**紧耦合的隐含前提**，必须写进文档并加一条测试：一旦宿主给 `agents.create` 的会话打上 `origin`，IM 会把它们全部当子代理拒绝，绑定链**整体失效**。降级方案：IM 侧识别"团队会话 id 前缀 `agent-team-task-`"（`spawn.js:38`，注释明写"改它会让已经存在的会话失去身份，不要改"）并给出可理解的错误，而不是笼统的 subagent 拒绝。

### 8.2 i18n 是硬门禁

`plugins/dsh-im/src/channels/shared/AGENTS.md` 规定：host 侧中文串是字典 key，**逐字节一致**，每个 `i18n-<lang>/` 子模块与合并模块都要加，否则 `test/channels/shared/i18n-coverage.test.mjs` 直接失败。

本次要新增的串（必须一次加齐 zh / en / ru）：

- `/bind` 命令的用法与回执、`/bind` 失败原因（`unknown-bot` / `unknown-target` / `im-not-configured`）
- 「已绑定 / 待认领 / 目标可能已失效」

团队侧面板走 `lib/client/locales.js`，现有三条要改：`bots.imBound`（`{channel}` 占位符必须逐字保留）、`bots.imNone`、新增 `bots.imStale`。

### 8.3 存储并发与写权

- IM 的 `workspace-store` 与团队的 `state.lock` 是两套。**只有 IM 侧写 `agents`**，团队侧写 `bots/*.json` 的 `im` 投影时必须先确认持有写权（`lib/state/lock.js`），否则多窗口下会互相覆盖（`store.js:236` 已有"本窗口没有写权，拒绝写 Bot"的先例）。
- `revision` 的作用是让"过期投影"可被检测：团队侧扫描时若 `revision` 与 IM 侧算出的不一致，直接以 IM 为准覆盖，不做三路合并。

### 8.4 会话 id 会变，所以绑定必须按 `conversationKey` 存

团队侧的会话 id 是 `agent-team-task-<taskId>-<hash>`（`spawn.js:68`），会随任务重建；IM 侧的会话会随 compaction / `/new` 搬家（`harness-session-binding.mjs` 里已经处理了 `archived` 与 `workspace ambiguous`）。**绑定表的持久键只能是 `conversationKey`**，`sessionId` 只是运行期索引。这条搞错，一次 `/new` 就把绑定全部冲掉。

### 8.5 可选依赖，IM 不在时零副作用

团队侧**不得**把 `dsh-im` 写进 `peerDependencies` 或 `cordis.patch.yml` 的 `inject`。一律 `ctx.get('dshIm')` 惰性取（`index.js:338` 已有 `serviceOf` 这个模式），取不到就：

- `sendToOwner` 返回 `im-unavailable`，`duty.js` 的提示语退回"没有 IM 可用"；
- 事件订阅跳过（`ctx.on` 对不存在的事件名是安全的，但投影写盘要跳过）；
- 面板 IM 段显示"未安装 dsh-im"。

### 8.6 通知类消息的节制

`duty.js:158` 那句"只用于真正需要人在外部软件里知道的事；不要为了『证明自己在跑』而发消息"必须保留。IM 绑定会**降低**发送成本，进而**放大**刷屏风险，所以 §6 的入口要带默认限流：**同一 Bot 每 10 分钟至多一条主动消息**（按 Bot 限流，不按 target——`team_notify` 没有 target 参数，限流键只能是 Bot）。

---

## 9. 降级矩阵

| IM 插件 | IM 已配置机器人 | 有 `agents` 条目 | 团队侧行为 |
|---|---|---|---|
| 未安装 | — | — | 面板显示"未安装 dsh-im"；`sendToOwner` → `im-unavailable`；其余功能完全不变 |
| 已装 | 否 | — | 面板"IM 未配置机器人"；不给绑定入口 |
| 已装 | 是 | 否 | 执行 §5.2 默认策略；Lead 自动接，成员进待认领 |
| 已装 | 是 | 是，但 `ownsBot` 失败 | 投影标 `stale`，发送前返回 `unknown-im-bot`，面板提示"IM 侧该机器人已删除" |
| 已装 | 是 | 是，正常 | 全功能 |

**任何一行都不允许让团队功能本身不可用**——IM 是增益，不是前置。

---

## 10. 非目标

- **不做**"IM 消息直接驱动团队派活"（用户在微信里说一句话 → 团队自动拆任务）。那是另一个产品决策，且和 I-1（任务会话不占前台会话）冲突面很大。
- **不做**双向多写：不会出现"团队改 target → IM 跟着变"。
- **不做**跨 profile：`agents` 表在单个 profile 的 IM document 里，不共享。
- **不做**群聊自动同步（见 §6.3 末）。
- **不做**移动端布局。

---

## 11. 已定决策（评审记录）

四个待评审问题已于 2026-12-11 拍板。保留"当时在纠结什么"，是为了将来有人想推翻时能看见代价。

| # | 问题 | 结论 | 理由 | 若推翻会付什么代价 |
|---|---|---|---|---|
| 1 | 自动建策略：Lead 自动接，还是全部进待认领？ | **Lead 自动接 + 成员进待认领** | 不自动接的话，第一次用会觉得"明明配好了却没生效"；而成员 Bot 全自动接又会让"用户在 IM 里随便说句话"就给每个成员开一个外部入口 | 改动只在 §5.2 的一张表；数据结构不变 |
| 2 | document `version 6` 的不可逆 | **伪问题，已更正**（见 §3.1）：旧版能读、只是看不到 `agents`，但**降级保存会静默丢掉它** | 原判断基于误读 `bot-workspace-store.mjs:318`——它收的是白名单不是单值 | 无。只需在 release note 写"不支持回退" |
| 3 | `revision` 粒度：整条 Bot 还是每条 target？ | **整条 Bot 一个指纹**（见 §3.2） | 一个 Bot 只接个位数对话，省下的重拉量抵不上逐条版本号的复杂度 | 改成逐条 = `targets[*]` 加 `revision` 字段 + 比较逻辑；触发条件会变，但缓存形状兼容 |
| 4 | `team_notify` 做成对外工具还是内部函数？ | **做成工具，但参数表里没有 `botId`**（见 §6.2） | 只留内部函数会让模型在对话中途没有通知手段；而带 `botId` 参数的工具又等于把 §6.1 的误发风险原样搬回来 | 收回成本低（删工具即可），但已经写进模型习惯的提示语要跟着回滚 |

---

## 12. 实施顺序

决策已定（§11），按此顺序做。

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P0-0** | 升级前置：`workspace.json` 写入前备份到同目录；release note 写明"不支持回退到旧版 dsh-im" | 手工：改配置一次，确认备份文件生成；回退场景写进文档而非代码 |
| **P0-1** | IM 侧 `agents` 表 + `agent.bind`/`agent.unbind`/`agent.list` RPC + `ownsBot`/`listTargets` 校验 + **`revision` 计算（targets 先排序）** | 单测：非法 channel / 未知 imBotId / 未知 target / 重复绑定 / 解绑；**同样内容不同插入顺序算出同一 revision** |
| **P0-2** | 团队侧 `imOwners` 第四层 + 两个事件订阅 + 兜底扫描 + `ownerOf` 带 `viaIm` | 单测：I-3 不回退、I-5 未认领不绑、事件丢失后扫描能补上 |
| **P0-3** | `bots/*.json` 的 `im` 投影 + `assertBotShape` + `snapshot` 派生字段 | 单测：坏 `im` 降级为 `null` 不连坐、`revision` 不一致时覆盖 |
| **P0-4** | 面板：判据换成服务端派生、耳机图标文案、Bot 抽屉"消息"分页、待认领入口 | `test/client-overview.test.mjs` 里那条"`imBound === false`"断言要改；新增 stale 用例 |
| **P0-5** | `sendToOwner` + **`team_notify` 工具（无 `botId` 参数，身份由 `ownerOf` 推出）** + 限流 + `duty.js` 提示语改写 | 单测：IM 未装时 `im-unavailable`；连续发送被限流；**跨 Bot 身份错位时仍只发给真实 owner**；未绑定返回 `not-bound` 不回退 |
| **P0-6** | 兜底回归：IM 未安装时全部老测试必须原样绿 | `npm run test`（团队侧） + dsh-im 的 `npm run verify` |

---

## 附：事实索引（全部逐行核过）

| 事实 | 位置 |
|---|---|
| 团队侧 `im` 字段存在但从未写入 | `plugins/dsh-vyra-agent-team/lib/bot/store.js:84` |
| `assertBotShape` 不校验 `im` | `lib/bot/store.js:104-130` |
| 快照只投影 `{ channel }` | `lib/snapshot.js:601` |
| 面板判据读不存在的字段 | `lib/client/overview.js:96` |
| 耳机图标 | `lib/client/bot-card.js:108-112` |
| duty 让模型自己背 botId/targetId | `lib/duty.js:157` |
| `ownerOf` / `deliveryTargetOf` 的不对称纪律 | `lib/bot/registry.js:5-27, 156-214` |
| 任务会话 id 格式与"不要改"警告 | `lib/bot/spawn.js:37-76` |
| 身份段每轮现算、拿不到返回空串 | `lib/bot/identity-section.js:6-21, 56-65` |
| 成员会话由 `agents.create` 建 | `lib/members/materialize.js:1008` |
| `ctx.get` 惰性取服务的既有模式 | `index.js:338` |
| IM 服务 `contractVersion: 2` | `plugins/dsh-im/plugin-src/host/index.mjs:231` |
| 绑定事件 swallow 订阅方异常 | `plugin-src/host/channels/shared/binding-events.mjs:38-46` |
| 事件经 `ctx.emit` 发出 | `plugin-src/host/channels/shared/production.mjs:103` |
| subagent 会话不允许被采用 | `plugin-src/host/modern-harness-api.mjs:370-372`、`src/channels/shared/harness-session-binding.mjs:81-88` |
| `ownsBot` | `plugin-src/host/delivery-adapter.mjs:428` |
| 通道 route 严格 `exactKeys` | `plugin-src/host/delivery-adapter.mjs:82-160` |
| `targetId` / `channel` 形状正则 | `plugin-src/host/delivery-service.mjs:11-12, 102-115` |
| IM document 版本与不可逆拒绝 | `src/channels/shared/bot-workspace-store.mjs:55, 318` |
| conversationKey 实例（微信 `p2p:<id>`、飞书 `group:<chatId>` / `:thread:<id>`） | `src/channels/weixin/weixin-bridge.mjs:123-125`、`src/channels/feishu/message-utils.mjs`（`conversationKey`） |
| i18n 硬门禁 | `plugins/dsh-im/src/channels/shared/AGENTS.md` |
