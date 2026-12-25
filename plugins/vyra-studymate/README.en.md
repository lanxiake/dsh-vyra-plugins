<p align="center"><img src="docs/images/logo.png" width="120" alt="StudyMate"></p>

<h1 align="center">StudyMate</h1>

<p align="center"><b>Your AI study partner: make a plan, explain the ideas, build projects, and master a subject</b></p>

<p align="center">
<img src="https://img.shields.io/badge/DSH-Learning%20Mode%20preset-1c5a40" alt="DSH Learning Mode preset">
<img src="https://img.shields.io/badge/Antigravity-multi--agent%20plugin-4285f4" alt="Antigravity plugin">
<img src="https://img.shields.io/badge/Node.js-22.19%2B%20%7C%2024-339933" alt="Node.js">
<img src="https://img.shields.io/github/license/Miaotofu01/Study-Mate" alt="MIT License">
</p>

<p align="center"><sub>StudyMate is a study assistant for math and computer science subjects, built on one principle: "learn with doing"</sub></p>

<p align="center"><sub>This repository ships <b>dsh-vyra-studymate</b>, which adds audio courses, narrated videos, and the interactive workshop on top of the original project. Upstream: <a href="https://github.com/Miaotofu01/Study-Mate">Miaotofu01/Study-Mate</a> (MIT)</sub></p>

[简体中文](README.md) · **English**

<p align="center"><a href="#quick-start">Quick Start</a> · <a href="#what-it-is">What It Is</a> · <a href="#core-features">Core Features</a> · <a href="#faq">FAQ</a> · <a href="docs/使用/使用说明.md">User Guide</a> · <a href="docs/使用/Antigravity.md">Antigravity Guide</a></p>

<p align="center"><img src="docs/images/taitou.png" width="860" alt="StudyMate: mascot, handwritten logotype, covered subjects (Linear Algebra / Calculus / Probability / C++ / Python / Machine Learning / Deep Learning), and the tagline &quot;Any subject, all in one place / Learn With Doing&quot;"></p>

> This is an English translation of the [Chinese README](README.md), which is the primary version. If the two disagree, the Chinese one is correct. The linked docs and the in-app interface are in Chinese.

## Screenshots

![StudyMate Learning screenshot 1](./assets/screenshots/01-overview.jpg)
![StudyMate Learning screenshot 2](./assets/screenshots/02-lesson.jpg)
![StudyMate Learning screenshot 3](./assets/screenshots/03-qa-chat.jpg)

## Preface

This project started as something I vibe-coded for my own use, and I never expected so many people to like it. But vibe-coded things come with a lot of problems, including but not limited to "bloated docs that read like AI wrote them and are hard to follow", "huge amounts of useless defensive code", and "messy feature modules".

It works reasonably well today, but it is still far from what I have in mind.

I don't think that does justice to all the trust and stars it has received. I'm going to face these problems head-on, review and rewrite every file by hand, and make the experience better in future updates. Thanks to everyone for using and supporting it. If you have any suggestions, please open an issue. This project will be maintained for the long term.

## Quick Start

### DeepSeek Harness

**Requirements**: DSH **0.1.7-alpha.1+** (native plugin APIs), Node.js `^22.19.0 || >=24.0.0`, and `pnpm` on PATH (`dsh plugin` forwards to pnpm). **Python is not required**: the engine and native tools are a TypeScript plugin that ships with the package.

#### Install

- Web (`dsh web`)

```bash
dsh plugin --profile web add dsh-vyra-studymate
```

- Desktop (DeepSeek Harness Desktop)

```bash
dsh plugin --profile desktop add dsh-vyra-studymate
```

- Mount from this repository (run from the `dsh-vyra-plugins` repo root)

```bash
dsh plugin --profile web add ./plugins/vyra-studymate
```

After installing, **restart DSH** (quit Desktop completely and reopen it). When creating a session, pick 「学习模式」 (Learning Mode) or 「答疑模式」 (Q&A Mode), then switch to the reader from the sidebar. On first start the plugin configures the workspace and both presets itself; existing configuration is kept.

#### Update

```bash
dsh plugin --profile web update dsh-vyra-studymate@latest
# Desktop
dsh plugin --profile desktop update dsh-vyra-studymate@latest
```

