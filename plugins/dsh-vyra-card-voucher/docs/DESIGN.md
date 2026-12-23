# 卡券管理插件（dsh-vyra-card-voucher）设计文档

> 状态：已对齐需求（含 2026-12-22 补充：存储 / 合规 / 商品维度 / 价格同步）
> 最后更新：2026-12-22

## 1. 总体结构

```
DSH Host
 ├─ 卡券管理插件 dsh-vyra-card-voucher
 │    ├─ lib/cardshop.js     卡易信 API 3.0 客户端（签名/调用/错误）
 │    ├─ lib/store.js        本地 SQLite（全部数据落库）
 │    ├─ lib/worker.js       复用 vyra-xianyu-delivery/vendor/worker.py（闲鱼侧）
 │    ├─ lib/compliance.js   闲鱼社区规范校验（禁用词/正则/规则）
 │    ├─ lib/publisher.js    站内商品 → 闲鱼草稿/发布/下架/改价
 │    ├─ lib/fulfill.js      自动发货编排（绑定 → 卡密 → 发送 → 确认）
 │    ├─ lib/sync.js         价格/销售/分类/上下架同步
 │    ├─ lib/tools.js        voucher_* 工具（给 AI）
 │    ├─ index.js            Host：工具/路由/轮询/定时同步
 │    └─ client.js           Web：侧边栏「卡券管理」面板
 └─ 依赖
      ├─ vyra-xianyu-delivery 的 vendor/worker.py（闲鱼登录态/发布/改价/下架/发消息/确认）
      └─ 卡易信 API 3.0（https://cardshop.im01.cn）
```

**原则**：不改闲鱼客服的库/代码；发布默认走「草稿」，人工确认后发布；写操作工具需 `confirm`。

## 2. 数据模型（`~/.dsh/card-voucher/data.sqlite`，WAL）

### 2.1 voucher_goods（站内商品快照）
| 字段 | 类型 | 说明 |
|---|---|---|
| gid | TEXT PK | 站内商品号（= API goodsId） |
| name | TEXT | 商品名 |
| price | REAL | 站内售价 `salesPrice` |
| stock_price | REAL | 拿货价 |
| goods_type | INTEGER | 1 卡券 / 3 直充 |
| sku_type | INTEGER | 0 单规格 / 1 多规格 |
| state | INTEGER | 1 在售 |
| img | TEXT | 图片 URL |
| category | TEXT | 分类名（从 `getDirs` 映射或商品字段） |
| sales_count | INTEGER | 站内销量（`salesCount`，无则 0） |
| raw | TEXT | 原始 JSON |
| fetched_at | TEXT | 抓取时间 |

### 2.2 voucher_drafts（上架草稿）
| 字段 | 说明 |
|---|---|
| id PK | |
| gid | 站内商品 |
| title / desc / price / original_price / delivery / category | 闲鱼草稿内容 |
| images | JSON 数组（站内阿里 CDN 图） |
| status | draft / publishing / published / failed |
| item_id / error | 发布结果 |
| compliance | JSON：合规检查结果 `{ok, errors[], warnings[]}` |
| created_at / updated_at | |

### 2.3 voucher_bindings（已上架 / 绑定）
| 字段 | 说明 |
|---|---|
| id PK | |
| xianyu_item_id UNIQUE | 闲鱼商品 ID |
| title | 闲鱼标题 |
| gid | 站内 Gid |
| goods_name | 站内商品名 |
| cost_price / sale_price / profit | 拿货价 / 售价 / 利润 |
| category | 分类（闲鱼侧 `cat_name` 或站内分类） |
| sku / attach | 预留 |
| template | 发货模板 |
| enabled | 是否参与自动发货 |
| on_sale | 闲鱼是否在售 |
| synced_at / created_at | |

### 2.4 voucher_orders
| 字段 | 说明 |
|---|---|
| order_no PK | 闲鱼订单号（= outerNumber） |
| account_id | 闲鱼账号 |
| buyer_id / buyer_nick / item_id / quantity / amount | 闲鱼侧 |
| gid / cardshop_no | 卡券站 |
| state | new / ordering / delivering / delivered / blocked / failed / refunded |
| error | 失败原因 |
| cards_json | `[{cardId,cardNo,cardPwd}]` |
| profit | 本单利润 = amount − cost×quantity |
| attempts / last_attempt_at | 重试 |
| created_at / updated_at | |

### 2.5 voucher_price_history
`id, gid, item_id, old_cost, new_cost, old_sale, new_sale, old_profit, new_profit, reason, changed_at`

### 2.6 voucher_sales（销售统计）
`gid, item_id, date, orders, amount, profit`（按日聚合；订单成功时累加）

### 2.7 voucher_events（人工事件/通知）
`id, kind, order_no, gid, message, state(unread/read), created_at`

