# vyra-free-model — 设计文档

- 日期：2026-11-22
- 状态：待审阅
- 替代关系：不是 `dsh-our-free-model` 的升级，是一个独立的轻量插件。两者可同装，但 README 建议二选一；同装时账号功能归先加载的那个插件管（见 §4.4）

## 1. 要解决的问题

`dsh-our-free-model`（下称 OFM）在功能上是完整的，但对不懂技术的用户来说门槛太高：

- 设置页 **14 个页签**（源码 `client.js` 的 `TABS` 实测：free / eac / channels / aggregate / workspace / extensions / saver / routing / ledger / logs / gateway / upgrade / picks / feedback），术语密集（EAC 协付、聚合渠道、combos、RTK、effort 阶梯、出口代理、插件中心）
- 安装后要先面对 5 页首次启动公告、公告中心、推荐页、反馈页
- 真正"让模型出现在选择器里"的代码不到 100 行，其余 47 万字节（`src/` 22 个模块 + `client.js` 67 万字节）都在服务周边功能

用户的目标是：**装上就能聊，想更强就点一次登录，最多 3 步。**

## 2. 目标与非目标

### 目标

1. 安装后**零配置**即可在输入框的模型选择器里看到"免费模型"分组并开始对话
2. 想用国内更强模型时，**点一张卡片 → 浏览器授权一次**即可，无需理解"渠道""车道""账号池"
3. 每日积分**自动领取**，用户不需要记得点
4. 设置页**一屏放得下**，只有三块内容
5. 给本机其它工具（Cursor / Claude Code）**一键复制接口地址**

### 非目标（明确不做）

EAC 协付、聚合渠道（自带 Key 的 76 家）、路由降级链、省 Token、插件市场、模型工作台、公告中心、应用内自动升级、热重载、反馈、推荐页、逐请求日志、Token 热力图、订阅侧车、出口代理、局域网转发、Bun 依赖、首次启动多页公告。

## 3. 实测依据（决定了取舍）

以下数据来自本次在目标机器上的实测，不是推测：

| 车道 | 实测结果 | 决策 |
| --- | --- | --- |
| opencode 匿名免费车道（OFM 主力） | `POST /inference/v1/chat/completions` 返回 **429 `FreeUsageLimitReached`**；该车道还需本机 Bun + o2a 客户端指纹模拟（`src/o2a.js` 3.2 万行） | **整体不引入** |
| Kilo 公共免费池 `ai-gateway.kilo.ai` | 470 个模型中 13 个 `isFree`；`kilo-auto/free` 普通请求 200；**流式 + 工具调用 + 4 个视觉模型均正常**；3 次探测 494–819ms | **主车道** |
| Qoder 中国版 `openapi.qoder.com.cn` | 404（服务在，需鉴权路径） | 保留 |
| TRAE `api.trae.cn` / `api.trae.com.cn` | 404（服务在） | 保留 |
| ZCode `zcode.z.ai` | 307 | 保留 |
| MiniMax `account.minimax.cn` / `agent.minimax.cn` | 200 | 保留 |
| 有道 LobsterAI `lobsterai-server.youdao.com` | 401（服务在） | 保留 |
| 讯飞 Loomy `loomyad.xunfei.cn/api/v1` | 404（服务在） | 保留 |

Kilo 免费池 13 个模型的实测能力：

| 模型 | 上下文 | 最长输出 | 视觉 | 工具 |
| --- | --- | --- | --- | --- |
| `kilo-auto/free` | 256K | 32K | 否 | 是 |
| `inclusionai/ling-3.2-flash:free` | 1M | 262K | **是** | 是 |
| `baidu/ernie-5.5-flash-preview:free` | 1M | 921K | 否 | 是 |
| `nvidia/nemotron-3.5-super-vl:free` | 1M | 131K | **是** | 是 |
| `nvidia/nemotron-3.5-lightning:free` | 1M | 65K | 否 | 是 |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1M | 65K | 否 | 是 |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 256K | 65K | **是** | 是 |
| `particle-ai/particle-1:free` | 1M | 131K | **是** | 是 |
| `openrouter/free` | 200K（`top_provider` 未声明上下文与输出上限，取顶层 `context_length`） | — | **是** | 是 |
| `recursive/flint-v1.0:free` | 262K | 235K | 否 | 是 |
| `reflection/beam-free` | 1M | 131K | 否 | 是 |
| `liquid/lfm-3-1.7b:free` | 262K | 8K | 否 | 是 |
| `stealth/glyph-cluster` | 256K | 256K | 否 | 是 |

