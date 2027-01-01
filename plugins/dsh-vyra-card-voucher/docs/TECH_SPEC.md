# 技术设计说明书（TECH_SPEC）

> 版本 v0.2.0 · 2026-12-23
> 范围：`dsh-vyra-card-voucher` 的内部技术设计（模块/接口/表/流程/错误/安全/测试）
> 配套：`docs/REQUIREMENTS.md`（做什么）、`docs/DESIGN.md`（总体设计）、`docs/CONVENTIONS.md`（怎么写）

## 1. 运行环境与依赖

| 项 | 值 |
|---|---|
| 运行时 | Node.js ≥ 24.9（内置 `node:sqlite`、`fetch`、`node:crypto`、ESM） |
| 宿主 | DeepSeek Harness（Cordis 插件：`ctx.tools` / `ctx.inject(['webServer'])` / `ctx.effect`） |
| 上游 | 卡易信 API 3.0（`https://cardshop.im01.cn`，POST JSON + MD5 签名） |
| 闲鱼侧 | 复用 `plugins/vyra-xianyu-delivery/vendor/worker.py`（`uv run --with goofish-cli python`） |
| 存储 | SQLite（WAL）`~/.dsh/card-voucher/data.sqlite` |
| 依赖 | 无第三方 npm 依赖（仅 Node 内置） |

## 2. 分层与模块职责

| 层 | 文件 | 职责 | 关键导出 |
|---|---|---|---|
| 装配 | `index.js` | 注册 `voucher_*` 工具、`/api/card-voucher/rpc`、`/api/card-voucher/notify`、轮询定时 | `name` `inject` `apply(ctx, cfg)` |
| 视图 | `views/client.js` | 浏览器端 React(`h`) 面板，六页签；仅 RPC 通信 | `window.__ModuleLoader__.load({ id, factory })` |
| 控制 | `controllers/tools.js` | AI 工具定义（参数 schema、execute、写操作 confirm） | `createVoucherTools` |
| 控制 | `controllers/publisher.js` | 草稿/发布/下架/改价预览+应用/自动下架 | `createPublisher` `priceFor` |
| 控制 | `controllers/fulfill.js` | 自动发货编排 | `createFulfill` |
| 控制 | `controllers/sync.js` | 价格/销量/分类刷新 | `createSync` |
| 控制 | `controllers/compliance.js` | 闲鱼社区规范校验（纯函数） | `checkCompliance` `cleanDescription` |
| 模型 | `models/store.js` | SQLite 数据访问（14 表） | `createVoucherStore` `formatCards` |
| 模型 | `models/cardshop.js` | 卡易信 HTTP 客户端（签名/错误） | `createCardshop` `sign` |
| 模型 | `models/worker.js` | 闲鱼 worker 子进程封装 | `createWorkerCli` `workerAvailable` |
| 共享 | `shared/constants.js` | 常量与纯公式 | `priceFor` `profitFor` `round2` |

**依赖注入**：controller 接收 `{ store, cli, shop, cfg, logger }`；`index.js` 是唯一装配点。

## 3. 卡易信 API 契约

### 3.1 请求签名
```
X-App-Id    = appId（如 25878）
X-Version   = "3.0"
X-Timestamp = 10 位秒级
X-Signature = MD5(appId + appSecret + "3.0" + timestamp + bodyJson)   // UTF-8，bodyJson 为实际发送字符串
Content-Type: application/json
```
参考向量（文档示例，`test/selfcheck.mjs` 已断言）：
`appId=10000, secret=652fb..., ts=1760767397, body='{"orderNumber":"20251016165825069","outerNumber":""}'`
→ `6a414e658265ff3ca665cee3b161c4e9`

### 3.2 接口清单（本期用到）

| 方法 | 路径 | 用途 | 关键入参 | 关键返回 |
|---|---|---|---|---|
| POST | `/api/v3/user/getAccount` | 余额 | {} | `{balance}` |
| POST | `/api/v3/goods/getList` | 商品列表 | `page,keyWord,goodsType,skuType,dirId,brandId,showDirId=1...` | `{allCount,allPage,items[]}`；`showDirId=1` 时每项带 `dirIds`（二级分类 ID 数组） |
| POST | `/api/v3/goods/getDetail` | 商品详情 | `goodsId` | `{goodsId,name,salesPrice,stockCount,skuType,goodsType,...}` |
| POST | `/api/v3/goods/getDirs` | 分类 | {} | `[{id,name,children[]}]` |
| POST | `/api/v3/order/create` | 下单取卡密 | `goodsId,count,notifyUrl,outerNumber,safePrice,sku,attach` | `{orderNumber,cards[{cardId,cardNo,cardPwd,cancelRequest}]}` |
| POST | `/api/v3/order/getDetail` | 订单详情/回查 | `orderNumber` 或 `outerNumber` | `{orderNumber,status,money,retMoney,cards[]}` |
| POST | `/api/v3/order/refunds` | 退款 | `orderNumber`/`outerNumber` | `{status}` |
| POST | `/api/v3/card/getDetail` | 卡券详情 | `cardId` | `{status,...}` |
| POST | `/api/v3/card/void` | 作废卡券 | `cardId` | `{status}` |
| POST | `/api/v3/complaint/create` | 售后申诉 | `orderNumber,topic,content,notifyUrl,base64Image[]` | `{reqId}` |
| POST | `/api/v3/cdkey/create` | 生成 CDKEY | `goodsId` | `[{pwd,url}]` |

成功唯一码 `code===1000`；其他 `{code,msg}` 抛 `CardshopError`。

**商品变更通知（上游推给我们，非查询接口）**：卡易信把采购方配置为通知地址后，商品调价/改状态时 POST `{goodsId, money, status, skus?...}`，头为同样的 `x-app-id/x-version/x-timestamp/x-signature`（签名串用原始 body）。**卡易信 API 3.0 没有「查询历史调价记录」的接口**，只有这个推送 + 商品列表/详情里的当前价；本插件用本地 `voucher_goods_price_log` 记录每次同步/通知发现的调价。

### 3.3 私有状态映射
- 订单 `status`：0 未付款 / 1 待处理 / 2 进行中 / 3 已完成 / 4 已撤回 / 5 已退款 / 7 待同步 / 8 退单中 / 9 退款中
- 卡券 `status`：0 未使用/已发货 / 1 未使用/已处理 / 2 已作废/已退款 / 3 已使用 / 4 作废中

## 4. 数据模型（`models/store.js`）

