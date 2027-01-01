# 卡券管理插件 · 交接说明（HANDOFF）

> 更新时间：2027-01-01（第十三轮：数据同步导出/导入，v0.3.2）
> 状态：**第五轮已在真实 DSH 桌面客户端完整验收**（31/31 PASS + AI 助手布局 11/11 PASS，详见 §13；第一至四轮记录保留在后文）。

## 0. 一句话状态

`dsh-vyra-card-voucher` 已安装进 DSH profile（本地 link）。第一轮做了全量真机测试并修复 7 个 bug；第二轮按用户 7 点需求完成迭代：列表行点击详情、两级分类、自动改价与上游调价记录/商品变更通知、本地库优先（status 只读缓存）、全量同步接口（39 页 3871 商品）、草稿全字段（标题/内容/售价/原价/库存/规格/图片/运费）、关联模型与直充拦截说明。唯一因客观条件（卡易信余额 0.004 元）未重跑的是「真实下单」链路（上一轮 `live-e2e.mjs` 已在真实环境验证过下单/幂等/卡密/发货）。

## 0.1 第二轮迭代（本次新增/变更）

| 需求 | 实现 |
|---|---|
| 1. 列表点击查看详情 | 选品/已上架行点击 → RPC `goodsDetail` 读本地卡片（基本字段/两级分类/库存/面值/关联草稿与闲鱼、图片、描述、买前须知、原始字段）；本地无详情时可点「同步详情」远程拉一次缓存 |
| 2. 分类没有 / 一二级分类 | `voucher_categories` 改两级（25 一级 + 436 二级，`level/parent_id/parent_name`）；商品带 `showDirId=1` 拉 `dirIds` 映射 `category`(二级)/`parent_category`(一级)；面板下拉用 optgroup |
| 3. 价格自动同步 / 调价接口 | 新增 `autoPriceSync`、`autoPriceMinDiff` 设置；定时同步按绑定 gid 拉 `goods/getDetail` 更新拿货价并重算利润，开启自动改价则自动 `priceApply`。卡易信无「查询历史调价」接口，只有「商品变更通知」回调 + 当前价 → 新增 `POST /api/card-voucher/goods-notify`（验签→更新本地→记 `voucher_goods_price_log`→可选自动改价）；同步发现的价格/状态变化也记该表，面板「价格」页可查 |
| 4. 本地库优先 | 所有查询读 SQLite；`status` 只读 settings 缓存（余额/账号/同步时间），点「测试连接」才访问远程；`goodsDetail/清单/分类/草稿/订单/历史` 均不访问远程 |
| 5. 全量同步接口 | RPC `goodsSyncAll` + `syncAllStatus`（后台任务 + 进度）、工具 `voucher_goods_sync_all`；实测 39 页 3871 商品 87 秒，进度存 `syncAllState` |
| 6. 草稿全字段 | `voucher_drafts` 新增 `stock/post_price/location_json/specs/sku_rows/xianyu_category`；RPC/工具 `updateDraft` 支持标题/内容/售价/原价/库存/运费/图片/多规格；`publisher.publish` 把 `quantity/specs/skuRows/images/price/originalPrice/delivery/...` 传给 worker；`vendor/worker.py` publish 新增 `quantity` 参数（默认 1 兼容旧调用）；关联模型见 `docs/DESIGN.md §12.5` |
| 7. 直充为何不支持 | 只支持 `goodsType=1` 卡券（下单返回卡密）上闲鱼自动发货；直充 `goodsType=3` 下单只返回充值结果、无卡密且需买家充值账号，无法自动发卡密；选品页直充打标签，`createDraft` 明确报错并解释；支持条件见 `docs/DESIGN.md §12.6` |

**新增工具 5 个（共 29）**：`voucher_categories`、`voucher_goods_sync_all`、`voucher_goods_detail_sync`、`voucher_price_changes`、`voucher_draft_update`。
**新增 RPC op**：`refreshAccount`、`goodsSyncAll`、`syncAllStatus`、`goodsDetail`、`goodsDetailSync`、`priceChanges`；`status` 改为本地缓存；`updateDraft` 支持全字段。
**新增端点**：`POST /api/card-voucher/goods-notify`（卡易信商品变更通知，验签 `x-signature`）。
**定时同步**：改为进程内 10s 轮询判断到期（`syncSeconds` 修改热生效，无需重启；上次同步写 `lastAutoSyncAt`）。
**第二轮真机验收**：`selfcheck OK`（19 组）、`tools-live OK`（29 工具）、RPC 新功能 13 项全 PASS（含全量同步 3871、分类 25/436、更新草稿全字段、通知验签 403/200、定时同步 8s 热触发）、`panel-e2e 19/19`（行点击详情/两级分类/草稿全字段编辑器/测试连接/六页签）。

## 1. 插件位置与安装

- 源码目录：`C:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-card-voucher`
- 已安装进 profile：`C:\Users\75791\.dsh\profiles\desktop\node_modules\dsh-vyra-card-voucher`（Junction → 源码目录）
- profile bundle 列表已含 `dsh-vyra-card-voucher`（`C:\Users\75791\.dsh\profiles\desktop\package.json`）
- 安装方式：`plugin_manager install_bundle` → `{stage:'enable', enabled:true, application:'restart-required'}`

## 2. 目录结构（MVC）

```
plugins/dsh-vyra-card-voucher/
├── index.js                 装配层：工具注册 / RPC / 轮询 / 定时同步 / 回调
├── views/client.js          面板（六页签）
├── controllers/
│   ├── tools.js             voucher_* 工具（40 个）
│   ├── publisher.js         草稿/发布/下架/改价
│   ├── fulfill.js           自动发货编排
│   ├── sync.js              价格/销量/分类同步
│   └── compliance.js        闲鱼社区规范校验
├── models/
│   ├── store.js             SQLite（15 张表，含 voucher_goods_price_log、voucher_markup_tiers 等）
│   ├── cardshop.js          卡易信 API 3.0 客户端
│   ├── worker.js            复用 vyra-xianyu-delivery/vendor/worker.py
│   └── notify-crypto.js     回调 AES-256-ECB 解密
├── shared/constants.js      常量与纯公式（priceFor/profitFor）
├── docs/                    REQUIREMENTS / DESIGN / TECH_SPEC / CONVENTIONS / PLAN / HANDOFF
├── prototype/index.html     可点击原型
├── test/                    selfcheck.mjs / smoke-live.mjs / live-e2e.mjs / tools-live.mjs / panel-e2e-round4.mjs / panel-e2e-round5.mjs / panel-e2e.mjs / worker-peek.mjs / shots/
├── cordis.patch.yml         配置（凭据留空，不提交真实密钥；域名默认已在包内）
├── package.json             dsh.bundle.patch + dsh.client(web)
├── icon.svg
├── README.md / README.en.md
```

依赖方向：`views →RPC→ index.js → controllers → models → SQLite/上游`；`shared` 无依赖。

## 3. 凭据与配置

- 商户 ID / 商户 KEY：通过面板「设置」填写并存入本地 `voucher_settings`（真实密钥不提交到仓库）
- API 域名：`https://cardshop.im01.cn`
- 文档：`https://7qsaa0ye9g.apifox.cn?pwd=kayixin`
- 签名：`MD5(X-App-Id + appSecret + X-Version(3.0) + X-Timestamp(10位秒) + bodyJson)`，请求头 `x-app-id/x-version/x-timestamp/x-signature`，成功码 `code===1000`
- 配置优先级：库 `voucher_settings` > `cordis.patch.yml`（运行时经 `liveCfg` Proxy 热更新，改设置无需重启）
- 当前默认：加价率 20%、固定加价 0、模板 `卡号：{card_no}\n卡密：{card_pwd}`、轮询 60s、每轮最多 10 单、定时同步 0（关）、自动下架关
- 数据库：`~/.dsh/card-voucher/data.sqlite`（WAL）
- 闲鱼账号：本地 worker 登录态（valid）；卡易信余额：**0.004 元**（继续真实下单前需充值）

## 4. 功能清单（代码层面，均已实测）

