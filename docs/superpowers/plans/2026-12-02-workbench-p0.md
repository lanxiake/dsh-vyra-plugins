# 工作台（Workbench）实施计划 — 阶段 A：框架

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让插件市场多出一个「工作台」页，用户可以按模板一键装齐一套插件、在自己的工作台里加减成员、一键切换当前工作台，并由 Agent 在对话里读取、预览和修改这些工作台。

**Architecture:** 工作台是**数据**不是代码。模板写在索引顶层的 `workbenches[]`；用户工作台存成 `~/.dsh/workbench-suites/workbenches/<id>.json`；实际启停走宿主既有的 `pluginManager`（安装/更新/启停/卸载）与市场既有的 `runner` 队列。市场的纯逻辑留在 `client.js`（测试通过 `__internal` 访问），Host 侧的存储、校验、HTTP 端点与 Agent 工具放在新包 `dsh-vyra-workbench`，它**不依赖市场插件**，市场也不依赖它（未安装时市场降级为只读货架）。

**Tech Stack:** 纯 ESM JavaScript（无构建步骤、无运行时依赖，与仓库内其它插件一致）；Node 24 内置 `node:test` 与 `node --test`；Host 侧用 `ctx.webServer.register`、`ctx.tools.register`、`ctx.systemPrompt.section`；Client 侧用 `React.createElement` + DSH 的 `--dsw-alias-*` 设计令牌。

**Spec:** [`docs/superpowers/specs/2026-12-01-workbench-design.md`](../specs/2026-12-01-workbench-design.md)
**调研:** [`docs/research/2026-12-01-workbench-suite-market-research.md`](../research/2026-12-01-workbench-suite-market-research.md)
**原型:** [`docs/superpowers/prototypes/2026-12-02-workbench-prototype.html`](../prototypes/2026-12-02-workbench-prototype.html) 与 [`README.md`](../prototypes/README.md)

---

## Global Constraints

- **不修改宿主**：只使用现有 `pluginManager` 方法与 client 座位；本计划不 patch DSH 源码（spec §8）。
- **术语**：产品文案与代码一律用「工作台 / Workbench」，**不出现「套装 / Suite」**（调研 §6.2）；schema 标识固定为 `vyra.workbench/1`。
- **不新建包给模板**：模板是索引数据（spec §5.1.1）；记录包由服务在应用时生成（spec §5.4）。
- **包名**：Host 服务必须叫 `dsh-vyra-workbench`（不能叫 `*suite-store*`，生态里已有 `dsh-suite-store`）。
- **成员名用索引里的真实包名**，带 scope 就写 scope：`@xiaoso/dsh-workflow-lite`、`@anht3889/dsh-superpowers`、`@nanmicoder/dsh-agent-teams`、`@yuehancn/dsh-tool-ocr` 这类一律以 `docs/index.json` 的 `name` 为准。
- **端点**：唯一前缀 `/vyra-workbench/api`；请求体 ≤ 256 KiB；写操作要求 `content-type: application/json` + 同源 `Origin` + 绑定地址 fence（spec §9）。
- **id 规则**：`^[a-z0-9][a-z0-9-]{1,39}$`；路径参数先 `decodeURIComponent` 再校验，拒绝绝对路径与 `..`。
- **记录包**：名 `dsh-vyra-workbench-<id>-local`，`private: true`，`dsh.bundle.listedByDefault: false`，补丁为空数组；传给 `installBundle` 的必须是**绝对路径**。
- **切换默认策略 (b)**：停用不卸载；共享成员不动；`readOnlyReason === 'management-required'` 的成员跳过并标注（spec §6.3）。
- **Agent 写**：`workbench_apply` 必须 `confirm === true`，且在**同一次调用**里给出计划；`confirm` 缺席时只返回计划、不写盘（spec §3.2）。
- **每个任务结束都要能独立验证**：`node --check`、`node --test`、或 `pnpm run test:market` / `pnpm run typecheck` 至少一项给出可复制的命令与预期输出。

## Review Focus

按"最可能先咬到用户"的顺序，每条都在对应的任务里有断言：

1. **模板引用了本索引里不存在的包名**（改域名/改 scope/下架）→ 用户期望：`required` 成员缺失时**整套不可安装并说明原因**，可选成员缺失时降级为"部分可用"，绝不能静默少装。
2. **同一工作台的成员在切换时被误停用**（两套工作台共享一个插件）→ 用户期望：共享成员**不动**，不会因为切到 A 而让 B 也少了东西。
3. **Agent 或用户提交了带凭据的 JSON / 越界 id** → 用户期望：写入被拒绝或字段被剥离并提示，磁盘上不出现绝对路径、`../`、token。
4. **安装或切换进行到一半失败**（网络、`stop-profile`、用户取消）→ 用户期望：已完成的部分如实报告，未完成的不假装成功，且 `history/` 里能退回上一次状态。
5. **没有工作台服务时打开「工作台」页** → 用户期望：页面不空白、不报错，能看模板并一键装齐，并知道怎么补装服务。

---

## File Structure

| 文件 | 职责 |
|---|---|
| `scripts/workbench-manifest.mjs` | 索引 `workbenches[]` 的**唯一定义处**（模板数据） |
| `scripts/workbench-schema.mjs` | `vyra.workbench/1` 的运行时校验（无依赖）：id、members、when.platforms、nav/actions、长度上限 |
| `scripts/build-index.mjs` | 把模板并进 `docs/index.json` / `docs/index-github.json`，并做构建期校验 |
| `scripts/market-manifest.ts` | 只改 `MarketManifest` 类型，加可选 `workbenches`（数据仍在 `.mjs`） |
| `scripts/verify-index.ts` | 追加 `workbenches[]` 的校验（成员存在、id 唯一、schema 合法） |
| `plugins/vyra-plugin-market/workbench/*.mjs` | **不需要 bundler 的纯函数层**：plan / derive / gc / template diff，`client.js` 与测试共用 |
| `plugins/vyra-plugin-market/client.js` | 消费上述纯函数，新增「工作台」页与编辑、计划、降级 UI |
| `plugins/dsh-vyra-workbench/lib/{paths,schema,store,record}.mjs` | 磁盘与 schema：路径白名单、UserWorkbench 校验、原子写与快照、记录包生成 |
| `plugins/dsh-vyra-workbench/lib/{routes,tools,context}.mjs` | HTTP 端点、四个 Agent 工具、系统提示段 |
| `plugins/dsh-vyra-workbench/index.js` | 插件装配：`webServer` 路由、`tools.register`、`systemPrompt.section` |
| `plugins/dsh-vyra-workbench/skills/workbench/SKILL.md` | Agent 技能：先 list、再 preview、confirm 才写 |

