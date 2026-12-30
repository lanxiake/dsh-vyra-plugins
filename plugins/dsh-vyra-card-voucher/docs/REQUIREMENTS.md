# 卡券管理插件（dsh-vyra-card-voucher）需求与设计详述

> 状态：需求已确认 · 含业务流程图与功能描述
> 最后更新：2026-12-23（第三轮：调价策略/抽屉/分页/主题/绑定改价/规范库）
> 配套：`docs/DESIGN.md`（总体设计）· `docs/TECH_SPEC.md`（技术设计）· `docs/CONVENTIONS.md`（开发规范）

## 1. 背景与目标

DeepSeek Harness 内新增独立插件「卡券管理」：对接卡易信/云鲲卡券站（商户 API 3.0），实现阿奇索式自动发货与商品管理。

目标一句话：**卡券站的商品能自动上架到闲鱼、买家拍下后自动取卡密发货、价格利润销量自动同步、内容合规、数据全留档。**

## 2. 角色与场景

| 角色 | 做什么 |
|---|---|
| 卖家（用户） | 选品→生成草稿→合规确认→发布→看订单→处理异常/改价/下架 |
| DSH Agent | 调 `voucher_*` 工具完成同样操作，写操作需 `confirm` |

### 2.1 端到端主流程

```mermaid
flowchart TD
  A[卡券站商品] -->|goods/getList| B[选品: 筛选/看利润/销量]
  B -->|勾选, 按加价规则算价| C[草稿]
  C -->|合规预检| D{合规?}
  D -- 否 --> C2[标记 blocked, 原因展示]
  D -- 是 --> E[人工点发布 confirm]
  E -->|worker publish| F[闲鱼商品]
  F -->|自动写绑定| G[绑定表: 闲鱼item ↔ Gid]
  G --> H[(买家拍下)]
  H --> I[待发货订单 NOT_SHIP]
  I --> J[轮询: 匹配绑定]
  J -->|无卡密| K[卡易信 order/create]
  K -->|cards[]| L[渲染卡密文案]
  L -->|worker send| M[发给买家]
  M -->|worker confirm| N[确认发货 delivered]
  N --> O[记利润/销量/价格历史]
```

### 2.2 选品流程

```mermaid
flowchart LR
  R[goodsRefresh] -->|goods/getList 分页| G[voucher_goods]
  G --> F[筛选: 关键词/分类/价格/拿货价/销量/上架状态/类型]
  F --> L[列表: 拿货价 → 闲鱼售价 → 利润]
  L -->|勾选| D[生成草稿]
```

### 2.3 异常/重试流程

```mermaid
flowchart TD
  S[processOrder] -->|异常| E1[state=failed, attempts+1]
  E1 --> W{attempts<3 且退避到期?}
  W -- 是 --> R[下一轮重试]
  R --> S
  W -- 否 --> N[人工事件 voucher_events / 通知]
  S -->|无绑定| B[跳过，不写订单或事件]
  S -->|绑定已停用| D1[blocked: binding_disabled]
  S -->|直充商品| T[blocked: goods_type_not_supported]
  S -->|卡密为空| Z[blocked: empty_cards]
  S -->|确认失败| C[delivering, 下轮只重试 confirm]
```

### 2.4 下架与改价流程

```mermaid
flowchart LR
  A[站内状态/价格变化] --> B{syncOffline / pricePreview}
  B -->|下架/无货| C[preview → confirm → item-offline]
  B -->|改价| D[preview 旧→新 → confirm → item-update]
  D --> E[写 voucher_price_history]
```

### 2.5 状态机

```mermaid
stateDiagram-v2
  [*] --> new
  new --> ordering
  ordering --> delivering
  delivering --> delivered
  delivering --> failed
  ordering --> failed
  new --> blocked
  new --> failed
  failed --> delivering: 重试成功
  delivered --> refunded: 退款
```

## 3. 功能描述（详述）

### F1 设置与账户
- 输入：appId、appSecret、apiBase、加价率/固定、模板、轮询、每批订单数。
- 行为：保存落 `voucher_settings`；优先级 库 > 配置文件；「测试连接」调 `getAccount` 显示余额；密钥只回显 `****`。
- 异常：未配置凭据时工具返回明确错误；余额不足发货时记 `balance_insufficient` 提示充值。