| 表 | 主键/唯一 | 字段要点 |
|---|---|---|
| `voucher_goods` | gid PK | name, price, stock_price, goods_type, sku_type, state, img, category(二级分类名), sales_count, dir_ids(JSON), dir_id, parent_dir_id, parent_category(一级分类名), stock_count, face_value, goods_desc(详情纯文本), buy_notice, detail_raw(详情 JSON), detail_synced_at, raw, fetched_at |
| `voucher_categories` | dir_id PK | name, parent_id, parent_name, level(1=一级/2=二级), img, sort |
| `voucher_drafts` | id PK | gid, title, desc, images(JSON), price, original_price, stock, delivery, post_price, location_json, specs(JSON), sku_rows(JSON), category, xianyu_category, status(draft/blocked/publishing/published/failed), item_id, error, compliance(JSON) |
| `voucher_bindings` | id PK, xianyu_item_id UNIQUE | title, gid, goods_name, cost_price, sale_price, profit, category, xianyu_category, sku, attach(JSON), template, enabled, on_sale, sales_count, synced_at |
| `voucher_orders` | order_no PK | account_id, buyer_id, buyer_nick, item_id, quantity, amount, gid, cardshop_no, state, error, cards_json, profit, attempts, last_attempt_at |
| `voucher_price_history` | id PK | 闲鱼改价历史：gid, item_id, old/new cost·sale·profit, reason, changed_at |
| `voucher_goods_price_log` | id PK | 上游调价/状态变更：gid, name, old_cost, new_cost, old_state, new_state, source(sync/full/detail/binding-sync/notify), changed_at |
| `voucher_sales` | (date,gid) PK | item_id, orders, amount, profit |
| `voucher_events` | id PK | kind, order_no, gid, message, state(unread/read) |
| `voucher_settings` | key PK | value（含缓存：lastBalance/lastBalanceAt/lastAccount/lastAccountAt/lastGoodsSyncAt/lastAutoSyncAt/syncAllState） |

老库通过 `migrate(db)`（PRAGMA table_info + ALTER TABLE ADD COLUMN）自动补列，幂等。

**Store 方法清单**：`getSetting/setSetting`；`upsertGoods(带 dirIds→分类映射与调价记录)/saveGoodsDetail/patchGoodsFromNotify/listGoodsPriceLog/lastGoodsPriceLogId/listGoods/getGoods/categories/saveCategories/listCategories/categoryTree/bindingStatusMap`；`addDraft/getDraft/listDrafts/updateDraft/deleteDraft/draftForGid`；`listBindings/getBinding/getBindingByGid/upsertBinding/updateBinding/deleteBinding`；`getOrder/createOrder/updateOrder/listOrders/ordersDueForRetry/orderSummary`；`addPriceHistory/listPriceHistory`；`recordSale/salesSummary`；`addEvent/listEvents/markEventRead`。

**索引/约束**：`ux_voucher_bind_item`（一个闲鱼商品只绑一个站内商品）；`voucher_sales` 复合主键按日聚合。

## 5. 关键流程（实现级）

### 5.1 选品刷新（本地优先）
- **查询只读本地库**：`goodsList/goodsDetail/categories/drafts/bindings/orders/history/priceChanges/summary` 不访问远程；`RPC status` 只读 settings 里的账户缓存（`lastBalance/lastAccount`），点「测试连接」才调 `user/getAccount` + worker `status` 并写缓存。
- `RPC goodsRefresh`（或工具 `voucher_goods_refresh`）→ `sync.refreshGoods` → `cardshop.goodsList({page,keyWord,goodsType,skuType,dirId,showDirId:1})` → `store.upsertGoods(items,{source})`（dirIds → 本地分类表映射 category/parent_category；旧价/状态变化写 `voucher_goods_price_log`）。
- `RPC goodsSyncAll`（或工具 `voucher_goods_sync_all`）→ `sync.syncAllGoods`：刷新分类树（25 一级 + 436 二级）+ 逐页 `visit allPage`（每页 100，实测 39 页 ≈ 87s）写入全部商品；后台任务进度写 `voucher_settings.syncAllState`，面板每 1.5s 轮询 `syncAllStatus`。
- `RPC refreshCategories` → `sync.refreshCategories` → `goods/getDirs` 原始树 → `store.saveCategories`（一级 level=1、二级 level=2 带 parent_id/parent_name）→ `store.categoryTree()`。
- `RPC goodsDetailSync`（或工具 `voucher_goods_detail_sync`）→ `goods/getDetail` → `store.saveGoodsDetail`：写入 `stock_count/face_value/goods_desc(HTML→纯文本)/buy_notice/detail_raw/detail_synced_at`，并记上游调价。
- 分类筛选：`listGoods({dirId})` 传一级分类 id 命中该一级下全部二级商品，传二级分类 id 命中该二级商品。
- `RPC goodsList` → `store.listGoods(filters)` → map 附加 `sale_price=priceFor(stock_price,settings)`。

### 5.2 草稿 → 发布（闲鱼商品信息全字段）
```
createDraft(gid)
  ├─ goodsType===3（直充）→ throw（只有卡券 goodsType=1 支持自动发货）
  ├─ store.draftForGid(gid)? → {existing:true}；store.getBindingByGid(gid)? → {existing:true,bound}
  ├─ buildDraft: title=name.slice(0,30); desc=clean(goods_desc||raw.goodsDescribe)+固定声明
  │   price=priceFor(stock_price,cfg); originalPrice=face_value||price; stock=1; delivery='无需邮寄';
  │   images=[goods.img]; specs=[]; skuRows=[]; category=goods.category
  ├─ compliance=checkCompliance({title,desc,price,originalPrice,images})
  └─ store.addDraft({...status: compliance.ok?'draft':'blocked', compliance})

updateDraft(draftId, patch)   // 面板「编辑草稿」/ RPC updateDraft / 工具 voucher_draft_update
  ├─ 字段：title, desc, price, originalPrice, stock(1–999999), delivery, postPrice, locationJson,
  │        images(URL 数组), category, specs([{name,values[]}]), skuRows([{specs:{名:值},price,stock}])
  ├─ 规格校验：有 specs 必须有 skuRows；每个组合 price>0；库存范围校验
  ├─ 重新 compliance 预检（不通过 → status=blocked）
  └─ store.updateDraft

publish(draftId,{confirm})
  ├─ !confirm → {needsConfirm:true}
  ├─ status in ('blocked', compliance.ok===false) → throw；再跑一次合规
  ├─ 校验：title/desc 非空，price>0；单规格 stock≥1；多规格 specs+skuRows 都有；images 非空
  ├─ 更新 status='publishing'
  ├─ images → downloadImage → cli.publishItem({title,desc,images,price,originalPrice,delivery,postPrice,locationJson,
  │     quantity: 单规格=stock（多规格=1）, specs?, skuRows?})   ← worker.py publish 已支持 quantity
  ├─ itemId → store.upsertBinding({...,on_sale:1, xianyu_category: res.cat_name})
  ├─ store.updateDraft(published, item_id, xianyu_category)
  └─ 失败 → status='failed', error=msg, addEvent('publish_failed')
```
**关联模型**：`voucher_drafts.gid`（站内商品）→ 发布得到 `item_id`（回写 `drafts.item_id`）→ `voucher_bindings` 以 `xianyu_item_id` 唯一、`gid` 指向站内商品；订单 `voucher_orders.item_id` 经 binding 找到 gid → 向卡易信下单；`voucher_goods` 是选品快照。一个站内商品只能绑定一个闲鱼商品（`getBindingByGid`），发布新草稿前若已有绑定会复用/拦截。

