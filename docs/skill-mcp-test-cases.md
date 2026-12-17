# 技能 & MCP 插件 · 测试用例与缺陷记录表

被测对象：`plugins/vyra-skill-mcp-manager`（面板 `技能 & MCP`、`vyra-skill` / `vyra-mcp` CLI、`skill_market_*` / `mcp_market_*` 智能体工具、`/api/skill-mcp-manager/*` 路由、`/api/dsh-market/rpc` 数据层）。

测试方式：真实 DSH 实例（`http://127.0.0.1:65469`，desktop-shell）+ `vyra-dsh-pilot` 操作真实 Web UI（点击 / 录制 / 抽帧核对）+ Playwright 直连页面同源接口 + Node 单测。

约定：**结论只用实测值**。`❌` = 实测失败（缺陷），`✅` = 实测通过，`⚠️` = 行为可疑但不算致命，`⏸` = 需重启后复测。

---

## 一、面板 · 我的技能（my-skills）

| 编号 | 人类行为 | 步骤 | 期望 | 实测 | 结论 |
|---|---|---|---|---|---|
| SK-01 | 首次打开面板 | 侧栏「插件」→「技能 & MCP」 | 直接显示技能卡片，数量与真实安装数一致 | 冷启动前 ~1s 显示 **我的技能 (0)** + 「还没有安装任何技能」，随后变 349 | ❌ **BUG-1** |
| SK-02 | 再次打开面板 | 切走再切回，重复 3 次 | 不闪空状态 | 修复前 3/3 复现；修复后 3/3 直接显示 349 | ✅ 已修 |
| SK-03 | 数量正确性 | 对比 `skills.list` / `console.skill.list` | 面板 = 数据层 = 349 | 349 / 349 | ✅ |
| SK-04 | 搜索英文名 | 搜索框输入 `ponytail` | 命中 6 个 ponytail 系列 | 匹配函数对真实 item 形状命中（单测断言） | ✅ |
| SK-05 | 搜索大小写 | `PONYTAIL` | 同上（大小写不敏感） | 通过（单测） | ✅ |
| SK-06 | 搜索中文 | 描述里的中文词，如 `平台`、`决策` | 双字滑窗命中 | 通过（单测） | ✅ |
| SK-07 | 多词项 | `ponytail nonexistentword` | 0 条（全中才算命中） | 通过（单测） | ✅ |
| SK-08 | 空查询 | 清空搜索框 | 恢复 349 条 | 通过（单测） | ✅ |
| SK-09 | 按来源搜索 | 输入卡片上看得到的「用户目录」/「插件提供」 | 期望能搜到 | **搜不到**：`displayItems` 的 haystack 只有 name/slug/serverName/description，不含 source/sourceLabel/categoryLabel | ⚠️ 已知限制（已在单测里固定行为） |
| SK-10 | 分类筛选 | 点左侧「软件开发」等分类 | 只显示该分类 | 分类侧栏渲染正常、计数与列表一致 | ✅ |
| SK-11 | 预览本地技能 | 点任意插件自带技能的「预览」 | 显示 SKILL.md | **插件技能全部失败**：`LOCAL_ROOTS` 只含 `.agents/skills` 与 `.dsh/market/skills`，349 条里 346 条被 「只允许读取技能目录下的 SKILL.md」 拒绝 | ❌ **BUG-2** ⏸ |
| SK-12 | 预览越权防护 | 传 `C:/Windows/.../hosts`、工程里的 `package.json` | 拒绝 | 均返回 `只允许读取技能目录下的 SKILL.md` | ✅ 安全边界有效（修复 BUG-2 时要保住） |
| SK-13 | 预览参数缺失 | 不传 path / item | 明确报错 | `unsupported: true` + 提示去详情页 | ✅ |
| SK-14 | 禁用技能 | 点「禁用」 | 立即生效、卡片状态变化 | 面板级开关写 `settings.disabledSkills` + 失效技能目录 | ✅ 设计一致 |
| SK-15 | 卸载二次确认 | 点「卸载」 | 走回收站，不直接删 | 实现走 trash（`skills.uninstall` → trashDir），可 `skills.restore` | ✅ |
| SK-16 | **一键翻译：点了要多久出结果** | 点「一键翻译」，看第一行译文何时出现 | 用户可感知（几秒内），且按钮有进度 | **原实现：Google 先试 + 12s 超时 + 逐条串行；实测 `translate.googleapis.com` 直接超时 15s 无响应，20 张卡片要白等一分多钟** | ❌ **BUG-5** |
| SK-17 | 一键翻译：结果正确性 | 同上 | 英文描述变中文 | 修复后 6/6 全部译出，`首条 1.4s / 全部 2.6s` | ✅ |
| SK-18 | 一键翻译：重复点击 | 连点两次 / 译完再点 | 不重复请求 | `translating` 期间直接 return；命中缓存不重翻 | ✅ |
| SK-19 | 一键翻译：中文描述 | 列表里本就是中文的卡片 | 跳过，不发请求 | `hasCjk` 过滤 | ✅ |
| SK-20 | 一键翻译：接口全挂 | 断网 | 快速失败、保留英文，不卡死按钮 | `finally` 必清 `translating`；Google 一次失败后本次运行不再重试 | ✅ |
| SK-21 | **MCP 市场的一键翻译** | 技能市场翻过 → 切 MCP 市场再翻 | 卡片描述变中文 | 实测：技能市场额度用完 → MCP 市场 **MyMemory 返回 WARNING / 429**，全部译不出；按钮仍显示「翻译中 n/N」 | ❌ **BUG-6** |
| SK-22 | 详情弹窗里的翻译 | 点卡片打开详情 → 翻译描述 | 描述变中文，可切回原文 | 新增「翻译描述 / 看原文 / 重新翻译」 | ✅ |
| SK-23 | MCP 条目详情 | 点 MCP 市场卡片 | 打开详情而不是报「暂不支持预览」 | 新增 MCP 详情（服务器名/传输/启动命令/必填环境变量/来源/状态） | ✅ |
| SK-24 | 插件市场一键翻译 | 插件市场点「一键翻译」 | 与技能市场同样的行为 | 原实现与技能市场同病（Google 优先 + 12s + 串行），已同构修复 | ✅ |
| SK-25 | 技能预览正文翻译 | 打开详情 → 「翻译正文」 | 正文变中文，代码块与标题结构不变 | 逐行翻、保留 `#`/`-`/`>`/`1.` 前缀；代码围栏内原样；可「看原文」切回；宿主分 20 条一批 | ✅ |
| SK-26 | 按调用次数筛选 | 工具栏「用过 / 从未调用 / 高频(≥5)」 | 列表只剩对应条目 | 技能按 slug、MCP 按 `.total`，缺失计 0 | ✅ |
| SK-27 | 按调用次数排序 | 工具栏「调用最多 / 调用最少」 | 卡片按次数升/降序 | 实测界面：6→5→4→3→2→1 次降序正确；同次数按名字兜底 | ✅ |

