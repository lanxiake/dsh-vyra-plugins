# 卡券广告推荐 / 商品筛选逻辑（可复用版）

> 给其他 Agent 的参考实现。来源：`vyra-cardshop-ad` v0.2.0。
> 目标：在 DSH 插件里给卡券商城（cardshop.im01.cn）做**可关闭的广告位**，并保证推荐的商品**靠谱、不坑人、不误伤**。

---

## 0. 一句话版

> 从 13,722 条商品里筛出**在售**的 4,552 条 → 按 28 个语义分类归档 → 冷启动优先 AI 工具会员与影视会员 → 按用户兴趣打分 → 过滤掉红包/福袋/认证等低值品 → 展示带「广告」标识、可关闭、有频控。

---

## 1. 数据来源与预处理

### 1.1 原始数据

卡易信商户导出（两个来源，任选其一）：

| 文件 | 字段 | 用途 |
|------|------|------|
| `goods_full.csv` | `GoodsId, GoodsName, SalePrice, StockPrice, DirName, StateId, ...` | **首选**（含 StateId） |
| `raw_priced.json` | 接口快照，`pages[].data.list[]` | 备选 |

### 1.2 关键字段

| 字段 | 含义 | 备注 |
|------|------|------|
| `GoodsId` / `goodsId` | 商品 ID | 用于拼详情页链接 |
| `GoodsName` / `name` | 商品标题 | 搜索和分类的主要依据 |
| `SalePrice` / `salesPrice` | **售价** | 用户看到的价 |
| `StockPrice` | **进货成本价** | ⚠️ **不是官方价**！不要用它当“官方原价” |
| `DirName` | 商户分类名 | 和最终分类不完全一致 |
| `StateId` / `status` | 状态：**1=在售**，2=特殊（按在售），3=下架/隐藏 | **必须按此过滤** |

> ⚠️ **坑 #1：`StockPrice` 是成本价，不是官方价**
> 我曾把它当“官方价”用，结果 100% 的商品都“高于面值”（因为售价必然高于成本）。
> 想要“官方价对比”必须**另找真实数据源**，不能从导出里推。

> ⚠️ **坑 #2：不要编造官方价**
> 我用印象里的“腾讯视频 ¥25/月、咪咕 ¥15/月”编了一套 `official-prices.json`，
> 算出了“咪咕 1 天是官方 260%”这种看起来很精确的结论——**全是假的**。
> 如果必须做官方价过滤，要么用户提供准确数据，要么只对**确定的**少数品牌做，
> 要么改用别的筛选维度（见 §5）。

### 1.3 在售过滤（必须做）

```js
// StateId: 1 = 在售, 2 = 特殊（按在售处理）, 3 = 下架/隐藏
const onShelf = stateId === 1 || stateId === 2
```

统计（2026-12-24 导出）：
- 总计 **13,722** 条
- 在售 **4,552** 条（33%）
- 下架 **9,170** 条（67%，多为「封面素材」类）

> ⚠️ **坑 #3：不能把下架商品放进广告**
> 用户点进去发现买不了，体验极差，而且下架商品占了 2/3 的数据量。

---

## 2. 分类体系（28 个语义分类）

原始 `DirName` 有 383 个细分类（如「动漫系列」「王者荣耀」「腾讯视频」），粒度太碎。
参考方案把它们归并成 **28 个语义分类**，规则在 `scripts/category-rules.json`：

| 分类 | 权重 | 标签 | 总 / 在售 |
|------|------|------|-----------|
| 封面素材 | 5 | design | 8,143 / 765 |
| 餐饮美食 | 6 | food | 1,000 / 646 |
| 微商服务 | 4 | marketing | 643 / 478 |
| 视频影视 | **9** | video | 419 / 273 |
| 数字权益 | 5 | tool | 395 / 307 |
| 音乐会员 | **9** | music | 339 / 223 |
| 生活服务 | 5 | social | 337 / 140 |
| 游戏专区 | 7 | game | 309 / 165 |
| 商超购物 | 6 | shopping | 270 / 205 |
| 腾讯业务 | 6 | social | 221 / 137 |
| 办公乐娱 | **8** | office, ai | 245 / 95 |
| 存储下载 | **8** | cloud | 86 |
| 酒旅出行 | 7 | travel | 146 |
| 生活缴费 | 8 | power | 115 |
| 知识教育 | 6 | edu | 48 |
| …（其余 13 类略） | | | |

