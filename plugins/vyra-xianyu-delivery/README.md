# 闲鱼客服（实物优先 + 可选虚拟商品）

**简体中文** · [English](README.en.md)

面向闲鱼个人卖家的客服工作台：**实物商品人工优先、默认不接 AI、不进自动发货**；聊天、商品资料、订单查询和转人工待处理是主流程。虚拟商品仍可选启用网盘 / 卡券自动发货与 AI 客服。支持多账号与登录态管理、商品发布 / 草稿、夸克与百度双网盘、AI 安全护栏（人工接管、意图拦截、议价底线、回复审计），并内置「闲鱼管家」AI 助手浮窗。免挂机：不需要手机、模拟器或浏览器常驻。

```sh
dsh plugin --profile web add dsh-vyra-xianyu-delivery
```

## 功能截图

![闲鱼自动客服功能截图 1](./assets/screenshots/01-customer-service.jpg)

## 0.12.5 补回一级功能菜单

- **恢复「通知 / 待人工 / 发货记录」一级入口**：0.12.0 实物优先改造时这三项从导航栏移除，通知只藏在设置里，待人工与发货记录两个页面虽保留了组件却没有入口。现补回主导航，三项各自独立成页；设置页仍保留通知配置入口，卡券仍默认隐藏、可在设置打开。

## 0.12.2 图片缓存与卡片精简

- **卡片不再显示完成标签**：商品卡片去掉「资料齐全 / 发货就绪」等完成标签；只有缺项时，图片右上角才显示「缺 N 项」，底部列具体缺项。商品详情里的准备情况与聊天里的商品资料仍保留。
- **商品图本地缓存**：商品封面与详情图统一经过 `/api/xianyu-delivery/image` 的同源签名地址，首次访问时从阿里 CDN 下载并保存到 `~/.dsh/xianyu-delivery/image-cache/`，之后从本地文件读取，重启后仍有效。可用 `imageCacheDir` 改目录。
- **缓存安全边界**：图片地址使用 HMAC 签名，只接受本插件生成的地址；拒绝私网目标与非图片响应，单图上限 15MB；浏览器侧也缓存 7 天。

## 0.12.1 界面与待回复判定修正

- **已登录不再出现「扫码登录」**：顶部按钮改为按登录态条件渲染；已确认登录时只显示账号与「退出」，未登录 / 过期 / 主动退出后才提供扫码入口，首屏读取快照期间也不闪烁按钮。
- **账号昵称正常显示中文**：闲鱼 cookie 里的 `tracknick` 是 URL 编码（如 `%E9%81%AE...`）。登录态、账号列表与归档现在统一解码，顶部状态、头像与账号下拉不再露出编码串。
- **聊天侧栏不再挤压**：会话头部改为「标题 + 刷新」与「待处理 / 只看待回复」两行；操作按钮等宽且不换行，左栏宽度放宽到 280–300px，窄窗口下右侧会话区可收缩。
- **待回复口径纠正**：只统计「本店商品会话 + 买家最后发来文字 + 未忽略 + 非系统会话」。我去问别家的买家侧会话、平台系统通知不再显示红标、不计入待处理，也不参与置顶。
- **提示条规范化**：成功/状态提示与错误改为可关闭的横幅；切换页面时清除上一页的一次性提示，不再把「已切换到百度网盘」一直带到聊天页。
- **可访问性与组合包规范**：主导航与「实时 开/关」使用原生按钮，补充 `aria-current` / `aria-pressed`；`package.json` 补上 `main: index.js`，与 dsh-dev 的组合包 manifest 要求一致。
- **并入远端登录恢复与受管商品约束**：登录过期时先自动无头续期，成功后重连 IM；AI 自动回复、自动发货和新订单提醒只处理已配置 / 已绑卡券 / 草稿上架等受管商品，卡券管理绑定优先。平台同步来的未配置商品不会被插件自动接管。

## 0.12.0 实物优先改造

- **商品是首页**：一级导航收敛为 商品 / 聊天 / 订单查询 / 客服 / 网盘 / 设置；卡券默认隐藏，可在设置打开；通知统一在设置里；不再有发货记录一级页。
- **实物 / 虚拟分类**：商品默认按实物处理。实物商品不接 AI、不进入自动发货、不会因缺卡券被判「不健康」；卡券、网盘、AI 只对显式标记为虚拟的商品生效。卡券或网盘登记会自动把商品标为虚拟。
- **AI 默认关闭**：真实总闸是面板「客服」页的 AI 开关（数据库 `ai.autoReply`，默认 `0`）；还必须同时满足「虚拟商品 + 绑定启用客服 + 单商品 AI 打开 + 运行环境可用」。`ai.enabled` 配置键不再控制开关。开启时只处理开启之后的新消息，不追历史；买家侧会话不会触发 AI。
- **聊天人工优先**：AI 不处理的实物 / 关闭 AI 的会话按人工处理。聊天内的「待处理 / 转人工」同时收 AI 转人工任务和本店买家待回复会话，带买家原话、打开会话、标记已处理。
- **订单纯查询**：订单页只读平台状态，不再显示插件虚拟发货状态，也不在插件里发货。
- **通知重构**：事件改为买家新消息待回复、新订单待发货（受管商品）、AI 转人工、登录失效、通道掉线、自检失败与虚拟发货异常；没有推送通道时只留本地记录。
- **网盘虚拟商品**：扫描夸克 / 百度网盘里的目录/文件形成虚拟商品列表，映射到闲鱼商品时自动标记虚拟并创建生成型卡券，解除映射会停用对应卡券。

## 依赖

- **Node.js 24+**（插件使用 `node:sqlite`）
- **DSH** — 当前版本以 DSH `0.4.0-rc.1` 为验证基线（`engines.dsh: ^0.4.0-rc.1`）；旧版宿主请安装对应的历史版本
- **uv** — 插件通过 `uv run --with goofish-cli --with portalocker` 拉起自带的 worker
- **浏览器** — 扫码登录优先用系统 Edge；没有就退回 Playwright 自带的 Chromium

## 登录

未登录或登录过期时，点面板顶部的「扫码登录」，会弹出二维码（已登录时顶部只显示当前账号与「退出」）：

- 面板里显示一份
- 同时右下角会打开一个浏览器窗口（闲鱼对 headless 指纹有风控，必须真实窗口）

用闲鱼 App 扫码并在手机上确认，登录态写入 `~/.goofish-cli/cookies.json`，浏览器窗口自动关闭，弹层 1 秒后关闭。面板顶部随即显示已登录账号。

**扫码后不会立刻写盘**：确认扫码成功后，worker 会重新打开闲鱼首页、等站点把完整 session 落定，再打一次 `loginuser.get` 验证——验证通过才写 `cookies.json`，`done` 事件带 `verified: true`。验证不通过时面板会明确说「已扫码，但登录态还没生效」，而不是假装登录成功（2026-12-03 现场：扫了码仍显示「登录已过期」）。

扫码期间**自动刷新是关闭的**：刷新要用旧 cookie 开浏览器再写回文件，和扫码抢同一个 `cookies.json`，旧会话后写就把刚扫到的登录覆盖回去了。`cli.setLoginInFlight()` 负责这件事。

