# 开发规范（CONVENTIONS）

> 适用：`plugins/dsh-vyra-card-voucher`（MVC 分层）
> 原则：分层单向依赖、单一数据口径、写操作显式确认、失败留痕。

## 1. 目录与分层

```
index.js               装配层（composition root）：注册工具 / RPC / 轮询；不写业务逻辑
views/client.js        视图（浏览器端 React h()）
controllers/*.js       业务流程/用例：编排 models，不直接 new 外部客户端
models/*.js            数据与外部能力：SQLite、卡易信 HTTP、闲鱼 worker
shared/constants.js    领域常量与纯公式（唯一来源）
docs/                  需求 / 设计 / 计划 / 规范
test/                  自检与联调
```

依赖方向（只许向下）：
```
views ─RPC─► index.js ─► controllers ─► models ─► SQLite / 上游
                          └────────────► shared
shared 不依赖任何层；models 不依赖 controllers/views；views 不 import Node 模块。
```

## 2. 模块约定

- **每个模块导出 `createXxx({ 依赖 })` 工厂**，依赖通过参数注入（`store`/`shop`/`cli`/`cfg`/`logger`），不在内部 `new`。
- **纯函数优先**：公式、合规、映射放 `shared/` 或 controller 内纯函数，便于测试。
- **命名**：文件小写；工具名 `voucher_*`；数据库表 `voucher_*`；RPC op 用 camelCase（`goodsList`/`priceApply`）。
- **错误**：`throw new Error('中文原因')`；跨边界统一 `{ ok:false, error }`；工具 `execute` 捕获后返回。
- **日志**：用注入的 `logger`，不 `console.log`；不打印密钥/卡密。
- **并发**：`fulfill.tick()` 用 `ticking` 防重入；写操作幂等（唯一键/回查）。

## 3. 数据口径（唯一来源）

- 闲鱼售价：`priceFor(拿货价, settings)` = `拿货价 × (1 + markupRate%) + markupFixed`，保留 2 位。
- 利润：`amount − 拿货价 × 数量`（订单）；商品展示 `闲鱼售价 − 拿货价`。
- 站内商品号：`Gid == API goodsId`（同一套）；前端 `GoodsNo` 不用。
- 常量/公式只在 `shared/constants.js` 定义；浏览器端 `views/client.js` 镜像一份并有注释，改公式时两处同步（测试断言数值）。

## 4. 写操作确认

以下为真实写操作，**必须显式 `confirm=true`**（工具参数）或面板 `window.confirm`：
`voucher_publish`、`voucher_price_apply`、`voucher_order_refund`、`voucher_card_void`、`voucher_sync_offline`、RPC 的 `publish`/`priceApply`/`offline`/`syncOffline`/`orderRefund`。
只读接口（预览/列表/合规校验）不需要确认。

## 5. 合规（硬闸门）

- 草稿创建与发布前各跑一次 `compliance.checkCompliance`。
- `block` 级命中：草稿 `status='blocked'`，发布拒绝；不可降级。`warn` 级只提示。
- 规则在 `controllers/compliance.js`，改动需补/更新 `test/selfcheck.mjs` 用例。

## 6. 测试要求

- 新逻辑（分支/循环/解析/金额/安全）必须留一个小自检。
- 自检用假 shop/cli，不碰真实账号：`node test/selfcheck.mjs` 必须 `selfcheck OK`。
- 改动 `models/cardshop.js` 先跑 `test/smoke-live.mjs`（需真实凭据，只读接口）。
- 改公式/状态机/表结构，先补断言再改实现。

## 7. 安全

- 凭据：`appSecret` 不进日志、不进面板回显（`****`）；默认值在 `cordis.patch.yml`，可在面板覆盖落库。
- 卡密：只在必要处显示；落库 `cards_json`。
- 输入校验：工具参数缺必填直接抛错；金额/数量取整。

## 8. DSH 宿主约定

- 插件入口 `index.js` 导出 `name`/`inject`/`apply`。
- `package.json`：`dsh.bundle.patch` 指向 `cordis.patch.yml`；`dsh.client.platform='web'`、`exports['./client']` 指向 `views/client.js`。
- 面板槽位：`sidebar.panellist`（id `card-voucher`, order 61）+ `main`（key `card-voucher`）。
- 面板数据全部走 `/api/card-voucher/rpc`，不直接读库/起子进程。
- 闲鱼侧复用 `vyra-xianyu-delivery/vendor/worker.py`；找不到时降级为“闲鱼操作不可用”，商品/设置仍可用。

## 9. 提交前检查

- [ ] `node --check` 所有改动文件
- [ ] `node test/selfcheck.mjs` → `selfcheck OK`
- [ ] `node -e "import('./index.js')"` 无报错
- [ ] 新增模块在 `docs/DESIGN.md` 与 `docs/TECH_SPEC.md` 有对应说明

---

## 10. 第三轮补充约定（UI / 服务端）

- **列表分页**：服务端 RPC 统一返回 `{items,total,page,pageSize,pages}`；默认 `pageSize=20`，面板只提供 20/50/100；新增列表禁止一次性返回全量。
- **主题**：面板不得写死深色/浅色颜色；统一走 `useTheme()` + `PALETTES[theme]`；原生 `select`/`option`/`optgroup` 必须显式设置 `backgroundColor`/`color` 和 `colorScheme`。
- **详情交互**：商品详情统一用右侧 `position:fixed` 抽屉（不内联撑开列表），支持 Esc/遮罩关闭。
- **只读回显**：闲鱼分类、站内分类等来源不可编辑的字段用只读 `div`（`S.readonly`）展示，不渲染 `<input>/<select>`。
- **写操作**：改价等真实闲鱼写操作必须先确认（工具 `confirm=true`；面板按钮点按即确认）并在失败时不写本地库。
- **公式镜像**：`views/client.js` 中定价/规格纯函数与 `shared/constants.js` 保持逐字同口径，改动必须两处同步并更新 selfcheck 断言。
- **合规**：任何 AI 生成标题/介绍的入口必须注入 DB 规范并调用 `complianceCheck` 二次校验；发布前再校验一次。

