# 闲鱼商品 发布 / 编辑 字段对照表

> 2026-12-11 · 配套 [重构设计](2026-12-11-xianyu-product-management-design.md) 与 [交互原型](xianyu-product-prototype.html)
> **目的**：把「参考项目做了什么」「闲鱼平台真实要什么」「我原来的设计对不对」三件事对齐，逐字段核对，不留遗漏、不留不合理。

---

## 0. 结论先行

逐字段核对后，我原来的设计有 **9 处需要修正**，其中 3 处是会直接导致发布失败或发错的硬错误：

| # | 量级 | 我原来写的 | 应该是 |
|---|---|---|---|
| A1 | 🔴 硬错误 | 标题「≤ 30 字」 | **30 字只是无歧义时的自保护**；权威上限由 `prepost.check` → `platformCategoryAttributeDTO.maxTextLength` 给出。参考项目用 30 且**没有**做这个校验接口 |
| A2 | 🔴 硬错误 | 描述「≤ 1500 字」 | 普通卖家 1500；**鱼小铺商品编辑要放宽到 5000**（平台已有描述可能超 1500，沿用 1500 会卡住无法保存） |
| A3 | 🔴 硬错误 | 图片「1–9 张」够用 | 真实发布**没有张数下限**；上限 9 来自参考项目的前端硬编码。要用 `preget.supportSkuOrInventory` 判账号能力 |
| B1 | 🟠 缺失 | 没有库存字段 | 单规格商品的 `quantity` 要提交（0 合法：售罄商品就是 0，改成 1 会重新放量） |
| B2 | 🟠 缺失 | 「支持自提」开关 | 独立于四种运费方式的 `onlyTakeSelf` |
| B3 | 🟠 缺失 | 只认 4 种运费方式 | 支付能力允许时还有第 5 种「运费模板」，且**编辑时不能重建 `itemPostFeeDTO`**（会丢真实模板 ID） |
| B4 | 🟠 缺失 | 分类只是一个 ID | 真实要 5 个字段：`catId`/`catName`/`channelCatId`/`channelCatName`/`tbCatId`，另加 `itemLabelExtList` 分类卡和**类目动态属性** |
| B5 | 🟠 缺失 | 没有服务承诺 | `userRightsProtocols` 三项：48 小时发货 / 24 小时发货 / 不符包退 |
| C1 | 🟡 说错 | 「不支持上架」 | cli 无上架命令，但**平台支持**（`itemStatus` 0=在售 1=已下架）。应表述为「本插件不提供，给出口」 |

另外有 **6 处行为设计要改**，见 §6。

---

## 1. 参照的三个来源

| 来源 | 性质 | 对本表的贡献 |
|---|---|---|
| **闲鱼平台真实表单**（`publish-probe/` 截图 + 抓包） | 权威 | 字段全集、必填星号、字数上限、服务费提示 |
| **`xianyu-auto-reply`** | 参考实现 | 已验证的 MTOP 载荷映射、编辑快照复用、类目属性、SKU/视频、账号能力 |
| **FishAgent** | 参考实现 | 编辑 `editDetail` 回写的完整性、乐观锁、知识库 |
| **`goofish-cli 0.8.0`**（我们内嵌） | 可直接调用 | `item publish` / `item update` / `item delete` / `item polish` / `media upload` / `category recommend` |

> **优先级**：平台真实表单 > auto-reply（它照着抓包写的）> FishAgent（它是猜的，多处和平台不一致）。

---

## 2. 发布表单字段逐项对照

平台真实表单（`publish-probe/form-inspect/form-full.png`，必填项带红 `*`）：

```
封闭置
├─ 基础信息
│   宝贝图片 *        ← [+ 添加首图]
│   宝贝描述 *        ← contenteditable，右下角 0/1500
│   分类 *      出版国家/地区   ← 分类是下拉；虚拟类目会多一个「出版国家/地区」字段
├─ 价格
│   价格 * ¥[ 0.00 ]   原价 ¥[ 0.00 ]
│   预估服务费 ⓘ = 成交额（含运费）×0.6%     ← 填完价格后变「预估基础软件服务费 0.6% ¥0.01 / 预估到手价 ¥0.98」
├─ 发货设置
│   ⦿包邮 ○按距离计费 ○一口价 ○无需邮寄     支持自提 [开关]
│   宝贝所在地 [📍青龙湖小学 ›]
└──────────── [ 发布 ] ────────────
```