### F2 选品
- 输入：筛选条件（关键词、分类、站内状态、类型、上架状态、售价/拿货价区间、销量下限）。
- 输出：商品列表 + `sale_price`（闲鱼售价）+ 利润（`sale_price − stock_price`）。
- 规则：`goodsType=3` 直充显示但不进入可选草稿（发布前拦截）。
- 分页：每次刷新拉一页，可多次；`allCount/allPage` 提示剩余。

### F3 草稿与发布
- 草稿字段：标题（≤30 字）、描述、图片、售价、分类、合规结果。
- 去重：同 Gid 已有草稿/绑定则提示不重复。
- 发布：必须人工确认；先下图片再发布；成功写绑定；失败保留草稿 + 事件。
- 合规：见 F4，阻断即不可发布。

### F4 合规（闲鱼社区规范）
- 阻断级：外挂/破解/脚本、账号租售/代实名/接码、VPN/翻墙、刷量/刷单、代练/代充/代开、违规会员代充、赌博/色情/处方药/烟草、金融禁售、站外引流（微信/QQ/电话/二维码/私下交易）、绝对化用语。
- 警告级：缺「虚拟商品不退不换」、标题过长、疑似长数字串。
- 输出：`{ok, errors[], warnings[], hits[]}`，草稿与发布前都跑。

### F5 绑定
- 唯一：一个闲鱼商品只绑一个 Gid（`UNIQUE(xianyu_item_id)`）。
- 字段：闲鱼 ID/标题、Gid/商品名、拿货价、售价、利润、分类、模板、启停、在售。
- 操作：新建（选 Gid 带出名称/拿货价）、编辑、启停、上下架、删除。

### F6 自动发货
- 触发：轮询 `sold-list(NOT_SHIP)`（无公网地址，回调预留）；失败订单退避重试。
- 下单：`goodsId=Gid`、`count=quantity`、`outerNumber=order_no`、`safePrice=amount`、`sku=''`、`attach=[]`。
- 幂等：`outerNumber` 唯一；“已存在”回查 `orderDetail`。
- 发送：文本重试 3 次；确认失败保持 `delivering` 只重试 confirm。
- 幂等建单：`INSERT OR IGNORE`。
- 记账：成功写 `profit`、`recordSale`、绑定销量+1。

### F7 价格/利润/销售/分类同步
- 价格：`pricePreview` 只算；`priceApply` 需确认；写历史。
- 利润：订单 `amount − cost×qty`；商品展示 `闲鱼售价 − 拿货价`。
- 销量：站内 `salesCount` + 本地成交累计（绑定 `sales_count` 由订单累加）。
- 分类：站内分类（`getDirs` 目录）或商品字段；闲鱼侧由发布时平台识别。

### F8 下架
- 站内 `state≠1` 或无货 → 自动下架（需确认）；写事件；`on_sale=0` 可撤销。

### F9 订单与售后
- 列表：状态、卡密、利润、错误、重试/退款/作废。
- 退款/作废：**必须人工确认**（`confirm`），卡密已发后优先人工判断。

### F10 工具与面板
- 工具 `voucher_*`（见 TECH_SPEC §7）；面板六页签（选品/草稿/已上架/订单/价格/设置）。
- 面板交互：写操作弹确认；错误红字；成功绿字。

### F11 数据持久化
- 8 张表，见 TECH_SPEC §4；重启不丢；`data.sqlite` WAL。

## 4. 业务规则

| 规则 | 说明 |
|---|---|
| 加价 | 售价 = 拿货价 × (1+加价率%) + 固定加价 |
| 合规硬闸门 | 阻断级命中不可发布，不可降级 |
| 发布确认 | 人工确认或工具 `confirm=true` |
| 订单幂等 | 同一闲鱼订单只下一单卡券站单 |
| 卡密空不发货 | `cards` 为空 → 不发送不确认 |
| 退款/作废人工 | 写操作需确认 |
| 账号隔离 | 订单记录 `account_id` |
| 失败留痕 | `voucher_orders.error` + `voucher_events` |

## 5. 验收标准

见 `docs/REQUIREMENTS.md` §7（逐条可测）。本文件补充流程与功能细节，不重复列表。

## 6. 范围外

- 多卡/多 SKU 拆分发货。
- 自动恢复上架（先手动）。
- 退款自动申诉全流程。
- 商品变更 webhook。

---