### 2.8 voucher_settings
`key/value`：appId、appSecret、apiBase、pollSeconds、maxOrdersPerTick、notifyToken、markupRate、markupFixed、template、autoOffline、autoPriceSync、priceSyncThreshold、complianceStrict、confirmOnSend。

**复用读取**：闲鱼客服库（`~/.dsh/xianyu-delivery/data.sqlite`）的 `orders`（amount/state/created_at）、`items`（title）、`item_drafts`（cat_name/leaf_id）只读，用于补销售与分类。

## 3. 卡易信 API 客户端（lib/cardshop.js，已写）

```js
createCardshop({ appId, appSecret, apiBase })
  .call(path, body)      // 自动签名；code!==1000 抛 CardshopError
  .account() .goodsList() .goodsDetail(goodsId) .goodsDirs()
  .orderCreate() .orderDetail() .orderRefund()
  .cardDetail(cardId) .cardVoid(cardId)
  .complaintCreate() .cdkeyCreate(goodsId)
```
签名：`MD5(X-App-Id + appSecret + X-Version + X-Timestamp + bodyJson)`，请求头 `x-app-id / x-version:3.0 / x-timestamp / x-signature`，UTF-8。
下单字段：`goodsId = Gid`、`count = quantity`、`notifyUrl = ''`（无公网）、`outerNumber = order_no`、`safePrice = amount`、`sku = ''`、`attach = []`。
错误示例：`1001 商品已删除`、`1001 商品编号格式不正确`；下单重复 → 回查 `orderDetail({outerNumber})`。

## 4. 闲鱼社区规范合规（lib/compliance.js）

- 规则表 `RULES`：`{ id, level: 'block' | 'warn', test: RegExp | fn( 文本 ) → 匹配, message }`
- 输入：标题 + 正文 + 图片 URL/说明；输出 `{ ok, errors[], warnings[] }`。
- **block（硬拦截，不可降级）**：外挂/破解/脚本/代练/代充代开、VPN/翻墙、账号租售、刷量/代实名、违规会员代充、赌博/色情/处方药/烟草/金融禁售、站外引流（微信/QQ/电话/二维码）、虚假绝对化（官方授权/100%/永久/无限/包过）。
- **warn（提示，可放宽）**：绝对化用语程度较轻、缺少「虚拟商品不退不换」声明、过长/过短标题。
- 校验点：`voucher_draft_create` 之后、`voucher_publish` 之前都跑；`voucher_compliance_check` 供预检。
- `voucher_draft_create` 不合规 → 落库但 `status='blocked'`，给出原因；`voucher_publish` 若 `status=blocked` 拒绝。

## 5. 上架 / 下架 / 改价（lib/publisher.js）

### 5.1 草稿创建
- 输入 Gid → 读 `voucher_goods`（无则先 `goodsDetail` 刷新）。
- 价格：`salePrice = round(stock_price × (1 + markupRate/100) + markupFixed, 2)`；超过 2 位小数截断；≤0 拒绝。
- 标题：站内名称（超 30 字截断）；正文：站内 `goodsDescribe/goodsDetail` 清洗为文本 + 固定「虚拟商品，发出后不退不换」声明；分类取站内分类。
- 合规校验 → 不合规 `status='blocked'`。
- 同 Gid 已有 draft/binding → 返回 `{ existing }` 不重复建。

### 5.2 发布（写，需 confirm）
`publishDraft(draftId)`：
1. 校验草稿 `status in (draft, failed)`、合规 `ok`；
2. 图片：站内 `img` 下载到临时文件 → `media-upload` → 闲鱼图片；
3. `publish({title, desc, images, price, delivery:'无需邮寄'})` → `itemId`；
4. 写 `voucher_bindings`（`cost_price=stock_price, sale_price=price, profit, category, on_sale=1`）；
5. 草稿 `published`；失败 `failed` + error，保留草稿。

### 5.3 下架
- 触发：`sync_offline` 检查站内 `state≠1`/`stock_price` 无货（或 `stockCount=0`）→ 对应绑定 `enabled=1` 且 `on_sale=1` → `item-offline` → `on_sale=0`，写 `voucher_events('auto_offline')`。
- 撤销：记录下架前状态；手动“上架”调 worker 重新发布/或在售操作（先支持手动改回 `on_sale=1` 并记录）。
- 手动按钮：上架/下架（经 worker `item-offline`，上架暂无 worker 命令 → 用 `item-update` 或提示面板）。

### 5.4 改价（写，需 confirm）
- `price_preview()`：遍历启用绑定 → 拉站内现价 → 计算新售价/新利润 → 返回 diff（不含写）。
- `price_apply({confirm})`：
  - 仅 `on_sale=1` 且价格变化的商品；
  - `item-update(itemId, {price: 'newPrice'})`；
  - 成功：更新 `sale_price/profit`，写 `voucher_price_history`；
  - 失败：记录事件，不改绑定（真实价为准）。