也可以在终端登录：

```bash
uvx goofish-cli auth login --qr
uvx goofish-cli auth status --format json
```

`sold-list` / `confirm` 由插件自带的 `vendor/worker.py` 实现，不依赖上游 CLI 的版本。

## 令牌续期

`_m_h5_tk` 只有约十分钟有效期。**mtop 每次轮换 token，插件都会把 cookie jar 写回 `~/.goofish-cli/cookies.json`**——闲鱼在响应里轮换的新 token 因此不会丢，下一条命令用的就是最新的。令牌过期时会用刚写回的 token **原地重试一次**，不需要浏览器。

**写回前先比对「盘上还是不是我这次登录」**：日志里出现的登录态以 `(unb, cookie2)` 标识。cookie2 变了说明用户重新扫码过——此时旧进程一个字都不写，否则它会把新登录覆盖成已作废的旧会话（这就是「扫码完成还显示登录已过期」的真凶）。写回同时带文件指纹 CAS，读盘到写盘之间若发生扫码，写回直接失败而不是覆盖。

只有连重试都救不回来（session 层失效）才走浏览器：用 Playwright（**无头**）打开闲鱼首页，点「快速进入」走免密记忆登录，**再用一次 `loginuser.get` 验证**，验证通过才写回；顺带比对 unb，避免刷新把账号换掉。

**不会反复弹浏览器**，有三层限制：

- **没登录（没有 cookie）时完全不尝试刷新**——否则每次轮询都会弹一个扫码窗口
- 刷新只走无头；无头失败说明 cookie 已救不回来，不再回退到有头窗口
- 刷新失败后进入 **15 分钟冷却**，期间直接返回错误，不再尝试

**「登录已过期」只在 session 层失效时才说**。token 层过期是十分钟一轮换的正常现象，原地续期即可：这类状态归为「无法确认」，`index.js` 会再读一次登录态，绝不让用户白扫一次码。

插件默认每 480 秒做一次轻量保活。登录状态暂时无法确认时，后台会继续复查。确认会话过期后，保活任务会尝试一次无头续期。恢复登录后会清理旧 IM 令牌并重连客服。主动退出或正在扫码时，后台不会启动恢复流程。

需要重新扫码时，用面板上的「扫码登录」手动发起。免密登录失效（cookie 被清空）只能重新扫码。

### 与卡券管理同时使用

自动发货和客服只处理当前账号下已配置商品、已配置卡券或通过本插件提交上架的商品，兼容旧版共享配置。平台同步来的订单和聊天记录不会自动接管商品。自动回复只认当前会话关联的商品，缺少商品信息时不根据买家旧订单猜测。

同一商品有卡券管理绑定时，卡券管理优先。暂停绑定不会把订单交给闲鱼客服。解绑后，闲鱼客服会重新按本地配置判断。插件只读查询 `$DSH_HOME/card-voucher/data.sqlite`，未设置 `DSH_HOME` 时使用 `~/.dsh/card-voucher/data.sqlite`。如卡券管理自定义了 `dataFile`，请将闲鱼客服的 `voucherFile` 指向同一个文件。

## 多账号与退出

- **扫码登录后自动归档**：每次登录成功，账号的 cookie 和昵称会存到 `~/.goofish-cli/accounts/<unb>.json`（另带 `.meta.json`）
- **账号下拉框**：面板顶部列出所有归档过的账号，选中即切换（覆盖 `cookies.json`、清掉 `im_token.json`、清空缓存与冷却、销毁内存里的 Agent、重启 IM 监听）
- **退出登录**：删除当前 `cookies.json`、`cookies.json.lock` 与 IM token，停止监听并隐藏当前账号数据（数据保留在库里）。**退出后不会被自动登回**——插件拉起的所有 worker 都带 `GOOFISH_NO_CHROME_BOOTSTRAP=1`，禁用 goofish-cli 自带的「cookie 缺失时从本机浏览器自动导入登录态」行为。没登录时轮询也不会尝试刷新。

退出后账号下拉框仍列出已归档账号，标注「已保存，选择即登录」——那是保留的快捷登录入口，不是「没退出」。选它等于用归档的 cookie 重新登录。切换账号后会清空面板里的会话与远程订单缓存，再按新账号重新拉取。

**数据按账号隔离**：卡券、订单、发货记录、商品、技能绑定、会话消息、网盘来源、草稿等带 `account_id` 的表都按账号隔离，切换后只看到当前账号的数据。升级前写入的旧记录 `account_id` 为空，作为共享历史对所有账号可见，不会被隐藏。

## 闲鱼管家（AI 助手浮窗）

面板右下角的「助手」按钮打开一个常驻浮窗，和「内容决策」「闲鱼猎手」共用同一套浮窗形态：统一图标、可拖动标题栏、右下角缩放、双击回右下角，位置尺寸记在 `localStorage`（`dsh.vyra.assist.xianyu.box.v1`）。默认尺寸比早期版本放大约 20%，旧版 320×360 的本地记录按 v2 重新落位。

浮窗背后是一条**真实的 DSH 会话**，不是插件自制的聊天框：

- 会话由宿主 `sessionController` 创建，挂在「闲鱼管家」预设（`xianyu-butler`）下；标题是「闲鱼管家」或带时间的「闲鱼管家 · HH:MM」，在左侧会话列表里也能找到
- 预设给管家完整 `xianyu_*` 工具面（查会话、读聊天、看订单、管卡券、发布 / 草稿 / 预检 / 改价 / 下架、发货等），技能限定为客服 / 夸克网盘 / 百度网盘三个内置技能
- 在开启「智能体团队协作」的根会话中，根智能体可以用 `subagent` 的 `agent_preset: "xianyu-butler"` 把管家创建成队友；预设自带 `list_agents` / `send_message` / `wait_agent` 通信工具，共享任务板由团队模式动态注入
- 管家面向**卖家本人**，开场提示和能力卡片只是上下文，不画成用户气泡；真正操作由模型调用工具完成，不可逆操作会在人格提示里先说明再执行
- 正文和输入框直接用宿主会话组件，模型选择、上传、停止、流式输出都由宿主提供
- 会话默认工作目录是 `~/.dsh/xianyu-delivery/butler`，不会混进卖家的项目工作区

**会话按登录账号持久化**在插件库的 `settings` 里（`butler.session.<account>`），历史清单在 `butler.history`，选中的模型在 `butler.model`。关闭客户端或重启 DSH 后再打开浮窗，会自动接回该账号上次的会话；如果会话在宿主里已不存在，会提示并在右侧「新建会话」重开。

浮窗右上角：

- **历史**：列出管家相关的真实 DSH 会话（预设为 `xianyu-butler`、标题符合「闲鱼管家」且非定时任务会话、或插件记录过的会话），按最后发言时间排序，显示当前 / 运行中 / 时间；点一条即可切回并在同一条会话里继续
- **新建会话**：创建一条新的管家会话并切换；旧会话不删除，仍在历史与左侧列表里
- 切换闲鱼账号时按账号各用各的映射，不会把 A 账号的管家会话带给 B 账号