## 7. 第三轮迭代需求（2026-12-23）

> 用户 6 点补充，均已落地并在真实 DSH 客户端验收。

| # | 需求 | 验收口径 |
|---|---|---|
| 1 | 调价按区间/成本利润阈值判定，接入卡易信调价页 `/inside/adjustPrice` 背后的实时调价接口并对比 | 不是每次上游变动都改闲鱼价：拿货价变动% ≥ `costChangeMinPct` 且 \|建议售价−当前售价\| ≥ `autoPriceMinDiff` 才触发；`minProfit`/`minMarginPct` 保底；面板「价格」页可拉取并查看逐条策略判定 |
| 2 | 商品详情改为右侧滑出抽屉 | 行点击从右侧滑出宽 640px 抽屉（遮罩 + 滑入动画），Esc/点遮罩/按钮关闭；展示定价、分类与关联、图片、描述/买前须知、原始字段、同步详情 |
| 3 | 所有列表支持分页（默认 20，可选 20/50/100） | 选品/草稿/已上架/订单/上游调价/价格变动/改价历史/事件/审计均服务端分页；翻页器含首/上/下/末页与每页条数下拉 |
| 4 | 下拉框/输入控件跟随深/浅主题 | 深色：底色 #18181b / 字 #fafafa，option #1f1f23 / #fafafa，`color-scheme:dark`；浅色：白底 / #111827。通过 MutationObserver 跟随 DSH 主题实时切换 |
| 5 | 修改闲鱼售价保存真实同步闲鱼；闲鱼分类回显不可编辑 | 绑定编辑中站内分类、闲鱼分类用只读 div 展示；改售价保存调 `saveBindingPrice`（`syncPrice=true` 时真实调用 worker `itemUpdate` 改价，成功才更新本地并写 `manual` 改价历史）；已下架商品明确拒绝且不写库 |
| 6 | 拉取闲鱼最新社区规范入库；AI 写标题/介绍时注入提示词并二次校验 | 规范文档 + 18 条《闲鱼社区信息发布规范》基线规则存本地库；`compliancePrompt` 生成含规则/文档/二次验证要求的提示词；草稿保存与发布前执行二次校验并展示命中项/出处 |

### 7.1 调价策略流程

```mermaid
flowchart LR
  A[卡易信调价页 /inside/adjustPrice] -->|POST /inside/getAdjustPrice 无签名| B[拉取上游调价记录]
  B --> C[写 voucher_upstream_price_changes + 更新本地拿货价]
  C --> D{有绑定且启用?}
  D -- 否 --> E[仅记录，不改闲鱼]
  D -- 是 --> F[建议售价 = max(加价公式, 保底价)]
  F --> G{拿货价变动% ≥ 阈值 且 价差 ≥ 最小价差?}
  G -- 否 --> H[skip + 原因]
  G -- 是 --> I[apply：人工确认或 autoPriceSync 自动调闲鱼 itemUpdate]
```

### 7.2 合规与 AI 文案流程

```mermaid
flowchart TD
  A[同步闲鱼规范] --> B[官方协议页 4 份 + 内置 18 条规则]
  B --> C[(voucher_compliance_docs / voucher_compliance_rules)]
  D[草稿编辑器「AI 文案提示词」] --> E[compliancePrompt: 商品信息 + 规则 + 协议文档 + 二次验证要求]
  E --> F[交给 AI 生成标题/内容]
  F --> G[「校验合规」或保存草稿]
  G --> H[complianceCheck 按 DB 规则二次校验]
  H --> I{通过?}
  I -- 否 --> J[展示违规项与规则出处]
  I -- 是 --> K[保存/允许发布]
```

---

## 8. 第四轮迭代需求（2026-12-23）

### 8.1 按成本区间模板加价 + 推荐改价策略

- 采用用户在卡易信后台建立的 6 个分段加价模板（ID 472–477），按拿货价区间选费率：

| 模板 ID | 名称 | 费率 | 适用成本（左闭右开） |
|---|---|---|---|
| 472 | 分段1·超低价 | 50% | `[0, 1)` 即 < ¥1 |
| 473 | 分段2·低价 | 15% | `[1, 5)` |
| 474 | 分段3·中低 | 10% | `[5, 20)` |
| 475 | 分段4·中 | 8% | `[20, 50)` |
| 476 | 分段5·中高 | 6% | `[50, 100)` |
| 477 | 分段6·高价 | 5% | `[100, +∞)` |