工具调用实测结果（`get_weather` 探针）：`kilo-auto/free`、`nemotron-3.5-super-vl`、`ernie-5.5-flash`、`openrouter/free` 均正确返回 tool_calls；`ling-3.2-flash` 返回 429（免费额度按模型限流，需在界面上如实显示）。

## 4. 架构

### 4.1 一句话

**一个 Kilo 车道适配器（自写）+ 一份复用的国内账号渠道包（vendor）+ 一屏设置页 + 一个本地转发端口。**

### 4.2 目录结构

```
plugins/vyra-free-model/
├── package.json            dsh.bundle.patch + dsh.client 声明
├── cordis.patch.yml        一行 insert
├── index.js          ~450  宿主：注册适配器、4 条路由、用量存储、转发端口生命周期、渠道包挂载
├── src/
│   ├── kilo.js       ~520  Kilo 车道：清单拉取、请求整形、SSE 解析、图片、错误分类
│   ├── adapter.js    ~260  LlmAdapter 实现（listModels / resolveModel / prepareCall / stream）
│   ├── effort.js      ~90  思考强度：按上游声明的档位表生成菜单
│   ├── usage.js      ~140  今日 Token 计数与本机历史（JSON 文件）
│   ├── gateway.js    ~170  OpenAI 兼容本地端口（/v1/models、/v1/chat/completions 流式）
│   └── store.js       ~80  JsonStore（临时文件 + rename，0600 权限）
├── vendor/channel-pack/     MIT 复用，见 §4.4
├── client.js         ~950  一屏设置页（手写 ModuleLoader，无构建）
├── locale/{zh,en}.json
├── icon.svg
└── README.md
```

新代码约 2650 行，无构建步骤，无 npm 运行时依赖。

### 4.3 与内核的接触面

| 依赖 | 用途 | 缺失时 |
| --- | --- | --- |
| `llm`（`inject`，硬依赖） | `registerAdapter(['vyra-free'], adapter)` 注册**一条**路由 | 插件不激活（这是唯一的硬依赖） |
| `webServer`（`ctx.inject` 嵌套 fiber） | 4 条 JSON 路由；转发端口自带独立 `http` server，不用它 | 模型仍可用，设置页无数据源 |
| `credentials`（`ctx.get`） | 转交渠道包使用 | 账号渠道不可用，免费车道不受影响 |
| `connection`（`ctx.get`） | 渠道包 RPC | 账号卡显示"不可用" |

只注册**一条**模型路由（`vyra-free`），不像 OFM 那样拆成主路由 + 地区受限路由——Kilo 池不做地区分池，拆开只会让选择器多一个空分组。

