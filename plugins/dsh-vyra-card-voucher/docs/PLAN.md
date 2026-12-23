# 卡券管理插件（dsh-vyra-card-voucher）开发计划

> 版本：v0.1.0 · 2026-12-22
> 目标：在 DeepSeek Harness 内实现「卡易信/云鲲卡券站 ↔ 闲鱼」的自动上架、自动发货、价格同步、合规校验、数据留档，做到阿奇索式闭环。
> 关联：需求 `docs/REQUIREMENTS.md`、设计 `docs/DESIGN.md`

## 0. 现状盘点（已完成）

| 模块 | 状态 | 说明 |
|---|---|---|
| 脚手架 `package.json` / `cordis.patch.yml` / `icon.svg` | ✅ | 凭据默认值已写入 patch（25878/密钥/域名） |
| `models/cardshop.js` | ✅ | API 3.0 签名客户端（实测余额/商品/分类通过） |
| `models/store.js` | ✅ | 14 张表 + 筛选 + 事件/价格历史/销售/审计/分类目录 |
| `controllers/compliance.js` | ✅ | 硬违规/警告规则表 |
| `models/worker.js` | ✅ | 复用 `vyra-xianyu-delivery/vendor/worker.py`（相对路径已按 MVC 目录修正） |
| `controllers/publisher.js` | ✅ | 草稿/发布/下架/改价预览+应用/自动下架；发布前重跑合规；直充拦截 |
| `controllers/fulfill.js` | ✅ | 下单取卡密→发送→确认，幂等+重试+事件；确认失败重试；已发不重发 |
| `controllers/sync.js` | ✅ | 价格/销量/分类刷新 |
| `controllers/tools.js` | ✅ | `voucher_*` 工具集（绑定/退款/作废含合规与幂等） |
| `index.js` | ✅ | 工具注册 + RPC 路由 + 轮询 + 定时同步 + 回调预留 + 写操作审计 |
| `views/client.js` | ✅ | 六页签面板 + 排序 + 草稿编辑 + 审计/事件中心 |
| `docs/REQUIREMENTS.md`、`docs/DESIGN.md`、`docs/TECH_SPEC.md`、`docs/CONVENTIONS.md` | ✅ | 需求/设计/技术规范/开发规范 |
| `prototype/index.html` | ✅ | 可点击原型 |
| `test/selfcheck.mjs` | ✅ | 假 shop/cli 全链路自检（含 M2 用例，通过） |
| `test/smoke-live.mjs` | ✅ | 真实卡易信联调（余额/商品/分类，通过） |
| 计算一致性 | ✅ | `shared/constants.js` 唯一来源；选品页「拿货价 → 闲鱼售价 → 利润」 |

### 本轮落地进度

- **M2（功能补强）**：直充草稿拦截、确认失败只重试 confirm 不重发、退款/作废幂等与事件、`account_id` 入订单、发布前重跑合规、`voucher_bind` 合规校验、定时同步定时器（`syncSeconds`）、分类目录表 `voucher_categories` + `refreshCategories`/`categories`。
- **M3（体验）**：选品排序（利润/销量/拿货价）、草稿编辑（`updateDraft`，改后重跑合规）、事件全部已读。
- **M4（安全运维）**：`voucher_audit` 写操作审计（RPC 层统一记录）+ 面板查看。
- 发现并修复：`fulfill.processOrder` 确认失败被外层 catch 覆盖成 failed（新测试暴露），`index.js` 的 `refreshCategories` 误用了 settings 存储。

### 仍待做（依赖真实环境 / 后续）

- **M1 真实环境验证**：安装启用插件（需写 profile，当前未安装）→ 面板冒烟 → 一次真实发布 → 一次真实发货（验 `orderDetail({outerNumber})` 幂等）→ 改价/下架联动。
- M5：面板渲染 smoke（浏览器内）；可选：`priceFor` 镜像收敛为共享模块（需构建步骤）。

