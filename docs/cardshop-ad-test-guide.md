# 卡券广告插件 · 在其他客户端上测试的说明

> 给在别的 DSH 客户端 / 环境里做实测的 Agent。
> 这份说明只描述**怎么测、测什么、期望结果**；推荐和筛选逻辑见 `docs/cardshop-ad-recommendation.md`。

---

## 一、源码位置

```
E:\my-project\dsh-vyra-plugins\
├─ plugins\vyra-cardshop-ad\          ← 广告 SDK（核心）
│  ├─ lib\
│  │   ├─ config.js                   频控、配置、曝光历史
│  │   ├─ catalog.js                  目录存储、折扣/日均价计算
│  │   ├─ compact.js                  列式编解码（浏览器版）
│  │   ├─ recommend.js                推荐打分 + 过滤
│  │   ├─ search.js                   查询解析 + 渐进式搜索
│  │   ├─ component.js                React 组件（横幅/弹窗）
│  │   ├─ host.js                     Host 路由（预留，当前未用）
│  │   └─ index.js                    统一入口 createPromo
│  ├─ data\
│  │   ├─ catalog.inline.js           内联商品目录（4,552 条在售，93KB gzip+base64）
│  │   ├─ catalog\manifest.json       28 分类索引
│  │   ├─ catalog\shards\*.json.gz    28 个分类分片（备用）
│  │   └─ search-aliases.json         品牌别名表
│  ├─ test\core.test.mjs              41 个单元测试
│  ├─ test\dsh-ad.e2e.mjs             真机 e2e（CDP 连真实 DSH，50 项断言）
│  ├─ cli.mjs                         `vyra-ad` CLI（对话侧数据通路）
│  ├─ README.md                       接入文档
│  └─ package.json
│
├─ plugins\vyra-plugin-market\        ← 试点插件 1：唯一带横幅的插件
│  ├─ client.js                       已注入：目录 + SDK + 面板横幅槽位（~560KB）
│  ├─ index.js                        装技能：把 skills\vyra-market-guide 写到 ~\.dsh\skills
│  ├─ skills\vyra-market-guide\SKILL.md   市场用法 + 任务收尾的一条推荐
│  ├─ promo-ad\                       CLI 副本（cli.mjs + lib\），Agent 侧直接可跑
│  └─ promo\                          广告 SDK 内联（68KB）+ 商品目录内联（97KB）
│
├─ plugins\vyra-free-model\           ← 试点插件 2：只留技能，不留横幅
│  ├─ client.js                       已剥离全部广告代码（~115KB）
│  ├─ skills\vyra-dsh-guide\SKILL.md  免费模型用法 + 任务收尾的一条推荐
│  └─ promo-ad\                       CLI 副本（同上）
│
├─ scripts\                           ← 构建/更新/验证脚本
│  ├─ update-catalog.mjs              从卡易信 CSV 重建商品库
│  ├─ build-promo-inline.mjs          生成 SDK 内联
│  ├─ build-catalog-inline.mjs        生成目录内联
│  ├─ build-ad-cli.mjs                把 CLI + lib 拷进各插件 promo-ad\（--check 只比对）
│  ├─ install-promo.mjs               一键注入插件（按 surface 分流）
│  ├─ category-rules.json             28 分类关键词规则
│  ├─ verify-final.mjs                验证插件 bundle（`--no-ad` 断言"不该有广告"）
│  ├─ verify-catalog.mjs              验证目录与搜索逻辑
│  └─ diagnose-promo.mjs              诊断 client.js 可执行性
│
└─ docs\cardshop-ad-recommendation.md ← 推荐/筛选逻辑（含 15 条踩坑）
```

**商品数据源**（如需重建）：

```
E:\自由创作区\kayixin\export\goods_full.csv      推荐（含 StateId）
E:\自由创作区\kayixin\export\raw_priced.json     备选
```

---

## 二、先跑离线测试（最快，不依赖 DSH）

在仓库根目录 `E:\my-project\dsh-vyra-plugins` 执行：

### T0. 单元测试（46 个）