**4 条后端路由**（全部挂在 `/api/vyra-free-model` 前缀下）：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/summary` | 一次取回界面要的全部数据：模型清单、账号状态、今日用量、转发状态 |
| POST | `/recheck` | 重新拉 Kilo 清单 |
| POST | `/forward` | 开关转发端口、轮换密钥 |
| POST | `/channel` | 代理界面需要的 6 个渠道 RPC（见 §4.5） |

`/channel` 存在的理由：让浏览器只认本插件自己的 API，不必理解 `connection.rpc` 的调用协议。它把 `{ method, payload }` 转给渠道包，并**只放行 §4.5 列的 6 个方法**——其余一律 403，界面永远不可能误调备份导入、验证码载体这类高危方法。

客户端通过 `ctx.slots.inject('settings.section', ...)` 注册一个页面，id `vyra-free-model`，order 36（排在 OFM 之后）。同时注册 `settings.section.icon`。

### 4.4 国内账号渠道：复用而非重写

`vendor/channel-pack/pack.js`（MIT，作者 Jet）提供 10 个账号渠道的**完整实现**：LobsterAI（有道）、Qoder / Qoder 中国版（阿里系）、TRAE（字节）、Cline、Loomy（讯飞）、Raccoon（商汤）、MiniMax Code、ZCode（智谱）、Gemini。

它包含：登录流程（浏览器回调 / 设备码 / 短信）、账号池与选号、每日积分领取与自动签到、额度耗尽分类、模型黑名单、令牌台账、本地 OpenAI 网关、RPC 方法表（`account.*` / `credits.*` / `login.*` / `provider.*` / `usage.*`）。

**为什么不重写**：这套协议包含 Qoder 的 WASM 加密推理端点、TRAE 的设备指纹代次、MiniMax 的 PKCE 设备码、讯飞的微信扫码 + 短信双路登录。重写的成本以月计，且每家改协议就会失效。

**复用方式**：与 OFM 相同——在 `ctx.inject(['credentials','commands','llm'])` 的独立 fiber 上动态 `import()` 并调用 `apply(scoped, { disableOpencode: true, ... })`。`disableOpencode: true` 关掉它自带的 opencode 接入（该车道已不可用）。

**许可证与出处**：原样保留 `vendor/channel-pack/LICENSE` 与 `NOTICE.md`，在 README 的「致谢」中署名。

**与 OFM 同装时的冲突（必须处理）**：两份 `pack.js` 会各自调用 `registerAdapter` 注册同一批 provider（`llm-qodercn` 等）。内核的 `registerAdapter` 对已注册的 provider 抛 `DUPLICATE_ADAPTER`。渠道包自己的 `registerAdapterIdempotent` 已经捕获这个错误并跳过（它把"重复注册"视为插件 fiber 重启竞态，保留现有路由）。

因此同装时的实际行为是：**先加载的那个插件拥有渠道；后加载的静默跳过，不崩**。这可以接受，但界面会误导——后加载的插件会显示"未登录"卡片，而那批渠道其实由 OFM 管着。

处理方式：挂载渠道包前先探测 `ctx.get('accountPool')`（渠道包会 `ctx.provide('accountPool', pool)`）。若已存在，说明渠道包已被别的插件挂载，本插件**不再挂载**，账号区改为显示一行说明：「账号功能正由「Our Free Model」提供，请在它的设置页管理」。① 模型区与 ③ 转发区不受影响。

### 4.5 界面驱动的渠道方法（只用到 6 个）

| RPC 方法 | 界面上对应什么 |
| --- | --- |
| `provider.status` | 每张账号卡的登录态与模型数 |
| `account.create` | 点「登录」→ 返回 `loginUrl` → 打开浏览器 |
| `account.list` | 已登录账号的昵称与到期 |
| `account.delete` | 点「退出登录」 |
| `credits.claimAll` | 点「领积分」/ 每日自动 |
| `credits.status` | 卡片上的积分数 |

其余 RPC（备份导入导出、验证码载体、模型黑名单逐条编辑等）**不暴露**——界面不出现，用户不需要。

## 5. 模型在选择器里长什么样

这是用户唯一会主动打开的界面，必须一次说清。

**分组名**：本插件注册的 Kilo 路由 `provider` 为 `vyra-free`，`providerInfo().name` 返回 `免费模型`。选择器按 provider 分组，因此：

```
▾ 免费模型              ← 本插件（Kilo 车道，13 个）
   自动选择（推荐）
   Ling 3.2 Flash
   ...
▾ Qoder 中国版          ← 登录后由渠道包注册（未登录时不出现）
▾ TRAE
▾ ZCode
   ...