> 需要宿主支持 `agentPresets` 与 `sessionController`；不满足时浮窗会显示具体原因，不会假装打开。

## 单实例

插件只允许一个常驻 IM 进程（`worker.py serve`）。它用 `~/.goofish-cli/serve.pid` + `serve.lock` 做单例：后启动的实例若发现已有活跃 serve（30 秒内有心跳），会安静让位退出，而不是再连一条 IM。

多个 serve 同时连 IM 会被平台判定异常抓取，直接导致会话分页返回 `400 flow controled`——表现就是会话列表只剩几条系统通知会话、真实买家会话全丢。单例锁是为了从根上避免这件事。

已有的 serve 进程死掉（心跳超过 120 秒）或被杀时，新实例会立即接管。

> **0.11.16 修复**：以前「主人」如果 WS 已断但进程还活着，心跳会继续续、新实例永远被挡回，导致 IM 通道永久 `ready=false`、发货全部 `send_failed`（2027-01-01 现场：遗留 serve 活了 30 小时）。现在：WS 断开（reader 结束）→ 该 serve 不再续心跳、主动退出并释放槽位；宿主侧 `im.js` 被顶替后也不再永久停摆，每 60 秒探测一次，对方心跳过期即自动接管。

## 配置

`cordis.patch.yml` 示例：

```yaml
- insert:
    - id: xianyu-delivery
      name: 'dsh-vyra-xianyu-delivery'
      config:
        pollSeconds: 60           # 订单轮询（发货）
        chatPollSeconds: 15       # 会话轮询（自动回复）；代码默认值是 120
        mode: send_then_confirm   # 或 confirm_then_send
        blockRefund: true
        blockZeroAmount: true
        sendIntervalMs: 60000
        watchEnabled: false       # 示例值；实际看库里的 watch.enabled（默认开启）
        ai:
          # AI 自动回复总开关不在这里：默认关闭，用面板「客服」页打开。
          mode: dsh               # dsh / api / 留空自动
          agentPreset: ''         # Agent Manager 里的 agent id；留空用 builtin
          provider: ''            # 留空用 profile 默认模型
          model: ''
          skillsDir: ''           # 留空默认 ~/.dsh/skills
          extraSkillDirs: ''      # 额外技能目录，逗号/分号/换行分隔
          cooldownSeconds: 8
          maxRepliesPerChat: 8
```

常用键与默认值（`index.js` 内置默认值优先于被 YAML 覆盖）：

| 键 | 默认 | 说明 |
|---|---|---|
| `pollSeconds` | `60` | 订单轮询间隔（秒） |
| `chatPollSeconds` | `120` | 会话兜底轮询间隔（秒）。`cordis.patch.yml` 里写的是 `15`，实际生效以 YAML 覆盖后的值为准 |
| `mode` | `send_then_confirm` | 发货顺序，也可 `confirm_then_send` |
| `blockRefund` | `true` | 退款订单不发货 |
| `blockZeroAmount` | `true` | 0 元订单不发货 |
| `sendIntervalMs` | `60000` | 两次发货之间的最小间隔 |
| `authKeepaliveSeconds` | `480` | 登录保活间隔（秒） |
| `dataFile` | `~/.dsh/xianyu-delivery/data.sqlite` | SQLite 数据文件 |
| `imageCacheDir` | `~/.dsh/xianyu-delivery/image-cache` | 商品图本地缓存目录；删除后强制刷新或浏览器缓存过期时会重新下载 |
| `cliCommand` | `uv` | 拉起 worker 的命令 |
| `multiMessageDelayMs` | `500` | 模板里 `######` 拆成多条消息时的发送间隔 |
| `watchEnabled` | — | 配置里写这个键**不生效**；实际开关在数据库 `watch.enabled`，默认「开」，由面板「实时」开关 / `setWatch` RPC 修改 |
| `netdisk.provider` | `quark` | 默认网盘；也可 `baidu`。每单会优先用卡券来源指定的 provider |
| `netdisk.timeoutMs` | `60000` | 网盘 CLI 超时（毫秒） |

`ai` 配置还支持：

| 键 | 默认 | 说明 |
|---|---|---|
| `ai.enabled` | — | **旧键，回复链路不再读取**。AI 默认关闭；面板「客服」页写入数据库 `ai.autoReply`（默认 `0`）才是总闸。还需要虚拟商品、单商品 AI、绑定启用客服同时满足 |
| `ai.mode` | `''`（auto） | `dsh` 用 DSH Agent；`api` 直连 OpenAI 兼容接口；空串自动选可用的 |
| `ai.agentPreset` | `''` | 指定 DSH 预设；面板可覆盖，留空用内置客服预设 |
| `ai.provider` / `ai.model` | `''` | 模型路由；客服自己可配 `provider:model` |
| `ai.skillsDir` | `~/.dsh/skills` | 额外的技能根目录 |
| `ai.extraSkillDirs` | `''` | 额外技能目录，支持 `,` `;` 换行分隔、`~` 与 `%ENV%` |
| `ai.cooldownSeconds` | `8` | 同一会话冷却 |
| `ai.maxRepliesPerChat` | `8` | 同一会话最多连续回复条数 |
| `ai.useDshWorkspace` | `false` | 设为 `true` 才注册「闲鱼客服」DSH 工作区并把客服会话挂进去；默认不建工作区 |
| `ai.baseUrl` / `ai.apiKey` / `ai.model` | — | 直连 OpenAI 兼容接口的三件套（`api` 模式或最后兜底） |
| `ai.temperature` | `0.6` | 生成温度 |
| `ai.maxTokens` | `600`（直连兜底 `300`） | 生成 token 上限 |
| `ai.timeoutMs` | `45000` | 直连接口超时（毫秒）；DSH Agent 侧为 90 秒 |
| `ai.maxReplyChars` | `300` | 回复长度上限，超出截断并加省略号 |
| `ai.handoffKeywords` | 内置关键词 | 转人工关键词；面板可覆盖 |
| `ai.askOwnerPolicy` | `ask` | `ask` = 私信卖家 + 建待处理；`log` = 只记日志 |
| `ai.askOwnerHoldingReply` | `true` | 转人工 / 击穿底价时是否先发固定安抚话术「我确认一下再答复你，稍等」 |

## 卡券（自动发货发的内容）

卡券就是**发给买家的那串内容**，按商品绑定。三种模式：

| 模式 | 说明 | 适合 |
|---|---|---|
| `pool` 池型 | 多条库存，每单消耗一条；支持单独一行 `---` 分隔，也支持面板「每行一条」自动转成 `\n---\n` | 一次性卡密 |
| `reuse` 复用型 | 一条链接反复发，不消耗 | 固定网盘分享链接 |
| `generate` 生成型 | 每单调用网盘 CLI 现做一条新链接（夸克或百度，取决于商品来源配置） | 7 天 / 单次有效的分享 |

面板卡券页会显示每种模式的 **总量 / 已用 / 剩余**（生成型显示「按需」）。