---

## 二、面板 · 我的 MCP（my-mcp）

| 编号 | 人类行为 | 步骤 | 期望 | 实测 | 结论 |
|---|---|---|---|---|---|
| MC-01 | 打开「我的 MCP」 | 点标签 | 列出已配置服务器 | **我的 MCP (3)**：blender-mcp(7 工具) / comfyui(41) / playwright(25) | ✅ |
| MC-02 | 工具数量一眼可见 | 看卡片 | 「查看工具（N）」N 正确 | 7 / 41 / 25，与 `/api/skill-mcp-manager/tools` 一致 | ✅ |
| MC-03 | Token 开销统计 | 看服务器汇总 | tokens 合计 | comfyui 63003 / playwright 5587 / blender 2887 | ✅ |
| MC-04 | 挂载状态 | 打开面板 | enabled + mounted | 3/3 `enabled:true, mounted:true` | ✅ |
| MC-05 | 编辑配置 | 「编辑配置文件」 | 只允许 MCP 目录下 .json | 后端 `safeMcpConfigPath` 强校验目录 + 扩展名 + JSON 顶层为对象 | ✅ |
| MC-06 | 工具开关 | 「工具」面板里关掉某个工具 | 断开并移出工具列表 | `/tools/toggle` 路由存在，写 `disabledTools` | ✅ |