### 5.3 自动发货（`fulfill.tick()`）
```
tick()
 ├─ ticking 防重入
 ├─ 先重试 ordersDueForRetry(): state='failed' 且 attempts<3 且退避到期
 │    └─ cli.orderDetail(order_no) → processOrder
 ├─ cli.soldList(1,'NOT_SHIP') → 只计入有绑定的前 maxOrdersPerTick 单
 └─ processOrder(order)
      ├─ store.getBinding(item_id) 无绑定 → 跳过，不写订单或事件
      ├─ 绑定已停用 → 记 blocked:binding_disabled + event
      ├─ 已 delivered/refunded/cancelled → skip
      ├─ 无订单行 → createOrder
      ├─ state=ordering → ensureCards()
      │    ├─ 已有 cards_json → 复用
      │    ├─ shop.goodsDetail → goodsType===3 → throw goods_type_not_supported
      │    ├─ shop.orderCreate({goodsId:gid,count,outerNumber:order_no,safePrice:amount,sku,attach:[]})
      │    └─ 异常含“已存在/重复” → shop.orderDetail({outerNumber}) 取回 cards
      ├─ cards 空 → throw empty_cards
      ├─ state=delivering, cards_json
      ├─ render: formatCards(cards,{template,gid,order_no,goods,quantity,amount,buyer})
      ├─ cli.send（重试 3 次）
      ├─ cli.confirm；失败 → state=delivering,error=confirm_failed（下轮只重试 confirm）
      └─ 成功 → state=delivered, profit=profitFor(amount,cost,qty)
              → recordSale + binding.sales_count+1
```
任何异常 → `state=failed, attempts+1, last_attempt_at` + `addEvent('fulfill_failed')`。

### 5.4 改价 / 自动同步
```
pricePreview(): 遍历 enabled && on_sale 绑定，读 goods.stock_price，算 newSale=priceFor；与旧值不同才进结果
priceApply({confirm,threshold,reason}): 逐条 cli.itemUpdate(itemId,{price:String(newSale)})
  → 成功 store.updateBinding(sale/cost/profit) + addPriceHistory
  → 失败 addEvent('price_failed')
```
**定时同步（设置 syncSeconds>0，默认 0 关）**：进程内每 10s 检查一次是否到期（≥ max(60, syncSeconds) 秒，热生效，无需重启）：
1. `sync.refreshPricesAndSales()`：对每个绑定商品的 gid 调 `goods/getDetail` 拿到最新拿货价/状态/库存 → `store.saveGoodsDetail`（记上游调价）→ 重算 binding 的 cost/profit/category/sales。
2. 若 `autoPriceSync=1`：`autoApplyPrices('auto')` → `pricePreview` 过滤差异 ≥ `autoPriceMinDiff` → `priceApply({confirm:true,preview,reason:'auto'})`；失败记 `price_failed` 事件（worker `item.write` 每 60s 限 1 次）。
3. 成功写 `lastAutoSyncAt` 供 `status` 显示。

**商品变更通知**：`POST /api/card-voucher/goods-notify`（可选 `?token=notifyToken`）→ 按 `x-signature = MD5(appId+appSecret+x-version+x-timestamp+rawBody)` 验签（错签 403）→ `store.patchGoodsFromNotify` 更新拿货价/状态并写 `voucher_goods_price_log(source='notify')` → 记 `goods_notify` 事件 → 若 `autoPriceSync` 打开则异步 `autoApplyPrices('notify')`。
备注：只改 `item-update` 的 `price` 字段；多规格商品需走 SKU 接口（本期不适用于单规格卡券商品）。

### 5.5 自动下架
```
syncOffline({confirm})
 ├─ 取 enabled && on_sale 的绑定
 ├─ 站内 state!==1 或 stock_price<=0 → 待下架
 ├─ !confirm → 返回 preview + needsConfirm
 └─ confirm → cli.itemOffline(itemId) → on_sale=0 + addEvent('auto_offline')
```

## 6. RPC 协议（`/api/card-voucher/rpc`）

- 请求：`POST`，JSON `{ op, ...args }`；响应：`{ ok:true, data }` 或 `{ ok:false, error }`。
- op 列表：`status, settings, saveSettings, testAccount, refreshAccount, goodsRefresh, goodsSyncAll, syncAllStatus, refreshCategories, categories, goodsList, goodsDetail, goodsDetailSync, goodsCategories, drafts, createDraft, createDrafts, updateDraft, publish, dropDraft, bindings, bind, unbind, bindingUpdate, offline, orders, orderRetry, pricePreview, priceApply, priceHistory, priceChanges, syncPrices, syncOffline, events, markEventRead, summary, complianceCheck, tick, retryConfirm, notifyTokenSet`。
- `status` 只读本地缓存（不访问卡易信/worker）；`testAccount/refreshAccount` 才访问远程并更新缓存。
- 写 op：`publish, priceApply, offline, syncOffline, orderRefund, updateDraft, bind, unbind, bindingUpdate, dropDraft` 记审计；`publish/priceApply/offline/syncOffline/orderRefund` 需 `confirm:true`。

## 7. 工具（`voucher_*`，共 29 个）

只读（13）：`settings_get, account（远程查余额并写缓存）, goods_refresh, goods_sync_all（全量同步）, goods_detail_sync（按需拉详情）, goods_list, goods_detail, categories, price_changes, draft_list, compliance_check, bindings_list, orders_list, price_preview, profit_summary, sync_prices_sales`（其中最后 4 个只读类中 `sync_prices_sales` 会访问远程详情并写本地）。
写（需 `confirm:true`，6）：`publish, price_apply, sync_offline, order_refund, card_void, order_complaint`。
其它（7）：`bind, unbind, settings_set, draft_create, draft_update（编辑闲鱼商品信息）, draft_drop, order_retry`。
所有工具返回 `{ ok, data }`，异常返回 `{ ok:false, data:{error} }`。

## 8. 配置

