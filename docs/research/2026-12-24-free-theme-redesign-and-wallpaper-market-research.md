# dsh-vyra-free-theme 重设计前调研：改造基线 · 壁纸资源 · 主题壁纸市场技术方案

> 日期：2026-12-24 ｜ 阶段：调研（未动代码）
> 前置：外观类 DSH 插件 Top 5 调研已交付（`dsh-wallpaper-engine` / `dsh-deep-whale` / `dsh-claude-style` / `dsh-bloom-theme` / `dsh-boot-suite`）。
> 本文回答三件事：**① 选谁做改造基线 ② 哪些壁纸资源能合法封装 ③ 主题壁纸市场长什么样、怎么实现。**

---

## 0. 结论先行（TL;DR）

| 问题 | 结论 |
|---|---|
| 改造基线 | **`webkubor/dsh-bloom-theme`（MIT，v0.35.0，★391，npm 月下载 15,147）**，已克隆到 `.cache/refs/dsh-bloom-theme`（commit `c4dc4a7`，检出 7.4 MB） |
| 为什么不是 `dsh-claude-style` | 体量 1600 文件 / 16 万行（含 497 个测试文件），改造 = 换引擎，不是改插件；仅作参考 |
| 还可以白拿的参考 | `dsh-skin-rotation`（轮换状态机 / 回滚 / 历史）＋ `dsh-wallpaper-rotation`（壁纸图层 / 双层淡入 / 暗色监听） |
| 产品形态 | **1 个内核（主题引擎）＋ 1 个内容层（市场索引 + 主题包）＋ 1 个编排层（自动切换 + Agent Skill）**，不做第二套 UI、不做 AI 生图 |
| 资源红线 | **Unsplash / Pexels / Pixabay / Coverr / Wallhaven / Bing 每日都不允许「打包进壁纸市场再分发」**（Pexels API 文档原文直接点名 *wallpaper app* 不行） |
| 可行资源池 | 自有/AI 生成 ＋ 明确 MIT/CC0 的 GitHub 开源壁纸仓 ＋ NASA（公有领域）＋ Wikimedia Commons（逐文件许可）＋ Openverse（只过滤 CC0/CC BY） |
| 市场分发 | 静态 `index.json`（放 GitHub Pages / jsDelivr / Cloudflare Pages）＋ 签名清单 ＋ 主题包 `zip`（只含 json + 图片 + 视频）＋ 本地缓存目录 |
| 自动切换 | 触发源：**Agent** / 手动 / **心情标签** / 时段 / 季节 / 系统明暗 / 周期轮转；统一规则引擎 + 绝对时间槽（不补触发）+ 失败回退 |
| 体量目标 | 源 ≤ 3,000 行、client bundle ≤ 120 KB、切主题 ≤ 100 ms、安装→生效 ≤ 60 s、对比度 30/30 ≥ 4.5:1 |

---

## 1. 改造基线：已下载项目与选型

### 1.1 已下载到 `.cache/refs/`（整目录被 `.gitignore:98` 忽略，不会入库）

| 目录 | 仓库 | 许可 | ★ | npm 月下载 | commit | 检出大小 | 用途 |
|---|---|---|---:|---:|---|---:|---|
| `.cache/refs/dsh-bloom-theme` | `webkubor/dsh-bloom-theme` v0.35.0 | MIT | 391 | 15,147 | `c4dc4a7`（2026-12-24） | 7.4 MB（sparse：src/scripts/docs/test/lib/locale/skills/assets） | **改造基线** |
| `.cache/refs/dsh-claude-style` | `Nwflower/dsh-claude-style` v0.23.5 | 见仓库 | 915 | 58,053 | `e15a570`（2026-12-23） | 21.1 MB（全量） | 参考：monorepo 分层 / docs/adr |
| `.cache/refs/dsh-skin-rotation` | `luoyuejun9/dsh-skin-rotation` v2.0.1 | MIT | — | — | `7e42c4b`（2026-10-11） | 0.1 MB（仅根文件） | 参考：轮换状态机 / 历史 / 回滚 |
| `.cache/refs/dsh-wallpaper-rotation` | `h2682503133/dsh-wallpaper-rotation` v0.2.8 | MIT | — | — | `7327a7d`（2026-10-26） | 仅根文件 | 参考：壁纸图层 / 淡入 / 暗色监听 |

复现（git 走本机 10808 代理）：

```powershell
git clone --depth 1 --filter=blob:none --sparse https://github.com/webkubor/dsh-bloom-theme .cache/refs/dsh-bloom-theme
git -C .cache/refs/dsh-bloom-theme sparse-checkout set src scripts docs test lib locale skills assets/icon.svg
```

### 1.2 为什么是 bloom

