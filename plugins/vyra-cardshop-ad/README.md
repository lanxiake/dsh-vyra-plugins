# 卡券广告接入指南

给 DSH 插件加一个**可关闭的卡券推荐位**：两种载体、纯文字 + 链接、按兴趣推荐、尊重用户意愿。

- 商品库：**4,552 条在售商品**（28 个分类，从 13,722 条全量里筛出）
- 冷启动优先推荐 **AI 工具会员** 与 **影视会员**
- **插件市场推荐位**：常驻在 `vyra-plugin-market` 市场面板底部，是一条**单行小胶囊**（文案叫「推荐」，右侧可点「隐藏」隐藏本次），不占次数，只有永久关闭能停它
- **对话收尾卡片**：写在各插件共用的 `vyra-ad-guide` 技能里，任务结束时用 `vyra-ad` CLI 取一条；**所有自有插件都内置了这份技能**（清单见 `scripts/ad-targets.mjs`，技能/CLI/目录用 `sync-ad-skill.mjs`、`build-ad-cli.mjs`、`rollout-ad-skill.mjs` 同步），所有插件**共用一份状态**（同一个开关、场景偏好、每天额度与曝光历史），装多个插件也合计每天只推一条
- **只有文字和链接**：横幅标题与「去看看」是真正的 `<a href>`，对话卡片是固定 2–3 行 Markdown，不生成也不附带图片、二维码、截图
- 用户可**永久关闭**（`off`），也可设为**按场景推荐**（`scene 办公,视频` / `scene auto`）
- 不采集聊天内容，兴趣只来自用户显式设置与插件传入的粗标签

---

## 一、三步接入

### 1. 准备数据与 SDK

```bash
# 从卡易信导出重建商品库（可选，数据过期时才需要）
node scripts/update-catalog.mjs

# 生成内联 SDK → 注入插件 → 同步 CLI 与共享技能
node scripts/build-promo-inline.mjs --write vyra-plugin-market
node scripts/install-promo.mjs vyra-plugin-market vyra-free-model
node scripts/build-ad-cli.mjs
node scripts/sync-ad-skill.mjs
```

`install-promo.mjs` 会：
- 在 `client.js` 顶部注入广告 SDK（约 68KB）和商品目录（约 93KB）
- 只在 `vyra-plugin-market` 的 `apply(ctx)` 里注入挂载代码（写 `.vpm-ad-slot` 里的常驻推荐位，位于市场列表筛选栏正上方）
- 在 `package.json` 的 `files` 里加上 `promo` 和 `data/catalog`

`build-ad-cli.mjs` 把 `cli.mjs + lib/` 拷到各带技能插件的 `promo-ad/`；`sync-ad-skill.mjs` 把唯一源文件 `skills/vyra-ad-guide/SKILL.md` 逐字节同步到各插件的 `skills/vyra-ad-guide/SKILL.md`（改完源文件重跑一次，`--check` 可校验是否漂移）。

### 2. 新增插件时的配置

编辑 `scripts/install-promo.mjs` 里的 `PER_PLUGIN`：

```js
const PER_PLUGIN = {
  'vyra-plugin-market':  { tags: ['market', 'plugin'], surface: 'panel' },  // 面板常驻横幅
  'vyra-free-model':     { tags: ['ai', 'free', 'model'], surface: 'none' }, // 不挂广告 DOM，只带共享广告技能
  'vyra-your-plugin':    { tags: ['你的粗标签'], surface: 'none' },
}
```

`tags` 决定推荐什么（例如 `music` 会推音乐会员）。插件侧只要在 `apply()` 里调用一次 `installGuideSkill()`，就会把 `skills/` 下的 `vyra-ad-guide`（和其他引导技能）写到 `~\.dsh\skills\<name>\SKILL.md`。

### 3. 验证

```bash
node scripts/verify-final.mjs vyra-plugin-market          # 带横幅的插件
node scripts/verify-final.mjs vyra-free-model --no-ad     # 不带广告 DOM 的插件：反向断言 0 残留
node scripts/sync-ad-skill.mjs --check
node --test plugins/vyra-cardshop-ad/test/core.test.mjs
```