- 买家拍下 → 插件取该商品卡券的内容 → 按模板发出去 → 确认发货
- 一个商品（+规格）只能匹配一张启用的卡券；0 张或多张都会拒绝发货（`no_card` / `ambiguous_card`）
- 支持多规格（按订单规格精确匹配，匹配不到用通用卡券）
- 生成型失败会明确记成 `blocked` + `generate_failed:<原因>`，写入发货异常队列并通知，不会假装发过
- 不配卡券，订单页仍能看到订单，但自动发货会跳过（`blocked` / `no_card`）

卡券列表里每行都有「编辑 / 停用 / 删除」：编辑会载入表单，停用后该商品不再自动发货，删除直接移除。`updateCard` 支持改名称、内容、模板、规格、启用状态、模式等。

**网盘商品示例**（内容里不要写「网盘」「微信」等敏感词）：

```
链接：https://pan.quark.cn/s/1cc79adb8f0e?pwd=xfrJ
提取码：xfrJ
有效期 7 天，过期联系我补。
```

多条库存这样分隔：

```
链接：https://pan.quark.cn/s/aaaa?pwd=1111
提取码：1111
---
链接：https://pan.quark.cn/s/bbbb?pwd=2222
提取码：2222
```

通过面板 RPC 或直接写库：

```bash
curl -X POST http://127.0.0.1:<port>/api/xianyu-delivery/rpc \
  -H 'content-type: application/json' \
  -d '{"op":"addCard","itemId":"<闲鱼商品ID>","name":"卡密","type":"data","mode":"reuse","content":"CARD-A\n---\nCARD-B"}'
```

可选参数：

| 参数 | 说明 |
|---|---|
| `specName` / `specValue` | 多规格商品按订单规格精确匹配；不填则为该商品的通用卡券 |
| `template` | 发送模板，支持 `{card}` `{order_no}` `{item_id}` `{buyer_nick}` `{spec}` `{quantity}` |
| `mode` | `pool` / `reuse` / `generate`；`addCard` RPC 默认 `pool`，面板快速配置默认 `reuse`，示例里显式写了 `reuse` |

模板里的 `######` 会被拆成多条消息发送（每条间隔 `multiMessageDelayMs`，默认 500ms）。

卡券条目之间用**单独一行 `---`** 分隔；条目内部可以多行（网盘链接 + 提取码）：

```text
链接：https://pan.quark.cn/s/xxxxxxxx?pwd=abcd
提取码：abcd
有效期 7 天，过期联系我补。
---
链接：https://pan.quark.cn/s/yyyyyyyy?pwd=efgh
提取码：efgh
有效期 7 天，过期联系我补。
```

卡券来源 `card_sources` 按 `(item_id, spec_value, provider, account_id)` 唯一；`setCardSource` 保存前会真实解析网盘路径（同一路径复用 fid），并回填生成型卡券。纯卡密商品走 `code` 校验模式，不会被网盘链接规则误伤。

## 订单状态

| state | 含义 |
|---|---|
| `completed` | 卡密已发，平台已确认发货 |
| `sent` | 卡密已发，确认接口尚未成功 |
| `confirm_failed` | 卡密已发，确认失败，定时重试确认 |
| `send_failed` | 卡密已消费但发送失败，需人工补发 |
| `partial` | 多数量订单只发出了一部分（卡密不够或中途失败），需人工补发剩余 |
| `blocked` | 未发货：无卡券 / 卡密耗尽 / 敏感词 / 退款 / 0 元 / 内容校验不过 / 网盘生成失败 / 客服关掉自动发货等 |
| `closed` / `done` | 平台同步订单的已关闭 / 已完成状态，不需要插件再发货 |
| `pending` | 平台已付款、等待插件发货 |

## 收消息与自动回复

插件常驻一个 `worker.py serve` 进程：**一条 IM 连接**同时负责收推送、拉历史、发消息。

```
serve 进程 ── 收推送 ──▶ handleImEvent ──▶ 发货 / 交给 Agent
          ── chats / history / send（同一条连接，不再起新进程）
```

这么做解决了两件事：

- **不再互踢**：以前每条 `send`/`history` 都会新开连接，把常驻监听踢下线；现在全走同一条
- **快**：以前每条命令要 `uv run` 起一个 Python（1~2 秒），现在同一进程内往返约 100~600ms

收到的每条消息：历史里有新订单号 → 发货；最近一条**带文本**的买家消息 → 交给客服 Agent 回复（下单卡片没有文本，会往前找到真正的提问）。

兜底轮询仍在（默认 120 秒，示例配置是 15 秒）：进程重启、事件漏掉时补一轮。

面板「实时」开关只控制要不要处理推送事件，通道本身始终保留；实际开关值存在数据库 `watch.enabled`（默认开启）。

**会话商品**：会话本身带 `itemId`（从会话扩展里取），所以买家从聊天列表点进来也能定位商品；订单和商品卡片是兜底。回复前还会用 `pickVerifiedItemId` 校验候选商品属于该买家，避免拿错商品回答。

### 会话列表与流控

会话列表来自 IM 分页接口（`/r/Conversation/listNewestPagination`）。闲鱼对流控非常敏感，被限时会回 `400 flow controled`，此时只剩 mtop 的 HTTP 兜底——而那份**只有系统通知会话**（通知消息 / 闲鱼精选 / 交易消息…），不含真实买家。

所以插件做了几件事：

- **不把残缺当完整**：HTTP 兜底的列表会标 `partial`，`chats.fullSyncAt` 不会因此置位，真实买家下次能补回来
- **有消息即有会话**：买家一开口，`handleConversation` 就把会话元信息（昵称、最后一条、时间）写进 `chat_meta`，即使会话列表拉不到它，面板也能看见
- **打开会话补全**：本地缓存不足 20 条时自动去 IM 拉最新 300 条，不会停在「只有几条」；列表始终显示**最近**的 n 条，不是最旧的 n 条
- **发送撞上流控**：`400 flow controled` 时指数退避（5→10→20→30 分钟），冷却后重试

### 会话显示的名字

列表里的名字按这个顺序取，**永远不会是「买家 1500」这种 ID**：

1. **可信昵称**——来自消息里对方的 `send_user_name`（文本消息优先，其次提示类 14，最后才是订单/评价卡片），或 IM 的 `user.query` 返回的昵称
2. **系统会话的类型名**——互动消息 / 热门活动 / 评价消息 / 交易消息 / 通知消息。这类会话本来就不是人（peer id 是 `9`、`69`、`1500` 这种伪 id），显示 ID 只会让人更困惑
3. **官方号自己的名字**——「闲鱼无忧卖」「AI搜索」这类，闲鱼 App 里也叫这个
4. 实在不知道：显示「闲鱼买家」

几个坑都处理了：

