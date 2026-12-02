# dsh-vyra-workbench

工作台（Workbench）服务的 Host 半边。用户自己的工作台定义存在磁盘上，这个包负责把它们安全地读回来、写下去、回滚。

> 这一版包含**存储层**（路径白名单、`vyra.workbench/1` 校验、原子写、快照与逐级撤销）、**HTTP 端点**（同源 + 绑定地址 + 大小上限）、**记录包**、**五个 Agent 工具**、**当前工作台的系统提示段**，以及随附的 `skills/workbench` 技能；市场页面的「工作台」页签由 `dsh-vyra-plugin-market` 读取这些端点。模板副本 `lib/templates.data.json` 由 `scripts/build-index.mjs` 生成，漂移由 `test/templates.test.mjs` 与 `verify:index` 两道守卫拦住。

## Agent 工具

| 工具 | 入参 | 作用 |
|---|---|---|
| `workbench_list` | 无 | 模板（含"有几个成员已被某个本地工作台收纳"）与本地工作台摘要，加当前 active（无 active 时该键省略） |
| `workbench_get` | `id` | 一个工作台的全量文档 |
| `workbench_preview` | `{ template?, bundles? }` 或 `{ id, changes[], bundles? }` | 只读计划：每个成员是已装 / 可装 / 本平台跳过 / 索引里没有 |
| `workbench_apply` | `{ id, changes[], confirm }` | **写**：加 / 减成员、改启用标记、改排序、改名字 |
| `workbench_undo` | `{ id? }` | 逐级回退一次 |
| `workbench_apply` 的硬规则 |
|---|
| 必须 `confirm === true`；否则只回计划，**不写盘、不留快照** |
| 拒绝改 `dsh-vyra-workbench` 自己（改掉服务 = 工具和记录包一起没了） |
| 拒绝不存在的工作台（拼错 id 不会在磁盘上变出一个空文档） |
| Agent 加的成员记 `source: 'agent'` |
| 每次写入按"改动了几件事"留对应数量的快照，所以 `workbench_undo` 一次只退一步 |

模板来自市场索引的同款数据：`lib/templates.data.json` 是从 `docs/index.json` 的 `workbenches` 复制的副本（两包各自可独立安装，服务端不许 import 市场包），索引里模板有变动就要重新复制一次。环境变量 `DSH_WORKBENCH_TEMPLATES` 可指向另一份文件；读不到就降级成 `[]` 并记一条警告，工具的其余部分照常工作。

当前工作台处于 active 时，`vyra-workbench:active` 提示段（≤ 400 字，整段截断）告诉 Agent 它在哪个工作台里、有哪些成员、能做什么。

## 存在哪里

```
~/.dsh/workbench-suites/
├── workbenches/<id>.json      # 每个工作台一个文件
├── state.json                 # 当前启用的工作台 + 动作历史
├── history/<id>/              # 快照，每个工作台最多 20 份
└── packages/                  # 记录包（应用工作台时生成，可随时重建）
```

根目录可用环境变量 `DSH_WORKBENCH_HOME` 覆盖（测试与"数据放别处"都靠它）。目录名沿用 `workbench-suites`，磁盘路径不作为产品名词；产品层与文档一律叫「工作台」。

## 硬规则

| 项 | 规则 |
|---|---|
| 依赖 | 只用 `node:` 内建，`node xx.mjs` 直接可跑，装了插件也没有 `node_modules` |
| id | `^[a-z0-9][a-z0-9-]{1,39}$`；拒绝绝对路径、`..`、空 id |
| 写盘 | 先写同目录 `.tmp` 再 `rename`，崩在半路也只会看到旧文件或新文件 |
| 凭据 | 任何深度上命中 `token` / `apiKey` / `apiToken` / `password` / `secret` / `authorization` / `credentials` 的键**从输出里删掉**，并把 JSON 路径记进 `stripped` 交还调用方 —— 不静默丢，也不落盘（设计 §9） |
| 未知键 | 顶层只认白名单；其余键**静默丢弃**（旧版本不该对每个新字段报警告） |
| 快照 | 每次写盘、删除前自动快照；每台工作台保留最近 20 份 |
| 校验失败 | 返回 `{ ok: false, errors }`，绝不抛错——输入来自用户粘贴的 JSON |
| 撤销 | `undo()` 逐级回退：恢复最近一份快照并把它消耗掉，所以再按一次会退到更早的那一步；撤销本身不产生快照，因此不会在前两个状态之间来回跳 |

## 模块

- `lib/paths.mjs` — `workbenchRoot()`、`workbenchesDir()`、`statePath()`、`historyDir()`、`packagesDir()`、`assertInside(root, target)`
- `lib/schema.mjs` — `validateUserWorkbench(value)`、`isWorkbenchId(id)`、`recordBundleName(id)`
- `lib/store.mjs` — `createStore({ root })`：`list / read / write / remove / state / setState / snapshot / undo / history`，全部同步
- `lib/record.mjs` — `writeRecord(root, workbench)`、`checkRecords(root, workbenches)`：每个工作台一个派生的空 bundle
- `lib/routes.mjs` — `createRoutes({ root, templates, bindHost })`：`/vyra-workbench/api` 下的 HTTP 面，前面有一道 fence
- `lib/tools.mjs` — `createTools({ store, templates, root })`：五个工具定义 + `sectionText(activeId, workbench)`
- `lib/plan.mjs` — `planInstall` / `planSwitch`，与市场包的 `workbench/plan.mjs` **有意重复**的一份
- `lib/context.mjs` — `loadTemplates()`、`registerWorkbench(ctx, …)`：把工具和提示段挂到 Cordis 上下文上

规则的唯一实现是 `scripts/workbench-schema.mjs`；它由 `scripts/workbench-build.mjs` 生成包内副本 `lib/schema.rules.mjs`，字节级守卫在 `test/templates.test.mjs`，脚本侧守卫在 `scripts/workbench-build.test.mjs`。`lib/plan.mjs` 与市场的 `workbench/plan.mjs` 有意各存一份（两个包互不依赖），由 `test/tools.test.mjs` 交叉比对，冲突时以规则实现为准。

## 测试

```bash
node --test 'test/*.test.mjs'
```

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