- **设置/账户**：设置读写、测试连接（getAccount）、密钥脱敏 `****`
- **选品**：`goodsRefresh`（拉卡易信 `goods/getList` 入库）、`goodsList` 筛选（关键词/分类/状态/类型/上架状态/售价/拿货价/销量）、`goodsCategories`、`refreshCategories`、`categories`（`voucher_categories` 表）
- **上架**：草稿（按 `priceFor` 算价 + 合规预检）→ `publish`（需 confirm，先下载图片→worker publish→写绑定）→ 自动绑定；直充(goodsType=3)拦截；重复草稿不重复建
- **合规**：`checkCompliance` 硬拦截（外挂/破解/代练/代充/VPN/账号租售/刷量/违规会员代充/禁售/站外引流/绝对化用语）+ 警告；草稿创建、发布前、`voucher_bind` 与 RPC `bind` 均校验
- **自动发货**：轮询 `sold-list(NOT_SHIP)` → 匹配绑定 → `order/create`（`goodsId=Gid`，`outerNumber=闲鱼单号`，`safePrice=成交额`）→ 渲染卡密 → 发送（重试3次）→ 确认；幂等回查 `orderDetail({outerNumber})`；确认失败保持 `delivering` 只重试 confirm；失败退避重试 + 事件
- **改价**：`pricePreview`（只算）/ `priceApply`（confirm → worker `item-update` → 写 `voucher_price_history`）
- **下架**：`syncOffline`（站内 state≠1 或 stock_price≤0 → worker `item-offline` → on_sale=0）
- **回调解密**：`notify-crypto.js` AES-256-ECB + PKCS7，密钥=appSecret；`/api/card-voucher/notify` 接入，支持 `notifyToken`（`?token=` 校验，缺省 403）
- **申诉**：`voucher_order_complaint`（complaint/create，需 confirm）
- **多账号**：`cli.status()` 取 `unb` 注入 fulfill `setAccountId`；面板显示闲鱼账号
- **审计**：`voucher_audit` 写操作审计（RPC 层统一记录）+ 面板查看/筛选
- **限流**：轮询连续失败指数退避（30s 起，最长 10 分钟）；worker `item.write` 桶每 60s 1 次（publish/item-update/item-offline 共用），限流失败会记事件并可重试
- **定时同步**：默认关闭（`syncSeconds=0`）；开启后按秒刷新商品快照
- **面板**：六页签（选品/草稿/已上架/订单/价格/设置），排序/筛选/草稿编辑/批量下架/启停/事件未读角标/设置项/操作审计

## 5. 工具清单（29 个，真机实测全部可调用）

只读（12）：`voucher_settings_get` `voucher_account` `voucher_goods_refresh` `voucher_goods_list` `voucher_goods_detail` `voucher_draft_list` `voucher_compliance_check` `voucher_bindings_list` `voucher_orders_list` `voucher_price_preview` `voucher_profit_summary` `voucher_sync_prices_sales`
写（需 `confirm=true`，6）：`voucher_publish` `voucher_price_apply` `voucher_sync_offline` `voucher_order_refund` `voucher_card_void` `voucher_order_complaint`
其它（6）：`voucher_settings_set` `voucher_draft_create` `voucher_draft_drop` `voucher_bind` `voucher_unbind` `voucher_order_retry`

> 注：第二轮新增 `voucher_categories / voucher_goods_sync_all / voucher_goods_detail_sync / voucher_price_changes / voucher_draft_update` 5 个，共 29 个（以 `tools-live.mjs` 与 `docs/TECH_SPEC.md §7` 为准）。

## 6. 测试资产与结果（2026-12-22 真机验收）

| 测试 | 命令 | 结果 |
|---|---|---|
| 全链路自检（假 shop/cli） | `node test/selfcheck.mjs` | ✅ `selfcheck OK`（含新增 7c/14 用例） |
| 真实卡易信连通（只读） | `node test/smoke-live.mjs` | ✅ 余额 0.004、9 商品、25 分类（上一轮余额 0.204） |
| 工具层真机调用（真实库+凭据，29 工具） | `node test/tools-live.mjs` | ✅ 29 个工具全部 OK（只读 + 写门禁） |
| 面板真机渲染（CDP 连运行中的 DSH） | `node test/panel-e2e.mjs 9222` | ✅ 20/20（侧栏入口、余额/闲鱼徽章、六页签、`测试连接`、已下架行无孤立 "0"），截图在 `test/shots/` |
| 查闲鱼商品详情 | `node test/worker-peek.mjs <itemId>` | ✅ 用于确认发布/改价/下架在闲鱼侧生效 |
| 真实下单 e2e（会花钱） | `node test/live-e2e.mjs` | 上一轮已通过（见下）；本轮余额 0.004 未重跑 |

面板冒烟启动方式：DSH 需以 `"C:\Users\75791\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe" --remote-debugging-port=9222` 启动；`panel-e2e.mjs` 通过 `playwright-core`（复用 `plugins/vyra-free-theme/node_modules/playwright-core`）`connectOverCDP('http://127.0.0.1:9222')`，等“Loading plugins…”消失、侧栏「卡券管理」出现后逐页签点击、截图并断言。面板首屏 `status` 依赖 worker `cli.status()`，首次加载约 5–15 秒，脚本已做 45s 轮询等待。

### 真实 RPC 验收（POST `/api/card-voucher/rpc`，`{op, ...}` → `{ok, data}`）
status / testAccount / refreshCategories(436) / categories / goodsRefresh(100 条, allCount 3879) / goodsList 多条件 / complianceCheck 违规拦截 / createDraft（0.60→0.72，重复创建 existing:true，直充 goodsType=3 被拒）/ updateDraft（坏标题 blocked，恢复 draft）/ publish needsConfirm + 真实 publish / bindings / bind + bindingUpdate + unbind / orders / events + markEventRead / audit / pricePreview + priceApply + priceHistory / syncOffline 预览+确认+幂等 / summary / tick / retryConfirm / orderRetry（不存在订单报错）/ 未知 op 报错 / saveSettings 热更新。

### 回调端点（本地模拟 POST `/api/card-voucher/notify`）
- AES 加密卡密 → 200 ok，events 新增 notify 行
- 垃圾密文 → 200 ok，记「回调解析失败」事件
- 设置 `notifyToken=tok123` 后无 token → 403 forbidden；带 `?token=tok123` → 200 ok；清空 token 成功
- 真实公网回调未测（缺公网地址），轮询兜底可用

### 闲鱼真实写操作（测试商品 gid 69167「豆包普通独享国内号-1天卡」，拿货 0.60）
- 发布：草稿 id=1 → itemId `1110381501446`，binding cost 0.60 / sale 0.72 / profit 0.12 / on_sale 1；worker `item-detail` 确认在线
- 改价：库中拿货价改 0.65 → 首次 `priceApply` 被 worker 限流（bucket=item.write 60s 1 次，记 `price_failed` 事件），再执行 `applied:1` → binding sale 0.78 / profit 0.13，`price_history` 1 条，worker 确认闲鱼价 0.78 在线
- 下架：站内 state 改 0 → `syncOffline` 预览命中 → 确认 `offlined:["1110381501446"]`，binding on_sale=0，事件 `auto_offline`，worker 确认「已下架」；再执行幂等空
- 之后 `goodsRefresh` 恢复快照（69167 回到 0.60 / state 1 / bound）
- **遗留**：闲鱼商品 `1110381501446` 当前为「已下架」，本地 binding 保留（on_sale 0，sale 0.78 / cost 0.65），为测试产物未删除