```bash
node --test plugins/vyra-cardshop-ad/test/core.test.mjs
node --test plugins/vyra-free-model/test/guide-skill.test.mjs   # 3 个：多技能安装 + CRLF 保持
```

**期望**：`tests 46 / pass 46 / fail 0`，free-model 的 `3/3`

覆盖：频控（对话 1–3 次/天、跨天重置、永久关闭）、**市场横幅常驻不占次数**、**多插件共用对话额度 / 关闭开关 / 场景偏好**、
旧 `frequency.market` 被忽略、`status.limits`、曝光历史（200 条上限）、折扣计算（≥95% 不显示折扣）、
推荐打分（兴趣/权重/重复惩罚/B 端门槛）、查询解析（品牌别名/时长/价格/排序）、搜索、
多插件共享频控与并发占位、**对话卡片固定三行纯文字 + 链接结构**。

### T1. 验证插件 bundle 能否执行 + 广告功能

```bash
node scripts/verify-final.mjs vyra-plugin-market
node scripts/verify-final.mjs vyra-free-model --no-ad
```

**期望**（market 应看到）：

```
✓ bundle 执行成功，id = dsh-vyra-plugin-market
✓ 广告 SDK: 0.4.0
✓ 商品目录: 4552 条在售 / 更新于 2026-12-24
  加载 4552 条，耗时 ~71ms
  next: ok → 【官方直充】夸克AI会员12个月 ¥94.32
  "腾讯视频" → 2 条 | 【官方直充】腾讯视频VIP升级SVIP1个月 ¥13.44
```

**期望**（free-model 应看到反向断言）：

```
✓ bundle 执行成功，id = dsh-vyra-free-model
✓ 不带广告 SDK: 无（符合预期）
✓ 不带商品目录: 无（符合预期）
✓ 广告代码残留: 0 处
```

### T1.5. CLI（对话侧真正走的通路）

```bash
node plugins/vyra-cardshop-ad/cli.mjs next --surface=chat --tags=办公
node plugins/vyra-cardshop-ad/cli.mjs status
```

**期望**：三行卡片（`**【广告】**` + 卖点 + `[去看看](…buyGoods?goodId=…)`）；`status` 报
「自动推广 开启 / 推荐场景 auto / 今日 横幅常驻(0)｜对话 y/1 / 累计 N」，`limits` 里 `market: null`（市场推荐位不限次数）、`chat: 1`（所有插件共享这一份额度）。

### T2. 诊断 client.js 可执行性

```bash
node scripts/diagnose-promo.mjs plugins/vyra-plugin-market/client.js
node scripts/diagnose-promo.mjs plugins/vyra-free-model/client.js
```

**期望**：`✓ 编译通过` + `✓ 执行成功`

### T3. 验证目录与搜索逻辑（不依赖插件）

```bash
node scripts/verify-catalog.mjs
node scripts/verify-shards.mjs
```

---

## 三、真实环境测试（需要装进 DSH 客户端）

> **已经有人跑过了（2026-12-24，第三轮）**：用下面的自动化脚本在真实 DSH 客户端跑，**62/62 全过**。
> 先用脚本回归，脚本跑不了的（换插件、隔天、深浅色）再手工看。

### 步骤 0.5：一条命令跑真机 e2e（推荐）