- **商品类目不昵称化**：平台会把类目塞进会话扩展（`squadName_<peer>`），曾经让一堆不同买家都叫「软件/网站开发」。现在这个字段**不再当昵称用**
- **商品标题不当昵称**：`reminderTitle` 有时是商品标题，和 `item_title` 相同就丢弃
- **脏名字会自愈**：库里已有的系统文案/类目名会被清掉，不再「保留已有值」地留一辈子
- **缺名字会自动补**：`enrichChatNicks` 对没有可信名字的真买家会话调一次 `user.query`（每个会话 30 分钟最多一次，串行 + 间隔 800ms，避开风控），补到就写库；登录成功后也会立刻补一轮
- **头像请求顺带补名**：面板本来就要给前几个会话查 `user.query` 拿头像，顺手把 `nick` 存进 `chat_meta`

## 客服配置与 AI 回复

客服是插件的实体，**全局共享**（所有账号通用），一个客服可以覆盖多个商品：

| 字段 | 说明 |
|---|---|
| 名称 | 用于 DSH 会话标题前缀 |
| 系统提示词 | 留空用内置客服模板 |
| 技能 | 商品资料写在技能里，回复时整段注入 |
| 模型 | 留空用 profile 默认；可填 `provider:model` |
| 自动发货 | 关掉后该商品的订单不会自动发货（`service_auto_deliver_off`） |
| 发货模板 | 可选，支持 `{card}` `{order_no}` `{item_id}` `{buyer_nick}` `{spec}` `{quantity}` |
| 工具 | 客服只能保留只读 `xianyu_*` 工具，并额外获得 `send_buyer_reply` / `ask_owner_for_help`；写工具（发货、改价、发布等）会被丢掉并在界面红字提示 |
| 启用 | 必须处于启用状态；未绑定或停用的客服不会参与 AI 回复，也不再全局兜底 |

流程：

1. 「客服」页新建/编辑客服，并打开全局 AI 开关（默认关闭）
2. 「商品」页把商品设为虚拟商品，绑定客服、打开单商品 AI、填写商品资料与议价底线
3. 买家发文本消息 → 校验「虚拟商品 + 全局开 + 单商品开 + 客服绑定且启用 + 运行环境可用」→ 技能 + 最近对话 + 商品上下文 → 生成 → 安全校验 → 发送；任一条件不满足就按人工处理，实物商品永远人工

**客服会话**：一个会话对应固定会话 ID `xianyu-<cid>`，标题设为 `【客服名】买家昵称 · 商品`（商品标题最多 18 字或「商品尾6位」）。默认**不再注册**「闲鱼客服」DSH 工作区，聊天记录统一在插件的「客服 → 对话记录」里查看；旧部署可设 `ai.useDshWorkspace: true` 恢复挂载。

**技能与工具**：客服提示词和技能正文写进 Agent 的**系统提示段**（`systemPrompt.section`），续写时依然存在；允许的工具用 `tools.restrict({ allow })` 真正限制。

配置项（`cordis.patch.yml`）：

```yaml
ai:
  # AI 总开关在面板「客服」页（数据库 ai.autoReply，默认关闭），不在这里。
  mode: dsh            # dsh = DSH agent；api = 直连 OpenAI 兼容接口
  agentPreset: ''      # Agent Manager 里创建的 agent id；留空用默认
  provider: ''         # 留空用 profile 默认模型
  model: ''
  skillsDir: ''        # 默认 ~/.dsh/skills
  extraSkillDirs: ''   # 额外技能目录，逗号/分号/换行分隔（见下）
  cooldownSeconds: 8
  maxRepliesPerChat: 8
```

技能扫描：`skillsDir`（默认 `~/.dsh/skills`）、`~/.dsh/market/skills`、`~/.agents/skills`、`~/.claude/skills`、`extraSkillDirs` 里列的目录，以及插件自带的 `builtin-skills/`。

**`extraSkillDirs`** 用来扫散落在各个项目仓库里的技能，不必复制进 `~/.dsh/skills`：

```yaml
  extraSkillDirs: 'D:\work\my-skills, ~/notes/skills; %USERPROFILE%\shared\skills'
```

- 分隔符：逗号、分号、换行都行；空项自动忽略
- 支持 `~`（展开成用户主目录）和 `%ENV%`（Windows 环境变量）
- 面板「客服」页的技能列表**和 Agent 读技能用的是同一组目录** —— 所以这里加的目录里的技能，勾选了就一定读得到

### 内置技能

插件随包带三个技能，新建客服时默认勾选：

| 技能 | 内容 |
|---|---|
| `xianyu-customer-service` | 客服完整流程与原则：先查再答、发货、议价、禁止项、常见问题 |
| `baidu-drive` | 百度网盘上传/分享；**不含任何账号或令牌**，用户自己安装 CLI 并登录 |
| `quarkclouddrive` | 夸克网盘上传/分享；同样不含账号或令牌 |

网盘技能里只写操作方式和认证步骤，实际凭证由用户在本机 CLI 里配置。

新建客服的默认值（可改）：

- 系统提示词：一份可直接修改的客服配置模板（商品信息、常见问题、规则）
- 发货模板：`{card}` + 有效期说明
- 技能：上面三个
- 工具：全部 `xianyu_*` 工具默认可选，实际生效时只保留只读工具 + 客服专用回复 / 求助工具
- 模型：下拉框，列出 DSH 里已配置的 provider/model；留空用 profile 默认

**发图片**：回复里写 `![](图片URL)`，插件会拆成「文本 → 图片 → 文本」发出去。图片必须是公网可访问的 URL（例如 `xianyu_get_item` 返回的商品图），本地截图需要先上传到某个可访问地址。

**回复结构**：客服提示词按层写进 Agent 的系统提示——角色 → 规则 → 当前商品（标题/ID）→ 技能正文，并带议价底线提示。

### AI 安全护栏

- **人工接管**：卖家在闲鱼里亲自给某个买家发消息后，该会话进入 30 分钟接管窗口（`MANUAL_WINDOW_MS`），期间 AI 不回复；卖家继续发言会续期；可在聊天页手动释放（`manualControl` / `releaseManual`）。
- **意图拦截（进模型前，仅虚拟商品且 AI 已开启时）**：`classifyBeforeAi` 先用规则拦退款、投诉、维权、律师、索要提示词等话题；命中后不调用 AI，建待处理并通知卖家，通道可用时发固定安抚话术「我确认一下再答复你，稍等」。`askOwnerPolicy` 默认 `ask`，设为 `log` 时只记日志不打扰卖家；同一会话 10 分钟内重复求助会节流。
- **价格底线（出模型后，仅虚拟商品 AI 生效）**：商品可设「议价底线（元）」与「最大让价（元）」（需 `maxDiscount < minPrice`；最大让价目前仅存库）。生成回复后再用 `checkPriceFloor` 检查，击穿底线则不发，改为转人工 + 固定话术，回复审计记为 `blocked`。提示词和 `xianyu_get_item` 也会带上底线。
- **回复审计**：每次回复记入 `reply_log`，状态有 `pending` / `sent` / `failed` / `silent` / `ask_owner` / `blocked`，聊天页显示最近 6 条；`replyLog` / `replyLogStats` 可查询统计。
- **手动测试**：客服卡片上的「测试」用 `aiDryRun` 跳过冷却并带商品上下文，只给卖家看，不发买家。
- **每日自检**：AI 总开关开启时，启动后约 5 分钟做一次，之后每 24 小时一次（`shouldSelfCheck`）；失败会触发 `selfcheck_failed` 通知。AI 默认关闭时不跑自检。