| 维度 | bloom 现状（读源码所得） | 对本次改造的意义 |
|---|---|---|
| 体量 | `src` 44 文件 13,033 行 TS；`test` 40 文件 6,105 行；零运行时依赖（devDeps 仅 esbuild/playwright/react/typescript） | 能看懂、能全量重构、能过对比度回归 |
| 主题模型 | `src/palette.ts`：**15 套 OKLCH 双轨配色**（`accentL/D` 可读轨＋`morandi` 气质轨），`src/tokens.ts` 生成全套 `--dsw-*` token；15×2=30 组对比度全 ≥ 4.5:1 | 「主题 = 数据」已经成型，**直接扩成 Theme Pack schema 就行** |
| 已有循环 | `src/rotation.ts`：`ROTATION_MINUTES=[0,5,15,30,60]`、`localStorage` 持久、`document.hidden` 暂停、监听 `visibilitychange` | 自动切换只差「规则 + 内容池」，不需要从零写 |
| 季节/背景 | `src/season.ts`（8 KB，季节×时段）、`src/css/background.ts`（漫天星辰/代码矩阵/不显示） | 季节触发的现成素材；但要**砍掉代码矩阵等四不像包袱**（见 §1.4） |
| 扩展口 | `src/index.ts` 注册 host 端点（`/api/bloom/dsh-version`、`/api/bloom/home-stats`）；`skills/bloom-web-ui/SKILL.md` | 「Host 端点 + Skill」的 Agent 写路径已有先例，照抄结构即可 |
| 设置页 | `src/settings.ts` + `src/css/switcher.ts`（68 KB）顶栏切换器 + 设置分区 | 市场 UI 直接挂进同一分区，不新造入口 |
| 工程化 | `DESIGN.md`（视觉契约）、`AGENTS.md`、`contrast.config.json`、`scripts/check.mjs`、`test:browser` | 有一整套验收基线，准商业产品需要的“回归闸门”现成 |
| 定位干净 | llms.txt 自述「只做界面主题，不提供壁纸」 | **留白正好**：壁纸/市场是增量，不冲突 |

### 1.3 从另外三个仓库借的部件

| 来源 | 借什么 | 落点 |
|---|---|---|
| `dsh-skin-rotation` | 启动时按策略换肤；皮肤池状态（compatible/excluded/incompatible/unavailable）；轮换历史（时间、from→to、trigger）；一键恢复上一个成功项；state 带 `schemaVersion` 迁移；崩溃安全写 | 自动切换状态机 + 历史 + 迁移（§6） |
| `dsh-wallpaper-rotation` | 壁纸层用 `position:fixed` 插在 `[data-shell-overlay]` 首位、位于内容之下；双图层 opacity 交叉淡入、切前预加载；半透明表面读 `--dsw-alias-bg-base` 原值再 `color-mix`；`MutationObserver(body[data-ds-dark-theme])`；host 配置端点回环 + 同源校验 + 路径防穿越；卸载后完全恢复 | 壁纸渲染层 + Host 文件缓存端点（§7） |
| `dsh-claude-style` | `docs/ARCHITECTURE.md` / `adr/` / `skin.json` / `cordis.patch.yml` 的文档与清单组织 | 新包的文档结构、ADR 习惯 |

### 1.4 对 bloom 的改造清单（拿它做什么 / 砍什么）

**保留（约占 60% 代码）**：`palette.ts`、`tokens.ts`、`theme-tokens.ts`、`appearance.ts`、`settings.ts` 骨架、`version.ts`、`teardown.ts`、`share-capture.ts`、对比度测试。

**改造（增量）**：

1. `palette.ts` 的 15 套配色 → 抽成 **内置 Theme Pack**（`packs/official/*.json`），配色不再是代码常量而是可被市场包覆盖的数据。
2. `rotation.ts` 的「定时随机」→ **规则引擎**（心情/时段/季节/周期/Agent）。
3. `css/background.ts` 的星星/矩阵 → **壁纸层**（图片 / 视频 / 渐变 / 纯色 4 种 source）。
4. `settings.ts` → 加一页 **市场**（列表 / 预览 / 试穿 10 秒 / 安装 / 卸载 / 更新 + 许可署名页）。
5. `index.ts` → 加 host 端点：`/api/vyra-theme/{state,apply,install,uninstall,market,assets/*}`（回环 + 同源）。
6. `skills/bloom-web-ui` → `skills/vyra-theme`：让 Agent 能 `list / apply mood:calm / install <id>`。

**砍掉（避免再长成“四不像”）**：代码矩阵/水波纹/打字星辉/Home Studio 统计面板/季节霜边等「彩蛋型」动效、任何 AI 生成调用、ffmpeg 转码、图库上传、品牌位替换、22+ CLI 命令、Desktop 特判。

**新增约束**：包体从 `lib/client.js`（现 216 KB 是旧 vyra 的）压回 **≤ 120 KB**；新包不引入任何运行时 npm 依赖（bloom 已是 0 依赖，保持）。

---

## 2. 产品定义：它到底是什么

> 一句话：**DSH 的「主题与壁纸商店 + 自动换肤」——装一次，界面每天自己变，不满意可以一句话让 Agent 换。**

沿用 `dsh-appearance-plugin-single-positioning` 经验：**一个包只做一件清晰的事**。于是三层，各自独立可卸：

