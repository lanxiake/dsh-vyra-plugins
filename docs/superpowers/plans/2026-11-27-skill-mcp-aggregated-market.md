# 技能与 MCP 管理器：聚合市场、Agent CLI、分类筛选 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把技能市场与 MCP 市场改成聚合索引通道（用户不再手选市场源），新增 `vyra-skill` CLI 与配套技能，并给「我的技能 / 我的 MCP」加上 SkillNet 中文分类筛选。

**Architecture:** 分类规则抽成纯模块 `lib/classify.mjs`，宿主端（面板 RPC）与 CLI 共用同一份定义；市场聚合复用 vendor 里已有但未被面板调用的 `sources.js` 八源并行检索；CLI 复用同一数据层，默认只读、`--apply` 才写。面板与 CLI 因此不产生第二套抓取或安装通道。

**Tech Stack:** ESM JavaScript（Node 18+，无构建步骤）、React（经 `window.__ModuleLoader__` 加载的客户端插件）、cordis 插件（`tools.register` / `webServer.register`）、`node:test` 单测。

**Spec:** `docs/superpowers/specs/2026-11-27-skill-mcp-market-design.md`

## Global Constraints

- 分类表固定为 SkillNet 的 10 类，中文名逐字使用：软件开发、测试质量、**AI 与生成**、效率办公、商业运营、学术研究、科学计算、安全合规、生活娱乐、其他。
- 分类优先级：**领域词优先于工具词**。领域类（生活娱乐 / 科学计算 / 学术研究 / 商业运营 / 安全合规 / 测试质量 / AI 与生成 / 效率办公）先判，工具类（软件开发）后判，都未命中落「其他」。
- `SKILL.md` frontmatter 已声明且能映射到表内的 `category` 优先采用，不被关键词覆盖。
- **不做技能升级、不做 MCP 升级。** 不得新增任何 `upgrade` / `update-version` 命令。
- SkillNet 源**默认关闭**，只能通过设置显式打开。
- 卡片按钮文案改为「目录」（原来叫「打开目录」）。
- 修改 `vendor/` 内文件时，改动处必须带 `VENDORED PATCH (vyra)` 注释，与既有约定一致（参见 `market-host.js` 里 `mcp.init()` 的那处）。
- 插件包内**不得**出现指向运行时绝对路径的依赖；`cli.mjs` 与 `lib/` 必须进 `package.json` 的 `files`。
- 所有 CLI 命令支持 `--json`，输出稳定结构；默认只读，写操作需要 `--apply`。

## Review Focus

以下是规格隐含、但单个任务测试不一定覆盖、最可能让人踩坑的五类输入，各自在下文对应任务的测试里被钉住：

1. **上游返回同一 `slug` 但只有其中一条可安装** —— 去重必须保留可安装的那条，而不是先到先得，否则聚合后出现「卡片显示已安装但点安装没反应」。
2. **所有源同时不可达** —— 必须落到错误态并列出每源错误，不能渲染成「没有找到技能」。
3. **关键词同时命中领域词与工具词**（如 `pdf` → 效率办公 与 软件开发）—— 必须落领域类，不能因为关键词表遍历顺序随机而漂移。
4. **已装技能名/描述为空**（只有目录名）—— 分类器必须仍返回「其他」而不是抛错或返回 undefined。
5. **`--apply` 的写操作在中途失败** —— 必须以非零退出码结束并保留原始错误文本，不能静默成功。

---

## Task 1: 分类器纯模块

**Files:**
- Create: `plugins/vyra-skill-mcp-manager/lib/classify.mjs`
- Test: `plugins/vyra-skill-mcp-manager/test/classify.test.mjs`

**Interfaces:**
- Produces:
  - `CATEGORIES: CatalogEntry[]`，每项 `{ id: string, label: string, skillnet: string, domain: boolean, keywords: string[] }`，顺序即判定顺序（领域类在前）。
  - `categoryId(input: string): CatalogEntry | null` —— 接受中文名、SkillNet 原值或 id（大小写不敏感），归一到条目。
  - `classify(fields: { name?: string, description?: string, whenToUse?: string, command?: string, args?: string[], category?: string }): { id: string, label: string, matched: 'declared' | 'domain' | 'tool' | 'fallback' }`