注意：自己发的不回；同一会话 3 秒内的连发合并；回复失败只记日志，不伪造成功。

### 回复动作与诊断

聊天页底部「最近消息处理」会写明没回复或失败的原因：

| action | 含义 |
|---|---|
| `replied` | 已生成并发送 |
| `no-reply:manual` | 卖家接管窗口内，AI 不插话 |
| `no-reply:ask_owner` | 规则拦截或 AI 求援，转人工（`ask` 策略） |
| `no-reply:ask_owner-log` | AI 求援，但策略为 `log`，只记日志 |
| `no-reply:silent` | 模型判断这轮不应回复 |
| `no-reply:no-item-context` | 会话没有商品上下文（买家需从商品页发起聊天） |
| `no-reply:agent-unavailable` | DSH Agent / llm / 接口均不可用 |
| `no-reply:no-service` | 没有启用的客服 |
| `no-reply:cooldown` / `no-reply:max-replies` | 触发冷却或条数上限 |
| `no-reply:no-reply-channel` | 宿主 llm 与直连接口都没产出回复 |
| `no-reply:empty-reply` / `no-reply:agent-empty` | Agent 没交出回复且兜底也失败 |
| `no-reply:<其它错误>` | 具体的接口/模型错误 |
| `blocked:price-floor` | 回复击穿议价底线，被拦截 |
| `send-failed:<原因>` | 生成成功但发送失败（闲鱼接口报错/限流） |
| `hint:new_msg` | 收到「有新消息」通知，但历史里最新一条不是买家文本 |
| `hint:card` | 收到卡片/系统提示，历史里既没有订单号也没有买家提问 |

闲鱼的推送经常只给一条「有新消息」通知（`new_msg`，不带正文）。插件收到这种通知会拉一次会话历史：历史里有新订单号就发货，最新一条是买家文本就交给客服，所以不依赖推送正文。

**自动回复仅支持从商品页发起的会话**：买家需点商品页的「联系卖家」才能触发自动回复。从聊天列表直接点进来的会话没有商品上下文，闲鱼 IM 协议限制无法建立新会话（诊断会显示 `no-reply:no-item-context`）。虚拟商品场景下买家咨询都是从商品页发起的，这个限制不影响正常使用。

### AI 通道与兜底

- `ai.mode = dsh`：优先用 DSH Agent；Agent 没交出回复时，先退宿主 `llm` 服务，再退直连 OpenAI 兼容接口（需 `baseUrl/apiKey/model`）。
- `ai.mode = api`：只走直连 OpenAI 兼容接口。
- `ai.mode` 留空：自动按环境可用性选择。
- 商品 / 客服可指定模型，格式 `provider:model`；模型下线会校验并回退默认模型。
- 每次回复会写进 `reply_log`，并且聊天页展示最近处理结果，方便定位「为什么不回」。

## Agent 工具

插件把闲鱼能力注册成主 Agent 可调用的工具（共 18 个）：

| 类 | 工具 |
|---|---|
| 读 | `xianyu_list_chats` `xianyu_read_history` `xianyu_list_items` `xianyu_get_item`（含议价底线） `xianyu_list_orders` `xianyu_order_detail` `xianyu_list_cards` `xianyu_list_netdisk_sources` |
| 写 | `xianyu_send_message` `xianyu_deliver` `xianyu_add_card` `xianyu_save_service` `xianyu_bind_item` `xianyu_publish_item` `xianyu_draft_item` `xianyu_preflight_draft` `xianyu_update_item_config` `xianyu_netdisk_link` |
| 配置 / 发布 | 同上 |

**客服工具策略**（`lib/tool-policy.js`）：`resolveCsTools` 只允许只读工具（8 个）+ `send_buyer_reply` + `ask_owner_for_help`，任何写工具或未知工具都会被丢弃并回到面板红字提示；勾选为空时默认给全部只读工具。客服 Agent 不能发货、改价或发布商品。

配置类工具让你在 DSH 里一句话完成初始化，比如：

> 新建一个客服叫「网盘客服」，提示词是……，技能用 quarkclouddrive；把商品 1095350203107 绑到它；卡券用这条夸克链接，复用型。

模型会依次调用 `xianyu_save_service` → `xianyu_list_cards`（拿 id）→ `xianyu_bind_item` → `xianyu_add_card`（记得带 `mode: "reuse"`）。

写操作直接作用在真实账号上（会真实发送/发货/发布），工具描述里已写明。

## 面板

插件在侧边栏加一个「闲鱼客服」入口。面板顶部显示当前登录账号（昵称已解码）、账号下拉框、状态摘要与 `实时 开/关`；未登录或过期时才显示「扫码登录」，有登录态时可「退出」。主区域标签为 **商品（首页）/ 聊天 / 订单查询 / 客服 / 网盘 / 设置**，每 5 秒自动刷新：

- **商品（首页）** — 平台在售、本地配置与草稿合并视图；可按 全部 / 在售 / 待完善 / 已下架 / 草稿 / 发布失败 筛选、搜索、同步平台。发布新商品降到页面底部（可选）；商品卡片显示实物/虚拟类型、资料或发货准备度；点卡片进入**商品详情**
- **聊天** — 人工优先的会话列表（头像、昵称、未读、时间）+ 聊天记录；可直接回复买家；可查看最近 6 条 AI 审计，并在人工接管时显示状态 / 释放 AI；会话头部可打开「商品资料」；「待处理」弹窗同时展示 AI 转人工任务和本店买家待回复会话（买家原话、打开会话、标记已处理）。「待回复」红标、计数、置顶与「只看待回复」只认本店商品会话里买家最后发来的文字，买家侧会话与平台系统通知不算
- **订单查询** — 只读闲鱼订单和平台状态，不展示插件虚拟发货状态，也不在插件里发货
- **客服** — 全局 AI 开关（默认关闭，仅虚拟商品）+ 客服配置的新建 / 编辑 / 删除、技能、自动发货、测试 AI 回复、对话记录；实物商品不接 AI
- **网盘** — 夸克 / 百度授权；扫描网盘目录/文件形成虚拟商品列表；映射到闲鱼商品（自动转为虚拟并创建生成型卡券）；解除映射；配置期测试生成；底部列已映射来源
- **设置** — 卡券管理显示开关（默认隐藏）、AI 设置入口、导入导出、通知设置（选 dsh-im 机器人 / 投递目标、事件、测试、未送达记录）

发货记录一级页、准备情况清单和「一键配置一个商品」入口已移除；卡券配置仍保留在设置打开后的高级页里，供虚拟商品使用。

### 商品详情

商品详情分四块：