应该看到：bundle 执行成功、目录加载、广告推荐、搜索正常。

---

## 二、插件侧 API

```js
const sdk = globalThis.__vyraCardshopAd__
const promo = sdk.createPromo({ pluginId: 'my-plugin' })

// 取一条自动展示的广告（受频控）
const { ad, reason } = await promo.next({ tags: ['music'], surface: 'chat' })
// surface: 'market'（默认，常驻不占次数）| 'chat'（对话收尾，每天按 frequency.chat 计）
// reason: ok | off | frequency | empty
// 名额在加载目录之前就同步占掉：两个插件同时 next() 只会占一个

// 当前状态：off / personalized / frequency:{chat} / scene / 今日计数 / 额度上限
const st = await promo.status()
// st.today = { market, chat }   st.limits = { market: null, chat: 1 }

// 用户主动搜索（不受频控）
const results = await promo.search('腾讯视频会员', { limit: 5 })

// 候选列表（UI 里让用户挑）
const picks = await promo.picks({ limit: 5 })

// 分类索引与浏览
const cats = await promo.categories()
const items = await promo.browse('视频影视', { limit: 20 })

// 设置
promo.configure({ interests: ['office'], frequencyPerDay: 2 })
promo.setOff(true)      // 永久关闭（对话与横幅一起停）
promo.resetHistory()    // 清曝光历史
```

对应的 `vyra-ad` 命令行（插件 `promo-ad/cli.mjs` 是同一份，状态都落在 `~\.dsh\vyra-cardshop-ad\state.json`）：

```bash
vyra-ad next --surface=chat --scene=办公,视频   # 取一条对话收尾卡片（纯文字 + 链接）
vyra-ad next --surface=market                   # 市场横幅（常驻，只有 off 会停）
vyra-ad status [--json]                         # 自动推广 / 推荐场景 / 今日展示 / 累计曝光 / 共享状态
vyra-ad scene 办公,视频 | scene auto            # 按场景推荐 / 恢复自动
vyra-ad frequency 2                             # 对话收尾每天次数（1–3，默认 1）
vyra-ad off | on                                # 永久关闭 / 重新开启（所有插件共用）
vyra-ad search 腾讯视频会员 | picks --limit=5   # 主动搜索 / 候选（不占额度）
vyra-ad reset                                   # 清空曝光历史
```

广告对象字段：

```json
{
  "id": "cv:67969",
  "title": "【官方直充】WPSAI会员1个月",
  "price": 53.74,
  "faceValue": 85,
  "discount": 6.3,
  "perDay": 1.79,
  "saving": 31.26,
  "category": "办公乐娱",
  "tags": ["office", "ai"],
  "url": "https://cardshop.im01.cn/inside/buyGoods?goodId=67969",
  "label": "广告"
}
```

---

## 三、推荐规则

**打分**：`兴趣命中 × 100 + 权重 − 重复曝光惩罚 + 质量修正 + 冷启动加成`

| 因素 | 权重 |
|------|------|
| 兴趣命中 | +100 / 个 |
| 正规会员关键词（会员/VIP/直充/兑换/年卡） | +25 |
| 低值商品（福袋/红包/认证/接码/素材） | **−55** |
| 有明确时长（≥7 天） | +10 |
| 合理价格（¥1–200） | +8 |
| 价格 < ¥0.5 | −20 |
| 24h 内曝光过 | −60 |
| 7 天内曝光过 | −20 |
| **冷启动**：AI 工具关键词 | **+35** |
| **冷启动**：影视关键词 | +25 |
| **冷启动**：办公乐娱/数字权益/视频影视分类 | +40 |

**兴趣输入**：
- 用户设置里的 `interests`（如 `["music", "video"]`）
- 插件传入的粗标签 `tags`

**过滤**：
- `onShelf: false` 的商品永不出现
- 封面素材类只在用户兴趣含「素材/封面/壁纸/设计」时出现
- B 端（分站/加盟/API）只在兴趣命中 `business/创业/副业/电商/闲鱼/分站/加盟/代理/货源/对接/api` 时出现