- 后续任务（Task 2、4、5、6）都依赖这两个函数，函数名与返回字段不得改动。

- [ ] **Step 1: 写失败测试**

```js
// plugins/vyra-skill-mcp-manager/test/classify.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CATEGORIES, categoryId, classify } from '../lib/classify.mjs'

test('分类表是 SkillNet 的 10 类，中文名逐字对应', () => {
  assert.equal(CATEGORIES.length, 10)
  assert.deepEqual(
    CATEGORIES.map((c) => c.label),
    ['软件开发', '测试质量', 'AI 与生成', '效率办公', '商业运营', '学术研究', '科学计算', '安全合规', '生活娱乐', '其他'],
  )
  assert.deepEqual(
    CATEGORIES.map((c) => c.skillnet),
    ['Development', 'Testing', 'AIGC', 'Productivity', 'Business', 'Research', 'Science', 'Security', 'Lifestyle', 'Other'],
  )
})

test('领域词优先于工具词：pdf 落效率办公而不是软件开发', () => {
  assert.equal(classify({ name: 'pdf', description: '处理 PDF；可用 python 和 pdftotext' }).label, '效率办公')
})

test('frontmatter 声明的分类优先，不被关键词覆盖', () => {
  const hit = classify({ name: 'pdf-tools', description: 'python 脚本', category: 'Development' })
  assert.equal(hit.label, '软件开发')
  assert.equal(hit.matched, 'declared')
})

test('只有工具词时落软件开发', () => {
  assert.equal(classify({ name: 'git-helper', description: 'runs git commands' }).matched, 'tool')
})

test('什么都没命中落其他', () => {
  const hit = classify({ name: 'zzz', description: '' })
  assert.equal(hit.label, '其他')
  assert.equal(hit.matched, 'fallback')
})

test('空输入不抛错：返回其他', () => {
  assert.equal(classify({}).label, '其他')
  assert.equal(classify({ name: '', description: undefined, args: undefined }).label, '其他')
})

test('categoryId 接受中文名、SkillNet 原值与小写 id', () => {
  assert.equal(categoryId('效率办公').id, 'productivity')
  assert.equal(categoryId('Productivity').id, 'productivity')
  assert.equal(categoryId('productivity').id, 'productivity')
  assert.equal(categoryId('不存在的分类'), null)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-skill-mcp-manager/test/classify.test.mjs`
Expected: FAIL，`Cannot find module .../lib/classify.mjs`

- [ ] **Step 3: 实现 `lib/classify.mjs`**

`CATEGORIES` 按此顺序排列（领域类在前，`软件开发` 与 `其他` 在最后）。`id` 为小写英文，`skillnet` 为上游原值。关键词表至少包含规格里列出的词，中英文都要有。

```js
export const CATEGORIES = [
  { id: 'testing',     label: '测试质量',  skillnet: 'Testing',      domain: true,  keywords: [...] },
  { id: 'aigc',        label: 'AI 与生成', skillnet: 'AIGC',        domain: true,  keywords: [...] },
  { id: 'productivity',label: '效率办公',  skillnet: 'Productivity', domain: true,  keywords: [...] },
  { id: 'business',    label: '商业运营',  skillnet: 'Business',     domain: true,  keywords: [...] },
  { id: 'research',    label: '学术研究',  skillnet: 'Research',     domain: true,  keywords: [...] },
  { id: 'science',     label: '科学计算',  skillnet: 'Science',      domain: true,  keywords: [...] },
  { id: 'security',    label: '安全合规',  skillnet: 'Security',     domain: true,  keywords: [...] },
  { id: 'lifestyle',   label: '生活娱乐',  skillnet: 'Lifestyle',    domain: true,  keywords: [...] },
  { id: 'development', label: '软件开发',  skillnet: 'Development',  domain: false, keywords: [...] },
  { id: 'other',       label: '其他',      skillnet: 'Other',        domain: false, keywords: [] },
]
```

`classify` 的判定顺序，逐字实现以免漂移：