```

**关键点**：渠道包为每个渠道注册**自己的** provider 路由（`llm-qodercn`、`llm-trae`…），因此登录一个渠道就多一个分组。这不是本插件能合并的——那需要接管别的插件的适配器注册，属于越界。设计上接受它，理由：分组名就是产品名（"Qoder 中国版"、"TRAE"），用户读得懂，比全部塞进一个"免费模型"分组更清楚哪个模型来自哪里。

**未登录时只有一组**，这是最重要的状态：装完不做任何事，选择器里就是一个干干净净的「免费模型」。

## 6. 界面设计

### 6.1 一屏三块

```
┌─────────────────────────────────────────────────────┐
│  免费模型                                    [● 开] │
│  装好就能用。想要更强的模型，登录一个账号即可。      │
├─────────────────────────────────────────────────────┤
│  ① 可以用的模型                        共 13 个     │
│                                                     │
│   ● 自动选择（推荐，会自动挑一个能用的）            │
│   ○ Ling 3.2 Flash   1M 上下文 · 能看图             │
│   ○ ERNIE 5.5 Flash  1M 上下文                      │
│   ○ Nemotron 3.5     1M 上下文 · 能看图             │
│   ...                                               │
│                                   [重新检测]        │
├─────────────────────────────────────────────────────┤
│  ② 登录更多账号              今天已用 12.3 万 Token │
│                                                     │
│   ┌────────────┐ ┌────────────┐ ┌────────────┐     │
│   │ Qoder 中国版│ │    TRAE    │ │   ZCode    │     │
│   │  未登录     │ │ ● 积分 850 │ │  未登录    │     │
│   │  [登录]     │ │ [重新领取] │ │  [登录]    │     │
│   └────────────┘ └────────────┘ └────────────┘     │
│   ┌────────────┐ ┌────────────┐ ┌────────────┐     │
│   │  MiniMax   │ │ 有道 Lobster│ │ 讯飞 Loomy │     │
│   └────────────┘ └────────────┘ └────────────┘     │
│                                   [商汤 ▾ 更多 1]   │
├─────────────────────────────────────────────────────┤
│  ③ 给别的工具用                              [● 关] │
│                                                     │
│   地址  http://127.0.0.1:8899/v1        [复制]      │
│   密钥  sk-••••••••••••••••••           [复制]      │
│                                                     │
│   [复制 Cursor 配置]  [复制 Claude Code 配置]       │
└─────────────────────────────────────────────────────┘
```

### 6.2 交互规格

**① 模型区**

- 「自动选择」是默认项，对应 `kilo-auto/free`（上游自己轮换可用模型），新手永远有一个能用的选项
- 单个模型行：单选圆点 + 显示名 + 上下文 + 「能看图」标记 + 一个状态点（绿=可用，黄=限流，灰=未测）
- 「重新检测」调 `POST /recheck`，重新拉清单并更新状态点，不测速（避免烧配额）
- 模型超过 8 个时折叠，显示「展开全部 13 个」

**② 账号区**

渠道包提供 10 个产品位。本界面展示 **7 张卡**（6 张常驻 + 1 张收在「更多」），按"国内直连、免费额度、协议稳定"筛选：

| 位置 | 渠道 | 理由 |
| --- | --- | --- |
| 常驻 6 张 | Qoder 中国版、TRAE（字节）、ZCode（智谱）、MiniMax、有道 LobsterAI、讯飞 Loomy | 国内直连、有免费额度 |
| 「更多」1 张 | 商汤 Raccoon | 国内可达（域名已实测），但需单独申请开通，放「更多」避免新手点进去撞墙 |
| **不出现**（3 个） | Qoder 国际版、Cline、Gemini | Qoder 国际版与国内版是同一家同一份账号，两个卡片只会让人选错；Cline 与 Gemini 都要代理才能通（`api.cline.bot`、`accounts.google.com`），属于"技术上能配但新手配不通"，放进界面只会制造失败 |

> 不做「更多」里的 Cline/Gemini 是刻意的：这两个是唯一需要用户自己会配代理的渠道，而本插件的目标用户恰恰是不会配代理的人。想要它们的用户应装 OFM。

卡片状态：未登录 / 登录中… / 已登录（昵称 + 积分）/ 已过期（需重新登录）。

- 点「登录」→ 调 `account.create` → 拿到 `loginUrl` → `window.open(...)`。用户授权完成后，卡片在 **2 秒内自动变成已登录**（轮询 `provider.status`，且只在存在「登录中」卡片时才轮询，避免空转）
- 已登录卡片显示「积分 850」+「重新领取」，后者调 `credits.claimAll`
- 每日自动领取：宿主启动后延迟 60 秒执行一次 `credits.claimAll`，之后每 24 小时一次
  - 成功：卡片积分数字就地更新，不加任何提示（用户不需要知道有位后台在干活）
  - 失败：**不弹任何东西**，但卡片上出现一行小字「上次自动领取没成功」+「重试」，因为"我以为领了其实没领"是会让用户丢掉当天额度的静默故障
- 点已登录卡片展开：账号昵称、到期时间、模型数、「退出登录」（调 `account.delete`）

**③ 转发区**

- 开关默认关。开启后监听 `127.0.0.1:8899`（被占用时顺延到 8900、8901…，界面上显示实际端口）
- 密钥首次开启时生成并落盘（`crypto.randomBytes(24)` → base64url），显示为掩码，可复制
- 两个复制按钮生成可直接粘贴的配置片段：
  - Cursor：`base URL` + `api key`
  - Claude Code：环境变量三行（`ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_MODEL`）
- 不提供局域网访问（这是给本机工具用的）

### 6.3 视觉与用词

- 全部颜色走 `--dsw-alias-*` 主题令牌，深浅色自动跟随
- 不出现：车道、渠道、适配器、Token 预算、effort、路由、凭据、ref、OAuth
- 出现：模型、账号、登录、积分、上下文、能看图、今天已用
- 所有按钮是动词短语：「登录」「重新领取」「重新检测」「复制」
- 每个分区有一句灰色的副标题解释这一块是干什么的

### 6.4 用词对照表（实现时必须遵守）

| 内部概念 | 界面用词 |
| --- | --- |
| free lane / Kilo gateway | 免费模型 |
| channel provider | 账号 |
| reasoning effort | （不暴露，见 §7.3） |
| quota throttle 429 | 暂时限流 |
| forward listener / gateway | 给别的工具用 |
| credential refresh | 重新登录 |

## 7. 模型车道

### 7.1 清单

- 启动时 `GET https://ai-gateway.kilo.ai/api/v1/models`，取 `data.filter(m => m.isFree === true)`
- 从 `context_length` / `top_provider.max_completion_tokens` / `architecture.input_modalities` 读能力
- 字段缺失时的后备：`top_provider.max_completion_tokens` 为 `null`（如 `openrouter/free`）时，输出上限取 `context_length` 的四分之一，且不超过 65536；`context_length` 也缺失时用 131072
- 缓存到 `~/.dsh/vyra-free-model/catalog.json`，启动先用缓存渲染，再后台刷新
- 刷新间隔 30 分钟；失败保留缓存，界面不报错（状态点变灰）

