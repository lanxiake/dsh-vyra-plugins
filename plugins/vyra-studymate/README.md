<p align="center"><img src="docs/images/logo.png" width="120" alt="StudyMate"></p>

<h1 align="center">StudyMate</h1>

<p align="center"><b>你的AI学习搭档：定计划、讲知识、做项目，学透一门科目</b></p>

<p align="center">
<img src="https://img.shields.io/badge/DSH-%E5%AD%A6%E4%B9%A0%E6%A8%A1%E5%BC%8F%E9%A2%84%E8%AE%BE-1c5a40" alt="DSH 学习模式预设">
<img src="https://img.shields.io/badge/Antigravity-%E5%A4%9A%E6%99%BA%E8%83%BD%E4%BD%93%E6%8F%92%E4%BB%B6-4285f4" alt="Antigravity 插件">
<img src="https://img.shields.io/badge/Node.js-22.19%2B%20%7C%2024-339933" alt="Node.js">
<img src="https://img.shields.io/github/license/Miaotofu01/Study-Mate" alt="MIT License">
</p>

<p align="center"><sub> StudyMate 是面向数学与计算机科目学习的助手，原则是「learn with doing」</sub></p>

<p align="center"><sub>本仓库发布版 <b>dsh-vyra-studymate</b>：在原文基础上新增音频课、旁白视频和互动工作坊。原项目：<a href="https://github.com/Miaotofu01/Study-Mate">Miaotofu01/Study-Mate</a>（MIT）</sub></p>

**简体中文** · [English](README.en.md)

<p align="center"><a href="#快速开始">快速开始</a> · <a href="#它是什么">它是什么</a> · <a href="#核心功能">核心功能</a> · <a href="#常见问题">常见问题</a> · <a href="docs/使用/使用说明.md">使用说明</a> · <a href="docs/使用/Antigravity.md">Antigravity 说明</a></p>

<p align="center"><img src="docs/images/taitou.png" width="860" alt="StudyMate：看板娘 + 手写体品牌字 + 覆盖科目（线代／微积分／概率论／C++／Python／机器学习／深度学习）+「任何科目，一站式搞定 / Learn With Doing」"></p>

## 功能截图

![StudyMate 学习功能截图 1](./assets/screenshots/01-overview.jpg)
![StudyMate 学习功能截图 2](./assets/screenshots/02-lesson.jpg)
![StudyMate 学习功能截图 3](./assets/screenshots/03-qa-chat.jpg)

## 前言

本项目原先是vibe出来给自己用的一个小项目，没想到有这么多人喜欢。但是vibe出来的东西有很多的问题，包括但不限于「文档过于臃肿且充满AI味、可读性极差」、「海量且无用的防御性代码」、「混乱的功能模块」。

虽然现在跑起来的效果也不差，但是跟我理想中的效果还是有很大差距

我觉得这样的东西对不起这么多的信任与star，我会直视这些问题，并且人工修改审查每一个文件，在未来的更新维护中给大家带来更好的体验，感谢大家的使用与支持，有任何建议都可以提个issue，本项目将长期维护。

## 快速开始

### DeepSeek Harness

**环境要求**：DSH **0.1.7-alpha.1 及以上**（原生插件接口）、Node.js `^22.19.0 || >=24.0.0`、PATH 上可用的 `pnpm`（`dsh plugin` 会把安装委托给它）。**不需要 Python**：引擎与原生工具都是随包发布的 TypeScript 插件。

#### 安装

- Web 端（`dsh web`）

```bash
dsh plugin --profile web add dsh-vyra-studymate
```

- 桌面端（DeepSeek Harness Desktop）

```bash
dsh plugin --profile desktop add dsh-vyra-studymate
```

- 从本仓库源码挂载（在 `dsh-vyra-plugins` 仓库根目录执行）

```bash
dsh plugin --profile web add ./plugins/vyra-studymate
```

安装后**重启 DSH**（桌面端完全退出后重新打开），新建会话时即可选择「学习模式」或「答疑模式」，从侧边栏切到阅读端。插件首次启动会自动配置工作区与两条预设；已有配置会沿用。

#### 更新

```bash
dsh plugin --profile web update dsh-vyra-studymate@latest
# 桌面端
dsh plugin --profile desktop update dsh-vyra-studymate@latest
```