- 自动改价默认关闭（`autoPriceSync=false`），首版手动预览+应用。

## 6. 自动发货（lib/fulfill.js）

```
轮询 sold-list(NOT_SHIP)
  → 对每单：取绑定 → 无绑定 blocked
  → 无卡密：order/create(goodsId=Gid, count, outerNumber=order_no, safePrice=amount)
  → 卡密为空 → blocked:empty_cards
  → 渲染模板 → send → confirm → delivered + 记 profit + 累计 voucher_sales
  → 失败：退避重试 3 次 → failed + voucher_events('manual_needed')
```
- 幂等：订单号作 `outerNumber`；`order/create` 报“已存在” → `orderDetail` 取回。
- 确认失败：保持 `delivering`，下轮只重试 confirm。
- 余额不足 / 商品删除 → `failed` + 明确 error。
- 账号：`account_id` 记录；多账号时按 `account_id` 隔离订单。
- 通知：`voucher_events`（面板未读角标）。

## 7. 工具（AI，前缀 voucher_）

写操作参数 `confirm: true` 才执行（publish / price_apply / order_refund / card_void / sync_offline）。其余只读。
详见需求 F9。每个工具返回 `{ok, data}`。

## 8. 面板（client.js）

5 个页签（选品 / 草稿 / 已上架 / 订单 / 价格 / 设置，其中选品+已上架即商品维度）。复用 `sidebar.panellist` + `main` 槽位，RPC 走 `/api/card-voucher/rpc`。

## 9. Host 入口（index.js）

```ts
apply(ctx, cfg) {
  store = createVoucherStore(cfg.dataFile || defaultDataFile())
  shop  = createCardshop({appId, appSecret, apiBase})
  cli   = createWorkerCli({command: cfg.workerCommand})
  tools = createVoucherTools({store, shop, cli, cfg})
  ctx.tools.register(...tools)
  ctx.inject(['webServer'], owner => owner.webServer.register({path:'/api/card-voucher/rpc', handler}))
  // 定时：轮询待发货 + 定时同步（价格/销售/上下架）
  ctx.effect(interval)
}
```

## 10. 安全与失败处理
- 密钥不进日志；卡密面板脱敏显示；写操作 confirm。
- 外部调用超时；统一 `{ok:false,error}`；订单幂等；合规默认阻断。
- 失败留痕（voucher_events + voucher_orders.error + 草稿 error）。

## 11. 里程碑
1. 脚手架 / API 客户端 / store ✅（store 需按新表补充）
2. compliance.js（规则表 + 校验）
3. worker.js（复用 worker.py）
4. publisher.js（草稿/发布/下架/改价）
5. fulfill.js（发货编排 + 轮询）
6. sync.js（价格/销售/分类/下架同步）
7. tools.js + client.js
8. 自测 + 文档

## 12. 第二轮迭代（2026-12-22，真机验收后按需求补充）

### 12.1 本地库优先（Local-first）
- 所有列表/详情/分类/草稿/订单/价格历史/上游调价记录都读 `~/.dsh/card-voucher/data.sqlite`，不访问远程。
- 面板 `status` 只读 settings 里的缓存（`lastBalance/lastAccount/lastBalanceAt/lastAccountAt/lastGoodsSyncAt/lastAutoSyncAt/syncAllState`）；`测试连接 / 查余额`（RPC `testAccount`）才访问卡易信 `user/getAccount` + worker `status` 并写回缓存。
- 访问远程的入口只有：`重新拉取`（goodsRefresh 单页）、`全量同步`（goodsSyncAll 全部页）、`同步详情`（goodsDetailSync 单商品）、`同步站内价格`（syncPrices 按绑定 gid 拉详情）、`定时同步`（同上，按 syncSeconds）、`测试连接`、发布/改价/下架/发货这些写操作。
- 同步策略对比：
  - 增量快照：`goods/getList` 单页（100 条），带 `showDirId=1` 返回 `dirIds`。
  - 全量同步：先 `goods/getDirs` 刷两级分类树，再逐页 `goods/getList`（`allPage` 页，当前 3871 个商品 / 39 页，约 87s），全部 `upsertGoods`；进度写 `syncAllState`，面板每 1.5s 轮询。
  - 定时同步：不翻全站，只对**已绑定商品**的 gid 逐个 `goods/getDetail`（通常个位数请求），更新拿货价/状态/库存/描述并重算绑定利润。
  - 详情同步：`goods/getDetail` 按需拉单个商品，写 `goods_desc`(HTML→纯文本)/`buy_notice`/`stock_count`/`face_value`/`detail_raw`/`detail_synced_at`。

