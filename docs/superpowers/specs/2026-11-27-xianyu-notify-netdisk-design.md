# 闲鱼自动客服：通知、网盘发货、数据持久化与自助补偿设计

- 日期：2026-11-27
- 状态：已获批准，待写实施计划
- 目标插件：`plugins/vyra-xianyu-delivery`（包名 `dsh-vyra-xianyu-delivery`）
- 相关文档：`docs/xianyu-auto-delivery-design.md`（初版设计）

## 1. 背景与目标

2026-11-27 03:26，一笔 ¥1.99 订单在生成型卡券下产出占位文案并被当作「已发货」交付给买家：

```
链接：暂无法生成（分享链接生成工具未就绪，稍后补发）
提取码：无
有效期 7 天，过期联系我补。
```

根因（详见实施计划的风险表）：

1. 生成型卡券没有绑定网盘路径，只能让 Agent 临场猜，且 LLM 输出没有任何校验闸门。
2. 内置 `quarkclouddrive` 技能写的 CLI（`quark share`）与本机真实工具（`quark-drive.cjs`）不一致，Agent 只能到处找命令。
3. 失败没有通知卖家的链路，失败和成功一样只落一个库里状态，没人知道。
4. 消息去重、会话水位全在内存，重启/重连后历史消息被跳过。
5. 扫码登录后没有重连 IM，旧连接失效后长期不可用。

本次要达成的目标：

- **卖家可感知**：任何异常订单通过 IM 机器人推送到卖家本人，不静默失败。
- **发货内容可控**：每个商品的发货文件在网盘的位置是配置项，配置时即可测试，发货时不经过大模型。
- **数据可追溯**：订单、消息、生成的链接、失败与人工处理全部持久化在本地 SQLite。
- **登录后自愈**：扫码成功立即补扫未读会话与待发货订单。
- **售后闭环**：交易成功后自动好评并邀请买家好评（受平台能力与风控约束）。

非目标（明确不做）：

- 不做滑块破解、设备指纹伪造、账号矩阵。
- 不支持从聊天列表直接进入、没有商品上下文的会话自动回复（闲鱼 IM 协议限制，维持现状并如实告知）。
- 本次只接入夸克网盘；百度网盘保留「未接入」占位。
- 不做多实例水平扩展（仍假设单进程）。

## 2. 已确定的决策

| # | 决策 | 结论 | 原因 |
|---|---|---|---|
| D1 | 通知事件范围 | 发货失败类、待人工、登录失效默认开启；每日汇总、测试通知默认关闭 | 只推需要人动手的事，避免噪音 |
| D2 | 通知节流 | 同一事件 10 分钟合并一条；每日汇总固定 1 条 | 一单失败不刷屏 |
| D3 | 消息镜像保留期 | 30 天，自动清理；面板只回放 30 天内 | 控制库体积 |
| D4 | 链接策略 | 默认「复用链接」；「每单新链接」作为单商品可选项 | `weflow.zip` 约 260MB，每单新链接会因买家逐个转存而撑爆网盘 |
| D5 | 授权方式 | 夸克优先，面板内粘贴授权码；百度留占位 | 夸克 CLI 本身走授权码/token，不产二维码 |
| D6 | 通知出口选择 | 在闲鱼插件「通知」页直接列出 dsh-im 已绑定的 bot 与其目标 | 用户要求「在闲鱼页面获取设置选择 dsh-im 中已经绑定了的 bot」 |
| D7 | 好评能力 | 先只读探测，再决定做「自动好评 + 邀请」/「仅邀请」/「仅提醒」 | 平台接口能力未验证，不能承诺 |
| D8 | 发货商品 | `1095350203107` 对应 `开源项目资源/产品/wechat/weflow.zip`（含教程 + 安装包 + 图文教程） | 用户确认 |
| D9 | 其它在售商品 | 暂不配置网盘路径，不自动发货 | 用户选择「暂时不用管」 |

## 3. 总体架构