---

## Task 1: 模板数据与构建期校验

**Files:**
- Create: `scripts/workbench-manifest.mjs`
- Create: `scripts/workbench-schema.mjs`
- Create: `scripts/workbench-schema.test.mjs`
- Modify: `scripts/market-manifest.ts`（只加类型字段）

**Interfaces:**
- Produces: `WORKBENCH_TEMPLATES: readonly Template[]`（`scripts/workbench-manifest.mjs`）；`validateWorkbench(value): { ok: true, value } | { ok: false, errors: string[] }`（`scripts/workbench-schema.mjs`）。
- Produces: `WHEN_PLATFORMS = ['win32','darwin','linux','wsl','freebsd','openbsd','sunos','aix','android','cygwin','netbsd','haiku']`（导出给 Task 2 与 Task 9 复用）。
- 模板条目形状（每个字段都与 spec §5.1.2 一一对应）：`{ schema, id, title, description, icon?, audience?, source?, members[], nav?, actions?, capabilities?, updatedAt? }`，其中 `members[]` 元素为 `{ name, title?, required?, enabled?, role?, when? }`。

- [ ] **Step 1: 写失败的测试** `scripts/workbench-schema.test.mjs`

```js
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { validateWorkbench } from './workbench-schema.mjs'

const base = {
  schema: 'vyra.workbench/1',
  id: 'creator',
  title: { zh: '自媒体创作', en: 'Creator' },
  description: { zh: '一句话记灵感' },
  members: [{ name: 'dsh-vyra-media-desk', required: true }],
}

test('a well-formed template passes and keeps its members', () => {
  const result = validateWorkbench(base)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.members.map((m) => m.name), ['dsh-vyra-media-desk'])
})

test('rejects a bad schema marker, a bad id, and an empty member list', () => {
  for (const broken of [
    { ...base, schema: 'vyra.workbench/2' },
    { ...base, id: 'Bad_ID' },
    { ...base, id: 'x' },
    { ...base, members: [] },
  ]) {
    const result = validateWorkbench(broken)
    assert.equal(result.ok, false, JSON.stringify(broken))
    assert.ok(result.errors.length > 0)
  }
})

test('rejects an unknown platform instead of trusting it', () => {
  const result = validateWorkbench({
    ...base,
    members: [{ name: 'dsh-remotion', when: { platforms: ['win32', 'mips'] } }],
  })
  assert.deepEqual(result.errors, ['members[0].when.platforms: unknown platform "mips"'])
})

test('normalizes member defaults and rejects duplicate member names', () => {
  const ok = validateWorkbench({ ...base, members: [{ name: 'a' }, { name: 'b', enabled: false }] })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.value.members, [
    { name: 'a', required: false, enabled: true, role: 'member' },
    { name: 'b', required: false, enabled: false, role: 'member' },
  ])
  const dup = validateWorkbench({ ...base, members: [{ name: 'a' }, { name: 'a' }] })
  assert.deepEqual(dup.errors, ['members[1].name: duplicate member "a"'])
})

test('caps the free-text fields and the member count', () => {
  const long = validateWorkbench({
    ...base,
    members: Array.from({ length: 41 }, (_, i) => ({ name: `p${i}` })),
  })
  assert.ok(long.errors.some((e) => e.startsWith('members: exceeds 40 members')))
  const caps = validateWorkbench({ ...base, capabilities: { zh: 'x'.repeat(401) } })
  assert.ok(caps.errors.includes('capabilities.zh: exceeds 400 characters'))
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test scripts/workbench-schema.test.mjs`
Expected: FAIL —— `Cannot find module .../workbench-schema.mjs`

- [ ] **Step 3: 实现 `scripts/workbench-schema.mjs`**

导出 `WHEN_PLATFORMS` 与 `validateWorkbench(value)`：