| key | 默认 | 来源 |
|---|---|---|
| appId | ''（patch: 25878） | 库 > cfg |
| appSecret | ''（patch: 密钥） | 库 > cfg |
| apiBase | `https://cardshop.im01.cn` | 库 > cfg |
| markupRate / markupFixed | 20 / 0 | 库 > cfg |
| template | `卡号：{card_no}\n卡密：{card_pwd}` | 库 > cfg |
| pollSeconds / maxOrdersPerTick | 60 / 10 | 库 > cfg |
| syncSeconds | 0（关；最小 60） | 库 > cfg；进程内 10s 轮询检查，热生效 |
| autoPriceSync | false | 库 > cfg；定时同步后自动应用改价 |
| autoPriceMinDiff | 0（元） | 库 > cfg；自动改价最小价差 |
| autoOffline | false | 库 > cfg |
| workerCommand | `uv` | cfg |

## 9. 错误与安全

- 外部错误统一转 `{ok:false,error}`；`CardshopError` 保留 `code/path/payload`。
- 写操作确认（见 `CONVENTIONS §4`）；`appSecret` 只以 `****` 回显；日志不打印密钥/卡密。
- 幂等：`outerNumber=order_no`、`orderDetail` 回查、`INSERT OR IGNORE` 建订单。
- 合规硬拦截不可降级；违规草稿保留供查看。
- 重入保护：`tick()` 的 `ticking`；设置写单行 upsert。

## 10. 测试矩阵

| 用例 | 覆盖 | 文件 |
|---|---|---|
| 合规通过/拦截 | compliance | selfcheck |
| 草稿/重复草稿/合规拦截不可发布 | publisher | selfcheck |
| 发布（需 confirm、自动绑定、价格） | publisher | selfcheck |
| 自动发货/幂等/利润/销量 | fulfill | selfcheck |
| 改价预览/应用/历史 | publisher | selfcheck |
| 自动下架 | publisher | selfcheck |
| 选品筛选（bind/category/price/sales） | store | selfcheck |
| 签名向量 | cardshop | selfcheck |
| 持久化重开 | store | selfcheck |
| 两级分类/商品分类映射/一级二级筛选/上游调价记录/商品变更通知 patch | store | selfcheck §15 |
| 详情落库（HTML→文本、库存/面值/买前须知、调价） | store | selfcheck §16 |
| 全量同步（多页、分类树、调价记录、详情同步） | sync | selfcheck §17 |
| 草稿全字段（标题/内容/售价/原价/库存/规格/图片/运费）+ 发布载荷 quantity/specs/skuRows | publisher | selfcheck §18 |
| 新增 5 个工具 + 数量 29 | tools | selfcheck §19 / tools-live |
| 真实连通（只读：余额/商品/分类/全量同步/详情/通知/定时） | cardshop + DSH | smoke-live / RPC 验收 |
| 真机面板（六页签、行点击详情、两级分类、草稿编辑器、测试连接） | views | panel-e2e（CDP→运行中的 DSH） |

## 11. 未决/已知风险

1. `orderDetail({outerNumber})` 幂等回查的真实行为未实测（无真实下单）。
2. `views/client.js` 的 `priceFor` 是 `shared/constants.js` 的镜像；改公式需同步（测试断言数值）。
3. `render` 卡密格式/模板变量集合需与产品确认（当前 `{card_no}{card_pwd}{card}{order_no}{gid}{goods}{quantity}{amount}{buyer}`）。
4. 回调（AES-256-ECB）待公网地址后实现。
5. 多规格商品（skuType=1）本期不支持。

---

## 12. 第三轮技术落地（2026-12-23）

### 12.1 新增/变更模块

- `models/cardshop.js`：新增 `getAdjustPrice({ page, everyPage, keyword })` 调用公开接口 `/inside/getAdjustPrice`；新增 `parseAdjustPricePage` 归一化。
- `controllers/sync.js`：新增 `syncAdjustPrice({ full, maxPages })`（分页拉取、去重入库、更新本地 `stock_price`、状态映射、写价格变动日志、触发自动改价）。
- `controllers/publisher.js`：新增 `saveBindingPrice({ xianyuItemId, salePrice, syncPrice, confirm })`、`evaluatePriceChange` 用于 `pricePreview`/`priceApply`；发布/改价记录 `applied_cost`。
- `controllers/compliance.js`：新增官方协议拉取与版本提取、基线规则生成、`syncDocs`、`checkTextDetailed`（含规则出处）、`buildCopyPrompt`。
- `views/client.js`：整体重写（六页签 + 抽屉 + Pager + 主题 + 规范/提示词/绑定编辑）。
- `index.js`：新增 RPC：`bindingSave`、`adjustPriceSync`、`adjustPriceList`、`complianceRules`、`complianceSync`、`compliancePrompt`；所有列表 RPC 接受 `page/pageSize`；设置新增 `autoPriceSync/autoPriceMinDiff/costChangeMinPct/minProfit/minMarginPct/adjustSyncSeconds/complianceExtraUrls`；启动时写入基线规则，上游调价定时器（`adjustSyncSeconds`）。
- `models/store.js`：新增 3 张表、迁移 `applied_cost`、分页查询、`latestDraftForGid`（详情页展示最近草稿）。
- `test/selfcheck.mjs`：新增第 20 节（策略/分页/调价/规范/提示词/绑定改价/34 工具）。

### 12.2 工具清单（34 个 `voucher_*`）

新增：`voucher_price_adjust_sync`、`voucher_price_adjust_list`、`voucher_compliance_rules`、`voucher_compliance_rules_sync`、`voucher_compliance_prompt`；`voucher_price_apply` 增 `force`；列表类工具返回分页对象。

### 12.3 测试补充

| 项 | 方式 |
|---|---|
| 定价策略/阈值/保底/skip/apply | selfcheck 纯函数 + fake cli 调用断言 |
| 分页（pageSize 20/50/100，兼容 limit） | selfcheck + panel-e2e |
| 上游调价拉取、去重、状态映射 | selfcheck + 真实 RPC（maxPages:2） |
| 规范同步/版本解析/规则入库/提示词注入/二次校验 | selfcheck + 真实 RPC + panel-e2e |
| 绑定改价拒绝（已下架）与本地不变 | selfcheck + 真实 RPC + panel-e2e |
| 抽屉右侧滑出、Esc/遮罩关闭、分页控件、主题下拉颜色 | panel-e2e（真实 DSH CDP，39 项全 PASS） |

### 12.4 已知限制