### 7.2 请求整形

- `POST https://ai-gateway.kilo.ai/api/v1/chat/completions`
- 请求头：`content-type: application/json`、`http-referer: https://kilo.ai/`、`x-title: Vyra Free Model`
- 无鉴权（该池免密）
- 消息转换复用内核 `RequestMessage` 形状：`tool-call` / `tool-result` / `image` 三类块的映射
- 图片：读 `ctx.attachments.readImageRequest()` 拿 base64，转成 `image_url` 的 data URI
- SSE 解析：逐行 `data: `，解析 `choices[0].delta` 的 `content` / `reasoning` / `tool_calls`，发出 `text-delta` / `reasoning-delta` / `tool-call-delta`，最后发 `finish`
- `reasoning` 字段（Kilo 上游的思考内容）映射成内核的 `reasoning` 块

### 7.3 思考强度

内核允许适配器声明 `reasoning.efforts` 菜单。本插件的策略：**只有上游真的声明了可调档位，才在界面上给出这个控件。**

实测 13 个免费模型的 `opencode.reasoning_options` 分布：

| 类型 | 模型 | 界面表现 |
| --- | --- | --- |
| `effort`（有档位表） | `particle-1`（none→max 七档）、`nemotron-3-ultra`（none/medium/high）、`reflection/beam-free`（low→max）、`stealth/glyph-cluster`（low→xhigh）、`ernie-5.5-flash`（仅 high 一档） | 给出该模型**自己的**档位菜单，选中值原样下发 `reasoning_effort` |
| `toggle`（只有开关） | `ling-3.2-flash`、`nemotron-3.5-super-vl`、`nemotron-3.5-lightning`、`nemotron-3-nano-omni` | 不声明档位菜单；这些模型思考不可关闭，假装能调是骗用户 |
| 未声明 / 空表 | `kilo-auto/free`、`openrouter/free`、`liquid/lfm-3-1.7b`、`recursive/flint-v1.0` | 不声明 `reasoning`，选择器里不出现 Effort 控件 |
| 只有一档（`ernie-5.5-flash` 的 `["high"]`） | — | 一档等于没有选择，也不给菜单 |