**注意：平台没有单独的「标题」字段。** 网页端标题由描述首行推出（`titleDescSeparate: false`）；我们用接口发布时自己带 `itemTextDTO.title`（`titleDescSeparate: true`），所以标题是**我们多出来**的字段——这既是便利也是风险（见 C2）。

### 2.1 完整字段表

| # | 平台字段 | 必填 | 权威上限 | 我们怎么落 | 参考实现 | 状态 |
|---|---|---|---|---|---|---|
| 1 | **宝贝标题**（接口 `itemTextDTO.title`） | 是 | 无硬编码；建议 ≤ 30，**权威值取 `prepost.check` 的 `maxTextLength`** | `item_drafts.title` | FishAgent 60（仅前端）、auto-reply 30 | ⚠️ A1 |
| 2 | **宝贝描述**（`itemTextDTO.desc`） | 是 | 发布 1500 / 编辑 5000 | `item_drafts.desc` | FishAgent 2000、auto-reply 1500（编辑 5000） | ⚠️ A2 |
| 3 | **宝贝图片**（`imageInfoDOList`） | 是（至少 1） | 9 张（抓包 + 两个参考实现一致） | `item_drafts.images` + `image_receipts` | 09 张 | ⚠️ A3 |
| 4 | **分类**（`itemCatDTO`） | 是 | — | 5 个字段都要 | 只存 3 个（漏 `catName` 之外的路径） | ⚠️ B4 |
| 5 | **类目属性卡**（`itemLabelExtList`） | 条件 | — | 分类卡 + 动态属性 | 两个都有 | ⚠️ B4 |
| 6 | **价格**（`itemPriceDTO.priceInCent`） | 是 | > 0（面议走 `defaultPrice: true`） | `item_drafts.price` | 一致 | ✅ |
| 7 | **原价**（`itemPriceDTO.origPriceInCent`） | 否 | > 0 | `item_drafts.original_price` | 一致 | ✅ 但需补校验（C3） |
| 8 | **库存**（顶层 `quantity`） | 否（默认 1） | 0–999999 | **缺** | auto-reply 有，FishAgent 无 | ⚠️ B1 |
| 9 | **发货方式**（`itemPostFeeDTO`） | 是 | 4 或 5 种 | `item_drafts.delivery` | 一致 | ⚠️ B3 |
| 10 | **邮费**（`postPriceInCent`） | 一口价必填 | 0–1000 元 | `item_drafts.post_price` | 一致 | ✅ |
| 11 | **支持自提**（`onlyTakeSelf`） | 否 | 布尔 | **缺** | auto-reply 有，FishAgent 无 | ⚠️ B2 |
| 12 | **宝贝所在地**（`itemAddrDTO`） | 是（不填用默认） | — | `item_drafts.location_json` | 两边都有，字段名都叫 gps=lat,lng | ✅ 但需补校验（C4） |
| 13 | **服务承诺**（`userRightsProtocols`） | 否 | 3 项 | **缺** | auto-reply 有，FishAgent 只发 1 项 | ⚠️ B5 |
| 14 | **出版国家/地区** | 条件 | — | **缺** | 两边都没有 | 🆕 D1 |
| 15 | **商品视频**（最多 3） | 否 | 3 | 不做 | auto-reply 有（仅鱼小铺） | 🆕 D2 |
| 16 | **多规格 / SKU** | 否 | 2 种规格、200 行 | 不做 | auto-reply 有（仅鱼小铺） | 🆕 D2 |

---

## 3. 九个必须修正的点

### A1 · 标题长度：30 是自保护，权威值来自 prepublish

