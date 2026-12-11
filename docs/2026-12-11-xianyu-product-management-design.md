# 闲鱼插件 · 商品管理与发布 重构设计

> 2026-12-11 · 状态：**设计定稿，待实施**
> 涉及插件：`plugins/vyra-xianyu-delivery`（面板 + 后端）、`plugins/dsh-vyra-xianyu-hunter`（接口契约对接）
>
> ⚠️ **本文的字段定义以 [字段对照表](2026-12-11-xianyu-product-field-matrix.md) 为准。**
> 对照表逐字段核对了「闲鱼平台真实表单 + 抓包」「`xianyu-auto-reply`」「FishAgent」「内嵌 goofish-cli」四个来源，
> 本文下方的表单草图和字段名若与对照表冲突，**以对照表为准**。主要修正见 §2.5。

---

## 0. 一句话结论

现状的「乱」不是界面问题，是**商品这个概念被拆成了 5 个互不同步的存储 + 9 个写入接口**。

本次重构不改业务能力，只做两件事：

1. **收口写入口**：`setItem` / `setItemFloor` / `setItemService` / `setItemNetdisk` 四个接口合一为 `updateItem`。
2. **补齐状态载体**：把已建好但从未使用的 `item_drafts` 表变成真正的「草稿 → 发布 → 管理」单一记录。

改完之后，任何一个商品在库里**只有一条记录**，任何一次修改都经过**同一个接口**。

---

## 1. 现状问题清单（有据可查）

### 1.1 一个商品被拆成五份存储

| # | 存储 | 谁写 | 谁读 | 内容 |
|---|---|---|---|---|
| ① | `items` 表 | 插件 | 面板 / AI / precheck | 客服绑定、议价底线、技能、AI 开关、网盘路径 |
| ② | 平台 `cli.items()` | 闲鱼 | **只在前端内存** | 在售商品的标题/图/价/状态 |
| ③ | 平台 `cli.itemDetail()` | 闲鱼 | 弹窗，**用完即弃** | 描述、分类、库存、浏览/想要数 |
| ④ | `item_drafts` 表 | **无人** | **无人** | 17 个字段全闲置 |
| ⑤ | `cards` / `card_sources` | 插件 | 发货 | 卡券、网盘来源 |

问题：①在库、②在平台、③一分钟后就没了、④是死表。**「这个商品到底配齐了没有」这个问题，当前代码无法一次性回答。**

### 1.2 九个写入接口，语义重叠

```
setItem          ← title / knowledge / skills / aiEnabled / minPrice / maxDiscount
setItemFloor     ← minPrice / maxDiscount        ←← 和 setItem 写同一列！
setItemService   ← service_id
setItemNetdisk   ← netdisk_path / netdisk_provider
setCardSource    ← card_sources
addCard          ← cards
deleteCardSource ← card_sources
quickSetup       ← 自己建客服 + 绑商品 + 建卡券（第四套逻辑）
xianyu_draft_item← 假接口，不写库
```

`setItem` 和 `setItemFloor` 写的是**同一个 `min_price` 列**，但走两条不同的代码路径，校验也不一致（`setItemFloor` 校验「最大让价 < 最底到手价」，`setItem` 不校验）。

### 1.3 列表页靠内存 join 缝合

`client.js:516`：

```js
const linked = new Map(items.map((it) => [it.item_id, it]))   // 本地配置
// 然后遍历 shopItems（平台商品），逐个 linked.get()
```

- 平台有、本地没有 → 显示「未绑客服」
- **本地有、平台没有 → 变成孤儿，永远不出现、也永远不清理**
- 没有状态筛选、没有健康度提示、分页固定 12 个

### 1.4 写好了但没人用的能力

| 能力 | 现状 |
|---|---|
| `lib/precheck.js` `precheckItem()` | 完整实现「缺卡券/缺客服/缺底线」，面板**从未调用** |
| `item_drafts` 表 | 17 字段 + 状态索引，**零读零写** |
| `xianyu_draft_item` 工具 | `return { ok: true, draft: {...} }`，**不落库** |
| `setItemFloor` | 后端实现完整，**面板没有输入框** |
| `items.knowledge` | AI 客服的核心资料，**面板没有编辑入口** |

### 1.5 平台侧写操作全部缺失

仓库自带的 `goofish-cli 0.8.0` 早已提供：

| 命令 | 接口 | 能力 |
|---|---|---|
| `item update` | `mtop.idle.pc.idleitem.editDetail` + `mtop.idle.pc.idleitem.edit` | **改价 / 改标题 / 改描述 / 换图** |
| `item delete` | `com.taobao.idle.item.delete` | **下架** |
| `item polish` | `mtop.taobao.idle.item.polish` | **擦亮**（每日额度） |
| `media upload` | `stream-upload.goofish.com` | **单独上传图片，拿回执复用** |
| `category recommend` | `mtop.taobao.idle.kgraph.property.recommend` | **预判分类**（不发布也能问） |

但 `lib/cli.js` 只暴露了 `publishItem`，其余全部没接。于是面板里**商品是只读的**：改不了价、下不了架、连发布完想再改标题都得开手机。