### 本轮修复的 7 个真实 bug
1. **拿货价恒 0**：卡易信 v3 `goods/getList`、`goods/getDetail` 均不返回 `stockPrice` → `models/store.js` `upsertGoods` 的 `stock_price` 缺字段时回退 `salesPrice`（自检新增用例 7c）
2. **fulfill/sync 调 shop 崩**：`controllers/fulfill.js`、`controllers/sync.js` 直接 `shop.xxx()`，而 `index.js` 传的是 `getShop` 工厂函数 → 两者加 `shopOf()`（自检新增用例 14）
3. **工具数口径**：第一轮 24 个（旧文档 25 为笔误）；第二轮新增 5 个共 29 个，`tools-live.mjs` 断言 29
4. **定时同步默认误开**：`Math.max(60, 0)` 为真值导致每 60s 自动拉商品覆盖价格 → 先判 `raw <= 0` 再 `Math.max(60, raw)`；修复后空转 70s `fetched_at` 不再变化
5. **配置需重启才生效**：`index.js` 启动时把 settings 快照传给 publisher/fulfill/sync/tools → 新增 `liveCfg` Proxy（每次读 `{...cfg, ...settings()}`）；`settings()` 与 `tools.js` 的 `settings_get/set` 补 `syncSeconds`
6. **RPC `bind` 绕过合规**：可绑定「破解版外挂」且 cost/sale 为 0 → 改为与 `voucher_bind` 一致：查商品 + `checkCompliance` + 默认取 `goods.name`/`stock_price`/`priceFor`
7. **面板「已上架」页已下架行渲染孤立 "0"**：`b.on_sale && h('button', …)` 在 SQLite 整型 `0` 时被 React 渲染成文本 `"0"` → 改为 `b.on_sale ? h(…) : null`（`panel-e2e.mjs` 新增断言）

## 7. 下一步 / 未完成项

1. **充值卡易信余额后**重跑 `node test/live-e2e.mjs` 或真实小单，验证充值后的完整自动发货链路（轮询 `sold-list` → 下单 → 发卡 → 确认），这是本轮唯一因余额未重跑的真实链路
2. 真实公网回调（需公网地址 + 配置 `notifyUrl`）
3. 测试产物清理（可选）：闲鱼商品 `1110381501446` 已下架，可手动删除或解绑；草稿 id=1、绑定 id=1、价格历史 1 条、事件若干为测试数据
4. 多规格商品（skuType=1）本期不支持

## 8. 已知风险 / 约束

- `views/client.js` 的 `priceFor` 是 `shared/constants.js` 的镜像（浏览器端不能 import Node 模块），改公式需两处同步（测试断言 75.1→90.12）
- 回调需要公网地址；`notifyUrl` 当前为空，用轮询兜底
- 直充商品（goodsType=3）不支持自动发货（已拦截）
- 卡密为纯卡密（cardNo 空）时模板去掉空「卡号：」行
- `worker.py` 依赖同仓库 `plugins/vyra-xianyu-delivery/vendor/worker.py`（相对路径），独立分发会找不到
- worker `item.write` 限流每 60s 1 次（publish / item-update / item-offline 共用），连续写操作需间隔或重试
- 面板首屏 `status` 同步等待 worker `cli.status()`（数秒），是已知体验点，可后续改成 worker 状态异步刷新

## 9. 关键文件速查

- 需求：`docs/REQUIREMENTS.md`（含 mermaid 流程图）
- 设计：`docs/DESIGN.md`
- 技术规范：`docs/TECH_SPEC.md`
- 开发规范：`docs/CONVENTIONS.md`
- 计划/进度：`docs/PLAN.md`
- 原型：`prototype/index.html`
- 面板截图：`test/shots/`

## 10. 常用命令

```powershell
cd C:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-card-voucher
node test/selfcheck.mjs          # 全链路自检（不联网）
node test/smoke-live.mjs         # 真实卡易信只读连通（需余额>0 也只看账户）
node test/tools-live.mjs         # 真实装配 34 个工具逐个实测（只读 + 写门禁）
node test/panel-e2e.mjs 9222     # 真机面板冒烟（DSH 需带 --remote-debugging-port=9222 启动）
node test/worker-peek.mjs 1110381501446   # 查看闲鱼商品详情
node test/live-e2e.mjs           # 真实下单 e2e（会花钱，先充值）
node --check <file>              # 语法检查
```

---

## 11. 第三轮迭代（2026-12-23，真机验收后）

> 状态：**已在真实 DSH 桌面客户端完整验收**（selfcheck OK · tools-live 34 工具 OK · 真实 RPC 冒烟 · panel-e2e 39/39 PASS）。

### 11.1 本轮 6 点需求落地

| 需求 | 实现与验证 |
|---|---|
| 1. 调价按区间/成本利润阈值，拉取调价接口对比 | 新增 `cardshop.getAdjustPrice` 调 `POST https://cardshop.im01.cn/inside/getAdjustPrice`（公开无签名、每页 20 条）；`syncAdjustPrice` 拉取入库并更新本地拿货价/状态；策略 `suggestedPrice = max(加价公式, 保底)`，`evaluatePriceChange`：成本变动% ≥ `costChangeMinPct` 且价差 ≥ `autoPriceMinDiff` 才 apply；面板价格页展示逐条判定。真实拉取 `maxPages:2`：总 1828 条/92 页，新增 20 条，更新 20 商品。 |
| 2. 详情右侧滑出抽屉 | `views/client.js` 重写为右侧 `fixed` 抽屉（宽 640，遮罩+滑入动画，Esc/遮罩/关闭按钮），显示定价/分类关联/图片/描述/买前须知/原始字段/同步详情；`goodsDetail` 补 `draft`（最近草稿，含 published）与 `binding`，并修复 gid 作用域 bug。 |
| 3. 所有列表分页（默认 20，20/50/100） | 全部列表 RPC 返回 `{items,total,page,pageSize,pages}`，面板统一 Pager；真机验证默认 20 条（第 1/195 页）→ 下一页 → 切 50 条（第 1/78 页，50 行）→ 回 20。 |
| 4. 下拉/输入框跟随深/浅主题 | `useTheme` 监听 DSH 深色属性；深色 select bg `rgb(24,24,27)` / color `rgb(250,250,250)` / option `rgb(31,31,35)` / `colorScheme:dark`；切浅色后自动变 `rgb(255,255,255)` / `rgb(17,24,39)` / `light`；切回深色恢复。 |
| 5. 绑定改价真实同步；分类回显不可编辑 | 绑定编辑中站内/闲鱼分类为只读 div；保存售价调 `bindingSave` → `publisher.saveBindingPrice`（`syncPrice=true` 真实调 worker `itemUpdate`）；已下架商品明确拒绝且本地仍 ¥0.78（真机 + RPC 验证）。 |
| 6. 闲鱼规范库 + AI 提示词 + 二次校验 | `complianceSync` 真实拉取 4 份官方协议（版本解析成功）并写 18 条基线规则；`compliancePrompt` 生成提示词（真机 3327 字，含规则/协议标题/二次验证要求）；保存草稿违规标题时明确提示命中项；正常文案校验通过并已还原草稿。 |

### 11.2 新增/变更文件

- `views/client.js`（整体重写）、`index.js`（RPC/设置/定时器/详情关联字段）
- `models/cardshop.js`、`models/store.js`（3 新表 + 迁移 + `latestDraftForGid`）
- `controllers/sync.js`、`controllers/publisher.js`、`controllers/compliance.js`、`controllers/tools.js`、`shared/constants.js`
- `test/selfcheck.mjs`（第 20 节）、`test/tools-live.mjs`（34 工具）、`test/panel-e2e.mjs`（重写，39 项）
- 第三轮真机截图：`test/shots/round3-01-goods.png` … `round3-14-light-theme.png`