- 真实闲鱼改价成功路径尚未用「在售」商品实测（当前唯一绑定商品已下架）；逻辑已由 selfcheck fake cli 验证，拒绝路径已真机验证。
- 卡易信余额 0.004 元，继续真实下单前需充值；本轮未再花费。
- 闲鱼官方规则中心无公开可抓页面，规范来源为可匿名访问的官方协议页 + 内置 18 条基线规则；用户可在设置追加自定义来源。
- `views/client.js` 中 `priceFor/floorPrice/suggestedPrice/parseSpecText/comboKey` 为 `shared/constants.js` 的浏览器镜像，改公式需两处同步（selfcheck 断言数值）。

---

## 13. 第四轮技术实现（2026-12-23）

### 13.1 新增/改动模块

| 文件 | 改动 |
|---|---|
| `shared/constants.js` | 新增 `GOODS_STATE_TEXT`、`DEFAULT_MARKUP_MODE`、`DEFAULT_MARKUP_TIERS`（472–477）、`RECOMMENDED_POLICY`、`normalizeMarkupTiers`、`markupTierFor`、`pricingExplain`；`priceFor` 支持分段/统一两种模式；`evaluatePriceChange` 返回 `tier/markupRate` 并带分段文案 |
| `models/store.js` | 新表 `voucher_markup_tiers`；`listMarkupTiers/saveMarkupTiers/seedMarkupTiers`；`queryNotifications/unreadNotificationCount/markAllNotificationsRead/clearStatusSeenForItem` |
| `controllers/status.js`（新） | `createStatusMonitor({store,shop,cli,cfg,logger}).check({confirm,autoOffline})`：预览/执行、自动下架、恢复提醒、失败告警、去重与 `lastStatusCheckAt/lastStatusResult` |
| `controllers/tools.js` | 设置读写支持 `markupMode/markupTiers/statusCheckSeconds/notifyDesktop`；`voucher_settings_get` 返回模板、推荐策略、上次检测、未读通知数；新增 `voucher_status_check`、`voucher_notifications`（工具总数 34→36） |
| `controllers/publisher.js` | 草稿定价错误信息带分段文案；改价预览返回 `tier/markupRate` |
| `index.js` | `inject` 增加 `sessionController/agents`；启动 `seedMarkupTiers` + 安装内置技能；`settings()` 增字段；`status` 增 `lastStatusCheckAt/lastStatusResult/notificationsUnread/recommended/skillsInstalled`；`saveSettings` 增字段；RPC 新增 `markupTiers/statusCheck/notifications/markNotificationsRead/assistantState/assistantContext/assistantSession/assistantSessions/assistantUse/assistantPrompt`；10s tick 状态检测定时器；`goods-notify` changed 时立刻检测一次；`WRITE_OPS` 增 `statusCheck/markNotificationsRead` |
| `views/client.js` | 镜像分段定价与 `RECOMMENDED_POLICY`；设置页分段模板编辑/试算/填入推荐值、状态一致性预览/执行与结果表；页头通知铃铛与通知中心弹窗（20s 轮询 + 可选桌面 `Notification`）；右下角 AI 助手浮窗（真实 DSH 会话 `SessionProvider` + `renderFactorySlot`，新会话/历史/快捷 chips）；`inject:['slots','sessions']`，main slot 增加 `children: {'card-voucher.assistant': {kind:'single',scope:'session'}}` |
| `lib/skills-install.js`（新） | `installBuiltinSkills/uninstallBuiltinSkills/BUILTIN_SKILL_OWNER`：复制内置技能到 `~/.dsh/skills/`，`.builtin.json` 标记，保护用户自装同名目录 |
| `builtin-skills/card-voucher/SKILL.md`（新） | `card-voucher` 技能：原则/流程/模板与推荐策略/状态检测/设置表/36 工具清单/边界 |
| `test/panel-e2e-round4.mjs`（新） | 第四轮真机验收：技能文件、分段模板与试算、推荐值保存、状态检测预览/执行、通知中心（临时事件后清理）、AI 助手真实会话与快捷提问、无 JS 报错 |

### 13.2 关键 RPC

- `statusCheck`：`{confirm?:boolean, autoOffline?:boolean}`；返回 `{checkedAt,confirm,autoOffline,total,checkedGids,items,errors,offlined,notified,changed}`。无 confirm 不写库；confirm=true 属写操作并记审计。
- `notifications`：`{state?,page?,pageSize?}` → `{items,total,page,pageSize,pages,unread,lastStatusCheckAt}`；`markNotificationsRead` → `{ok,changed,unread}`。
- 助手：`assistantState/assistantContext/assistantSessions/assistantUse`，`assistantSession` 返回 `{sessionId,title,renamed,seeded}`，`assistantPrompt {sessionId,text,context?}`。会话 id/历史/上下文存 `voucher_settings`（`assistantSessionId/assistantHistory/assistantContext`），不新增 state 文件。
- `saveSettings` 新字段：`markupMode`（tiered|flat）、`markupTiers`（数组）、`statusCheckSeconds`（0 或 ≥60）、`notifyDesktop`；`status` 返回脱敏设置与 `recommended`。