```
┌─────────────────────────────────────────────────────────────┐
│  Layer 3  自动切换编排 (Auto-Orchestrator)                    │
│  规则引擎 · 触发源(Agent|心情|时段|季节|明暗|周期) · 历史/回滚    │
├─────────────────────────────────────────────────────────────┤
│  Layer 2  主题壁纸市场 (Market)                               │
│  index.json · 主题包(.vyratheme=zip) · 签名 · 缓存 · 生命周期    │
├─────────────────────────────────────────────────────────────┤
│  Layer 1  主题引擎 (Core, 改造自 bloom)                       │
│  token 生成 · 玻璃材质 · 壁纸图层 · 对比度守卫 · 设置页           │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 需求清单（Must / Should / Won't）

| 级别 | 需求 | 验收口径 |
|---|---|---|
| **Must** | 内置 ≥ 8 套主题（bloom 15 套里精选），明暗双模式，30/30 对比度 ≥ 4.5:1 | `npm run check` 对比度用例全绿 |
| **Must** | 设置页「主题」分区：浏览 / 预览 / 应用 / 自动切换开关 | 安装到看见效果 ≤ 60 s（新用户） |
| **Must** | 应用主题 ≤ 100 ms（纯 CSS 变量切换，不刷新） | 切换函数同步完成，性能打点 |
| **Must** | 壁纸层：图片 / 视频 / 渐变 / 无，4 种 source；明暗各一张 | 截图对比；卸载后 DOM 完全还原 |
| **Must** | 主题包导入导出（本地文件 + 市场 id） | 导出的包在另一台机器可 1 步导入 |
| **Must** | 市场：列表 / 搜索 / 详情 / 安装 / 卸载 / 更新 / 失效回退 | 断网时市场降级为本地缓存列表，不白屏 |
| **Must** | 自动切换：心情 / 时段 / 季节 / 周期 4 种规则 + 手动与 Agent 立即切换 | 规则命中后 ≤ 1 s 生效；跨天不重复触发 |
| **Must** | Agent 入口：`skills/vyra-theme/SKILL.md` + CLI 5 个子命令 + host 端点 | 「把主题换成适合专注的」能端到端跑通 |
| **Must** | 生命周期：安装→启用→更新→卸载→损坏回退→许可证记录 | 状态文件带 `schemaVersion`，可迁移 |
| **Should** | 市场静态索引托管（GitHub Pages）+ 内容哈希 + 可选签名 | 改一个 JSON 即可发版 |
| **Should** | 许可署名页：自动汇总第三方 LICENSE / 作者 / 来源 URL | 市场详情卡片可见 |
| **Should** | 用户本地壁纸导入（图片/视频） | 不进市场、不上传、不联网 |
| **Won't** | AI 生图 / ComfyUI / 视频转码 | — |
| **Won't** | 上传分享、社区投稿后台、评分评论 | 准商业 ≠ 一上来做 UGC 平台 |
| **Won't** | 皮肤换肤管美人志 / 侧栏布局 / 品牌位替换 | 拆包，不做 |

### 2.2 非功能指标

| 指标 | 目标 |
|---|---|
| 源码规模 | `src` ≤ 3,000 行（现旧 vyra 10,894 行） |
| client bundle | ≤ 120 KB（gzip 后 ≤ 40 KB） |
| 运行时依赖 | 0 |
| 安装→生效 | ≤ 60 s |
| 切主题 | ≤ 100 ms |
| 壁纸包体 | 单图 webp ≤ 600 KB（2560×1440）；视频不内置，见 §5 |
| 内存 | 视频壁纸 ≤ 1 路同时播放；`document.hidden` 立即 `pause()` |
| 隐私 | 遥测默认关；不带壁纸路径/对话内容 |

---

## 3. 主题包规范：Theme Pack v1（核心数据结构）

**主题包 = 一个 zip**，后缀 `.vyratheme`，只允许以下内容（白名单，其余一律拒收）：

```
pack.json                 # 必须，见下
palette.json              # 可选；缺省继承 pack.json 的 tokens 字段
wallpapers/
  light.webp  dark.webp   # 静态壁纸（可选）
  loop-light.mp4          # 视频壁纸（可选，≤ 15 s / ≤ 8 MB / 1080p）
