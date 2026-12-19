# dsh-vyra-skill-mcp-manager · 技能与 MCP 管理

**简体中文** · [English](README.en.md)

**技能和 MCP 的一体化管理界面**——AGENT自动化使用内置的技能和MCP市场源，浏览、搜索、安装技能和MCP，也可以通过可视化界面手动操作，不必再手改 profile 的配置行，支持一键翻译，轻松阅读。

```sh
dsh plugin --profile web add dsh-vyra-skill-mcp-manager
```

## 它解决什么问题

DSH 的技能和 MCP 服务器分别由不同插件管理，装一个技能要改 `cordis.yml`、装一个 MCP 要改另一个地方，还得自己找路径。这个插件把两件事收进一个界面：

- **技能**：列出已装技能及其用量，查看 `SKILL.md`，上传文件夹 / zip，启用停用、打开目录、卸载
- **MCP**：列出已配置服务器，手动配置或粘贴 JSON，编辑配置文件，展开工具并逐个禁用
- **市场**：技能市场与 MCP 市场聚合搜索、分类侧栏、来源过滤、调用次数筛选，描述和正文都能一键翻译成中文
- **一体浏览**：四个标签页「我的技能 / 我的 MCP / 技能市场 / MCP 市场」共用一套搜索、分类、用量筛选与排序

## 聚合市场

技能市场和 MCP 市场**不用再先选市场源**。一次搜索会并行查所有内置来源，结果按 `slug`
去重，卡片上标出来自哪几个源：

| 市场 | 内置来源 |
|---|---|
| 技能 | skills.sh、ClawHub、skillsmp、trusttools、browse.sh、SkillHub、ModelScope（SkillNet 可选，默认关闭） |
| MCP | MCP 官方注册表、Smithery、npm（`keywords:mcp-server`）、awesome-mcp-servers |

**每源每页只取 10 条**，各源并发查询；**单源超过 4 秒就记入「不可达」**，不再拖住整页。
实测同一台机器上：技能首屏 8.0s → 0.46s，翻页 13.8s → 2.3s，搜索 `pdf` 11.4s → 4.0s。
翻页时带上已渲染的 slug，跨页不会出现重复条目。

**删掉了两个永远没有数据的源。** LobeHub 无论作为技能源还是 MCP 源，每次都返回 0 条
（技能侧缺凭据、MCP 侧 CLI 直接失败），所以它从两处都移除了——留着只会让页头一直
显示「1 个源不可达」。

工具栏的来源 pill 现在只是**过滤**已经拿到的结果，不再决定去查哪个源。页头给出
「命中 N 条 · M 个来源」；某个源挂了会显示「N 个源不可达」并列出具体错误——
以前这种情况看起来和「没有找到」一模一样。

**SkillNet 默认关闭。** 它的公开接口在实测中约有一半请求返回 504，让它参与首屏搜索
会把市场拖慢或拖垮。在设置里（`settings.json` 的 `skillnet: true`）可以打开。

### 搜索、筛选与排序

- **中英混合搜索**：英文按空白分词，中文再补双字滑窗（如「语音合成」→「语音」「音合」「合成」），
  每个词项都必须在名称 / slug / 服务器名 / 描述里命中，大小写不敏感。用于「我的」两个页的本地过滤，
  也用于市场已加载结果的二次过滤。
- **来源过滤**：技能市场为「全部来源 / SkillHub / browse.sh / ClawHub / skills.sh」，
  MCP 市场为「全部来源 / MCP 官方 / Smithery / npm / awesome-mcp」；只过滤已拿到的结果。
- **调用次数筛选**：所有标签页工具栏都有「全部次数 / 用过 / 从未调用 / 高频(≥5)」，
  以及「默认排序 / 调用最多 / 调用最少」。
- **分类侧栏**：列表里出现至少两个分类且未加载自定义市场时显示，见下节。

### 一键翻译（列表、描述与正文）

- 工具栏的「一键翻译」把当前列表里**英文描述**翻成中文：跳过已含中文的条目、命中缓存的直接复用，
  只翻未缓存的；按钮上显示「翻译中 n/N」。结果缓存在 localStorage `vyra-skill-mcp.translations`
  （最多保留 2000 条），跨标签页 / 跨分页复用。
- 优先调用宿主 `/api/skill-mcp-manager/translate`（一次最多 40 条，DSH 自带 `translator`
  服务依次尝试 bing / google，各 10 秒超时）；宿主不可用时退回浏览器直连 MyMemory（8 秒）与
  Google（6 秒，首次超时后本次运行不再尝试）。MyMemory 额度用尽（`MYMEMORY WARNING` 或 429）
  会如实提示「免费翻译额度已用尽」并按失败处理，不会把原文当译文写进缓存。