### 12.2 两级分类
- 卡易信 `goods/getDirs` 返回 `[{id,name,img,children:[{id,name,img}]}]`：25 个一级分类 + 436 个二级分类。
- `voucher_categories` 保存两级：`level=1` 一级（parent_id 空）、`level=2` 二级（`parent_id/parent_name` 指向一级）。
- 商品分类：`goods/getList` 默认不返回分类，需 `showDirId=1` 返回 `dirIds`（二级分类 ID 数组）；`upsertGoods` 按本地分类表把第一个命中的二级 ID 映射成 `category`（二级名）/`dir_id`，并带出 `parent_category`（一级名）/`parent_dir_id`。全量同步后 3871 个商品中 3859 个有分类，其余 12 个上游未挂分类。
- 筛选：`listGoods({dirId})` 传一级 ID 命中其下所有二级商品，传二级 ID 命中该二级商品；面板分类下拉用 `<optgroup>` 展示一级 → 二级两级。

### 12.3 商品详情（行点击）
- 选品/已上架列表点击行 → RPC `goodsDetail(gid)` 读本地 `voucher_goods` + `detail_raw`，面板显示：名称/状态/类型/上架状态/两级分类/拿货价/建议售价/面值/库存/销量/关联草稿与闲鱼绑定/图片/描述/买前须知/原始字段 JSON。
- 本地没有详情时显示「同步详情」按钮（RPC `goodsDetailSync` 远程拉一次并缓存）。

### 12.4 草稿全字段（闲鱼商品信息）
- 草稿即待发布的闲鱼商品，字段：`title`（标题）、`desc`（内容/描述）、`price`（售价）、`original_price`（原价/划线价）、`stock`（单规格库存 1–999999）、`delivery`（无需邮寄/包邮/按距离计费/一口价/运费模板）、`post_price`（一口价运费）、`location_json`（发货地，可空用 worker 默认）、`images`（图片 URL 数组，第 1 张主图）、`specs` + `sku_rows`（多规格：`specs=[{name,values[]}]` + `skuRows=[{specs:{名:值},price,stock}]`；面板用「规格名: 值1, 值2」多行文本 → 「生成规格组合」笛卡尔积表格填价格/库存）、`category`（站内二级分类）、`xianyu_category`（发布后由 worker 返回的闲鱼分类写入）。
- 发布载荷：`worker.publish` 新增可选参数 `quantity`（单规格库存；默认 1，兼容旧调用）；多规格传 `specs/skuRows`，`itemSkuList` 每行带价格与库存。`peer worker.py` 的 `item.write` 限流仍是每 60s 1 次。

### 12.5 数据关联模型（草稿 / 闲鱼商品 / 站内商品 / 订单）
```
voucher_goods.gid  ──1:0..1──  voucher_drafts（待发布，gid 外键；发布后 item_id 回写）
       │                              │ publish
       │                              ▼
       │                     voucher_bindings（xianyu_item_id UNIQUE ↔ gid，一闲鱼商品绑一个站内商品）
       │                              ▲
       │ 订单                       sold-list item_id
       ▼                              │
voucher_orders（order_no=闲鱼单号，item_id 闲鱼商品 ID）──经 binding.gid──▶ 向卡易信 order/create({goodsId: gid, outerNumber: order_no})
```
- 一个站内商品 `gid` 最多绑定一个闲鱼商品（`getBindingByGid` 拦截/复用）；一个闲鱼商品 `item_id` 对应唯一 `gid`（`ux_voucher_bind_item`）。
- 发货：闲鱼订单的 `item_id` → `voucher_bindings` → `gid` → 卡易信 `order/create` → 卡密 → 闲鱼聊天消息 + 确认发货。
- 改价/下架/自动同步都通过 binding 的 `xianyu_item_id` 与 `gid` 双向映射。

### 12.6 为什么直充不支持上闲鱼自动发货 / 哪些商品支持
- 卡易信商品 `goodsType`：`1` 卡券（下单返回 `cards[{cardNo,cardPwd}]`卡密）；`3` 直充（下单只返回充值结果，没有卡密，且通常需要 buyer 的充值账号/手机号）。
- 本插件自动发货 = 把卡密按模板发到闲鱼聊天并确认发货 → 只有「卡券」能提供可发送的卡密；直充既没有可发的卡密，又拿不到买家充值账号，无法闭环；面板「选品」里直充带 `直充` 标签，`createDraft`/`buildDraft` 直接拦截并返回原因文案。
- **支持上架的条件**：`goodsType=1`（卡券）且 `state=1`（在售）且 `stock_price>0`（拿货价有效）且 `skuType=0`（单规格；上游当前没有多规格商品，草稿层已支持但 fulfillment 未接 sku 传参）且合规预检通过（无违规词/站外引流等）。直充（`goodsType=3`，当前约 2068 个）不支持自动发货上架。