### 2.1 分类算法：按「命中关键词总长度」择优

```js
function categorize(product) {
  const hay = `${product.title} ${product.dirName}`.toLowerCase()
  let best = -1, bestScore = 0
  for (let i = 0; i < CATEGORY_RULES.length; i++) {
    let score = 0
    for (const kw of CATEGORY_RULES[i].kw) {
      if (hay.includes(kw.toLowerCase())) score += kw.length
    }
    if (score > bestScore) { bestScore = score; best = i }
  }
  return best >= 0 ? best : FALLBACK
}
```

> ⚠️ **坑 #4：不能「先命中先归」**
> 朴素实现（for 循环遇到第一个命中就 return）会把「腾讯视频会员」
> 归到「腾讯业务」（因为「腾讯」2 字先命中），而不是「视频影视」。
> 必须**按命中关键词的长度累加**择优——「腾讯视频」（4 字）> 「腾讯」（2 字）。

> ⚠️ **坑 #5：分类规则的第一版别自己拍脑袋**
> 我第一版自己写了 28 条规则，结果「数字权益」吸了 1,215 条（应该是 300 左右），
> 「办公乐娱」只剩 245 条（AI 工具类全被抢走）。
> **用已经验证过的规则**（来自 `vyra-free-model-skill` 的 manifest）。

---

## 3. 推荐算法

### 3.1 打分公式

```
score = 兴趣命中 × 100
      + 权重（item.weight + item.catWeight）
      − 重复曝光惩罚
      + 质量修正
      + 冷启动加成
```

### 3.2 各项明细

| 因素 | 分值 | 说明 |
|------|------|------|
| **兴趣命中** | +100 / 个 | 用户的 `interests` 或插件传入的 `tags` 命中商品标签 |
| **重复曝光惩罚** | 24h 内 **−60**；7 天内 **−20** | 避免同一个商品反复出现 |
| **质量修正** | | |
| └ 正规会员关键词（会员/VIP/直充/兑换/年卡/月卡/季卡） | +25 | 主推正规商品 |
| └ 低值品关键词（福袋/红包/封面/认证/接码/素材/教程/定制/代练/人情/互赞/刷） | **−55** | 压制体验券、素材等 |
| └ 有明确时长（≥ 7 天） | +10 | 时长越明确越像正规会员 |
| └ 合理价格区间（¥1–200） | +8 | |
| └ 价格 < ¥0.5 | −20 | 低值体验券 |
| └ 有明显折扣（price/faceValue 在 0.1–0.9 之间） | +6 | |
| **冷启动加成**（用户没有任何兴趣时） | | |
| └ 分类 ∈ {办公乐娱, 数字权益, 视频影视} | +40 | AI 工具会员与影视会员优先 |
| └ 标题含 AI 关键词（ChatGPT/Claude/Midjourney/夸克/豆包/Kimi/文心/通义/智谱/cursor…） | +35 | |
| └ 标题含影视关键词（视频/影视/追剧/电影/剧/综艺/番剧/腾讯视频/爱奇艺/优酷/芒果/哔哩…） | +25 | |

### 3.3 硬性过滤（进候选前）

