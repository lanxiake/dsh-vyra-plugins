# dsh-vyra-plugins

DeepSeek Harness 的插件与技能市场，随 [dsh-Veyra](../dsh-Veyra) fork 维护。

上游 `deepseek-ai/deepseek-harness` 不接受外部 PR，因此这里所有内容都是独立于上游仓库独立演进的。

## 30 秒看懂

录屏截图插件在真实 DSH 里的样子（不是效果图）：

| 选录制范围 | 截图标注 | 设置与文件管理 |
|---|---|---|
| ![选择录屏来源：整个桌面 / 显示器 / 窗口 / 自定义区域](docs/images/screen-recorder-picker.png) | ![截图标注浮层：箭头、矩形、画笔、文字与隐藏 DSH 界面](docs/images/screen-recorder-annotate.png) | ![设置页：存储位置、格式、帧率、快捷键与文件列表](docs/images/screen-recorder-settings.png) |
| 每次录制前先选：整个桌面、某块显示器、某个窗口，或拖框自定区域 | 截完直接标：箭头、矩形、椭圆、画笔、文字；「隐藏 DSH 界面」可以截到被挡住的其它应用 | 存储位置、MP4/WebM、帧率、快捷键、文件列表与一键转 MP4 |

```sh
# 装一个试试（也可以从插件市场里点安装）
dsh plugin --profile web add dsh-vyra-screen-recorder
```

英文说明见各插件的 `README.en.md`，没有的话以中文版为准。

## 安装

在 DSH 客户端里打开 **设置 → 插件 → 索引源**，按网络情况选一个。索引分两份，内容相同、**安装源不同**：

| 用途 | 索引内容里的 git 源 | URL |
|---|---|---|
| 首选（国内） | GitCode | `https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/index.json` |
| 首选（海外） | GitHub | `https://lanxiake.github.io/dsh-vyra-plugins/index-github.json` |

这两个是**发布后立刻生效**的：前者转发 GitHub 上的原始文件，后者由 GitHub Actions 在每次索引更新后自动重新部署。

不推荐作首选（jsDelivr CDN；`@master` 这类**分支引用**会缓存 12 小时到 7 天，索引更新后可能仍显示旧版本号）：

```
https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@master/docs/index.json
```

确实要用 jsDelivr 又想立刻看到新版本，把 `@master` 换成具体 commit——按 commit 取文件不走分支缓存：

```
https://fastly.jsdelivr.net/gh/lanxiake/dsh-vyra-plugins@<commit-sha>/docs/index.json
```

站点首页（插件目录浏览页）：https://lanxiake.github.io/dsh-vyra-plugins/

两份索引由同一个 manifest 生成：`docs/index.json` 把所有版本安装源重写成 GitCode，`docs/index-github.json` 重写成 GitHub。同一批 commit 已推送到 GitHub、GitCode、AtomGit，按 SHA 从任一远端都能装。

然后在插件市场里搜索下面的中文名或包名安装。用上面两个首选源时，这个仓库更新后**客户端重新打开插件页就能看到**，不需要改 URL；用 jsDelivr 分支引用的话要等缓存过期（或按上面说的换 commit）。

想只用某一个插件也可以，每个插件都是独立的 npm 包，按包名从 Git 安装即可（安装源见各条目的 `version.source`）。

**插件市场本身也发布在 npm**，不走索引源也能装：

```sh
dsh plugin --profile <profile> add dsh-vyra-plugin-market
```

## 已发布的插件