### 12.7 自动同步与调价信息接口
- 设置项：`syncSeconds`（定时同步秒，0=关，最小 60，热生效）、`autoPriceSync`（定时同步后是否自动改闲鱼价，默认关）、`autoPriceMinDiff`（自动改价最小价差，默认 0）。
- 卡易信 API 3.0 **没有查询历史调价的接口**；只有「商品变更通知」回调（`{goodsId, money, status, skus}`，同样签名）和商品列表/详情里的当前价。本插件提供：
  - `POST /api/card-voucher/goods-notify`：验签→更新本地拿货价/状态→写 `voucher_goods_price_log(source='notify')`→记事件→若开启自动改价则异步应用。
  - 每次同步（增量/全量/详情/定时）发现拿货价或状态变化时自动写 `voucher_goods_price_log`；面板「价格」页与工具 `voucher_price_changes` 可查。
  - 闲鱼改价历史仍保存于 `voucher_price_history`（`priceApply` 成功后写入）。

### 12.8 面板改动摘要
- 选品：行点击详情卡片、两级分类下拉、全量同步按钮 + 进度、上次同步时间、直充标签。
- 草稿：表格加库存/图片列；编辑草稿含全字段（标题/内容/售价/原价/库存/运费方式/运费/图片管理/多规格组合表）。
- 已上架：点商品查看站内详情。
- 价格：新增「上游调价记录」区与同步原理说明。
- 设置：自动改价开关、最小价差、缓存时间展示、测试连接刷新缓存。

---

## 13. 第三轮设计（2026-12-23）

### 13.1 数据模型增量（共 14 张表）

| 表 | 作用 | 关键字段 |
|---|---|---|
| `voucher_upstream_price_changes` | 上游调价页拉取的每次调价记录 | `gid, name, old_price, new_price, changed_at, synced_at`，唯一键 `(gid, changed_at, old_price, new_price)` 去重 |
| `voucher_compliance_docs` | 闲鱼规范文档缓存 | `key, title, url, version, content, content_length, ok, error, synced_at` |
| `voucher_compliance_rules` | 结构化规则库（基线 18 条 + 自定义来源） | `id, level(block/warn), category, pattern, message, source, enabled` |
| `voucher_bindings.applied_cost` | 上次改价时使用的拿货价，用于判断成本变动幅度 | 迁移时回填历史值 |

上游调价接口：`POST https://cardshop.im01.cn/inside/getAdjustPrice`，无需签名，body `{ nowPage, everyPage, keyWord }`；每页最多 20 条；返回 `{ code:1000, cutPage:{AllCount,AllPage,NowPage,EveryPage}, data:[{Gid,Name,OldSalePrice,SalePrice,StockPrice,State,OldUpdateTime}] }`。`SalePrice` 为拿货价；`State`：1 在售→本地 1，2 暂停/3 禁售→本地 0，未知保持原值。

### 13.2 定价策略

- `priceFor(cost) = round2(cost × (1 + markupRate/100) + markupFixed)`
- `floorPrice(cost) = round2(max(cost + minProfit, cost × (1 + minMarginPct/100)))`
- `suggestedPrice = round2(max(priceFor, floorPrice))`
- `evaluatePriceChange({ appliedCost, newCost, currentSalePrice, settings })`：
  1. 计算拿货价变动百分比 `costPct = |newCost − appliedCost| / appliedCost × 100`（`appliedCost` 缺失时按当前成本兜底）；
  2. 新建议售价 `newSale = suggestedPrice(newCost)`；
  3. 若 `costPct < costChangeMinPct` 或 `|newSale − currentSalePrice| < autoPriceMinDiff` → `action='skip'` 并给出原因；
  4. 否则 `action='apply'`。
- 自动改价只应用 `action==='apply'` 的行；手动 `priceApply` 支持 `force:true` 跳过阈值。

### 13.3 分页契约

所有列表接口返回 `{ items, total, page, pageSize, pages }`，默认 `pageSize=20`，面板可选 20/50/100；`limit` 参数兼容等价 `pageSize`。涉及：goodsList、drafts、bindings、orders、pricePreview、priceChanges、adjustPriceList、priceHistory、events、audit。

### 13.4 绑定编辑与改价

- `bindingSave`：只允许改标题/售价/同步开关；分类（站内/闲鱼回显）只读；售价变更且 `syncPrice=true` 时调用 `publisher.saveBindingPrice` → worker `itemUpdate(id,{price})`，成功后才更新本地 `sale_price` 并写 `voucher_price_history(reason='manual')`；未改价返回 `changed:false`；已下架商品（`on_sale=0`）拒绝并提示「本次未保存」。`syncPrice=false` 时仅保存本地。

### 13.5 合规库与提示词