1. `categoryId(fields.category)` 命中 → 用该条，`matched: 'declared'`。
2. 把 `name + ' ' + description + ' ' + whenToUse + ' ' + command + ' ' + (args||[]).join(' ')` 拼成 haystack，`trim().toLowerCase()`。
3. 遍历 `CATEGORIES.filter(c => c.domain)`，词按长度降序匹配（长词优先，避免 `test` 抢先于 `testing 报告`），第一个命中的条目返回，`matched: 'domain'`。
4. 再遍历 `CATEGORIES.filter(c => !c.domain && c.keywords.length > 0)`，同样规则，`matched: 'tool'`。
5. 否则返回 `其他`，`matched: 'fallback'`。

`categoryId` 用 `label` / `skillnet` / `id` 三者做大小写不敏感的精确匹配。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-skill-mcp-manager/test/classify.test.mjs`
Expected: PASS，8 个测试全过

- [ ] **Step 5: 提交**

```bash
git add plugins/vyra-skill-mcp-manager/lib/classify.mjs plugins/vyra-skill-mcp-manager/test/classify.test.mjs
git commit -m "feat(skill-mcp-manager): add SkillNet category classifier"
```

---

## Task 2: 聚合去重纯模块

**Files:**
- Create: `plugins/vyra-skill-mcp-manager/lib/aggregate.mjs`
- Test: `plugins/vyra-skill-mcp-manager/test/aggregate.test.mjs`

**Interfaces:**
- Consumes: `classify()` from Task 1.
- Produces:
  - `mergeItems<T extends { slug: string, source?: string, installable?: boolean }>(items: T[]): Array<T & { sources: string[] }>` —— 按 `slug`（小写）去重，保留可安装的那条，`sources` 是出现过的来源 id 去重数组，顺序为首次出现顺序。
  - `decorateSkills(items, query): Array<object>` —— 对技能 item 补 `category` / `categoryLabel` 字段。
  - `summarize(items, degraded): { total: number, sources: number, failed: number, errors: string[] }`

- [ ] **Step 1: 写失败测试**

```js
// plugins/vyra-skill-mcp-manager/test/aggregate.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeItems, decorateSkills, summarize } from '../lib/aggregate.mjs'

test('同 slug 多源合并，保留可安装的那条', () => {
  const merged = mergeItems([
    { slug: 'pdf', source: 'skills.sh', name: 'pdf', installable: false, description: '' },
    { slug: 'pdf', source: 'clawhub', name: 'pdf-pro', installable: true, description: 'PDF 处理' },
  ])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].name, 'pdf-pro')
  assert.equal(merged[0].installable, true)
  assert.deepEqual(merged[0].sources, ['clawhub'])
})

test('不可安装的条目先出现时也会被后来的可安装条目替换', () => {
  const merged = mergeItems([
    { slug: 'a', source: 'x', installable: false },
    { slug: 'a', source: 'y', installable: true },
  ])
  assert.equal(merged[0].installable, true)
  assert.deepEqual([...merged[0].sources].sort(), ['x', 'y'])
})

test('slug 大小写不同视为同一条', () => {
  assert.equal(mergeItems([{ slug: 'Pdf', source: 'x' }, { slug: 'pdf', source: 'y' }]).length, 1)
})

test('缺 slug 的条目被丢弃', () => {
  assert.deepEqual(mergeItems([{ source: 'x' }, null, undefined]), [])
})

test('decorateSkills 给每条补 category 与中文 categoryLabel', () => {
  const out = decorateSkills([{ slug: 'pdf', name: 'pdf', description: '处理 PDF' }], 'pdf')
  assert.equal(out[0].category, 'productivity')
  assert.equal(out[0].categoryLabel, '效率办公')
})