- 参考实现：FishAgent 前端 `maxLength={60}` + 后端 200；auto-reply 前端 30。
- **平台真实表单根本没有标题字段**，所以没有任何一个参考实现真正拿到过「标题上限」这个数。
- 我们内嵌的 `goofish-cli` 硬编码 30，并在注释里写明**不做静默截断**（超了直接报错）。
- 平台自己有一个发布前置校验接口，抓包里核实存在：

```
mtop.idle.pc.idleitem.prepublish.check   ← 返回 {"limited": false}
mtop.idle.pc.idleitem.preget             ← 返回 supportSkuOrInventory / commissionConfig / violationInfo
```

> ⚠️ 严格讲：抓包里 `prepublish.check` 的响应**只出现了 `limited`**，`maxTextLength` 是**推断的自检口径，本轮未验证**。落地时按「能读到就用、读不到就用 30」处理，不要当成已验证事实。

**修正**：`titleLength` 上限 = `prepost.check.platformCategoryAttributeDTO.maxTextLength`，读不到时退回 30；超限**不截断**，报错并给出当前字数。

### A2 · 描述长度：编辑必须放宽到 5000

auto-reply 的注释写得很明白：

> 编辑是全量覆盖：平台已有描述可能超过发布表单的 1500 字限制，若沿用更严的上限，未改描述的商品会被本地校验直接卡住而无法保存

**修正**：`desc` 上限 —— 发布 1500 / 编辑现有商品 5000。这是**两个不同的校验路径**，不能共用一个常量。

### A3 · 图片：9 张上限确定，下限 1 是自定的

- 抓包 `imageInfoDOList` 上限 9（三个来源一致）→ 采纳。
- 参考实现都强制 ≥ 1 张（正是平台表单的「宝贝图片 \*」）。
- 但我们走 `mtop` 接口，不是网页表单，**接口本身没有强校验下限**——1 张是业务自定的。
- **不要引入视频**（那是鱼小铺专属，普通卖家不支持）。

**修正**：图片 1–9 张，明确标注「下限 1 是本插件规则，不是平台硬限制」。

### B1 · 库存 `quantity`

- FishAgent：无。
- auto-reply：有，且**明确允许 0**，注释：「平台售罄商品的 quantity 就是 0，擅自改成 1 会把商品重新放量」。
- 平台真实表单：**没有库存输入框**（单件制）。抓包 `"quantity": "1"`。

**修正**：发布时固定 `quantity: "1"` 且界面不显示库存字段（和平台表单一致）；**编辑时**必须原样回传平台快照的 `quantity`，允许 0，绝不擅自改成 1。

### B2 · 支持自提 `onlyTakeSelf`

平台表单里它是**独立开关**，和四种运费方式是并列的两组。参考实现两种映射：

| 实现 | `none`（无需邮寄）时 |
|---|---|
| **auto-reply** | `supportFreight: false, onlyTakeSelf: <开关>` ← 与抓包一致 |
| goofish-cli / 我们的 `worker.py` | `supportFreight: true, templateId: "0", onlyTakeSelf: false` ← 与抓包**不一致** |

抓包（真实成功发布）里 `无需邮寄` 的形态是：

```json
{"canFreeShipping": false, "supportFreight": false, "onlyTakeSelf": false}
```

**修正**：`itemPostFeeDTO` 五种形态按 auto-reply 那份写（和抓包一致），并且 `onlyTakeSelf` 独立受开关控制。**顺便修正 `worker.py` 现有的 `无需邮寄` 映射**（当前发的是 `supportFreight: true` + `templateId: "0"`）。

### B3 · 运费方式的第 5 种：运费模板

- auto-reply：`free | distance | fixed | template | none`（`template` 与 `distance` 在抓包里都是 `templateId: "-100"`，**无法区分**）。
- 而且它有一条我们完全没有的逻辑：

> 编辑时发货设置未改动则复用平台快照；只切换「支持自提」时保留平台原始运费模板、距离计费和金额，仅覆盖 `onlyTakeSelf`，避免重建时丢失真实模板 ID。