### 1.6 已经踩过的坑（必须在新实现里规避）

1. **`worker.py` 的 `publish()` 没有传 `uniqueCode` 之外的去重措施**，`uniqueCode` 是 `cat.get("unique_code", str(int(time.time()*1000)))` —— 取的是**分类推荐接口返回的**，与草稿无关。连点两次 = 两个闲鱼商品。
2. **`item update` 有「已下架商品会被重新上架」的坑**（goofish-cli 源码注释实测：`itemStatus 1→0`、`quantity 0→1`）。新接口必须在入口拦掉没上架的商品。
3. **`worker.py` 里 `publish()` 定义在 `main()` 之后**，`COMMANDS` 字典在 `publish` 定义**之前**引用它 —— 靠的是 lambda 延迟求值。新增 `item-update` 等命令时**必须同样用 lambda**，否则 `NameError`。
4. **`publish-probe/` 目录**是之前抓的闲鱼网页报文，**含真实 cookie/会话痕迹**，不要提交、不要外传。

---

## 2. 目标模型：一条记录、三个视图

### 2.1 领域模型

```
                      items 表（本地配置）
                      item_id 唯一键
                            │
    ┌───────────────────────┼───────────────────────┐
    │                       │                       │
 item_drafts             item_detail_cache      cards / card_sources
 （发布记录）             （平台事实快照）        （发货内容）
 status: draft           payload JSON            card_sources: 网盘路径
        publishing       updated_at              cards: 实际发出的内容
        published
        failed
        archived
```

**核心约定：**

- `items` 是**本地真理**：客服绑定、底线、技能、AI 开关。
- `item_detail_cache` 是**平台事实的只读快照**：标题、价、状态、浏览/想要。
- `item_drafts` 是**发布过程的唯一账本**：从「想发」到「发成/发败」全过程留痕。
- 三者用同一个 `item_id`（草稿在发布成功前用 `draft:<id>` 占位）串起来。

### 2.2 商品状态机

```
                    ┌──────────────────────────────┐
                    │                              │
              ┌─────▼─────┐   预检通过   ┌─────────▼─────────┐
   新建 ────▶ │   draft   │────────────▶│    publishing     │
              │  (草稿)   │              │    (发布中)        │
              └─────┬─────┘              └─────────┬─────────┘
                    │                              │
                    │ 预检不通过                    ├── MTOP 确认成功 ──▶ published
                    │ （留在草稿，显示缺什么）        │                    （已发布，回填 item_id）
                    ▼                              │
              ┌──────────┐                         │── 明确失败 ────────▶ failed
              │  stalled │                         │   （可重试）
              │ （卡住） │                         │
              └──────────┘                         └── **结果未知** ─────▶ unknown
                                                       （超时/网络中断）
```

**关键设计（与 FishAgent 的差别）：**

| 状态 | 谁写 | 什么时候 |
|---|---|---|
| `draft` | `saveDraft` | 新建 / 编辑草稿 |
| `publishing` | `claimDraft` | **发请求之前先写库**（不是 UI 里 `setState`） |
| `published` | `markDraftPublished` | 平台返回 itemId |
| `failed` | `markDraftFailed` | 平台明确拒绝 / 图片上传失败 / 分类解析失败 |
| `unknown` | `markDraftUnknown` | 超时/网络异常：**可能已发出**，绝不自动重试 |
| `archived` | `archiveDraft` | 手动归档已发布的记录 |

> **`failed` 必须持久化**。FishAgent 的 `failed` 状态永远为空，正是因为它所有失败路径都 `throw` 而不写库——用户只看到一个 502，草稿还是 `draft`，跟"从没点过"无法区分。

### 2.3 幂等三层

| 层 | 机制 | 防的是什么 |
|---|---|---|
| L1 草稿级 | `claimDraft` 的 CAS：`UPDATE ... SET status='publishing' WHERE id=? AND status IN ('draft','failed')`，`changes===1` 才算抢到 | 连点两次、两个窗口同时点 |
| L2 请求级 | `uniqueCode` **建草稿时生成并落库**，发布时原样传（当前 worker 里是取分类接口返回的值，与此无关） | 断网重试重复发 |
| L3 结果级 | `unknown` 状态下**禁止重试**，只能人工去闲鱼后台确认后手动标为 published / failed | 超时但其实已发出 |

### 2.4 预检闸门（preflight gate）

发布前统一走一个**只读纯函数**，返回**结构化 issue 列表**（不是抛第一个异常）：

```js
preflightDraft({ store, draft, files }) → {
  ok: boolean,
  blocking: [{ code, message, fix? }],   // 有这些就不许发
  warning:  [{ code, message }],         // 提示但不拦
}
```

规则表：