1. **平台数据**：只读展示图片、完整描述；可真实改描述；只有平台 `statusCode === '0'` 时允许改价；支持「擦亮」（`itemPolish`）、下架（二次确认，`itemDelist`）、查看发布历史
2. **本地配置**：先选商品类型（实物 / 虚拟）；实物只显示商品资料和议价参考，不显示客服 / AI 配置；虚拟商品才可绑定客服、打开单商品 AI、配置网盘/卡券。议价底线和最大让价按**元**填写；保存走 `updateItem`（带 `expectVersion` 乐观锁），并校验 `maxDiscount < minPrice`
3. **准备情况**：实物检查商品资料（成色、尺码、瑕疵、配件、发货方式等）；虚拟检查「商品资料 + 虚拟发货映射」，并显示客服 / AI / 议价底线等可选项；不再把卡券当实物商品的必选项
4. **发布记录**

### 发布与草稿

- 「发布新商品」弹窗输入标题、描述、图片（1–9 张 png/jpg/webp，dataURL 存到 `~/.dsh/xianyu-delivery/uploads`，单张 ≤12MB）、价格 / 原价、发货方式（无需邮寄 / 包邮 / 一口价 / 按距离计费 / 运费模板）、可选类目推荐（`categoryRecommend`，仅按标题）
- 表单自动保存草稿（800ms 防抖），可按草稿 id 恢复；草稿状态有 `draft` / `publishing` / `submitted` / `failed` / `unknown` / `archived`
- 发布前必须过 `preflightDraft`：
  - 标题为空 / 超长（平台上限，兜底 30）
  - 描述为空 / 超长（发布 1500，编辑 5000）
  - 图片缺失 / 超过数量 / 扩展名不对 / 为空
  - 价格为空或非法；原价 ≥ 现价（可议价 0 元特例除外）
  - 类目未确定（不会静默兜底）
  - 「一口价」必须填邮费 0–1000
  - 非鱼店（`isFishShop === false`）不支持运费模板
  - GPS 经纬度非法
  - 平台能力未知
  - 警告项：未设议价底线 / 客服 / 卡券，需要确认「仍然发布」
- `draftPublish` 通过预检后先 CAS 占位，再调用发布；结果不明时标为 `unknown`，**必须人工 `draftResolve` 确认，绝不自动重试**；已提交的草稿不能删除（`draftDelete`），可归档（`draftArchive`）
- 图片保存 / 预览只接受图片扩展名且 ≤12MB；注意 `imagePreview` 在登录状态下能读取任意本机图片路径

## 导入导出（换机器）

「导入导出」页把当前账号的业务配置打包成一个 JSON 文件（`kind: 'xianyu-delivery-config'`，version 1），拷到另一台机器再导入。解决的是「换服务器/重装后从头配一遍」的麻烦。

**导出内容**：当前账号的客服、卡券、网盘来源（商品 / 规格 / provider / 路径 / 策略 / 有效期）、商品（商品 ID、标题、客服绑定、知识、技能、AI 开关、网盘路径 / provider **但不含议价底线 / 最大让价**）、最近 100000 条发货记录（内容 / 状态）。

**不含**：登录态（cookie 无法跨机器解密）、聊天记录、草稿、分享台账、订单快照——那些是本机/本账号的特有状态，搬过去只会污染。未登录时拒绝导出。

**导入**落到当前登录账号名下：

- **合并**（默认）：同名客服复用；同 `(商品,规格,provider)` 的网盘来源覆盖；商品合并并按客服名重映射 `service_id`；卡券按 `(商品,规格,名称)` 去重；发货记录按 `(订单号,序号,内容)` 去重；重复导入不虚增
- **覆盖**：先清空当前账号的卡券与网盘来源，再写入

客服按**名字**重映射到目标机的 `service_id`。导入前面板会显示文件里各类条数，确认后再写库。

## 网盘发货（生成型卡券）

支持**夸克网盘**与**百度网盘**两个 provider（`lib/netdisk/index.js`）：

- **夸克**：使用官方 Skill 自带的 `scripts/quark-drive.cjs`；在「网盘」页粘贴授权码（形如 `CAC-…`），保存后立刻自检。CLI 会按顺序搜索 `~/.agents/skills`、`~/.dsh/market/skills`、`~/.dsh/skills`、`~/.claude/skills`、`DSH_HOME`、旧版 `~/.quarkcd`、`~/.quarkclouddrive`、`<workspace>/.quark-install`、`quark-skill/pkg`。
- **百度**：使用官方 `bdpan` CLI（默认 `%LOCALAPPDATA%\bdpan\bdpan.exe` 或 `PATH`），浏览器授权（`--auth-confirmed`），只处理 `/apps/bdpan/` 下的路径；百度分享是付费接口，未开通会如实报错。

「网盘」页做三件事：

1. **授权**：夸克粘贴授权码 / 百度走浏览器授权，保存后立刻自检。
2. **配路径**：选商品（+可选规格）、选 provider、填网盘路径，例如 `开源项目资源/产品/wechat/weflow.zip`。保存前会**真的解析一次路径**，找不到就不让存；同一路径复用 fid；可选链接策略 `reuse`（默认）或 `fresh`，以及有效期天数。同一商品可以同时配置夸克和百度来源。
3. **测试生成**：按当前路径 / provider 生成一条真实链接，只显示给你看，**不会发给买家**。切换 provider 只影响视图 / 配置，不会清掉另一家的来源；`setCardSource` 会回填生成型卡券；`deleteCardSource` 按商品 / 规格 / provider 删除。

发货时的顺序是确定性的，不经过大模型：

```
商品+规格 → 选择 provider（来源指定优先，默认夸克）→ 网盘路径 → 逐级目录直查 fid → 创建/复用分享 → 实际访问校验 → 内容闸门 → 发送 → 确认发货
```

- **链接策略默认「复用链接」**：同一商品+规格+provider 复用未过期且校验通过的分享；剩余有效期少于 2 天会改为新建。`fresh` 表示每单新建。
- **内容闸门**（`lib/validate.js`）会拦下：占位文案（`待生成` / `暂无法` / `提取码：无` / `稍后补发`…）、厂商广告（`SVIP` / `去升级` / `uptoken`）、缺提取码、有效期与配置不符。卡券类只发卡密时走 `code` 模式，不会被链接规则误伤。
- 任何一步失败：**不发送、不确认发货、不记完成**，写入虚拟发货异常队列并推送通知给你；生成失败文案不会外发。
- AI 提示词里也会告知：同时配置两家时默认夸克，买家明确要百度时再用百度。

## 通知

通知已移入「设置 → 通知」，从 dsh-im 里选一个**已绑定的机器人 + 投递目标**，勾选后保存即可；支持新增 / 开关 / 删除规则、发送测试，并展示历史。无推送通道时不会占一级入口。

默认开启的事件（`lib/notify.js`）：`buyer_awaiting`（本店会话买家新消息待回复，实物 / AI 关闭时）、`new_order`（受管商品的新订单待发货，实物新订单需商品已被本插件接管）、`ask_owner`（AI 转人工）、`login_expired`、`channel_unstable`、`selfcheck_failed`，以及虚拟商品发货异常 `generate_failed` / `invalid_content` / `verify_failed` / `send_failed` / `card_exhausted`（另有 `test`）。`daily_digest` 仅保留关闭规则，不再展示。