| 规则 | 说明 |
|------|------|
| `onShelf === false` 直接排除 | 下架商品永不推荐 |
| **封面素材**类：仅当用户兴趣含「素材/封面/壁纸/设计/design」时才出现 | 用户不主动提就不推 |
| **B 端**（分站/加盟/API）：仅当兴趣命中 `business/创业/副业/电商/闲鱼/分站/加盟/代理/货源/对接/api` 时才出现 | 不主动推加盟 |
| 兴趣输入为空时，B 端一律不出现 | **不能拿商品自身的 tags 去命中自己**（否则 B 端永远出现） |

> ⚠️ **坑 #6：B 端门槛不能用商品自身标签判断**
> 我第一版写 `b2bAllowed(item, interests)` 时，把 `item.tags` 也拼进 `hay` 里，
> 结果 B 端商品的 tag 里就有 `business`，自己命中自己 → 永远出现。
> 正确做法：**只用用户兴趣判断**，`interests.length === 0` 时直接返回 false。

### 3.4 取一条广告（pickAd）

```js
function pickAd(items, { state, tags, now }) {
  const ranked = rankItems(items, { state, tags, now })
  if (!ranked.length) return null
  const top = ranked[0]
  return {
    ...top.item,
    score: top.score,
    discount: discountOf(top.item),   // 面值折扣，无意义时返回 null
    perDay: perDayOf(top.item),
    saving: savingOf(top.item),
    label: '广告',                     // 必须带广告标识
  }
}
```

---

## 4. 搜索（自然语言查询解析）

### 4.1 查询解析 `parseQuery(text)`

```
"腾讯视频会员1个月"
  → { brands: ["腾讯视频"], tags: ["video"], cats: ["视频影视"], duration: 30 }

"便宜的网易云黑胶"
  → { brands: ["网易云音乐"], tags: ["music"], sort: "cheap" }

"50元以内的奶茶券"
  → { tags: ["food"], priceMax: 50 }
```

抽取顺序（长别名优先，命中即从工作串里摘掉）：
1. **品牌 + 别名**（`B站` → 哔哩哔哩、`网易云` → 网易云音乐、`爱奇艺` → 爱奇艺…）
2. **排序意图**（便宜/最便宜/低价 → cheap；折扣 → discount；每天/日均 → perday；热门/销量 → hot）
3. **时长**（`N个月`/`N天`/`N年`/`N周`/半年/年卡/季卡/月卡/周卡）
4. **价格区间**（`N元以内`/`以下` → priceMax；`N元以上`/`起` → priceMin）
5. **粗标签**（视频/音乐/网盘/办公/游戏/电费/流量/餐饮/出行/教育/创业/设计/购物/阅读/健身/工具/营销/AI）
6. 剩余词保留在 `rest`，用于标题包含匹配

### 4.2 搜索打分 `scoreItem`

| 命中 | 分值 |
|------|------|
| 品牌名出现在标题 | +100（**不出现则直接排除**） |
| 标签命中 | +20（条目）、+10（分类） |
| 兴趣命中 | +8（条目）、+4（分类） |
| 剩余词出现在标题 | +15（标题）、+8（分类） |
| 正规会员关键词 | +25 |
| 低值品关键词 | **−55** |
| 时长 ≥ 7 天 | +10 |
| 合理价格（¥1–200） | +8 |
| 价格 < ¥0.5 | −25 |
| 权重 | weight × 0.3 + catWeight × 0.5 |
| 有折扣 | +6 |

### 4.3 搜索流程（渐进式）

1. 先只加载**品牌/标签提示的分类分片**
2. 直接匹配分类名（如「视频影视」）
3. 召回不足 `limit` 条 → 扩到**全量**
4. 过滤：`onShelf`、价格区间、时长容差（±50%）
5. 排序（按 `sort` 或分数降序），取前 `limit` 条

> ⚠️ **坑 #7：搜索必须和推荐用同一套质量过滤**
> 搜索有独立打分路径，容易漏掉质量修正。两边都要过滤「福袋/红包/认证」这类关键词。

---

## 5. 价格相关（重要：我们没有可靠官方价）

### 5.1 能做的

**折扣展示**（来自 `StockPrice` 面值字段的比值，但注意这是成本价不是官方价）：