Then restart DSH and create a new session; the study workspace is unchanged.

- **Your first lesson**: pick 「学习模式」 when creating a new session and say "I want to learn [some subject]". Study data is written directly into the configured study workspace (staging mode has been removed, so there is no "ask where to put it at the end and move it again" step).
- **Not sure what to learn yet**: in the study conversation, say "I don't know what to learn, help me pick a direction". You can explore first and decide later whether to start a course. If you already have a subject in mind or are resuming, the usual flow applies.
- **The study workspace defaults to `~/StudyMate`; lessons, memory, and attempts all live there**. An existing configuration is kept.
- **Reading happens in the DSH reader**: switch to the reader from the sidebar to read lessons, answer exercises, search materials, ask questions, and run labs. Pages are rendered live by the reader; HTML is no longer pre-generated.
- **Q&A Mode**: a separate preset (order 20) for inline reader Q&A, with only the read-only `studymate_lesson_read` tool and the `local-qa` protocol. It dispatches no roles and schedules no courses.

#### Older DSH or a custom workspace

DSH below 0.1.7-alpha.1 has no native plugin API, so only the installer can copy "engine materials + one Learning Mode declaration". **The reader, Q&A preset, native tools, and media entries will not be available**:

```bash
npx -y dsh-vyra-studymate@latest install --workspace "D:/StudyMate-workspace"
# Or run the CLI directly from the repository
node bin/studymate.mjs install --workspace "D:/StudyMate-workspace"
```

The installer finds DSH on PATH or the copy bundled with DSH Desktop, defaults to `web`, and accepts `--profile` / `--dsh`. It requires Node.js `^22.19.0 || >=24` and `dsh >=0.1.5-rc.2`, and neither installs nor upgrades DSH. Pointing it at a new workspace only changes where future data is read and written; existing data is not moved. To move machines, copy the whole study workspace first (including the hidden `.learning/` directory).

For more about workspaces, updates, Desktop, and moving to another machine, see the [installation guide](docs/使用/安装.md). Its package names and old-version limits have not yet been synchronized with this release; commands in this README take precedence when they differ.

### Codex and ChatGPT Work

This repository builds the Codex / ChatGPT Work skill plugin from the current source (the old `v1.0.0`-only limit no longer applies). Commands below run from `plugins/vyra-studymate`; from the repo root, replace `bin/studymate.mjs` with `plugins/vyra-studymate/bin/studymate.mjs`:

```bash
node bin/studymate.mjs build-plugin [--output <dir>]
```

Output defaults to `dist/`: `dist/studymate/` is the full plugin directory and `dist/studymate-openai.zip` is the import archive. Import the ZIP through the plugin entry provided by Codex / ChatGPT (or use the plugin creator as described in the [import guide](docs/使用/Codex与ChatGPT.md) if there is no ZIP entry), then pick the `learning-system` skill in a new task. The build uses the current package version and all 12 skills; the old `v1.0.0` download links and "later versions are not guaranteed" notices no longer apply to this release.

### Google Antigravity

Build the Antigravity multi-agent plugin from the current source:

```bash
# Build and atomically install to ~/.gemini/config/plugins/studymate
node bin/studymate.mjs build-antigravity --install

# Or build only into a chosen output directory
node bin/studymate.mjs build-antigravity [--output <dir>]
```

The default artifacts are `dist/antigravity/studymate/` and `dist/antigravity/studymate-antigravity.zip`. `--install` installs into the Antigravity plugin directory and refuses to overwrite a directory containing non-StudyMate files. The build includes 5 role subagents, 12 skills, schemas, the workspace skeleton, and docs. See the [Antigravity Guide](docs/使用/Antigravity.md) for usage and architecture (it still describes the old version limits; the build commands above take precedence).

Offline export (works on any host, no DSH required):

```bash
node bin/studymate.mjs export [--workspace <dir>] [--out <dir>] [--subject <slug>] [--json] [--quiet]
```

Output defaults to `<workspace>/export/index.html`. Styles, formulas, images, and questions are inside the output directory, so it opens offline through `file://`. Export needs Node.js and a copy of React (`npm i -g react react-dom`, or set `STUDYMATE_REACT_DIR`). **Audio, narrated video, and game entries are not packed into the offline export.**