| code | 级别 | 判据 | 修复方式 |
|---|---|---|---|
| `title.empty` | blocking | 标题为空 | 填标题 |
| `title.too_long` | blocking | > 权威上限（`prepost.check` 的 `maxTextLength`，取不到退 30） | 缩短，**不静默截断** |
| `desc.empty` | blocking | 描述为空 | 填描述 |
| `desc.too_long` | blocking | 发布 > 1500；**编辑现有商品 > 5000** | 缩短 |
| `price.invalid` | blocking | 价格 ≤ 0 且非面议 | 填价格 |
| `price.original_below` | blocking | 原价 < 售价 | 改原价（两家参考实现都漏了这条） |
| `images.none` | blocking | 0 张图 | 至少 1 张 |
| `images.too_many` | blocking | > 9 张 | 删到 9 张内 |
| `images.unreadable` | blocking | 文件不存在 / 空 / 格式不支持 | 重新选图 |
| `cat.unresolved` | blocking | 分类五个字段缺任一，或推荐失败且用户没指定 | 重试推荐或手选 |
| `delivery.post_missing` | blocking | 一口价但没填运费 / 运费超 1000 | 填运费 |
| `location.invalid` | blocking | gps 不是「纬度,经度」或超范围 | 重新选所在地 |
| `capability.unknown` | blocking | `preget` 未成功，账号发布能力未知 | 重试检测 |
| `trade.floor_missing` | warning | 该商品没设议价底线 | 设底线（不拦，但 AI 会直接降价） |
| `service.unbound` | warning | 没绑客服 | 绑客服（不拦，但没人回复买家） |
| `card.none` | warning | 没配卡券 | 配卡券（不拦，但下单发不出货） |

> **`warning` 的三条不拦**是有意的：用户可能就想先发上去再配。但面板上必须**红黄分明**，且发布按钮上写清楚「还有 2 项未配置，仍要发布？」。

**分类不静默兜底**：`cat.unresolved` 是 blocking。FishAgent 在推荐失败时静默落到硬编码的「电子资料」类目，是所有坑里最隐蔽的一个。

### 2.5 逐字段核对后的设计修正

详细证据见 [字段对照表](2026-12-11-xianyu-product-field-matrix.md)。改到本文的地方：

| 原设计 | 改成 | 影响 |
|---|---|---|
| 标题 ≤ 30 | 权威上限取 `prepost.check`，取不到才退 30 | 表单页「12/30」改成「12/上限」，上限动态 |
| 描述 ≤ 1500 | 发布 1500 / **编辑 5000** | 编辑页不能复用发布页的字数常量 |
| 分类 4 个字段 | 5 个 + `itemLabelExtList` 动态属性 | `item_drafts` 补 `leaf_id`、`attributes_json` |
| 无库存字段 | 发布固定 `quantity: "1"`；**编辑原样回传（允许 0）** | 编辑载荷必须带快照 |
| 4 种运费方式 | 5 种（多「运费模板」）+ 独立「支持自提」开关 | 编辑时未改则整块回传快照，否则丢真实模板 ID |
| 无服务承诺 | `userRightsProtocols` 三项 | 发布全关；编辑回传快照 |
| 无服务费显示 | 发布页显示「服务费 / 到手价」 | 费率取 `preget.commissionConfig.percent` |
| 状态 `published` | `submitted → pending_online → online / offline` | 见 §2.6 |
| 「不支持上架」 | 「本期不提供上架，给跳转出口」 | 表述修正 |

另外三处**代码级已确认的错误**（与平台抓包不符，P3 阶段一并修）：

1. `worker.py` 的 `无需邮寄` 映射发的是 `supportFreight: true` + `templateId: "0"`；抓包里是 `supportFreight: false`，无 `templateId`。
2. `worker.py` 的 `gps` 拼成 `经度,纬度`；平台要 **`纬度,经度`**。
3. `worker.py` 的 `itemTextDTO.titleDescSeparate` 写死 `true`；编辑时必须按 `editDetail` 返回的快照决定。

### 2.6 状态机修正：把平台三态映射进来

```
本地草稿 draft
   │ 预检通过，发布
   ▼
提交中 publishing
   ├─ 明确失败 ────────────────▶ failed（可重试）
   ├─ 结果未知 ────────────────▶ unknown（禁止自动重试）
   └─ 平台返回 itemId ─────────▶ submitted（已提交，待审核）
                                     │ 同步平台状态
                                     ├─ 审核中 ──────────────▶ pending_online（待上线）
                                     ├─ itemStatus = "0" ────▶ online（在售）
                                     └─ itemStatus = "1" ────▶ offline（已下架）
```

> **`published` 这个词不够准确**：「发出去」和「在卖」是两件事，中间隔着平台审核。
> 平台「我发布的待上线」弹窗就是第三态的证据。

---

## 3. 数据层改动

### 3.1 `item_drafts` 补列（全部 `ensureColumn`，不动已有数据）