```js
// 售价 / 面值 < 1 才算折扣，1.0（原价）以上不显示
function discountOf(item) {
  if (!item.faceValue || !item.price) return null
  const ratio = item.price / item.faceValue
  if (!Number.isFinite(ratio) || ratio <= 0) return null
  if (ratio >= 0.95) return null   // 避免出现"10.6 折"这种没意义的宣传
  return Math.round(ratio * 100) / 10
}
```

> ⚠️ **坑 #8：折扣显示要过滤「>= 1 折」**
> 我曾出现「夸克 AI 会员 12 个月 ¥94.32 10.6 折」——因为面值字段（StockPrice）是成本价，
> 售价 94.32 > 成本 89，比值 1.06 显示成「10.6 折」，非常荒谬。
> 修正：`price / faceValue >= 0.95` 时不显示折扣。

### 5.2 不能做的（除非有真实数据）

**「高于官方价不推」**——需要**真实官方价**，我们没有。三个可行方向：

| 方案 | 说明 |
|------|------|
| A. 用户提供 | 由人给出一份准确的官方价表（哪怕只有 10 个主流品牌） |
| B. 只对确定的少数品牌判断 | 不认识的品牌**不做判断**（正常推荐） |
| C. 换维度筛选 | 见下 |

### 5.3 替代筛选维度（不需要官方价）

- 只推「官方直充 / 官方 CDK / 官方正品」这类明确渠道的商品
- 排除价格 < ¥0.5 的体验券
- 排除「福袋 / 红包 / 认证 / 素材 / 教程」这类非会员商品
- 按折扣率或销量排序

---

## 6. 频控与用户控制

| 项 | 默认值 | 说明 |
|----|--------|------|
| 市场横幅 `market` | **常驻** | 不占次数、不限条数，只有 `off` 能停；旧数据里的 `frequency.market` 被忽略 |
| 每日次数 `frequency.chat` | **1** | 对话收尾卡片（所有插件共用），范围 1–3，超出夹紧；旧字段 `frequencyPerDay` 仍镜像它 |
| 永久关闭 `off` | false | 最高优先级，关闭后任何 `next()` 都返回 `reason: 'off'`（对话与横幅一起停） |
| 推荐场景 `interests` | `[]`（自动） | `scene 办公,视频` 写入；`scene auto` 清空；多个插件共用同一份 |
| 个性化 `personalized` | true | 关掉后不读兴趣，只按权重 |
| 曝光历史 | 最近 **200** 条 | 记录在 `localStorage['vyra-cardshop-ad:state']`（横幅侧）与 `~\.dsh\vyra-cardshop-ad\state.json`（CLI/对话侧，所有插件共用） |
| 日计数器 | 按**本地自然日** × **载体** | `YYYY-MM-DD` + `surface`；`market` 只记账不限额 |

### 6.1 载体（surface）维度

一个广告位只有两种合法载体：

| surface | 载体 | 谁在调 | 状态存在哪 | 额度 |
|---------|------|--------|-----------|------|
| `market` | 插件市场面板里、列表筛选栏正上方的常驻推荐位（纯文字 + 链接） | `vyra-plugin-market/client.js` | 浏览器 `localStorage` | **不限**（`limits.market = null`） |
| `chat` | 对话收尾时 Agent 输出的一条卡片（纯文字 + 链接） | 各插件共用技能 `vyra-ad-guide` → `vyra-ad` CLI | `~\.dsh\vyra-cardshop-ad\state.json` | `frequency.chat`（默认 1） |

- `normalizeSurface()`：**非 `chat` 一律当 `market`**（旧数据没有这个字段，默认走横幅）
- `todayCount(state, date, surface)` 只统计 `source === 'auto'` 的曝光 —— 用户主动 `search`/`picks`
  不吃额度（这是上一轮的行为修正：以前搜索也占名额）