```
                     ┌──────────────────────────────────────────┐
买家消息 / 订单推送   │  dsh-vyra-xianyu-delivery (host)         │
        │            │                                          │
        ▼            │  pollChats / im.onEvent                  │
  worker.py serve ──▶│    └▶ handleConversation                 │
  (常驻 IM 通道)      │         ├▶ dispatcher.reconcile ────────┐│
                     │         └▶ ai.reply (客服 Agent)       ││
                     │                                        ││
                     │  dispatch.js                           ││
                     │    ├▶ store.matchCard                  ││
                     │    ├▶ linkProvider (确定性脚本层) ◀─────┘│
                     │    ├▶ validate.js 内容闸门              │
                     │    ├▶ im.sendRich                       │
                     │    └▶ notify.js ──▶ dsh-im 出口 ──▶ 卖家 │
                     │                                          │
                     │  store (node:sqlite)                     │
                     └──────────────────────────────────────────┘
```

分层职责：

- `lib/db.js`：唯一持久化入口，负责表结构与迁移。
- `lib/link.js`（新）：链接策略与生成，只调用 `lib/netdisk/*` 脚本层，不经过 LLM。
- `lib/netdisk/`（新）：网盘供应商适配器（`quark.js`、`baidu.js` 占位），封装脚本调用与凭证检测。
- `lib/validate.js`（新）：发货内容与链接的硬校验，纯函数，可单测。
- `lib/notify.js`（新）：事件 → 规则 → 出口 → 日志。
- `lib/dispatch.js`：发货状态机，失败一律 `blocked`/`pending_tasks`，不假完成。
- `lib/review.js`（新，视探测结果而定）：交易成功后的好评与邀请。
- `client.js`：新增「网盘」「通知」「待人工」三个页面与商品路径配置。

## 4. 数据模型

全部落在 `~/.dsh/xianyu-delivery/data.sqlite`。迁移原则：只增表、只加列，不重建、不删数据；迁移失败则拒绝启动，不带半迁移库运行。

### 4.1 保留表

`cards`、`orders`、`items`、`customer_services`、`deliveries`、`settings`。

### 4.2 新增表

```sql
-- 会话消息镜像：面板回放、断线补扫、重启后仍可恢复上下文
CREATE TABLE IF NOT EXISTS chat_messages (
  cid          TEXT NOT NULL,
  message_id   TEXT NOT NULL,
  account_id   TEXT NOT NULL DEFAULT '',
  send_user_id TEXT NOT NULL DEFAULT '',
  send_user_name TEXT NOT NULL DEFAULT '',
  content_type INTEGER NOT NULL DEFAULT 0,
  text         TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL DEFAULT 0,
  raw          TEXT NOT NULL DEFAULT '',      -- 原始 JSON，供卡片渲染
  stored_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (cid, message_id)
);
CREATE INDEX IF NOT EXISTS ix_chat_messages_time ON chat_messages(created_at);

-- 已处理事件：替换内存 handledMsg / lastChatTs / handledOrders
CREATE TABLE IF NOT EXISTS handled_events (
  kind       TEXT NOT NULL,                   -- 'message' | 'order'
  ref        TEXT NOT NULL,                   -- message_id 或 order_no
  cid        TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL DEFAULT '',        -- replied / skip-self / delivered / ...
  handled_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (kind, ref)
);

-- 会话水位：轮询基线与「最近处理过的订单」
CREATE TABLE IF NOT EXISTS chat_state (
  cid              TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL DEFAULT '',
  last_ts          INTEGER NOT NULL DEFAULT 0,
  last_order_no    TEXT NOT NULL DEFAULT '',
  last_message_id  TEXT NOT NULL DEFAULT '',
  updated_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 待人工队列
CREATE TABLE IF NOT EXISTS pending_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL,                   -- generate_failed / send_failed / resend / suspicious / refund
  order_no   TEXT NOT NULL DEFAULT '',
  item_id    TEXT NOT NULL DEFAULT '',
  buyer_nick TEXT NOT NULL DEFAULT '',
  detail     TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'open',    -- open / resolved / ignored
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_pending_state ON pending_tasks(state, created_at);

-- 分享链接台账：每次生成的分享都可追溯
CREATE TABLE IF NOT EXISTS share_ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id   TEXT NOT NULL DEFAULT '',
  provider     TEXT NOT NULL DEFAULT 'quark',
  item_id      TEXT NOT NULL DEFAULT '',
  spec_value   TEXT NOT NULL DEFAULT '',
  source_path  TEXT NOT NULL DEFAULT '',
  fid          TEXT NOT NULL DEFAULT '',
  share_url    TEXT NOT NULL DEFAULT '',
  passcode     TEXT NOT NULL DEFAULT '',
  url_type     INTEGER NOT NULL DEFAULT 2,
  expired_at   TEXT NOT NULL DEFAULT '',
  strategy     TEXT NOT NULL DEFAULT 'reuse',  -- reuse / fresh
  order_no     TEXT NOT NULL DEFAULT '',
  verified     INTEGER NOT NULL DEFAULT 0,
  verify_error TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_share_item ON share_ledger(item_id, provider);

-- 商品（+规格）到网盘路径的映射
CREATE TABLE IF NOT EXISTS card_sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  TEXT NOT NULL DEFAULT '',
  item_id     TEXT NOT NULL DEFAULT '',
  spec_value  TEXT NOT NULL DEFAULT '',
  provider    TEXT NOT NULL DEFAULT 'quark',
  path        TEXT NOT NULL DEFAULT '',        -- 网盘内路径，如 开源项目资源/产品/wechat/weflow.zip
  fid         TEXT NOT NULL DEFAULT '',        -- 解析成功后缓存
  strategy    TEXT NOT NULL DEFAULT 'reuse',   -- reuse / fresh
  expire_days INTEGER NOT NULL DEFAULT 7,
  last_check  TEXT NOT NULL DEFAULT '',
  check_error TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (item_id, spec_value, account_id)
);

-- 通知出口
CREATE TABLE IF NOT EXISTS im_channels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id     TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  channel    TEXT NOT NULL DEFAULT '',
  label      TEXT NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  last_ok_at TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  UNIQUE (bot_id, target_id)
);

-- 通知日志
CREATE TABLE IF NOT EXISTS notify_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'pending',  -- pending / sent / failed / suppressed
  error      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  sent_at    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_notify_state ON notify_events(state, created_at);
```