- **条目详情**里的英文描述可以单独点「翻译描述 / 重新翻译」，用「看译文 / 看原文」切换；
  与列表共用同一份缓存。失败时提示「翻译引擎暂不可用」。
- **技能正文翻译**：详情里提供「翻译正文」，逐行翻译 `SKILL.md` 的 Markdown 正文并保留前缀
  （`#`、`>`、`-`、`*`、`1.`），跳过代码块、含中文的行、纯链接与分隔行，且只翻含 3 个以上
  拉丁字母的行；每批 20 行走宿主翻译接口，失败时退回浏览器兜底，结果按原文缓存。翻译中显示
  「翻译中 n/N」，完成后可「看原文 / 看译文」或「重新翻译正文」；全部失败时显示「翻译失败」。

### 自定义市场

技能市场和 MCP 市场工具栏各有一个「自定义市场」输入框，填入 `http://` 或 `https://` 开头的
JSON 索引地址即可代替内置来源浏览；清空或点「清除」恢复内置来源。索引由宿主拉取（避开浏览器
CORS），缓存 5 分钟，限制 8MB / 超时 25 秒 / 最多 3000 条；技能行支持 `repo` 或 `url`，
MCP 行兼容官方注册表的 `server` / `packages` / `remotes` 结构。

## 分类

「我的技能」「我的 MCP」和两个市场页都有分类侧栏（列表里至少出现两个分类时显示），用的是
**SkillNet 的十个分类**，中文名与上游原值一一对应：

| 中文名 | SkillNet 原值 |
|---|---|
| 软件开发 | Development |
| 测试质量 | Testing |
| AI 与生成 | AIGC |
| 效率办公 | Productivity |
| 商业运营 | Business |
| 学术研究 | Research |
| 科学计算 | Science |
| 安全合规 | Security |
| 生活娱乐 | Lifestyle |
| 其他 | Other |

判定顺序是**领域词优先于工具词**：先看用途（文档、研究、医疗、营销……），再看实现
（python、git、docker……），都没命中落「其他」。这样 `pdf` 归效率办公，而不会被描述里
的 `python` 拖进软件开发。`SKILL.md` frontmatter 里声明了 `category` 的技能以声明为准。

两条已知的粒度限制，写在这里免得当成 bug：

- **上游本来就粗。** `pdf / docx / pptx / excel` 都在效率办公，`git / shell / sql /
  docker` 都在软件开发。筛选到这一级为止。
- **已装技能没有分类字段。** 分类是关键词推断出来的，偶尔会偏。

关键词按词边界匹配——`@latest` 里的 `test` 不算测试词，否则一个生图服务器会被分到
「测试质量」。

## 我的技能

- **上传 / 导入**：把技能文件夹或 `.zip` 拖进虚线框，或点击选择本地文件夹；文件夹整包读取，
  zip 自动解包安装（宿主限制压缩包 40MB）。目录里需要有 `SKILL.md`，否则不会安装。
- **卡片**：显示技能名、描述、分类标签、来源、已装标记和用量「调用 N 次」；点击卡片直接打开
  技能所在目录。
- **操作**：每张卡支持「禁用 / 启用」「目录」「卸载」「预览」。卸载会移到回收目录。
- **详情弹窗**：展示描述、来源、版本等标签，正文支持「预览」Markdown 与「源码」两种视图，
  可「复制」全文、打开「来源页」，并支持描述翻译与正文翻译（见上节）。已安装时底部按钮为
  「卸载」，未安装时为「安装」。
- **本地预览**：只允许读取已配置技能根目录下的 `SKILL.md`（`~/.agents/skills`、`~/.dsh/skills`、
  `~/.dsh/market/skills`，以及当前 profile 的 `node_modules` 下含 `SKILL.md` 的技能目录），
  校验路径前缀与文件名，超过 200KB 拒绝；远端预览从 GitHub 读取 `SKILL.md`，最多 200KB。

## 我的 MCP

- **手动配置 MCP**：填写服务器名称、传输方式（`stdio 命令` 或 `HTTP 地址`）、启动命令与参数
  或服务 URL，以及可选的环境变量 JSON（如 `{"API_KEY":"xxx"}`），点「保存并连接」。
- **粘贴 MCP JSON**：支持 `{ "mcpServers": { ... } }` 或单个服务器对象；批量导入时逐个安装并
  汇总成功 / 失败项。卡片上的「编辑 JSON」会回填该服务器配置，按钮变为「保存修改」。
