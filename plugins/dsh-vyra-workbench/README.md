# dsh-vyra-workbench

**简体中文** · [English](README.en.md)

工作台（Workbench）服务的 Host 半边。用户自己的工作台定义存在磁盘上，这个包负责把它们安全地读回来、写下去、回滚。

> 这一版包含**存储层**（路径白名单、`vyra.workbench/1` 校验、原子写、快照与逐级撤销）、**HTTP 端点**（同源 + 绑定地址 + 大小上限）、**记录包**、**五个 Agent 工具**、**当前工作台的系统提示段**，以及运行时注册的 `workbench` 技能；市场页面的「工作台」页签由 `dsh-vyra-plugin-market` 读取这些端点。模板副本 `lib/templates.data.json` 由仓库脚本 `scripts/build-index.mjs` 生成，漂移由 `test/templates.test.mjs` 与 `verify:index` 两道守卫拦住。

## 安装

**DSH Web（默认）**

```sh
dsh plugin --profile web add dsh-vyra-workbench
```

**DSH Desktop**

```sh
dsh plugin --profile desktop add dsh-vyra-workbench
```

**从本仓库源码**

```sh
git clone https://github.com/lanxiake/dsh-vyra-plugins.git
dsh plugin --profile web add ./dsh-vyra-plugins/plugins/dsh-vyra-workbench
```

升级 / 卸载：

```sh
dsh plugin --profile web update dsh-vyra-workbench
dsh plugin --profile web remove dsh-vyra-workbench
```

安装后重启 DSH 生效。插件没有配置项（`cordis.patch.yml` 只有一行无 `config` 的插件行）；行为由两个环境变量调整：

| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `DSH_WORKBENCH_HOME` | `~/.dsh/workbench-suites` | 存储根目录（数据、快照、记录包都在这下面） |
| `DSH_WORKBENCH_TEMPLATES` | 包内 `lib/templates.data.json` | 指向另一份模板 JSON 文件；在挂载时读取一次 |

## Agent 工具

| 工具 | 入参 | 作用 |
|---|---|---|
| `workbench_list` | 无 | 列出模板（含成员数、已被某个本地工作台列出的成员数 `membersInKnownWorkbenches`、未归入的 `membersUnaccounted`）、本地工作台摘要（成员/启用数、是否 active、dirty、更新时间）、当前 `active`（没有 active 时省略该键），以及读不出来的文件 `unreadable` |
| `workbench_get` | `id` | 读取一个用户工作台的全量文档：标题、成员（含标题、启用标记）、`nav`、`actions`、`capabilities` |
| `workbench_preview` | `{ template, bundles? }` 或 `{ id, changes[], bundles? }` | 只读计划。模板计划逐成员返回 `have`（已装）/ `install`（可装）/ `platform-skip`（本平台跳过）/ `not-in-index`（索引里没有）；`blocked` 是缺必选成员导致的阻塞，`warnings` 是可选成员缺失；`deferred` 是平台未知且否则会安装的成员。变更计划返回候选文档、`diff` 与 `undoSteps` |
| `workbench_apply` | `{ id, changes[], confirm }` | **写**：加 / 减成员、启用 / 禁用、改工作台标题（`rename`）、调整顺序（`reorder`）。未传 `confirm: true` 时只返回计划（`applied: false`），不写盘、不留快照 |
| `workbench_undo` | `{ id? }` | 逐级回退一次；省略 `id` 时回退 active 工作台（没有 active 但恰好只有一个工作台有快照时回退它）。每次调用只退一步 |

`bundles` 是宿主 bundle 列表的 `[name, { installed, enabled, readOnlyReason? }]` 对。`workbench_preview` 的返回带 `catalogue`：`'arguments'` 表示调用方给了 bundle 清单；`'unknown'` 表示没给，此时成员行是保守的 `unknown`，不会声称任何东西已安装。模板计划则按 `planInstall` 判定：`rows` 是成员表，`deferred` 收集平台未知、否则会安装的成员（保留 `install` 状态，但标 `platform: 'unknown'`、`enable: false`），`blocked` 是缺必选成员导致的阻塞，`warnings` 是可选成员缺失；`bundles` 缺失时不会进入平台判定，所有行都是 `unknown`。成员行状态来自 `planInstall`：`have`（已装）/ `install`（可装）/ `platform-skip`（本平台跳过）/ `not-in-index`（索引里没有）。

`workbench_apply` 的规则：