更新后重启 DSH 并新建会话，原学习工作区不变。

- **第一次学习**：新建会话选「学习模式」，说一句「我想学 [某个科目]」。学习数据直接写进配置好的学习工作区（暂存模式已删，没有“收尾问落点再搬一次”这一步）。
- **还没想好学什么**：在学习对话里说「我不知道学什么，帮我选方向」，可选探索后再决定是否开课；已有明确科目或恢复学习直接走原流程。
- **学习工作区默认在 `~/StudyMate`，所有课件、记忆与作答均存放在工作区**；已有配置会沿用。
- **阅读在 DSH 的阅读端**：从侧边栏切到阅读端即可读课件、作答、搜索资料、提问和做实验；页面由阅读端实时渲染，不再预生成 HTML。
- **答疑模式**：另一条独立预设（order 20），只提供阅读端就地答疑所需的只读 `studymate_lesson_read` 工具与 `local-qa` 规范，不派角色、不排课程。

#### 旧版 DSH 或自定义工作区

DSH 低于 0.1.7-alpha.1 时没有原生插件接口，只能用安装器安装“引擎材料 + 学习模式声明”，**不会有阅读端、答疑预设、原生工具和媒体入口**：

```bash
npx -y dsh-vyra-studymate@latest install --workspace "D:/StudyMate-workspace"
# 或在仓库内直接运行
node bin/studymate.mjs install --workspace "D:/StudyMate-workspace"
```

安装器会识别桌面端自带的 `dsh`，默认 `web` 档位，可用 `--profile`、`--dsh` 覆盖；它要求 Node.js `^22.19.0 || >=24` 与 `dsh >=0.1.5-rc.2`，不会安装或升级 DSH。指定新工作区只改变后续读写位置，不会自动搬迁旧数据；换机器请先整体复制学习工作区（包括隐藏的 `.learning/`）。

工作区、更新、桌面端与换机器续学的更多说明见 [安装说明](docs/使用/安装.md)；其中包名与旧版本限制尚未同步到本仓库发布名，命令以本节为准。

### Codex 和 ChatGPT Work

本仓库版本可以直接用当前源码构建 Codex / ChatGPT Work 技能插件（不再限制在 `v1.0.0`）。以下构建与导出命令默认在 `plugins/vyra-studymate` 目录运行；若在仓库根执行，请把 `bin/studymate.mjs` 换成 `plugins/vyra-studymate/bin/studymate.mjs`：

```bash
node bin/studymate.mjs build-plugin [--output <目录>]
```

默认输出到 `dist/`：`dist/studymate/` 是完整插件目录，`dist/studymate-openai.zip` 是导入包。把 ZIP 交给 Codex / ChatGPT 客户端提供的插件导入入口（没有入口时按 [导入说明](docs/使用/Codex与ChatGPT.md) 使用插件创建器），新建任务后选择 `learning-system` 技能。构建产物包含当前版本号与 12 个技能；旧文档中的 `v1.0.0` 下载链接与“后续版本不再保证可用”的说明已不适用于本发布版。

### Google Antigravity

用当前源码构建 Antigravity 多智能体插件：

```bash
# 构建并原子替换到 ~/.gemini/config/plugins/studymate
node bin/studymate.mjs build-antigravity --install

# 或只构建到指定输出目录
node bin/studymate.mjs build-antigravity [--output <目录>]
```

默认产物是 `dist/antigravity/studymate/` 与 `dist/antigravity/studymate-antigravity.zip`。`--install` 会安装到 Antigravity 插件目录，目标里已有非 StudyMate 文件时拒绝覆盖。构建包含 5 个角色子智能体、12 个 Skill 规范、schema、工作区骨架与文档；使用与架构见 [Antigravity 说明](docs/使用/Antigravity.md)（该文仍在描述旧版限制，构建命令以本节为准）。

离线导出（任何一侧都可运行，不需要 DSH）：

```bash
node bin/studymate.mjs export [--workspace <目录>] [--out <目录>] [--subject <slug>] [--json] [--quiet]
```

默认输出 `<工作区>/export/index.html`，样式、公式、图片和题目都在导出目录内，可 `file://` 离线打开。导出需要 Node.js 与一份 React（`npm i -g react react-dom`，或设置 `STUDYMATE_REACT_DIR`）。**音频课、旁白视频和闯关入口不打包进离线导出**。