### 4.3 现有表变更

```sql
ALTER TABLE cards ADD COLUMN source_id INTEGER NOT NULL DEFAULT 0;  -- 指向 card_sources.id
```

`items` 表追加 `netdisk_path`/`provider` 以兼容「商品级默认路径」（未配规格时使用）。

### 4.4 保留策略

`chat_messages` 保留 30 天，每小时清理一次；`handled_events` 保留 30 天；`notify_events` 保留 90 天。

## 5. 模块设计

### 5.1 内容闸门 `lib/validate.js`

纯函数，不依赖 IO，便于单测。

```js
validateDelivery(content, { provider, expireDays }) -> { ok, errors[] }
```

规则（全部必须满足）：

1. 至少包含一个合法分享链接：
   - 夸克：`^https://pan\.quark\.cn/s/[0-9a-zA-Z]{6,20}$`
   - 百度：`^https://pan\.baidu\.com/s/[0-9a-zA-Z_-]+`
2. 若链接不带 `?pwd=`，正文必须含 `提取码[：:]\s*[0-9a-zA-Z]{4}`。
3. 禁止占位词（任意命中即失败）：`待生成`、`待补发`、`暂无法`、`无法生成`、`生成失败`、`稍后补发`、`暂无`、`提取码：无`、`未就绪`、`稍等`。
4. 禁止第三方广告信息：`SVIP`、`开通`、`升级`、`uptoken`、`去升级`。
5. 有效期声明必须与配置一致（`expireDays` 天）。

任何一条不通过 → `generate_failed`，**不发送、不确认发货、不标 completed**。

### 5.2 网盘脚本层 `lib/netdisk/`

统一接口，两种实现（`quark` 已实现，`baidu` 为占位并返回 `not_configured`）：

```js
{
  id: 'quark',
  probe()                       // 工具是否可用
  authState()                   // { state: 'unauthorized'|'authorized'|'expired', account }
  login({ authCode })           // 授权码登录
  resolve(path)                 // 路径 → { fid, filename, size }
  share({ fid, title, expireDays, strategy }) // → { share_url, passcode, url_type }
  verify({ shareUrl, passcode, expireDays })  // 可访问性
  list(dirFid)                  // 目录浏览
}
```

实现要点（来自现场探测）：