```sql
ALTER TABLE item_drafts ADD COLUMN spec_json        TEXT NOT NULL DEFAULT '[]';  -- 分类推荐返回的规格选项
ALTER TABLE item_drafts ADD COLUMN cat_confidence   REAL;                        -- 推荐置信度（可空）
ALTER TABLE item_drafts ADD COLUMN leaf_id          TEXT NOT NULL DEFAULT '';    -- itemCatDTO.leafId（对齐平台五字段）
ALTER TABLE item_drafts ADD COLUMN attributes_json  TEXT NOT NULL DEFAULT '[]';  -- itemLabelExtList 里的动态类目属性
ALTER TABLE item_drafts ADD COLUMN quantity         INTEGER NOT NULL DEFAULT 1;  -- 顶层 quantity，编辑允许 0
ALTER TABLE item_drafts ADD COLUMN post_fee_json    TEXT NOT NULL DEFAULT '{}';  -- itemPostFeeDTO 原始快照（编辑复用）
ALTER TABLE item_drafts ADD COLUMN addr_json        TEXT NOT NULL DEFAULT '{}';  -- itemAddrDTO 原始快照（编辑复用）
ALTER TABLE item_drafts ADD COLUMN rights_json      TEXT NOT NULL DEFAULT '[]';  -- userRightsProtocols 原始快照
ALTER TABLE item_drafts ADD COLUMN redirect_url     TEXT NOT NULL DEFAULT '';    -- 发布返回的商品链接
ALTER TABLE item_drafts ADD COLUMN attempts         INTEGER NOT NULL DEFAULT 0;  -- 发布尝试次数
ALTER TABLE item_drafts ADD COLUMN last_attempt_at  TEXT NOT NULL DEFAULT '';
ALTER TABLE item_drafts ADD COLUMN published_at     TEXT NOT NULL DEFAULT '';
ALTER TABLE item_drafts ADD COLUMN draft_key        TEXT NOT NULL DEFAULT '';    -- 幂等键，建草稿时生成
```

> `post_fee_json` / `addr_json` / `rights_json` 三列是**编辑场景的必需品**，不是可选优化：
> 没有它们，编辑一次就会把卖家在 App 里配的运费模板、精确坐标、服务承诺全部冲掉。

已有 17 列全部复用，不新建表。

### 3.2 新增表：`item_detail_cache`（复用 `order_detail_cache` 模式）

```sql
CREATE TABLE IF NOT EXISTS item_detail_cache (
  item_id    TEXT PRIMARY KEY,
  account_id TEXT NOT NULL DEFAULT '',
  payload    TEXT NOT NULL DEFAULT '{}',   -- cli.itemDetail() 归一化后的摘要
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
```

只存**归一化后的摘要**（标题/价/状态/库存/浏览/想要/分类/图），**不存原始 raw**——原始报文里有卖家 ID、GPS，没必要留。

### 3.3 `items` 补列

```sql
ALTER TABLE items ADD COLUMN version INTEGER NOT NULL DEFAULT 1;   -- 乐观锁
```

所有 `updateItem` 走 `WHERE ... AND version = ?`，`changes===0` 抛 `VERSION_CONFLICT`。解决「面板改着、Agent 同时在改」的互相覆盖。

### 3.4 Store 新方法（`lib/db.js`）

```js
// ---- 草稿 ----
saveDraft(fields)                          // INSERT 或 UPDATE，返回 id
getDraft(id)
listDrafts({ accountId, status, limit })
claimDraft(id)                             // CAS → boolean
markDraftPublishing(id)                    // 同上，语义化别名
markDraftPublished(id, { itemId, redirectUrl })
markDraftFailed(id, { code, message })
markDraftUnknown(id, { code, message })
archiveDraft(id)
deleteDraft(id)
saveDraftReceipts(id, receipts)            // 图片上传回执数组，支持断点续传

// ---- 商品 ----
updateItem({ itemId, accountId, patch, expectVersion })   // 唯一写入口
linkItemDetail({ itemId, accountId, payload })            // 平台快照入库
getItemDetail(itemId)
pruneOrphanItems(accountId)                // 返回孤儿商品（本地有、平台没）
```

### 3.5 `setItem` 的去向

`setItem` **保留**（`quickSetup`、`importBundle`、内部调用还在用），但：

- 面板与 AI 工具**一律改走 `updateItem`**；
- `setItemFloor` **删除**（合并进 `updateItem`）；
- `setItemNetdisk` **删除**（合并进 `updateItem`）；
- `setItemService` **保留为薄封装**（`updateItem({ serviceId })`），因为它在 `link.js` / `quickSetup` 里被直接调用。

---

## 4. RPC 接口改动（`index.js`）

### 4.1 新增

| op | 入参 | 出参 | 说明 |
|---|---|---|---|
| `products` | `{ limit }` | `{ items: Merged[], counts: {...} }` | **合并视图**：平台在售 + 本地配置 + 草稿 + 健康度 |
| `productDetail` | `{ itemId, refresh }` | `{ item, platform, config, health, drafts }` | 详情页一次拿全 |
| `updateItem` | `{ itemId, patch, expectVersion }` | `{ ok, version }` | 唯一的商品配置写入口 |
| `draftSave` | `{ id?, fields }` | `{ id, status }` | 存草稿 |
| `draftList` | `{ status?, limit? }` | `Draft[]` | 草稿列表 |
| `draftPreflight` | `{ id }` | `PreflightResult` | 发布预检（只读） |
| `draftPublish` | `{ id, confirmWarnings? }` | `{ ok, itemId, status, blocking? }` | 真发布 |
| `draftArchive` | `{ id }` | `{ ok }` | 归档 |
| `draftDelete` | `{ id }` | `{ ok }` | 删草稿（仅非 published） |
| `categoryRecommend` | `{ title, images }` | `{ cat_id, cat_name, channel_cat_id, tb_cat_id, confidence }` | 不发布也能问分类 |
| `mediaUpload` | `{ paths }` | `{ receipts: [...] }` | 只上传不发布，回执可复用 |
| `itemUpdate` | `{ itemId, patch }` | `{ ok, changed }` | **改平台在售价/标题/描述/图** |
| `itemDelist` | `{ itemId }` | `{ ok }` | **下架** |
| `itemPolish` | `{ itemId }` | `{ ok, message }` | **擦亮** |