### 本轮已完成（P1–P4 收尾）

- ✅ 回调 AES-256-ECB 解密（`models/notify-crypto.js`，含自检向量；notify handler 已接入）
- ✅ 申诉工具 `voucher_order_complaint`（写操作需 confirm）
- ✅ 多账号：`cli.status()` 取 `unb` 注入 fulfill `setAccountId`；面板显示闲鱼账号；订单带 `account_id`
- ✅ 定时同步面板字段（`syncSeconds`、`maxOrdersPerTick`、`autoOffline`）
- ✅ 事件未读角标（设置页签显示未读数）
- ✅ 审计按操作类型筛选；已上架批量下架 / 批量启停
- ✅ 轮询/同步限流退避（连续失败指数退避）
- ✅ `README.en.md`


### 真实卡易信验证记录（2026-12-22，test/live-e2e.mjs，测试卡 57386 ¥0.10）

- ✅ 余额查询、商品详情 → 快照、合规校验、草稿（¥0.12）
- ✅ **真实 order/create**：返回 orderNumber + 1 张卡密（纯卡密，cardNo 为空）
- ✅ **幂等**：同 outerNumber 再下单 → `采购单号重复`；`orderDetail({outerNumber})` 回查到同一卡密
- ✅ fulfill 走通（fake cli 的 send/confirm）：`state=delivered`、`profit=0.02`、模板渲染发出
- 🔧 真实数据暴露并修复：`cardNo` 为空的纯卡密商品，模板渲染不再输出空的「卡号：」行
- 余额从 0.204 → 0.004（两次下单测试卡，每次 ¥0.10）。**真实验收：充值后可继续。**
- 未验证：真实闲鱼发布（需安装插件并点发布）、回调（无公网）。

## 1. 待办与里程碑

### M1 真实环境验证（阻塞项）
1. **安装/启用**：`plugin_manager` 安装并启用 `dsh-vyra-card-voucher`（或提示用户在插件页添加目录）。
2. **面板冒烟**：打开侧栏「卡券管理」→ 设置测试连接 → 选品页重新拉取 → 筛选/分数/利润显示正确。
3. **草稿 → 发布一次真实发布**（选一个低价/合规商品，确认闲鱼生成 item 并自动绑定）。
4. **自动发货真实一次**：用测试商品下单（或真实低价单）→ 验证 `order/create` 的 `outerNumber/safePrice` 行为、卡密送达、confirm。
   - 重点验证：`orderDetail({outerNumber})` 幂等回查在真实卡券站的行为。
5. **改价/下架**：临时改站内价（或模拟）→ 预览 → 应用 → 闲鱼价变化；下架联动。

### M2 功能补强
1. **订单回调**：实现回调的 AES-256-ECB 解密（appSecret 为密钥），已预留 `/api/card-voucher/notify`；有公网地址后启用。
2. **支付/确认模式**：确认失败（`confirm_failed`）定时重试；`pending_tasks`/通知与闲鱼客服插件打通。
3. **多账号**：`account_id` 透传到订单/绑定；面板按账号过滤。
4. **退款/申诉**：补充 `complaint/create` 工具与界面入口；退款后自动 `card/void` 提示（需人工确认）。
5. **直充拦截**：`goodsType=3` 的下单前拦截（当前在 fulfill 里已拦，需 UI 提示）。
6. **自动同步定时器**：定时 `syncPrices`/`syncOffline`（默认关闭，设置里可开 + 间隔）。
7. **分类映射**：`goodsDirs` 已能拉目录；把商品 `dirIds`/名称映射到分类字段（当前分类字段暂为空）。

### M3 面板与体验
1. 选品页：按闲鱼售价区间筛选（目前按站内价筛）+ 排序（利润/销量/价格）。
2. 草稿页：可编辑标题/价格再发布。
3. 已上架页：绑定分页；批量操作。
4. 事件中心：未读角标 + 一键标记已读。
5. 空态/错误提示统一。