- 同一类事件 **10 分钟内合并成一条**；`buyer_awaiting` / `ask_owner` 按会话、`new_order` 按订单节流；通知正文不含收货地址、手机号
- dsh-im 不可用或没配目标时不会静默丢弃：事件记为「未送达」，页面顶部显示未送达条数
- **如果机器人还没建投递目标**，页面会提示「还差目标配置」，按提示去「设置 → IM机器人」新建目标即可

## 数据

业务数据全部落在 `~/.dsh/xianyu-delivery/data.sqlite`：

商品图本地缓存位于 `~/.dsh/xianyu-delivery/image-cache/`（`imageCacheDir` 可改），不属于业务数据库；删除缓存目录后，强制刷新或浏览器缓存过期时会重新下载。

| 表 | 内容 |
|---|---|
| `orders` / `deliveries` / `cards` / `items` / `customer_services` | 业务主表（迁移只加列，不丢数据） |
| `settings` | 插件设置、管家会话映射等 |
| `chat_messages` | 会话消息镜像，保留 30 天，重启后仍可回放 |
| `handled_events` | 已处理消息/订单，替代内存去重表，保留 30 天 |
| `chat_state` | 每个会话的水位与最近处理过的订单 |
| `chat_meta` | 会话元信息（昵称、商品、最后一条、时间、未读） |
| `chat_control` | 人工接管窗口状态 |
| `reply_log` | AI 回复审计（状态、问题、回答、错误、耗时） |
| `pending_tasks` | 虚拟发货异常队列 + AI 转人工任务（转人工以 `ask_owner` 存储在聊天「待处理」展示） |
| `share_ledger` | 每次生成的分享链接台账（路径、fid、链接、有效期、是否校验通过） |
| `card_sources` | 商品（+规格）→ 网盘 provider / 路径 / 策略 / 有效期 |
| `order_detail_cache` | 订单详情缓存 |
| `im_channels` / `notify_events` | 通知出口与通知日志（日志保留 90 天） |
| `item_drafts` | 商品发布草稿与状态 |
| `item_detail_cache` | 商品详情缓存 |

进程侧的运行时文件（在 `~/.goofish-cli/` 下）：

| 文件 | 用途 |
|---|---|
| `cookies.json` / `cookies.json.lock` | 当前活动登录态（退出登录会删） |
| `accounts/<unb>.json` / `.meta.json` | 归档账号，退出后仍保留，可切回 |
| `im_token.json` | IM 访问令牌，切账号/退出时清掉 |
| `serve.pid` / `serve.lock` | serve 单实例锁（pid + 心跳时间戳） |
| `refresh-state*.json` | 自动刷新失败的时间与原因，用于 15 分钟冷却 |

上传的商品图片保存在 `~/.dsh/xianyu-delivery/uploads`。

## 调试与自检

**不打开面板也能看插件状态**（自动探测 DSH 的本地端口）：

```bash
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs status
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs events
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs chats
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs tick
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs cards
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs settings
```

**离线自检**（不需要 DSH）：

```bash
node --test "test/*.test.mjs"     # 测试：实物/虚拟硬闸、准备度、发货、网盘映射、通知、草稿发布、导入导出、AI 安全等
node test/self-check.mjs          # 发货状态机：幂等、卡密消耗、熔断、多规格、模板
node test/conversation-check.mjs  # 历史解析：下单卡片、自己发言、启动前消息
node test/client-check.mjs        # 客户端组件
node test/render-smoke.mjs        # 18 个界面场景渲染
node test/boot-check.mjs          # 用假 ctx 真正 apply 插件并走一遍 RPC（含导出→导入往返）
node test/im-check.mjs            # 常驻 IM 通道：复用连接、往返耗时
```

`test/render-smoke.mjs` 覆盖的 18 个场景键：`start`、`orders`、`chat`、`cards`、`items`、`services`、`bind-dialog`、`items+agent-dialog`、`order-detail`、`item-detail`、`product-dialog`、`publish-dialog`、`deliveries`、`login`、`netdisk`、`notify`、`pending`、`migrate`。

`test/cookie-guard.test.mjs` 与 `test/login-flow.test.mjs` 专门盯登录链路（需要 `uv`）：旧会话不得覆盖新登录、同一登录的 token 轮换必须落盘、退出登录后不得被后台进程「复活」、扫码必须等站点落定并验证、token 层过期不能算作「登录已过期」。

覆盖更新包括：草稿 / 预检 / 发布、商品配置、双网盘、人工接管 / 意图拦截 / 议价底线 / 回复审计、聊天控制等。

## 已知边界与不一致

- **Node.js 24+**：依赖内置 `node:sqlite`。
- 使用非官方闲鱼接口，存在账号限制风险（见下文「风险」）。
- **AI 默认关闭且只服务虚拟商品**：真正的总闸是数据库 `ai.autoReply`（面板「客服」页切换，默认 `0`）；还要求商品类型为虚拟、单商品 AI 打开、已绑定启用客服、运行环境可用。`ai.enabled` 是旧配置键，不再控制回复。开启时只处理开启之后的新消息，不追历史。
- **受管商品约束**：自动发货、AI 自动回复和新订单提醒只处理本插件接管过的商品（本地 `items` 配置、卡券或通过本插件提交上架的草稿）；平台同步来的未配置商品不会自动接管。同一商品有卡券管理绑定时卡券优先；暂停绑定也不会把订单交给本插件。实物聊天仍按「本店商品 + 买家最后发言」进入人工待处理，不受这条限制。
- **AI 不读取图片**：`latestBuyerText` 只认文本消息；只发图片 / 视频的买家消息不会触发 AI，也不会进入聊天「待回复」统计，需要人工查看会话。
- **待处理队列**包含 `ask_owner` 转人工任务和「本店商品 + 买家最后发言 + 未忽略」的待回复会话；聊天列表里的「待回复」统计、红标、置顶和筛选也使用同一口径。只发图片 / 视频的会话不算待回复；买家侧会话和平台系统通知也不算。虚拟商品自动发货失败仍写入 `pending_tasks` 并走通知，但不再出现在聊天「待处理」队列。
- **通知需要 dsh-im 投递通道**：没绑定机器人 / 目标时，通知只会记录为未送达，不会弹窗或推送；无通道时不必把它当核心入口。
- **卡券默认隐藏**：在设置里打开「显示卡券管理」后才出现卡券页。网盘映射会自动创建 / 更新生成型卡券；如果商品已有启用的非网盘卡券，映射会被拒绝，需先移除或改型。
- `cordis.patch.yml` 示例里 `chatPollSeconds: 15` 与代码默认值 120 不一致；`watchEnabled: false` 写配置不生效，实际看数据库 `watch.enabled`（默认开）。
- 导入导出 JSON 不含 `min_price` / `max_discount`，换机后议价底线与最大让价需要重新填。
- **`items.max_discount` 目前只存库不参与计算**；议价底线（元）会参与 AI 报价闸门。
- `imagePreview` 在登录状态下可读取任意本机图片路径，注意只在本机使用。

## 风险

使用非官方接口，违反闲鱼用户协议，存在账号被限制或封禁的风险。建议用小号，并自行评估平台规则变化。插件不做滑块破解、设备指纹伪造、账号矩阵。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