### 4.2 保留但降级为内部

| op | 处理 |
|---|---|
| `setItem` | 保留，面板不再调用 |
| `setItemFloor` | **删除**，调用方改为 `updateItem` |
| `setItemNetdisk` | **删除**，调用方改为 `updateItem` |
| `shopItems` | 保留（卡券/网盘页还在用商品下拉） |
| `itemDetail` | 保留，但**走后走缓存**（同 `orderDetail` 模式） |
| `precheck` | 保留（批量健康检查），单商品预检并入 `productDetail.health` |
| `quickSetup` | 保留，内部改调 `updateItem` |

---

## 5. 平台写操作实现（`cli.js` + `worker.py`）

### 5.1 worker 新命令

⚠️ **`COMMANDS` 在 `publish` 定义之前就引用它**（靠 lambda 延迟求值）。新增命令必须同样用 lambda，且函数定义可放文件末尾。

```python
COMMANDS = {
    # ... 现有 ...
    "item-edit-detail": lambda a: item_edit_detail(a["itemId"]),
    "item-update": lambda a: item_update(
        a["itemId"],
        price=a.get("price"),
        title=a.get("title"),
        desc=a.get("desc"),
        images=a.get("images"),
    ),
    "item-delete": lambda a: item_delete(a["itemId"]),
    "item-polish": lambda a: item_polish(a["itemId"]),
    "media-upload": lambda a: media_upload(a["path"]),
    "category-recommend": lambda a: category_recommend(
        a["title"], a.get("imagesJson", "[]"),
    ),
}
```

### 5.2 每个命令的实现要点

**`item_update`** — 必须**先拦已下架**（否则会静默重新上架）：

```python
def item_update(item_id, *, price=None, title=None, desc=None, images=None):
    from goofish_cli.commands.item.update import update as cli_update
    from goofish_cli.core.mtop import call
    from goofish_cli.core import Session

    # 闸门：editDetail 原样回传不能保留上下架状态。
    detail = call(Session.load(), api="mtop.idle.pc.idleitem.editDetail",
                  data={"itemId": str(item_id)}, version="1.0")
    status = str((detail.get("data") or {}).get("itemStatus") or "").strip()
    if status != "0":
        raise ValueError(f"商品不是在售状态（itemStatus={status or '缺失'}），"
                         "编辑会把它重新上架；请先上架或在 App 内修改")

    return cli_update(item_id, price=price, title=title, desc=desc, images=images)
```

**`item_delete` / `item_polish`** — 直接包 `goofish_cli.commands.item.delete.delete` / `.polish.polish`。

**`media_upload`** — 只调 `goofish_cli.commands.media.upload.upload(path)`，返回 `{url, width, height}`。

**`category_recommend`** — 只调 `goofish_cli.commands.category.recommend.recommend(title, images_json)`。

### 5.3 `cli.js` 对应方法

```js
itemEditDetail: (itemId) => run('item-edit-detail', { itemId }),
itemUpdate: ({ itemId, price, title, desc, images }) =>
  run('item-update', { itemId, price, title, desc, images }),
itemDelete: (itemId) => run('item-delete', { itemId }),
itemPolish: (itemId) => run('item-polish', { itemId }),
mediaUpload: (path) => run('media-upload', { path }),
categoryRecommend: ({ title, imagesJson }) => run('category-recommend', { title, imagesJson }),
```

**风险提示**：`item update` / `item delete` / `item polish` 三者都是**写操作**，会消耗平台的写配额、可能触发风控。面板上必须有**确认弹层**，显示「将要改什么：价格 1999 → 1899」，与 FishAgent 的 `would_overwrite` 同思路。`worker.py` 已有的 `write_operation(session, "item.write")` 限流护栏自动生效。

---

## 6. 面板信息架构

### 6.1 标签调整

```
聊天 · 订单 · 卡券 · 商品 · 客服 · 网盘 · 通知 · 待人工 · 发货记录
                              ↑
                        这一页整体重做
```

### 6.2 商品页（`ProductsTab`）

