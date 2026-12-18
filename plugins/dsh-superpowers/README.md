# @anht3889/dsh-superpowers

**简体中文** · [English](README.en.md)

DeepSeek Harness profile 插件：挂载 [obra Superpowers](https://github.com/obra/superpowers) 技能，并在会话开始时注入 `using-superpowers` 方法论指引。

## 它做什么

在 profile 加载时，本插件会：

1. **挂载技能** — 解析 Superpowers 的 `skills/` 目录，注册一个隔离的 `dsh-skill-filesystem` provider（`providerName: superpowers`、`includeDefaultRoots: false`、`watch: false`），让 Agent 能通过 `skill` 工具加载这些技能。
2. **注册启动段** — 读取 `using-superpowers/SKILL.md` 正文（去掉 YAML frontmatter）并追加一段 DeepSeek Harness 说明，注册为持久的系统提示词段 `superpowers:bootstrap`（order 50）。该段在第一次模型请求时就存在，而不是等到会话启动后注入。
   - 追加的说明提醒模型：用 `skill` 工具加载技能；使用裸技能名（如 `brainstorming`），忽略 `superpowers:` 这一 provider 前缀；不要假定 Claude Code 专有的工具或 hooks 可用。
   - 若 `using-superpowers/SKILL.md` 缺失，只记录警告并跳过 bootstrap，技能仍正常挂载。

## 安装

```sh
npx @deepseek-ai/dsh plugin --profile web add @anht3889/dsh-superpowers
npx @deepseek-ai/dsh plugin --profile headless add @anht3889/dsh-superpowers
```

要求 Node.js `^22.19 || >=24`。

## 技能从哪来

本包把 Superpowers 技能**直接收录在包内**：`vendor/superpowers/skills/` 随仓库和 tarball 一起发布（`package.json` 的 `files` 包含 `vendor/superpowers/**`），包含 15 个技能：

`brainstorming`、`diagnosing-superpowers`、`dispatching-parallel-agents`、`executing-plans`、`finishing-a-development-branch`、`receiving-code-review`、`requesting-code-review`、`subagent-driven-development`、`systematic-debugging`、`test-driven-development`、`using-git-worktrees`、`using-superpowers`、`verification-before-completion`、`writing-plans`、`writing-skills`。

运行时解析顺序：

1. 优先使用本包内的 `vendor/superpowers/skills`（必须是非空目录）；
2. 找不到时回退到已安装的 `superpowers` npm 包里的 `skills/`（本地开发形态）；
3. 两者都不可用时抛出错误，列出各自的失败原因。

这样做的原因：pnpm 11 默认开启 `blockExoticSubdeps`，以 git URL 解析的**子**依赖会以 `ERR_PNPM_EXOTIC_SUBDEP` 失败，所以已发布的插件不能靠 git URL 依赖 Superpowers；把技能随 tarball 发布也意味着 profile 安装只需要 npm registry，无需访问 `codeload.github.com`。

上游版本通过 `package.json` 的 devDependency 固定在一个不可变 commit 上：

```json
"superpowers": "github:obra/superpowers#8ca22dba9a94f28898bbce59f2537ff4d87c747d"
```

**注意：本快照的 `package.json` 没有 `scripts` 字段，也没有 `prepack` / `vendor:skills` 脚本或 `scripts/` 目录。** `vendor/superpowers/` 是直接提交进仓库的快照，修改 devDependency 不会自动刷新它；要跟进上游新版本，需要手工同步 `vendor/superpowers/` 并发布新的插件版本。消费者升级的是本插件，而不是直接升级 Superpowers。

## 配置

在 profile 的 Cordis 配置或 patch 中，可选插件配置：

```yaml
- name: '@anht3889/dsh-superpowers'
  config:
    injectBootstrap: false   # 默认 true
```

当 `injectBootstrap` 为 `false` 时，技能仍然挂载，但跳过系统提示词 bootstrap 段。默认的 `cordis.patch.yml` 只插入 `id: dsh-superpowers` 行，不附带 config。

## 本地开发

本快照没有构建步骤（没有 `scripts`、`lib/types/` 或 `src/`）。直接把目录加进 profile 即可：

```sh
dsh plugin --profile <name> add /path/to/dsh-superpowers
```

需要 profile 一侧能解析 `package.json` 声明的依赖与 peer 依赖：`@deepseek-ai/schemastery ^3.18.1`、`@deepseek-ai/cordis ^4.0.5-alpha.1`、`@deepseek-ai/dsh-skill-filesystem ^0.2.1-alpha.1`、`@deepseek-ai/dsh-system-prompt ^0.2.1-alpha.1`。

## 不要重复挂载

每个 profile **只安装一次**本插件。不要再把 Superpowers 技能复制进 `~/.dsh/skills`，也不要为同一批内容再挂一个 skill-filesystem provider——那会让技能名重复，干扰技能目录。

## 已知边界

- `package.json` 声明了 `types: lib/types/index.d.ts` 以及 `files` 中的 `lib/types/**/*.d.ts`，但当前仓库快照不含 `lib/types/` 目录，也没有类型构建脚本；类型声明需从上游仓库的构建产物获取。
- 仓库快照不含测试文件；`devDependencies` 中的 `typescript`、`vitest` 没有对应的 npm 脚本。
- 技能目录采用 `watch: false`：安装后内容不会热更新，升级插件后重启 DSH 生效。

## License

MIT。本包代码见 [LICENSE](LICENSE)；随包收录的 Superpowers 技能来自 obra/superpowers，其 MIT 许可（Copyright (c) 2025 Jesse Vincent）见 `vendor/superpowers/LICENSE`。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