- **编辑配置文件**：打开 MCP 配置目录下的 `.json` 文件直接编辑并保存；宿主只允许 MCP 配置目录内
  的 `.json` 文件，且顶层必须是对象。保存后提示「配置文件已保存，切换一次开关或重连后生效」。
- **卡片**：显示服务器名、传输方式、来源、启用状态、用量「调用 N 次」与分类标签；点击卡片打开
  定义所在目录。操作包括「禁用 / 启用」「目录」「卸载」。
- **查看工具（N）**：展开该服务器提供的 MCP 工具，显示「N 个工具 · 约 X 上下文」、
  「已禁用 K」与每个工具约多少上下文（按 name + description + parameters 的字符数除以 3.5
  估算）。每个工具可单独「禁用 / 启用」，选择保存在
  `~/.dsh/storages/skill-mcp-manager/tools.json`，并通过各 Agent 的 `tools.restrict` 生效。

## 用量统计

面板统计真实发生的工具调用并持久化到 `~/.dsh/storages/skill-mcp-manager/usage.json`：
技能按 slug 计数，MCP 按服务器前缀累计总数与各工具次数。卡片上的「调用 N 次」、工具栏的
次数筛选（用过 / 从未调用 / 高频 ≥5）与排序（调用最多 / 调用最少）都读这份数据；统计是
尽力而为的本地计数，文件丢失时从 0 重新开始。

## Agent 可用：`vyra-skill` CLI

包里附带 `cli.mjs`，安装后作为 `vyra-skill` 命令可用。**默认只读**，写操作要 `--apply`：

```sh
vyra-skill search "pdf" --json
vyra-skill search "视频" --category="AI 与生成" --json
vyra-skill info <slug> --json
vyra-skill list --json
vyra-skill categories --json
vyra-skill open-dir <slug>
vyra-skill install <slug|url> --json        # 出计划，不写盘
vyra-skill install <slug|url> --apply
vyra-skill uninstall <slug> --apply
vyra-skill enable|disable <slug> --apply
vyra-skill mcp search|list|install|uninstall|enable|disable|open-dir …
```

- 选项：`--category=<中文名或原值>`、`--limit=<n>`（默认 25）、`--source=<id>`、
  `--skillnet`（本次搜索临时包含 SkillNet）、`--skills-dir=<dir>`（可重复）、
  `--mcp-dir=<dir>`、`--apply`、`--json`、`--help`。
- 默认技能目录顺序与面板一致：`$AGENTS_HOME/skills` → `$DSH_HOME/skills` →
  `$DSH_HOME/market/skills` → 当前 profile `node_modules` 下的 `skills` / `design-system-skills`
  根目录，按浅层根去重。
- 市场搜索与分类筛选优先用 CLI；也可以优先用宿主的 `skill_market_*` / `mcp_market_*` 工具
  （`skill_market_search`、`skill_market_install`、`skill_market_list`、`mcp_market_search`、
  `mcp_market_install` 等）。先搜后装，说清来源。
- `skill_market_list` 默认 `scope: "all"`，与面板「我的技能」显示的全部根目录一致；
  传 `scope: "market"` 则只列出 `settings.skillDirs` 里的安装目录。

**没有升级命令。** 技能和 MCP 都只有安装与卸载；用户要「升级」时，Agent 应当说明
这需要卸载后重装，而不是假装有原地升级。

## 用法

从主界面侧栏打开「技能 & MCP」面板。面板直接读写 profile 下的技能目录和 MCP 配置，
常规操作（上传、启用停用、卸载、编辑配置）不需要重启；直接改 MCP 配置文件后，切换一次
开关或重连即可生效。

## 面板位置

**主界面侧栏 → 技能 & MCP**（`sidebar.panellist`，序号 15）

## 隐私与边界

- **本地部分**：已装技能管理、MCP 配置读写、上传导入、用量计数、工具开关都只读写本机目录与
  `~/.dsh/storages/skill-mcp-manager/`；用量文件只含计数，不含对话内容。
- **市场查询会联网**：技能源为 skills.sh、ClawHub、skillsmp、trusttools、browse.sh、SkillHub、
  ModelScope（SkillNet 默认关闭，可在 `settings.json` 用 `skillnet: true` 打开）；MCP 源为
  MCP 官方注册表、Smithery、npm 与 awesome-mcp-servers。自定义市场由宿主代取。离线时市场不可用，
  「我的」两个页仍可正常使用。
- **翻译会发送英文文本**：列表一键翻译、描述翻译和正文翻译会把待翻的英文描述 / 正文行发给
  宿主 `/api/skill-mcp-manager/translate`（DSH 自带 translator 或 MyMemory 公共接口）。