```powershell
# 1) 以调试端口起一个隔离实例（不干扰正在用的 DSH）
$ud = "$env:LOCALAPPDATA\Temp\dsh-ad-e2e"
Start-Process "E:\mysoft\dsh\DeepSeek Harness.exe" -ArgumentList '--remote-debugging-port=9222',("--user-data-dir=" + $ud)

# 2) 跑脚本（在仓库根目录）
$env:PLAYWRIGHT_CORE="E:/my-project/dsh-vyra-plugins/plugins/vyra-free-theme/node_modules/playwright-core/index.mjs"
node plugins/vyra-cardshop-ad/test/dsh-ad.e2e.mjs

# 3) 收工：按 user-data-dir 找到调试实例主进程再结束（browser.close 只断连接）
Get-CimInstance Win32_Process -Filter "Name='DeepSeek Harness.exe'" |
  Where-Object { $_.CommandLine -like "*dsh-ad-e2e*" -and $_.CommandLine -like "*remote-debugging-port*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

脚本做三件事（共 64 项断言）：
- **载体分工**：首页/对话里**一个广告 DOM 都没有**（`.vyaad*` 计数为 0，且不消耗额度）；
  进入「插件市场」页签后出现**一条小的单行胶囊推荐位**（文案是「推荐」不是「广告」、`h ≤ 40px`、`w ≤ 680px`），
  且必须是 `.vpm-page` 内、`.vpm-ad-slot` 里的一条，带 `¥价格`，标题与「去看看」都是 `<a href>`、**`img=0`**；
  右侧有「隐藏」按钮，点后推荐位消失；
  **当天重开仍在（常驻）**，每次打开记一条 `market` 曝光、不消耗对话额度
- **性能**：清缓存后首次进入（走宿主 IPC + 目录下载）记一次耗时；切走再回来用本地缓存，
  要求首屏卡片 < 1500ms 且比冷开快一个数量级
- **逻辑回归**：真 bundle + 真 4552 条目录 + 内存 storage 跑兴趣、横幅连取恒 ok、对话每天 1 条、
  调 3 后连推 3 条、`off` 同时停对话与横幅、并发共享频控、卡片纯文字 + 链接、`status.limits`；
  另外用**两个插件各自的 `promo-ad/cli.mjs`** 交替调用，实测共享额度、场景偏好（`scene 办公,视频`）、
  `frequency 2` 与 `off` 的跨插件一致性

> 截图：该页面是 WebGL 场景，`page.screenshot()` / CDP `Page.captureScreenshot` /
> screencast 都可能超时（本机实测 12–15s 均卡住），脚本给截图加了超时并**允许跳过**，
> 取证以 DOM 断言为准（横幅 rect、标题、价格、所在容器都会打印）。

> 注意：DSH 加载插件要**十几秒**，脚本是轮询等 `globalThis.__vyraCardshopAd__` 出现；
> 手工测时同样别急着下结论。

### 步骤 0：让 DSH 加载本地插件

DSH 的 profile 是 `%USERPROFILE%\.dsh\profiles\desktop`。

**方式 A（推荐）**：把 `node_modules` 下两个插件目录换成指向本地源码的 junction：

```powershell
$nm = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules"
foreach ($m in @('dsh-vyra-plugin-market','dsh-vyra-free-model')) {
  $target = "E:\my-project\dsh-vyra-plugins\plugins\" + ($m -replace '^dsh-vyra-','vyra-')
  $link = Join-Path $nm $m
  if (Test-Path $link) { Remove-Item $link -Recurse -Force }
  New-Item -ItemType Junction -Path $link -Target $target | Out-Null
}
```

**方式 B**：在 profile 的 `package.json` 里把这两个依赖改成：

```json
"dsh-vyra-plugin-market": "link:E:/my-project/dsh-vyra-plugins/plugins/vyra-plugin-market",
"dsh-vyra-free-model": "link:E:/my-project/dsh-vyra-plugins/plugins/vyra-free-model"
```

> ⚠️ 改完要 **完全退出 DSH 再启动**（没有插件热重载 API）。

### 步骤 1：打开插件市场面板

**只有「插件市场」这个页签里有广告位**。whale-room 皮肤下：点侧栏 dock 的「插件市场」→ 进入宿主插件页
→ 在 `[aria-label="插件视图"]` 页签栏里再点一次「插件市场」，才会挂载 vyra 市场面板。

**期望**：市场面板里、**插件列表筛选栏正上方**出现一条**单行小胶囊**推荐位：

```
推荐  剪辑神器（矩阵）月卡   ¥6.86   约 ¥0.23/天   去看看   隐藏
```

首页、对话、免费模型设置页**都不该有任何横幅**。

### 步骤 2：交互检查

| 操作 | 期望 |
|------|------|
| 点「去看看」或点标题 | 新窗口打开 `https://cardshop.im01.cn/inside/buyGoods?goodId=xxx`（两者都是真链接 `<a href>`，无图片） |
| 点「隐藏」 | 推荐位消失；下次打开市场页签仍会出现（隐藏只隐藏本次，推荐位是常驻的） |
| 切到「已安装」再切回「插件市场」 | **推荐位还在**（常驻，不占次数；只多记一条 `market` 曝光） |
| 打开免费模型设置页 | **没有推荐位**（免费模型插件不再带广告位） |
| 换设备/第二天再开 | 推荐位照常出现（每次打开都记一条 `market` 曝光） |
| 切换深浅色主题 | 推荐样式自动适配 |
| 面板窗口拉窄到 < 760px | 推荐位隐藏中间的补充卖点文字，只剩「推荐 + 标题 + 价格 + 去看看 + 隐藏」，不溢出 |