### M4 安全与运维
1. 写操作审计日志（谁触发的 publish/price/offline）。
2. 密钥掩码与日志脱敏（已基本做，复核）。
3. 限流：轮询/同步频率上限、上游错误退避。
4. 数据备份/导出/导入（可选）。

### M5 测试与文档
1. 扩充 `selfcheck`：价格/利润边界、合规规则、退款/作废、`syncOffline` 预览、`priceApply` 失败分支。
2. 增加面板渲染 smoke（无浏览器时的静态检查）。
3. `README.en.md`、发布说明。
4. 录屏/截图验证面板。

## 2. 验收清单（对应需求 §7）

- [ ] 凭据保存 → 测试连接显示余额
- [ ] 选品可按 关键词/分类/价格/拿货价/销量/上架状态/类型 筛选
- [ ] 站内商品 → 草稿 → 合规预检 → 发布 → 自动绑定
- [ ] 违规内容被拦截并说明原因
- [ ] 站内改价 → 预览 → 应用 → 闲鱼改价 + 价格历史
- [ ] 销售数量、分类、利润在选品/已上架/订单中正确展示与持久化
- [ ] 自动发货：待发货订单 → 下单取卡密 → 发卡密 → 确认；失败重试 + 事件
- [ ] 站内下架 → 闲鱼自动下架（可撤销）
- [ ] 所有数据在 `data.sqlite` 可查、重启不丢
- [ ] `voucher_*` 工具可调用，写工具需 confirm

## 3. 风险与对策

| 风险 | 对策 |
|---|---|
| 闲鱼发布被风控/图片上传失败 | 图片先 `media-upload` 再发；失败保留草稿并提示 |
| 卡券站 `order/create` 幂等行为未实测 | 用 `outerNumber=闲鱼单号`；报“已存在”回查 `orderDetail` |
| 合规误伤正常商品名 | 规则可由用户调整/关闭 warn；硬违规保留但提示明确 |
| 无公网回调 | 默认轮询；回调接口预留 |
| 价格自动改导致亏损 | 改价默认手动两阶段（preview→apply），可设阈值 |
| 多账号串单 | 订单记录 `account_id`；后续按账号隔离 |

## 4. 排期（建议）

| 阶段 | 内容 | 预计 |
|---|---|---|
| D1 | M1 安装 + 面板冒烟 + 一次真实发布 | 0.5 天 |
| D2 | M1 真实发货/改价/下架验证 | 0.5 天 |
| D3 | M2 回调/确认重试/多账号/退款申诉 | 1–2 天 |
| D4 | M3 面板体验 + M4 安全审计 | 1 天 |
| D5 | M5 测试文档 | 0.5 天 |

---

## 5. 第三轮迭代（2026-12-23，已完成）

| # | 事项 | 状态 |
|---|---|---|
| 1 | 调研并接入卡易信调价页公开接口 `/inside/getAdjustPrice`；实现定价策略（阈值/最小价差/保底）与自动改价筛选 | ✅ |
| 2 | 上游调价记录表、价格变动日志、拉取/列表 RPC 与工具、面板价格页展示 | ✅ |
| 3 | 所有列表服务端分页（默认 20，可选 20/50/100）+ 面板 Pager | ✅ |
| 4 | 商品详情右侧滑出抽屉（Esc/遮罩关闭、同步详情、关联草稿/绑定） | ✅ |
| 5 | 绑定编辑：分类只读、售价真实同步闲鱼、已下架拒绝、改价历史 `manual` | ✅ |
| 6 | 闲鱼规范库（4 协议 + 18 条基线规则）入库、设置追加来源、AI 提示词注入、保存/发布二次校验 | ✅ |
| 7 | 深/浅主题自适应（下拉/option/输入框高对比） | ✅ |
| 8 | 自检 selfcheck（20 节，OK）、工具层 tools-live（34 工具，OK）、真实 RPC 冒烟、真机面板 panel-e2e（39/39 PASS） | ✅ |
| 9 | 文档同步（REQUIREMENTS/DESIGN/TECH_SPEC/CONVENTIONS/PLAN/HANDOFF） | ✅ |