## What It Is

StudyMate is a **math/CS study workflow, set of SKILLs, and multi-host plugin** supporting:

- **Two native DSH presets**: Learning Mode (order 10) and Q&A Mode (order 20). Learning Mode combines a teaching persona with the learning-system coordinator and can dispatch course design, explanation, and practice evaluation roles. Each course can use the reader, audio courses, narrated videos, or interactive games/workshops, in any mix.
- **Codex / ChatGPT Work**: a skills-only plugin that does not need DSH, uses the host's file and command tools, and produces an offline reading copy with `studymate export`.
- **Google Antigravity**: a native multi-agent plugin with a coordinator, 5 subagents, and 12 skills.

The learning workflow organizes five roles as needed: source gathering (`resource-scout`), image collection (`image-scout`), course design (`curriculum-designer`), explanation (`learning-coach`), and exercise/evaluation (`practice-evaluator`). When the host supports subagents these are delegated; otherwise they run in sequence. Six protocols complete the set: `learning-discovery`, `lesson-design`, `layered-practice`, `evidence-check`, `local-qa`, and `record-keeping`.

- **Each subject has three parts: explanation, practice, and hands-on projects**: every subject gets one outline. Its nodes form a roadmap ordered by prerequisites, and each node is marked with a lesson type: concept, hands-on, or lab (written as `概念` / `实操` / `实验` in the outline). Progress is saved to files, so each new conversation picks up where you left off.
- **Lessons are the single source of truth; media are products**: audio courses, narrated videos, and interactive games/workshops are derived from lessons and quiz banks. Changing the source marks these entries as 「待更新」 (stale).
- **Shared memory across subjects**: it remembers your current level, which explanations work for you, and where you usually get stuck, so you don't have to introduce yourself again for the next subject.
- **Study data lives separately by default**: DSH installs default to `~/StudyMate`; the source directory only holds code and skills.

## Why Use It

| Common approach | Where it gets stuck | What StudyMate does |
| --- | --- | --- |
| Just chatting with an AI | Long sessions overflow the context; nothing is kept once the chat ends, so next time you start from zero | Information and preferences are kept in memory files; each session loads only the relevant memory and keeps the context short; lessons are textbook-style explanations with illustrations |
| Video courses / online classes | Uneven quality; they cost money; they can't keep pace with new developments | Explanations are tailored to you; it collects up-to-date sources and standards; fully open source |

## Core Features

**Course overview and outline roadmap**: the overview page lists all your subjects and where you are in each. Open a subject to see its roadmap of nodes, laid out in layers by dependency and colored by status. Click a node to expand its lesson cards in place.

<img src="docs/images/preview-index.png" width="640" alt="Roadmap example">

**Lessons are the main way you learn**: explanations in the style of classic textbooks, plenty of illustrations, and exercises and project goals tailored to you.

<img src="docs/images/preview-lesson.png" width="640" alt="Lesson example">

The reader is the output itself: lesson pages are rendered live by the reader, with formulas, images, and exercises all included. When you need a copy that opens offline, use export (`node bin/studymate.mjs export`, output in `<workspace>/export/`). The repository **no longer contains a sample workspace**: test subjects are created and thrown away on the fly ([ADR-0009](docs/adr/0009-示例与生成产物不再入库.md)). See the preview images above for screenshots.

**Leave and come back where you left off**: the left table of contents is open by default, so the lesson starts with the whole subject in view. Switch to another menu and click 学习 again, and you land where you left — the same subject and lesson, the same paragraph of the body, the same panes open, and the node tree still scrolled where it was ([ADR-0015](docs/adr/0015-切菜单回来落回上次那一屏.md)). If you collapsed the tree yourself, it stays collapsed: the memory outranks the default. When a subject is deleted or a node is renamed, it steps back one level at a time (lesson → subject → home) instead of rendering a shell that cannot find its content.

**Reader day to day**: search across subjects, add local materials to `reference/`, answer exercises in place with results written to `attempts/`, ask about selected text in the right-hand Q&A pane (or in a separate Q&A session), and work through guided `lab/` exercises. Exercises are resolved from `.quiz.json` by anchors; answers are never written back into `.quiz.json`. TeX formulas are typeset by the bundled offline KaTeX, with no CDN dependency.