## 它是什么

StudyMate 是一套**数学/计算机学习工作流、SKILL 与多宿主插件**，同时支持：

- **DSH 两条原生预设**：「学习模式」（order 10）与「答疑模式」（order 20）。学习模式带教学人设与学习系统总控，可派课程设计/讲解/练习评估等角色；每门课可选阅读课件、有声课、教学视频或闯关/工作坊，也能混合。
- **Codex / ChatGPT Work**：技能插件，不依赖 DSH，使用宿主已有工具读写学习工作区并用 `studymate export` 产出离线阅读副本。
- **Google Antigravity**：原生多智能体插件，主控 + 5 个子智能体与 12 个 Skill 规范。

学习模式按需组织五个角色：收集资料（`resource-scout`）、采图（`image-scout`）、课程设计（`curriculum-designer`）、讲解（`learning-coach`）、出题与评估（`practice-evaluator`）；宿主支持时可委派子代理，否则依次完成。另有六个协议：`learning-discovery`、`lesson-design`、`layered-practice`、`evidence-check`、`local-qa`、`record-keeping`。

- **课程组成：讲解|练习|项目实操**：每门课一份大纲——知识点按前置依赖排成路线图，每个知识点标课型「概念课 | 实操课 | 实验课」（大纲里写 `概念`／`实操`／`实验`）。学习进度落在文件里，每次新对话可继承已有进度。
- **课件是唯一源文件，媒体是产物**：音频课、旁白视频、互动游戏/工作坊都从课件与题库派生，内容改动会把这些入口标成「待更新」。
- **跨科目共享记忆**：记住你的现有水平、哪种讲法有效、常见卡点，下一门课不用重新自我介绍。
- **学习数据默认独立存放**：DSH 首次安装默认 `~/StudyMate`，源码目录只保存程序与技能。

## 为什么用它

| 常见做法         | 卡在哪                                           | StudyMate 的做法                                                                     |
| ---------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| 直接跟 AI 聊天学 | 会话一长上下文就吃不下；聊完不留痕，下次从零开始 | 信息与偏好由记忆文件保存；每次会话只带相关记忆、上下文短；课件是教科书式的讲解与配图 |
| 看视频课 / 网课  | 质量参差不齐；付费；无法跟随前沿发展的节奏       | 讲解方式定制化；收集最新的资料与标准；完全开源                                       |

## 核心功能

**课程总览与大纲路线图**：总览页列全部科目与当前节点，点进去是那门课的知识点路线图，按依赖分层排开、按状态着色，点节点原地展开课件子卡片。

<img src="docs/images/preview-index.png" width="640" alt="路线图示例">

**课件是学习的主载体**：经典教材的讲解风格，丰富的配图，定制化的题目与项目目标。

<img src="docs/images/preview-lesson.png" width="640" alt="课件示例">

阅读端就是产出本身：课件页由阅读端实时渲染，公式、配图、题目都在里面；需要一份能离线打开的副本时走导出（`node bin/studymate.mjs export`，产物在 `<工作区>/export/`）。仓库里**不再入库示例工作区**——测试用的科目现造现弃（[ADR-0009](docs/adr/0009-示例与生成产物不再入库.md)），示例截图见上面的预览图。

**离开再回来，落在原处**：进课件时左侧目录默认展开，一眼看到整门课的节点树。切到别的菜单再点「学习」，回到的不是主页，而是离开时那一屏——同一科目的同一课、正文读到的那一段、左右两栏开着的样子，连左栏那棵树滚到哪儿都还在（[ADR-0015](docs/adr/0015-切菜单回来落回上次那一屏.md)）。自己把目录收起过的，回来也还是收起：记忆优先于默认。科目被删或节点改名时**逐级退回**（课 → 科目主页 → 主页），不会落在一屏找不到内容的空壳上。

**阅读端日常**：搜索跨科目资料、把本地资料加入 `reference/`、在页内作答并写回 `attempts/`、在右栏就选中文本就地答疑（可另开独立答疑会话）、在引导式 `lab/` 中实操。题库按锚点从 `.quiz.json` 取题；作答绝不写回 `.quiz.json`。课件中的 TeX 公式由随包离线 KaTeX 排版，不依赖 CDN。