### 11.3 真机测试结果（本轮）

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK` |
| `node test/tools-live.mjs`（数据库副本） | ✅ 34 工具；`tools-live OK` |
| 真实 RPC：`complianceSync/complianceRules/compliancePrompt/complianceCheck` | ✅ 4 文档 ok、18 规则、prompt 3622 字、违规拦截 2 项 / 正常通过 |
| 真实 RPC：`adjustPriceSync {maxPages:2}` / `adjustPriceList` | ✅ pages 2/92、allCount 1828、inserted 20、goodsUpdated 20、priceChanges 20 |
| 真实 RPC：`bindingSave`（已下架商品 1110381501446） | ✅ 明确拒绝「已下架状态…本次未保存」，未写库 |
| `node test/panel-e2e.mjs 9222`（真实 DSH CDP） | ✅ 39/39 PASS（抽屉、分页、主题、下拉、提示词、二次校验、只读分类、价格页、设置页、无 JS 报错） |

### 11.4 下一轮注意

1. 余额 0.004 元：继续真实下单/发布前先充值。
2. 真实闲鱼改价成功路径需一个在售绑定商品（当前唯一绑定已下架）再验收一次。
3. 设置页「拉取闲鱼最新规范」「拉取上游调价」为远程操作；日常查询均读本地库。
4. `test/panel-e2e.mjs` 会写入/还原测试草稿标题并触发远程规范同步，属预期；脚本会拦截 `alicdn.com` 图片请求避免截图挂起。
5. 打包/交付时记得 `test/panel-e2e.mjs` 已更新为 34 工具与第三轮 UI。

---

## 12. 第四轮交接（2026-12-23，v0.1.1）

### 12.1 本轮完成

1. **分段加价模板 + 推荐改价策略**：`voucher_markup_tiers` 落库 472–477；`priceFor/suggestedPrice/pricingExplain` 支持 `tiered`（默认）与 `flat`；`evaluatePriceChange` 返回命中分段；推荐值 `RECOMMENDED_POLICY` 已通过面板「填入推荐值」+「保存设置」写入真实库：
   `markupMode=tiered`、`costChangeMinPct=3`、`autoPriceMinDiff=0.1`、`minProfit=0.1`、`minMarginPct=3`、`adjustSyncSeconds=900`、`syncSeconds=0`、`statusCheckSeconds=600`、`autoOffline=true`、`autoPriceSync=false`、`notifyDesktop=true`。
   推荐逻辑：3% 过滤上游小幅调价噪声；¥0.10 价差过滤无意义改价；最低利润 ¥0.10/毛利率 3% 兜底（3% < 最低档费率 5%，不会覆盖分段模板）；自动改价先关，先看「改价预览」再决定是否打开。
2. **状态一致性检测与通知**：`controllers/status.js`；仅按上游 `status != 1` 判异常（`stockCount=0` 不误判）；自动下架/仅通知/失败告警/恢复提醒/去重/详情失败不误下架；定时器 10s tick 按 `statusCheckSeconds`（已验证 60s 设定下 ~71s 自动触发，之后恢复 600）；`goods-notify` 变更即检测；RPC `statusCheck/notifications/markNotificationsRead`；面板设置页区块 + 页头铃铛通知中心（20s 轮询、未读、全部已读、可选桌面 Notification）；新增工具 `voucher_status_check`、`voucher_notifications`（共 36 个）。
3. **面板 AI 助手 + 内置技能**：宿主 `inject=['tools','sessionController','agents']`；RPC `assistantState/Context/Session/Sessions/Use/Prompt`；客户端 `inject=['slots','sessions']`，main slot `children` 声明 `card-voucher.assistant`，浮窗用 `sessions.retain` + `SessionProvider` + `renderFactorySlot('conversation.content',…)` 渲染真实 DSH 会话；右下角 FAB；新会话/历史/快捷 chips（随页签）/tab+gid 上下文。`builtin-skills/card-voucher/SKILL.md` 启动自动安装到 `~/.dsh/skills/card-voucher/`（`.builtin.json` 标记），含原则/流程/模板/设置表/36 工具清单。

### 12.2 真机测试结果（本轮）

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK`（21 节，含分段边界 0.6→0.90/100→105、阈值、模板落库、状态检测 fake cli 6 场景、通知、技能安装，36 工具） |
| `node test/tools-live.mjs`（DB 副本 `VOUCHER_DB`） | ✅ 36 工具，只读真实调用 + 写工具 confirm 门禁，`tools-live OK` |
| 真实 RPC `saveSettings` | ✅ 推荐策略落库（见 §12.1） |
| 真实 RPC `statusCheck {confirm:false}` | ✅ total 1、checkedGids 1、items/errors 0（绑定商品 69167 上游在售） |
| 真实定时器 | ✅ 设 statusCheckSeconds=60，约 71s 后 `lastStatusCheckAt` 自动更新（checked 1/issues 0/errors 0），验证后恢复 600 |
| 真实 RPC `assistantSession/assistantPrompt` | ✅ 创建并改名「卡券管理 · AI 助手」、seeded=true；助手读取 card-voucher 技能正确回答 6 段模板与推荐值；面板快捷问题触发 `voucher_status_check` 预览并回复（会话内可见 2 轮 4 步） |
| 技能安装 | ✅ `~/.dsh/skills/card-voucher/SKILL.md` + `.builtin.json`（from=dsh-vyra-card-voucher, version=0.1.1） |
| `node test/panel-e2e.mjs 9222`（第三轮回归） | ✅ 39/39 PASS |
| `node test/panel-e2e-round4.mjs 9222`（真实 DSH CDP） | ✅ 29/29 PASS：模板表 6 行 472–477、试算 0.6→¥0.90 / 100→¥105.00、填入推荐值保存、状态检测预览不写库、执行写库且无误下架、通知中心未读 1 + 类型标签 + 全部已读、AI 助手真实会话渲染 + 历史列表 + 快捷提问有回复、无 JS 报错 |

截图：`test/shots/round4-01-settings-pricing.png`、`round4-02-settings-status.png`、`round4-03-notifications.png`、`round4-04-assistant-open.png`、`round4-05-assistant-chat.png`。

### 12.3 当前真实状态

- 真实库 15 张表（新增 `voucher_markup_tiers` 6 行）；设置已按推荐策略写入；`lastStatusCheckAt` 已由定时器写入；通知表无残留测试事件（`notifications total=0 unread=0`，脚本已清理 Gid 999999 的测试事件）；绑定仍为 1 条（闲鱼 1110381501446 / Gid 69167，已下架，售价 ¥0.78）；余额仍为 0.004 元。
- 助手真实会话：`session-779558c0-1518-43dd-81f3-c596e41627e2`（标题「卡券管理 · AI 助手」），id 存在 settings `assistantSessionId`；助手已生成 2 轮对话，打开浮窗可直接看到。
- DSH 最终以正常模式运行（测试结束时关闭调试端口重启）；启动日志在 `%TEMP%\dsh-cardv-normal-r4.log`（如端口变化可用 `dsh-desktop-host` 子进程查监听端口）。

### 12.4 下一轮注意

1. 余额 0.004 元：继续真实下单/发布前先充值；本轮未花费，未做真实发布/真实改价。
2. 当前唯一绑定已下架：真实「自动下架闲鱼」与「在售商品改价成功」路径仍需一个在售闲鱼商品才能真机验收；fake cli 自检已覆盖逻辑。
3. 修改 `builtin-skills/card-voucher/SKILL.md` 后需升级 `package.json` 版本再重启 DSH，才能触发 `~/.dsh/skills/card-voucher` 覆盖安装（同版本会 skipped）。
4. `sessionController.list` 首次调用可能 >15s；面板历史会话为异步加载，不要误判为卡死。
5. `views/client.js` 定价/推荐策略为 `shared/constants.js` 镜像，改公式或推荐值需两处同步并更新 selfcheck / panel-e2e-round4 断言。
6. `test/panel-e2e-round4.mjs` 会临时插入 1 条 `upstream_down` 事件验证通知中心并在 finally 删除（`dbFile` 固定为 `~/.dsh/card-voucher/data.sqlite`）；运行前确认 DSH 已开启 9222 且插件已加载。
7. 定时状态检测默认 600s；绑定多时逐 Gid 拉上游详情，注意频率。`autoPriceSync` 推荐保持 false，打开前先用「改价预览」确认。

---

## 13. 第五轮交接（2026-12-23，v0.2.0）

### 13.1 本轮完成