这是 `item update` 最容易踩的坑：**重建 `itemPostFeeDTO` 会丢掉卖家在 App 里配的真实运费模板**。

**修正**：
1. 编辑时，若用户没碰运费相关字段 → **整块回传快照的 `itemPostFeeDTO`**。
2. 只改了「支持自提」→ 快照 + 覆盖 `onlyTakeSelf`。
3. 其余情况才重建。

### B4 · 分类：5 个字段 + 分类卡 + 类目属性

真实发布用的不是「一个 catId」，而是：

```json
"itemCatDTO": { "catId": "...", "catName": "...", "channelCatId": "...", "leafId": "...", "tbCatId": "..." },
"itemLabelExtList": [
  { "propertyId": "-10000", "propertyName": "分类", "channelCateId": "...", "channelCateName": "...",
    "text": "电子资料", "properties": "-10000##分类:202036301##电子资料", "isUserClick": "0", "from": "newPublishChoice", ... },
  { "propertyId": "<成色/品牌/…>", "propertyName": "成色", "valueName": "全新", ... }
]
```

`-10000` 是**分类卡的固定 propertyId**，`properties` 那串 `id##名称:值##显示文本` 也是平台格式。

**修正**：`item_drafts` 要存 `cat_id / cat_name / channel_cat_id / tb_cat_id / leaf_id` 五个 + 动态属性数组。原来只有 4 个，且没有属性。

### B5 · 服务承诺 `userRightsProtocols`

- 抓包里是 `[]`（全关）。
- auto-reply 发三项全关：

```python
[{"enable": False, "serviceCode": "FAST_DELIVERY_48_HOUR"},
 {"enable": False, "serviceCode": "FAST_DELIVERY_24_HOUR"},
 {"enable": False, "serviceCode": "NONCONFORMITY_FREE_REFUND"}]
```

- 并说明：编辑时**复用平台快照**，避免全量覆盖把卖家已开的极速发货/不符包退关掉。
- FishAgent 发的是 `[{"enable": false, "serviceCode": "SKILL_PLAY_NO_MIND"}]` —— 一个**来源不明**的 code，没有出处。

**修正**：发布时发三项全关（或让用户勾）；**编辑时整块回传快照**。绝不使用 `SKILL_PLAY_NO_MIND`。

### C1 · 「上架」到底有没有

- `goofish-cli 0.8.0` 的 `COMMANDS` 里**没有上架命令**：`publish / update / delete / polish / view / list / get`。
- 但平台状态是 `itemStatus`：`"0"` = 在售、`"1"` = 已下架（`unpublish/my-items.png` 里那块是「我发布的待上线」，也就是**提交后要等平台审核**，是第三态）。
- 所以「已下架 → 在售」平台是支持的，只是我们的 CLI 没封装。

**修正表述**：不是「平台不支持上架」，而是「**本期不提供上架操作**，给一个跳转闲鱼的出口」。另外要区分第三态：

```
草稿（本地）→ 提交 → 待上线（平台审核中）→ 在售 ⇄ 已下架（可售罄）
```

`published` 不等于「已上架」，中间还有一个**审核**。

### C2 · 「标题」是我们多出来的字段

平台网页端没有标题输入，标题是从描述首行推的（`titleDescSeparate: false`）。我们走接口自带 `title` 并传 `titleDescSeparate: true`。

- **好处**：标题可控、可检索。
- **风险**：平台审核可能按「描述首行」展示，标题和首行不一致时买家看到的可能不是我们以为的那个。
- 而且 `item update` 的源码注释特别提到：编辑时要按 `editDetail` 返回的 `titleDescSeparate` 决定是否内嵌标题，**不能用「描述是否以标题开头」去猜**（会误删恰好重复标题的分离式商品）。

**修正**：发布时统一 `titleDescSeparate: true`，并在详情页把「买家看到的第一行」显式展示出来，让用户确认。

### C3 · 原价、价格、服务费