实测确认 `reasoning_effort` 在该网关真实生效（`particle-1` 带 `reasoning_effort: 'low'` 返回 200）。

不做 token 预算阶梯（那是 OFM 的复杂度来源之一）。

### 7.4 错误分类

内核 `FinishReason` 的失败走 `failure.code`。本插件使用与 OFM 同一套字符串（已核对其 `src/http.js` 的 `CODE` 表），这样两个插件同装时错误语义一致：

| 上游 | `code` | 界面显示 |
| --- | --- | --- |
| 429 | `RATE_LIMIT` | 这个模型暂时限流，换一个或稍后再试 |
| 401 / 403 | `INVALID_CREDENTIAL` | 需要重新登录 |
| 402 / 402-like 余额耗尽 | `QUOTA_EXHAUSTED` | 额度用完了 |
| 5xx | `SERVER` | 上游故障，稍后重试 |
| 超时 | `TIMEOUT` | 响应超时 |
| 断网 / 连接失败 | `TRANSPORT` | 网络不通 |
| 200 但无 content 且无 tool_calls | `EMPTY_RESPONSE` | 模型没返回内容 |
| 4xx 其他 | `CLIENT_ERROR` | 请求被拒绝 |

重试策略：`maxRetries: 1`，**只对 `SERVER` / `TRANSPORT` / `TIMEOUT` 重试**。

刻意不重试 `RATE_LIMIT`：Kilo 的 429 带模型级免费额度窗口，重试只会把等待时间拉长（OFM 的 issue #13 记录过同一个教训：两次自动重试把一次配额墙变成三次）。也不重试 `EMPTY_RESPONSE`（重试会重复计费且大概率同样空）。

## 8. 本地转发端口

- 只在开关打开时监听，`node:http` 实现，不用框架
- `GET /v1/models` → 当前可用模型列表
- `POST /v1/chat/completions` → 流式与非流式，支持 `tools`
- 鉴权：`Authorization: Bearer <key>`，不匹配返回 401
- 只监听 `127.0.0.1`，不监听 `0.0.0.0`
- 请求经同一个 Kilo 适配器，与内核内调用走同一条路径

## 9. 数据存储

全部在 `~/.dsh/vyra-free-model/`：

| 文件 | 内容 |
| --- | --- |
| `settings.json` | `{ enabled, forward: { enabled, port, key }, selectedModel, hiddenModelIds }` |
| `catalog.json` | 最近一次清单快照与时间戳 |
| `usage.json` | 按日期、按模型的 Token 计数（保留 30 天） |