1. **草稿归档修正**：`listDrafts/queryDrafts` 默认排除 `published`；面板草稿页默认「待处理草稿（不含已发布）」，状态下拉可选「已发布记录」；published 行可「查看已上架 / 移出草稿」，非 blocked 草稿始终有编辑/发布/放弃按钮。旧残留「豆包普通独享国内号-1天卡」不再出现在默认草稿页。
2. **已上架上下架与批量**：已上架页增加行勾选框、表头全选本页、「批量上架（n）/ 批量下架（n）」、行级上架/下架；`voucher_bindings` 迁移新增全字段 + `edit_draft`；`publisher` 新增 `online/offline/batchStatus/saveBindingDraft/syncBindingEdit/discardBindingDraft`；worker 新增 `item_online`（显式 `itemStatus="0"` + 保留 `quantity` + 复查 `itemEditDetail`）。
3. **统一编辑弹窗 + 多图上传**：草稿与已上架共用 `renderEditor()`（fixed 遮罩 + 居中 900px 卡片），字段一致：标题/售价/描述/库存/原价/运费/多图（最多 9 张、首张主图、多选本地上传/拖拽/删除/设主图）/规格组合/AI 提示词/合规校验/分类只读；已上架保存草稿只写本地 `edit_draft`，重开回显、列表显示「有草稿待同步」、「丢弃本地草稿」清空；`saveImage/imagePreview` 本地存储与预览。
4. **修复上传 bug**：多选 file input 的 `onChange` 原来先清空 `value` 再传 `files`，`FileList` 是 live 对象导致列表为空；改为先 `Array.from(files)` 快照再清空，真机多选上传已验证。
5. **工具与技能**：新增 4 工具（共 40）：`voucher_listing_online/offline/batch_status/edit`；技能 `card-voucher` 更新至 40 工具与新流程；`package.json` 0.2.0，重启后已覆盖安装。
6. **AI 助手布局与快捷问答**：对话框改为屏幕正中打开（按视口居中，最大 860×740），标题栏支持按住拖动、双击回中、拖动/缩放时自动夹在视口内；快捷问答**仅新会话显示**（点「新会话」或首次无会话创建），以居中卡片浮在对话卡片中间；已有对话/历史会话打开时不显示快捷问答与切换按钮；新会话中点快捷问题或在宿主输入框按 Enter 发送后自动收起并转为已有对话。

### 13.2 真机测试结果（本轮）

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK`（第 22 节新增草稿归档/绑定全字段/本地草稿/同步门禁/上下架/批量/新工具，工具数 40） |
| `node test/tools-live.mjs`（真实库副本 `VOUCHER_DB`） | ✅ 40 工具，只读真实调用 + 写工具 confirm 门禁，`tools-live OK` |
| 真实 DSH 重启加载 | ✅ `status.version=0.2.0`、`skillsInstalled.version=0.2.0`、技能 `~/.dsh/skills/card-voucher/SKILL.md` 已更新；真实库迁移完成，`drafts` 默认 total=0、`status=published` total=2 |
| `node test/panel-e2e-round5.mjs <cdpPort> <webPort>`（真实 DSH 桌面客户端 CDP） | ✅ 31/31 PASS：草稿默认不含已发布；published 筛选见「查看已上架/移出草稿」；查看已上架打开弹窗；临时草稿弹窗 fixed 居中 902x756；多选上传 2 张 + 主图/删除/补传 + 保存重开回显（3 图）+ 放弃清理；已上架弹窗字段一致/分类只读；已上架本地上传 2 图保存草稿不改闲鱼 + 列表徽标 + 重开回显 + 丢弃清理；勾选批量真实下架/批量真实上架；真实改价 0.78→0.79 → 恢复 0.78；无 JS 报错 |
| 真实闲鱼写操作 | ✅ `item_online` 从 -2 恢复 0（显式 itemStatus=0 + 复查）；真实下架/上架/改价成功；`item.write` 60s 限流按预期返回可读错误 |
| `node test/panel-e2e-assistant.mjs <cdpPort> <webPort>`（真实 DSH CDP） | ✅ 11/11 PASS：已有对话打开 quick=0/toggle=0；点「新会话」中间出现快捷问答；窗口屏幕居中（centerDiff=1.5,1.5）、标题栏拖动 Δ=(110,53)、双击回中；快捷卡片中心=窗口中心且 footer 无 chips；新会话快捷问答可收起/展开；无 JS 报错；测试结束恢复原会话 id |

截图：`test/shots/round5-01-drafts-default.png` ~ `round5-11-final-listings.png`、`round5-12-assistant-centered.png`。

### 13.3 当前真实状态

- 真实库：`~/.dsh/card-voucher/data.sqlite`；绑定 2 条：`1108409487358`（on_sale=1）、`1110381501446`（最终 on_sale=1，售价恢复 ¥0.78，`edit_draft=null`）；草稿默认无待处理，published 归档 2 条（id=1 / id=4）；测试临时草稿已清理。
- 余额仍 ¥0.004；本轮未做真实发布/下单。
- 上传目录 `~/.dsh/card-voucher/uploads`（测试图片已随临时草稿清理只删记录，目录内个别上传文件可能残留，不影响功能）。
- DSH 正常模式运行（调试端口关闭）；启动日志 `%TEMP%\dsh-cardv-normal-r5.log`。

### 13.4 下一轮注意

1. 真实闲鱼 `item.write` 限流约 60s/次：批量上下架/改价脚本必须间隔 ≥63s，否则返回「限流：bucket=item.write 每 60s 上限 1，再等 Xs」；限流失败不会改本地 `on_sale`。
2. `panel-e2e-round5.mjs` 会真实操作 `1110381501446`（下架→上架→改价→恢复），运行前确认该商品可安全测试；不要操作另一真实商品 `1108409487358`。
3. 旧 `test/panel-e2e.mjs` 断言基于旧 UI（草稿内联编辑器、published 混排），第五轮后应由 `panel-e2e-round5.mjs` 覆盖；回归前先更新旧脚本断言。
4. 已上架同步仅真实写标题/内容/售价/原价/图片；库存/运费/规格目前只保存本地，界面已提示。
5. 修改 `builtin-skills/card-voucher/SKILL.md` 后必须升级 `package.json` 版本再重启 DSH 才会覆盖安装。
6. 多规格商品上闲鱼、余额充值后真实下单/发布仍是后续待办；`views/client.js` 与 `shared/constants.js` 定价镜像仍需同步维护。

## 14. 第六轮交接（2026-12-23，自动发货实测与助手缩放）

### 14.1 本轮完成

1. **AI 助手窗口缩放**：浮窗在拖动/双击回中之外新增右/左/下边缘与右下/左下角缩放手柄（`data-cv-assist-resize="e|w|s|se|sw"`），最小 360×320、始终夹在视口内；右下角显示 `◢` 手柄；重新打开助手时向后端对齐当前会话，外部切换会话后自动按已有对话展示。
2. **订单刷新**：订单页新增「拉取闲鱼待发货」按钮（`data-cv-orders-sync`，调用 `tick` 拉 `NOT_SHIP` 并刷新列表与统计）；停留在订单页时每 10s 自动刷新一次本地订单；插件冷启动 3s 后立即跑一轮轮询（此前要等满 `pollSeconds`）。
3. **自动发货链路审计与修复**：
   - `cli.send` 返回的 `ack.reject / ack.flow` 现在视为发送失败（`send_rejected`），不会继续确认发货；风控拒收不立即重试 3 次。
   - `cli.confirm` 返回 `{ok:false}` 不再被当成成功；`confirmOrThrow` 同时用于 `processOrder` 与 `retryPendingConfirm`。
   - 发送成功后落 `state=delivering, error=sent_pending_confirm` 标记：若确认前进程中断/确认失败，下一轮只补确认，不重复发卡密。
   - 下单前拦截 `missing_buyer`（缺少买家 ID）与 `in_refund`（退款中），避免买了卡密发不出去。
   - 绑定停用与未绑定区分（`binding_disabled` / `no_binding`），blocked 状态重复轮询不再刷事件；`orderDetail` 幂等回查改传 `{outerNumber}`；轮询失败指数退避修复（30s→60s→…→10min）。
   - 订单补写 `gid`，修复早期 blocked 订单缺 gid 的追溯问题；`confirm_failed` 事件仅在失败次数达到 5 次时记录一次。
4. **发货信息附带上游激活/使用说明**：实测上游 `order/getDetail` 只返回订单状态与卡密，没有说明字段；使用说明在 `goods/getDetail` 的 `goodsDetail`（部分商品还有 `buyNotice/goodsDescribe`）。`fulfill.js` 新增 `htmlToText/usageFromGoods`，发送前拉取商品详情（失败退回绑定 `description`），`formatCards` 在卡密后追加 `【使用说明】` 纯文本（保留换行与链接），真实商品 69167 提取结果与上游页面文案一致。
5. **与闲鱼客服插件的关系**：本插件只复用 `vyra-xianyu-delivery/vendor/worker.py` 的底层闲鱼能力（登录态、发消息、确认发货、商品读写），不复用其自动发货/卡券逻辑；自己的订单轮询与状态在 `~/.dsh/card-voucher/data.sqlite`。闲鱼客服插件的 `dispatcher.tick()` 也会扫 `NOT_SHIP`，但只有该商品在客服库里配了卡券才会发送/确认；实测订单 `5127920496064007915` 在客服库为 `blocked/no_card`，实际发货由本插件完成。**同一闲鱼商品不要同时在两边配置自动发货**，否则可能重复发送/抢确认；两边共享同一 `~/.goofish-cli` 登录态和 worker。

### 14.2 真机测试结果（本轮）

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK`（第 23 节新增拒收、confirm ok:false、发送后中断不重发、缺买家/退款不采购、retryPendingConfirm 校验、发货文案附带使用说明） |
| `node test/panel-e2e-assistant.mjs 9334 60598 test/shots` | ✅ 15/15 PASS（新增右边缘缩放 +70、右下角 -110/-80、最小尺寸 360×320、缩放后双击恢复居中尺寸） |
| `node test/panel-e2e-orders.mjs 9334 60598 test/shots` | ✅ 3/3 PASS（订单页按钮、拉取提示、列表刷新）；截图 `round6-01-orders-sync.png` |
| **真实闲鱼订单全流程** | ✅ 订单 `5127920496064007915`（商品 `1110381501446` / Gid `69167`，¥0.78）由插件真实自动发货：拉取 `NOT_SHIP` → 卡券站下单 `2026122312332440572` 取卡密 → 发送买家成功 → 确认发货成功 → 本地 `delivered`、利润 ¥0.18、销量 +1；随后 `sold-list NOT_SHIP` 返回 `total=0`，确认已移出待发货。 |
| 真实卡券站余额 | ¥199.404（用户已充值）；本轮真实消费 ¥0.60 采购 1 张卡密 |

