---
name: card-voucher
description: 卡券管理插件（dsh-vyra-card-voucher）的完整操作手册：卡易信选品与本地库、闲鱼草稿/合规/发布、自动发货与订单售后、分段加价与调价策略、商品状态一致性检测与通知。需要查询或操作卡券、闲鱼虚拟商品、订单、价格、规范时先读本技能。
---

# 卡券管理（dsh-vyra-card-voucher）

> 适用：DSH 面板「卡券管理」的 AI 助手，以及任何通过 `voucher_*` 工具操作本插件的 Agent。
> 数据：`~/.dsh/card-voucher/data.sqlite`（15 张表，全部本地持久化）。
> 原则：**查询先读本地库；只有明确需要最新数据/执行动作时才调远程同步或写操作。**

## 1. 核心原则（先看）

1. **本地优先**：`voucher_goods_list` / `voucher_goods_detail` / `voucher_draft_list` / `voucher_bindings_list` / `voucher_orders_list` / `voucher_price_adjust_list` / `voucher_compliance_rules` 都只读本地 DB，不访问远程。
2. **远程同步要克制**：
   - `voucher_goods_refresh` 拉一页商品快照（默认 100 条/页）；
   - `voucher_goods_sync_all` 全量同步约 3900 个商品（30–60 秒）；
   - `voucher_goods_detail_sync` 同步单个商品详情（描述/买前须知/库存）；
   - `voucher_price_adjust_sync` 拉卡易信调价流水（每页 20 条，默认最多 10 页，`full=true` 约 92 页）；
   - `voucher_sync_prices_sales` 刷新已绑定商品；
   - `voucher_compliance_rules_sync` 拉取闲鱼规范文档。
   以上会访问远程；余额/订单相关操作会花钱（当前余额可能不足，先 `voucher_account` 查）。
3. **写操作必须确认**：`voucher_publish`、`voucher_price_apply`、`voucher_order_refund`、`voucher_card_void`、`voucher_order_complaint`、`voucher_status_check(confirm=true)`、`voucher_sync_offline(confirm=true)` 等都会真实改闲鱼/卡易信，必须显式传 `confirm=true`。不确定时先用只读预览工具（`voucher_price_preview`、`voucher_status_check` 不带 confirm）给用户看。
4. **凭据安全**：`voucher_settings_get` 的 `appSecret` 脱敏为 `****`；`voucher_settings_set` 只在用户明确要求时修改；不要输出完整密钥。
5. **不编造**：库存、余额、订单状态、卡密、价格一律以工具返回为准；工具报错就如实转达。卡密是买家隐私，不要主动外泄。
6. **直充商品（goods_type=3）不支持上闲鱼自动发货**：只有卡券（goods_type=1，有卡密）才能生成草稿/发布；直充会被 `voucher_draft_create` 拦截。

## 2. 常用流程

### 2.1 选品（选什么上闲鱼）

```
voucher_goods_list({ q?, category?, goodsType:'1', state:'1', bind:'none', sort:'profit', page:1, pageSize:20 })
  → 本地筛选在售、未绑定、卡券类商品；返回 { items, total, page, pageSize, pages }
voucher_goods_detail({ gid })   → 查看详情/售价/利润/关联草稿与绑定
voucher_goods_detail_sync({ gid }) → 需要最新描述/买前须知时才同步单商品详情
```
- 售价/利润由定价策略自动计算；要改加价模板见 §3。
- 只有 `state=1`、`goods_type=1`、拿货价 > 0 的商品适合上架；直充/下架/无价商品不要推。

### 2.2 上架闲鱼（草稿 → 合规 → 发布）

```
voucher_draft_create({ gid })                    → 生成草稿（不发布；自动算价+合规预检）
voucher_compliance_prompt({ draftId })           → 需要 AI 写标题/正文时，生成带最新规范的提示词
voucher_draft_update({ draftId, title, desc, price, originalPrice, stock, delivery, postPrice, images, specs?, skuRows? })
voucher_compliance_check({ title, desc, images? }) → AI 产出后必须二次校验；不通过就改写
voucher_publish({ draftId, confirm:true })       → 真实发布到闲鱼并自动绑定；发布前会再次合规校验
```
- 草稿必填：标题、内容、售价（>0）、库存（1–999999）、运费方式、图片（最多 9 张，第 1 张主图；可本地多选上传后落盘到 `~/.dsh/card-voucher/uploads`）；多规格需同时给 `specs` 与 `skuRows`。
- **发布后草稿自动移出草稿列表**（`status=published` 仅作为归档记录，`voucher_draft_list` 默认不返回；传 `status:'published'` 才能查看，`voucher_draft_drop` 仅删本地草稿记录，不影响闲鱼商品）。
- 标题/内容必须遵守闲鱼规范：禁止站外引流（微信/QQ/手机号/二维码/外链）、绝对化用语（100%/官方授权/最便宜）、虚假承诺、违禁品；虚拟商品写明「自动发卡密，发出后不退不换」。
- 用户明确要求发布才调 `voucher_publish`；发布前确认余额充足。