### 13.3 测试结果（第四轮）

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK`（新增 21 节：分段边界/推荐阈值/模板落库/状态检测 6 场景/通知查询与工具/技能安装，工具数 36） |
| `node test/tools-live.mjs`（真实库副本 `VOUCHER_DB`） | ✅ 36 工具，只读真实调用 + 写工具 confirm 门禁，`tools-live OK` |
| 真实 RPC `saveSettings`（推荐策略） | ✅ markupMode=tiered、tiers 472–477、3%/0.1/0.1/3%、900/600、autoOffline=true、autoPriceSync=false |
| 真实 RPC `statusCheck {confirm:false}` | ✅ total 1、checkedGids 1、items/errors 0（绑定商品上游在售） |
| 真实 RPC `assistantSession` / `assistantPrompt` | ✅ 创建并改名「卡券管理 · AI 助手」、seeded=true；助手能读取 card-voucher 技能回答分段模板与推荐值；消息/工具调用在真实会话内可见 |
| 技能安装 | ✅ `~/.dsh/skills/card-voucher/SKILL.md` + `.builtin.json`（from=dsh-vyra-card-voucher, version=0.1.1） |
| `node test/panel-e2e.mjs 9222`（回归） | ✅ 39/39 PASS |
| `node test/panel-e2e-round4.mjs 9222` | ✅ 29/29 PASS（详见 HANDOFF 第 12 节） |

### 13.4 已知限制

- 真实上游下架/禁售的自动下架动作未在真实闲鱼商品上演练（当前唯一绑定商品已是下架状态）；该路径由 selfcheck 的 fake cli 覆盖（自动下架成功/失败/仅通知/恢复提醒/去重/拉取失败不误下架）。
- 定时状态检测默认 600s 一次；绑定很多时逐 Gid 拉详情，注意上游频率。
- AI 助手真实会话的 `sessionController.list` 首次调用可能较慢（>15s），面板历史列表为异步加载；会话内模型回复耗时取决于 DSH 当前模型。
- 自动改价 `autoPriceSync` 推荐保持关闭；当前唯一绑定已下架，`priceApply` 预览为空，真实改价成功路径仍由 fake cli 单测覆盖。

---

## 14. 第五轮技术实现（2026-12-23，v0.2.0）

### 14.1 新增/改动模块

| 文件 | 改动 |
|---|---|
| `plugins/vyra-xianyu-delivery/vendor/worker.py` | 新增 `item_online` 与命令 `item-online`：显式 `payload["itemStatus"]="0"` + 保留 `quantity`，提交后 1.2s 复查 `itemEditDetail.itemStatus=="0"` 才成功 |
| `models/worker.js` | 新增 `itemOnline(itemId)` 调用 worker `item-online` |
| `models/store.js` | `voucher_bindings` 新增列 `description, images, original_price, stock, delivery, post_price, location_json, specs, sku_rows, edit_draft`（schema + MIGRATIONS，老库自动 ALTER）；`decorateBinding` 解析 JSON 字段 + `goods_img/goods_desc` 兜底；`upsertBinding/updateBinding` 支持全字段；`listDrafts/queryDrafts` 默认排除 `published`（`status='published'` 或 `includePublished=true` 才返回） |
| `controllers/publisher.js` | 新增 `prepareImages / bindingBase / normalizeListingFields / draftToFields`；`publish` 绑定全字段并支持本地/远程混合图片；`offline` 幂等；新增 `online`、`batchStatus('online'\|'offline', ids,{confirm})`、`saveBindingDraft`、`syncBindingEdit`、`discardBindingDraft` |
| `controllers/tools.js` | 新增 4 工具（总数 36→40）：`voucher_listing_online`、`voucher_listing_offline`、`voucher_listings_batch_status`、`voucher_listing_edit`；`voucher_draft_list` 默认排除 published；`voucher_draft_drop` 说明只删本地草稿记录 |
| `index.js` | `WRITE_OPS` 增加 `online/batchOnline/batchOffline/saveImage/bindingDiscardDraft`；RPC 新增/更新 `bindingGet`、`bindingSave`（带 `patch`：`saveDraft=true` 存草稿、`false` 真实同步；无 `patch` 兼容旧 salePrice 同步）、`bindingDiscardDraft`、`online`、`batchOnline`、`batchOffline`、`saveImage`（dataURL png/jpg/webp/gif/bmp ≤12MB 存 `~/.dsh/card-voucher/uploads`）、`imagePreview`（本地图→dataURL） |
| `views/client.js` | 新增 `renderEditor()` 统一弹窗；草稿/已上架共用编辑逻辑；多图上传/拖拽/主图/删除；已上架列表勾选+表头全选+批量上下架；已发布草稿「查看已上架/移出草稿」；修复多选 `onChange` 中清空 value 清掉 live FileList 的问题（先 `Array.from(files)`） |
| `builtin-skills/card-voucher/SKILL.md` | 更新至 40 工具与新流程（published 归档、多图上传、上下架/批量/已上架编辑） |
| `package.json` | 版本 `0.2.0`（触发技能覆盖安装） |
| `test/selfcheck.mjs` | 工具数 40，新增第 22 节用例（草稿归档/绑定全字段/本地草稿/同步门禁/上下架/批量/新工具） |
| `test/tools-live.mjs` | 工具数 40，写门禁新增 listing 3 项，副本库运行 `tools-live OK` |
| `test/panel-e2e-round5.mjs`（新） | 第五轮真机面板验收脚本（CDP 连接真实 DSH，见 §14.3） |
| `test/panel-e2e-assistant.mjs`（新） | AI 助手布局真机验收：已有对话无快捷问答；新会话居中快捷问答/拖动/双击居中等 |

### 14.2 关键 RPC（第五轮）

- `bindingGet {xianyuItemId}`：返回绑定完整字段（`images/specs/sku_rows` 数组、`edit_draft` 对象或 null，老绑定附带 `goods_img/goods_desc`）。
- `bindingSave {xianyuItemId, patch, saveDraft}`：
  - `saveDraft=true`：只写 `edit_draft`（合规预检，不调闲鱼，不改线上字段）；
  - `saveDraft=false`：`syncBindingEdit` 真实同步标题/内容/售价/原价/图片；已下架绑定拒绝；成功后清空 `edit_draft`、写价格历史/事件；
  - 无 `patch`：兼容旧 `salePrice/syncPrice` 路径。
- `bindingDiscardDraft {xianyuItemId}`：清空本地 `edit_draft`。
- `online / offline {xianyuItemId, confirm:true}`：单条真实上下架；`batchOnline / batchOffline {itemIds, confirm:true}` → `{done:[], skipped:[], failed:[{itemId,error}]}`。
- `saveImage {dataUrl, name}` → `{ok, path, size, name}`；`imagePreview {paths}` → `{images:{[path]:dataUrl}}`。

### 14.3 测试结果（第五轮）

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK`（第 22 节新增用例；工具数 40） |
| `node test/tools-live.mjs`（真实库副本 `VOUCHER_DB`） | ✅ 40 工具，只读真实调用 + 写工具 confirm 门禁，`tools-live OK` |
| 真实库迁移 | ✅ 重启后 `status` 返回 `version=0.2.0`、`skillsInstalled.version=0.2.0`；`drafts` 默认 total=0、`status=published` total=2；绑定 2 条含新字段 |
| `node test/panel-e2e-round5.mjs`（真实 DSH CDP） | ✅ 31/31 PASS（草稿归档、查看已上架/移出草稿按钮、统一 fixed 弹窗、多图上传/主图/删除/回显、已上架编辑本地草稿/丢弃、勾选批量真实下架/上架、真实改价 0.78→0.79→恢复 0.78、无 JS 报错） |
| `node test/panel-e2e-assistant.mjs`（真实 DSH CDP） | ✅ 11/11 PASS（已有对话不显示快捷问答/按钮；点「新会话」后居中显示快捷问答；屏幕正中 centerDiff=1.5,1.5；快捷卡片中心与窗口中心重合；标题栏拖动 Δ=(110,53)；双击回中；收起/展开；无 JS 报错） |
| 真实闲鱼写操作 | ✅ `item_online` 显式 itemStatus=0 + 复查生效；批量下架/上架真实成功；已上架编辑改价真实同步并恢复；`item.write` 60s 限流按预期返回可读错误 |

### 14.4 已知限制