- 平台表单：价格必填、原价选填，并**实时显示服务费与到手价**：
  ```
  预估基础软件服务费 (0.6%) ⓘ  ¥0.01
  预估到手价（含运费）        ¥0.98
  ```
- 抓包的 `preget` 响应里有 `commissionConfig.percent = "0.006"`、`maxCommission = "60"`，并注明「最高收取 60 元」。
- auto-reply 还按账号能力区分：**普通卖家 0.6%，鱼小铺 1.6%**（`accountCapability.commission_config.percent`）。

**修正**：
1. 发布页显示「服务费 / 到手价」，费率优先取 `preget.commissionConfig.percent`，读不到用 0.6%。
2. 增加校验：**原价 ≥ 售价**（FishAgent 和 auto-reply 都没有这条，发出去很难看）。

### C4 · 宝贝所在地

`gps` 是 **`纬度,经度`** 顺序（auto-reply 的 `_location_to_gps` 明确 `f"{latitude},{longitude}"`），不是经度在前。

我们的 `worker.py` 现在是 `f"{longitude},{latitude}"` —— **顺序反了**。

**修正**：
1. `worker.py` 的 gps 改成 `纬度,经度`。
2. 加校验：经纬度范围 `-90..90 / -180..180`，非法直接报错（auto-reply 就是这么做的）。
3. 用户只填地名时，用 `goofish-cli` 的 `location default`（现成能力），不要自己拼。

---

## 4. 编辑专属规则（这部分我原来几乎全漏）

参考项目 auto-reply 用**同一个载荷构造器**处理 publish 和 edit，并配了一套「快照复用」规则。这是整条线最有价值的设计，逐条抄：

| 字段 | 编辑时怎么做 | 为什么 |
|---|---|---|
| **未改动的图片** | 按 URL 命中 `editDetail` 快照，**原样回传**，不重传 | 省 CDN；避免同一图多家 URL |
| **未改动的视频** | 按 `file_id` 命中快照原样回传 | 同上 |
| **`itemPostFeeDTO`** | 未改 → 整块回传；只改自提 → 回传 + 覆盖 `onlyTakeSelf` | 重建会丢真实运费模板 ID |
| **`itemAddrDTO`** | 未改 → 整块回传；改了 → 重新解析 | 省一次地理编码 |
| **`userRightsProtocols`** | 未改 → 整块回传 | 否则把卖家已开的服务承诺关掉 |
| **`quantity`** | 必须原样回传（允许 0） | 改成 1 = 重新放量 |
| **`titleDescSeparate`** | 由 `editDetail` 决定，不猜 | 猜错会误删描述正文 |
| **`itemStatus`** | **必须是在售（"0"）** 才允许提交 | 已下架商品提交会把 `quantity` 从 0 翻成 1、`itemStatus` 从 1 翻成 0，等于静默重新上架 |

最后一条我们原来的设计已经踩到了（`goofish-cli` 源码里记了实测），但**没有把它做成通用规则**。现在明确：**编辑入口对已下架商品直接禁用**。

---

## 5. 展示字段（详情页读什么）

### 5.1 列表页

参考两边的列，去掉多租户/自动化相关的：

| 列 | FishAgent | auto-reply | 我原设计 | 结论 |
|---|---|---|---|---|
| 图 | ✗ | ✗ | ✓ | **保留**（商品识别第一眼） |
| 标题 + 商品 ID | ✓ | ✓ | ✓ | 保留，ID 放副标题 |
| 价格 | ✓ | ✓ | ✓ | 保留 |
| 状态（在售/下架/草稿/失败） | ✓（但 `ready`/`publishing`/`failed` 永不写入） | ✓ | ✓ | 保留，**要真的写得进去** |
| 库存 | ✗ | ✓ | ✗ | **加**（售罄一眼看出来） |
| 浏览 / 想要 | ✗（要另开抽屉） | ✗（要另开详情） | ✓ | **保留**（列表直接给，省一次点击） |
| 关联卡券 | ✓ | ✓ | 用「配置」徽标代替 | **改成显式列**：卡券 / 客服 / 底线三格 |
| 更新时间 | ✓（`xianyuUpdatedAt`） | ✓ | ✗ | **加**（「多久没动过」是卖家真实关切） |
| 操作 | 详情/知识库/自动化 | 编辑/下架/删除/... | 无 | **加**：编辑 / 下架 |