- 公式：`建议售价 = max(拿货价 × (1 + 命中分段费率%) + 固定加价, 拿货价 + 最低利润, 拿货价 × (1 + 最低毛利率%))`。
- 推荐策略值（写入代码常量 `RECOMMENDED_POLICY`，面板「填入推荐值」可一键回填）：
  - `markupMode=tiered`（按分段模板；`flat` 时回退统一加价率）
  - `costChangeMinPct=3`（拿货价变动 ≥3% 才考虑改价，过滤上游小幅调价噪声）
  - `autoPriceMinDiff=0.10`（建议售价与当前售价差额 ≥¥0.10，过滤无意义改价）
  - `minProfit=0.10`、`minMarginPct=3`（最低利润/毛利率兜底；3% 低于最低档费率 5%，不会覆盖分段模板）
  - `adjustSyncSeconds=900`（上游调价每 15 分钟拉一次）、`syncSeconds=0`（绑定详情定时同步默认关）
  - `statusCheckSeconds=600`（状态一致性每 10 分钟查一次）
  - `autoOffline=true`（上游异常自动下架闲鱼）、`notifyDesktop=true`
  - `autoPriceSync=false`（先看「改价预览」，确认无再打开自动改价）
- 价格展示与改价预览需显示命中分段与费率；设置页支持编辑分段模板、按成本试算（如 0.6→¥0.90、100→¥105.00）。

### 8.2 商品状态一致性定时检测与通知

- 定时任务按 `statusCheckSeconds`（默认 600s）逐个拉取已绑定商品的上游详情 `status`；`status != 1`（下架/暂停/禁售）视为异常（`stockCount=0` 不作为失效依据，上游在售但无库存仍合法）。
- 上游异常且绑定启用、闲鱼在售：
  - `autoOffline=true`：调 worker 下架闲鱼商品，写 `upstream_offline` 通知；
  - `autoOffline=false`：不下架，只写 `upstream_down` 通知，提示人工手动下架。
- 自动下架失败写 `upstream_offline_failed`；上游由异常恢复在售、但闲鱼仍下架时写一次 `upstream_restored` 提醒手动上架（不自动上架）。
- 上游详情拉取失败只记 `errors`，不误下架；同一商品同一异常状态去重（settings `statusNotifySeen`），恢复/处理后清理去重键。
- 通知出口：面板页头铃铛未读计数 + 通知中心弹窗（分页、全部已读），可选浏览器桌面 `Notification`（设置 `notifyDesktop`）；事件日志同时落库。
- 手动入口：面板「设置 → 商品状态一致性」预览（不写库/不下架/不通知）与执行；工具 `voucher_status_check` / `voucher_notifications`；上游商品变更通知触发时立刻检测一次绑定商品。

### 8.3 页面 AI 助手 + 内置技能

- 面板右下角「✦ AI 助手」浮窗，与「闲鱼猎手 / 闲鱼客服」同一套实现：背后是一条真实 DSH 会话（宿主 `sessionController.create` 建会话、改名「卡券管理 · AI 助手」、注入开场上下文；客户端 `sessions.retain` 后用宿主 `SessionProvider` + `renderFactorySlot('conversation.content')` 渲染对话正文）。
- 浮窗支持新会话、历史会话列表（按标题/已知 id 过滤）、关闭、快捷问题 chips（随当前页签变化），并把当前页签/Gid 作为上下文传给助手。
- 插件启动时把 `builtin-skills/card-voucher/SKILL.md` 安装到 `~/.dsh/skills/card-voucher/`（带 `.builtin.json` 插件标记，版本升级覆盖、用户自装同名目录跳过、卸载只删带标记目录），使面板助手、DSH 会话与其他 Agent 都能发现并操作插件。
- 技能包含：核心原则（本地优先/远程克制/写操作确认/凭据安全/直充限制）、选品→上架→发货→定价→状态检测→绑定→规范流程、设置项速查、36 个 `voucher_*` 工具清单。

### 8.4 状态一致性流程（mermaid）