- 内置 18 条基线规则（15 block + 3 warn）每次同步写入 DB；官方规范来源为闲鱼/阿里协议页（4 个 URL），设置中可追加自定义来源（`complianceExtraUrls`，每行 `标题|URL` 或 `URL`）；版本从正文提取日期，失败时保留 `ok/error` 记录。
- `buildCopyPrompt`：输入商品名/分类/价格/卖点，拼接 DB 规则（含 level/category/message/source）、已同步协议标题+版本+摘要，以及「生成后必须再做一次 complianceCheck 二次验证」要求。

### 13.6 界面交互

- 商品详情：`position:fixed; right:0; width:min(640px,94vw)` 右侧抽屉，遮罩 + `cvSlideIn/cvFadeIn` 动画，Esc/遮罩/关闭按钮关闭；`goodsDetail` 返回 `draft`（最近一条草稿，含 published）与 `binding`。
- 主题：面板 `useTheme()` 监听 `html[data-ds-theme-source]`、`body[data-ds-dark-theme]`、`matchMedia`，产生深/浅两套调色板；每个原生 `select` 与 `option/optgroup` 均显式设置 `backgroundColor`/`color` 并设置 `colorScheme`，确保 Windows Chromium 下深色下拉不出现白底白字。

---

## 14. 第四轮设计（分段加价 / 状态一致性 / AI 助手 + 技能）

### 14.1 分段加价模板与推荐策略

- 唯一公式仍在 `shared/constants.js`：`DEFAULT_MARKUP_TIERS`（472–477）、`normalizeMarkupTiers`、`markupTierFor`、`priceFor`、`pricingExplain`、`RECOMMENDED_POLICY`。区间统一左闭右开 `[minCost, maxCost)`，最后一段 `maxCost=null` 表示无上限；成本低于首段下限时归首段，高于末段时归末段。
- 存储：新表 `voucher_markup_tiers(template_id PK, name, rate, min_cost, max_cost, sort, updated_at)`；`store.seedMarkupTiers()` 仅在表空时写入默认 6 段，之后以 DB 为准；`saveMarkupTiers(tiers)` 校验非空与模板 ID 不重复后覆盖写。
- 模式：`markupMode='tiered'`（默认）走分段费率；`'flat'` 或无模板时回退统一加价率 `markupRate`。固定加价 `markupFixed` 两种模式都叠加；`suggestedPrice = max(priceFor, floorPrice)`。
- 推荐策略 `RECOMMENDED_POLICY`：`tiered / 3% / ¥0.10 / minProfit ¥0.10 / minMargin 3% / adjustSync 900s / syncSeconds 0 / statusCheck 600s / autoOffline true / autoPriceSync false / notifyDesktop true`。`evaluatePriceChange` 返回 `tier`（命中模板名）与 `markupRate`，reason 带分段文案。
- 镜像：`views/client.js` 同步一份 `DEFAULT_MARKUP_TIERS / RECOMMENDED_POLICY / normalizeMarkupTiers / markupTierFor / priceFor / floorPrice / suggestedPrice / pricingExplain`（改一处必须改两处）。

### 14.2 状态一致性检测器 `controllers/status.js`

- `createStatusMonitor({store, shop, cli, cfg, logger})` 提供 `check({confirm=false, autoOffline=null})`：
  - `confirm=false` 预览：只拉上游详情做判定，不写库、不下架、不发通知（返回 `items/errors/offlined/notified/changed`）。
  - `confirm=true` 执行：`store.saveGoodsDetail` 写回本地状态；按策略自动下架或通知；写 `lastStatusCheckAt/lastStatusResult` 与 settings `statusNotifySeen` 去重表。
- 失效信号只用上游 `detail.status`（1 在售；0/2/3 异常），`stockCount=0` 不算失效（上游在售无库存仍可下单）。
- 事件 kind：`upstream_offline`（已自动下架）、`upstream_down`（仅通知待手动）、`upstream_offline_failed`、`upstream_restored`；通知查询 `kind LIKE 'upstream_%'`。
- 去重 key：`itemId:down-<state>`、`itemId:fail`、`itemId:restored`；上游在售时清理 down/fail；自动下架成功后清 itemId 前缀。恢复提醒仅当绑定启用、闲鱼下架且上次本地状态非 1。
- 触发：`index.js` 10s tick 检查 `statusCheckSeconds`（0=关，最小 60，busy guard，默认 600）；`goods-notify` 收到 changed 时立刻执行一次；RPC `statusCheck` 与工具 `voucher_status_check` 手动触发。

### 14.3 通知出口

- 存储：复用 `voucher_events`（kind 以 `upstream_` 开头），新增 `store.queryNotifications({page,pageSize,state})`、`unreadNotificationCount()`、`markAllNotificationsRead()`；`queryNotifications` 返回分页 `{items,total,page,pageSize,pages}` 与 `unread`。
- 面板：页头「🔔 通知（n）」+ 固定右上通知中心弹窗（分页、全部已读、kind 标签）；挂载与每 20s 轮询 `notifications`；首次只记录已有未读不弹桌面通知，之后出现新未读且 `notifyDesktop=true` 且浏览器已授权时 `new Notification(...)`。
- 工具：`voucher_notifications({state?,page?,pageSize?})` 只读本地；`voucher_status_check` 属远程只读/写确认混合，`confirm=true` 才会改本地/下架。