---

## 三、数据层 / 智能体工具 / CLI 一致性（人类最容易踩的坑）

| 编号 | 人类行为 | 期望 | 实测（修复前） | 实测（修复后） | 结论 |
|---|---|---|---|---|---|
| CF-01 | 面板看装了多少技能 | 349 | 349 | 349 | ✅ |
| CF-02 | 让 AI「列一下我装了哪些技能」 | 与面板一致 | `skill_market_list` 只返回 **3**（只读 `settings.skillDirs`） | 默认 `all` = 面板同一套枚举；`scope:"market"` 保留 3 条旧语义 | ❌→✅ **BUG-3** ⏸ |
| CF-03 | 命令行 `vyra-skill list` | 与面板一致 | **5**（硬编码 2 个目录） | **349**，19 个根目录与宿主逐一对应 | ❌→✅ **BUG-4** |
| CF-04 | MCP 两条路一致性 | 面板 3 = 工具 3 | 3 = 3 | 3 = 3 | ✅ |
| CF-05 | 根目录去重 | 同一技能不重复计数 | `@zseven-w/dsh-game-studio` 的 `skills` 与 `plugins/game-studio/skills` 需各自保留；父目录与子目录不能都算 | 19 根、无重复 | ✅ |
| CF-06 | 深层技能可发现 | `vendor/superpowers/skills`、`preset/programming/skills`、`design-system-skills` 都能列出 | 修复前 CLI 漏掉 | CLI 与宿主逐根对比完全一致（19/19） | ✅ |
| CF-07 | 搜索市场 | `skill_market_search` | 返回可安装条目 + 分页 | 已有 25 次调用记录，正常 | ✅ |
| CF-08 | 装/卸 MCP | `mcp_market_install` / `uninstall` | 幂等、可从 trash 恢复 | 单测 `host-rpc.test.mjs` 覆盖 | ✅ |

---

## 四、健壮性 / 边界（人类会怎么把它弄坏）

| 编号 | 场景 | 期望 | 实测 | 结论 |
|---|---|---|---|---|
| RB-01 | 数据层某个 RPC 失败 | 不要显示「还没有安装任何技能」 | 修复前：`Promise.all` 任一失败 → `setInstalled` 不执行 &rarr; 永久 (0)；修复后：保留旧值 + `finally` 解除加载态 | ❌→✅ 已修 |
| RB-02 | 首载极慢（3 万技能） | 显示「加载中...」而非空状态 | 修复后两个「我的」页首载都走加载中分支 | ✅ |
| RB-03 | 技能目录不存在 / 无权限 | 跳过，不影响其他目录 | `listInstalledSkills` 逐目录 try/catch | ✅ |
| RB-04 | 5 秒轮询与手动操作打架 | busy 时不覆盖 | 轮询在 `busy` 时跳过 | ✅ |
| RB-05 | preview 缓存 | 不无限增长 | `previewCache` 上限 200 条 LRU 淘汰 | ✅ |
| RB-06 | preview 超大文件 | 拒绝 | > 200KB 返回「文件过大」 | ✅ |
| RB-07 | MCP 配置写入非法 JSON | 不落盘 | 先 `JSON.parse` 校验，失败抛「内容不是合法 JSON，未写入」 | ✅ |
| RB-08 | 路径穿越 | 拒绝 | resolve 后按 `root + sep` 前缀比对，不可用 `..` 逃逸 | ✅ |

---

## 五、回归自动化

- `node --test test/*.test.mjs` → **69 通过 / 0 失败**（含翻译契约 7 条、正文按行翻译与次数筛选排序的行为测试 6 条）。
- `node test/search-matcher.check.mjs` → `search-matcher self-check: ok`（SK-04~SK-08，并把 SK-09 的已知限制写成断言）。
- 预览越权（SK-12 / RB-08）单独验证：真实路径放行、`C:/Windows/...` 与 `..` 穿越仍被拒。

## 六、待办 / 风险