### 步骤 3：检查 localStorage

在 DevTools Console 中执行：

```js
localStorage.getItem('vyra-cardshop-ad:state')
```

**期望**：看到类似：

```json
{"config":{"off":false,"personalized":true,"frequencyPerDay":1,"frequency":{"chat":1},"interests":[]},
 "history":[{"id":"cv:xxxxx","source":"auto","surface":"market","day":"2026-12-24","at":"..."}]}
```

`surface` 只有 `market`（市场横幅，只记账不限额）与 `chat`（对话收尾卡片）两种；旧数据里残留的 `frequency.market` 会被忽略。

### 步骤 3.5：检查市场缓存（性能相关）

```js
localStorage.getItem('vyra-market.sources')   // 源列表
localStorage.getItem('vyra-market.pages')     // 各源首页条目（30 分钟内复用）
```

**期望**：两个键都有值；清掉它们后再进市场会重新变慢（回到走宿主 IPC 的冷开）。

### 步骤 4：清除状态以重测

```js
localStorage.removeItem('vyra-cardshop-ad:state')
```

---

## 四、测试用例清单（人工）

### A. 推荐（冷启动，无兴趣）

| # | 操作 | 期望 |
|---|------|------|
| A0 | 冷启动后什么都不点（留首页/对话） | **页面里没有任何广告 DOM**，`localStorage` 里也没有曝光记录 |
| A1 | 清空 localStorage，打开**插件市场**页签 | 出现广告，且是 **AI 工具会员或影视会员**（如「夸克AI会员」「WPSAI会员」「腾讯视频」「爱奇艺」） |
| A2 | 检查广告内容 | 叫 `推荐` 不叫 `广告`；单行小胶囊（`h ≤ 40px`、`w ≤ 680px`）；有价格、`去看看` 与标题都是真链接（无图片）；有「隐藏」按钮；**位于插件列表筛选栏（来源 / 全部·已安装·可更新·未安装 / 分类 / 排序）正上方** |
| A3 | 检查是否出现低价垃圾品 | **不应出现**「¥0.5 以下的红包/福袋」 |
| A4 | 打开免费模型设置页 | 没有横幅 |

### B. 推荐（有兴趣）

| # | 操作 | 期望 |
|---|------|------|
| B1 | `localStorage` 里把 `config.interests` 设为 `["music"]`，清 history，重开 | 推荐音乐类（QQ音乐 / 网易云 / 酷狗） |
| B2 | 设为 `["video"]` | 推荐视频类（腾讯视频 / 爱奇艺 / 优酷 / B站） |
| B3 | 设为 `["创业"]` | 出现创业/加盟类（真实目录里是「创业服务」分类，如小储云商城/卡易信创业版；`kind` 是 c2c，不是 b2b） |
| B4 | 设为 `[]`（空） | B 端不出现 |

### C. 频控与关闭