### 2.3 订单与自动发货

- 插件轮询 `voucher_orders_list()`：正常会自动下单取卡密 → 闲鱼发送 → 确认发货 → `state=delivered`。
- 延迟发货：`deliveryDelayMinutes > 0` 时按闲鱼真实下单时间（列表没有则拉一次 order-detail 的 `commonInfo.createTime`）计算，等待期间状态为 `waiting`、不采购卡密，到点后自动进入发货；订单详情可看下单时间与预计发货时间。
- 收到订单 IM 通知：`orderNotifyEnabled=true` 时，订单一进入发货流程就先给买家发一条模板消息（默认文案含订单号、商品名与延迟发货文案）；每个订单只发一次（`arrival_notified_at`），消息记录在订单详情的 `arrival_notify_text`。模板占位符：`{order_no}` `{goods_name}` `{buyer}` `{quantity}` `{amount}` `{delay_minutes}` `{delay_text}`。
- 订单异常（`blocked` / `failed`）：
  - 先看订单 `error` 和状态；
  - `voucher_order_retry({ orderNo })` 重试；
  - 需要退款 `voucher_order_refund({ orderNo, confirm:true })`；卡密已发慎用；
  - 卡密异常可 `voucher_card_void({ cardId, confirm:true })`；售后用 `voucher_order_complaint({ orderNo, topic, content, confirm:true })`。
- 查收益：`voucher_profit_summary({ gid? })`、`voucher_orders_list({ state:'delivered' })`。

### 2.4 定价、分段模板与改价策略

**分段加价模板（按拿货价区间，左闭右开）**

| 模板 ID | 名称 | 费率 | 适用成本 |
|---|---|---|---|
| 472 | 分段1·超低价 | 50% | < ¥1 |
| 473 | 分段2·低价 | 15% | ¥1–5 |
| 474 | 分段3·中低 | 10% | ¥5–20 |
| 475 | 分段4·中 | 8% | ¥20–50 |
| 476 | 分段5·中高 | 6% | ¥50–100 |
| 477 | 分段6·高价 | 5% | ¥100+ |

- 公式：`建议售价 = max(拿货价 × (1 + 命中分段费率%) + 固定加价, 拿货价 + 最低利润, 拿货价 × (1 + 最低毛利率%))`。
- 推荐策略值：`costChangeMinPct=3`（拿货价变动 ≥3%）、`autoPriceMinDiff=0.10`（售价差额 ≥¥0.10）、`minProfit=0.10`、`minMarginPct=3`、`adjustSyncSeconds=900`、`statusCheckSeconds=600`、`autoOffline=true`、`autoPriceSync=false`（先看预览，确认后再开自动改价）。
- 查看/修改：`voucher_settings_get()`、`voucher_settings_set({ markupMode:'tiered', costChangeMinPct:3, autoPriceMinDiff:0.1, minProfit:0.1, minMarginPct:3, ... })`；设置里 `markupTiers` 可改分段。
- 改价流程：
```
voucher_price_adjust_list({ page:1, pageSize:20 })  → 本地上游调价记录 + 策略判定（apply/skip+原因）
voucher_price_preview()                             → 按当前策略重算绑定商品，只算不写
voucher_price_apply({ confirm:true })               → 只对 apply 项真实改闲鱼价（force:true 可强制）
```
- 不是每次上游调价都改闲鱼价：只有「拿货价变动 ≥ 阈值」且「建议售价与当前售价差额 ≥ 最小价差」才 `apply`。
- 拉最新上游调价才调 `voucher_price_adjust_sync({ maxPages:10 })`（会访问远程）。

### 2.5 商品状态一致性检测与通知