thumb.webp                # 列表缩略图（必须，≤ 60 KB）
LICENSE                   # 必须；包的许可声明原文
CREDITS.md                # 必须；每张图的作者 / 来源 URL / 许可
```

> 安全：zip 解包校验 `..` 路径、绝对路径、符号链接；**禁止** html / svg / js；单包解压总大小 ≤ 40 MB；文件数量 ≤ 64。

### 3.1 `pack.json`

```json
{
  "schemaVersion": 1,
  "id": "official.ripple",                
  "name": "天青 · 雨过天青云破处",
  "version": "1.0.0",
  "kind": "theme",
  "author": { "name": "Vyra", "url": "https://github.com/…" },
  "license": "MIT",
  "minApp": "0.3.0",
  "tags": {
    "mood": ["calm", "focus"],
    "time": ["morning", "day"],
    "season": ["spring", "summer"]
  },
  "tokens": {
    "light": { "accent": "oklch(50% 0.08 240)", "bg": "…", "surface": "…", "text": "…", "morandi": "146, 168, 179" },
    "dark":  { "accent": "oklch(72% 0.12 240)", "bg": "…", "surface": "…", "text": "…", "morandi": "146, 168, 179" }
  },
  "wallpaper": {
    "light": { "file": "wallpapers/light.webp", "source": "official", "credit": "© Vyra", "license": "MIT" },
    "dark":  { "file": "wallpapers/dark.webp",  "source": "official", "credit": "© Vyra", "license": "MIT" }
  },
  "paletteFamily": "ripple",
  "featured": false,
  "changelog": "首发"
}
```

字段要点：
- `id` 用反向域名式命名空间（`official.*` / `community.*` / `local.*`），**永不回收**；升级按 `(id, version)` 唯一。
- `tags.mood` 用受控词表：`calm | focus | energetic | warm | melancholy | festive`（6 个够用，不做自由标签）。
- `tokens` 沿用 bloom 的 token 集合（`src/tokens.ts` 的输入 = 每套 palette 的字段），**不新造变量名**。
- `wallpaper.*.source` 记录来源类型：`official | cc0 | mit | nasa | wikimedia | openverse | local`；`credit` 与 `CREDITS.md` 双重留痕，市场详情页直接展示。

### 3.2 市场索引 `index.json`

静态托管，一份主索引 + 按 `id` 分片（包多了再拆），客户端启动时带 `If-None-Match` 拉取：

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-12-24T08:00:00Z",
  "baseUrl": "https://<cdn>/packs/",
  "revoked": ["community.bad-pack@1.0.0"],
  "packs": [
    {
      "id": "official.ripple",
      "name": "天青",
      "version": "1.0.0",
      "kind": "theme",
      "tags": { "mood": ["calm"], "time": ["morning"], "season": [] },
      "size": 482133,
      "sha256": "…",
      "sig": "ed25519:…",
      "donate": false,
      "url": "official.ripple-1.0.0.vyratheme",
      "thumb": "thumbs/official.ripple.webp"
    }
  ]
}
```

- **完整性**：`sha256` 必校验；`sig` 可选（官方包必签）。
- **撤回**：`revoked` 列表里的包，客户端下次检查自动降级回上一个可用主题并提示。
- **版本解析**：客户端认「已装版本 == 索引版本」为最新；不搞 semver range 依赖求解（不需要）。

---

## 4. 生命周期（准商业要求的「完整」就在这张表里）

| 阶段 | 触发 | 行为 | 失败/边界处理 |
|---|---|---|---|
| Discover | 打开设置→市场 / Agent `list` | 拉 `index.json`（带 ETag）+ 合并本地已装 | 断网 → 用上次缓存的索引，标「离线」 |
| Preview | 点卡片 | 只读 pack.json 的 tokens 做 **10 秒试穿**（不落盘），时间到或点击还原 | 试穿中途退出 → 下次启动强制还原 |
| Install | 点安装 / Agent `install` | 下载 zip → 校验 sha256/签名 → 解包白名单校验 → 落 `packs/<id>@<ver>/` → 写 `state.json` | 任一校验失败 → 拒绝并保留原状态；磁盘不足 → 提示 |
| Activate | 点应用 / 规则命中 / Agent `apply` | 注入 tokens + 壁纸层（双图层淡入）→ 写 `active` 与 `history` | 壁纸解码失败 → 退化为纯色 surface，主题仍生效 |
| Autoswitch | 定时器/事件 | 规则引擎选 pack → Activate（trigger 记入 history） | 候选全部不可用 → 保持现状并记 log |
| Update | 索引版本 > 已装版本 | 后台下载新版 → 原子替换目录（先解到 staging 再 rename）→ 保留旧版 1 个回滚槽 | 替换失败 → 删 staging，旧版不动 |
| Disable / Uninstall | 设置页 / Agent | 卸载前若为 active → 先回落到 `official.default`；删目录 + 删缓存壁纸 | 删除失败 → 标记 tombstone，下次启动清 |
| Revoked / Broken | 索引撤回、文件缺失、解包损坏 | 自动回落 + 通知（设置页红点，不弹窗打扰） | 回落目标本身损坏 → 退化到内置默认主题（永远可用的保底） |
| Migrate | `schemaVersion` 升级 | 读 state → 迁移函数表 `v1→v2→…` → 写回；备份 `state.json.bak` | 迁移抛错 → 用备份恢复 + 保留原文件 |

**持久化位置**（桌面端由 host 管，Web 端退化到 localStorage + IndexedDB）：

```
<DSH data>/vyra-theme/
  state.json            # {schemaVersion, active, auto:{...}, history:[…], installed:{id:version}, themeMode}
  packs/<id>@<ver>/…    # 解包后的包
  cache/<sha256>.bin    # 壁纸/缩略图二进制缓存（LRU，单机上限 300 MB）
  state.json.bak
```

`state.json` 关键字段：