- 真实命令是 `node <quarkcd>/scripts/quark-drive.cjs <子命令>`，不是 SKILL 里写的 `quark share`。
- 授权：`login --token <CAC-...> --session-id <稳定 id>`；需要 `DSH_HOME` 环境变量存在，否则报「无法识别当前 Agent 环境」。插件自行注入一个稳定的 `DSH_HOME`/`DSH_SESSION_ID`，**不使用远程机器**。
- 路径解析：逐级 `browse --parent-fid`，**不用 `search --keyword`**（关键词搜索会带出「结果可能不完整 / 开通 SVIP」的广告文案，也正是这次污染买家消息的来源）。搜索结果只在配置期作为「路径填写辅助」展示，从不进入发货内容。
- 分享参数：`share <fid> --title <t> --url-type 2 --expired-type 3`。

脚本层输出统一为 `{ ok, data, error }`，失败必须带可读原因（未授权 / 路径不存在 / 超时 / 平台拒绝）。

### 5.3 链接策略 `lib/link.js`

```
reuse（默认）：该商品 + 规格已有未过期且校验通过的分享 → 直接复用；
             否则调用 share 新建一条，写入 share_ledger，过期时间 = now + expireDays。
fresh：每单新建一条分享，写入 ledger，记录 order_no。
```

复用链接的意义：`weflow.zip` 只会被转存一次（每个买家各自转存），卖家网盘不因订单量增长而膨胀；同时买家可反复下载，减少售后。

### 5.4 发货状态机 `lib/dispatch.js` 调整

```
BEGIN → 幂等 → 客服自动发货开关 → 规格匹配卡券
      → [generate 模式] link.resolve → link.share → validateDelivery → verify
      → [pool/reuse 模式] validateDelivery
      → 发送 → 确认发货
```

失败分支一律：

| 失败点 | 订单状态 | 待人工 | 通知 |
|---|---|---|---|
| 未配路径 / 路径不存在 / 未授权 | `blocked` `generate_failed:<原因>` | `generate_failed` | ✅ |
| 内容闸门失败 | `blocked` `invalid_content:<原因>` | `generate_failed` | ✅ |
| 链接校验失败 | `blocked` `verify_failed` | `generate_failed` | ✅ |
| 发送失败（卡密已消费） | `send_failed` | `resend` | ✅ |
| 确认发货失败 | `confirm_failed`（重试） | — | 仅连续失败 3 次后 |
| 卡密耗尽 | `blocked` `card_exhausted` | `card_exhausted` | ✅ |

同时修复现状中的缺陷：

- `index.js` 中 `generateLink: (args) => generateLinkImpl(args)` 在实现未注入时抛 `TypeError`，使订单永远卡住 → 改为惰性解析并在未就绪时返回 `generate_unavailable`。
- `dispatch.js` 中卡密耗尽 `break` 后仍会进入重试路径、`cardExhausted` 拼写不一致 → 统一为 `card_exhausted`。
- `ai.reply` 在没有商品绑定时用「任意启用客服」兜底 → 改为仅使用商品绑定的客服，缺失返回 `no-service`。

### 5.5 通知 `lib/notify.js`

```js
notify(kind, { orderNo, itemId, buyerNick, detail }) -> void
```

流程：事件 → 规则开关（默认开：`generate_failed` `send_failed` `invalid_content` `verify_failed` `card_exhausted` `login_expired` `pending_new`；默认关：`daily_digest` `test`）→ 10 分钟同 kind 合并 → 出口列表（`im_channels` 中 enabled=1）→ `ctx.get('dshIm').send(botId, targetId, text)` → 写 `notify_events`。

出口读取：优先 `ctx.get('dshIm')`（dsh-im 5.10.0 提供 `listBots/listTargets/send/sendFile`）。若 `listTargets` 为空（用户尚未在 dsh-im 建目标），页面显式提示「还差目标配置」，并提供跳转到 dsh-im 设置的入口，**不静默失败**。

通知正文不含收货地址等隐私字段；只含：订单号、商品标题、买家昵称、失败原因、人工处理建议。

### 5.6 登录自愈

`loginState === 'done'` 之后依次：

1. `restartIm()`（旧 cookie 的 IM 连接立即作废）
2. 清空内存水位（由 `chat_state` 持久表接管）
3. 立即执行一轮 `pollChats()`，对每个未读/有新消息的会话走 `handleConversation`
4. 立即执行一轮 `dispatcher.tick()`
5. 首页显示「补扫结果：X 会话 / Y 单 / Z 待人工」