### 14.4 面板 AI 助手（真实 DSH 会话）

- 宿主（`index.js`）：`inject = ['tools','sessionController','agents']`；`hostService(name)` 先 `ctx.get` 再 `ctx[name]`。
  - RPC `assistantState`：读 settings `assistantSessionId/assistantHistory/assistantContext`。
  - `assistantSession`：`sessionController.create({cwd:~/.dsh/card-voucher})` → `rename(标题)` → 优先 `agents.get(sessionId).inject(...)` 注入 `[[CARD_VOUCHER_ASSISTANT_SETUP]]` 开场上下文（读技能 + 原则 + 当前页签/Gid），失败退回 `controller.prompt({mode:'queue'})`。
  - `assistantPrompt`：发送用户消息并更新上下文；`assistantSessions`：`controller.list` 过滤标题以「卡券管理 · AI 助手」开头或已知历史 id；`assistantUse` 校验后切换并记历史；`assistantContext` 存当前页签/Gid。
- 客户端（`views/client.js`）：`inject:['slots','sessions']`；`main` slot 注册 `children: {'card-voucher.assistant': {kind:'single', scope:'session'}}`，从而获得 `SessionProvider/renderFactorySlot/sessions`；`Panel(props)` 接收并传递给助手浮窗。打开时 `sessions.refresh()` + `sessions.retain(id,{source:'cardVoucherAssistant'})`（unknown session 最多重试 8 次），渲染 `SessionProvider` + `renderFactorySlot('conversation.content',{variant:'embedded',phase:'active',hero:false})`；关闭/切换时 `held.release()`。浮窗含新会话、历史列表、快捷问题 chips（随当前页签）。
- 降级：若宿主未提供 `SessionProvider/renderFactorySlot`，浮窗提示宿主未提供会话渲染，不影响面板其他功能。

### 14.5 内置技能安装 `lib/skills-install.js`

- 启动 `ctx.effect` 调 `installBuiltinSkills({builtinDir: './builtin-skills', targetDir: '~/.dsh/skills', version})`，把 `builtin-skills/card-voucher/SKILL.md` 复制到 `~/.dsh/skills/card-voucher/`，写 `.builtin.json`（`from: dsh-vyra-card-voucher, name, version, installedAt`）。
- 规则：无标记的同名用户目录跳过；版本相同跳过；版本变化覆盖自有目录；`uninstallBuiltinSkills` 只删带本插件标记的目录；结果写 settings `skills.installed`，失败只记日志不影响启动。

### 14.6 设置页新增 UI

- 定价策略卡：加价方式下拉（tiered/flat）、6 段模板可编辑表（ID/名称/费率/下限/上限/区间）、拿货价试算、推荐值一键填入、阈值/利润/间隔/自动改价；`markupMode=flat` 时显示统一加价率。
- 状态一致性卡：间隔、上次检测结果、自动下架开关、桌面通知开关、预览/执行按钮、结果表（商品/上游状态/策略/执行结果）与 errors。
- 页头：铃铛通知入口；右下角：AI 助手 FAB 与浮窗（z-index 低于详情抽屉与模态框）。

---

## 15. 第五轮设计（草稿归档 / 统一编辑弹窗 / 上下架与批量）

### 15.1 草稿与绑定状态模型

- `voucher_drafts.status` 取值：`draft / blocked / publishing / failed / published`。`listDrafts/queryDrafts` 默认排除 `published`；面板草稿页状态下拉默认「待处理草稿（不含已发布）」，另提供 `published` 归档筛选。
- 发布成功后草稿保留为 `published` 归档记录（用于溯源），界面不再默认显示；用户可在归档筛选里「查看已上架」或「移出草稿」（`dropDraft` 只删本地记录）。
- 已上架商品状态以绑定 `voucher_bindings.on_sale` 为准：`online/offline` 与批量接口成功后才更新本地，失败不改本地；`offline` 幂等，`online` 先校验上游 `status=1` 再调 `worker.itemOnline`。

### 15.2 绑定全字段 + 本地编辑草稿