### 14.3 当前真实状态

- 绑定 2 条均 `enabled=1, on_sale=1`：`1110381501446`（Gid 69167，销量 1）、`1108409487358`（Gid 68501）。
- 订单 `5127920496064007915` 已交付；`voucher_sales` 当日 1 单、成交 ¥0.78、利润 ¥0.18。
- 注意：闲鱼客服库同一订单保留 `blocked/no_card` 记录（未发送/未确认，无副作用）。
- DSH 最终以正常模式运行（调试端口关闭）；启动日志 `%TEMP%\dsh-cardv-normal-r6.log`。

### 14.4 下一轮注意

1. 真实订单测试前把绑定启用；`enabled=0` 时订单只落 `blocked/binding_disabled`，不会采购卡密。
2. 一单只能交给一个自动发货系统；如后续在闲鱼客服给同一商品配置卡券，请先停用其中一边。
3. 真实 `send` 若被风控拒收会保持/落入 failed，不会确认发货；人工重试前先核对买家是否已收到卡密，避免重复发送。
4. 多规格商品上闲鱼、余额充足下多单并发、退款单联动仍需继续验证。

## 15. 第七轮交接（2026-12-23，订单详情与补发）

### 15.1 本轮完成

1. **订单详情弹窗**：订单列表每行新增「详情」按钮（`data-cv-order-detail`），弹窗展示闲鱼单号/买家/商品/金额利润/状态/卡券站单号/时间、已发卡密、以及发给买家的完整发货信息（`delivery_text`，等宽 pre-wrap，可一键复制）；历史订单无记录时给出提示。
2. **留存发货全文**：`voucher_orders` 新增列 `delivery_text`（schema + MIGRATIONS + `updateOrder` 白名单）；`processOrder` 发送成功后同时保存完整发货文案，订单详情直接回显。
3. **补发完整发货信息**：`fulfill.resendText(orderNo,{confirm:true})` 重新按最新上游商品详情组装「卡密 + 使用说明」，调用 `cli.send` 并做拒收校验，不重新采购、不重复确认；更新 `delivery_text` 并记 `delivery_resent` 事件。RPC 新增 `orderResend`（加入 WRITE_OPS 审计）；详情弹窗提供「补发完整发货信息」按钮（二次确认）。
4. **真实补发验证**：已对订单 `5127920496064007915` 向小号真实补发一次完整发货信息（卡号 `XXWS-6HK8-FCKG-3NK9-N6G6` + 使用说明 359 字），发送成功、无拒收；订单详情真机 `panel-e2e-orders.mjs` 6/6 PASS，截图 `test/shots/round7-01-order-detail.png`。

### 15.2 测试结果

| 测试 | 结果 |
|---|---|
| `node test/selfcheck.mjs` | ✅ `selfcheck OK`（新增 delivery_text 回写、resendText 不重复确认/不重新采购、confirm 门禁） |
| `node test/panel-e2e-orders.mjs 9334 61629 test/shots` | ✅ 6/6 PASS（拉取按钮、详情按钮、详情弹窗含卡密+使用说明、补发按钮） |
| 真实补发 | ✅ `orderResend` 返回 `sent=true`，`delivery_text` 长度 359，事件 `delivery_resent` 已记录 |

## 17. 第八轮交接（2026-12-23，随机轮询 / 详情同步 / 模板）

### 17.1 本轮完成

1. **降低风控的随机刷新**：订单页本地列表自动刷新从 10s 固定间隔改为 60–180s 随机；后台待发货轮询在 `pollSeconds` 的 1–3 倍之间随机（默认 60–180s），失败仍指数退避，冷启动仍 3s 先跑一次。
2. **同步列表时同步详情与上游库存**：`sync.refreshGoods` / `syncAllGoods` 每页商品落库后并发（默认 4）拉 `goods/getDetail` 写 `goods_desc / stock_count / detail_synced_at`；TTL 内已同步的详情默认跳过（`detailTtlMinutes=720`），可 `forceDetails=true` 强制刷新；返回 `detailsSynced/detailsSkipped/detailsFailed`，全量同步进度展示详情条数。`goodsRefresh` RPC 返回同样统计。
3. **草稿编辑回显原始详情与上游库存**：`voucher_drafts` 查询联表带 `raw_detail / upstream_stock / detail_synced_at / goods_img`；选品点「生成草稿」后自动打开草稿编辑弹窗，直接看到只读原始详情与上游库存数量。
4. **闲鱼内容与原始详情分离**：草稿/已上架编辑保留可编辑 `desc`（闲鱼商品内容，发布/同步闲鱼的就是它）；新增只读块「原始商品详情」（上游同步内容，不随闲鱼文案修改）；绑定回显 `raw_detail/upstream_stock`，不再拿原始商品描述兜底闲鱼描述。
5. **发货模板**：草稿新增 `delivery_template`（默认 `卡号：{card_no}\n卡密：{card_pwd}\n\n{goods_detail}`），发布时写入绑定 `template`；草稿/已上架编辑弹窗均可编辑/保存模板。`formatCards` 支持 `{goods_detail}`（别名 `{detail}` / `{goods_desc}`），模板未含详情占位符时继续自动追加【使用说明】防重复。新增 RPC `deliveryPreview`（示例卡号+当前原始详情渲染，不发消息）和编辑器「测试发货文案」按钮。
6. **真机与自测**：`selfcheck OK`（第 24 节）；`panel-e2e-round8.mjs` 11/11 PASS，截图 `test/shots/round8-01-draft-editor.png`、`round8-02-binding-editor.png`；真实 `goodsRefresh(keyword=豆包会员-水印解锁)` 返回 `detailsSynced=1` 且本地库存 999/详情 76 字；测试临时草稿已清理。