补扫同样写 `handled_events`，重启后不会重复回复。

### 5.7 好评与邀请 `lib/review.js`（依赖探测结果）

三条路线，按 5 分钟只读探测的结论选择：

- **A（能力齐备）**：交易成功 → 延迟 N 分钟 → 自动好评（模板可配）→ 邀请买家好评（发消息）。
- **B（仅能发消息）**：交易成功 → 邀请买家好评（发消息）。
- **C（都不能）**：交易成功 → 通知卖家，附一键复制话术。

无论哪条路线，均需满足保护条件：平台状态为「交易成功」、无退款、无未解决争议；默认关闭，需要在「通知/售后」页手动开启。文案不得承诺利益（禁用「红包」「返现」「返利」「好评返」）。

### 5.8 面板新增页面

- **网盘**：夸克授权卡（粘贴授权码 → 自检 → 显示脱敏账号）、目录浏览、测试生成（选商品路径 → 出真实链接 + 提取码供人工确认）；百度占位。
- **通知**：bot 下拉（来自 dsh-im 已绑定 bot）、目标下拉、事件开关、发送测试、上次成功时间、未送达告警。
- **待人工**：失败订单列表 + 一键补发（重新走链接生成与校验）、标记已处理。
- **商品页**：每单生成模式必须选择网盘、路径、策略、有效期；「测试生成」按钮可用。

## 6. 错误处理

- 网盘脚本层失败：抛出带分类错误码的 Error，由 dispatch 映射到 `pending_tasks` + 通知。
- dsh-im 不可用：`notify_events` 记为 `failed`，面板顶部显示未送达计数。
- 数据库迁移失败：记录错误并让插件以「只读模式」启动（只读浏览，不发货不回复），避免数据损坏。
- IM 断开：现有指数退避重启保留；断开超过 5 分钟写一条 `login_expired` 类通知。

## 7. 测试策略

- **单元测试**（离线，`node --test` 或现有 `test/*.mjs` 风格）：
  - `validate.js`：合法/占位词/广告词/提取码缺失/有效期不符/多链接。
  - `link.js`：复用命中、过期重建、fresh 每单一条。
  - `dispatch.js`：失败分支全部不发送、状态映射正确、卡密不重复消费。
- **脚本层集成测试**（需要真实授权，手动触发）：`probe → resolve(weflow.zip) → share → verify`。
- **面板渲染冒烟**：新增三个页面各渲染一次（沿用 `test/render-smoke.mjs`）。
- **回归**：现有 `test/self-check.mjs`、`conversation-check.mjs`、`im-check.mjs` 全绿。
- **真实演练（不发给买家）**：用一条测试订单在「待人工」里走完整链路，直到内容通过闸门，由人工确认后再考虑真实发送。

## 8. 实施批次

| 批次 | 内容 | 交付标准 |
|---|---|---|
| P0 止血 | 内容闸门、卡片模式校验、`generateLink` 空指针、卡密 bug、失败不假完成、通知骨架（先写日志） | 占位文案绝不可能再发出，有单测覆盖 |
| P1 数据 | SQLite 新表、迁移、持久化水位替代内存、待人工队列、消息镜像 | 重启后不重复回复/发货，历史可回放 |
| P2 网盘与商品 | 脚本层、授权页、`card_sources`、测试生成、链接策略 | 配好 weflow 路径后能稳定出一条可用链接并通过校验 |
| P3 通知与自愈 | 通知页、真实出口、登录后补扫、IM 重连 | 断网/失败时微信收到通知；扫码后自动补处理 |
| P4 好评 | 探测 + 按 A/B/C 实现 | 探测结论写入文档，按结论实现并默认关闭 |

## 9. 风险与未决事项

- 夸克 CLI 的 Agent 环境检测依赖环境变量，插件注入的值是否稳定需要 P2 实测确认；若被判定违规，退路是让用户在终端手动执行一次授权并复用其凭证。
- 闲鱼评价接口能力未验证（P4 探测）；不排除完全不可用。
- 生成型私密链接（fresh）在 260MB 文件上会持续占用网盘空间，仅作为单商品可选。
- 用户尚未确认其它 3 个在售商品的发货方式，P2 完成后只配置 `1095350203107`。