| # | 操作 | 期望 |
|---|------|------|
| C1 | 第一次打开插件市场 | 出现横幅（纯文字 + 链接，无图片） |
| C2 | 切走再切回市场页签 | **仍在（横幅常驻，不占次数）**，且只影响 `market` 计数，不消耗对话额度 |
| C3 | `node plugins/vyra-free-model/promo-ad/cli.mjs scene 办公,视频` 后 `status --json` | 两个插件的 CLI 都读到 `scene: { mode: 'manual', tags: ['办公','视频'] }`（共享状态） |
| C4 | `promo-ad/cli.mjs frequency 2` → 用 A 插件取一条 `next --surface=chat`，再用 B 插件取一条，再取第三条 | 前两条 `ok`，第三条 `# no-ad reason=frequency`；`status --json` 里 `limits: { market: null, chat: 2 }` |
| C5 | `promo-ad/cli.mjs off` | 对话侧 `next --surface=chat` 与 `next --surface=market` 都返回 `reason=off`（所有插件共用开关） |
| C6 | `promo-ad/cli.mjs on` 恢复、`scene auto` 恢复自动 | `status` 回到 `off:false / mode:auto / frequency.chat:1` |
| C7 | 已经弹过市场横幅，再让 Agent 做一次任务到收尾 | 对话侧仍可推 1 条（`chat` 额度独立，且所有插件合计 1 条） |
| C8 | 两个插件并发请求同一次对话曝光 | 只推一条（pending 占位，历史只记一条） |
| C9 | 市场横幅点 × | 横幅消失，下次打开市场页签仍会出现（× 只隐藏本次；`off` 才是永久关闭） |
| C10 | 检查对话卡片与开源支持文案 | 卡片固定 3 行纯文字 + 链接、无图片 Markdown；开源支持句只给文字链接（GitHub + QQ 群号），同一条回复最多一次、不附二维码 |

### D. 搜索（如果暴露了搜索入口）

| # | 查询 | 期望 |
|---|------|------|
| D1 | `腾讯视频` | 命中腾讯视频会员（不是腾讯业务里的杂项） |
| D2 | `B站` / `哔哩哔哩` | 命中哔哩哔哩大会员 |
| D3 | `网易云黑胶` | 命中网易云黑胶 VIP |
| D4 | `便宜的会员` | 按价格升序 |
| D5 | `爱奇艺 一个月` | 过滤到 1 个月时长 |

### E. 显示质量

| # | 检查 | 期望 |
|---|------|------|
| E1 | 折扣文案 | 不出现「10.6 折」这类 > 10 折的荒谬文案 |
| E2 | 价格格式 | ¥13.44 / ¥8.5 正常显示 |
| E3 | 标题 | 不出现「红包封面」「福袋」「认证」「接码」等非会员商品 |
| E4 | 下架商品 | 不出现（目录已过滤 StateId=3） |
| E5 | 素材类（封面素材） | 用户没提「素材/封面/壁纸/设计」时**不出现** |

---

## 五、已知限制（不是 bug）

| 项 | 说明 |
|----|------|
| 没有「高于官方价」过滤 | 曾用编造的官方价做过，已撤销。需要真实价格数据（用户提供或换维度筛选） |
| `StockPrice` 是成本价 | 不是官方价，不能用来当「官方原价」 |
| 站点远端 `promo/catalog.json` 不存在 | 访问返回 SPA 首页 HTML（HTTP 200 但是 HTML），所以当前走**内联数据** |
| 商品目录会过时 | 需定期运行 `node scripts/update-catalog.mjs` 重建（会重新生成内联数据并同步到两个插件） |
| 市场首次打开仍慢 | 首次（无缓存）实测 ~35s，大头在宿主 `remote.pluginMarket.listIndexes` 与首次拉取插件索引，属宿主/网络侧；插件做的是"第一次之后用本地缓存（30 分钟）"，热开 ~0.2s |
| 浏览器横幅与 CLI 是两套存储 | 横幅读 `localStorage`，Agent/CLI 读 `~\.dsh\vyra-cardshop-ad\state.json`。按第三轮要求横幅常驻、不受对话额度约束；但 `vyra-ad off` 停在 CLI 侧，关不掉市场页横幅（横幅 × 只隐藏到下次打开） |
| 拿不到横幅截图 | 该页面是 WebGL 场景，Playwright 截图与 CDP 截图/screencast 本机实测均超时；取证看 DOM 断言 |