**Audio course (听这一课)**: after a lesson passes validation, audio can be generated for it. The player opens in a new tab with chapters, relative playback speed, 15-second rewind, resume, and a transcript. Audio is generated at 1.2× by default; the player's default relative speed is 1.0×. Products live in the media cache (default `~/.dsh/studymate/media-cache/<workspace hash>/`), not in the study workspace. Narration source files are `lessons/<number>-<node-id>.narration.md`. Providers: `edge` (default, online), `native` (offline system speech), and `breeze` (local model).

**Narrated video (看视频)**: opens the `video-web` player with slides, narration, captions, and chapter jumps. Content pages have entrance animations and still holds use a slow push-in (1.0 → 1.03) by default; `--no-motion` disables it. It can also render a 1920×1080 `video.mp4` (H.264 + AAC + subtitle track). The player and app are self-contained and work offline; audio, captions, covers, and storyboards live in the same product directory.

**Interactive game and workshop (开始闯关)**: the subject page builds levels in outline order, unlocking the next after the previous; only nodes with both a lesson and a quiz bank become levels. Each level has 3 lives; objective questions are scored immediately with a combo bonus, while wrong answers cost a life and add the question to the end-of-level review. Open, deliverable, and prediction questions reveal reference material or evidence for self-assessment. Progress is stored in browser `localStorage` and, in DSH, written back to `attempts/` on a best-effort basis; on a version conflict local progress wins. Game pages are self-contained; `file://` works but does not write back. This repository includes a pilot workshop 「第 1 课工作坊：谁在停下来？」 (lesson 1 only, five acts: reader mode, gap experiment, hook workshop, simulated feed, review hook card); other lessons use the quiz game.

**Validation and native tools**: Learning Mode registers 9 learning tools (workspace summary, curriculum/lesson/quiz-bank/handoff validators, lesson renumbering, empty-reason application, export, source verification), 5 `studymate_task_*` task tools (status/wait/cancel/destroy/resume), and 1 `studymate_lab_run` lab runner; Q&A Mode registers only the read-only `studymate_lesson_read`. For the complete list and parameters, see [`lib/tools/index.ts`](lib/tools/index.ts) and the [native tool contract](preset/skills/learning-system/references/tools.md).

## Study Workspace

The default workspace is `~/StudyMate`; the installer or configuration can point it elsewhere:

```text
<LEARN_WORKSPACE>/
├── export/                      # Offline export (entry point index.html)
└── .learning/
    ├── MEMORY.yaml              # Shared memory across subjects
    └── subjects/<slug>/
        ├── subject.yaml  MISSION.md  RESOURCES.md  GLOSSARY.md
        ├── MEMORY.yaml          # Subject memory
        ├── curriculum.yaml      # Outline (knowledge DAG, kind, objective)
        ├── progress.yaml  misconceptions.yaml
        ├── lessons/             # <number>-<node-id>.md and .quiz.json
        ├── attempts/            # Answer data
        ├── lab/                 # Guided labs and reference solutions
        ├── reference/  sources/  assets/
        ├── learning-records/
        ├── assessments/  sessions/  # Retired; old files remain readable
        └── lessons/*.narration.md   # Optional narration source files
```