### 17.2 注意

- 首次全量同步会对所有未同步/过期商品逐个拉详情（约 3800+ 次，默认并发 4），耗时会比只拉列表长；之后 12 小时内重复全量会跳过详情。
- 旧的绑定若 `template` 为空仍按全局 `template` + 自动追加使用说明发货；在编辑器保存一次后会落入新的绑定级模板。

## 19. 第九轮交接（2026-12-23，闲鱼扫码登录 / 多账号 / 发布错误与限流）

### 19.1 本轮完成

1. **扫码登录**：卡券管理顶栏新增「扫码登录」按钮和登录弹窗，复用共享 `vyra-xianyu-delivery/vendor/worker.py login-qr`，显示真实二维码（data URL），扫码成功自动刷新登录态；关闭弹窗会取消扫码进程。
2. **多账号切换**：与闲鱼客服共用 `~/.goofish-cli/cookies.json` 与 `accounts/<unb>.json`；启动/登录时自动归档当前账号，顶栏账号下拉可切换已保存账号（切换时覆盖 cookies.json、删除旧 `im_token.json`、强制重读登录态）。当前已归档的闲鱼账号保存在本地 worker 登录目录，不在仓库中记录。
3. **登录态四态展示**：`xianyuAuth` 返回 `ok/expired/never/unknown`，顶栏显示账号昵称/过期/未登录，过期或未登录时出现红色横幅和「重新扫码登录」。
4. **发布认证错误澄清**：`FAIL_BIZ_NEED_PUBLISH_AUTH` 不是登录过期——当前账号实测 `valid=true,state=ok`，该错误表示**当前闲鱼号/类目需要先在闲鱼 App 完成发布认证**。`worker.js` 将该错误转为明确中文提示（说明与扫码登录无关、需去闲鱼 App），并保留 worker 返回的相关链接（若有）。
5. **限流冷却**：发布失败后按钮进入 60s 冷却并显示倒计时（失败尝试也会消耗 `item.write` 每 60s 1 次预算）；若 worker 返回 `retryAfter`/「再等 Xs」则按实际剩余时间冷却，冷却期间按钮禁用，重复点击会被拦截。全局 `fail` 也会识别限流错误并进入冷却。
6. **测试**：`selfcheck OK`（新增多账号归档/切换/IM token 清理、发布认证与限流错误分类）；真机 `panel-e2e-round9.mjs` 9/9 PASS，截图 `test/shots/round9-*.png`。

### 19.2 注意

- 发布认证是平台侧类目资质要求，网页端无绕过方式；需用**实际发布的那个闲鱼账号**在闲鱼 App 里完成认证后再点发布。
- 扫码登录与闲鱼客服插件共用同一份登录态；在卡券管理切换账号等同于切换共享账号，两个插件都会使用该账号。
- 发布/改价/上下架共享 `item.write` 限流（每账号 60 秒 1 次），失败也会占预算；修改后等待冷却再试。

## 20. 第十轮交接（2026-12-23，存闲鱼商品草稿箱）

### 20.1 本轮完成

1. **发布到闲鱼草稿箱**：共享 `worker.py` 新增 `draft-publish`，复用发布载荷构造，调用闲鱼网页端同款接口：
   - 新建：`mtop.idle.idleitem.draft.publish`（返回 `data.draftId`）
   - 更新：`mtop.idle.idleitem.draft.edit`（传 `draftId`，重复保存不产生重复草稿）
   - 走草稿箱接口不进入 `item.write` 发布预算，不需要类目发布认证；不创建在售商品/绑定。
2. **插件 RPC 与存储**：新增 RPC `saveXianyuDraft {draftId, confirm}`；草稿表新增 `xianyu_draft_id / draft_synced_at`；保存后写回闲鱼草稿 ID 与识别类目，草稿列表显示“闲鱼草稿箱 <id>”。
3. **面板入口**：草稿列表每条新增「存闲鱼草稿箱 / 更新闲鱼草稿」；草稿编辑弹窗底部新增「存到闲鱼草稿箱 / 更新闲鱼草稿箱」（先保存当前编辑内容再同步）。`publish` 仍是正式发布，不受影响。
4. **实测**：
   - `worker.py draft-publish` 真实新建草稿成功（返回 `4599_...`），同 ID 再调用走 `draft.edit` 更新成功（`updated=true`）。
   - 通过插件 RPC 将草稿 #9 `六个月豆包标准会员-医生权益` 保存到闲鱼草稿箱成功：`xianyu_draft_id=4599_1798006393684`，未正式上架、未触发发布认证。
   - `selfcheck OK`（新增第 26 节：确认拦截 / 新建 / 更新同 ID / 已发布拒绝）。

### 20.2 注意

- 闲鱼草稿箱接口保存的是**草稿**，不是上架商品；后续仍需在闲鱼 App 草稿箱里完成类目认证、选类目并手动发布。
- 首次测试遗留了一个连通性测试草稿（标题 `六个月豆包标准会员-医生权益测试草稿`，ID `4599_1798006191604`），可在闲鱼 App 草稿箱手动删除。

## 21. 第十一轮交接（2026-12-23，选品详情弹窗与详情懒同步）

### 21.1 本轮完成

1. **商品详情抽屉下移**：遮罩与右侧抽屉改为 `top: 48px; bottom: 0`，标题栏/操作按钮（生成草稿、关闭）低于 DSH 顶部窗口工具栏，不再被遮挡。
2. **选品页不再批量同步详情**：
   - `goodsRefresh`（单页刷新）与 `goodsSyncAll`（全量同步）固定传 `syncDetails:false`，只同步商品快照/分类。
   - `controllers/sync.js` 中 `refreshGoods` / `syncAllGoods` 的 `syncDetails` 默认值改为 `false`（需要详情时显式传 true）。
   - 商品详情抽屉移除「同步详情」按钮与手动同步逻辑，提示改为“点生成草稿时自动拉取”。
3. **生成草稿时自动拉详情**：
   - `index.js` 的 `createDraft` / `createDrafts` 在新建草稿前调用 `sync.refreshGoodsDetail(gid,{source:'draft-create'})`，拉取详情/买前须知/上游库存后再建草稿；已有草稿或已绑定商品不重复拉。
   - 详情拉取失败不阻断建草稿，但返回 `detailError` 并写 `draft_detail_failed` 事件。
   - 批量生成草稿改为前端逐条调用并显示“正在生成草稿并同步商品详情 i/N…”。
4. **清理遗留卡死状态**：插件加载时若发现 `syncAllState.running=true`（进程重启中断遗留），自动重置为 `running:false` 并写错误“上次全量同步已中断（客户端重启）”。
5. **验证**：
   - `selfcheck OK`（新增断言：`syncAllGoods`/`refreshGoods` 默认 detailsSynced=0）。
   - 真实 RPC 验证：对未同步详情且无草稿商品 `67888` 调 `createDraft` 返回 `detailSynced=true`、`rawLen=433`、`upstreamStock=999`；测试草稿已 `dropDraft` 清理。
   - 重启后 `syncAllStatus.running=false`，不再卡在旧进度。

## 22. 第十二轮交接（2026-12-23，上游禁售联动 / 闲鱼反向同步 / 草稿与已上架按需同步详情）

### 22.1 本轮完成

1. **全量同步只同步列表**：`goodsRefresh` / `goodsSyncAll` 固定 `syncDetails:false`；选品页只拉商品快照和分类，不再批量拉详情。
2. **详情同步移动到草稿/已上架**：
   - 草稿列表：新增勾选框、「批量同步上游（n）」、「同步上游」单条按钮。
   - 已上架列表：新增「同步上游（n）」批量按钮、「同步上游」单条按钮。
   - 均调用 `goodsDetailSync` 逐条同步（前端显示 i/N 进度），更新上游详情/库存；绑定同步后重算成本/利润/分类/销量。