- 定时任务按 `statusCheckSeconds`（默认 600s）检查所有已绑定商品的上游状态：
  - 上游 `status != 1`（下架/暂停/禁售）且绑定启用、闲鱼在售：
    - `autoOffline=true` → 自动调 worker 下架闲鱼并通知（事件 `upstream_offline`）；
    - `autoOffline=false` → 只通知不下架（事件 `upstream_down`，提示手动处理）；
  - 上游从异常恢复在售但闲鱼仍下架：提醒 `upstream_restored`（不自动上架）；
  - 拉取失败：记在 `errors`，不误下架。
- 手动检查：
```
voucher_status_check({})                 → 预览（只读远程，不改本地/不下架）
voucher_status_check({ confirm:true })   → 按当前策略执行（可能自动下架闲鱼）
voucher_notifications({ state:'unread', page:1, pageSize:20 }) → 查看状态通知
```
- 改了策略用 `voucher_settings_set({ autoOffline:true/false, statusCheckSeconds:600 })`。
- 旧工具 `voucher_sync_offline({ confirm:true })` 只根据本地已同步状态下架，不重新查上游；优先用 `voucher_status_check`。

### 2.6 数据同步（导出 / 导入到其他设备）

把本机卡券管理的业务数据导出成一份 JSON（与闲鱼猎手同样的迁移方式），在另一台设备的「设置 → 数据同步」导入：
- 导出：`voucher_data_export({})` → 返回 `{manifest, data}`（草稿/绑定/订单/改价历史/上游调价/规范规则/销售/事件/加价模板/设置；**不含**商户密钥 appSecret、机器专属缓存、上游商品快照 voucher_goods）。`includeSecrets:true` 才带密钥。
- 预览：`voucher_data_import({ bundle })`（默认 confirm=false）→ 各表行数、本机现有数、可匹配数，不写库。
- 导入：`voucher_data_import({ bundle, confirm:true, mode:'merge'|'replace' })`；merge=按业务键覆盖现有行、保留本机独有；replace=先备份当前库再清空业务表重建（先在文件/对话里确认）。
- 自增 id 不跨设备：草稿按 gid、改价历史/调价日志/事件/审计按业务键对齐，导入不会串行到本机已有行。
- 面板入口：设置页「数据同步」卡片（导出下载/复制 JSON、选文件预览、合并/整体替换导入）。

### 2.7 已上架商品的编辑、上下架与改价

- 查看：`voucher_bindings_list({ page, pageSize })`（返回与草稿同字段的 `images/description/original_price/stock/delivery/post_price/specs/sku_rows/edit_draft`）。
- 手动绑定（不通过草稿发布时）：`voucher_bind({ xianyuItemId, gid, title?, salePrice?, template? })`（会做合规校验）。
- 解绑：`voucher_unbind({ xianyuItemId })`。
- **编辑已上架商品**（与草稿编辑同字段，先保存本地草稿或直接同步）：
```
voucher_listing_edit({ xianyuItemId, title?, desc?, price?, originalPrice?, stock?, delivery?, postPrice?, images?, specs?, skuRows? })
  → 默认 saveDraft=true：只保存为本地编辑草稿（binding.edit_draft），不改闲鱼；
voucher_listing_edit({ xianyuItemId, ..., saveDraft:false, confirm:true })
  → 保存并同步闲鱼：标题/内容/售价/原价/图片真实写闲鱼；库存/运费/规格仅本地保存；
    已下架商品拒绝同步（先上架），请先保存本地草稿。
```
- **真实上下架**（需 confirm=true）：
```
voucher_listing_online({ xianyuItemId, confirm:true })              → 重新上架（上游必须仍在售；worker item-online）
voucher_listing_offline({ xianyuItemId, confirm:true })             → 下架
voucher_listings_batch_status({ action:'online'|'offline', itemIds:[...], confirm:true }) → 批量上下架，返回 done/failed/skipped
```
- 分类（站内分类 / 闲鱼分类回显）只读，不能通过编辑修改。
- 按策略批量改价仍用 `voucher_price_apply({ confirm:true, force:true })`；单商品改价可直接 `voucher_listing_edit({..., price, saveDraft:false, confirm:true })`。

### 2.8 闲鱼规范库