```
┌─────────────────────────────────────────────────────────────┐
│ [全部 32] [在售 28] [有风险 4] [已下架 3] [草稿 2] [发布失败 1] │  ← 状态 chip
│ 🔍 搜索标题/ID                          [同步平台] [+ 发布新商品]│
├─────────────────────────────────────────────────────────────┤
│  ┌────┬─────────────────────────┬────────┬────────┬───────┐ │
│  │ 图 │ 标题                     │ 价格   │ 平台   │ 健康  │ │
│  ├────┼─────────────────────────┼────────┼────────┼───────┤ │
│  │ ▣  │ weflow 聊天记录导出      │ ¥1.99  │ 在售   │ 🟡 2  │ │  ← 点行 → 详情
│  │    │ 浏览 1.2k · 想要 34       │        │        │       │ │
│  ├────┼─────────────────────────┼────────┼────────┼───────┤ │
│  │ ▣  │ DeepSeek 表情包           │ ¥9.90  │ 在售   │ 🟢    │ │
│  ├────┼─────────────────────────┼────────┼────────┼───────┤ │
│  │ ▤  │ （草稿）新款素材包        │ ¥15.00 │ 未发布 │ ⚪    │ │  ← 草稿行，点开有「发布」
│  └────┴─────────────────────────┴────────┴────────┴───────┘ │
│                                            ‹ 1 2 3 ›  共 32  │
└─────────────────────────────────────────────────────────────┘
```

**健康度徽标**：

- 🟢 三项齐全（客服 / 底线 / 卡券）
- 🟡 缺 1–2 项，点开看缺什么
- 🔴 关键缺失（没卡券 = 下单发不出货）
- ⚪ 草稿 / 已下架（不评估）

> `precheckItem` 已经算好这些，直接接进 `products` op 即可。

### 6.3 商品详情页（`ProductDetailDialog`，重写）

四段式，一段一个职责：

```
┌───────────────────────────────────────────────────────────────┐
│ 商品详情 · weflow 聊天记录导出            [打开闲鱼] [关闭]     │
├───────────────────────────────────────────────────────────────┤
│ ① 平台数据（只读，来自 item_detail_cache）                      │
│   ┌─────┐  ¥1.99  在售 · 电子资料                              │
│   │ 图  │  浏览 1200 · 想要 34 · 库存 99                        │
│   └─────┘  2026-12-11 更新                                    │
│   [改价格 ¥__] [改标题] [下架] [擦亮] [刷新平台数据]             │
├───────────────────────────────────────────────────────────────┤
│ ② 本地配置（可编辑，一个「保存」全提交）                         │
│   绑定客服  [下拉：闲鱼客服·主号 ▾]                             │
│   议价底线  [ ¥ 1.80 ] 最大让价 [ ¥ 0.19 ]                     │
│   AI 开关   [✓] 自动回复                                        │
│   关联技能  [xianyu-customer-service] [quarkclouddrive] ...     │
│   商品资料  ┌────────────────────────────────────────────┐     │
│            │ 这是 AI 客服回答买家问题的核心资料……          │     │
│            └────────────────────────────────────────────┘     │
│                                        [保存配置]              │
├───────────────────────────────────────────────────────────────┤
│ ③ 健康检查（precheckItem，实时）                                │
│   🟢 有可用卡券：剩 12 条                                       │
│   🟢 已绑客服：闲鱼客服·主号                                     │
│   🔴 没设议价底线 → AI 会直接按买家说的价降                     │
│   ⚪ 未配网盘来源（纯卡券商品不需要）                            │
│                                        [一键修复缺失项]         │
├───────────────────────────────────────────────────────────────┤
│ ④ 关联（卡券 / 网盘 / 订单）                                    │
│   卡券 3 张 · 网盘来源 1 条 · 关联订单 12 笔                    │
│   [去卡券页] [去网盘页] [看订单]                                │
└───────────────────────────────────────────────────────────────┘
```

**「一键修复缺失项」** 做的事很有限——只做**能确定的事**：

- 缺底线 → 把焦点移到底线输入框（不替用户填数字）
- 缺客服 → 若存在启用中的客服，绑定第一个（**弹确认**）
- 缺卡券 → 跳到卡券页并把商品预选好（**不替用户编内容**）

> 绝不自动编造卡券内容或价格。这条是有意的。

### 6.4 发布页（`PublishDialog`，全新）

```
┌───────────────────────────────────────────────────────────────┐
│ 发布新商品                                    草稿 · 自动保存   │
├───────────────────────────────────────────────────────────────┤
│ 标题   ┌──────────────────────────────────────┐  12/30        │
│        │ weflow 聊天记录导出                    │              │
│        └──────────────────────────────────────┘              │
│ 图片   ┌────┬────┬────┬────┐                                  │
│        │ 1  │ 2  │ +  │    │  最多 9 张，第一张是首图          │
│        └────┴────┴────┴────┘                                  │
│ 描述   ┌──────────────────────────────────────┐               │
│        │                                       │  0/1500      │
│        └──────────────────────────────────────┘               │
│ 分类   [自动识别 ▾]  电子资料 › 虚拟资源 (0.94) [换]           │
│        类目属性：成色[全新▾] 品牌[选填        ]                │
│        出版国家/地区[ 选填 ▾]  ← 虚拟类目才有                  │
│ 价格   ¥[ 1.99 ]   原价 ¥[ 2.99 ]                              │
│        预估服务费 0.6% ¥0.01 · 预估到手价 ¥1.98                │
│ 发货   (•)无需邮寄 ( )包邮 ( )一口价 ¥[   ] ( )按距离 ( )运费模板│
│        支持自提 [ ]      ← 独立开关，和运费方式并列             │
│ 所在地 [📍 青龙湖小学 ›]                                        │
├───────────────────────────────────────────────────────────────┤
│ 预检                                                          │
│   🔴 描述不能为空                                             │
│   🟡 这个商品还没绑客服，发布后没人回复买家                     │
│   🟡 还没设议价底线，AI 会直接降价                              │
├───────────────────────────────────────────────────────────────┤
│  [存草稿]                                    [发布]（2 项未配置）│
└───────────────────────────────────────────────────────────────┘
```