Audio, video, and game products are written to the media cache rather than the study workspace. The reader writes to `reference/` and `attempts/`; the agent writes lessons, quiz banks, progress, and other learning content. See [User Guide §6](docs/使用/使用说明.md#六学习数据存在哪) for details.

## Usage Examples

- **"I don't know what to learn, help me pick a direction"** → one question at a time; you can skip a question or look at suggestions first. Once you pick a direction, it fills in what it needs to start the subject and, after you confirm, moves on to building the subject and the first lesson (see [Optional: explore a direction first](docs/使用/使用说明.md#可选先探索学习方向)).
- **"I want to learn C++ for competitive programming"** → it first asks about your goal, level, projects, and how you want to do labs, then produces the outline roadmap and subject home page and starts the first lesson.
- **Self-study from a specific textbook** → once the questions are done, offer a local path to your materials (lecture notes, your own notes, or a textbook folder). The system converts the textbook to Markdown in `reference/` (for you to browse) and converts the online sources it gathered to Markdown in `sources/` (for keeping lessons aligned). Both the outline and the lessons are written against these originals.
- **Paste a passage you don't understand + "I don't get this part"** → the coordinator answers briefly in the session, or you select text in the reader for inline Q&A. A misconception record is added and you return to where you were reading.
- **"Quiz me"** → it writes questions on the spot, checks your answers against runnable evidence, gives an assessment record, and updates your progress.
- **"Turn this lesson into audio / video / a game"** → once the lesson and quiz bank pass validation, the media product is generated and entries such as 听这一课 / 看视频 / 开始闯关 appear in the reader.
- **"Too easy" / "I didn't get it"** → it switches explanations (adding edge cases and counterexamples, or dropping one level of abstraction) and saves that preference to shared memory.

<img src="docs/images/preview-chat.png" width="640" alt="Conversation example">

## Configuration and Maintenance

Skills and native tools ship with the plugin; there is no separate engine copy to install on the DSH side. You only need to run commands from the repo root **when developing or debugging media products**:

```bash
# Media tests (the six test_media_* suites)
npm run test:studymate-media

# TypeScript type check
npm run typecheck

# Generate media during development
npm run media:plan  -- --workspace <workspace> --subject <slug> --node <node-id>
npm run media:audio -- --workspace <workspace> --subject <slug> --node <node-id> --all
npm run media:video -- --workspace <workspace> --subject <slug> --node <node-id>
npm run media:game  -- --workspace <workspace> --subject <slug>
```

- **Audio**: `media:audio` uses `edge` TTS by default; use `--provider native` or `--provider breeze` to switch. `--scene` limits which scenes are generated; `--help` lists all options.
- **Video**: `media:video` reuses `code-video-showcase`'s Playwright + FFmpeg pipeline by default; use `--renderer <dir>`, `--no-motion`, or `--no-mp4` to adjust. Missing ffmpeg or renderer exits with an error.
- **Game**: `media:game` builds `game.json` and a self-contained `index.html` from `curriculum.yaml` and quiz banks; the pilot workshop also generates its workshop page.
- **Plugin tests**: `plugins/vyra-studymate/scripts/tests/` also contains single-file tests such as `test_client_restore.mjs`, run with `node --experimental-strip-types <file>` as needed. Use `test:studymate-media` for the media suites wired into the root scripts.

Engine scripts are gone (Python was retired in #83). Exporting static pages additionally needs Node.js and a copy of React (`npm i -g react react-dom`, or set `STUDYMATE_REACT_DIR`).

## Project Structure

```text
vyra-studymate/
├── package.json            # name dsh-vyra-studymate, bin studymate, exports and files whitelist
├── cordis.patch.yml        # DSH plugin declaration
├── bin/
│   ├── studymate.mjs       # CLI: install / export / build-plugin / build-antigravity
│   ├── dsh-plugin.mjs      # DSH native plugin entry (TypeScript source)
│   ├── learning-preset.mjs # Learning Mode preset
│   ├── qa-preset.mjs       # Q&A Mode preset
│   ├── openai-plugin.mjs   # Codex / ChatGPT Work plugin builder
│   └── antigravity-plugin.mjs # Antigravity multi-agent plugin builder
├── lib/
│   ├── client.js           # Reader (Client half)
│   ├── tools/              # Native tools, validation, export, tasks, labs
│   ├── media/              # Audio / video / game pipelines
│   ├── export/             # Offline export
│   ├── host/  tasks/  lab/  watch/  reach/  ask/
│   └── ...
├── preset/
│   ├── learning/  qa/      # Two DSH presets
│   └── skills/             # 12 skills (6 roles + 6 protocols)
├── openai/  antigravity/   # Codex / Antigravity plugin templates
├── scripts/                # Media scripts and tests
├── schemas/  templates/    # Data schemas and workspace skeleton
└── docs/  assets/          # Docs, preview images, and community QR code
```

On the DSH side, it is **one plugin package** (`dsh-vyra-studymate`): the Host half registers native tools, reader data routes, tasks/labs/export/file watching, and the Client half is the reader itself; the plugin or installer writes presets and workspace configuration. For directory conventions, file ownership, and maintenance boundaries, see [Engineering Constraints](docs/规范/工程约束.md) and [File Ownership](docs/规范/文件归属.md).

## FAQ

<details>
<summary><b>I installed it but can't see the lesson pages</b></summary>

Lessons are **rendered live by the reader**, and HTML is no longer pre-generated. Confirm DSH is 0.1.7-alpha.1+, `dsh-vyra-studymate` is installed, and DSH was restarted; create a new session with 「学习模式」 or 「答疑模式」 and switch to the reader from the sidebar. For an offline copy, run `node bin/studymate.mjs export`; the output is in `<workspace>/export/`.
</details>

<details>
<summary><b>Why are the audio, video, or game entries missing?</b></summary>

These entries appear only when the corresponding media product exists and is available. Ask in the session to turn the lesson into audio/video/a game, or run the matching `npm run media:*` command. When the source changes, the entry is marked 「待更新」 (stale) and can be regenerated. Offline export does not show these entries because media is not packed into the export.
</details>

<details>
<summary><b>Do I still need to install Python?</b></summary>

No. The engine moved from Python scripts to a TypeScript plugin that ships with the package ([ADR-0002](docs/adr/0002-引擎改用TypeScript.md)), and the installer no longer looks for Python. Only exporting static pages needs a copy of React (`npm i -g react react-dom`, or point `STUDYMATE_REACT_DIR` at one).
</details>

<details>
<summary><b>Why doesn't npm test work?</b></summary>

This plugin package has no `scripts` field of its own. Tests and media scripts run from the `dsh-vyra-plugins` repo root; see `npm run test:studymate-media`, `npm run typecheck`, and `npm run media:*` above.
</details>

<details>
<summary><b>Does it work offline?</b></summary>

Study data is local plain text, and exported pages are self-contained (no web fonts or CDN dependencies) and open directly through `file://`; offline exports omit audio/video/game entries. Audio uses `native` or `breeze` for offline providers, and video/game products themselves can be played offline. Network access is needed only for checking changing content, primary sources, or online TTS.
</details>

For more questions (pitfalls of hand-editing YAML, why the pointer goes wrong after changing outline nodes, changing workspaces), see [User Guide §8 FAQ](docs/使用/使用说明.md#八常见问题).

## Contributing / License

- **Community group** (upstream QQ): 161914370
- **Development**: issues and PRs are welcome. Read the [User Guide](docs/使用/使用说明.md) and [Engineering Constraints](docs/规范/工程约束.md) first, and run `npm run test:studymate-media` and `npm run typecheck` from the repo root.
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Docs** (in Chinese): [User Guide](docs/使用/使用说明.md) (everyday use, lesson and question types, media products, and the workspace) · [Codex and ChatGPT](docs/使用/Codex与ChatGPT.md) (building, installing, and the workspace for the OpenAI plugin) · [Antigravity Guide](docs/使用/Antigravity.md) (building, multi-agent collaboration, and installing the Antigravity plugin) · [Lesson Content Format](docs/规范/课件内容格式.md) (syntax for content files and exercise placement) · [Reader Presentation](docs/规范/阅读端呈现.md) (criteria for whether the four surfaces "look right") · [File Ownership](docs/规范/文件归属.md) (alias ↔ path ↔ maintainer) · [Agent Handoff Protocol](docs/规范/Agent交接协议.md) (machine boundaries for staged subagent delivery) · [Target State Spec](docs/设计/目标态规格.md) (the shape and gates of the system after the refactor) · [Engineering Constraints](docs/规范/工程约束.md) (directory conventions, rule ownership, native tool pointers) · [Workspace Data Skeleton](templates/README.md)

> Note: `docs/使用/安装.md`, `Codex与ChatGPT.md`, and `Antigravity.md` still carry upstream `@yunmiao/studymate` / `v1.0.0` commands and limits and have not yet been synchronized with this release. For install, build, and export commands, this README and `node bin/studymate.mjs --help` take precedence.

### License

MIT (see [LICENSE](LICENSE), copyright Cattofu).

## Star History

<p align="center">
  <a href="https://star-history.com/#miaotofu01/study-mate&Date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=miaotofu01/study-mate&type=date&theme=dark" />
      <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=miaotofu01/study-mate&type=date" />
      <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=miaotofu01/study-mate&type=date" />
    </picture>
  </a>
</p>

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)