```
voucher_compliance_rules()                  → 本地规范规则（block/warn）与文档版本
voucher_compliance_rules_sync()             → 拉最新官方协议并写库（访问远程，4 份文档 + 18 条基线规则）
voucher_compliance_prompt({ gid | draftId })→ 生成 AI 写标题/介绍提示词（注入规则+文档+二次验证要求）
voucher_compliance_check({ title, desc })   → 二次校验，返回 ok/errors/warnings/hits（含规则出处）
```
- 任何 AI 生成标题/介绍的流程都必须：先取 `voucher_compliance_prompt` → 生成 → 再 `voucher_compliance_check`；不通过必须改写直到通过。
- 设置 `complianceExtraUrls` 可追加规范来源（每行 `标题|URL` 或 `URL`）。

## 3. 设置项速查（voucher_settings_get / set）

| 字段 | 说明 | 推荐/默认 |
|---|---|---|
| `markupMode` | `tiered`=按成本分段模板；`flat`=统一加价率 | `tiered` |
| `markupTiers` | 分段模板数组 `[{templateId,name,rate,minCost,maxCost}]` | 472–477 六段 |
| `markupRate` / `markupFixed` | flat 模式加价率% / 固定加价元（tiered 下仅固定加价生效） | 20 / 0 |
| `costChangeMinPct` | 拿货价变动阈值 % | 3 |
| `autoPriceMinDiff` | 改价最小价差 元 | 0.10 |
| `minProfit` / `minMarginPct` | 最低单件利润 / 最低毛利率保底 | 0.10 / 3 |
| `autoPriceSync` | 自动按策略改闲鱼价 | false（先预览） |
| `syncSeconds` / `adjustSyncSeconds` | 绑定同步 / 上游调价拉取间隔秒（0 关，最小 60） | 0 / 900 |
| `autoOffline` | 上游异常时自动下架闲鱼 | true |
| `statusCheckSeconds` | 状态一致性检测间隔秒（0 关，最小 60） | 600 |
| `notifyDesktop` | 状态异常弹桌面系统通知（面板通知中心始终记录） | true |
| `template` | 发货文案模板 `{card_no}` `{card_pwd}` 等 | 卡号/卡密 |
| `pollSeconds` / `maxOrdersPerTick` | 发货轮询间隔 / 每轮订单数 | 60 / 10 |
| `deliveryDelayMinutes` | 下单后延迟发货分钟（0=立即，最大 10080；等待期间不采购卡密） | 0 |
| `orderNotifyEnabled` | 收到订单后通过闲鱼 IM 通知买家（每单一次） | false |
| `orderNotifyTemplate` | 订单已收到通知模板（占位符见 2.3） | 默认带 `{delay_text}` 文案 |

## 4. 工具清单（40 个 voucher_*）

只读：`voucher_settings_get`、`voucher_categories`、`voucher_goods_list`、`voucher_goods_detail`、`voucher_price_changes`、`voucher_draft_list`、`voucher_bindings_list`、`voucher_orders_list`、`voucher_compliance_check`、`voucher_compliance_rules`、`voucher_compliance_prompt`、`voucher_price_adjust_list`、`voucher_price_preview`、`voucher_profit_summary`、`voucher_notifications`。
远程只读/同步：`voucher_account`、`voucher_goods_refresh`、`voucher_goods_sync_all`、`voucher_goods_detail_sync`、`voucher_sync_prices_sales`、`voucher_price_adjust_sync`、`voucher_compliance_rules_sync`、`voucher_status_check`（confirm=false 预览）。
写操作（需确认/谨慎）：`voucher_settings_set`、`voucher_draft_create`、`voucher_draft_update`、`voucher_draft_drop`、`voucher_publish`、`voucher_bind`、`voucher_unbind`、`voucher_listing_online`、`voucher_listing_offline`、`voucher_listings_batch_status`、`voucher_listing_edit`、`voucher_order_retry`、`voucher_order_refund`、`voucher_card_void`、`voucher_order_complaint`、`voucher_price_apply`、`voucher_sync_offline`、`voucher_status_check`（confirm=true）。

## 5. 回答与操作边界

- 用户问「现在有多少商品/订单/余额/某商品价格」：先读本地（余额用 `voucher_account` 或告知缓存值，刷新余额会访问远程）；没有数据就直说不编。
- 涉及真实花钱/下架/改价/发布：先说明将发生什么、影响哪个闲鱼商品，得到用户确认再执行；执行后如实回报结果与失败原因。
- 不要绕过合规去发布违规文案，不要建议用户绕过闲鱼规则。
- 面板页签：选品 / 草稿 / 已上架 / 订单 / 价格 / 设置；右上角铃铛为状态通知中心；右下角「助手」打开本插件的 AI 助手浮窗（真实 DSH 会话）。