---

## 11. 第四轮补充约定（分段定价 / 状态检测 / 助手与技能）

- **分段模板**：区间一律左闭右开 `[minCost, maxCost)`，末段 `maxCost=null`；模板以 `voucher_markup_tiers` 为准，`seedMarkupTiers` 只在空表时写默认 472–477；改公式必须同步 `shared/constants.js` 与 `views/client.js` 镜像并跑 selfcheck。
- **推荐策略**：改阈值/间隔/开关时同时更新 `RECOMMENDED_POLICY` 与 `views/client.js` 的 `RECOMMENDED_POLICY` 镜像及面板说明文案；`autoPriceSync` 默认 false，不得擅自改为 true。
- **状态检测**：只以 `detail.status != 1` 判失效，不得用 `stockCount=0` 判失效；上游详情拉取失败只记 `errors`，禁止误下架；同一商品同一异常状态只通知一次；恢复提醒不自动上架。
- **通知事件**：状态通知 kind 统一以 `upstream_` 开头（`upstream_offline/upstream_down/upstream_offline_failed/upstream_restored`），通知展示/计数/已读只查该前缀；测试临时写入的事件必须清理。
- **AI 助手**：与闲鱼猎手/客服同套：宿主建真实会话并注入 `[[CARD_VOUCHER_ASSISTANT_SETUP]]` 开场上下文，客户端必须通过 `sessions.retain` + `SessionProvider` + `renderFactorySlot('conversation.content',...)` 渲染；`main` slot 必须声明 `children: {'card-voucher.assistant': {kind:'single',scope:'session'}}`。助手会话状态存 `voucher_settings`（`assistantSessionId/assistantHistory/assistantContext`），不新增 state 文件。
- **内置技能**：技能文件放 `builtin-skills/<name>/SKILL.md`，启动时由 `installBuiltinSkills` 安装到 `~/.dsh/skills/<name>/` 并写 `.builtin.json`；只覆盖带本插件标记的目录，用户自装同名目录跳过；修改技能内容后升级 `package.json` 版本以便重新安装。
- **设置保存**：面板 `saveSettings` 必须同时提交 `markupMode/markupTiers/statusCheckSeconds/notifyDesktop`；`statusCheckSeconds` 只允许 0（关）或 ≥60（服务端强制下限）；`notifyDesktop` 仅影响桌面 Notification，面板铃铛/通知中心始终记录。
- **真机验收**：第四轮脚本 `test/panel-e2e-round4.mjs` 会在真实库临时插入 1 条测试通知并删除；验收时不得残留测试事件；重启 DSH 后需验证技能安装版本与 `status` RPC 新字段。

---

## 12. 第五轮补充约定（草稿归档 / 编辑弹窗 / 上下架）

- **草稿默认口径**：`drafts` 列表默认排除 `status='published'`；任何新查询不得再让 published 记录混入默认待处理列表；published 归档只能显式筛选或在草稿行「查看已上架/移出草稿」操作。
- **草稿删除语义**：`dropDraft` 只删本地 `voucher_drafts` 记录，不得删绑定或下架闲鱼商品；移出 published 草稿的确认文案必须说明「不影响闲鱼商品」。
- **写操作确认**：`online / batchOnline / batchOffline / bindingDiscardDraft / saveImage` 均列入 `WRITE_OPS`；`online/offline` 必须 `confirm=true`，面板点按即确认；失败不得改本地 `on_sale`。
- **真实重新上架**：worker `item_online` 必须显式设 `itemStatus="0"` 并保留 `quantity`，提交后等待 1.2s 复查 `itemEditDetail.itemStatus=="0"` 才算成功；不得直接重提交 `-2` 快照（会假成功）。
- **已上架编辑草稿**：`saveDraft=true` 只能写 `voucher_bindings.edit_draft`，不得调用闲鱼；`saveDraft=false` 才能真实 `worker.itemUpdate`；已下架绑定拒绝同步；同步成功后才清空 `edit_draft`。
- **统一弹窗**：草稿与已上架编辑必须共用同一套 `renderEditor` 弹窗与字段（含多图），不得再在列表上方/下方渲染内联编辑表单；分类保持只读 `div`。
- **多图上传**：隐藏 file input 多选时必须先 `Array.from(e.target.files)` 快照再清空 `value`（`FileList` 为 live 对象）；单张 ≤12MB、最多 9 张、首张主图；上传文件落 `~/.dsh/card-voucher/uploads`，不得写入数据库 BLOB。
- **真机验收**：第五轮脚本 `test/panel-e2e-round5.mjs` 使用临时商品草稿并清理；会真实上下架/改价绑定商品（改价后恢复原价）。闲鱼 `item.write` 限流约 60s/次，脚本写操作之间需间隔 ≥63s；验收结束需以正常模式重启 DSH。
- **AI 助手布局**：助手对话框必须打开于屏幕正中且标题栏可拖动（双击/打开时回中），拖动与窗口缩放时夹在视口内；快捷问答 chips 仅在新会话（点击「新会话」或首次无会话创建）显示，位于对话卡片中间的居中卡片（`[data-cv-assist-quick]`），不得放回底部 footer；已有对话/历史会话不显示快捷问答及切换按钮；新会话发送首条消息后自动收起。