**与平台真实表单的对应关系**（`publish-probe/form-inspect/form-full.png`）：

| 平台表单 | 我们的位置 | 差异 |
|---|---|---|
| 宝贝图片 \* | 图片 | 一致 |
| 宝贝描述 \* + `0/1500` 计数 | 描述 | 一致；编辑页放宽到 5000 |
| 分类 \* + 出版国家/地区 | 分类 + 属性 + 出版地区 | **原设计漏了后两个** |
| 价格 \* / 原价 / 服务费与到手价 | 价格 | **原设计漏了服务费显示** |
| 包邮 / 按距离 / 一口价 / 无需邮寄 + 支持自提 | 发货 | **原设计漏了支持自提和第 5 种运费模板** |
| 宝贝所在地 | 所在地 | 一致 |
| —（平台无标题） | 标题 | **我们多出来的**，见对照表 C2 |

**交互要点：**

1. **自动存草稿**：任何字段改动 800ms 防抖后 `draftSave`。关掉面板再回来草稿还在。
2. **分类识别是显式动作**：点「自动识别」才调 `categoryRecommend`。**不要**像 FishAgent 那样每打一个字就重传图片（它改成 450ms 防抖每改一次标题就重传 9 张图到 CDN，垃圾图堆着不清理）。
3. **图片先本地上传，回执存 `image_receipts`**：重试时按 `local_name + size + mtime` 比对，已传的跳过。这是 FishAgent 扔掉、我们该留下的东西。
4. **预检随字段实时刷新**（纯函数，无网络），发布按钮上直接显示 `(N 项未配置)`。
5. **发布前二次确认**：弹窗列出「将要发生什么」（标题/价/图数/分类），与 FishAgent 的 `would_overwrite` 同思路。

### 6.5 发布中/结果

发布是**长操作**（上传图 → 推荐分类 → 提交）。UI 上：

```
发布中…
  ✓ 上传图片 3/3
  ✓ 识别分类：电子资料
  ⏳ 提交发布…
[取消]（只是关弹窗，请求仍在后台跑，回草稿列表能看到状态）
```

**结果三态必须区分清楚：**

| 结果 | 草稿状态 | 提示 |
|---|---|---|
| 成功 | `published` | 「已发布 · 打开闲鱼」 |
| 明确失败 | `failed` | 「发布失败：<原因>」+「重试」 |
| **结果未知** | `unknown` | 「**结果未知**：请求超时，可能已经发出去了。请到闲鱼 App 确认后再动手——**不要直接重试**」+「标记为已发布」/「标记为失败」 |

第三态是这次重构**最值得做的一处**。FishAgent 和当前代码都只有前两态，超时会让用户要么重复发布、要么永远不知道发没发出去。

---

## 7. AI 工具改动（`lib/tools.js`）

| 工具 | 改动 |
|---|---|
| `xianyu_draft_item` | **真落库**，返回 `{ id, status: 'draft' }`，不再返回假对象 |
| `xianyu_publish_item` | 增加可选 `draftId`：给了就按草稿发布（走预检 + 幂等）；不给则保持现有「直接发」但**先跑预检** |
| 新增 `xianyu_preflight_draft` | `{ draftId }` → 预检结果，让模型能先说「还差什么」再问用户 |
| 新增 `xianyu_update_item_config` | `{ itemId, ...patch }` → 走 `updateItem` |

> **`xianyu_publish_item` 保持在写工具目录（`tool-policy.js` 的 `WRITE_TOOLS`），默认不注入客服 Agent。** 这条不变。

---

## 8. 迁移与兼容

### 8.1 存量数据

- `items` 已有行：`version` 补为 1，无需其它处理。
- `item_drafts` 空表：直接补列。
- `item_detail_cache` 新建表。
- **不清理孤儿商品**（本地有、平台没有），只在新列表里标为「⚠ 平台上已找不到」，给「删除本地记录」按钮。

### 8.2 接口兼容

- `setItem` / `setItemService` / `shopItems` / `itemDetail` / `precheck` / `quickSetup` **全部保留**，行为不变。
- `setItemFloor` / `setItemNetdisk` 删除——**面板是唯一调用方**，同时改掉即可。
- `xianyu_draft_item` 返回值从 `{ok, draft}` 变成 `{ok, id, status}`——旧调用方如果只看 `ok` 不受影响。

### 8.3 与 `dsh-vyra-xianyu-hunter` 的契约