- 返回 `{ ok: true, value }`，`value` 是**规范化后的拷贝**：成员补上 `required:false`、`enabled:true`、`role:'member'`；`title`/`description` 缺省当空对象处理。
- 错误累加成字符串数组，格式固定为 `<json 路径>: <原因>`，路径用 `members[0].when.platforms` 这种写法（Task 2 会把它直接打给作者）。
- 规则：`schema` 必须等于 `vyra.workbench/1`；`id` 匹配 `^[a-z0-9][a-z0-9-]{1,39}$`；`members` 长度 1–40 且名字不重复；`when.platforms` 必须是非空数组且每个值在 `WHEN_PLATFORMS` 里；`capabilities.*` ≤ 400 字符；`title`/`description` 每个语言值 ≤ 200 字符；`nav[]`/`actions[]` 的 `id` ≤ 80 字符。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test scripts/workbench-schema.test.mjs`
Expected: PASS —— 5 tests passed

- [ ] **Step 5: 写 `scripts/workbench-manifest.mjs` 的五个模板**

导出 `WORKBENCH_TEMPLATES`，顺序即货架顺序。成员名一律用 `docs/index.json` 里的真实包名：

| id | title.zh | scene 分组由 `audience.roles` 表达 | 成员 |
|---|---|---|---|
| `starter` | 入门三件套 | `['beginner']` | `dsh-vyra-free-model`(required)、`dsh-vyra-file-manager`、`dsh-vyra-plugin-market`(required) |
| `creator` | 自媒体创作 | `['creator']` | `dsh-vyra-media-desk`(required)、`dsh-vyra-file-manager`、`dsh-ffmpeg`、`dsh-vyra-screen-recorder`、`dsh-remotion`(enabled:false, when win32/darwin) |
| `shop` | 电商客服 | `['business']` | `dsh-vyra-xianyu-delivery`(required)、`dsh-vyra-wechat-local`、`dsh-vyra-file-manager`、`@lanxiake/dsh-im`(enabled:false) |
| `dev` | 开发 | `['developer']` | `@xiaoso/dsh-workflow-lite`(required)、`dsh-vyra-agent-cli-manager`、`dsh-vyra-agent-manager`、`@anht3889/dsh-superpowers`、`dsh-vyra-ssh-terminal`(enabled:false)、`@nanmicoder/dsh-agent-teams`(enabled:false) |
| `office` | 办公与写作 | `['writer']` | `dsh-vyra-studymate`(required)、`dsh-vyra-system-selection`、`@yuehancn/dsh-tool-ocr`、`dsh-ffmpeg`(enabled:false) |

每个模板都要写 `description`、`capabilities`（≤400 字，面向 Agent）、`nav`（指向成员声明过的座位 id，可先只写 `sidebar.panellist` 行 id）与 `actions`（3 条以内，写明 `workbench` 指向哪个成员）。`updatedAt` 统一 `'2026-12-02T00:00:00Z'`。

- [ ] **Step 6: 给 `scripts/market-manifest.ts` 加类型字段**

在 `MarketManifest` 里加可选字段（**只加类型，不加数据**）：

```ts
/** Workbench templates projected into the index's top-level `workbenches`; data lives in scripts/workbench-manifest.mjs. */
readonly workbenches?: readonly Record<string, unknown>[]
```

- [ ] **Step 7: 校验五个模板本身是合法的**

在 `scripts/workbench-schema.test.mjs` 追加：

```js
import { WORKBENCH_TEMPLATES } from './workbench-manifest.mjs'
test('every shipped template validates and ids are unique', () => {
  const ids = new Set()
  for (const template of WORKBENCH_TEMPLATES) {
    const result = validateWorkbench(template)
    assert.equal(result.ok, true, `${template.id}: ${result.errors?.join('; ')}`)
    assert.equal(ids.has(template.id), false, `duplicate id ${template.id}`)
    ids.add(template.id)
  }
})
```

Run: `node --test scripts/workbench-schema.test.mjs`
Expected: PASS —— 6 tests passed

- [ ] **Step 8: 提交**

```bash
git add scripts/workbench-schema.mjs scripts/workbench-schema.test.mjs scripts/workbench-manifest.mjs scripts/market-manifest.ts
git commit -m "feat(workbench): 模板数据与 vyra.workbench/1 校验"
```

---

## Task 2: 把模板并进索引并校验

**Files:**
- Create: `scripts/build-index.mjs`
- Create: `scripts/build-index-workbench.test.mjs`
- Modify: `scripts/build-index.ts`（委托给 `.mjs` 主流程）
- Modify: `scripts/verify-index.ts`
- Modify: `package.json`（`build:index` 指向 `.mjs`）

**Interfaces:**
- Consumes: Task 1 的 `WORKBENCH_TEMPLATES`、`validateWorkbench`。
- Produces: `docs/index.json` 与 `docs/index-github.json` 顶层出现 `workbenches: Template[]`；导出 `buildIndexDocument(manifest, templates): { domestic, overseas }`（供测试直接调用，不写盘）。
- Produces: 构建失败时 `process.exitCode = 1` 并打印 `workbench <id>: <error>`，**不写出半个文件**。

- [ ] **Step 1: 写失败的测试** `scripts/build-index-workbench.test.mjs`

```js
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { WORKBENCH_TEMPLATES } from './workbench-manifest.mjs'
import { buildIndexDocument } from './build-index.mjs'

const manifest = {
  title: { en: 'Veyra Plugins', zh: 'Veyra 插件市场' },
  plugins: [
    { name: 'dsh-vyra-free-model', title: { en: 'Free model', zh: '免费模型' }, description: { en: 'x', zh: 'y' }, versions: { '0.6.5': { publishTimestamp: 1, source: { type: 'npm' } } } },
    { name: 'dsh-vyra-file-manager', title: { en: 'Files', zh: '文件' }, description: { en: 'x', zh: 'y' }, versions: { '0.5.1': { publishTimestamp: 1, source: { type: 'npm' } } } },
    { name: 'dsh-vyra-plugin-market', title: { en: 'Market', zh: '市场' }, description: { en: 'x', zh: 'y' }, versions: { '0.7.7': { publishTimestamp: 1, source: { type: 'npm' } } } },
  ],
}

test('the starter template is projected and survives untouched by region retargeting', () => {
  const { domestic, overseas } = buildIndexDocument(manifest, WORKBENCH_TEMPLATES.filter((t) => t.id === 'starter'))
  assert.equal(domestic.format, 1)
  assert.equal(domestic.workbenches.length, 1)
  assert.equal(domestic.workbenches[0].id, 'starter')
  assert.deepEqual(domestic.workbenches, overseas.workbenches, 'templates carry no install source, so both regions match')
  assert.equal(domestic.plugins.length, 3, 'plugins are still projected as before')
})

test('a template naming a package the index does not carry fails the build loudly', () => {
  const orphan = { ...WORKBENCH_TEMPLATES[0], id: 'orphan', members: [{ name: 'dsh-not-in-index', required: true }] }
  assert.throws(() => buildIndexDocument(manifest, [orphan]), /workbench orphan: members\[0\]\.name "dsh-not-in-index" is not in this index/)
})