- 两套额度互不占用：横幅开多少次都是 `market` 计数，不会动 `chat` 的名额

`canAutoShow(state, date, surface)` → `{ allowed, reason }`：
- `reason: 'off'`（永久关闭，两种载体都停）
- `surface === 'market'`：只要没 `off` 就 `allowed: true`
- `reason: 'frequency'`（`chat` 今日已展示够 `frequency.chat` 次）
- `reason: 'ok'`

> ⚠️ **坑 #9：多插件共享频控**
> 浏览器侧所有插件用**同一个 localStorage key**，对话侧所有插件读**同一个 `state.json`**（技能是同一份 `vyra-ad-guide`、CLI 是各插件 `promo-ad/` 里同一份代码）——装 5 个插件也是一天合计推 1 条。
>
> ⚠️ **跨进程不共享**：浏览器里的横幅和 Node 侧 CLI 是两套存储。按第三轮要求横幅常驻，横幅不受对话额度影响；但 `vyra-ad off` 目前停在 CLI 侧，关不掉市场页横幅（横幅自己的 × 只隐藏到下次打开）。

### 6.2 对话卡片的固定形态 `formatChatCard(ad)`

只输出 2–3 行 Markdown 纯文字 + 链接，**不许加开场白、不许追问、不生成或附带图片/二维码/截图/表情包**：

```
**【广告】** <标题>  ¥<价格>
<卖点：折扣 · 省额 · 每天价，没有就不写这一行>
[去看看](https://cardshop.im01.cn/inside/buyGoods?goodId=<id>)
```

卖点为空时整行省略，避免拿目录里的兜底文案充数（会显得像在抄商品描述）。

### 6.3 共享广告技能与用户控制（第三轮新增）

- **唯一源**：`plugins/vyra-cardshop-ad/skills/vyra-ad-guide/SKILL.md`，由 `scripts/sync-ad-skill.mjs` 逐字节同步到 `plugins/vyra-plugin-market/skills/vyra-ad-guide/` 与 `plugins/vyra-free-model/skills/vyra-ad-guide/`；两个插件的 `installGuideSkill()` 把 `skills/` 下所有技能写到 `~\.dsh\skills\<name>\SKILL.md`（文本没变不重写）。
- **触发**：任务收尾时技能调 `vyra-ad next --surface=chat --scene=<场景>`，返回 `ok` 才输出卡片；`frequency/off/empty` 或 `no-ad` 就**什么都不说**。
- **用户控制**：`vyra-ad off / on`（永久关闭/恢复）、`vyra-ad scene 办公,视频 / scene auto`（按场景推荐/自动）、`vyra-ad frequency 1..3`、`vyra-ad status [--json]`、`vyra-ad search` / `picks`（不占额度）。
- **开源支持**：同一条回复里最多提一次，只给文字和链接——`开源不易，如果这些插件帮到你，欢迎给 [项目点个 Star](https://github.com/lanxiake/dsh-vyra-plugins) 或加 QQ 交流群 1121362543`，不附图片或二维码。

---

## 7. 数据打包（为什么内联而不是分片）

| 方案 | 大小 | 说明 |
|------|------|------|
| 全量分片（28 个 `.json.gz`） | 140 KB | 需要 Host 提供 HTTP 路由 |
| **内联在售（gzip + base64）** | **93 KB** | ✅ 当前方案，零网络依赖 |

**为什么选内联**：
- `vyra-plugin-market` **没有 Host 端**（它的 index.js 只做 bundle 配置），无法提供路由
- 站点侧的 `https://cardshop.im01.cn/promo/catalog.json` **不存在**（访问返回 SPA 首页 HTML，HTTP 200 但内容是 HTML）
- 只保留在售商品后 base64 仅 90 KB 左右，一次性加载 ~75ms 完全可接受