---

## 6. 第四轮迭代（2026-12-23，已完成，v0.1.1）

| # | 事项 | 状态 |
|---|---|---|
| 1 | 分段加价模板 472–477 落库（`voucher_markup_tiers`）与公式/试算/推荐策略 `RECOMMENDED_POLICY` | ✅ |
| 2 | 推荐策略真实写入设置：tiered / 3% / ¥0.10 / 利润¥0.10 / 毛利率3% / 调价900s / 同步0 / 状态600s / autoOffline=true / autoPriceSync=false / notifyDesktop=true | ✅ |
| 3 | 状态一致性检测器 `controllers/status.js`：上游下架/暂停/禁售 → 自动下架或仅通知、恢复提醒、失败告警、去重、拉取失败不误下架 | ✅ |
| 4 | 定时状态检测（10s tick 按 `statusCheckSeconds`，0=关，最小 60）+ `goods-notify` 变更触发 + RPC `statusCheck` 预览/执行 | ✅ |
| 5 | 通知中心：`notifications/markNotificationsRead`、页头铃铛未读、弹窗分页/全部已读、可选桌面 `Notification`、工具 `voucher_status_check`/`voucher_notifications`（36 工具） | ✅ |
| 6 | 面板 AI 助手浮窗：真实 DSH 会话（建会话/改名/开场注入/retain/SessionProvider 渲染）、新会话、历史列表、页签快捷 chips、上下文（tab/gid） | ✅ |
| 7 | 内置技能 `card-voucher` 随插件启动安装到 `~/.dsh/skills/card-voucher/`（`.builtin.json` 标记） | ✅ |
| 8 | 测试：selfcheck（21 节/36 工具，OK）、tools-live（36 工具，OK）、真实 RPC、panel-e2e 回归 39/39、panel-e2e-round4 29/29、定时器真实等待验证 | ✅ |
| 9 | 文档同步（REQUIREMENTS/DESIGN/TECH_SPEC/CONVENTIONS/PLAN/HANDOFF） | ✅ |

---

## 7. 第五轮迭代（2026-12-23，已完成，v0.2.0）

| # | 事项 | 状态 |
|---|---|---|
| 1 | 草稿列表默认排除 published；旧已发布草稿可「查看已上架 / 移出草稿」，非 blocked 草稿始终有编辑/发布/放弃 | ✅ |
| 2 | 已上架列表勾选 + 表头全选 + 一键批量上架/下架；行级上架/下架；新增真实 `worker.item_online`（显式 itemStatus=0 + 复查） | ✅ |
| 3 | `voucher_bindings` 新增 10 列全字段 + `edit_draft`；已上架编辑支持保存本地草稿/回显/丢弃/真实同步 | ✅ |
| 4 | 草稿与已上架统一居中编辑弹窗（fixed 遮罩 + 900px 卡片），支持多选本地上传/拖拽/主图/删除/本地预览，修复 FileList live 对象 bug | ✅ |
| 5 | 工具 40 个（+ listing_online/offline/batch_status/edit）；技能更新并升级 v0.2.0 已覆盖安装 | ✅ |
| 6 | selfcheck（第 22 节，OK）、tools-live（40 工具，副本库 OK）、panel-e2e-round5 真机（31/31 PASS）、panel-e2e-assistant 真机（11/11 PASS） | ✅ |
| 7 | 文档同步（REQUIREMENTS/DESIGN/TECH_SPEC/CONVENTIONS/PLAN/HANDOFF） | ✅ |
| 8 | AI 助手对话框屏幕居中 + 标题栏拖动/双击回中 + 快捷问答仅新会话显示在对话卡片中间（发问自动收起） | ✅ |