- **在线预览会联网**：读取远端技能预览时由宿主请求 GitHub API 获取 `SKILL.md`。
- **安装 MCP 服务器会执行你确认过的命令**——**它会改你的 profile 配置**，改动前列出具体内容；
  工具禁用通过 Agent 的 `tools.restrict` 生效。

## 安装

在客户端「设置 → 插件 → 索引源」加入：

```
https://lanxiake.github.io/dsh-vyra-plugins/index.json
```

然后搜索「技能 & MCP」安装。

## 已知限制

- 面板展示的是**配置状态**，不替代对技能本身内容的编写；MCP 服务器的实际连接由 DSH 的 MCP
  插件负责，这里只管理配置。
- 搜索只匹配名称 / slug / 服务器名 / 描述，**来源标签与分类标签不在搜索范围内**
  （例如搜「用户目录」「插件提供」不会命中）。
- 分类由 SkillNet 关键词表推断，上游本来较粗，已装技能也没有分类字段，结果偶尔会偏。
- 本地预览只限已配置的技能根目录；卸载是移到回收目录，面板暂不提供回收站恢复入口。
- 翻译依赖宿主 translator 或免费公共接口，额度用尽或网络受限时会失败，失败不会写入缓存。
- **没有原地升级**：技能和 MCP 都只有安装、卸载、启停，升级需要卸载后重装。

## 数据从哪来

安装一个插件就够——**数据层已内联在本包里**（`vendor/dsh-skill-mcp-market`），不需要另外装
`dsh-skill-mcp-market`。