test('a template that fails validation fails the build with its path', () => {
  const broken = { ...WORKBENCH_TEMPLATES[0], id: 'Broken' }
  assert.throws(() => buildIndexDocument(manifest, [broken]), /workbench Broken: id: /)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test scripts/build-index-workbench.test.mjs`
Expected: FAIL —— `Cannot find module .../build-index.mjs`

- [ ] **Step 3: 实现 `scripts/build-index.mjs`**

- `buildIndexDocument(manifest, templates)` 返回 `{ domestic, overseas }`：先拼出 `{ format: 1, title, description?, metadata, plugins, workbenches }`（`plugins` 用现有 `scripts/build-index.ts` 的投影规则，把它移进 `.mjs` 供两边共用），再对两个区域各做一次 `retarget`（只改 `plugins[].versions[].source.url`，`workbenches` 原样保留）。
- 校验顺序：逐个 `validateWorkbench` → 每个成员的 `name` 必须出现在 `manifest.plugins[].name` 里 → id 全局唯一。任一不过就 `throw new Error('workbench <id>: <第一条错误>')`。
- 主流程：`buildIndexDocument(manifest, WORKBENCH_TEMPLATES)` 成功后**一次性**写两个文件，再打印 `build-index: wrote N plugin(s) and M workbench template(s)`。
- `scripts/build-index.ts` 改成：`import('./build-index.mjs').then((m) => m.main())`，保留原有对外行为。

- [ ] **Step 4: 在 `scripts/verify-index.ts` 追加工作台校验**

用 `parseMarketIndex` 校验完插件后，追加：读回 `docs/index.json.workbenches`，对它跑 `validateWorkbench`、成员存在性、id 唯一，任一条失败就 `failures.push(...)` 并在末尾以非零码退出。

- [ ] **Step 5: 跑构建与校验**

Run: `pnpm run build:index && pnpm run verify:index`
Expected: `build-index: wrote 30 plugin(s) and 5 workbench template(s)`；`verify-index` 无输出（现有脚本通过时保持安静）并退出码 0。
同时 Run: `node --test scripts/build-index-workbench.test.mjs` → PASS 3 tests。

- [ ] **Step 6: 把 `build:index` 指向新入口并提交**

```bash
git add scripts/build-index.mjs scripts/build-index-workbench.test.mjs scripts/build-index.ts scripts/verify-index.ts docs/index.json docs/index-github.json package.json
git commit -m "feat(workbench): 模板并入索引并在构建期校验成员存在性"
```

---

## Task 3: 市场的纯函数层（配置、计划、派生）

**Files:**
- Create: `plugins/vyra-plugin-market/workbench/config.mjs`
- Create: `plugins/vyra-plugin-market/workbench/plan.mjs`
- Create: `plugins/vyra-plugin-market/workbench/derive.mjs`
- Test: `plugins/vyra-plugin-market/workbench/workbench.test.mjs`

**Interfaces:**
- Produces: `config.js 常量` —— `SCHEMA = 'vyra.workbench/1'`、`SERVICE_PACKAGE = 'dsh-vyra-workbench'`、`API_PREFIX = '/vyra-workbench/api'`、`recordBundleName(id) => `dsh-vyra-workbench-${id}-local``、`isWorkbenchId(id) => boolean`、`WHEN_PLATFORMS`。
- Produces: `planInstall(template, bundles, platform) => { rows: Row[], blocked: string[], warnings: string[] }`，行为**逐条对应 spec §6.1 的 1–5 步**。
- Produces: `planSwitch(target, current, bundles) => { enable: member[], disable: member[], shared: member[], protected: member[] }`，行为对应 spec §6.3。
- Produces: `deriveFromMembers(members, packages) => { nav, actions, capabilities }`（spec §5.1.3 的派生规则）。

- [ ] **Step 1: 写失败的测试** `workbench/workbench.test.mjs` — 至少包含：

```js
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { planInstall, planSwitch } from './plan.mjs'
import { deriveFromMembers } from './derive.mjs'

const template = {
  id: 'creator',
  members: [
    { name: 'a', required: true, enabled: true },
    { name: 'b', required: false, enabled: true },
    { name: 'c', required: false, enabled: false, when: { platforms: ['win32'] } },
  ],
}
const bundles = new Map([
  ['a', { name: 'a', installed: true, version: '1.0.0', enabled: true }],
  ['b', { name: 'b', installed: false }],
  ['c', { name: 'c', installed: false }],
])

test('a required member missing from the index blocks the whole template', () => {
  const plan = planInstall({ ...template, members: [{ ...template.members[0], name: 'ghost', required: true }] }, bundles, 'win32')
  assert.deepEqual(plan.blocked, ['members[0].name "ghost" is not in this index'])
})

test('a platform-skipped member is skipped, not failed, and does not enable', () => {
  const plan = planInstall(template, bundles, 'linux')
  const row = plan.rows.find((r) => r.name === 'c')
  assert.equal(row.state, 'platform-skip')
  assert.equal(row.enable, false)
})

test('rows classify install / have / update so nothing is reinstalled blindly', () => {
  const plan = planInstall(template, bundles, 'win32')
  assert.deepEqual(plan.rows.map((r) => [r.name, r.state]), [['a', 'have'], ['b', 'install'], ['c', 'install']])
  assert.equal(plan.rows.find((r) => r.name === 'c').enable, false, 'an optional member disabled by the template stays disabled')
})

test('switching disables only the old workbench\'s own members, never a shared one', () => {
  const current = { id: 'old', members: [{ name: 'a', enabled: true }, { name: 'shared', enabled: true }] }
  const target = { id: 'new', members: [{ name: 'shared', enabled: true }, { name: 'b', enabled: true }, { name: 'off', enabled: false }] }
  const plan = planSwitch(target, current, new Map([['shared', { name: 'shared', installed: true, enabled: true }]]))
  assert.deepEqual(plan.enable.map((m) => m.name), ['shared', 'b'])
  assert.deepEqual(plan.disable.map((m) => m.name), ['a'])
  assert.deepEqual(plan.shared.map((m) => m.name), ['shared'])
})

test('an already-enabled target member is not re-issued', () => {
  const current = { id: 'old', members: [{ name: 'a', enabled: true }] }
  const target = { id: 'new', members: [{ name: 'a', enabled: true }, { name: 'b', enabled: true }] }
  const plan = planSwitch(target, current, new Map([['a', { name: 'a', installed: true, enabled: true }]]))
  assert.deepEqual([...plan.enable.map((m) => m.name), ...plan.disable.map((m) => m.name)], ['b'])
})

test('derivation fills nav, actions and capabilities from member packages', () => {
  const packages = new Map([
    ['a', { dsh: { workbench: { nav: [{ id: 'a.home', label: { zh: '主页' } }], actions: [{ id: 'a.go', command: 'a.go' }], capabilities: { zh: '能做 A。' } } } }],
    ['b', { dsh: {} }],
  ])
  const derived = deriveFromMembers([{ name: 'a' }, { name: 'b' }], packages)
  assert.deepEqual(derived.nav.map((n) => n.id), ['a.home'])
  assert.deepEqual(derived.actions.map((n) => n.id), ['a.go'])
  assert.equal(derived.capabilities.zh, '能做 A。')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-plugin-market/workbench/workbench.test.mjs`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 `config.mjs`、`plan.mjs`、`derive.mjs`**

- `planInstall`：按模板成员顺序产出 `rows`，`state` 取 `have | install | platform-skip | not-in-index`；`required` 成员 `not-in-index` 时写入 `blocked`；非必需缺失写 `warnings`；`enable` 取模板的 `enabled` 且 `platform-skip` 时强制 `false`。
- `planSwitch`：`shared` = 目标与当前都启用的成员；`enable` = 目标启用且当前未启用；`disable` = 当前启用而目标不含（不在目标 `members` 里）；`protected` = 传入的 bundle 有 `readOnlyReason === 'management-required'` 时单独列出、不进入 `disable`。
- `deriveFromMembers`：按成员顺序拼 `nav`/`actions`（保留 `workbench: <成员名>`），`capabilities.zh` 用「；」连接各成员的 `capabilities.zh`，总长截到 400 字。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-plugin-market/workbench/workbench.test.mjs`
Expected: PASS —— 6 tests passed

- [ ] **Step 5: 把纯函数挂到 `client.js` 的 `__internal`**

在 `client.js` 顶部用 `import { planInstall, planSwitch } from './workbench/plan.mjs'` 这类静态导入（client bundle 支持相对导入其它 `.mjs`；若宿主加载器不支持，则改为把三个文件内联进 `client.js` 并在测试里继续 `import` 同一份 —— 实施时先用一次真实加载验证，二选一写进提交信息）。在 `__internal` 里追加 `planInstall, planSwitch, deriveFromMembers, isWorkbenchId, recordBundleName`。

- [ ] **Step 6: 回归市场既有测试**

Run: `pnpm run test:market`
Expected: `all checks passed` + `render checks passed`（现有断言一条不掉）

- [ ] **Step 7: 提交**

```bash
git add plugins/vyra-plugin-market/workbench plugins/vyra-plugin-market/client.js
git commit -m "feat(market): 工作台计划与派生纯函数层"
```

---

## Task 4: Host 服务骨架（路径、schema、存储、快照）

**Files:**
- Create: `plugins/dsh-vyra-workbench/package.json`
- Create: `plugins/dsh-vyra-workbench/index.js`
- Create: `plugins/dsh-vyra-workbench/lib/paths.mjs`
- Create: `plugins/dsh-vyra-workbench/lib/schema.mjs`
- Create: `plugins/dsh-vyra-workbench/lib/store.mjs`
- Test: `plugins/dsh-vyra-workbench/test/store.test.mjs`

**Interfaces:**
- Consumes: 无（自给自足；不 import 市场插件）。
- Produces: `workbenchRoot(home) => string`，默认根 `~/.dsh/workbench-suites/`，可用环境变量 `DSH_WORKBENCH_HOME` 覆盖（测试靠它隔离）。
- Produces: `validateUserWorkbench(value) => { ok, value | errors }`（比模板校验更严：拒绝 `origin` 之外的未知顶层键之外的一切不安全字段，剥离 `token|password|secret|apikey` 命名的键并返回 `stripped: string[]`）。
- Produces: `createStore({ root }) => { list(), read(id), write(value), remove(id), state(), setState(patch), snapshot(id, label), undo(), history() }`，全部同步、原子写（先写 `.tmp` 再 `rename`）。

- [ ] **Step 1: 写失败的测试** `test/store.test.mjs`

```js
import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/store.mjs'

let store
beforeEach(() => { store = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) }) })

const wb = { schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, members: [{ name: 'a' }] }

test('write then read round-trips through disk', () => {
  assert.equal(store.write(wb).ok, true)
  assert.deepEqual(store.read('w1').members, [{ name: 'a', required: false, enabled: true, role: 'member' }])
  assert.deepEqual(store.list().map((w) => w.id), ['w1'])
})

test('an id that could escape the directory is refused', () => {
  for (const id of ['../evil', '/abs', 'a/b', 'A', '']) {
    const result = store.write({ ...wb, id })
    assert.equal(result.ok, false, `should refuse ${JSON.stringify(id)}`)
  }
})

test('credentials are stripped on write and reported', () => {
  const result = store.write({ ...wb, members: [{ name: 'a', apiToken: 'sk-1' }], password: 'p' })
  assert.deepEqual(result.stripped.sort(), ['members[0].apiToken', 'password'])
  const raw = readFileSync(join(store.root, 'workbenches', 'w1.json'), 'utf8')
  assert.equal(/sk-1|"password"/.test(raw), false)
})

test('write then remove then undo brings the definition back', () => {
  store.write(wb)
  const before = store.snapshot('w1', 'apply')
  store.write({ ...wb, title: { zh: '改过' } })
  assert.equal(store.read('w1').title.zh, '改过')
  assert.equal(store.undo().ok, true, before !== undefined)
  assert.equal(store.read('w1').title.zh, '我的')
})

test('state keeps one active workbench and records the actor', () => {
  store.setState({ active: 'w1', actor: 'agent' })
  assert.equal(store.state().active, 'w1')
  assert.equal(store.state().history.at(-1).action, 'activate')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/dsh-vyra-workbench/test/store.test.mjs`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 `paths.mjs`、`schema.mjs`、`store.mjs`**

- `paths.mjs`：`workbenchRoot()` 读 `DSH_WORKBENCH_HOME`，否则 `join(os.homedir(), '.dsh', 'workbench-suites')`；导出 `workbenchesDir(root)`、`statePath(root)`、`historyDir(root)`、`packagesDir(root)`，以及 `assertInside(root, target)`（`path.resolve` 后必须仍以 `root + sep` 开头）。
- `schema.mjs`：在 Task 1 规则之上加：顶层键白名单 `['schema','id','title','description','origin','dirty','members','nav','actions','capabilities','createdAt','updatedAt','lastEdit']`；`origin.kind ∈ {'template','blank','import'}`；凭据键名正则 `/^(api[_-]?key|token|password|secret|authorization|credentials)$/i`（命中即剥离并记路径）。
- `store.mjs`：`write` 先 `snapshot`（若文件已存在）再原子写；`history` 保留最近 20 份（按文件名时间戳排序删除最旧）；`undo()` 把最近一份快照写回并追加一条 `history` 记录；`state.json` 缺省为 `{ version: 1, active: null, workbenches: {}, history: [] }`。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/dsh-vyra-workbench/test/store.test.mjs`
Expected: PASS —— 5 tests passed

- [ ] **Step 5: 写 `package.json` 与最小 `index.js`**

`package.json`：`name: "dsh-vyra-workbench"`、`type: "module"`、`main: "./index.js"`、`files` 列出 `index.js`、`lib/`、`skills/`、`cordis.patch.yml`、`locale/*.json`、`README.md`；`dsh.bundle.patch: "./cordis.patch.yml"`；`dsh.client` 不声明（本包**没有**前端）；`engines` 与 peerDependencies **都不写**（仓库内其它插件同样不写，见 Global Constraints）。
`index.js` 先只导出 `{ name: 'dsh-vyra-workbench', apply(ctx) {} }` 与一个 `ready()` 骨架，后续任务往里挂路由与工具。
`cordis.patch.yml`：插一行 `dsh-vyra-workbench`（照 `plugins/vyra-plugin-market/cordis.patch.yml` 的写法）。

- [ ] **Step 6: 安装性检查**

Run: `node scripts/check-installable.mjs`
Expected: `check-installable: every plugin installs and loads`

- [ ] **Step 7: 提交**

```bash
git add plugins/dsh-vyra-workbench
git commit -m "feat(workbench): Host 服务骨架与本地存储"
```

---

## Task 5: 记录包生成与一致性检查

**Files:**
- Create: `plugins/dsh-vyra-workbench/lib/record.mjs`
- Test: `plugins/dsh-vyra-workbench/test/record.test.mjs`

**Interfaces:**
- Consumes: Task 4 的 `createStore`、`paths`。
- Produces: `writeRecord(root, workbench) => { dir, created: boolean, changed: boolean }`；`checkRecords(root) => { missing: id[], stale: id[] }`；`recordBundleName(id)`（与 Task 3 的完全一致，测试交叉断言）。

- [ ] **Step 1: 写失败的测试** `test/record.test.mjs`

```js
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeRecord, checkRecords } from '../lib/record.mjs'

const wb = { schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, members: [{ name: 'a' }, { name: 'b' }] }

test('a record bundle carries identity, members and no rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  const { dir, created } = writeRecord(root, wb)
  assert.equal(created, true)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-vyra-workbench-w1-local')
  assert.equal(pkg.private, true)
  assert.equal(pkg.dsh.bundle.listedByDefault, false)
  assert.deepEqual(pkg.dsh.workbench.members, ['a', 'b'])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')), [])
})

test('rewriting is idempotent and reports no change', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  writeRecord(root, wb)
  const again = writeRecord(root, wb)
  assert.equal(again.created, false)
  assert.equal(again.changed, false)
})

test('checkRecords reports a missing record and a stale one', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  writeRecord(root, wb)
  writeRecord(root, { ...wb, id: 'w2', members: [{ name: 'a' }] })
  assert.deepEqual(checkRecords(root, [wb, { ...wb, id: 'w3' }, { ...wb, id: 'w2', members: [{ name: 'z' }] }]),
    { missing: ['w3'], stale: ['w2'] })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/dsh-vyra-workbench/test/record.test.mjs`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 `lib/record.mjs`**

目录固定为 `<root>/packages/dsh-vyra-workbench-<id>-local/`。写之前比较现有 `package.json` 的 `dsh.workbench`（`members` 排序后比较、`title` 逐语言比较），相同则不动。`cordis.patch.yml` 内容就是 `[]\n`。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/dsh-vyra-workbench/test/record.test.mjs`
Expected: PASS —— 3 tests passed

- [ ] **Step 5: 提交**

```bash
git add plugins/dsh-vyra-workbench/lib/record.mjs plugins/dsh-vyra-workbench/test/record.test.mjs
git commit -m "feat(workbench): 记录包生成与一致性检查"
```

---

## Task 6: HTTP 端点与安全边界

**Files:**
- Create: `plugins/dsh-vyra-workbench/lib/routes.mjs`
- Create: `plugins/dsh-vyra-workbench/lib/fence.mjs`
- Modify: `plugins/dsh-vyra-workbench/index.js`
- Test: `plugins/dsh-vyra-workbench/test/routes.test.mjs`

**Interfaces:**
- Consumes: Task 4 的 `createStore`，Task 5 的 `writeRecord`/`checkRecords`。
- Produces: `createRoutes({ root, templates }) => async (req, res) => void`，路由表严格按 spec §8.2：`GET state`、`GET workbenches`、`GET workbenches/<id>`、`PUT workbenches/<id>`、`DELETE workbenches/<id>`、`POST workbenches/import`、`POST apply`、`POST undo`、`GET templates`、`POST record`。
- Produces: `fenceAllows({ origin, host, bindHost, method }) => boolean`，规则：写方法必须 `Origin` 存在且 `new URL(origin).host === host`；读方法允许无 `Origin`（同源 fetch 有些浏览器不带）；`bindHost` 不是回环时，`host` 必须等于 `bindHost[:port]`。

- [ ] **Step 1: 写失败的测试** `test/routes.test.mjs`（用 `node:http` 起一个测试服务器挂 `createRoutes`，用 `fetch` 打）

```js
// 断言清单（每条一个 test）：
// 1. PUT /vyra-workbench/api/workbenches/w1 带同源 Origin → 200，磁盘出现 w1.json
// 2. 同一 PUT 不带 Origin → 403，磁盘无文件
// 3. PUT /workbenches/..%2Fevil → 400（解码后 id 非法），磁盘无文件
// 4. PUT 请求体 300 KiB → 413
// 5. GET /workbenches 返回 { workbenches: [...] }，不含成员大对象（摘要形态）
// 6. GET /workbenches/w1?full=1 返回全量，错误 id → 404
// 7. POST /apply { active: 'w1' } → 200 且 state.json 里 active 更新、history 追加一条
// 8. POST /undo → 200 并把定义回滚到上一次快照
// 9. POST /workbenches/import 带疑似凭据 JSON → 200，返回 stripped 列表，磁盘无该字段
// 10. POST /record → 200 且记录包目录出现
// 11. GET /templates → 200 且是数组（模板由服务缓存，不联网）
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/dsh-vyra-workbench/test/routes.test.mjs`
Expected: FAIL —— 模块不存在

- [ ] **Step 3: 实现 `lib/fence.mjs` 与 `lib/routes.mjs`**

- 统一错误体 `{ error: { code, message } }`，`code` 取 `bad-request|forbidden|not-found|too-large|conflict|internal`。
- 所有写操作：先 fence，再读体（累计字节超过 256 KiB 立即 `413` 并断开），再 `validate`，再 `store.write`，最后按需 `writeRecord`。
- `GET templates` 从 `index.js` 注入的内存数组返回（服务启动时读一次，见 Task 8），不做网络请求。
- 路由 handler 只做编排；任何异常都落到 `500 { code:'internal' }` 并 `ctx.logger.warn`，**不把堆栈回给浏览器**。

- [ ] **Step 4: 在 `index.js` 里注册**

`ctx.inject(['webServer'], (owner) => owner.effect(() => owner.webServer.register({ kind: 'prefix', path: '/vyra-workbench/api', handler }), 'dsh-vyra-workbench: api'))` —— 与 `plugins/vyra-dsh-console/index.js:638` 同一种写法，注释说明为什么用 `inject` 而不是 `ctx.get`。

- [ ] **Step 5: 运行测试确认通过**

Run: `node --test plugins/dsh-vyra-workbench/test/routes.test.mjs`
Expected: PASS —— 11 tests passed

- [ ] **Step 6: 提交**

```bash
git add plugins/dsh-vyra-workbench
git commit -m "feat(workbench): HTTP 端点、fence 与大小限制"
```

---

## Task 7: 四个 Agent 工具与系统提示段

**Files:**
- Create: `plugins/dsh-vyra-workbench/lib/tools.mjs`
- Create: `plugins/dsh-vyra-workbench/lib/context.mjs`
- Modify: `plugins/dsh-vyra-workbench/index.js`
- Test: `plugins/dsh-vyra-workbench/test/tools.test.mjs`

**Interfaces:**
- Consumes: Task 3 的 `planInstall`/`planSwitch`（**复制一份到服务端**并加交叉测试，保证两边同源结论一致；见 Step 1 最后一条断言），Task 4/5/6 的 store 与 record。
- Produces: `createTools({ store, templates, root }) => { workbench_list, workbench_get, workbench_preview, workbench_apply, workbench_undo }`，每个都是 `{ name, description, parameters, output, execute(input) }` 形状（照 `plugins/vyra-dsh-console/tool.js` 的 `output: { schema, render }` 写法）。
- Produces: `activeSectionText(workbench) => string | undefined`（≤400 字；无 active 时返回 `undefined`）。

- [ ] **Step 1: 写失败的测试** `test/tools.test.mjs`

```js
// 断言清单：
// 1. workbench_list 返回 { templates: [...], workbenches: [...], active }，templates 带 installed 覆盖率
// 2. workbench_preview 对模板 id 给出与市场 planInstall 相同结论（用同一份模板与同一份 bundles 交叉比对 rows[].state）
// 3. workbench_apply 缺 confirm → { applied: false, plan }，磁盘无写入
// 4. workbench_apply confirm:true + changes[{op:'add',name:'dsh-ffmpeg'}] → 写入并返回 diff；目标工作台 dirty 变 true
// 5. workbench_apply 试图改索引模板 id（不在 disk 里存在）→ 拒绝，错误信息含 'only user workbenches'
// 6. workbench_apply 试图停用自身（name === 'dsh-vyra-workbench'）→ 拒绝
// 7. workbench_undo 在 apply 之后把定义还原
// 8. activeSectionText 只读 active、截断到 400 字、无 active 返回 undefined
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/dsh-vyra-workbench/test/tools.test.mjs`
Expected: FAIL

- [ ] **Step 3: 实现 `lib/tools.mjs`**

- `workbench_apply` 的输入：`{ id, changes: [{op:'add'|'remove'|'enable'|'disable'|'rename'|'reorder', name?, title?, index?}], confirm }`。
- 处理顺序：读现有 → 应用 changes（`add` 要求包名在本机已装或索引里存在）→ `validateUserWorkbench` → `store.snapshot` → `store.write` → 返回 `{ applied: true, workbench, diff }`。
- `diff` 形如 `[{ op:'add', name:'dsh-ffmpeg', title:'音视频处理' }]`，供 Agent 原样讲给用户听。

- [ ] **Step 4: 实现 `lib/context.mjs` 并在 `index.js` 注册**

`ctx.systemPrompt.section({ name: 'vyra-workbench:active', order: 10100, text: () => activeSectionText(store.state().active ? store.read(...) : undefined) })`；`tools` 用 `ctx.tools.register(tool)` 逐个注册，并 `ctx.effect` 返回注销函数。

- [ ] **Step 5: 运行测试确认通过**

Run: `node --test plugins/dsh-vyra-workbench/test/tools.test.mjs`
Expected: PASS —— 8 tests passed

- [ ] **Step 6: 全量跑**

Run: `node --test plugins/dsh-vyra-workbench/test/`  
Expected: 三个文件的全部用例通过（`pass 27` 上下）。

- [ ] **Step 7: 提交**

```bash
git add plugins/dsh-vyra-workbench
git commit -m "feat(workbench): Agent 四工具、撤销与系统提示段"
```

---

## Task 8: 市场「工作台」页（货架 + 我的工作台 + 计划）

**Files:**
- Modify: `plugins/vyra-plugin-market/client.js`（新增 `WorkbenchTab`，挂在现有 `segments` 上）
- Modify: `plugins/vyra-plugin-market/locale/zh.json`、`locale/en.json`
- Modify: `plugins/vyra-plugin-market/test.mjs`、`render-check.mjs`

**Interfaces:**
- Consumes: Task 3 的纯函数；`remote.pluginManager.listBundles()`；`runner`/`enqueue`/`perform`（市场既有）；Task 6 的 `/vyra-workbench/api`。
- Produces: `useWorkbenchApi(remote) => { available, templates, workbenches, state, refresh, write, apply, undo }`，`available=false` 表示服务未安装（`fetch` 404/连接失败）。

- [ ] **Step 1: 写失败的测试**（追加到 `render-check.mjs`，沿用其 `makeReact` + 桩 remote）

```js
// 断言清单：
// 1. 只给 templates、不给服务时，货架渲染出每个模板标题，且 banner 文案含 '服务未安装'
// 2. 点模板的"查看安装计划"→ 出现计划视图，含"需要下载"与"已装（跳过下载）"两个 KPI
// 3. 计划视图的主按钮回调把 N 条 order 交给 enqueue（用桩 remote 记录 installBundle 的 spec）
// 4. "我的工作台"列出卡片，当前工作台有 '当前' 标记，Agent 改过的有对应来源标记
// 5. 切换按钮产出 disable 集合只含旧工作台独有成员（与 Task 3 的 planSwitch 断言一致）
```

- [ ] **Step 2: 运行确认失败**

Run: `node plugins/vyra-plugin-market/render-check.mjs`
Expected: FAIL —— 找不到「工作台」相关文本

- [ ] **Step 3: 移植原型到 `client.js`**

以 `docs/superpowers/prototypes/2026-12-02-workbench-prototype.html` 的 `#view-shelf`、`#view-mine`、`#view-plan` 三块为唯一视觉参照，类名把原型的 `wbp-*` 直接照搬；颜色只用 `var(--dsw-alias-*)`（令牌沿用市场现有 CSS 里的 `--dsw-alias-settings-card-fill`、`--dsw-alias-bg-layer-1/2`、`--dsw-alias-label-primary/secondary/tertiary`、`--dsw-alias-border-l1..l3`、`--dsw-alias-brand-primary`、`--dsw-alias-state-{success,warn,error}-primary`）。交互行为按 Task 3 纯函数的返回值驱动，**不在组件里重算计划**。

- [ ] **Step 4: 双语**

`locale/zh.json` 与 `locale/en.json` 各加 `viewWorkbench`、`wbShelfTitle`、`wbMineTitle`、`wbPlanInstall`、`wbPlanSwitch`、`wbKpiDownload`、`wbKpiHave`、`wbKpiEnable`、`wbKpiRestart`、`wbServiceMissing`、`wbAgentChanged`、`wbYouChanged`、`wbFollowTemplate`、`wbTemplateNewer`、`wbApply`、`wbSwitch`、`wbUndo`、`wbEdit`、`wbNewBlank`、`wbImport`、`wbExport`、`wbDelete`；中文用「工作台」，任何一条都不出现「套装」。

- [ ] **Step 5: 跑市场测试**

Run: `pnpm run test:market`
Expected: `all checks passed` + `render checks passed`

- [ ] **Step 6: 提交**

```bash
git add plugins/vyra-plugin-market
git commit -m "feat(market): 工作台页——货架、我的工作台与安装/切换计划"
```

---

## Task 9: 编辑、导入导出、降级与撤销

**Files:**
- Modify: `plugins/vyra-plugin-market/client.js`（`WorkbenchEditor`、`WorkbenchImport`、降级 banner、撤销 toast）
- Modify: `plugins/vyra-plugin-market/render-check.mjs`

**Interfaces:**
- Consumes: Task 8 的 `useWorkbenchApi`。
- Produces: `parseImport(text) => { ok, value | error }`（复用 Task 3 的 `isWorkbenchId` 与 market 的 schema 校验；凭据字段剥离并返回 `stripped`）。

- [ ] **Step 1: 写失败的测试**（追加到 `render-check.mjs`）

```js
// 断言清单：
// 1. 编辑视图把成员的"启用"和"必选"分成两个独立开关（DOM 里两个 checkbox，label 不同）
// 2. 改名 + 保存 → 调用 PUT /workbenches/<id>，body.title 是新名字
// 3. 删除工作台 → 二次确认出现后才发 DELETE
// 4. 导出 → 生成 JSON 文本，schema 为 vyra.workbench/1
// 5. 导入非法 JSON → 提示不创建；导入合法但含 apiKey → 提示已剥离字段，且写出的 body 不含该键
// 6. 服务未装时：编辑/切换/导入入口不可用，货架卡片的主按钮变成"一键装齐"
// 7. 应用成功后出现"撤销"，点击后调用 POST /undo
```

- [ ] **Step 2: 运行确认失败** → `node plugins/vyra-plugin-market/render-check.mjs` 失败

- [ ] **Step 3: 移植原型 `#view-editor`、`#view-import` 与降级态**

拖拽排序用 `draggable` 属性 + `dragstart/dragover/drop` 三个事件，把 index 重排后调用 `changes` 里的 `reorder` op；不做第三方库。

- [ ] **Step 4: 跑市场测试** → `pnpm run test:market` 全绿

- [ ] **Step 5: 提交**

```bash
git add plugins/vyra-plugin-market
git commit -m "feat(market): 工作台编辑、导入导出、降级与撤销"
```

---

## Task 10: Agent 技能、文档与端到端验收

**Files:**
- Create: `plugins/dsh-vyra-workbench/skills/workbench/SKILL.md`
- Create: `plugins/dsh-vyra-workbench/README.md`
- Create: `plugins/dsh-vyra-workbench/test/e2e.test.mjs`
- Modify: `plugins/vyra-plugin-market/README.md`（「工作台」一节）
- Modify: `package.json`（加 `test:workbench` 与 `verify` 串联）

**Interfaces:**
- Consumes: 全部前置任务。
- Produces: `pnpm run test:workbench`，跑服务端三个测试文件 + 技能文件的存在性与 frontmatter 校验。

- [ ] **Step 1: 写端到端测试** `test/e2e.test.mjs`

```js
// 用临时 root + 真实 createRoutes/工具 + 桩 pluginManager：
// 1. 安装 starter 模板 → 生成的 order 列表与 planInstall 的 rows 一一对应（install 数量一致）
// 2. Agent 说"加录屏"→ preview → apply(confirm) → 定义里多出 dsh-vyra-screen-recorder，dirty=true
// 3. 再 apply 一次切换 → 旧工作台独有成员只收到 setBundleEnabled(false)，没有 removeBundle
// 4. undo → 回到切换前的 members
// 5. 删掉记录包目录 → checkRecords 报 missing，POST /record 重建成功
```

- [ ] **Step 2: 运行确认失败** → `node --test plugins/dsh-vyra-workbench/test/e2e.test.mjs`

- [ ] **Step 3: 写 `skills/workbench/SKILL.md`**

frontmatter 照 `plugins/vyra-dsh-console/skills/SKILL.md` 的写法：

```yaml
---
name: workbench
description: Use when the user asks to switch, install, edit or inspect a DSH workbench (工作台) — "换成写作模式"、"加上录屏"、"我现在在哪套工作台里"。Always call workbench_list first, always call workbench_preview before workbench_apply, and never write without confirm.
---
```

正文四条规则（与 spec §3.3 逐条对应）：先 list；改之前 preview 并讲清增删与重启代价；组工作台优先 `kind == "workbench"` 的插件；不确定插件名时先搜市场，不要编包名。

- [ ] **Step 4: 写两个 README**

服务 README：它是什么、存哪里（`~/.dsh/workbench-suites/`）、四个工具怎么用、安全边界一节照抄 spec §9 的表格；市场 README 加「工作台」一节，说明三段视图与「模板只是起点」。

- [ ] **Step 5: 全量验收**

```bash
pnpm run test:market
pnpm run test:workbench
pnpm run build:index
pnpm run verify:index
node scripts/check-installable.mjs
pnpm run typecheck
```

Expected：五条命令全部退出码 0；`build-index` 打印 30 plugins + 5 templates；`check-installable` 打印 "every plugin installs and loads"。

- [ ] **Step 6: 在真实 profile 里手工走一遍（记录到提交信息）**

1. 装 `dsh-vyra-workbench`，打开市场 → 工作台页；
2. 点 `starter` → 计划 → 安装 → 侧栏出现该工作台入口；
3. 建一个空白工作台、加 `dsh-music-panel`、保存并应用；
4. 在会话里对 Agent 说"把工作台换成开发"→ 看到 preview → 确认 → 侧栏变化；
5. 点撤销 → 回到上一步。

- [ ] **Step 7: 提交**

```bash
git add plugins/dsh-vyra-workbench plugins/vyra-plugin-market/README.md package.json
git commit -m "docs(workbench): 技能、文档与端到端验收"
```

---

## 交接

计划完成后，按 spec §11.3 的三条验证信号进入观察期：**V1** 30 秒内从"没装"到"看得到入口"；**V2** 改过的工作台是否被再次使用；**V3** `workbench_apply` 是否被真实调用。任一不成立就按 spec §11.3 缩回最小形态（只保留模板货架 + 一键装齐）。

阶段 B（`vyra-dsh-console`、`vyra-skill-mcp-manager` 等工作台化改造）不在本计划内，另立计划。