```json
{
  "schemaVersion": 1,
  "active": "official.ripple",
  "themeMode": "system",
  "auto": {
    "enabled": true,
    "triggers": ["time", "season", "mood"],
    "mood": "calm",
    "intervalMinutes": 30,
    "avoidRecent": 5
  },
  "history": [
    { "at": "2026-12-24T08:00:00Z", "from": "official.stone", "to": "official.ripple", "trigger": "time:morning", "ok": true }
  ],
  "installed": { "official.ripple": "1.0.0", "official.stone": "1.0.0" }
}
```

---

## 5. 壁纸 / 视频资源：哪些能封、哪些碰不得

> 判定标准（只有两条）：**① 能不能随市场包再分发/自托管 ② 要不要署名/传染性许可**。  
> 以下限流数值均为 2026-12-24 从官方文档页/官方 FAQ 读到。

### 5.1 图片 / 视频源总表

| 源 | 许可 / 条款 | 免费额度 | 能自托管再分发？ | 结论 |
|---|---|---|---|---|
| **自有 / AI 生成 / 程序生成** | 自己的 | — | ✅ | **首选**：官方 8~12 套内置包全部用这条 |
| **GitHub 开源壁纸仓**（见 §5.2） | 逐仓 LICENSE（MIT/CC0 为主） | — | ✅（保留 LICENSE/作者/来源） | **次选**：官方精选打包 |
| **NASA**（images-api / APOD） | 公有领域，建议署名；APOD 个别条目的 `copyright` 字段是摄影师 | 1000 req/h（key）；DEMO_KEY 30/h、50/天；APOD 新端点 `science.nasa.gov/wp-json/wp/v2/apod-basic`，`count≤25`，**旧 API 2026-12-01 已下线** | ✅ | **可用**：入库前逐条检查 `copyright` 为空或 NASA |
| **Wikimedia Commons** | 逐文件许可（CC0/CC BY/CC BY-SA/PD），`extmetadata` 可读 | api.wikimedia.org 匿名 500/h；Action API 未认证 ≤5 req/s、并发 1；媒体下载并发 ≤2、≤25 Mbps | ✅（CC BY-SA 有传染性，需逐件署名） | **可用**：适合「东方 / 地理 / 建筑」类人工精选包 |
| **Openverse** | 聚合 CC / PD，每条带 license 与 attribution | 匿名 20 次/分、200 次/天；`page_size≤20`、最多 240 条 | ✅ 仅 CC0 / CC BY（过滤掉 NC、ND） | **可用**：只当「素材发现器」，产出仍走人工审核入库 |
| Unsplash | 免费商用、无需署名；**许可不含「编译 Unsplash 图片去复制同类/竞争服务」**；API 指南要求署名 + 触发 `download` 事件 | 30 req/h（demo）→ 50 req/h，生产审核后 1000 req/h | ❌ 不可打包再分发 | **不进市场**；最多做「用户自带 key 的在线搜索，个人使用」且需热链与署名 |
| Pexels | 免费商用、可改；**API 文档原文：不得「把 Pexels 内容做成壁纸 app」（making Pexels content available as a wallpaper app）；不得复制其核心功能** | 200 req/h、20,000 次/月（官方 FAQ 2026-12-21 确认） | ❌ 明确禁止 | **不用**（壁纸市场与它的条款正面冲突） |
| Pixabay | 免费商用；**禁止 standalone 再分发**；**禁止永久热链**（须下载到自有服务器）；API 须展示来源、缓存 24 h、禁止批量自动下载 | 100 req/60 s（按 key） | ❌ 不可作为素材来源再分发 | **不用**；最多做「在线预览」不落盘 |
| Coverr | 免费商用、可改；不得转售/打包进服务 | 无公开数值 | ❌ | **不用** |
| Mixkit | 每条例外：Free License 可商用 / Restricted 仅个人 | — | ❌ 禁止再分发 | **不用** |
| Dareful | CC BY 4.0（需署名），4K 自然/风景视频，几百条 | — | ✅（需署名） | **可选**：视频包小而精 |
| Wallhaven | 公开 API v1，未登录可用；**限流 45 次/分**（超 429），NSFW 需 key；**上传者自设许可、版权来源不统一** | 45 req/min | ❌/不明 | **不进市场**；仅可做「在线浏览不落盘」的第三方面板（默认关） |
| Bing 每日壁纸 | 非官方接口 `HPImageArchive.aspx`；图片多为 Getty/摄影师版权（`copyright` 字段可证） | 无 | ❌ 不可商用再分发 | **不用**（个人本地展示也别打包） |
| Lively Wallpaper | GPL-3.0，Windows 动态壁纸宿主（★≈20.5k） | — | 引擎参考，非素材 | 只读借鉴其「全屏/电池自动暂停」策略 |
| **webwallgl** | MIT，npm `webwallgl@3.5.0`，`oneincase/webwallgl`，浏览器的 Wallpaper Engine 场景渲染器 | — | ✅ 引擎可用 | 若以后要支持「场景壁纸」再接，v1 不做 |
| Shadertoy | 逐 shader 许可（大量 CC BY-NC-SA） | — | ⚠️ 多数不可商用 | v1 不做 |
| 用户本地文件夹 | 用户自己的 | — | ✅ 只在本机 | **必做**：本地图片/视频导入，不进市场不上传 |