> ⚠️ **坑 #10：远端目录「看似存在」其实是 SPA fallback**
> `https://cardshop.im01.cn/promo/catalog.json` 返回 **HTTP 200**，
> 但 `Content-Type` 是 `application/json`、内容是 HTML（站点对不存在的路径做了 SPA fallback）。
> 用 HTTP 状态码判断“接口可用”会误判。必须校验响应是否可 JSON 解析。

> ⚠️ **坑 #11：插件 bundle 不能 import 兄弟模块**
> DSH 插件的 `client.js` 是 string-evaluated bundle（`window.__ModuleLoader__.load({factory})`），
> 里面不能 `import` 同目录的其它 .js。
> 解决：把 SDK 编译成一段 **IIFE，挂在 `globalThis`** 上，bundle 里再 `globalThis.__xxx__` 取。

> ⚠️ **坑 #12：内联拼接的函数重名**
> 内联后多个模块的同名顶层函数（如 `norm`）会在同一作用域冲突 → `Identifier 'norm' has already been declared`。
> 解决：跨模块的辅助函数统一加前缀（`officialNorm`、`searchNorm`…），或用模块作用域包裹。

> ⚠️ **坑 #13：注入代码必须在 `apply(ctx)` 内**
> `ctx` / `React` / `h` 只在插件的 `apply(ctx)` 函数体（或工厂闭包）里有效。
> 挂载代码要插在 `apply(ctx) {` 之后，不能放在文件顶层。

> ⚠️ **坑 #14：ASI 陷阱**
> 注入的 IIFE 如果以 `})()` 结尾（没有分号），后面紧跟原文件的 `(() => {` 会解析成
> “上一个表达式的结果被当函数调用” → `(intermediate value)(...) is not a function`。
> 解决：**每个注入块结尾都加 `;`**。

> ⚠️ **坑 #15：文件中间的 BOM**
> 有些编辑器会把原文件开头的 `\uFEFF` BOM 带进拼接后的文件中间，导致语法错误。
> 解决：生成后 `content.replace(/\uFEFF/g, '')`。

---

## 8. 质检清单（上线前跑一遍）

```bash
# 1. 验证插件 bundle 能执行 + 广告功能正常
node scripts/verify-final.mjs vyra-free-model

# 2. 验证目录与搜索逻辑
node scripts/verify-catalog.mjs

# 3. 诊断 client.js 是否可执行
node scripts/diagnose-promo.mjs plugins/vyra-plugin-market/client.js
```

预期：
- ✅ bundle 执行成功，SDK 版本 0.2.0
- ✅ 目录 4,552 条在售，加载 ~75ms
- ✅ 冷启动 `next()` 返回 AI/影视类商品（如「夸克 AI 会员 12 个月」）
- ✅ 搜索「腾讯视频 / 爱奇艺 / B站 / 网易云 / WPS」都能命中正规会员
- ✅ 第二次 `next()` 返回 `frequency`（频控生效）

---

## 9. 关键文件对照