| 规则 | 说明 |
|---|---|
| 必须 `confirm === true` | 否则只回计划，**不写盘、不留快照**；调用前应先给用户看 `workbench_preview` 的结果 |
| 只能改已存在的工作台 | 拼错 id 会报错，不会在磁盘上凭空建出空文档 |
| 拒绝改服务自己 | `dsh-vyra-workbench` 不能作为成员加入，任何 `changes[].name` 命中它都会被拒 |
| 操作必须有意义 | `add` 已存在的成员、对不存在的成员执行 `remove`/`enable`/`disable`/`reorder` 会报错；无变化的 `enable`/`disable`/`reorder`/`rename` 不进 `diff` |
| 成员数量约束 | 变更后至少 1 名、最多 40 名成员 |
| `changes` 的形状 | `op` ∈ `add` / `remove` / `enable` / `disable` / `rename` / `reorder`；`rename` 用 `title: { zh: '…' }`，`reorder` 用 `index`（会被夹到合法范围） |
| Agent 加的成员 | 记 `source: 'agent'`；若模板里有同名成员，会继承模板的标题、`role`、`when`、`required`、`enabled` |
| 快照与撤销步数 | `undoSteps` 按 `changes` 中不同操作种类计数（`reorder` 与成员列表编辑共用一步；无变化的操作也计入）。`workbench_apply` 先按这个数留 `apply` 快照，`store.write` 写盘前还会再留一份 `write` 快照；`workbench_undo` 一次只消耗最近一份，所以首次撤销回到改动前，之后若还有多余撤销步会落在重复快照上（内容不变） |
| 记录包与重启提示 | 写盘后立即重建派生记录包并返回 `record`；含 `add` / `remove` 时返回 `requiresRestart: true` |

## 宿主集成

- **系统提示段**：`vyra-workbench:active`（顺序 10100，≤ 400 字，整段截断）。只有存在 active 工作台时才渲染；没有 active 或工作台读不出来时返回空串。提示段告诉 Agent 当前在哪个工作台、有哪些成员、`capabilities` 里能做什么；但插件调用 `sectionText(active, workbench)` 时没有传 `bundles`，按 `buildSectionText` 当前实现，每个成员都会被 `coverageOf` 判为未装，因此只要工作台有成员，段首就会显示「还有 N 个未装」（成员为 0 时才显示「已就绪」）。这是当前实现与代码注释之间尚未对齐的地方，见「已知限制」。
- **技能**：`workbench` 技能通过 `ctx.inject(['skills'])` 在运行时注册（内容来自包内 `skills/workbench/SKILL.md`），不复制到 `~/.dsh/skills`，插件卸载即消失；`skills` 服务不存在时只少这份说明，工具照常工作。
- **记录包**：每个用户工作台对应一个派生空包 `packages/dsh-vyra-workbench-<id>-local/`，内含 `package.json`（身份 + 成员名，`listedByDefault: false`）和内容为 `[]` 的 `cordis.patch.yml`。它让宿主与 Agent 能通过 bundle 列表看见工作台，并让 profile 的启用集合成为「当前工作台」的单一真相，不引入第二份状态。记录包随时可重建；重建失败不会让当前请求失败，只通过 `record: { written: false, error }` 报告。
- **市场页签**：`dsh-vyra-plugin-market` 的工作台页面读取下面的 HTTP 端点；本包不 import 市场包，也不访问网络。

## HTTP 端点

前缀 `/vyra-workbench/api`，共 10 条路由：

| 方法与路径 | 作用 |
|---|---|
| `GET /state` | `{ version, active, workbenches: [id], history: 最近 20 条, unreadable }` |
| `GET /workbenches` | 所有本地工作台的摘要列表 |
| `GET /templates` | 挂载时读入的模板数组（不访问网络） |
| `GET /workbenches/<id>` | 一个工作台的全量文档；不存在回 404 |
| `PUT /workbenches/<id>` | 校验并写入文档；要求 body 的 `id` 与路径一致；成功返回 `{ ok, workbench, stripped }` |
| `DELETE /workbenches/<id>` | 删除定义（删除前留快照，历史保留，仍可撤销）；不存在回 404 |
| `POST /workbenches/import` | 导入一个文档或 `{ workbenches: [...] }`；id 冲突会自动改名；全部失败回 400，部分成功回 200 并在 `warning` 里说明失败项 |
| `POST /apply` | 切换当前工作台：body `{ active: <id> \| null, actor? }`；只改 `state.json` 并记历史，真正启用/停用成员由市场客户端负责；未保存的 id 回 400 |
| `POST /undo` | 回退一步：body `{ id? }`；返回恢复后的工作台与消耗掉的快照 |
| `POST /record` | 重建记录包：body `{ id? }`（省略则全部）；先校验已存文档，返回 `written` 与 `check` |

四类规则在每一条路由上都成立：