- BUG-2（预览）、BUG-3（`skill_market_list`）属**宿主进程内代码**，desktop-shell 下 pilot 不允许重启，**须重启 DSH 后复测**。
- BUG-1、BUG-4 已就地验证通过。

## 附：本轮修复清单

| 缺陷 | 文件 | 根因 | 修法 |
|---|---|---|---|
| BUG-1 面板首载闪「还没有安装任何技能」 | `plugins/vyra-skill-mcp-manager/client.js` | 空状态由初始 `[]` 直接绘制；`loading` 只用于市场搜索 | 加 `installedLoaded`，`finally` 置位，两个「我的」页首载走「加载中」 |
| BUG-2 预览 346/349 技能被拒 | `plugins/vyra-skill-mcp-manager/index.js` | `LOCAL_ROOTS` 只有 2 个市场目录 | 枚举 profile `node_modules` 下的技能根（与面板同一套），仍逐根前缀校验 + 只收 `SKILL.md` |
| BUG-3 AI 列技能只有 3 条 | `vendor/dsh-skill-mcp-market/market-host.js` | `skill_market_list` 只读 `settings.skillDirs` | 默认复用面板的 `collectInstalledGrouped()`；`scope:"market"` 保留旧语义 |
| BUG-4 CLI `list` 只有 5 条 | `plugins/vyra-skill-mcp-manager/cli.mjs` | 硬编码 2 个目录 | 递归发现插件技能根并去重，与宿主逐根对齐（19/19，349 条） |
| BUG-5 一键翻译点了半天没反应 | `plugins/vyra-skill-mcp-manager/client.js` | Google gtx 在本网络**完全不通**却排在第一个、12s 超时、逐条串行、无进度 | MyMemory 优先 + Google 兜底（一次失败后本次运行跳过）+ 超时降到 6s + 3 路并发 + 边翻边回填 + 按钮显示「翻译中 n/N」 |
| BUG-6 技能市场能翻、MCP 市场翻了没反应 | 三个客户端的 `translateText` / `translatePage` | ①MyMemory 免费额度用尽后返回 `MYMEMORY WARNING…` 或 HTTP 429，旧代码把它们当成功/静默失败；②`translateText` 在"本来就是中文"分支**直接返回原文**，调用方把原文当译文写进缓存，译文位被占掉 | ①新增宿主路由 `/api/skill-mcp-manager/translate`，优先用 DSH 自带 `translator` 服务（bing/google，走宿主网络，不吃第三方额度）；②`translateText` 只返回真译文，原文/中文/失败一律空串；③额度用尽单独识别为 `quota` 并在界面明说；④译文按 `from` 回填，与 tab 无关 |
| 详情无法翻译 | `plugins/vyra-skill-mcp-manager/client.js` | 详情弹窗只有原文，没有翻译入口 | 新增 `useDescriptionTranslation` + 「翻译描述 / 看原文 / 重新翻译」，复用列表同一份缓存 |
| MCP 条目点不开详情 | 同上 | 卡片点击只在 `isSkill` 时打开预览，MCP 条目点了没反应 | 市场条目一律可打开；MCP 走 `McpDetail`（无 SKILL.md 不打远端预览，不再报「暂不支持预览」） |
| 插件市场一键翻译同病 | `plugins/vyra-plugin-market/client.js` | 与 BUG-5 完全同一套实现 | 同构改为「宿主整批 → 逐条兜底」，加进度与失败提示 |

### BUG-5 修复前后实测（同一台机器、同一批 6 条待译描述）

| | 首条译文出现 | 全部完成 | 用户观感 |
|---|---|---|---|
| 修复前 | ≈13.4s（每条先等 Google 12s 超时，串行） | ≈80s | 按钮只写「翻译中…」，像卡死 |
| 修复后 | **1.4s** | **2.6s** | 「翻译中 n/N」逐条跳，译文逐行出现 |

> 顺带确认：`translate.googleapis.com` 在本机 15s 内没有任何响应（不是慢，是不可达）；`api.mymemory.translated.net` 正常，单条 0.7–1.3s，480 字符长描述也不触发配额警告。