### 5.2 详情页

参考两边的字段，并注意**平台真实详情页有什么**：

| 组 | 字段 |
|---|---|
| **价格与曝光** | 售价、原价、浏览、想要、收藏、已售、库存 |
| **商品信息** | 商品 ID、分类（id + 名称 + 路径）、成色/品牌等属性、发布时间 |
| **图片** | 主图 + 细节图，带「首图」标记 |
| **描述** | 纯文本 + （若有）富文本 |
| **卖家** | 昵称、城市、在售数、已售数、好评数 |
| **服务承诺** | 48 小时发货 / 24 小时发货 / 不符包退 —— 三项开没开 |

FishAgent 的 `XianyuDetailDrawer` 覆盖了其中大部分；我们取它缺的那几个（服务承诺、成色/品牌）。

auto-reply 的列表里还有「多规格 / 规格数」两列，那是鱼小铺专属，本期不做（见 D2）。

### 5.3 状态徽标：fishTags 才是平台真实标签

抓包里商品卡的标签来自 `fishTags.r3..r5`，`type: "text"` 是要显示的文字，`type: "img"` 是图标 key：

```
¥10（划线，原价）· 212人想要 · 卖家信用优秀 · 24hsIcon · nfrIcon
```

`goofish-cli` 的 `item list` 也做了这个过滤（`if tag_data.get("type") == "img": continue`）。

**修正**：商品卡标签按 `fishTags` 解析，**过滤掉 `type: "img"`**，否则会把 `24hsIcon` 这种内部 key 显示给用户。

---

## 6. 六处行为设计要改

| # | 原设计 | 改成 | 依据 |
|---|---|---|---|
| D1 | 发布页第 5 段只有「分类」 | 虚拟类目要**多一个「出版国家/地区」** 字段 | 平台表单（`form-full.png`）分类是下拉 + 「出版国家/地区」并列 |
| D2 | 明确「不做 SKU/视频」 | 保留不做，但要**先查账号能力**：`preget.supportSkuOrInventory` / `is_fish_shop` 决定是否显示相关入口 | auto-reply 有完整的普通卖家 vs 鱼小铺分流 |
| D3 | 分类识别「点一下才调」 | **标题/描述改完停 650ms 自动识别**，用户也能手动重试 | auto-reply 用 650ms 防抖；比 FishAgent 的 450ms（每次连图一起重传）好——**但两者都只传文本，不传图**，所以不产生 CDN 垃圾 |
| D4 | 编辑页和发布页同一个表单 | 编辑页**分类默认锁定**，点「重新选择分类」才解锁 | auto-reply 的 `SellerItemEditModal`：解锁会触发推荐回写类目并清空已有成色/品牌属性 |
| D5 | 标题长度只在前端拦 | 前端拦 + 提交前调 `prepublish.check` 拿权威上限 | §3 A1 |
| D6 | 发布成功后直接算成功 | 区分「已提交 → 待上线（审核）→ 在售」；`itemStatus` 0/1 有明确语义 | 平台「我发布的待上线」 |

---

## 7. 明确不采纳的参考做法

| 做法 | 出处 | 为什么不采纳 |
|---|---|---|
| 前端正则猜类目 `digital.audio` 这类非数字 code | FishAgent | 后端只认数字，会被静默丢弃，最后落到硬编码「电子资料」——**净负收益** |
| 分类解析失败静默兜底到硬编码类目 | FishAgent | 发出去的类目是错的且没人知道 |
| `titleDescSeparate: false`（标题内嵌描述） | 抓包里的网页行为 | 我们走接口，分离更好维护；但编辑时**必须按快照决定** |
| `SKILL_PLAY_NO_MIND` 服务承诺 code | FishAgent | 无出处，平台抓包中不存在 |
| 预检每 450ms 重传 9 张图 | FishAgent | CDN 垃圾；分类推荐只需要文本 |
| 双详情视图互斥（本地 / 平台） | FishAgent | 用户要看的是同一个商品，一个面板两段就够 |
| 多租户 `admin_id` / `scope` 过滤 | FishAgent | 单机单用户，零收益 |
| 商品视频 / 多规格 SKU | auto-reply | 本期不做（D2），但留 `supportSkuOrInventory` 判断位 |
| 素材库 / AI 铺货 / 定时发布 / 自动擦亮 / 批量发布 | auto-reply | 产品方向不同，且批量写操作容易触发风控 |