- **Fence 先于读 body**：写方法（`POST` / `PUT` / `DELETE` / `PATCH`）必须带同源 `Origin`；读请求可以不带 `Origin`，但带了就必须同源；`Sec-Fetch-Site: cross-site` 一律拒绝；桌面端的 `dsh-app://` 只在 loopback Host 上放行；监听非 loopback（且非通配 `0.0.0.0` / `::`）时要求 `Host` 与绑定地址一致。
- **请求体上限 256 KiB**：声明的 `Content-Length` 超限在读取前拒绝，chunked 超限在越界的那一块立即拒绝并断开。
- **id 校验**：路径里的 id 解码后必须通过 `isWorkbenchId`，否则到不了文件路径。
- **错误形状统一**：`{ error: { code, message, details? } }`，`code` 只来自 `bad-request` / `forbidden` / `not-found` / `too-large` / `internal`；所有 JSON 响应 `cache-control: no-store`；内部异常只回 `internal` 并交给日志，不回栈（栈会泄露用户目录）。

## 模板来源

模板是市场索引顶层的 `workbenches` 数组。两个包可以独立安装，服务端又不许访问网络，所以本包内置一份构建时从 `docs/index.json` 复制的副本 `lib/templates.data.json`：

- 它是生成物，不要手改：`node scripts/build-index.mjs` 从同一份数据写出索引和这份副本；`verify:index` 与 `test/templates.test.mjs` 会拦住漂移。
- `DSH_WORKBENCH_TEMPLATES` 可指向另一份文件；只在插件挂载时读取一次。
- 读不到、不是数组或 JSON 损坏时降级成 `[]` 并记一条警告；用户自己工作台的读取、写入、撤销和提示段都不受影响。
- `lib/when-platforms.json` 同样是生成的平台名清单，供平台规则校验使用。

## 存在哪里

```
~/.dsh/workbench-suites/
├── workbenches/<id>.json      # 每个用户工作台一个文件
├── state.json                 # 当前启用的工作台 + 动作历史
├── history/<id>/              # 快照，每个工作台最多保留 20 份
└── packages/                  # 派生记录包（Agent apply/undo 时重建，也可 POST /record 重建）
    └── dsh-vyra-workbench-<id>-local/
        ├── package.json
        └── cordis.patch.yml   # []
```

根目录可用 `DSH_WORKBENCH_HOME` 覆盖（测试与「数据放别处」都靠它）。目录名沿用 `workbench-suites`，磁盘路径不作为产品名词；产品层与文档一律叫「工作台」。

## 硬规则

| 项 | 规则 |
|---|---|
| 依赖 | 只用 `node:` 内建，`node xx.mjs` 直接可跑，装了插件也没有 `node_modules` |
| id | `^[a-z0-9][a-z0-9-]{1,39}$`；拒绝绝对路径、`..`、空 id；所有路径经 `assertInside(root, target)` 防越界 |
| 写盘 | 先写同目录 `.tmp`（带 pid 与计数防冲突）再 `rename`，崩在半路也只会看到旧文件或新文件 |
| 凭据 | 任意深度上命中凭据命名的键（`token` / `apiKey` / `apiToken` / `password` / `secret` / `authorization` / `credentials` 及 `*Key` / 驼峰后缀等）会从结果里删除，JSON 路径记进 `stripped` 交还调用方——不静默丢，也不落盘 |
| 未知键 | 顶层只认白名单 `USER_WORKBENCH_KEYS`；其余键静默丢弃（旧版本不该对每个新字段报警告）。模板专属的 `icon` / `audience` / `source` 也会在存成用户文档时被去掉 |
| 校验失败 | `validateUserWorkbench` 返回 `{ ok: false, errors, stripped }`，绝不抛错——输入来自用户粘贴或 Agent 生成的 JSON |
| 成员 | 超过 40 名报错；重名成员报错；`capabilities` 最多 400 字符/项；非法角色/平台/标志逐项报告 |
| 快照 | 每次写盘、删除前自动快照；每台工作台保留最近 20 份，超出删最旧 |
| 撤销 | `undo()` 逐级回退：恢复最近一份快照并把它消耗掉，再按一次会退到更早一步；撤销本身不产生快照，因此不会在前两个状态之间来回跳；没有 redo |
| 记录包 | 派生、可重建，不是真相源；`writeRecord` 不会因为重建失败而让写工作台失败 |

## 已知限制