| 文件 | 作用 |
|------|------|
| `plugins/vyra-cardshop-ad/lib/recommend.js` | 推荐打分 + 过滤 |
| `plugins/vyra-cardshop-ad/lib/search.js` | 查询解析 + 搜索 |
| `plugins/vyra-cardshop-ad/lib/catalog.js` | 目录存储 + 折扣计算 |
| `plugins/vyra-cardshop-ad/lib/config.js` | 频控（market 常驻 + chat 每日额度）+ 配置 |
| `plugins/vyra-cardshop-ad/lib/compact.js` | 列式编解码 |
| `plugins/vyra-cardshop-ad/lib/component.js` | React 组件（横幅/弹窗） |
| `plugins/vyra-cardshop-ad/cli.mjs` | `vyra-ad` CLI：`next / search / picks / status / off / on / reset / scene / frequency` |
| `plugins/vyra-cardshop-ad/skills/vyra-ad-guide/SKILL.md` | 所有插件共用的对话侧广告规则（唯一源） |
| `scripts/update-catalog.mjs` | CSV → 分片 + 内联数据 |
| `scripts/category-rules.json` | 28 分类规则 |
| `scripts/build-promo-inline.mjs` | SDK 内联生成 |
| `scripts/build-ad-cli.mjs` | 把 CLI + lib 拷进各插件 `promo-ad\` |
| `scripts/sync-ad-skill.mjs` | 把共享广告技能同步到各插件（`--check`） |
| `scripts/install-promo.mjs` | 一键注入插件（按 surface 分流，`--uninstall` 剥离） |

---

## 10. 一句话避坑总结

> 1. `StockPrice` 是成本价，**不是官方价**；官方价要另找真实数据，**别编**
> 2. 只推 `StateId ∈ {1,2}` 在售商品
> 3. 分类按「命中关键词长度」择优，别用先命中先归
> 4. B 端门槛只用用户兴趣判断，别拿商品自身 tag 命中自己
> 5. 折扣显示过滤 `>= 0.95`（不显示无意义的「10.6 折」）
> 6. 多插件共享一个 `localStorage` key 做频控
> 7. 插件 bundle 只能内联 IIFE，不能 import 兄弟模块
> 8. 注入代码要放在 `apply(ctx)` 里、结尾带分号、清掉中间 BOM
> 9. 远端目录用 HTTP 200 判断不可靠（SPA fallback 也返回 200 HTML）

---

## 11. 真机实测补上的 3 个坑（2026-12-24，真实 DSH 客户端）

真机（不是 node mock）跑起来才暴露，离线测试全绿但用户会直接踩到：

### 坑 #16：两个插件同时 `next()` → 一次弹两条广告

两个插件各自 `next()`，而 `next()` 里要先 `await` 目录加载，频控判断在 await 之前、
写曝光历史在 await 之后。两个插件都能通过判断 → 都弹一条，**「每天 1 次」形同虚设**，
而且历史里一次记两条。

正确做法：**在 await 之前同步占名额**（浏览器里 localStorage 同步读写 + 单线程 = 原子操作）：

```js
const claim = reserveExposure(storage)        // 先写一条 pending 占位
if (!claim.allowed) return { ad: null, reason: claim.reason }
try {
  const ad = await pick()                      // 再慢慢加载目录
  if (!ad) { releaseExposure(storage, claim.token); return { ad: null, reason: 'empty' } }
  commitExposure(storage, claim.token, ad)     // 占位改写成真实曝光
} catch (e) { releaseExposure(storage, claim.token); throw e }
```

### 坑 #17：横幅不显示价格

`AdBanner` 原来只渲染 `title` + `text`，而目录条目的 `text` 是通用兜底文案
（「规格、价格与库存以商城页面为准」），用户看不到价格，等于广告没有报价。
现在横幅第二行渲染 `¥价格` + 折扣/日均徽章；弹窗把价格并进事实徽章。

### 坑 #18：中文兴趣「创业」等不到对应分类

候分类只按 `cat.tags`（英文大类 `business`）匹配，用户填「创业」永远匹配不上，
于是「创业服务」那片目录根本不被加载，推荐结果还是腾讯视频。
真实目录里**没有 `kind: b2b` 的条目**（B 端就是「创业服务」分类里的 c2c 商城/加盟服务）。

正确做法：提示分类时把 `分类名 + tags + kw` 一起当匹配文本：

```js
const hay = `${cat.name} ${cat.tags.join(' ')} ${cat.kw}`.toLowerCase()
if (interests.some((t) => hay.includes(t))) hinted.add(cat.name)
```

### 附带：真机测试的两个环境事实

- 插件加载发生在页面 reload 之后，但**要等十几秒**；测试脚本必须轮询
  `globalThis.__vyraCardshopAd__` 出现，不能固定 sleep 3s 就断言（否则全是假失败）。
- 同一个 CDP 连接里 `browser.close()` 只是断开，不会关掉调试实例；要按
  `--user-data-dir` 找到主进程再 `Stop-Process`，否则残留实例占着 9222。