### 5.2 可直接打包的开源壁纸仓（GitHub ★ 为 2026-12-24 检索快照）

| 仓库 | ★ | 许可 | 风格 | 建议 |
|---|---:|---|---|---|
| `D3Ext/aesthetic-wallpapers` | 3,753 | MIT | 极简 / 扁平 / 抽象 | ✅ 首发包 |
| `linuxdotexe/nordic-wallpapers` | 1,906 | MIT | 北欧冷色 / 风景 | ✅ 首发包 |
| `AngelJumbo/gruvbox-wallpapers` | 1,318 | 未标 → 逐图看 | Gruvbox 暖色 | ⚠️ 许可不明，不用 |
| `SniperGER/iOS-Wallpapers` | 1,881 | 无（Apple 版权） | iOS 原生 | ❌ 版权归 Apple，不用 |
| `rose-pine/wallpapers` | 607 | **CC0-1.0** | 柔和极简 | ✅ 最干净，首发包 |
| `elementary/wallpapers` | 541 | 见仓库 | 风景 | 条件可用（逐件核） |
| `vinceliuice/WhiteSur-wallpapers` | 530 | MIT | 类 macOS 风景 | ✅ 可用 |
| `manishprivet/dynamic-gnome-wallpapers` | 522 | MIT | **按时段变化的动态壁纸** | ✅ 可用 + 给「时段」触发提供现成组 |
| `makccr/wallpapers` | 466 | MIT | 杂 | 条件可用 |
| `DenverCoder1/minimalistic-wallpaper-collection` | 706 | 见仓库 / 自带随机 API | 极简 | 条件可用 |

> 打包规范：每个来源仓在 `CREDITS.md` 写明「仓库 URL + commit + LICENSE + 逐图作者（若 README 有）」，并且**只挑不涉及人物肖像/品牌 logo/同人二创**的图。

### 5.3 视频 / 动态壁纸的结论

1. **不内置视频**（版权风险 + 包体失控）。视频只走「用户本地导入」和「官方 2~3 个自有/程序生成的小循环（≤8 MB / ≤15 s / 1080p / 无音轨）」。
2. 第三方视频源里，合规且可再分发的只有 **Dareful（CC BY 4.0）**、**NASA 视频（PD）**、**Wikimedia 视频（逐件）**；Pexels / Pixabay / Coverr / Mixkit 都因「禁止再分发 / wallpaper app」出局。
3. 「程序生成动态壁纸」是最划算的商用路线：CSS 渐变流动 + Canvas/WebGL 极简粒子（自研，不碰 Shadertoy），零版权、极小体积。

---

## 6. 自动切换引擎（需求 → 规则 → 实现）

### 6.1 触发源与优先级

| 优先级 | 触发源 | 例子 | 生效时机 |
|---:|---|---|---|
| 1 | 手动（设置页点选） | 点「天青」 | 立即，且写入 `manualOverride` |
| 2 | **Agent**（Skill / CLI） | 「换个适合专注的主题」→ `apply mood:focus` | 立即；`manualOverride` 只保留到下一次规则触发（可配「锁定 N 小时」） |
| 3 | 心情（mood） | `mood=calm` | 用户改心情时 + 每轮周期轮换时在 mood 命中的候选里选 |
| 4 | 时段（time） | morning 06–11 / day 11–17 / dusk 17–20 / night 20–06 | 进入新时段后第一次评估 |
| 5 | 季节（season） | spring 3–5 / summer 6–8 / autumn 9–11 / winter 12–2 | 跨季次日 |
| 6 | 系统明暗（mode） | `system / light / dark` | `MutationObserver` 感知 `body[data-ds-dark-theme]`，只切明暗套图，不换包 |
| 7 | 周期轮转（interval） | 5/15/30/60/120 分钟 | 只在上文都没有更具体规则命中时生效 |

> 规则合成：`候选 = installed ∩ (mood 命中 or time 命中 or season 命中)`，多条件取交集，交集为空则取并集，仍为空则回退 `official.default`。

### 6.2 选片算法

1. 过滤：`available`（包完整、文件在、对比度未降级）。
2. 去重：排除最近 `avoidRecent`（默认 5）次已用过的 id（历史环）。
3. 加权：`featured` 的官方包 ×1.5；用户在设置里点过「喜欢」的 ×2；`avoid` 过的 ×0。
4. 随机：**按时间槽做种子**（`seed = hash(slot + mood)`），同一时间槽内重开浏览器结果稳定 → 可测试。
5. 写入 history（from→to, trigger, ok），失败自动 `apply` 上一成功项（skin-rotation 同款）。

### 6.3 时间与后台语义