| 限制 | 事实 | 影响 / 应对 |
|---|---|---|
| **提示段就绪标签偏保守** | 插件调用 `sectionText(active, workbench)` 时不传 `bundles`，`buildSectionText` 把没有清单视为没有任何成员已装；有成员时显示「还有 N 个未装」 | 只影响提示段首行文案，不影响工具 / HTTP / 存储；成员列表与能力说明仍正确 |
| **apply 的快照数多于「一次改动」** | `workbench_apply` 按 `undoSteps` 追加快照，`store.write` 自己又留一份 `write` 快照；无变化的操作也会计入 `undoSteps` | 首次 `workbench_undo` 总能回到改动前；后续多余撤销可能落在内容相同的重复快照上，需要再撤一次才到更早状态 |
| **HTTP `/undo` 不重建记录包** | Agent 工具 `workbench_undo` / `workbench_apply` 与 `POST /record` 会调用 `writeRecord`；HTTP `POST /undo` 只恢复文档 | 从市场页面撤销后若需要同步记录包，再调用一次 `POST /record` 或让 Agent 操作 |
| **记录包是派生的** | `packages/dsh-vyra-workbench-<id>-local/` 由工作台文档生成，不是真相源；重建失败只报告 `record: { written: false, error }` | 文档始终以 `workbenches/<id>.json` 为准；记录包可由 `POST /record` 随时重建 |
| **构建产物依赖仓库脚本** | `lib/templates.data.json`、`lib/when-platforms.json`、`lib/schema.rules.mjs` 由仓库根目录脚本生成，`scripts/` 与 `test/` 不在发布包 `files` 里 | 改模板或规则要在本仓库里执行 `node scripts/build-index.mjs` 并跑测试；发布包只消费生成结果 |
| **旧文档覆盖边界** | 写盘时，不可读的 JSON 文件会被新文档覆盖；但「可读却通不过当前校验」的旧文档会被拒绝覆盖并在 `errors` 里说明 | 手工修坏的文件可以直接用新写入修复；旧版本文档需要先修正再写 |

## 模块

- `index.js` — 包入口 `apply(ctx)`：`name = 'dsh-vyra-workbench'`，`inject = ['tools', 'systemPrompt']`；解析根目录、创建 store、挂载时加载模板、调用 `registerWorkbench`，再通过 `ctx.inject(['webServer'])` 注册 `/vyra-workbench/api` 前缀路由。
- `lib/paths.mjs` — `workbenchRoot()`、`workbenchesDir()`、`statePath()`、`historyDir()`、`packagesDir()`、`assertInside(root, target)`。
- `lib/schema.mjs` — `USER_WORKBENCH_KEYS`、`isUserWorkbenchKey(id)`、`validateUserWorkbench(value)`、凭据剥离；导出 `isWorkbenchId`、`recordBundleName`、`SCHEMA` 等规则函数。
- `lib/schema.rules.mjs` — 与市场/构建侧共享规则的包内生成副本（由仓库 `scripts/build-index.mjs` 从 `scripts/workbench-schema.mjs` 生成；字节级守卫在 `test/templates.test.mjs`）。
- `lib/store.mjs` — `createStore({ root })`：`list / read / write / remove / state / setState / snapshot / undo / history`，全部同步；`MAX_SNAPSHOTS = 20`。
- `lib/record.mjs` — `recordDir(root, id)`、`writeRecord(root, workbench)`、`checkRecords(root, workbenches)`：派生记录包的读写与一致性检查。
- `lib/routes.mjs` — `API_PREFIX`、`BODY_LIMIT`、`createRoutes({ root, templates, now, log, bindHost })`：HTTP 面与 body 上限。
- `lib/fence.mjs` — `fenceAllows({ method, origin, host, bindHost, secFetchSite, referer })`、`isLoopbackHostname(value)`。
- `lib/tools.mjs` — `createTools({ store, templates, root, now, platform })`：五个工具定义 + `sectionText(activeId, workbench)`（≤ `SECTION_LIMIT` 400 字），并导出 `planInstall` / `planSwitch` 供交叉测试。
- `lib/plan.mjs` — `planInstall(template, bundles, platform)` / `planSwitch(target, current, bundles)`，与市场包的 `workbench/plan.mjs` **有意重复**的一份（两个包互不依赖），由 `test/tools.test.mjs` 交叉比对。
- `lib/context.mjs` — `loadTemplates({ read, warn, env })`、`registerWorkbench(ctx, { store, root, templates, platform })`：注册工具、提示段与运行时技能。
- `lib/templates.data.json` / `lib/when-platforms.json` — 构建产物（模板副本与合法平台名清单）。
- `skills/workbench/SKILL.md` — 随包技能正文，指导 Agent 按 `list → preview → apply(confirm) → undo` 操作。

## 测试

```sh
npm test
# 等价于：node --test 'test/*.test.mjs'
```

共 7 个测试文件（`context` / `fence` / `record` / `routes` / `store` / `templates` / `tools`），93 个测试用例；只用 `node:` 内建，不需要先安装依赖。`test/templates.test.mjs` 同时检查 `lib/templates.data.json` 与 `docs/index.json`、`lib/schema.rules.mjs`、`lib/when-platforms.json` 是否同步。

> Windows 提示：`package.json` 里的 `'test/*.test.mjs'` 带引号，在 cmd / PowerShell 下 Node 不会展开通配符，会显示 `tests 0`；直接运行 `node --test test/*.test.mjs`（由 shell 展开）或 `node --test test` 即可。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

## License

MIT