- 已上架编辑真实同步仅覆盖标题/内容/售价/原价/图片；库存/运费/规格只保存本地绑定（当前 worker/闲鱼接口未写这些字段）。
- 闲鱼写操作 `item.write` 约 60s/次，批量上下架逐项执行，商品多时需等待或分批。
- 余额仍 ¥0.004：本轮未做真实发布/下单（真实发布不花钱，但下游真实下单需先充值）。
- 多规格商品上闲鱼仍为后续项；面板新 UI 仅覆盖 Chrome/Electron CDP 真机测试。

## 15. 第六轮技术实现（2026-12-23，自动发货审计 / 订单刷新 / 助手缩放）

### 15.1 改动文件

| 文件 | 改动 |
|---|---|
| `controllers/fulfill.js` | 新增 `sendRejectOf()`（识别 `ack.reject/flow`）与 `confirmOrThrow()`（校验 `{ok:false}`）；发货前拉 `goods/getDetail`，由 `usageFromGoods/htmlToText` 把 `goodsDetail/buyNotice/goodsDescribe` 转为纯文本（失败退回绑定 description），随卡密一起发送；发送成功后落 `error=sent_pending_confirm` 标记防重复发码；下单前拦 `in_refund`/`missing_buyer`；区分 `binding_disabled`/`no_binding` 且 blocked 事件去重；`orderDetail` 幂等回查传 `{outerNumber}`；账号退避真正指数增长；补写 blocked 订单 `gid` |
| `models/store.js` | `formatCards` 支持 `useTips`：卡密文案后追加 `【使用说明】`（与卡密正文去重），模板变量保持兼容 |
| `index.js` | 轮询冷启动 3s 先跑一轮；`retryPendingConfirm()` 在 `tick()` 之前独立执行；失败退避按连续失败次数指数增长（上限 15min）；`tick` 与补确认互不阻塞 |
| `views/client.js` | 助手窗口新增 e/w/s/se/sw 缩放手柄（min 360×320、视口夹取、右下 `◢`）；`openAssistant` 向后端对齐会话；订单页新增「拉取闲鱼待发货」按钮与 10s 本地订单自动刷新；已上架/草稿 footer 为缩放手柄留边距 |
| `test/panel-e2e-assistant.mjs` | 扩展至 15 项：右边缘、右下角、最小尺寸、缩放后双击恢复居中 |
| `test/panel-e2e-orders.mjs`（新） | 真机验收订单页拉取按钮/提示/列表刷新 |
| `test/selfcheck.mjs` | 新增第 23 节自动发货防线用例（拒收、confirm ok:false、sent_pending_confirm 不重发、缺买家/退款不采购、retryPendingConfirm 校验） |

### 15.2 自动发货正确性约束

- `cli.send` 必须检查 `ack.reject / ack.flow`，被拒收不得进入 `confirm`；`send_rejected` 不立即重试。
- `cli.confirm` 必须检查返回 `ok`；`ok:false` 保持 `delivering / confirm_failed`，不记销售。
- 发送成功先持久化 `sent_pending_confirm`，再确认发货；确认前中断时下一轮只确认不重发。
- 采购卡密前必须确认 `buyer_id` 存在且订单不处于退款中。
- 与闲鱼客服插件仅共用底层 `vendor/worker.py`；同一闲鱼商品不可同时在两边配置自动发货。

### 15.3 真实订单验证

- 订单 `5127920496064007915`：卡券站采购单号 `2026122312332440572`，卡密 `cardId=92101`，发送并确认成功，`sold-list NOT_SHIP total=0`；本地 `delivered`、利润 0.18、销量 +1；卡券站余额 ¥199.404。
- 测试结果：`selfcheck OK`、`panel-e2e-assistant 15/15`、`panel-e2e-orders 3/3`。

## 16. 第七轮技术实现（2026-12-23，订单详情 / 补发）

| 文件 | 改动 |
|---|---|
| `models/store.js` | `voucher_orders` 新增 `delivery_text` 列（schema + MIGRATIONS + `updateOrder` 白名单） |
| `controllers/fulfill.js` | 抽出 `buildDeliveryText` / `sendDeliveryText`；`processOrder` 发送成功后把完整文案写入 `delivery_text`；新增 `resendText(orderNo,{confirm})`（补发全文、不采购不确认、回写 `delivery_text`、记 `delivery_resent`） |
| `index.js` | 新增 RPC `orderResend`（WRITE_OPS 审计） |
| `views/client.js` | 订单列表新增「详情」按钮与居中详情弹窗（`data-cv-order-detail-modal`）：订单字段、卡密、完整发货文案、复制全文、补发按钮 |
| `test/panel-e2e-orders.mjs` | 扩展至 6 项：详情按钮、详情弹窗文案与卡密、补发按钮 |
| `test/selfcheck.mjs` | 第 23f 节新增 `delivery_text` 与 `resendText` 断言 |

真实补发：订单 `5127920496064007915` 补发成功（359 字全文含卡号与使用说明），截图 `test/shots/round7-01-order-detail.png`。

## 18. 第八轮技术实现（2026-12-23，随机轮询 / 详情同步 / 发货模板）

| 文件 | 改动 |
|---|---|
| `models/store.js` | 草稿新增 `delivery_template` 列；草稿/绑定查询带 `raw_detail / upstream_stock / detail_synced_at`；`formatCards` 支持 `{goods_detail}`（别名 detail/goods_desc）且不重复追加说明 |
| `controllers/sync.js` | `refreshGoods` / `syncAllGoods` 同步详情与上游库存（并发可配、TTL 跳过、forceDetails、进度/统计） |
| `controllers/publisher.js` | 草稿默认发货模板、发布写入绑定 `template`；草稿/绑定编辑接受 `deliveryTemplate`；绑定描述不再用原始商品描述兜底 |
| `controllers/fulfill.js` | `buildDeliveryText` 传 `goodsDetail` 给模板渲染 |
| `index.js` | 订单轮询 1–3 倍随机；新增 `deliveryPreview` RPC；同步进度带详情统计 |
| `views/client.js` | 订单页 60–180s 随机刷新；选品生成草稿后自动开编辑弹窗；只读原始详情+上游库存；闲鱼商品内容字段；发货模板编辑与测试预览 |
| `test/panel-e2e-round8.mjs` | 本轮真机验收 11 项 |

## 20. 第九轮技术实现（2026-12-23，扫码登录 / 多账号 / 发布错误）