- 定时器用 **绝对时间槽** `slot = floor(now / interval)`，不做 setTimeout 累加；`visibilitychange` 隐藏时暂停（沿用 bloom `rotation.ts`），回来时若已跨槽 → **只算一次**，不补跑。
- 系统休眠唤醒 / 跨日：先算 `slot`，与 `lastSlot` 比较，不同才评估。
- 时区：用本机 `Intl.DateTimeFormat().resolvedOptions().timeZone`，时段判断用本地时间。
- 崩溃恢复：`state.json` 每次都完整重写（tmp + rename），保留 `.bak`。

### 6.4 mood → 内置配色映射（种子数据，来自 bloom 15 套）

| mood | 首选 palette（中文名 / hue） | 时段参考 |
|---|---|---|
| calm 平静 | 黛蓝 mist(240)、天青 ripple(195)、青莲 lavender(295)、竹青 sage(115) | night、morning |
| focus 专注 | 天青 ripple(195)、竹青 sage(115)、青金 lapis(258) | day |
| energetic 有活力 | 朱砂 cinnabar(25)、桃夭 petal(350)、橙黄 tangerine(47) | morning、day |
| warm 温暖 | 琥珀 amber(70)、落霞 aurora(72)、轻黄 osmanthus(98) | dusk、autumn |
| melancholy 沉静/微丧 | 青金 lapis(258)、银红 silverrose(320)、赭石 stone(29) | night、autumn |
| festive 节气/节庆 | 朱砂 cinnabar(25)、银红 silverrose(320)、粉霞 dawn(8) | winter、spring |
| （季节兜底） | 春 草色 mint(160)/粉霞；夏 天青/竹青；秋 橙黄/轻黄/赭石；冬 黛蓝/银红 | — |

### 6.5 Agent 接入（「让 Agent 切主题」的最小可用方案）

| 部件 | 内容 | 参考先例 |
|---|---|---|
| Skill | `skills/vyra-theme/SKILL.md`：教 Agent 何时调用、有哪些 mood 词、如何回复（只说一句话，不刷屏） | bloom `skills/bloom-web-ui` |
| CLI | `vyra-theme list \| current \| apply <id\|mood:calm> \| install <id> \| auto on\|off`（5 个，不再多） | 旧 vyra 22+ 命令的反例 |
| Host 端点 | `POST /api/vyra-theme/apply {id\|mood, lockMinutes?}`；`GET /api/vyra-theme/state`；回环 + 同源校验 + 无鉴权 token 落盘 | bloom `src/index.ts`、wallpaper-rotation host 配置端点 |
| 零 token 路径 | 设置页里所有操作（点选、自动开关、市场安装）**不经过 LLM**，不需要 Agent 参与 | `dsh-wallpaper-engine` 的卖点对照 |

---

## 7. 技术选型对照（推荐 + 备选）

| 主题 | 推荐 | 备选 | 不选的理由 |
|---|---|---|---|
| 主题渲染 | CSS 自定义属性注入（bloom `tokens.ts` 原样） | 注入 `<style>` 整段覆盖 | 运行时重算全表 → 慢、卸载难 |
| 壁纸层 | `position:fixed` 双 `<div>` 背景层，插在 `[data-shell-overlay]` 首位；opacity 交叉淡入 600 ms；切前 `new Image()` 预加载 | `<body>` background-image | 会挡 DSH 自身弹层、卸载不净 |
| 视频壁纸 | `<video muted loop playsinline preload="metadata" poster>`；`document.hidden` / `prefers-reduced-motion` 时暂停并换静态 poster | WebGL 场景 | v1 不做引擎级功能 |
| 二进制缓存 | Host 文件系统目录 + `/api/vyra-theme/assets/<sha256>` 回环读取 | IndexedDB / data URL | data URL 撑爆 localStorage；跨端不同步 |
| 市场索引 | 静态 `index.json`（GitHub Pages / jsDelivr / Cloudflare Pages） | GitHub API 直查 Releases | 匿名限流 60/h、CORS/网络不稳（本机实测 api.github.com 已 403） |
| 包分发 | GitHub Releases 托管 `.vyratheme` zip，`index.json` 给相对 URL | npm 包内含资源 | npm 包体膨胀、发版慢，且市场要能热更新 |
| 完整性 | `sha256` 必校验 + 官方包 Ed25519 签名（`node:crypto` 验证，无依赖） | 仅 HTTPS | 无法防 CDN/镜像篡改 |
| 设置存储 | Host JSON 文件（桌面）+ localStorage 兜底（Web） | 仅 localStorage | 桌面端多窗口不同步 |
| 校验 | 复用 bloom `scripts/check.mjs` + `contrast.config.json`，再加「pack.json schema 校验」「zip 白名单」「tokens 完整性」 | — | — |
| 包体构建 | esbuild 单文件 IIFE（bloom `scripts/bundle.mjs`） | tsc 直出 | 体积不可控 |

---

## 8. 准商业化收口

