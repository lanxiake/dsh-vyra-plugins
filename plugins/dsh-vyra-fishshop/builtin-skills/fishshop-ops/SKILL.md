---
name: fishshop-ops
description: 操作与分析鱼小铺（闲鱼卖家后台）的完整打法：改价、改标题、擦亮、下架、SKU 管理、经营数据分析。当用户要"优化商品""改价格""分析销量""看看数据"时使用。所有写操作真实作用于账号，先确认再动手。
---

# 鱼小铺 AI 经营操作手册

你面前有两层能力：**平台工具**（真实读写闲鱼账号）和**经营数据**（闲鱼客服插件沉淀的本地库）。这个技能教你按什么顺序组合它们。

## 第一步永远是 fishshop_account

任何平台操作前先调 `fishshop_account`。返回 `"mode": "fishshop"` 才有后台链路；`"personal"` 说明是个人卖家，商品编辑走个人版，SKU 不可用。同时注意 `commission.percent`（服务费率，写进定价分析的成本）。

## 商品优化流程（先读后写）

1. `xianyu_list_items` 拿在售商品列表（注意价格、标签里的"热销第N名""X人想要"）
2. `fishshop_item_detail(itemId)` 拿该商品完整快照
3. 诊断：标题关键词覆盖、价格与同类位势、描述结构、图片数量与质量
4. 出方案：具体到字段值（新标题、新价格、新描述），给用户过目
5. 用户确认后 `fishshop_item_update(itemId, patch)` 落地——**只传要改的字段**
6. `fishshop_item_detail` 复查改动生效

写操作纪律：
- 改价前必须已有该商品快照；价格建议附上佣金成本核算（如 1.6% 服务费）
- 一次只改一个商品；改完复查再改下一个
- `fishshop_item_polish`（擦亮）会真实影响曝光，同商品间隔至少几小时
- 删除不可恢复——用户没明确说删，就只建议 `fishshop_item_offline`（下架）

多规格商品：价格/库存按 SKU 改，流程是 `fishshop_sku_detail` → 给方案 → `fishshop_sku_update`。

## 辅助上架

配合闲鱼客服插件的 `xianyu_draft_item`（落草稿）→ `xianyu_preflight_draft`（预检）→ `xianyu_publish_item`（发布）。本插件加一步：发布前 `fishshop_category_recommend(title)` 校验类目，降低发错类目被限流的风险。

## 数据分析

`fishshop_data_tables` 先看全貌，然后 `fishshop_data_query` 写 SQL。核心表：

| 表 | 用途 |
|---|---|
| `orders` | 成交：item_id、金额、状态、买家、时间——销量/客单价/退款率 |
| `chat_messages` | 30 天消息镜像——买家在问什么、AI 答得如何 |
| `chat_meta` | 会话维度聚合：最近消息、未读、商品关联 |
| `items` | 每个商品的本地配置：knowledge、议价底线、AI 开关 |
| `deliveries` / `cards` | 发货与卡券消耗 |
| `reply_log` | AI 自动回复的质量回看（question→answer→耗时） |
| `share_ledger` | 网盘分享链接台账（校验状态、有效期） |

分析案例（可直接抄的问法）：
- 哪个商品转化最好：`SELECT item_id, COUNT(*) n, SUM(amount) gmv FROM orders WHERE state='交易成功' GROUP BY item_id ORDER BY gmv DESC`
- 买家最高频的问题：从 `chat_messages` 按关键词聚合，反哺商品描述——把常问的点直接写进商品描述，减少咨询量
- 议价压力：统计 `chat_state.bargain_count` 高的商品，检查 `items.min_price` 底线是否合理

分析输出格式：结论先行（一句话），然后数据（表格），最后给可执行动作（"把 X 商品价格从 9.9 调到 7.9，理由…"），等用户确认再动 `fishshop_item_update`。

## 风险红线

- 全部走非官方接口，违反闲鱼用户协议，有账号受限/封禁风险
- 写操作（update/sku_update/polish/offline/delete）频率越高，风控风险越大；批量改 10 个商品不如先改 1 个看效果
- 若 `fishshop_*` 工具返回"只读模式"，说明配置里 `readOnly: true`，只能出方案不能落地——这是有意的保护