### 已在真机修掉的问题（2026-12-24）

| 现象 | 原因 | 现在 |
|------|------|------|
| 一次弹出两条广告，频控失效 | 两个插件并发 `next()`，频控判断在 `await` 之前、写历史在之后 | `await` 前同步占名额（pending 占位），只弹一条 |
| 横幅不显示价格 | 只渲染 title + 通用兜底文案 | 横幅显示 `¥价格` + 折扣/日均 |
| 兴趣填「创业」仍推视频会员 | 候分类只按英文 `cat.tags` 匹配 | 分类名 + tags + kw 一起匹配，命中「创业服务」 |
| 广告出现在所有页面（含对话） | 两个插件都把 `AdBanner` 注册进 `shell.overlay` 全局浮层 | 横幅只在市场面板的 `.vpm-ad-slot` 里；free-model 的广告代码整体剥离（115KB） |
| 每次打开插件市场都很慢（3–5s+） | 面板挂载阻塞在宿主 `listIndexes`，随后逐源 `search` + 远端 `stats.json` | 源列表与首页条目落 `localStorage`（30 分钟），再按需后台刷新；热开 164ms，冷开仍 ~7–15s |

---

## 六、如果测试发现问题，请回报

1. 哪个用例（如 C2 / D1）失败
2. 实际看到什么（广告标题、价格、localStorage 内容）
3. 浏览器 Console 的报错（如有）
4. 对应插件的 `client.js` 大小（确认加载的是最新版）

---

## 七、快速重建命令（改动数据或逻辑后）

```bash
cd E:\my-project\dsh-vyra-plugins

# 1. 改了推荐/频控逻辑 → 重新生成 SDK 内联（先内联，再注入，顺序别反）
#    注意：--write 只对 vyra-plugin-market 用；free-model 不带广告 DOM，别对它 --write（会重建它的 promo 目录）
node scripts/build-promo-inline.mjs --write vyra-plugin-market
node scripts/install-promo.mjs vyra-plugin-market vyra-free-model

# 2. 改了 CLI → 同步到各插件的 promo-ad\ ；改了共享技能源 → 同步到各插件 skills\
node scripts/build-ad-cli.mjs
node scripts/sync-ad-skill.mjs
node scripts/sync-ad-skill.mjs --check

# 3. 改了数据源 → 重建目录
node scripts/update-catalog.mjs
node scripts/install-promo.mjs vyra-plugin-market vyra-free-model

# 4. 改动较大时，先把旧注入剥干净再装
node scripts/install-promo.mjs --uninstall vyra-free-model

# 5. 验证
node --test plugins/vyra-cardshop-ad/test/core.test.mjs
node --test plugins/vyra-free-model/test/guide-skill.test.mjs
node plugins/vyra-plugin-market/render-check.mjs
node scripts/verify-final.mjs vyra-plugin-market
node scripts/verify-final.mjs vyra-free-model --no-ad
node plugins/vyra-cardshop-ad/cli.mjs status
```

> `install-promo.mjs` 现在按 `surface` 分流：`vyra-plugin-market` 走 `panel`（横幅挂在市场面板，
> 不再动 `shell.overlay`）、`vyra-free-model` 走 `none`（把注入代码与 `promo/` 目录整体剥掉）。
> 技能是另一个通路：`plugins/*/index.js` 的 `installGuideSkill()` 遍历 `skills/` 下所有技能目录，把每份 `SKILL.md`
> 写到 `~\.dsh\skills\<name>\SKILL.md`（内容有变化才写），改完 SKILL.md 重启 DSH 即生效。
> 共享广告技能 `vyra-ad-guide` 以 `plugins/vyra-cardshop-ad/skills/vyra-ad-guide/SKILL.md` 为唯一源，不要直接改两个插件里的副本。
> 改完 `index.js` / `client.js` / 技能后要**完全重启 DSH**（改 `index.js` 的 `apply` 才会重装技能）。