内联的是 [dsh-skill-mcp-market](https://github.com/kuailexiaozixin/dsh-skill-mcp-market) 的宿主端
（MIT，`vendor/dsh-skill-mcp-market/LICENSE`）。它负责：

| 组件 | 作用 |
|---|---|
| 技能提供者 | 挂载 `skills` provider，让已装技能真正出现在模型面前 |
| `/api/dsh-market/rpc` | 面板读列表、搜索、安装的数据接口（含聚合通道 `skills.aggregate` / `mcp.aggregate`） |
| 12 个 `skill_market_*` / `mcp_market_*` / `market_*` 工具 | 让模型自己也能搜和装（`market_get_settings`、`market_set_paths`、`skill_market_search`、`skill_market_install`、`skill_market_list`、`skill_market_uninstall`、`mcp_market_search`、`mcp_market_install`、`mcp_market_list`、`mcp_market_probe`、`mcp_market_set_enabled`、`mcp_market_uninstall`） |

本包自己的 `index.js` 提供面板用的 10 个路由（技能预览、自定义市场、导入 zip、健康检查、
用量、工具列表、工具开关、MCP 配置读写、翻译，以及兼容遗留的 `lobehub-register`），
`lib/` 提供面板与 CLI 共用的分类、聚合、分页、SkillNet 与 MCP 源逻辑
（`classify.mjs`、`aggregate.mjs`、`paging.mjs`、`skillnet.mjs`、`mcp-sources.mjs`），
`cli.mjs` 是 Agent 用的 `vyra-skill`。

## 变更

### 1.5.1

**搜索与翻译增强、CLI 与预览根目录对齐。**

- 新增中英混合搜索（英文按词、中文补双字滑窗，所有词项都要命中）。
- 「一键翻译」改为宿主优先：`/api/skill-mcp-manager/translate` 优先走 DSH 自带 translator
  （bing → google），失败再退回 MyMemory；MyMemory 额度用尽按失败处理，结果缓存在
  `vyra-skill-mcp.translations`（上限 2000 条）。
- 条目详情新增描述翻译与 `SKILL.md` 正文逐行翻译（保留 Markdown 前缀、跳过代码块）。
- 新增调用次数筛选（全部 / 用过 / 从未 / 高频 ≥5）与排序（默认 / 调用最多 / 调用最少），
  以及卡片上的「调用 N 次」。
- 修复本地预览只允许两个市场目录、导致插件提供 / 宿主自带的技能全部预览失败的问题；
  现在允许所有已配置技能根目录（仍限制路径前缀、`SKILL.md` 与 200KB）。
- `vyra-skill` 的技能根目录顺序与面板对齐，修复 `list` 只看到少量技能的问题；
  `skill_market_list` 新增 `scope` 参数，默认 `all` 与面板一致，`market` 只列安装目录。
- 修复来源提供者的技能名不是合法 slug 时抛错拖垮整轮列表的问题。

### 1.5.0

**中英混合搜索与一键翻译。** 列表里可以一键把英文描述翻成中文；新增调用次数统计、
筛选与排序；CLI 改为与面板相同的技能根目录枚举。

### 1.4.1

**分页提速 + MCP 换成 4 个能用的源。**

- 每源每页 10 条、并发查询，单源 4 秒预算，超时的源记入「不可达」而不拖住整页。
  翻页带上已渲染 slug，跨页不重复。技能首屏 8.0s → 0.46s。
- MCP 源换成 MCP 官方注册表、Smithery、npm、awesome-mcp-servers，均已实测可用，
  每源每页 10 条，合计 40 条/页。
- 移除 LobeHub（技能侧与 MCP 侧都返回 0 条）。

### 1.4.0

**市场改成聚合并加上分类。**

- 技能市场与 MCP 市场默认走聚合通道，用户不再需要先点一个来源。来源 pill 改为过滤
  已拿到的结果，页头显示命中数、来源数与不可达来源的明细。
- 新增 SkillNet 作为可选第九个技能源，默认关闭。
- 「我的技能」「我的 MCP」和两个市场页都有 SkillNet 十类的中文分类侧栏；卡片显示
  分类标签，多来源显示 `+N`。
- 技能卡片上的「打开目录」改为「目录」。
- 新增 `vyra-skill` CLI，覆盖搜索、安装、卸载、启停、打开目录；不提供升级。

顺带修掉一个分类误判：关键词原先用裸子串匹配，`comfyui-mcp@latest` 因为
`latest` 里含 `test` 被分到「测试质量」。ASCII 关键词现在按词边界匹配。

### 1.2.0

**改成自包含。** 1.1.0 及更早的版本只是一个界面外壳，数据全靠外部的 `dsh-skill-mcp-market`
提供。少了那个插件，面板就是空的、市场请求全 404——而且**报错信息看不出缺了什么**。数据层
现已内联。

**同时修掉一个会打死 host 的缺陷。** 上游的 `await mcp.init()` 没有保护：

```js
await mcp.init();     // 任何一个 MCP 配置有问题就抛
```

它为每个已装的 MCP 服务器挂一个 `dsh-mcp-client` 实例，所以单个服务器解析不到客户端就抛错；
而这个 Promise 无人接管，异常逃出 `apply` 成为**进程级未捕获异常**，DSH 会判为致命：

```
dsh: fatal uncaught exception
```

后果是技能提供者、12 个工具、`/api/dsh-market/rpc` 全部没注册——面板空、市场 404。
现在失败降级为警告，面板照常可用，出错的服务器只是暂时不在列表里。

### 1.1.0

**修掉一个会让整个 DSH 起不来的缺陷。** 恢复工具开关时读了 `ctx.agents`：

```js
const direct = ctx.agents && typeof ctx.agents.list === 'function' ? ctx.agents : null
```

在 cordis 里，读一个没写进 `inject` 的服务名，抛错发生在**求值操作数**的时候
（`vendor/cordis/src/reflect.ts`），所以 `typeof` 守卫根本来不及生效。这段代码又是从
顶层 Promise 和 `agent/created` 监听器里调用的，抛错绕过了文件里所有 try/catch，
直接把 host 拉崩：

```
dsh: fatal load failure: Error: cannot get property "agents" without inject
```

改成只走 `ctx.get('agents')`（该方法在 Context 类上，属性读取不会触发反射守卫）。

## 开发

`index.js` 是面板那一半（10 个路由 + 工具开关 + 用量统计 + MCP 配置文件读写）；
`vendor/dsh-skill-mcp-market/` 是数据那一半（技能提供者 + RPC + 12 个工具）。上游代码保留在
原文件里，但**不是完全按原样**：所有改动处都有 `VENDORED PATCH (vyra)` 注释，包括：
移除 LobeHub 源、`SOURCE_BUDGET_MS=4000` 单源预算、`EXTRA_MCP_IDS` 增加 smithery / npm /
awesome 三个 MCP 源、`mcp.init()` 失败降级、`settings.skillnet` 开关、聚合读取通道、
`dispatchForTest` 测试接缝、`skill_market_list` 的 `scope`、来源提供者非 slug 名称修复，
以及导入 `lib/` 共享模块。

测试在 `test/` 下：

```sh
node --test plugins/vyra-skill-mcp-manager/test/*.test.mjs
node plugins/vyra-skill-mcp-manager/test/search-matcher.check.mjs
```

覆盖聚合、分类、分页、SkillNet、MCP 源、翻译、用量与正文翻译、CLI、宿主 RPC 和面板渲染；
`search-matcher.check.mjs` 用与客户端逐字一致的 `matchesAllTerms` 做自检。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