| 插件 | 名称 | 介绍 |
|---|---|---|
| `dsh-vyra-tool-usage-stats` | 工具自进化 | 统计每次工具调用、记下每次失败的原因，定时交给 Agent 诊断那些反复出错的工具，给出可一键应用的修复。减少重复报错，也减少为同样错误反复烧掉的 token |
| `dsh-vyra-agent-manager` | 智能体管理 | 用面板而不是配置文件来创建和管理智能体：每个智能体有自己的提示词、能力集、工具限制与优选技能，主智能体也能替你创建它们 |
| `dsh-vyra-smart-compaction` | 智能压缩 | 分层、由智能体决定的高质量上下文压缩：压力阶梯、以「真的回收了多少」为门槛的确定性预剪枝，以及模型可自行调用的压缩工具。让长会话活得下去，又不会反复冲掉提示缓存 |
| `dsh-vyra-skill-mcp-manager` | 技能与 MCP 管理 | 在一个面板里浏览、搜索、安装技能与 MCP 服务器，不必为每一件都手改 profile 配置行 |
| `dsh-vyra-ssh-terminal` | SSH 终端 | 把 SSH 终端搬进 DSH：连接档案、跳板、SFTP、端口转发与主机密钥固定。密码只进凭据服务，档案文件里没有任何秘密 |
| `dsh-vyra-system-selection` | 系统级划词 | 在任何应用里划词，弹出原生工具条：AI 搜索、翻译、总结、解释、复制。它接管右键，所以应用自带的右键菜单不会再冒出来跟你抢。**仅 Windows** |
| `dsh-vyra-plugin-market` | 插件市场 | 左侧栏与插件页里的插件市场：Veyra、dsh.so、dshmarket.com、DSH Open Market、DSH Go Market 多源聚合与跨源搜索，卡片展示 star 与 npm 下载量；支持批量安装、更新、卸载、启用或停用，并附带 Agent 可用的 `vyra-market` CLI。**已发布 npm**：[`dsh-vyra-plugin-market`](https://www.npmjs.com/package/dsh-vyra-plugin-market) |
| `dsh-vyra-xianyu-delivery` | 闲鱼自动客服 | 闲鱼虚拟商品自动客服：实时监听买家消息，拍下即发卡密，并用 DSH Agent 与技能回答买家问题；支持多账号与登录态管理、商品/草稿管理、网盘自动发货，内置「闲鱼管家」AI 助手浮窗（真实 DSH 会话、历史恢复）。**已发布 npm**：[`dsh-vyra-xianyu-delivery`](https://www.npmjs.com/package/dsh-vyra-xianyu-delivery) |
| `dsh-vyra-xianyu-hunter` | 闲鱼猎手 | 卖家视角的闲鱼选品情报面板：AI 拆词搜索、相关性筛选、机会洞察，并参照真实高想要商品仿写标题与介绍；内置真实 DSH 会话 AI 助手浮窗与多账号扫码登录、轮换采集防风控。只读研究，不发布。**已发布 npm**：[`dsh-vyra-xianyu-hunter`](https://www.npmjs.com/package/dsh-vyra-xianyu-hunter) |
| `dsh-vyra-card-voucher` | 卡券管理 | 对接卡易信/云鲲卡券站的选品与自动发货：加价生成合规闲鱼草稿、发布或存草稿箱、绑定后拍下自动取卡密并确认发货；支持扫码登录与多账号切换、订单轮询、发货模板、详情按需同步、上游禁售联动下架与闲鱼侧状态反向同步 |
| `dsh-vyra-media-studio` | 内容决策 | 面向创作者账号的内容决策工作台：记灵感、查资料、写初稿、改稿、复盘，灵感 / 作品 / 复盘 / 设置四页覆盖从想法到发布后的经验沉淀；可生成写作包粘贴到自媒体工作台，写完按回链标签取回（只读工作台数据，不直接写入）；右下角 AI 助手浮窗走真实 DSH 会话，支持历史会话与重启恢复。**已发布 npm**：[`dsh-vyra-media-studio`](https://www.npmjs.com/package/dsh-vyra-media-studio) |
| `dsh-vyra-agent-cli-manager` | Agent CLI 管理 | 在 DSH 里驱动 Claude Code、Codex、OpenCode 等 Agent CLI：安装升级，并统一管理它们的 MCP、技能与提示词 |
| `dsh-vyra-studymate` | StudyMate 学习 | 学习技能与课程引擎：定计划、讲知识、做项目。每门课还能派生音频课、旁白视频和动手工作坊，支持 DSH、Google Antigravity、Codex 与 ChatGPT Work。基于 [Cattofu 的 StudyMate](https://github.com/Miaotofu01/Study-Mate)（MIT）
| `dsh-vyra-free-theme` | Vyra 主题壁纸商店 | 4 套精选交互主题 + 官方原版 + 跟随壁纸取色；21 张随包壁纸离线可用，19 段官方动态视频在壁纸市场点击下载。支持快捷切换、自动换肤与对话情绪关怀。**已发布 npm**：[`dsh-vyra-free-theme`](https://www.npmjs.com/package/dsh-vyra-free-theme) |
| `dsh-boot-duel` | 开工大吉 | 每次打开 Web 界面先打一局火柴人：按 `Enter` 起势，把对手血条打空即可进入首页，`Esc` 直接放行。十一质点 Verlet 骨架、胶囊命中、拳皇式打击感，三套项目故事（改需求 / 联调 / 上线）用头顶气泡吵完。设置页可关开局、改 13 个键位、换对手强度，也能直接「再来一局」

插件的版本、图标、分类与安装来源以 [`docs/index.json`](docs/index.json) 为准——那份是生成物，改的是 [`scripts/market-manifest.ts`](scripts/market-manifest.ts)。

### 收录的第三方插件

下面这些**不是本仓库开发的**，代码由原作者以 MIT 许可发布，这里只是把一份快照放进 `plugins/` 以便市场能装到。包名、LICENSE、介绍都保持原样，**没有改名**——改名会抹掉出处。上游发新版需要重新收录，本仓库不会自动跟。

| 包 | 名称 | 介绍 | 作者 |
|---|---|---|---|
| `@xmanrui/dsh-im` | 即时通讯桥接 | 把微信、飞书、企微、钉钉、QQ、Telegram、WhatsApp、Slack、Discord、Matrix 接入 DSH | [xmanrui](https://github.com/xmanrui/dsh-im) |
| `@yuehancn/dsh-tool-ocr` | 图像文字识别 | 从图片和 PDF 里取文字：数字版 PDF 直接读文字层，扫描件走 OCR | [yuehancn](https://github.com/yuehancn/dsh-tool-ocr) |
| `@anht3889/dsh-superpowers` | Superpowers 技能集 | obra Superpowers 技能集，附带会话引导 | [anht3889](https://github.com/anht3889/dsh-superpowers) |
| `@xiaoso/dsh-workflow-lite` | 轻量工作流 | 一个工作流就是一份 JSON（React Flow 原生），内联提示词，编译成模型自己执行的分派计划 | [xiaoso456](https://github.com/xiaoso456/dsh-workflow-lite) |
| `dsh-expert-orchestrator` | 专家编排 | 多智能体任务编排：分诊、PM 规划、专家委派、依赖 DAG 任务板、消息总线与经验池 | [mario841859784](https://github.com/mario841859784/dsh-expert-orchestrator) |
| `@nanmicoder/dsh-agent-teams` | 智能体团队 | 多智能体团队协作：队长、成员、带依赖的任务与消息，自然语言驱动，带树形监控面板 | [NanmiCoder](https://github.com/NanmiCoder/dsh-agent-teams) |
| `dsh-ffmpeg` | 音视频处理 | 用本机 FFmpeg/FFprobe 探测、剪辑、转码、烧录字幕、生成分镜总览图与 GIF | [stardustlc](https://github.com/STARDUSTLC666/dsh-ffmpeg) |
| `dsh-remotion` | Remotion 视频创作 | React 视频工作台：多轨导演台与实时监看、官方 Remotion 技能、Studio 预览与本地 MP4 导出 | [stardustlc](https://github.com/STARDUSTLC666/dsh-remotion) |
| `dsh-claude-artifacts` | 作品 | 侧栏的「作品」页，以及把 baoyu-design 各编辑器里的评论送到 Agent | [Jim Liu 宝玉](https://github.com/JimLiu/baoyu-design) |
| `dsh-job-hunter` | 求职侦探 Job Hunter | 求职调研 skill：读简历、采集约束，四路并行调研政策、岗位、远程和本地市场，汇总成带来源的方案报告 | [zhuzhuxie](https://github.com/zhuzhuxie/dsh-job-hunter) |

`dsh-h3-video`（[kingcharleslzy-ai](https://github.com/kingcharleslzy-ai/dsh-h3-video)）**没有收录**：它未声明任何许可证，既没有 `license` 字段也没有 LICENSE 文件，默认保留全部权利。要收录得先取得作者授权，或等它补上许可证。

`dsh-claude-artifacts` 的 `LICENSE` 只覆盖作者自己的代码，`NOTICE.md` 里写明仍属 Anthropic 的部分（Artifact 类型的技能文本、参考文档、重建的编辑器、内置引擎与图标字体）。两份文件都要随包发出。

### 在本仓库二次开发的插件

被改名成 `vyra-` 的，说明这份**由本仓库继续开发**，不再只是快照。改名前要确认三处身份一起改：`package.json` 的 `name`、宿主半片里的 `export const name`、客户端 bundle 的 `__ModuleLoader__.load({ id })`，还有 `cordis.patch.yml` 里那一行的 `name`。漏掉最后一处时插件会装上但永远不挂载，`pnpm run check:installable` 会拦下。

| 包 | 上游 | 改名注意 |
|---|---|---|
| `dsh-vyra-media-desk` | [`dsh-media-desk`](https://github.com/woniuniuniu/dsh-media-desk) 2.7.2（MIT） | 数据目录是 `$DSH_HOME/media-desk/`，取自常量而非包名，所以改名不影响已装用户的灵感、成稿与排期 |

每个收录或改名的插件都有一份 `SOURCE.md`，写明上游的 tag、commit、哪些目录是可运行的快照、重新收录会覆盖掉什么。

## 两个入口

DSH 有两条互不相同的扩展通道，这个仓库分别服务它们：

| 通道 | 内容 | 用户怎么用 |
|---|---|---|
| **插件市场索引** | `docs/index.json`（GitCode 源）、`docs/index-github.json`（GitHub 源），format 1 | 客户端「设置 → 插件 → 索引源」加入上面的 URL |
| **技能目录** | `skills/<name>/SKILL.md` | profile 的 `skill-filesystem` 行加 `customSkillDirs` 指向本目录 |

技能不需要打包成插件——DSH 的 `dsh-skill-filesystem` 在任意本地目录扫描 `SKILL.md` 并**监听变更**，改技能无需重启。

## 目录结构

```
dsh-vyra-plugins/
├── docs/index.json         # 生成物，勿手改（build-index 产出，GitCode 源）；随站点一起发布，供客户端拉取
├── docs/index-github.json  # 同上，安装源重写成 GitHub
├── web/                    # 站点首页（React + Vite），由 .github/workflows/pages.yml 构建发布
│   └── public/site/        # 构建产物，勿提交：CI 用 build-site-data 全量生成
├── plugins/                # 每个插件一个 npm 包（独立可发布）
├── skills/                 # SKILL.md 目录，直接给 customSkillDirs 用
├── scripts/
│   ├── market-manifest.ts  # 市场清单的唯一事实来源
│   ├── build-index.ts      # manifest → docs/index.json
│   ├── verify-index.ts     # 用 DSH 自己的解析器校验
│   ├── import-plugin.mjs   # 把仓库外维护的插件搬进来并改名
│   ├── normalize-plugins.mjs   # 补发布所需字段（去 private、加 license/repository）
│   ├── sync-manifest-icons.mjs # 从各插件 icon.svg 生成清单里的内联图标
│   ├── pin-version.mjs     # 把某个版本的占位 commit 换成真实 SHA
│   └── print-skill-config.ts
└── LICENSE                 # MIT，各插件目录下另有一份
```

## 工作流

```sh
# 生成并校验索引
pnpm run verify

# 只生成
pnpm run build:index

# 插件自检（纯逻辑 + 桩渲染）
pnpm run test:market

# 打印 skills/ 的挂载配置
pnpm run print:skills
```

`verify-index.ts` 直接从同级 `dsh-Veyra` checkout 加载已构建的
`@deepseek-ai/dsh-plugin-market-index`，所以不需要安装任何依赖，校验用的就是 fork 当前的解析规则。
checkout 不在同级时用 `DSH_SOURCE=/path/to/dsh-Veyra` 覆盖。

### 站点（GitHub Pages）

首页由 `.github/workflows/pages.yml` 在 push 到 `master` 时自动构建发布，无需手动提交数据：
CI 会拉取全部索引源生成 `web/public/site/`，构建后把 `docs/index.json` 与 `docs/index-github.json`
一并复制到产物根目录，因此上面两个索引 URL 在站点域名下继续可用。

本地预览需要先生成数据，否则页面会因拿不到 `/site/*.json` 而报加载失败：

```sh
npm run build:site-data:all   # 全部源；离线可用 npm run build:site-data（仅自有源）
npm run dev:site              # http://127.0.0.1:7000/
```

`web/public/site/` 与 `.cache/sources/` 都是构建产物，已加入 `.gitignore`，不要提交。

### 发布插件市场到 npm

`dsh-vyra-plugin-market` 同时以 npm 包发布，npm 是它的第一条安装通道。发布前先自检并核对包里装的是哪些文件：

```sh
pnpm run test:market                       # 纯逻辑自检 + 桩渲染
cd plugins/vyra-plugin-market
npm pack --dry-run                         # 确认 11 个文件：index.js / client.js / cli.mjs / locale / icon.svg / cordis.patch.yml / README / LICENSE / assets
npm publish                                # 需要已 npm login，且当前账号是包的所有者
npm view dsh-vyra-plugin-market version        # 回读 registry 确认版本已入库（npm 入库是异步的，可能要等几分钟）
```

**npm 入库是异步的，`npm publish` 返回 `+ pkg@x.y.z` 不代表已经可安装。** 实测要等约 1 分钟以上 registry 才可见；用 `npm install dsh-vyra-plugin-market` 真的装一次，比对 `node_modules/.bin/` 和入口 `import`，才算验完。

**首次发布会进暂存审核**：npm CLI 11.15+ 用 `npm publish` 发一个尚不存在的包名时，会先建立一个 `0.0.0-stage` 占位版，随后提交的版本进入 **Validating** 状态，审核通过前 `npm install` 装不到。看 npmjs.com 的包页「Version History」确认状态转为 Published 后再对外宣布。想显式走这条路，用 `npm stage publish`，之后 `npm stage list` / `npm stage approve <stage-id>` 管理（批准需要 2FA）。

**`bin` 的路径不要带 `./` 前缀**：写成 `"./cli.mjs"` 时 npm 11 会在打包时把整个 `bin` 字段静默移除（`npm publish` 只给一行 `warn`），发布出来就没有 `vyra-market` 命令。写成 `"cli.mjs"` 才保留。`npm pack --dry-run` 的输出里搜一下 `bin[` 就能提前发现。

`package.json` 的 `files` 是白名单：改了包内文件名或新增目录，记得同步改它，否则 `npm pack` 产出的包里缺文件，装上去会加载失败。
版本号改 `package.json` 的 `version`；`package.json` 的 `repository.directory` 指向本仓库的 `plugins/vyra-plugin-market`，详情页与 `npm view` 都按它定位源码。

## 加一个插件

**在仓库外维护的插件**（本地 profile 里是 `link:` / `file:`）：

```sh
node scripts/import-plugin.mjs <源目录> <新包名>   # 拷贝 + 改包名
node scripts/normalize-plugins.mjs                # 补发布字段
node scripts/sync-manifest-icons.mjs              # 生成内联图标
```

再在 `scripts/market-manifest.ts` 加一条、跑 `pnpm run verify`。

**包名改动不是纯改名**：客户端 bundle 里的 `__ModuleLoader__.load({id})` **必须等于包名**
（`packages/client/tsdown.client.ts:187`），模块系统按包名匹配启动行；bundle 注册旧名就永远
满足不了那一行，插件会**静默不挂载**。`import-plugin.mjs` 一次改掉全部四处并做校验。

**仓库内新建**：

1. 在 `plugins/<name>/` 建 npm 包，`package.json` 里带 `dsh.bundle` 声明
2. 包内放 `cordis.patch.yml`，行按**包名**引用插件模块
3. 在 `scripts/market-manifest.ts` 的 `plugins` 数组加一条，填 `versions`
4. `pnpm run verify`

**安装来源只能是 npm 或 Git**（`MarketSource` 类型限定）。本地目录、分支名都不是有效的市场来源。

### 每个插件的必备项（开发规范）

**命名：包名必须以 `dsh-` 为前缀**，带 scope 的写成 `@scope/dsh-xxx`。前缀放在 scope 之后，因为它区分的是「DSH 插件」而不是归属者——`@lanxiake/dsh-im` 合规，`@lanxiake/im` 不合规。`package.json` 的 `name`、`dsh.bundle` 引用的包名、客户端 bundle 里 `__ModuleLoader__.load({id})` 的 id 三者必须一致，改名时一起改（见上一节）。

包名发布后改不了——npm 上换名就是另一个包，已装用户不会跟过来。所以 `pnpm run check:installable` 会校验这条规则，且当前没有任何豁免：`plugins/` 下每个包都必须带 `dsh-` 前缀。

以下三项**所有插件都必须有**，缺一项 `pnpm run check:installable` 会直接失败：

1. **`README.md` 末尾的交流群块**：QQ 群号 **1121362543** + 二维码图片。不要手抄，跑
   `pnpm run contact`（`scripts/add-contact-block.mjs`，幂等）自动追加。
2. **`assets/qq-group.png`**：二维码图片本身。README 的 `<picture>` 指向它，缺图会让插件详情页
   渲染出裂图。
3. **`package.json` 的 `files` 里带上 `assets/qq-group.png`**，否则发布出去的包里没有这张图。

```sh
cp plugins/<已有插件>/assets/qq-group.png plugins/<新插件>/assets/
pnpm run contact
```

## 加一个技能

1. 在 `skills/<name>/SKILL.md` 写 frontmatter（`name` + `description` 必需）
2. 脚本/资源放同目录
3. 用户端 `customSkillDirs` 已指向 `skills/`，DSH 会自动发现

技能**不进市场索引**——它们不需要安装步骤，也不需要版本管理。

## 许可与商标

按上游 [BRAND_GUIDELINES.md](../dsh-Veyra/BRAND_GUIDELINES.md)：可用 "DSH" 缩写指代生态，不得在项目名中使用完整 "DeepSeek Harness" 商标，不得暗示官方背书。