| 文件 | 改动 |
|---|---|
| `models/xianyu-session.js` | 新增：复用共享 worker login-qr 流式扫码、登录态 30s 缓存与四态、accounts 归档/列表/切换（清 im_token） |
| `models/worker.js` | 导出 WORKER_ARGV_PREFIX；新增 workerError 分类：发布认证错误/限流 retryAfter；run 保留 code/retryAfter/links |
| `vyra-xianyu-delivery/vendor/worker.py` | 异常 JSON 补充 retryAfter；FAIL_BIZ_NEED_PUBLISH_AUTH 时带 code=publish_auth_required 与 raw 中的相关链接 |
| `index.js` | 接入 xianyuSession；RPC xianyuAuth/xianyuLoginStart/Status/Cancel/xianyuSwitchAccount；account 缓存存 state/tracknick/error；RPC 错误透传 code/retryAfter/links |
| `views/client.js` | 顶栏登录态/账号下拉/扫码按钮、登录二维码弹窗、过期横幅；发布按钮 60s 冷却倒计时与限流/认证错误提示；rpc 错误元信息 |
| `test/panel-e2e-round9.mjs` | 真机 9 项验收（登录态、账号下拉、真实二维码、取消扫码、限流冷却、认证错误提示） |

## 22. 第十轮技术实现（2026-12-23，闲鱼草稿箱）

| 文件 | 改动 |
|---|---|
| `vyra-xianyu-delivery/vendor/worker.py` | `publish()` 支持内部 `_draft` 分支；新增 `draft_publish()` 与 `draft-publish` 命令：新建走 `mtop.idle.idleitem.draft.publish`，已有 `draftId` 走 `mtop.idle.idleitem.draft.edit`，不占 `item.write` 预算 |
| `models/worker.js` | 新增 `saveXianyuDraft` |
| `models/store.js` | 草稿表新增 `xianyu_draft_id / draft_synced_at` 及迁移、允许更新字段 |
| `controllers/publisher.js` | 新增 `saveXianyuDraft(draftId,{confirm})`：合规复检、载荷校验、保存/更新闲鱼草稿、写回草稿 ID/类目/时间、事件记录 |
| `index.js` | `WRITE_OPS` 与 RPC 新增 `saveXianyuDraft` |
| `views/client.js` | 草稿列表与编辑弹窗新增「存闲鱼草稿箱/更新闲鱼草稿」按钮；显示闲鱼草稿 ID；编辑弹窗先保存当前字段再同步 |
| `test/selfcheck.mjs` | 第 26 节：确认拦截、新建、重复保存更新同一 ID、已发布草稿拒绝 |

## 23. 第十一轮技术实现（2026-12-23，详情懒同步与抽屉位置）

| 文件 | 改动 |
|---|---|
| `controllers/sync.js` | `refreshGoods`/`syncAllGoods` 的 `syncDetails` 默认改为 false |
| `index.js` | 单页/全量同步固定 `syncDetails:false`；`createDraft`/`createDrafts` 建草稿前自动 `refreshGoodsDetail`，返回 detailSynced/detailError；加载时清理遗留 `syncAllState.running` |
| `views/client.js` | 详情抽屉遮罩/面板 top:48px；移除「同步详情」按钮与手动同步；提示改为生成草稿自动拉取；单条/批量生成草稿显示同步详情进度 |
| `test/selfcheck.mjs` | 第 24 节新增默认不批量拉详情断言（全量与单页刷新） |

## 24. 第十二轮技术实现（2026-12-23，反向同步与详情按需）

| 文件 | 改动 |
|---|---|
| `controllers/xianyu-sync.js` | 新增闲鱼→本地绑定反向同步：列表状态/标题/价格 + 编辑快照描述/原价/图片/库存/类目；事件通知；幂等 |
| `controllers/status.js` | `check` 支持 `gids` 过滤与 `preloaded` 详情缓存，详情同步后复用同一次详情执行自动下架/通知 |
| `index.js` | 接入 `xianyuSync`；新增 RPC `xianyuItemsSync` 与 3–4 分钟随机定时任务；全量同步后触发状态检测；`goodsDetailSync` 更新绑定成本/利润并触发状态策略；`autoOffline` 默认开启；新增 `xianyuSyncSeconds` 设置 |
| `views/client.js` | 草稿/已上架新增勾选、批量/单条「同步上游」；已上架新增「同步闲鱼信息」；设置页新增闲鱼回写间隔 |
| `test/selfcheck.mjs` | 第 27 节：闲鱼快照解析、反向回写、下架状态、幂等 |

## 25. 第十三轮技术实现（2027-01-01，数据同步：导出 / 导入到其他设备）

目标：把本机 `~/.dsh/card-voucher/data.sqlite` 里的业务数据导出成一份 JSON，在另一台设备（或重装后）导入，实现跨设备同步；与闲鱼猎手同样的迁移方式，不引入外部依赖。

| 文件 | 改动 |
|---|---|
| `controllers/data-sync.js` | 新增：`collectExport` / `validateBundle` / `previewImport` / `applyImport` / `summaryCounts`；定义 `SYNC_TABLES`（14 张业务表）、`NON_SYNC_SETTINGS`（机器专属键）、`SECRET_SETTINGS`（appSecret）；导出格式 `{manifest:{format,version,exportedAt,counts,...}, data:{表:行[]}}` |
| `models/store.js` | 新增 `syncTables / listTableRows / countTableRows / findRow / importTables / backupToFile`；表清单 `SYNC_PK` 含 natural（业务键）与 auto（自增主键），草稿按 gid、改价历史/调价日志/事件/审计按业务键对齐，导入时自增 id 不采用导出值 |
| `index.js` | RPC 新增 `dataExport` / `dataImportPreview` / `dataImport`；`WRITE_OPS` 增加 `dataImport`；导入写事件日志 `data_import` |
| `controllers/tools.js` | 新增工具 `voucher_data_export` / `voucher_data_import`（默认只预览，confirm=true 才写库） |
| `views/client.js` | 设置页新增「数据同步」卡片：导出（下载 JSON + 复制 JSON）、选择同步文件（预览表/行数/可匹配数）、按合并方式导入、按整体替换导入（先备份） |
| `test/data-sync.test.mjs` | 新增 9 组用例：导出范围与脱敏、格式校验、预览不写库、merge/replace、密钥保护、草稿按 gid 对齐、工具层 |
| `package.json` | 版本 0.3.2 |

口径：
- 导出排除上游商品快照 `voucher_goods`（体积大、可随时重新同步）与机器专属缓存（余额/账号/上次同步时间/assistant 会话/notifyToken/skills.installed 等）。
- `appSecret` 默认不导出；导入默认不用文件里的密钥覆盖本机密钥，需 `includeSecrets:true`。
- 导入在单个 SQLite 事务内完成，失败整体回滚；`replace` 先 `VACUUM INTO` 备份当前库（备份路径随返回给出）。
- 合并语义：按业务键对齐——本机已有对应行整行覆盖为导入值，没有则插入，本机独有的行保留；再次导入幂等。