- `voucher_bindings` 新增列：`description, images, original_price, stock, delivery, post_price, location_json, specs, sku_rows, edit_draft`；`decorateBinding` 将 `images/specs/sku_rows` 解析为数组、`edit_draft` 解析为对象，并对老绑定的空字段用 `goods_img/goods_desc` 兜底。
- `edit_draft` 存 JSON：`{savedAt, fields:{title,description,price,originalPrice,stock,delivery,postPrice,images,specs,skuRows,location}, compliance}`。保存草稿只写这一列，不动 `title/sale_price/...` 线上字段；`syncBindingEdit` 成功后清空草稿并把完整字段写回绑定，记录价格历史（`manual`）与事件。
- 同步差异：只把真正变化且闲鱼支持的字段（标题/内容/售价/原价/图片）交给 `worker.itemUpdate`；库存/运费/规格仅保存在本地绑定（闲鱼接口当前不写这些字段），界面在保存提示中说明。

### 15.3 统一编辑弹窗

- `renderEditor()` 输出一个全屏 fixed 遮罩（`data-cv-editor-modal="draft"|"binding"`），内部居中卡片宽 `min(900px, calc(100vw - 32px))`、高 ≤92vh、内容区可滚动、header/footer 固定。
- 草稿与已上架入口共用所有操作函数：`patchEditor / uploadEditorImages / removeEditorImage / mainEditorImage / buildEditorPatch / saveEditorDraft / syncEditorToXianyu / discardEditorDraft`；`openPublishedDraft` 通过 `bindingGet` 找绑定后复用 `openBindingEdit`。
- 图片上传：隐藏 `input[type=file][multiple][accept=image/*]`，onChange 先 `Array.from(files)` 快照再清空 `value`（FileList 是 live 对象）；每张读成 dataURL 后调 `saveImage`，返回的本地路径加入 `images`，同时 `imgCache[path]=dataURL` 供缩略图即时显示；最多 9 张，首张为主图；非 http/data 路径的已存图片通过 `imagePreview` 批量取 dataURL。
- 分类只读：站内分类与闲鱼分类都用 `S.readonly` 的 `div` 展示，不渲染 input/select。

### 15.4 已上架列表批量交互

- 状态 `selBindings: Set<itemId>`；行 checkbox 控制，表头 checkbox 全选/取消本页；切页/刷新后清理无效选中。批量按钮文案带数量，点击确认后调用 `batchOnline/batchOffline`；结果失败时清空选中并展示 `成功/跳过/失败` 明细。
- 行内按钮随状态切换：在售 → 「下架」；已下架 → 「上架」（真实重新上架）；两种状态都保留「编辑 / 解绑」与标题点击查看编辑弹窗。

### 15.5 真实重新上架 `item_online`

- `vendor/worker.py` 新增 `item_online` / 命令 `item-online`：读取 `itemEditDetail`，若 `itemStatus == "0"` 返回 `already`；否则构造 editDetail payload，显式设置 `payload["itemStatus"] = "0"` 并保留 `quantity`，提交后 `sleep(1.2)` 再查 `itemEditDetail`，只有复查 `itemStatus == "0"` 才返回成功，否则抛错。
- 根因：pyxianyu 的 reshelf 逻辑原样提交 `itemStatus=-2` 的快照会返回 `SUCCESS` 但商品仍为 `-2`；必须显式改 `itemStatus=0` 并二次复查。
- 写频率：真实闲鱼 `item.write` 桶限制约 60s/次，批量接口逐项调用，脚本/界面遇限流返回明确失败原因，等待窗口后可重试。

### 15.6 AI 助手对话框几何与快捷问答位置

- 几何：`assistCenterBox()` 按 `window.innerWidth/innerHeight` 计算居中位置与尺寸（宽 `max(520, min(860, 64vw))`、高 `max(460, min(740, 84vh))`）；`assistClampBox()` 在拖动/视口 resize 时限制在视口内（边缘 12px）。打开助手或双击标题栏时重置为居中；标题栏 `onMouseDown` 监听 window mousemove/mouseup 实现拖动，按钮区域不触发拖动；拖动中禁用 body 文本选中。
- 快捷问答：**只在新会话显示**（`assistNewSession=true`：点击「新会话」`startAssistantSession` 或首次无会话自动创建；`assistantState` 返回已有会话或历史切换 `useAssistSession` 时设为 false）。不再放在底部 footer；改为会话内容区（`position:relative` 滚动容器）中央的卡片 `[data-cv-assist-quick]`：`position:absolute; left:50%; top:50%; transform:translate(-50%,-50%)`，含当前页签 chips（`data-cv-assist-chip`）；`assistQuickOpen` 默认随新会话打开。
- 自动收起：点 chip（`askAssistantText`）或在会话输入框按 Enter（capture keydown）/会话区出现新消息（MutationObserver，过滤 `[[CARD_VOUCHER_ASSISTANT_SETUP]]` 开场消息）时，同时置 `assistQuickOpen=false`、`assistNewSession=false`，快捷卡片与「收起快捷/快捷问答」按钮消失。
- 顶部按钮：新会话期间显示 `收起快捷 / 快捷问答` 切换；新会话/历史/关闭保留；底部仅保留真实会话说明文字，已有对话不显示快捷问答。