3. **上游禁售/下架联动**：
   - `statusMonitor.check` 支持 `gids` 与 `preloaded`，详情同步后立即用刚拉到的详情执行状态策略，不重复请求卡易信。
   - `autoOffline` 默认值改为开启（数据库已有设置优先）；默认开启时上游状态 !=1 自动调用闲鱼下架并写 `upstream_offline` 通知；失败/关闭时写 `upstream_down` 告警。
   - 全量列表同步完成后自动跑一次绑定状态检测；状态检测定时任务仍保留。
4. **闲鱼 → 本地反向同步**：
   - 新增 `controllers/xianyu-sync.js`：`cli.items(100)` 取闲鱼商品状态/标题/价格，`cli.itemEditDetail` 取标题/描述/原价/图片/库存/类目/itemStatus，回写 `voucher_bindings`。
   - 行为：手机端修改描述/标题/价格/图片/库存、手动下架或重新上架，均会同步到本地；变更写 `xianyu_item_synced` / `xianyu_item_offline` / `xianyu_item_online` 通知事件；第二次同步无变化不重复写。
   - 描述清理：闲鱼 desc 第一行若等于标题会去掉，避免本地描述重复标题；图片 http 统一转 https 避免反复变更。
   - 自动任务：默认 `xianyuSyncSeconds=180`（每 3–4 分钟随机），设置页可调/可关；已上架页新增「同步闲鱼信息」手动按钮。
   - 不会覆盖本地未同步的 `edit_draft`，也不改 gid/成本/模板/启用开关。
5. **真实验证**：
   - `selfcheck OK`（新增第 27 节闲鱼反向同步解析/回写/幂等断言）。
   - 真实 RPC `xianyuItemsSync`：检查 2 个绑定，更新 2 个（描述/图片/库存/类目），0 错误；第二次同步 `updated=0`，幂等通过。

### 22.2 注意

- 闲鱼列表接口最多返回 100 条；绑定超过 100 个时列表上限外商品会返回 errors 提示，不误改状态。
- 已下架商品仍可读取 `item-edit-detail`，所以手机下架后描述等字段也能继续同步。
- 若本地绑定时存在 `edit_draft`（本地待同步编辑），反向同步只更新绑定基准字段，不会丢掉本地草稿；打开编辑器仍可看到草稿合并结果。

## 23. 上游删除/禁售一致性（2026-12-23）

### 23.1 规则
- 上游列表 `status=0/2/3` 仍按原状态写回；新增本地推导状态 `4=禁售/已删除`，用于列表消失或详情/状态检测返回 1001「商品不存在/无商品数据」。
- 写入 `4` 时不删除本地商品、草稿、绑定，保留描述/图片/拿货价，只改 state 并写 `voucher_goods_price_log`（old_state→4）与 `upstream_missing` 事件；这是本地检测时间，不是上游真实禁售时间。
- 全量同步（所有分页完整拉完且 allCount>0）结束后，对上次 `state=1` 但本次全量列表未出现的 Gid 标 `4`；单页/关键词刷新不推断删除。
- 单个/批量同步上游、生成草稿、状态检测遇到 1001 商品不存在：标 `4`；绑定商品按 `autoOffline` 自动下架或写 `upstream_down` 告警。
- 草稿/已上架列表与编辑弹窗显示「上游禁售/已删除」；上游异常期间禁止发布到闲鱼、保存到闲鱼草稿箱、重新上架（UI 禁用 + 后端拦截）。不会自动删除闲鱼草稿箱里已存在的草稿。
- 选品表/详情抽屉、草稿列表/编辑器、已上架列表/编辑器均展示异常状态。

### 23.2 验证
- `node test/selfcheck.mjs` → `selfcheck OK`。
- 临时库单测：详情报「商品不存在」→ state=4 + 绑定自动下架；全量缺失标记仅影响未出现的在售商品。
- 真实 RPC `goodsDetailSync(69165)` → `unavailable=true`，state 由 1→4，草稿列表 `upstream_state=4`。

## 24. 闲鱼已发布草稿回填 + 审核中状态（2026-12-23）

- `controllers/xianyu-sync.js`：
  - `voucher_bindings` 新增 `xianyu_status`；列表/详情状态归一：`在售/0`→在售，`-9`→审核中，`1/-1/已下架`→已下架。
  - `syncItems` 不再要求本地已有绑定才执行；先更新已有绑定（含状态文字），再把未绑定的闲鱼商品与本地未发布草稿按「标题/描述首行 + 价格」匹配，匹配成功自动回填草稿 `status=published/item_id` 并创建绑定（写 `xianyu_item_imported` 事件）。
  - 已有 `item_id` 但缺绑定的已发布草稿也会自动补绑定。
- `views/client.js`：已上架列表/编辑弹窗优先显示 `xianyu_status`（在售/审核中/已下架）；审核中禁用重复上架并显示审核提示。
- `controllers/publisher.js` / `status.js`：发布/上架/下架同步维护 `xianyu_status`；审核中后端也禁止重复上架。
- 真实验证：`xianyuItemsSync` → 回填草稿 #9（Gid 69164）为已发布并新增绑定 `1111672400398`（在售）；`1108409487358`、`1108461351976` 同步为「审核中」；第二次同步 `updated=0,reconciled=0` 幂等。

## 25. 延迟发货 + 收到订单 IM 通知 + 卡券商城注册引导（2026-12-25）

- `controllers/fulfill.js`：
  - 新增 `deliveryDelayMinutes`：按闲鱼真实下单时间（列表项时间或开启延迟后拉一次 `order-detail` 的 `commonInfo.createTime`）计算；等待期间订单状态 `waiting`，不采购卡密，到点后下一轮轮询自动发货。
  - 新增 `orderNotifyEnabled` / `orderNotifyTemplate`：订单一进入发货流程即通过闲鱼 IM 通知买家一次（`arrival_notified_at` 幂等；失败下轮重试），文案支持 `{order_no}` `{goods_name}` `{buyer}` `{quantity}` `{amount}` `{delay_minutes}` `{delay_text}`；记录到订单详情 `arrival_notify_text`。
- `models/store.js`：`voucher_orders` 增加 `order_created_at` / `delayed_until` / `arrival_notified_at` / `arrival_notify_text`（含老库自动补列）。
- `views/client.js`：设置页「发货与轮询」增加延迟分钟、通知开关与模板（含恢复默认、占位符提示）；订单列表增加「等待发货」和预计时间；订单详情显示下单时间、预计发货时间与已发 IM 通知文案；「商户与连接」在未配置凭据或连接失败时显示卡券商城注册引导与「去卡券商城注册」（`https://cardshop.im01.cn`）、「已注册，填写配置」按钮。
- `controllers/tools.js` / `index.js`：`voucher_settings_get/set` 与面板保存均支持以上字段；`package.json` 版本升至 0.3.0。
- 验证：`node test/selfcheck.mjs` → `selfcheck OK`（覆盖延迟等待、到期发货、通知幂等/失败重试、真实下单时间解析、设置读写）。

## 26. 数据同步（导出 / 导入到其他设备，2027-01-01）

- 新增 controllers/data-sync.js：collectExport（导出 JSON：14 张业务表 + 设置，排除上游商品快照 oucher_goods 与机器专属缓存/凭据）、alidateBundle、previewImport、pplyImport（merge / replace）。
- models/store.js 新增 syncTables / listTableRows / countTableRows / findRow / importTables / backupToFile；草稿按 gid、改价历史/调价日志/事件/审计按业务键对齐，导入时自增 id 不采用导出值。
- index.js 新增 RPC dataExport / dataImportPreview / dataImport（dataImport 纳入 WRITE_OPS 审计）；controllers/tools.js 新增 oucher_data_export / voucher_data_import。
- iews/client.js 设置页新增「数据同步」卡片：导出（下载 + 复制 JSON）、选文件预览（每表行数/本机现有/可匹配）、按合并或整体替换导入（替换前自动备份）。
- 验证：
ode test/data-sync.test.mjs 9/9 通过；
ode test/selfcheck.mjs → selfcheck OK（工具数 42）；
ode test/ownership.test.mjs 通过。package.json 版本升至 0.3.2。