---

## 8. 状态机修正（含「待上线」）

原设计：

```
draft → publishing → published | failed | unknown
```

修正后（把平台的三种真实状态映射进来）：

```
本地草稿 draft
   │ 预检通过，发布
   ▼
提交中 publishing
   ├─ 明确失败 ────────────────▶ failed（可重试）
   ├─ 结果未知 ────────────────▶ unknown（禁止自动重试）
   └─ 平台返回 itemId ─────────▶ submitted（已提交，待审核）
                                     │ 同步平台状态
                                     ├─ itemStatus 待上线 ──▶ pending_online
                                     ├─ itemStatus 0 ───────▶ online（在售）
                                     └─ itemStatus 1 ───────▶ offline（已下架）
```

> `published` 这个词不够准确——**「发出去」和「在卖」是两件事**，中间隔着平台审核。原型图保持一致，标注清楚。

---

## 9. 落地检查清单

发布前（全部改为**规则化预检**，不抛第一条例外）：

- [ ] 标题非空，长度 ≤ 权威上限（`prepost.check` 若取不到，用 30）
- [ ] 描述非空，长度 ≤ 1500（编辑现有商品 ≥ 1500 内容时放宽到 5000，**且不因内容而报错**）
- [ ] 价格 > 0，两位小数；面议走 `defaultPrice: true`
- [ ] 原价为空 或 ≥ 售价
- [ ] 图片 1–9 张，文件真实可读，格式 png/jpg/jpeg/webp
- [ ] 分类五个字段齐全（`catId` / `catName` / `channelCatId` / `tbCatId`，`leafId` 可空）
- [ ] 一口价 → 邮费 0–1000 元
- [ ] 所在地可解析（gps = 纬度,经度，落在合法范围）
- [ ] 账号能力已确认（`preget` 成功，`supportSkuOrInventory` 已知）

提交前：

- [ ] `claimDraft` CAS 抢到（`status IN ('draft','failed')`）
- [ ] `uniqueCode` 来自草稿，不是现生成
- [ ] 编辑场景：价格/图片/运费/地址/服务承诺/库存**未改动则回传快照**
- [ ] 编辑场景：`itemStatus === "0"`，否则拦下

提交后：

- [ ] 成功 → `submitted`，回填 `item_id` + `redirect_url`（`fleamarket://awesome_detail?itemId=...` 里的 id 即 itemId）
- [ ] 明确失败 → `failed` + 错误码
- [ ] 超时/网络 → `unknown`，界面禁用「重试」

---

## 10. 遗留待验证

| 项 | 状态 | 怎么验 |
|---|---|---|
| `prepost.check` 是否真的返回 `maxTextLength` | **未验证**（抓包只见到 `limited`） | 落地时抓一次带真实标题的 prepublish 响应 |
| 鱼小铺 1.6% / 普通卖家 0.6% 的服务费差异 | 来自 auto-reply 的 `accountCapability`，**我方未验证** | 读 `preget.commissionConfig` 即可，不要硬编码 |
| 「出版国家/地区」的字段名与取值 | **未抓到** | 选一个虚拟类目，抓表单提交载荷 |
| 视频 / SKU 的完整载荷 | 来自 auto-reply，**我方未验证** | 本期不做，暂不需要 |
| `worker.py` 的 `无需邮寄` 映射错误、`gps` 经纬度反了 | **代码级确认错误** | 修掉即可，无需平台验证 |