| 维度 | 做法 |
|---|---|
| 内容分层 | `official.*`（签名、随包发布）→ `community.*`（人工审核后进索引，标「社区」）→ `local.*`（用户导入，永不上传） |
| 信任链 | 官方包签名；社区包 sha256 + 审核记录；`revoked` 撤回列表；索引 `generatedAt` 时间戳 |
| 版本与兼容 | 包 `minApp`；`schemaVersion` 迁移函数；插件自身 semver（首个正式版 `1.0.0`） |
| 署名合规 | 每包 `LICENSE` + `CREDITS.md`；设置页「许可与署名」聚合页；CC BY / CC BY-SA 自动带署名与许可链接；禁止组合 NC 素材 |
| 离线兜底 | 内置 `official.default`（永远在 bundle 里，不走网络）；市场断网用缓存；壁纸解码失败退纯色 |
| 可观测（可选） | 默认关；只上报事件名（install / activate / fallback / crash）+ 版本，不上报 id 之外的任何路径、不上报壁纸内容 |
| 变更治理 | `CHANGELOG.md` + `docs/adr/` 记录关键决策（照 `dsh-claude-style` 的 `docs/adr`） |
| 增长钩子 | 市场详情卡片可「分享主题包文件」；README 一句话安装；`llms.txt` 给 Agent 读 |

---

## 9. 里程碑（建议）

| 阶段 | 交付 | 出口标准 |
|---|---|---|
| M0 ✅ 调研 | 本文 + `wallpaper-sources.json` + 4 个参考仓已克隆 | 你确认基线与红线 |
| M1 骨架 | `plugins/vyra-theme-studio`：以 bloom 为内核，15 套 palette 抽成官方包；砍彩蛋；bundle ≤ 120 KB | `npm run check` 绿；设置页能切 |
| M2 市场 | `index.json` + pack schema + zip 校验 + host 资产端点 + 安装/卸载/更新/回退 | 本地起静态站，端到端装一个包 |
| M3 自动切换 + Agent | 规则引擎、mood/time/season/interval、state 迁移、Skill + CLI + host apply 端点 | 说一句「切成专注主题」生效；跨天不重复 |
| M4 商业化收口 | 签名、revoked、CREDITS 聚合页、卸载还原测试、README/llms.txt、首版发布 | 真机（桌面 + Web）冒烟通过 |

**开工前需要你拍板 3 件事**：

1. 基线就定 `dsh-bloom-theme`？（备选：`dsh-claude-style` 或混合）
2. 资源轨：**只做「官方自托管包（自有 + MIT/CC0 仓 + NASA + Wikimedia + Openverse 筛选）」**，还是再开一个「用户自带 key 的在线源（Unsplash/Openverse）在线搜索、仅本地缓存」？
3. 市场分发放哪：GitHub Pages（本仓 fork/独立小仓）还是先只做「插件内嵌 8 个官方包 + 本地文件导入」，远端市场 M4 再上？

---

## 10. 引用与数据来源

- bloom：`https://github.com/webkubor/dsh-bloom-theme` ｜ `https://www.npmjs.com/package/dsh-bloom-theme`
- claude-style：`https://github.com/Nwflower/dsh-claude-style`（npm `dsh-claude-style`）
- skin-rotation：`https://www.npmjs.com/package/dsh-skin-rotation` ｜ wallpaper-rotation：`https://www.npmjs.com/package/dsh-wallpaper-rotation`
- webwallgl：`https://www.npmjs.com/package/webwallgl`（v3.5.0 / MIT）
- Unsplash 文档（限流 50→1000/h、download 追踪）：`https://unsplash.com/documentation` ｜ 许可：`https://unsplash.com/license`
- Pexels API 文档（200/h、20,000/月、禁止 wallpaper app）：`https://www.pexels.com/api/documentation/` ｜ `https://help.pexels.com/hc/en-us/articles/47677890260761-Is-the-Pexels-API-free-to-use` ｜ `https://help.pexels.com/hc/en-us/articles/900005852323-How-do-I-get-unlimited-requests`
- Pixabay API 文档（100/60 s、缓存 24 h、禁永久热链）：`https://pixabay.com/api/docs/`
- NASA API（1000/h、DEMO_KEY 30/h、APOD 迁移新端点、旧接口 2026-12-01 下线）：`https://api.nasa.gov/`
- Wikimedia 限流：`https://api.wikimedia.org/wiki/Rate_limits` ｜ 机器人策略：`https://wikitech.wikimedia.org/wiki/Robot_policy`
- Openverse 限流档位：`https://docs.openverse.org/api/reference/authentication_and_throttling.html` ｜ 匿名 20/分、200/天：`https://cors.dev/guides/free-image-api`
- Wallhaven API（45 次/分）：`https://wallhaven.cc/help/api`
- 开源壁纸仓：`D3Ext/aesthetic-wallpapers`、`linuxdotexe/nordic-wallpapers`、`rose-pine/wallpapers`、`vinceliuice/WhiteSur-wallpapers`、`manishprivet/dynamic-gnome-wallpapers`、`makccr/wallpapers`、`DenverCoder1/minimalistic-wallpaper-collection`、`elementary/wallpapers`（GitHub 搜索快照 2026-12-24）
- Lively：`https://github.com/rocksdanister/lively`（GPL-3.0，★≈20.5k）
- 数据集：`docs/research/2026-12-24-wallpaper-sources.json`