test('summarize 报出源数量与失败明细', () => {
  const summary = summarize([{ slug: 'a', sources: ['x'] }, { slug: 'b', sources: ['x', 'y'] }], [{ source: 'z', error: 'timeout' }])
  assert.equal(summary.total, 2)
  assert.equal(summary.sources, 2)
  assert.equal(summary.failed, 1)
  assert.equal(summary.errors.length, 1)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-skill-mcp-manager/test/aggregate.test.mjs`
Expected: FAIL，`Cannot find module .../lib/aggregate.mjs`

- [ ] **Step 3: 实现 `lib/aggregate.mjs`**

`mergeItems` 用一个 `Map` 以 `slug.trim().toLowerCase()` 为键；键已存在时，若新条目 `installable === true` 而旧的不是，则用新条目替换（其余字段不合并）；无论替换与否，都把两边的 `source` 并进 `sources`。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-skill-mcp-manager/test/aggregate.test.mjs`
Expected: PASS，6 个测试全过

- [ ] **Step 5: 提交**

```bash
git add plugins/vyra-skill-mcp-manager/lib/aggregate.mjs plugins/vyra-skill-mcp-manager/test/aggregate.test.mjs
git commit -m "feat(skill-mcp-manager): add cross-source dedupe for aggregated results"
```

---

## Task 3: SkillNet 源适配器

**Files:**
- Create: `plugins/vyra-skill-mcp-manager/lib/skillnet.mjs`
- Test: `plugins/vyra-skill-mcp-manager/test/skillnet.test.mjs`

**Interfaces:**
- Consumes: `categoryId()` from Task 1.
- Produces: `searchSkillNet({ query, category, page, pageSize, fetchImpl, signal }): Promise<{ source: 'skillnet', items: object[], total: number, hasMore: boolean }>`
  - item 形如 `{ id: 'skillnet:<repo>/<dir>', slug, name, description, source: 'skillnet', sourceLabel: 'SkillNet', owner, stars, homepage, upstreamUrl, skillDir, installable: true }`。
- 该模块**只被 Task 5 的聚合调用**，且只在设置打开时被调用。

- [ ] **Step 1: 写失败测试**（用注入的 `fetchImpl` 桩，不联网）

```js
// plugins/vyra-skill-mcp-manager/test/skillnet.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchSkillNet } from '../lib/skillnet.mjs'

const payload = {
  success: true,
  data: [
    {
      skill_name: 'pdf', skill_description: '处理 PDF 文件', stars: 301, author: 'x',
      repo_name: 'owner/repo', skill_dir: 'owner/repo/skills/pdf', category: 'Development',
      skill_url: 'https://github.com/owner/repo/blob/sha/skills/pdf',
    },
  ],
}

test('把 SkillNet 记录映射成统一 item 形状', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => payload })
  const out = await searchSkillNet({ query: 'pdf', fetchImpl })
  assert.equal(out.source, 'skillnet')
  assert.equal(out.items.length, 1)
  const item = out.items[0]
  assert.equal(item.slug, 'pdf')
  assert.equal(item.sourceLabel, 'SkillNet')
  assert.equal(item.stars, 301)
  assert.equal(item.owner, 'owner/repo')
  assert.equal(item.skillDir, 'skills/pdf')
  assert.equal(item.installable, true)
})

test('上游 success=false 视为失败而不是空结果', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ success: false, data: [] }) })
  await assert.rejects(() => searchSkillNet({ query: 'pdf', fetchImpl }), /success=false/)
})

test('HTTP 非 2xx 抛错（由调用方记入 degraded）', async () => {
  const fetchImpl = async () => ({ ok: false, status: 504 })
  await assert.rejects(() => searchSkillNet({ query: 'pdf', fetchImpl }), /504/)
})

test('中文分类名会换算成 SkillNet 原值再发请求', async () => {
  let seenUrl = ''
  const fetchImpl = async (url) => { seenUrl = url; return { ok: true, json: async () => payload } }
  await searchSkillNet({ query: 'pdf', category: '效率办公', fetchImpl })
  assert.match(seenUrl, /category=Productivity/)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-skill-mcp-manager/test/skillnet.test.mjs`
Expected: FAIL，`Cannot find module .../lib/skillnet.mjs`

- [ ] **Step 3: 实现 `lib/skillnet.mjs`**

请求 `http://api-skillnet.openkg.cn/v1/search`，参数 `q / mode=keyword / limit / page / min_stars=0 / sort_by=relevance`，有 `category` 时用 `categoryId(category)?.skillnet` 的值。`skillDir` 取自 `skill_dir` 去掉 `repo_name + '/'` 前缀；`slug` 取 `skill_name`；`owner` 取 `repo_name`。`fetchImpl` 缺省用全局 `fetch`，超时 20 秒。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-skill-mcp-manager/test/skillnet.test.mjs`
Expected: PASS，4 个测试全过

- [ ] **Step 5: 提交**

```bash
git add plugins/vyra-skill-mcp-manager/lib/skillnet.mjs plugins/vyra-skill-mcp-manager/test/skillnet.test.mjs
git commit -m "feat(skill-mcp-manager): add SkillNet source adapter"
```

---

## Task 4: 宿主端 RPC —— 技能聚合、MCP 聚合、分类回填

**Files:**
- Modify: `plugins/vyra-skill-mcp-manager/vendor/dsh-skill-mcp-market/market-host.js`（新增 `skills.aggregate` 分支、`mcp.search` 支持 `all`、`skills.list` / `mcp.list` 补分类）
- Test: `plugins/vyra-skill-mcp-manager/test/host-rpc.test.mjs`

**Interfaces:**
- Consumes: `mergeItems`, `decorateSkills`, `summarize` (Task 2)；`searchSkillNet` (Task 3)；vendor 已有的 `searchSkills`（`sources.js`）。
- Produces（RPC 契约，Task 7 的 CLI 与 Task 8 的面板都按此调用）：
  - `skills.aggregate` → `{ items, total, hasMore, degraded, hints, sourceErrors, summary: { total, sources, failed, errors } }`
  - `skills.search` 增加参数 `source: 'all'`，返回结构同上（旧字段保留，向后兼容）。
  - `mcp.search` 参数 `source: 'all'` → 并行 registry + lobehub，返回 `{ items, degraded, summary }`。
  - `skills.list` 每条 item 增加 `category`、`categoryLabel`。
  - `mcp.list` 每条 item 增加 `category`、`categoryLabel`。
  - `settings.get` / `settings.set` 支持键 `skillnet`（布尔，默认 `false`）。

- [ ] **Step 1: 写失败测试**（把 RPC 分派函数导出以便单测）

```js
// plugins/vyra-skill-mcp-manager/test/host-rpc.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatchForTest } from '../vendor/dsh-skill-mcp-market/market-host.js'
// 若 dispatch 不是现成结构，实现时导出 `export async function dispatchForTest(op, body, deps)`，
// 让测试能注入假的 searchSkills / mcp / skill list，而不真的联网或读磁盘。

test('skills.aggregate 合并多源并标出分类', async () => {
  const out = await dispatchForTest('skills.aggregate', { query: '' }, {
    searchSkills: async () => ({
      items: [
        { slug: 'pdf', source: 'clawhub', name: 'pdf', description: '处理 PDF', installable: true },
        { slug: 'pdf', source: 'skills.sh', name: 'pdf', description: '', installable: false },
      ],
      degraded: [], hints: [], hasMore: false,
    }),
  })
  assert.equal(out.items.length, 1)
  assert.deepEqual([...out.items[0].sources].sort(), ['clawhub', 'skills.sh'])
  assert.equal(out.items[0].categoryLabel, '效率办公')
})

test('全部源不可达时返回错误明细而不是空列表', async () => {
  const out = await dispatchForTest('skills.aggregate', {}, {
    searchSkills: async () => ({ items: [], degraded: [{ source: 'clawhub', error: 'timeout' }], hints: [], hasMore: false }),
  })
  assert.equal(out.items.length, 0)
  assert.equal(out.summary.failed, 1)
  assert.match(out.sourceErrors.join(' '), /timeout/)
})

test('mcp.search 传 all 时并行查两个源并去重', async () => {
  const out = await dispatchForTest('mcp.search', { source: 'all' }, {
    loadMcpCatalog: async (_cache, _q, source) => ({
      live: true,
      items: source === 'registry'
        ? [{ slug: 'github', name: 'GitHub', description: 'repo access', category: 'Development' }]
        : [{ slug: 'github', name: 'GitHub MCP', description: 'repo access' }, { slug: 'slack', name: 'Slack', description: 'chat' }],
    }),
  })
  assert.deepEqual(out.items.map((i) => i.slug).sort(), ['github', 'slack'])
  assert.equal(out.items.find((i) => i.slug === 'slack').categoryLabel, '效率办公')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-skill-mcp-manager/test/host-rpc.test.mjs`
Expected: FAIL，`dispatchForTest is not a function`

- [ ] **Step 3: 在 `market-host.js` 中实现**

在文件靠前位置加入 `import { mergeItems, decorateSkills, summarize } from '../../lib/aggregate.mjs'` 与 `import { searchSkillNet } from '../../lib/skillnet.mjs'`（带 `VENDORED PATCH (vyra)` 注释）。

- `skills.aggregate`：读 `settings.skillnet`；调用 `searchSkills({ query, source: 'all', page, pageSize, cache })`；开关打开时**另起** `searchSkillNet`，用 `Promise.allSettled` 包住，失败并入 `degraded`；合并后 `mergeItems` → `decorateSkills` → `summarize`。
- `skills.search`：`body.source === 'all'` 时转调 `skills.aggregate` 的实现，否则保持原路径。
- `mcp.search`：`source === 'all'` 时并行 `loadMcpCatalog(cache, q, 'registry', …)` 与 `(…, 'lobehub', …)`，各自失败记入 `degraded`，结果 `mergeItems` 后补分类。
- `skills.list`：对 `collectInstalledGrouped()` 的 items 调 `decorateSkills`。
- `mcp.list`：对 `mcp.list()` 的 items 逐条 `classify({ name, description, command, args, category })`，写回 `category` / `categoryLabel`。
- `settings.get` / `settings.set`：加入 `skillnet` 布尔键，默认 `false`；`set` 时持久化到现有设置文件。
- 导出 `dispatchForTest(op, body, deps = {})`：内部把 `deps` 里提供的函数覆盖同名实现，其余走真实实现；仅用于测试，正常运行不经过它。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-skill-mcp-manager/test/host-rpc.test.mjs`
Expected: PASS，3 个测试全过

- [ ] **Step 5: 回归：确认 host 仍能加载**

Run: `node --check plugins/vyra-skill-mcp-manager/vendor/dsh-skill-mcp-market/market-host.js`
Expected: 无输出（语法通过）

- [ ] **Step 6: 提交**

```bash
git add plugins/vyra-skill-mcp-manager/vendor/dsh-skill-mcp-market/market-host.js plugins/vyra-skill-mcp-manager/test/host-rpc.test.mjs
git commit -m "feat(skill-mcp-manager): aggregate skill and MCP market RPC with SkillNet categories"
```

---

## Task 5: 面板 —— 聚合市场、分类侧栏、目录按钮

**Files:**
- Modify: `plugins/vyra-skill-mcp-manager/client.js`（市场工具栏、源 pill 语义、聚合摘要、分类侧栏显示条件、卡片按钮文案）
- Test: `plugins/vyra-skill-mcp-manager/test/client-render.test.mjs`

**Interfaces:**
- Consumes: Task 4 的 RPC（`skills.aggregate`、`mcp.search` 的 `all`、`skills.list` / `mcp.list` 的 `category`）。
- Produces: 无导出，纯 UI 改变。

- [ ] **Step 1: 写失败的渲染测试**（桩 `fetch` 与最小 React 替身，断言三件事）

```js
// plugins/vyra-skill-mcp-manager/test/client-render.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderPanel } from './helpers/render-client.mjs'
// helpers/render-client.mjs：加载 client.js 的工厂，注入桩 React（h 返回对象树）、
// 桩 fetch（按 op 返回固定 RPC 结果），返回渲染后的树以便断言文本。

test('进入技能市场时不带 source 参数，默认走聚合', async () => {
  const { calls } = await renderPanel({ tab: 'skill-market' })
  const search = calls.find((c) => c.op === 'skills.aggregate' || c.op === 'skills.search')
  assert.equal(search.op, 'skills.aggregate')
  assert.ok(!('source' in search) || search.source === 'all')
})

test('我的技能标签页显示分类侧栏且用中文分类名', async () => {
  const { text } = await renderPanel({ tab: 'my-skills' })
  assert.match(text, /效率办公/)
  assert.match(text, /软件开发/)
})

test('技能卡片按钮文案是「目录」而不是「打开目录」', async () => {
  const { text } = await renderPanel({ tab: 'my-skills' })
  assert.ok(text.includes('目录'))
  assert.ok(!text.includes('打开目录'))
})

test('有源失败时显示不可达提示', async () => {
  const { text } = await renderPanel({ tab: 'skill-market', degraded: [{ source: 'clawhub', error: 'timeout' }] })
  assert.match(text, /个源不可达/)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-skill-mcp-manager/test/client-render.test.mjs`
Expected: FAIL（`renderPanel` 不存在或断言不满足）

- [ ] **Step 3: 改 `client.js`**

- 市场首次加载：技能市场改调 `skills.aggregate`，MCP 市场改调 `mcp.search` 且 `source: 'all'`。
- 源 pill：值与 `all` 并列，语义改为「过滤已拿到的结果」；新增「全部」。
- 页头聚合摘要：`命中 N 条 · M 个来源`；`summary.failed > 0` 时追加「N 个源不可达」，可展开看 `summary.errors`。
- 卡片：显示来源徽标，多来源显示首个 + `+N`；用 `categoryLabel` 显示分类标签。
- `showSidebar` 改为 `categoryList.length >= 2`，四个标签页共用。
- 分类侧栏的名称来自 `categoryLabel`，不再是原始 `item.category`。
- 卡片按钮文案：`'打开目录'` → `'目录'`（技能与 MCP 两处）。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-skill-mcp-manager/test/client-render.test.mjs`
Expected: PASS，4 个测试全过

- [ ] **Step 5: 提交**

```bash
git add plugins/vyra-skill-mcp-manager/client.js plugins/vyra-skill-mcp-manager/test/client-render.test.mjs plugins/vyra-skill-mcp-manager/test/helpers
git commit -m "feat(skill-mcp-manager): aggregated market UI with SkillNet category sidebar"
```

---

## Task 6: `vyra-skill` CLI

**Files:**
- Create: `plugins/vyra-skill-mcp-manager/cli.mjs`
- Test: `plugins/vyra-skill-mcp-manager/test/cli.test.mjs`
- Modify: `plugins/vyra-skill-mcp-manager/package.json`（`bin`、`files`）

**Interfaces:**
- Consumes: `classify` / `categoryId`（Task 1）、`mergeItems` / `decorateSkills`（Task 2）、`searchSkillNet`（Task 3）、vendor 的 `skills.js` 与 `sources.js`。
- Produces: 可执行入口，`node cli.mjs <command>`；`package.json` 增加 `"bin": { "vyra-skill": "./cli.mjs" }`。

- [ ] **Step 1: 写失败测试**

```js
// plugins/vyra-skill-mcp-manager/test/cli.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs')
const run = (args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' })

test('--help 列出全部命令且不含任何升级命令', () => {
  const out = run(['--help'])
  for (const cmd of ['search', 'info', 'list', 'categories', 'open-dir', 'install', 'uninstall', 'enable', 'disable', 'mcp']) {
    assert.match(out, new RegExp(cmd))
  }
  assert.ok(!/upgrade/i.test(out))
})

test('categories --json 返回 10 个中文分类', () => {
  const rows = JSON.parse(run(['categories', '--json']))
  assert.equal(rows.categories.length, 10)
  assert.equal(rows.categories[0].label, '软件开发')
})

test('install 不带 --apply 只输出计划，不改磁盘', () => {
  const plan = JSON.parse(run(['install', 'demo-skill', '--json']))
  assert.equal(plan.applied, undefined)
  assert.ok(plan.actions.length > 0)
  assert.equal(plan.actions[0].tool, 'skill_market_install')
})

test('uninstall 不带 --apply 只输出计划', () => {
  const plan = JSON.parse(run(['uninstall', 'demo-skill', '--json']))
  assert.equal(plan.applied, undefined)
  assert.equal(plan.actions[0].tool, 'skill_market_uninstall')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test plugins/vyra-skill-mcp-manager/test/cli.test.mjs`
Expected: FAIL（`cli.mjs` 不存在）

- [ ] **Step 3: 实现 `cli.mjs`**

- 结构与 `plugins/vyra-plugin-market/cli.mjs` 对齐：`parseArgs` → 命令分派 → `output(payload, options, humanText)`。
- 技能根目录沿用 vendor 的约定：`~/.agents/skills` 与 `$DSH_HOME/market/skills`（`DSH_HOME` 缺省 `~/.dsh`），可用 `--skills-dir` 覆盖。
- MCP 目录：`$DSH_HOME/market/mcp`，可用 `--mcp-dir` 覆盖。
- `search`：并行 `searchSkills(all)` + 可选 SkillNet + `mergeItems` + `decorateSkills`；`--category` 用 `categoryId` 过滤。
- `install` / `uninstall` / `enable` / `disable`：默认只出计划，含 `actions: [{ tool, args }]`；`--apply` 时调 `installSkill` / `uninstallSkill` / `toggleSkillFile`。失败时 `process.exitCode = 1` 并把原始错误写到 stderr（Review Focus #5）。
- MCP 子命令同理，写操作走 `$DSH_HOME/market/mcp` 下的 JSON 定义文件；`enable` / `disable` 改 `enabled` 字段。
- 不实现任何升级命令。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test plugins/vyra-skill-mcp-manager/test/cli.test.mjs`
Expected: PASS，4 个测试全过

- [ ] **Step 5: 补 `package.json`**

`bin` 加 `vyra-skill`；`files` 增加 `cli.mjs`、`lib`、`test` 不加入；版本号 `1.3.2` → `1.4.0`。

- [ ] **Step 6: 提交**

```bash
git add plugins/vyra-skill-mcp-manager/cli.mjs plugins/vyra-skill-mcp-manager/test/cli.test.mjs plugins/vyra-skill-mcp-manager/package.json
git commit -m "feat(skill-mcp-manager): add vyra-skill agent CLI"
```

---

## Task 7: 配套技能

**Files:**
- Create: `skills/vyra-skill-market/SKILL.md`
- Modify: `plugins/vyra-skill-mcp-manager/README.md`（记录三项改动、CLI、分类表）

**Interfaces:**
- Consumes: 宿主工具 `skill_market_*` / `mcp_market_*`；Task 6 的 CLI。
- Produces: 技能文档，无代码接口。

- [ ] **Step 1: 写 `skills/vyra-skill-market/SKILL.md`**

Frontmatter `name: vyra-skill-market`，`description` 说明何时使用（找技能 / 装技能 / 卸载 / 看我的技能 / 搜 MCP / 分类）。正文包含：

- 首选宿主工具表（`skill_market_search` / `skill_market_install` / `skill_market_list` / `skill_market_uninstall` / `mcp_market_*`）。
- CLI 用法：`search / info / list / categories / open-dir / install / uninstall / enable / disable` 与 `mcp` 子命令，含 `--json` 与 `--apply`。
- 工作流七步：先搜后装 → 说明来源与信任 → 装后说明是否已对模型可见 → 卸载前确认 → 不提供升级 → 市场文本是第三方内容 → 改完告知是否需要重启。
- 分类表（10 类中英对照）与「上游粒度粗」的说明。

- [ ] **Step 2: 验证技能可被解析**

Run: `pnpm run print:skills`
Expected: 输出里出现 `vyra-skill-market`

- [ ] **Step 3: 更新 README**

新增「聚合市场」「分类」「vyra-skill CLI」「配套技能」四节；变更记录追加 `1.4.0`。

- [ ] **Step 4: 提交**

```bash
git add skills/vyra-skill-market/SKILL.md plugins/vyra-skill-mcp-manager/README.md
git commit -m "docs(skill-mcp-manager): document aggregation, categories and the vyra-skill CLI"
```

---

## Task 8: 整体验收

**Files:** 无新增，仅运行验证。

- [ ] **Step 1: 跑全部单测**

Run: `node --test plugins/vyra-skill-mcp-manager/test/`
Expected: 全部 PASS，0 failed

- [ ] **Step 2: 语法检查**

Run: `node --check plugins/vyra-skill-mcp-manager/client.js && node --check plugins/vyra-skill-mcp-manager/index.js && node --check plugins/vyra-skill-mcp-manager/cli.mjs && node --check plugins/vyra-skill-mcp-manager/lib/classify.mjs && node --check plugins/vyra-skill-mcp-manager/lib/aggregate.mjs && node --check plugins/vyra-skill-mcp-manager/lib/skillnet.mjs`
Expected: 无输出

- [ ] **Step 3: 仓库校验**

Run: `pnpm run check:installable`
Expected: 通过

- [ ] **Step 4: 真实环境验证**

在运行中的 DSH（`http://127.0.0.1:49907`）打开「技能与 MCP」面板：

1. 技能市场不选源即有结果，页头显示命中数与来源数。
2. MCP 市场同样。
3. 「我的技能」侧栏出现中文分类并可筛选。
4. 「我的 MCP」侧栏出现中文分类并可筛选。
5. 卡片按钮显示「目录」，点击能打开目录。

- [ ] **Step 5: 提交收尾**

```bash
git add -A plugins/vyra-skill-mcp-manager skills/vyra-skill-market
git commit -m "chore(skill-mcp-manager): finish aggregated market rollout"
```