**音频课（听这一课）**：课程内容校验通过后可为每课生成音频，播放器在新标签页打开，支持章节、相对倍速、倒退 15 秒、续听与文字稿。默认按 1.2× 生成，播放器默认相对倍速 1.0×；产物位于媒体缓存（默认 `~/.dsh/studymate/media-cache/<工作区哈希>/`），不写进学习工作区。旁白源文件为 `lessons/<序号>-<节点id>.narration.md`。支持 `edge`（默认，联网）、`native`（离线系统语音）、`breeze`（本地模型）三种 provider。

**旁白视频（看视频）**：打开 `video-web` 播放器，包含幻灯片、旁白、字幕与章节跳转。所有内容页有入场动画，停留段默认缓慢推镜（1.0 → 1.03），`--no-motion` 可关闭；可另外渲染 1920×1080 的 `video.mp4`（H.264 + AAC + 字幕轨）。播放器与应用自包含、离线可用；音频、字幕、封面与分镜位于同一产物目录。

**互动游戏与工作坊（开始闯关）**：科目页按大纲顺序生成关卡，完成上一关解锁下一关，只纳入同时具备课件与题库的节点。每关 3 条生命，客观题即时判分、答对加分与连击，答错扣命并进入关末复习；开放题、交付物题与预测题展开参考/证据后自评。进度存浏览器 `localStorage`，在 DSH 中 best-effort 写回 `attempts/`，版本冲突保留本地进度。游戏页面自包含，`file://` 可玩但不写回。当前仓库带一个试点工作坊「第 1 课工作坊：谁在停下来？」（仅第 1 课，五幕：读者模式、缺口实验、钩子工坊、模拟信息流、复盘钩子卡），其他课为题库闯关。

**内容校验与原生工具**：学习模式注册 9 个学习工具（工作区摘要、大纲/课件/题库/交接校验、位次重排、空题理由、导出、来源核验）、5 个 `studymate_task_*` 任务工具（状态/等待/取消/销毁/恢复）与 1 个 `studymate_lab_run` 实验运行工具；答疑模式只注册只读 `studymate_lesson_read`。工具清单与参数见 [`lib/tools/index.ts`](lib/tools/index.ts) 和[原生工具契约](preset/skills/learning-system/references/tools.md)。

## 学习工作区

默认工作区为 `~/StudyMate`，可用安装参数或配置改变：

```text
<LEARN_WORKSPACE>/
├── export/                      # 离线导出产物（入口 index.html）
└── .learning/
    ├── MEMORY.yaml              # 跨科目共享记忆
    └── subjects/<slug>/
        ├── subject.yaml  MISSION.md  RESOURCES.md  GLOSSARY.md
        ├── MEMORY.yaml          # 科目记忆
        ├── curriculum.yaml      # 大纲（知识点 DAG、kind、objective）
        ├── progress.yaml  misconceptions.yaml
        ├── lessons/             # <序号>-<节点id>.md 与 .quiz.json
        ├── attempts/            # 作答数据
        ├── lab/                 # 实操与参考答案
        ├── reference/  sources/  assets/
        ├── learning-records/
        ├── assessments/  sessions/  # 已退役，旧文件保留可读
        └── lessons/*.narration.md   # 可选：旁白源文件
```