```mermaid
flowchart TD
  A[定时器 每 statusCheckSeconds / 手动执行 / 商品变更通知] --> B[遍历已绑定 Gid]
  B --> C[shop.goodsDetail 拉上游详情]
  C -- 失败/缺 status --> D[记 errors，不下架不通知]
  C --> E{status == 1 ?}
  E -- 是 --> F[清理异常去重键]
  F --> G{绑定启用 且 闲鱼已下架 且 上次异常?}
  G -- 是 --> H[写 upstream_restored 提醒手动上架]
  G -- 否 --> I[无操作]
  E -- 否 下架/暂停/禁售 --> J{绑定启用 且 闲鱼在售?}
  J -- 否 --> I
  J -- 是 --> K{autoOffline ?}
  K -- true --> L[worker itemOffline → 绑定 onSale=0 → 写 upstream_offline]
  L -- 失败 --> M[写 upstream_offline_failed]
  K -- false --> N[写 upstream_down 提醒手动下架]
```

---

## 9. 第五轮迭代需求（2026-12-23）

### 9.1 草稿生命周期修正

- 草稿列表默认只返回**待处理草稿**（`status != 'published'`）；已发布归档（`status='published'`）不再混在默认列表里，需切「已发布记录」筛选才展示。
- 历史已发布但残留的草稿行：标题可点击打开「已上架编辑」弹窗（通过 `xianyu_item_id` 查绑定）；行内提供「查看已上架」与「移出草稿」按钮。「移出草稿」只删本地草稿记录，不影响闲鱼商品。
- 非 blocked 草稿行始终提供「编辑 / 发布 / 放弃」操作，修复「合规通过但无任何按钮」的问题。

### 9.2 已上架商品手动上架/下架与批量操作

- 已上架页每行增加勾选框、表头全选本页；批量按钮显示选中数量「批量上架（n）/ 批量下架（n）」。
- 行内按 `on_sale` 显示「上架」或「下架」；新增真实重新上架能力：`worker.item_online` 显式提交 `itemStatus="0"` 并保留库存，提交后等待并复查 `itemEditDetail.itemStatus === "0"` 才成功（已下架状态直接重提交 editDetail 快照会假成功）。
- 上架前校验上游在售；已下架商品拒绝同步编辑（需先上架）；写操作均需确认（RPC `confirm=true` / 面板确认框），批量结果返回 `done/failed/skipped` 明细。

### 9.3 草稿与已上架编辑统一（字段 + 多图 + 本地草稿）

- 草稿编辑与已上架编辑共用同一套字段：标题、售价、内容/描述、库存、原价、运费方式/运费、多图（最多 9 张，首张主图）、规格组合、AI 文案提示词、合规二次校验、站内分类与闲鱼分类只读。
- 支持多选本地图片上传（jpg/png/webp/gif/bmp，单张 ≤12MB）与拖拽；RPC `saveImage` 存到 `~/.dsh/card-voucher/uploads`，`imagePreview` 供面板本地预览；修复 `input.value=''` 清空 live FileList 导致上传无效的问题。
- 已上架编辑支持「保存草稿（仅本地）」写入 `bindings.edit_draft`（不写闲鱼）、重开回显、列表「有草稿待同步」徽标、「丢弃本地草稿」；「保存并同步闲鱼」真实同步标题/内容/售价/原价/图片，库存/运费/规格仅本地保存。

### 9.4 编辑交互统一为弹窗

- 草稿编辑与已上架编辑都改为 `position:fixed` 全屏遮罩 + 居中卡片弹窗（约 900px 宽），列表上方/下方不再渲染长表单内联卡片；Esc / 取消 / 遮罩关闭优先级：草稿编辑 → 已上架编辑 → 提示词 → 详情抽屉。

### 9.5 AI 助手对话框布局与快捷问答

- AI 助手对话框打开时应出现在**屏幕中间**（按视口居中，默认宽度约 64% 视口、最大 860px），标题栏可按住拖动移动，双击标题栏回到屏幕中间；拖动需限制在视口内。
- 快捷问答**仅在新开会话中出现**（点击「新会话」或首次无会话自动创建），以居中卡片浮在对话卡片中间的会话内容区中央，不再放在底部 footer；**已有对话/历史会话打开时不显示快捷问答**。
- 新会话里点快捷问题或在宿主输入框按 Enter 发送第一条消息后，快捷问答自动收起并转为普通已有对话；新会话期间支持「收起快捷 / 快捷问答」切换；已有对话不显示该切换按钮。
- 页签切换时快捷问题随当前页签更新，底部仅保留说明文字。