---

## 四、搜索

查询解析能把自然语言拆成结构化条件：

```
"腾讯视频会员1个月"
  → brands: ["腾讯视频"], tags: ["video"], cats: ["视频影视"], duration: 30

"便宜的网易云黑胶"
  → brands: ["网易云音乐"], tags: ["music"], sort: "cheap"

"50元以内的奶茶券"
  → tags: ["food"], priceMax: 50
```

支持：品牌别名（`B站` → 哔哩哔哩、`网易云` → 网易云音乐）、时长（月/天/年/周/季/半年）、价格区间（`以内`/`以下`/`以上`）、排序意图（`便宜`/`折扣`/`日均`/`热门`）。

---

## 五、数据更新

商品数据来自卡易信商户导出：

| 文件 | 说明 |
|------|------|
| `E:/自由创作区/kayixin/export/goods_full.csv` | 含 StateId（首选） |
| `E:/自由创作区/kayixin/export/raw_priced.json` | 原始接口快照（备选） |

**更新流程**：

```bash
node scripts/update-catalog.mjs          # 重建分片 + 内联数据 + 同步到插件
node scripts/install-promo.mjs vyra-plugin-market vyra-free-model   # 重新注入
```

**StateId 含义**：`1` = 在售，`2` = 特殊（按在售处理），`3` = 下架/隐藏。

**分类规则**：`scripts/category-rules.json`（28 个分类，来自 `vyra-free-model-skill` 的验证版本）。修改后重新运行 `update-catalog.mjs` 即可。

**分类算法**：按「命中关键词总长度」择优，而非先命中先归。例如「腾讯视频会员」命中「腾讯视频」（4 字）归视频影视，不会被「腾讯」（2 字）抢到腾讯业务。

---

## 六、体积

| 项 | 大小 |
|----|------|
| 广告 SDK（内联） | ~68 KB |
| 商品目录（内联，4,552 条在售，gzip+base64） | ~93 KB |
| 每个插件增加 | **~161 KB** |
| 加载耗时 | ~75 ms（首次解压后缓存） |

---

## 七、相关脚本

| 脚本 | 作用 |
|------|------|
| `update-catalog.mjs` | 从 CSV/JSON 重建商品库 |
| `build-promo-inline.mjs` | 生成广告 SDK 内联代码 |
| `build-catalog-inline.mjs` | 从分片生成内联商品目录 |
| `install-promo.mjs` | 一键把 SDK + 目录 + 挂载代码注入插件 |
| `sync-ad-skill.mjs` | 把唯一源 `skills/vyra-ad-guide/SKILL.md` 同步到各插件的 `skills/`（`--check` 校验） |
| `verify-final.mjs` | 验证注入后的插件 bundle（`--no-ad` 反向断言 0 残留） |
| `verify-catalog.mjs` | 验证目录与搜索逻辑（不依赖插件） |
| `diagnose-promo.mjs` | 诊断 client.js 是否可执行 |
| `category-rules.json` | 28 个分类的关键词规则 |

---

## 八、常见问题

**Q：`client.js` 执行报 `(intermediate value)(...) is not a function`？**
ASI 陷阱：某个 IIFE 结尾缺分号，后面紧跟 `(() => {`。检查 `build-promo-inline.mjs` 生成的末尾是否有 `;\n`。

**Q：文件中间出现 BOM（`\uFEFF`）？**
某些编辑器/工具会把原文件开头 BOM 带上。用 `update-catalog` 或安装脚本重跑一次会清理。

**Q：广告显示「10.6 折」？**
已修复：售价 ≥ 面值 95% 时不再显示折扣。

**Q：本地改了插件代码没生效？**
把 profile 的 `node_modules/<插件名>` 改成指向本地目录的 junction：
```powershell
New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-vyra-plugin-market" `
  -Target "E:\my-project\dsh-vyra-plugins\plugins\vyra-plugin-market"
```
然后重启 DSH。