写入一律临时文件 + rename，权限 0600。渠道包的账号与凭据由它自己管理（走内核 `credentials`），本插件不碰。

## 10. 错误与降级

| 情况 | 行为 |
| --- | --- |
| Kilo 清单拉不到（断网/上游故障） | 用缓存；缓存也没有则显示「暂时连不上，请检查网络」+ 重试按钮 |
| Kilo 全部 429 | 模型行全变黄，顶部提示「免费额度暂时用完，稍后再试或登录一个账号」 |
| 渠道包加载失败 | 账号区显示「账号功能暂时不可用」，①③ 正常 |
| 渠道包已被别的插件挂载（`accountPool` 存在） | 账号区显示「账号功能正由 Our Free Model 提供」，不重复挂载，不崩 |
| 浏览器没弹出来 | 卡片上显示可点击的链接「没打开？点这里」 |
| 登录授权超时（5 分钟） | 卡片回到「未登录」，提示「登录没有完成，请重试」 |
| 转发端口被占用 | 顺延到下一个端口，界面显示实际端口与说明 |
| 内核没有 webServer | 模型可用，设置页不出现（记一条日志） |

## 11. 测试与验收

### 11.1 自动化

- `scripts/check-syntax.mjs`：所有 JS 文件通过 `node --check`
- 纯函数单测（`node --test`）：
  - `effort.js`：档位映射
  - `usage.js`：按日归属、跨日重置、30 天裁剪
  - `kilo.js`：SSE 帧解析（含工具调用分片、`reasoning` 字段、`[DONE]`）
  - `gateway.js`：请求整形与鉴权拒绝
- 不引入测试框架依赖，用 `node:test` + `node:assert`

### 11.2 真机验收（必须逐条实测，不接受"应该可以"）

1. 安装到 `desktop` profile，重启，输入框模型选择器出现「免费模型」分组
2. 选「自动选择」，发一句话，收到流式回复
3. 选一个视觉模型，发一张图，模型能描述图片
4. 发一个需要工具的问题，确认 tool_call 往返正确
5. 点 Qoder 中国版「登录」，浏览器打开授权页，完成后卡片变已登录（实测登录闭环）
6. 实测一次「领积分」
7. 打开转发端口，用 `curl` 请求 `/v1/models` 与 `/v1/chat/completions`，确认流式正常
8. 断网后打开设置页，确认降级提示正确
9. 关闭插件开关，确认模型从选择器消失

## 12. 已知限制（必须写进 README）

1. **Kilo 免费池是海外服务**，其模型卡明确声明提示词可能被上游记录用于改进服务。插件界面上用一句话提示「别发敏感内容」。账号渠道走各家正规通道，不受此限。
2. **免费额度按 IP 与模型限流**，高峰期会 429，这不是故障。
3. **不提供自动升级**，升级靠插件市场重新安装。
4. **账号渠道固定为界面上的 7 家**（渠道包共 10 个产品位，Qoder 国际版 / Cline / Gemini 有意不展示，理由见 §6.2）。不新增渠道，不提供自带 Key 的聚合渠道。
5. **转发端口只对本机开放**，不做局域网共享。
6. **插件与 OFM 可同装**：模型选择器会出现两组，且账号功能归先加载的那个插件管（本插件会明确提示）。README 建议二选一。

## 13. 交付顺序

1. 骨架：`package.json`、`cordis.patch.yml`、`index.js` 注册一个假适配器，确认模型出现在选择器
2. Kilo 适配器 + 清单，确认能真实对话
3. 工具调用 + 图片
4. 用量存储 + 设置页第一块（模型列表）
5. 转发端口 + 第三块
6. 挂载渠道包 + 第二块（账号卡、登录、积分）
7. README、locale、icon
8. 逐条跑 §11.2 验收

## 14. 发布

- 包名 `vyra-free-model`
- 收录到 `scripts/market-manifest.ts`，分类 `model`
- 图标自制，与 OFM 的鱼缸区分开（避免误认为同一个插件）