猎手的 `CONTRACT.md` 声明「`draft` 字段严格对齐发货插件 `item_drafts`」，并且 UI 里写着「拿到即可建草稿」。新实现下：

- `item_drafts` 的字段名保持不变（猎手对齐的是这 17 个列）；
- 新增列对猎手是**增量**，不影响它的映射；
- 猎手侧可后续加一个「把方案存成草稿」按钮，调 `draftSave`。**本次不做**。

---

## 9. 实施顺序

六步，每步独立可验证、可回滚。

| 步骤 | 内容 | 产出 | 验证 |
|---|---|---|---|
| **P1** | 数据层：`item_drafts` 补列、`item_detail_cache`、`items.version`、7 个 store 方法 | `lib/db.js` | `test/drafts-store.test.mjs`：CAS 抢锁、状态流转、幂等、版本冲突 |
| **P2** | 纯函数：`lib/preflight.js`（预检规则表）、`lib/draft.js`(状态机常量、`uniqueCode` 生成) | 2 个新文件 | `test/preflight.test.mjs`：14 条规则逐条 |
| **P3** | 平台写操作：`worker.py` 6 个命令 + `cli.js` 6 个方法 | `vendor/worker.py`、`lib/cli.js` | `test/cli-surface.test.mjs` 扩表；`worker.py` py_compile |
| **P4** | RPC：`products` / `productDetail` / `updateItem` / `draftSave` / `draftList` / `draftPreflight` / `draftPublish` / `draftArchive` / `draftDelete` / `categoryRecommend` / `mediaUpload` / `itemUpdate` / `itemDelist` / `itemPolish` | `index.js` | `test/products-merge.test.mjs`：合并视图、孤儿识别、健康度 |
| **P5** | 面板：重写 `ItemsTab` → `ProductsTab`，新增 `ProductDetailDialog`、`PublishDialog` | `client.js` | `test/render-smoke.mjs` 新增 3 个场景 |
| **P6** | 工具：`xianyu_draft_item` 落库、`xianyu_preflight_draft`、`xianyu_update_item_config` | `lib/tools.js` | `test/tools-check.mjs` 扩表 |

### 每步的「完成」定义

- `node --test "test/*.test.mjs"` 全绿（当前基线 261）
- `node test/render-smoke.mjs` 全绿（当前基线 16）
- `node --check client.js`、`node --check index.js`
- `python -m py_compile vendor/worker.py`（P3）

---

## 10. 明确不做

| 不做 | 原因 |
|---|---|
| 批量发布 / 批量改价 / 批量下架 | 平台写操作有风控配额，批量最容易触发。等单条稳定了再说 |
| 多租户 / 权限 | 单机单用户插件，零收益 |
| 商品 SKU / 多维规格 / 商品视频 | 都是**鱼小铺专属能力**（`preget.supportSkuOrInventory`）。虚拟商品用「规格值」做卡券匹配就够了。接口先留能力判断位 |
| 素材库 / AI 铺货 / 定时发布 / 自动擦亮 | 产品方向不同，且都是批量写操作 |
| 主图 AI 生成 / 文案润色 | 与本次目标无关，`vyra-media-studio` 已有能力 |
| **上架**（已下架 → 在售） | ⚠️ 不是「平台不支持」：平台支持（`itemStatus` 1→0），只是内嵌的 `goofish-cli 0.8.0` 没有封装这条命令。本期给一个「去闲鱼操作」的出口 |
| 猎手侧「存成草稿」按钮 | 接口先留好（`draftSave`），跨插件联调另开一轮 |

> **不做 ≠ 不告诉用户**。凡是本期不提供的平台能力（上架 / SKU / 视频），面板上要给**明确的解释和出口**，而不是静默消失。

---

## 11. 附：现状接口对照表

| 现有 op | 行号 | 新归属 |
|---|---|---|
| `itemLinks` | `index.js:1895` | 并入 `products` |
| `setItem` | `index.js:1897` | 降级为内部，面板改 `updateItem` |
| `shopItems` | `index.js:2093` | 保留（卡券/网盘下拉用） |
| `itemDetail` | `index.js:2144` | 保留 + 加缓存 |
| `setItemService` | `index.js:2243` | 薄封装 → `updateItem` |
| `setItemFloor` | `index.js:2302` | **删除** → `updateItem` |
| `precheck` | `index.js:2321` | 保留（批量），单商品进 `productDetail.health` |
| `quickSetup` | `index.js:2367` | 保留，内部改调 `updateItem` |
| `setCardSource` | `index.js:2524` | 保留 |
| `setItemNetdisk` | `index.js:2573` | **删除** → `updateItem` |
| `ItemsTab` | `client.js:514` | **重写** → `ProductsTab` |
| `ItemDetailDialog` | `client.js:639` | **重写** → `ProductDetailDialog` |
| `BindServiceDialog` | `client.js:1158` | 并入详情页 ② 段 |
| `xianyu_draft_item` | `tools.js:389` | 真落库 |
| `xianyu_publish_item` | `tools.js:350` | 加 `draftId` + 前置预检 |