音频、视频与游戏产物写入媒体缓存而不是学习工作区；`reference/` 与 `attempts/` 由阅读端写入，课件/题库/进度等学习内容由 Agent 写入。完整说明见 [使用说明 §六](docs/使用/使用说明.md#六学习数据存在哪)。

## 用法示例

- **「我不知道学什么，帮我选方向」** → 一次聊一个问题，可跳过或先看建议；选定方向后补齐开课信息，确认后接回建课与首课流程（见 [可选方向探索](docs/使用/使用说明.md#可选先探索学习方向)）。
- **「我想学 C++ 打竞赛」** → 先盘问目的/程度/项目/实验方式，再产出大纲路线图与科目主页，开第一课。
- **带着指定教材自学** → 盘问结束后主动提供本地资料路径（讲义、笔记或教材目录），系统把教材转成 Markdown 放进 `reference/`（学生能翻），把它收集到的在线来源转成 Markdown 放进 `sources/`（写课对齐用）；大纲与课件都对着这批原文写。
- **贴一段看不懂的课文 + 「这里没懂」** → 在主教练会话中当场答一小段，或在阅读端选中文本就地答疑；问答会记一条误解档案，送你回原位接着读。
- **「考考我」** → 现场出题 + 按可运行证据核验，给一份评估记录并更新进度。
- **「把这一课做成音频 / 视频 / 闯关」** → 在课件与题库通过校验后生成对应媒体产物，阅读端出现「听这一课」「看视频」「开始闯关」入口。
- **「太简单了 / 没听懂」** → 换讲法（加边界与反例，或降一层抽象），并把这条偏好记进共享记忆。

<img src="docs/images/preview-chat.png" width="640" alt="对话示例">

## 配置与维护

技能与原生工具由插件随包提供，DSH 侧不需要另装引擎副本。**只有开发或调试媒体产物时**才需要在仓库根目录运行命令：

```bash
# 媒体相关测试（6 个 test_media_* 套件）
npm run test:studymate-media

# TypeScript 类型检查
npm run typecheck

# 开发期生成媒体产物
npm run media:plan  -- --workspace <工作区> --subject <slug> --node <节点id>
npm run media:audio -- --workspace <工作区> --subject <slug> --node <节点id> --all
npm run media:video -- --workspace <工作区> --subject <slug> --node <节点id>
npm run media:game  -- --workspace <工作区> --subject <slug>
```

- **音频**：`media:audio` 默认 `edge` TTS，可用 `--provider native` 或 `--provider breeze`；`--scene` 可只生成指定场次，`--help` 列出全部选项。
- **视频**：`media:video` 默认复用 `code-video-showcase` 的 Playwright + FFmpeg 管线，可用 `--renderer <目录>`、`--no-motion`、`--no-mp4` 调整；缺少 ffmpeg 或渲染器会报错退出。
- **游戏**：`media:game` 从 `curriculum.yaml` + 题库生成 `game.json` 与自包含 `index.html`，试点工作坊另生成工作坊页面。
- **插件内测试**：`plugins/vyra-studymate/scripts/tests/` 还包含 `test_client_restore.mjs` 等单文件测试，可按需用 `node --experimental-strip-types <文件>` 运行；媒体套件未在根 `package.json` 单独拆分时以 `test:studymate-media` 为准。

引擎脚本已经没有了（Python 随 #83 退役），导出静态页面时才额外需要 Node.js 与 React（`npm i -g react react-dom`，或设置 `STUDYMATE_REACT_DIR`）。

## 项目结构

```text
vyra-studymate/
├── package.json            # 包名 dsh-vyra-studymate，bin studymate，导出与 files 白名单
├── cordis.patch.yml        # DSH 插件声明
├── bin/
│   ├── studymate.mjs       # CLI：install / export / build-plugin / build-antigravity
│   ├── dsh-plugin.mjs      # DSH 原生插件入口（.ts 源）
│   ├── learning-preset.mjs # 学习模式预设
│   ├── qa-preset.mjs       # 答疑模式预设
│   └── openai-plugin.mjs   # Codex / ChatGPT Work 插件构建
│   └── antigravity-plugin.mjs # Antigravity 多智能体插件构建
├── lib/
│   ├── client.js           # 阅读端本体（Client 半）
│   ├── tools/              # 原生工具、校验、导出、任务、实验
│   ├── media/              # 音频/视频/游戏生成管线
│   ├── export/             # 离线导出
│   ├── host/  tasks/  lab/  watch/  reach/  ask/
│   └── ...
├── preset/
│   ├── learning/  qa/      # 两条 DSH 预设
│   └── skills/             # 12 个 Skill（6 角色 + 6 协议）
├── openai/  antigravity/   # Codex / Antigravity 插件模板
├── scripts/                # 媒体脚本与测试
├── schemas/  templates/    # 数据 schema 与工作区骨架
└── docs/  assets/          # 文档、预览图与交流群二维码
```

DSH 侧就是**一个插件包**（`dsh-vyra-studymate`）：Host 半注册原生工具、阅读端数据路由、任务/实验/导出/文件监听，Client 半是阅读端；预设与工作区配置由插件或安装器写入。目录、文件归属与维护边界见[工程约束](docs/规范/工程约束.md)与[文件归属](docs/规范/文件归属.md)。

## 常见问题

<details>
<summary><b>装完看不到课件页</b></summary>

课件由**阅读端实时渲染**，不再预生成 HTML。确认 DSH 为 0.1.7-alpha.1+、已安装 `dsh-vyra-studymate` 并重启；在 DSH 里新建会话选「学习模式」或「答疑模式」，从侧边栏切到阅读端即可。要一份能离线打开的，运行 `node bin/studymate.mjs export`，产物在 `<工作区>/export/`。
</details>

<details>
<summary><b>音频、视频或闯关入口为什么没有出现？</b></summary>

这些入口只在对应媒体产物已生成且可用时显示；在会话中要求「把这一课做成音频/视频/闯关」或运行对应的 `npm run media:*` 命令即可生成。源文件改动后入口会标成「待更新」，重新生成即可。离线导出页不显示这些入口，因为媒体未打包进导出。
</details>

<details>
<summary><b>还需要装 Python 吗</b></summary>

不需要。引擎从 Python 脚本迁到了随包发的 TypeScript 插件（[ADR-0002](docs/adr/0002-引擎改用TypeScript.md)），安装器也不再探测 Python。只有导出静态页面时需要一份 React（`npm i -g react react-dom`，或用 `STUDYMATE_REACT_DIR` 指过去）。
</details>

<details>
<summary><b>为什么 npm test 跑不了？</b></summary>

本插件包本身没有 `scripts` 字段；测试和媒体脚本从 `dsh-vyra-plugins` 仓库根运行，见上文的 `npm run test:studymate-media`、`npm run typecheck` 与 `npm run media:*`。
</details>

<details>
<summary><b>离线能用吗？</b></summary>

学习数据全是本地纯文本，导出的页面自包含（无网络字体、无 CDN 依赖），`file://` 打开即用；离线导出不含音频/视频/游戏入口。音频课可选 `native` 或 `breeze` 本地 provider 离线生成，视频与游戏的产物本身可离线播放/游玩。只有需要核对易变内容、查一手资料或使用在线 TTS 时才联网。
</details>

更多问题（手改 YAML 的坑、大纲改节点后指针为什么会错、更换工作区）见 [使用说明 §八 常见问题](docs/使用/使用说明.md#八常见问题)。

## 贡献 / License

- **项目交流群**（上游 QQ）：161914370
- **参与开发**：欢迎通过 Issue / PR 反馈；改动前请先读[使用说明](docs/使用/使用说明.md)与[工程约束](docs/规范/工程约束.md)，并从仓库根运行 `npm run test:studymate-media` 与 `npm run typecheck`。
- **变更日志**：[CHANGELOG.md](CHANGELOG.md)
- **文档**：[使用说明](docs/使用/使用说明.md)（日常怎么用、课型与题型、媒体产物与工作区）· [Codex 与 ChatGPT](docs/使用/Codex与ChatGPT.md)（OpenAI 插件构建、安装与工作区）· [Antigravity 说明](docs/使用/Antigravity.md)（Antigravity 插件构建、多智能体协同与安装）· [课件内容格式](docs/规范/课件内容格式.md)（内容文件与题目位置的语法）· [阅读端呈现](docs/规范/阅读端呈现.md)（四个面「看起来对不对」的意图判据）· [文件归属](docs/规范/文件归属.md)（代称 ↔ 路径 ↔ 维护者）· [Agent 交接协议](docs/规范/Agent交接协议.md)（staged 子代理交付的机器边界）· [目标态规格](docs/设计/目标态规格.md)（重构后系统的形状与门禁）· [工程约束](docs/规范/工程约束.md)（目录约定、规则归属、原生工具指针）· [工作区数据骨架](templates/README.md)

> 说明：仓库内 `docs/使用/安装.md`、`Codex与ChatGPT.md` 与 `Antigravity.md` 仍保留上游 `@yunmiao/studymate` / `v1.0.0` 时期的命令与限制，尚未随本发布版同步；安装、构建与导出命令以本 README 和 `node bin/studymate.mjs --help` 为准。

### License

MIT（见 [LICENSE](LICENSE)，版权 Cattofu）。

## Star 趋势

<p align="center">
  <a href="https://star-history.com/#miaotofu01/study-mate&Date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=miaotofu01/study-mate&type=date&theme=dark" />
      <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=miaotofu01/study-mate&type=date" />
      <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=miaotofu01/study-mate&type=date" />
    </picture>
  </a>
</p>

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
