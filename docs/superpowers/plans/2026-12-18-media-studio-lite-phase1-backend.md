# 内容决策轻量重构 · 第一阶段：后端 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `plugins/vyra-media-studio` 中新增「灵感 / 作品 / 经验 / 设置」数据模型、后台自动研究引擎、AI 写作与复盘、自媒体工作台握手、旧数据迁移、HTTP 接口和 Agent 工具；旧功能在本阶段保持可用。

**Architecture:** 新代码全部是 `lib/` 下单一职责的小模块，统一经过现有的 `store`（schema 校验 + SQLite）。AI 调用复用 `lib/research.js` 的 `complete`/`plan` 和 `lib/ai-filter.js`，搜索复用 `lib/bridge/agent-reach.js`。新路由与旧路由拼进同一张路由表，前端在第二阶段切换。

**Tech Stack:** Node.js ≥ 20 ESM、`node:sqlite`、`node:test`，零运行时依赖。

**Spec:** `docs/superpowers/specs/2026-12-18-media-studio-lite-design.md`

## Global Constraints

- 所有命令都在 `plugins/vyra-media-studio` 目录下执行（PowerShell）：`cd plugins/vyra-media-studio`。
- 插件不允许引入任何运行时依赖（`package.json` 没有 `dependencies`，保持现状）。
- 业务失败一律返回 `{ ok: false, errors: string[] }`，不抛异常；成功返回 `{ ok: true, ... }`。
- 写库只能经过 `store.put` / `store.remove`（会按 `lib/domain.js` 的 schema 校验）。
- `lib/` 与 `client/` 中所有含中文的字符串字面量必须通过 `scripts/audit-copy.mjs`：不能出现 `——`，不能出现 `A · B` 形式的短语，不能用「系统会 / 系统自动」当主语，空态和报错要说清楚原因或下一步。
- 数据库版本从 `2` 升到 `3`；新表：`inspirations`、`works`、`lessons`、`settings`。
- 设置行的 id 固定为 `'default'`；研究搜索词数量限制在 1 到 3；搜索源只能取 `SEARCHABLE` 中的值，默认 `['web']`。
- 每个导出函数都写函数级 JSDoc 注释。
- 单个 HTTP 请求体上限 256 KiB、`fence` 规则沿用 `lib/routes.js`，不做改动。

## File Structure

| 文件 | 动作 | 职责 |
|---|---|---|
| `lib/domain.js` | 修改 | 新增 4 张表的 schema 与默认值工厂，版本升到 3 |
| `lib/outcome.js` | 新建 | `fail`、`cleanText`、`cleanList` |
| `lib/keywords.js` | 新建 | 关键词提取与相关度排序 |
| `lib/settings.js` | 新建 | 设置读写 |
| `lib/lessons.js` | 新建 | 经验增删查 |
| `lib/inspirations.js` | 新建 | 灵感增删改查、标签、相关推荐 |
| `lib/works.js` | 新建 | 作品增删改查、参考、正文备份、复盘、研究结果落库 |
| `lib/history.js` | 新建 | 收集相关历史 |
| `lib/prompts.js` | 新建 | 提示词构造与输出解析 |
| `lib/research-run.js` | 新建 | 后台研究编排 |
| `lib/writer.js` | 新建 | 初稿、改写、AI 复盘 |
| `lib/bridge/media-desk.js` | 修改 | 新增 `workPack` |
| `lib/desk-sync.js` | 新建 | 写作包与取回 |
| `lib/studio.js` | 新建 | 组装服务 + `overview()` |
| `lib/migrate-v3.js` | 新建 | 旧数据迁移 |
| `lib/studio-routes.js` | 新建 | HTTP 路由 |
| `lib/studio-tools.js` | 新建 | Agent 工具 |
| `index.js` | 修改 | 启动时组装、迁移、恢复中断研究、注册路由和工具 |
| `preset/skills/media-studio/SKILL.md` | 重写 | 预置技能说明 |
| `test/helpers/studio-harness.mjs` | 新建 | 测试用临时数据库 |
| `test/lite-*.test.mjs` | 新建 | 各模块测试 |

---

### Task 1: 数据模型 v3 与通用工具

**Files:**
- Create: `lib/outcome.js`
- Modify: `lib/domain.js`（在 `/** Every table the domain declares, in one object so the store stays short. */` 之前插入新代码；修改 `TABLES` 和 `DOMAIN_VERSION`）
- Create: `test/helpers/studio-harness.mjs`
- Test: `test/lite-domain.test.mjs`

**Interfaces:**
- Produces:
  - `fail(errors: string | string[]): { ok: false, errors: string[] }`
  - `cleanText(value: unknown, max: number): string`
  - `cleanList(value: unknown, { limit = 8, max = 120 }?): string[]`（字符串按中英文逗号拆分；数组逐项处理；去空、去重、截断）
  - `domain.js`：`SETTINGS_ID = 'default'`、`emptyResearch()`、`emptyPlan()`、`defaultResearchSettings()`、`defaultSettings()`、`inspirationSchema`、`referenceSchema`、`reviewSchema`、`workSchema`、`lessonSchema`、`settingsSchema`、`DOMAIN_VERSION = 3`
  - `freshStore(seed?: Record<string, object[]>): Promise<{ store, close }>`

- [ ] **Step 1: 写测试辅助**

`test/helpers/studio-harness.mjs`：

```js
/**
 * 测试用的临时数据库。
 *
 * 每次调用都开一个全新的 SQLite 文件，`seed` 里的行会在打开 store 之前直接写进
 * 存储单元，用来模拟旧版本留下的数据。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSqliteBackend } from '../../lib/backend/sqlite.js'
import { descriptor, openStore } from '../../lib/store.js'

/**
 * 打开一个全新的 store。
 * @param {Record<string, object[]>} [seed] - 按表名预置的原始行。
 * @returns {Promise<{ store: object, close: () => Promise<void> }>}
 */
export async function freshStore(seed = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ms-lite-'))
  const backend = createSqliteBackend({ file: join(root, 'studio.db') })
  const unit = await backend.kv.open(descriptor)
  for (const [table, rows] of Object.entries(seed)) {
    for (const row of rows) await unit.putRecord(table, row.id, row)
  }
  const store = await openStore(unit)
  return {
    store,
    close: async () => {
      await backend.close()
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      } catch {
        // Windows 可能还占着 WAL 文件，留给系统清理。
      }
    },
  }
}
```

- [ ] **Step 2: 写失败的测试**

`test/lite-domain.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DOMAIN_VERSION, TABLES, defaultSettings, emptyPlan, emptyResearch } from '../lib/domain.js'
import { validate } from '../lib/schema.js'
import { cleanList, cleanText, fail } from '../lib/outcome.js'

const base = () => ({ id: 'w1', topic: '主题', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' })

test('domain · v3 声明了四张新表', () => {
  assert.equal(DOMAIN_VERSION, 3)
  for (const table of ['inspirations', 'works', 'lessons', 'settings']) assert.ok(TABLES[table], table)
})

test('domain · 只有主题的作品会补齐研究、思路和空字段', () => {
  const work = base()
  assert.deepEqual(validate(TABLES.works, work), [])
  assert.equal(work.stage, 'idea')
  assert.deepEqual(work.research, emptyResearch())
  assert.deepEqual(work.plan, emptyPlan())
  assert.deepEqual(work.references, [])
  assert.equal(work.review, null)
  assert.equal(work.bodyBackup, '')
})

test('domain · 作品拒绝未知阶段', () => {
  const issues = validate(TABLES.works, { ...base(), stage: 'shipped' })
  assert.ok(issues.some((issue) => issue.path === 'stage'))
})

test('domain · 复盘数据可选，但必须是非负整数', () => {
  const ok = { ...base(), review: { metrics: { views: 10 } } }
  assert.deepEqual(validate(TABLES.works, ok), [])
  assert.equal(ok.review.url, '')
  assert.equal(ok.review.publishedAt, null)
  assert.ok(validate(TABLES.works, { ...base(), review: { metrics: { views: -1 } } }).length > 0)
})

test('domain · 默认设置可以直接入库', () => {
  const settings = defaultSettings()
  assert.deepEqual(validate(TABLES.settings, settings), [])
  assert.equal(settings.id, 'default')
  assert.deepEqual(settings.research, { autoDefault: false, maxTerms: 2, sources: ['web'] })
})

test('outcome · fail 永远返回列表', () => {
  assert.deepEqual(fail('坏了'), { ok: false, errors: ['坏了'] })
  assert.deepEqual(fail(['a', 'b']), { ok: false, errors: ['a', 'b'] })
})

test('outcome · cleanList 拆逗号、去空、去重、限量', () => {
  assert.deepEqual(cleanList(' a，b, a ,, c', { limit: 2 }), ['a', 'b'])
  assert.deepEqual(cleanList([null, ' x ', undefined, 'x']), ['x'])
  assert.deepEqual(cleanList(['很长的一段'], { max: 2 }), ['很长'])
  assert.deepEqual(cleanList(42), [])
})

test('outcome · cleanText 去空白并截断', () => {
  assert.equal(cleanText('  abc  ', 2), 'ab')
  assert.equal(cleanText(undefined, 5), '')
})
```

- [ ] **Step 3: 运行测试，确认失败**

Run: `node --test test/lite-domain.test.mjs`
Expected: FAIL，报错 `Cannot find module '.../lib/outcome.js'`

- [ ] **Step 4: 实现 `lib/outcome.js`**

```js
/**
 * 新模块共用的几个小工具：统一的失败返回，以及把用户输入规整成干净的字符串。
 *
 * @module dsh-vyra-media-studio/lib/outcome
 */

/**
 * 构造统一的失败返回。
 * @param {string | string[]} errors - 给用户看的原因。
 * @returns {{ ok: false, errors: string[] }}
 */
export function fail(errors) {
  return { ok: false, errors: Array.isArray(errors) ? errors : [errors] }
}

/**
 * 把任意输入变成去掉首尾空白、限定长度的字符串。
 * @param {unknown} value - 输入。
 * @param {number} max - 最多保留的字符数。
 * @returns {string}
 */
export function cleanText(value, max) {
  if (value === null || value === undefined) return ''
  return String(value).trim().slice(0, max)
}

/**
 * 把逗号分隔的字符串或数组规整成干净的字符串列表。
 * @param {unknown} value - 字符串按中英文逗号拆分；数组逐项处理；其他类型返回空列表。
 * @param {{ limit?: number, max?: number }} [options] - 最多几项、每项最多几个字符。
 * @returns {string[]}
 */
export function cleanList(value, { limit = 8, max = 120 } = {}) {
  let raw = []
  if (Array.isArray(value)) raw = value
  else if (typeof value === 'string') raw = value.split(/[，,]/u)
  const seen = new Set()
  const out = []
  for (const entry of raw) {
    if (entry === null || entry === undefined) continue
    const item = String(entry).trim().slice(0, max)
    if (item === '' || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= limit) break
  }
  return out
}
```

- [ ] **Step 5: 在 `lib/domain.js` 中新增 v3 schema**

在 `/** Every table the domain declares, in one object so the store stays short. */` 这一行**之前**插入：

```js
// --------------------------------------------------------- v3：轻量创作中枢

/** 设置表里唯一那一行的 id。 */
export const SETTINGS_ID = 'default'

/** 作品的四个阶段，可以自由切换，不做逐级限制。 */
export const workStage = oneOf(['idea', 'researched', 'drafting', 'published'])

/** 一次自动研究的状态。 */
export const researchStatus = oneOf(['idle', 'running', 'done', 'failed', 'interrupted'])

/**
 * 一份完整的空研究记录。
 * @returns {object} 每个字段都有值，读的人不会碰到半截结构。
 */
export function emptyResearch() {
  return { status: 'idle', step: '', error: '', notices: [], terms: [], summary: '', startedAt: null, finishedAt: null }
}

/**
 * 一份空的写作思路。
 * @returns {{ angles: string[], outline: string[], titles: string[], hooks: string[] }}
 */
export function emptyPlan() {
  return { angles: [], outline: [], titles: [], hooks: [] }
}

/**
 * 研究设置的默认值。
 * @returns {{ autoDefault: boolean, maxTerms: number, sources: string[] }}
 */
export function defaultResearchSettings() {
  return { autoDefault: false, maxTerms: 2, sources: ['web'] }
}

/**
 * 设置行的默认值：什么都不填也能直接用。
 * @returns {object}
 */
export function defaultSettings() {
  return {
    id: SETTINGS_ID,
    profile: { who: '', audience: '', style: '', platforms: [], redLines: [] },
    research: defaultResearchSettings(),
    migratedAt: null,
  }
}

/** 默认空串的字符串字段。 */
const textField = () => ({ schema: string(), default: '' })

/** 默认空列表的字符串数组字段。 */
const listField = () => ({ schema: array(string()), default: () => [] })

/** 可选的非负整数数据项。 */
const metricField = () => ({ schema: minInteger(0), optional: true })

export const inspirationSchema = object({
  id: { schema: id },
  text: { schema: nonEmpty() },
  link: textField(),
  tags: listField(),
  workId: { schema: nullable(string()), default: null },
  legacyRef: { schema: string(), optional: true },
  createdAt: date(),
  updatedAt: date(),
})

export const referenceSchema = object({
  id: { schema: id },
  origin: { schema: oneOf(['search', 'manual', 'history']), default: 'search' },
  title: { schema: nonEmpty() },
  url: textField(),
  source: textField(),
  excerpt: textField(),
  takeaway: textField(),
  highlight: textField(),
})

const researchBlock = object({
  status: { schema: researchStatus, default: 'idle' },
  step: textField(),
  error: textField(),
  notices: listField(),
  terms: listField(),
  summary: textField(),
  startedAt: { schema: nullable(isoTimestamp), default: null },
  finishedAt: { schema: nullable(isoTimestamp), default: null },
})

const planBlock = object({
  angles: listField(),
  outline: listField(),
  titles: listField(),
  hooks: listField(),
})

export const reviewSchema = object({
  url: textField(),
  platform: textField(),
  publishedAt: { schema: nullable(isoTimestamp), default: null },
  metrics: {
    schema: object({
      views: metricField(),
      likes: metricField(),
      saves: metricField(),
      comments: metricField(),
      shares: metricField(),
    }),
    default: () => ({}),
  },
  notes: textField(),
  summary: textField(),
})

export const workSchema = object({
  id: { schema: id },
  inspirationId: { schema: nullable(string()), default: null },
  topic: { schema: nonEmpty() },
  title: textField(),
  stage: { schema: workStage, default: 'idea' },
  research: { schema: researchBlock, default: emptyResearch },
  references: { schema: array(referenceSchema), default: () => [] },
  plan: { schema: planBlock, default: emptyPlan },
  body: textField(),
  bodyBackup: textField(),
  deskTag: { schema: nullable(string()), default: null },
  review: { schema: nullable(reviewSchema), default: null },
  legacyRef: { schema: string(), optional: true },
  createdAt: date(),
  updatedAt: date(),
})

export const lessonSchema = object({
  id: { schema: id },
  text: { schema: nonEmpty() },
  kind: { schema: oneOf(['keep', 'avoid']), default: 'keep' },
  fromWorkId: { schema: nullable(string()), default: null },
  legacyRef: { schema: string(), optional: true },
  createdAt: date(),
})

export const settingsSchema = object({
  id: { schema: id },
  profile: {
    schema: object({
      who: textField(),
      audience: textField(),
      style: textField(),
      platforms: listField(),
      redLines: listField(),
    }),
    default: () => defaultSettings().profile,
  },
  research: {
    schema: object({
      autoDefault: { schema: boolean(), default: false },
      maxTerms: { schema: minInteger(1), default: 2 },
      sources: { schema: array(string()), default: () => ['web'] },
    }),
    default: defaultResearchSettings,
  },
  migratedAt: { schema: nullable(isoTimestamp), default: null },
})
```

然后修改 `TABLES`，在 `trash: trashSchema,` 之后追加四行：

```js
  inspirations: inspirationSchema,
  works: workSchema,
  lessons: lessonSchema,
  settings: settingsSchema,
```

把 `export const DOMAIN_VERSION = 2` 改为 `export const DOMAIN_VERSION = 3`，并在它上方的注释末尾补一句：

```js
 * 3 added `inspirations`, `works`, `lessons` and `settings` for the lite
 * workspace. The v2 tables stay readable so their rows can be migrated.
```

- [ ] **Step 6: 运行测试，确认通过**

Run: `node --test test/lite-domain.test.mjs`
Expected: PASS（8 个用例）

- [ ] **Step 7: 确认旧测试没被版本升级打破**

Run: `node --test test/sqlite-backend.test.mjs test/durability.test.mjs test/account-rules.test.mjs`
Expected: PASS

- [ ] **Step 8: Commit**

```powershell
git add lib/outcome.js lib/domain.js test/helpers/studio-harness.mjs test/lite-domain.test.mjs
git commit -m "feat(media-studio): 新增灵感/作品/经验/设置数据模型（v3）"
```

---

### Task 2: 关键词与相关度

**Files:**
- Create: `lib/keywords.js`
- Test: `test/lite-keywords.test.mjs`

**Interfaces:**
- Produces:
  - `keywordsOf(text: string): Set<string>`（中文按两字切分并去掉停用词，英文和数字按单词保留，统一小写）
  - `overlapScore(a: string | Set<string>, b: string | Set<string>): number`（0 到 1）
  - `rankRelated(query: string, items: T[], textOf: (item: T) => string, { limit = 5, min = 0.2 }?): Array<{ item: T, score: number }>`

- [ ] **Step 1: 写失败的测试**

`test/lite-keywords.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { keywordsOf, overlapScore, rankRelated } from '../lib/keywords.js'

test('keywordsOf · 中文切成两字词，英文保留整词，停用词去掉', () => {
  const words = keywordsOf('如何用 AI 写小红书笔记')
  assert.ok(words.has('小红'))
  assert.ok(words.has('红书'))
  assert.ok(words.has('ai'))
  assert.ok(!words.has('如何'))
})

test('overlapScore · 同主题比不相关的分数高，空输入为 0', () => {
  const near = overlapScore('AI 写小红书笔记', '小红书笔记怎么写')
  const far = overlapScore('AI 写小红书笔记', '周末去爬山')
  assert.ok(near > far)
  assert.equal(far, 0)
  assert.equal(overlapScore('', '任何东西'), 0)
})

test('rankRelated · 只保留过线的，按分数从高到低，并限量', () => {
  const items = [{ t: '周末爬山攻略' }, { t: '小红书笔记排版' }, { t: '小红书笔记标题怎么写' }]
  const ranked = rankRelated('小红书笔记标题', items, (item) => item.t, { limit: 1 })
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].item.t, '小红书笔记标题怎么写')
  const all = rankRelated('小红书笔记标题', items, (item) => item.t)
  assert.deepEqual(all.map((entry) => entry.item.t), ['小红书笔记标题怎么写', '小红书笔记排版'])
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-keywords.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/keywords.js`**

```js
/**
 * 判断两段文字是不是在说同一件事。
 *
 * 不引入分词库：中文按相邻两字切分，英文和数字按单词切分，再算重合度。
 * 用来给「相关灵感」和「研究时翻历史」排序，够用且没有依赖。
 *
 * @module dsh-vyra-media-studio/lib/keywords
 */

/** 出现频率太高、不代表主题的两字词。 */
const STOP_GRAMS = new Set([
  '怎么', '如何', '什么', '一个', '这个', '那个', '就是', '可以', '自己', '我们', '你们', '他们', '为什么', '没有', '还是',
])

/**
 * 提取一段文字的关键词集合。
 * @param {string} text - 任意文字。
 * @returns {Set<string>} 小写的英文单词和中文两字词。
 */
export function keywordsOf(text) {
  const raw = String(text ?? '').toLowerCase()
  const out = new Set()
  for (const word of raw.match(/[a-z0-9][a-z0-9+#.-]+/gu) ?? []) out.add(word)
  for (const run of raw.match(/[\u4e00-\u9fff]+/gu) ?? []) {
    for (let index = 0; index + 1 < run.length; index += 1) {
      const gram = run.slice(index, index + 2)
      if (!STOP_GRAMS.has(gram)) out.add(gram)
    }
  }
  return out
}

/**
 * 两段文字的关键词重合度。
 * @param {string | Set<string>} a
 * @param {string | Set<string>} b
 * @returns {number} 0 到 1；以较短一方的关键词数为分母，短灵感也能匹配上长文章。
 */
export function overlapScore(a, b) {
  const left = a instanceof Set ? a : keywordsOf(a)
  const right = b instanceof Set ? b : keywordsOf(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const word of left) if (right.has(word)) shared += 1
  return shared / Math.min(left.size, right.size)
}

/**
 * 按和 `query` 的相关度给条目排序。
 * @template T
 * @param {string} query - 拿来比较的文字。
 * @param {T[]} items - 候选条目。
 * @param {(item: T) => string} textOf - 取条目文字的方法。
 * @param {{ limit?: number, min?: number }} [options] - 最多返回几条、最低分数线。
 * @returns {Array<{ item: T, score: number }>}
 */
export function rankRelated(query, items, textOf, { limit = 5, min = 0.2 } = {}) {
  const wanted = keywordsOf(query)
  return (Array.isArray(items) ? items : [])
    .map((item) => ({ item, score: overlapScore(wanted, keywordsOf(textOf(item))) }))
    .filter((entry) => entry.score >= min)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-keywords.test.mjs`
Expected: PASS（3 个用例）

- [ ] **Step 5: Commit**

```powershell
git add lib/keywords.js test/lite-keywords.test.mjs
git commit -m "feat(media-studio): 新增关键词相关度工具"
```

---

### Task 3: 设置与经验服务

**Files:**
- Create: `lib/settings.js`
- Create: `lib/lessons.js`
- Test: `test/lite-settings-lessons.test.mjs`

**Interfaces:**
- Consumes: `fail`、`cleanText`、`cleanList`（Task 1）；`SETTINGS_ID`、`defaultSettings`（Task 1）；`SEARCHABLE`（`lib/research.js` 现有导出）
- Produces:
  - `createSettingsService(store)` → `{ get(): Settings, save(patch): Promise<{ ok, settings } | Fail>, markMigrated(at: string): Promise<void> }`
  - `createLessonService(store)` → `{ list({ kind? }?): Lesson[], add({ text, kind?, fromWorkId?, legacyRef? }): Promise<{ ok, item, duplicate? } | Fail>, remove(id): Promise<{ ok } | Fail>, recent(limit = 8): Lesson[] }`

- [ ] **Step 1: 写失败的测试**

`test/lite-settings-lessons.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createSettingsService } from '../lib/settings.js'
import { createLessonService } from '../lib/lessons.js'
import { freshStore } from './helpers/studio-harness.mjs'

test('settings · 没保存过时返回默认值，且不写库', async () => {
  const { store, close } = await freshStore()
  const settings = createSettingsService(store)
  assert.equal(settings.get().research.maxTerms, 2)
  assert.equal(store.rows('settings').length, 0)
  await close()
})

test('settings · 保存时合并字段、限制搜索词数量、只保留认识的搜索源', async () => {
  const { store, close } = await freshStore()
  const settings = createSettingsService(store)
  const answer = await settings.save({
    profile: { who: ' 独立开发者 ', redLines: '不碰医疗，不碰理财' },
    research: { maxTerms: 9, sources: ['WEB', 'bilibili', 'tiktok'], autoDefault: true },
  })
  assert.equal(answer.ok, true)
  assert.equal(answer.settings.profile.who, '独立开发者')
  assert.deepEqual(answer.settings.profile.redLines, ['不碰医疗', '不碰理财'])
  assert.equal(answer.settings.research.maxTerms, 3)
  assert.deepEqual(answer.settings.research.sources, ['web', 'bilibili'])
  assert.equal(answer.settings.research.autoDefault, true)

  const again = await settings.save({ profile: { style: '口语' } })
  assert.equal(again.settings.profile.who, '独立开发者')
  assert.equal(again.settings.profile.style, '口语')
  assert.equal(again.settings.research.maxTerms, 3)
  await close()
})

test('settings · 搜索源全部无效时拒绝保存', async () => {
  const { store, close } = await freshStore()
  const answer = await createSettingsService(store).save({ research: { sources: ['tiktok'] } })
  assert.equal(answer.ok, false)
  assert.match(answer.errors[0], /搜索源/u)
  await close()
})

test('settings · markMigrated 记下迁移时间', async () => {
  const { store, close } = await freshStore()
  const settings = createSettingsService(store)
  await settings.markMigrated('2026-12-18T00:00:00.000Z')
  assert.equal(settings.get().migratedAt, '2026-12-18T00:00:00.000Z')
  await close()
})

test('lessons · 校验长度和类型，按原文去重', async () => {
  const { store, close } = await freshStore()
  const lessons = createLessonService(store)
  const short = await lessons.add({ text: '短' })
  assert.equal(short.ok, false)
  assert.match(short.errors[0], /至少 4 个字/u)
  assert.equal((await lessons.add({ text: '标题带数字效果更好', kind: 'maybe' })).ok, false)
  assert.equal((await lessons.add({ text: '一'.repeat(201) })).ok, false)

  const first = await lessons.add({ text: '标题带数字效果更好' })
  assert.equal(first.ok, true)
  assert.equal(first.item.kind, 'keep')
  const second = await lessons.add({ text: '标题带数字效果更好', kind: 'avoid' })
  assert.equal(second.duplicate, true)
  assert.equal(second.item.id, first.item.id)
  assert.equal(lessons.list().length, 1)
  assert.equal(lessons.list({ kind: 'avoid' }).length, 0)
  assert.equal(lessons.recent(1).length, 1)
  await close()
})

test('lessons · 删除不存在的经验会被拒绝', async () => {
  const { store, close } = await freshStore()
  const lessons = createLessonService(store)
  assert.equal((await lessons.remove('nope')).ok, false)
  const added = await lessons.add({ text: '开头三秒给结论' })
  assert.equal((await lessons.remove(added.item.id)).ok, true)
  assert.equal(lessons.list().length, 0)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-settings-lessons.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/settings.js`**

```js
/**
 * 设置：个人设定和研究偏好，全部可选。
 *
 * 没保存过时 `get` 返回默认值但不写库，所以第一次打开插件什么都不用填。
 *
 * @module dsh-vyra-media-studio/lib/settings
 */

import { SETTINGS_ID, defaultSettings } from './domain.js'
import { SEARCHABLE } from './research.js'
import { cleanList, cleanText, fail } from './outcome.js'

/** 判断补丁里是否显式给了某个字段。 */
const has = (object, key) => Boolean(object) && Object.hasOwn(object, key) && object[key] !== undefined

/**
 * 创建设置服务。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createSettingsService(store) {
  /**
   * 读取当前设置。
   * @returns {object} 已保存的设置，或默认值。
   */
  function get() {
    return store.get('settings', SETTINGS_ID) ?? defaultSettings()
  }

  /**
   * 合并保存设置；没给的字段保持原样。
   * @param {{ profile?: object, research?: object }} [patch]
   * @returns {Promise<{ ok: true, settings: object } | { ok: false, errors: string[] }>}
   */
  async function save(patch = {}) {
    const current = get()
    const profileIn = patch?.profile ?? {}
    const researchIn = patch?.research ?? {}

    const profile = {
      who: has(profileIn, 'who') ? cleanText(profileIn.who, 200) : current.profile.who,
      audience: has(profileIn, 'audience') ? cleanText(profileIn.audience, 300) : current.profile.audience,
      style: has(profileIn, 'style') ? cleanText(profileIn.style, 300) : current.profile.style,
      platforms: has(profileIn, 'platforms') ? cleanList(profileIn.platforms, { limit: 8, max: 20 }) : current.profile.platforms,
      redLines: has(profileIn, 'redLines') ? cleanList(profileIn.redLines, { limit: 20, max: 60 }) : current.profile.redLines,
    }

    const terms = Math.round(Number(researchIn.maxTerms))
    const maxTerms = has(researchIn, 'maxTerms')
      ? Math.min(3, Math.max(1, Number.isFinite(terms) ? terms : 2))
      : current.research.maxTerms
    const sources = has(researchIn, 'sources')
      ? cleanList(researchIn.sources, { limit: 8, max: 20 })
        .map((name) => name.toLowerCase())
        .filter((name) => SEARCHABLE.includes(name))
      : current.research.sources
    if (sources.length === 0) return fail('至少选一个搜索源，不确定就选「全网」')

    const record = {
      ...current,
      id: SETTINGS_ID,
      profile,
      research: {
        autoDefault: has(researchIn, 'autoDefault') ? researchIn.autoDefault === true : current.research.autoDefault,
        maxTerms,
        sources,
      },
    }
    await store.put('settings', record)
    return { ok: true, settings: record }
  }

  /**
   * 记录旧数据迁移完成的时间。
   * @param {string} at - ISO 时间。
   */
  async function markMigrated(at) {
    await store.put('settings', { ...get(), id: SETTINGS_ID, migratedAt: at })
  }

  return { get, save, markMigrated }
}
```

- [ ] **Step 4: 实现 `lib/lessons.js`**

```js
/**
 * 经验库：复盘时沉淀下来的「有效」和「避免」两类经验。
 *
 * 经验会被带进之后的研究和写作提示词里，所以要求写成一条能照着做的话。
 *
 * @module dsh-vyra-media-studio/lib/lessons
 */

import { cleanText, fail } from './outcome.js'

/** 经验的两种类型。 */
export const LESSON_KINDS = ['keep', 'avoid']

/**
 * 创建经验服务。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createLessonService(store) {
  /**
   * 列出经验，最新的在前。
   * @param {{ kind?: string }} [filter] - 只看某一类。
   * @returns {object[]}
   */
  function list({ kind } = {}) {
    return store.rows('lessons')
      .filter((row) => !kind || row.kind === kind)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /**
   * 新增一条经验；原文完全相同的不会重复保存。
   * @param {{ text: string, kind?: string, fromWorkId?: string | null, legacyRef?: string }} input
   * @returns {Promise<{ ok: true, item: object, duplicate?: boolean } | { ok: false, errors: string[] }>}
   */
  async function add({ text, kind = 'keep', fromWorkId = null, legacyRef } = {}) {
    const value = cleanText(text, 400)
    if (value.length < 4) return fail('经验写清楚一点，至少 4 个字')
    if (value.length > 200) return fail('经验控制在 200 字以内，写成一条能照着做的话')
    if (!LESSON_KINDS.includes(kind)) return fail('经验类型只能是「有效」或「避免」')
    const duplicate = list().find((row) => row.text === value)
    if (duplicate) return { ok: true, item: duplicate, duplicate: true }
    const record = { id: store.newId(), text: value, kind, fromWorkId: fromWorkId || null, createdAt: store.now() }
    if (legacyRef) record.legacyRef = legacyRef
    await store.put('lessons', record)
    return { ok: true, item: record }
  }

  /**
   * 删除一条经验。
   * @param {string} id
   */
  async function remove(id) {
    if (!store.get('lessons', id)) return fail('这条经验不存在，可能已经删过了')
    await store.remove('lessons', id)
    return { ok: true }
  }

  /**
   * 最近的几条经验，用来拼提示词。
   * @param {number} [limit]
   * @returns {object[]}
   */
  function recent(limit = 8) {
    return list().slice(0, limit)
  }

  return { list, add, remove, recent }
}
```

- [ ] **Step 5: 运行测试，确认通过**

Run: `node --test test/lite-settings-lessons.test.mjs`
Expected: PASS（6 个用例）

- [ ] **Step 6: Commit**

```powershell
git add lib/settings.js lib/lessons.js test/lite-settings-lessons.test.mjs
git commit -m "feat(media-studio): 新增设置与经验服务"
```

---

### Task 4: 灵感服务

**Files:**
- Create: `lib/inspirations.js`
- Test: `test/lite-inspirations.test.mjs`

**Interfaces:**
- Consumes: `fail`、`cleanText`、`cleanList`（Task 1）；`rankRelated`（Task 2）
- Produces:
  - `normalizeTags(value): string[]`（去掉开头的 `#`，去重，最多 8 个，每个最多 20 字）
  - `createInspirationService(store)` → `{ get(id), list({ q?, tag? }?), tags(): Array<{ tag, count }>, add({ text, link?, tags?, legacyRef? }), update(id, { text?, link?, tags? }), remove(id), linkWork(id, workId | null), related(id, limit = 5) }`

- [ ] **Step 1: 写失败的测试**

`test/lite-inspirations.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService, normalizeTags } from '../lib/inspirations.js'
import { freshStore } from './helpers/studio-harness.mjs'

test('normalizeTags · 去掉 # 并去重', () => {
  assert.deepEqual(normalizeTags('#AI, 小红书,#AI, ai'), ['AI', '小红书', 'ai'])
  assert.deepEqual(normalizeTags(['##效率', '', null]), ['效率'])
})

test('inspirations · 新增时规整内容，空内容被拒绝', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const empty = await ideas.add({ text: '   ' })
  assert.equal(empty.ok, false)
  assert.match(empty.errors[0], /灵感/u)

  const added = await ideas.add({ text: '  用 AI 写小红书标题  ', tags: '#AI, 小红书', link: ' https://a.com/x ' })
  assert.equal(added.ok, true)
  assert.equal(added.item.text, '用 AI 写小红书标题')
  assert.deepEqual(added.item.tags, ['AI', '小红书'])
  assert.equal(added.item.link, 'https://a.com/x')
  assert.equal(added.item.workId, null)
  await close()
})

test('inspirations · 超过 2000 字被拒绝', async () => {
  const { store, close } = await freshStore()
  const answer = await createInspirationService(store).add({ text: '一'.repeat(2001) })
  assert.equal(answer.ok, false)
  await close()
})

test('inspirations · 按关键词和标签筛选，并统计标签', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  await ideas.add({ text: '小红书封面怎么做', tags: ['小红书'] })
  await ideas.add({ text: '公众号排版技巧', tags: ['公众号'] })
  await ideas.add({ text: '小红书标题公式', tags: ['小红书', '标题'] })
  assert.equal(ideas.list().length, 3)
  assert.equal(ideas.list({ q: '排版' }).length, 1)
  assert.equal(ideas.list({ tag: '小红书' }).length, 2)
  assert.equal(ideas.list({ q: '标题', tag: '小红书' }).length, 1)
  assert.deepEqual(ideas.tags()[0], { tag: '小红书', count: 2 })
  await close()
})

test('inspirations · 修改字段，空内容被拒绝', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const added = await ideas.add({ text: '原来的想法' })
  assert.equal((await ideas.update(added.item.id, { text: ' ' })).ok, false)
  const changed = await ideas.update(added.item.id, { text: '新的想法', tags: '#改过' })
  assert.equal(changed.ok, true)
  assert.equal(changed.item.text, '新的想法')
  assert.deepEqual(changed.item.tags, ['改过'])
  assert.equal((await ideas.update('nope', { text: 'x' })).ok, false)
  await close()
})

test('inspirations · 相关灵感排除自己', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const me = await ideas.add({ text: '小红书标题怎么写更吸引人' })
  await ideas.add({ text: '小红书标题的五个公式' })
  await ideas.add({ text: '周末爬山装备清单' })
  const related = ideas.related(me.item.id)
  assert.equal(related.ok, true)
  assert.equal(related.items.length, 1)
  assert.equal(related.items[0].text, '小红书标题的五个公式')
  assert.equal(ideas.related('nope').ok, false)
  await close()
})

test('inspirations · 关联作品与删除', async () => {
  const { store, close } = await freshStore()
  const ideas = createInspirationService(store)
  const added = await ideas.add({ text: '要转成作品的想法' })
  assert.equal((await ideas.linkWork(added.item.id, 'w1')).item.workId, 'w1')
  assert.equal((await ideas.linkWork(added.item.id, null)).item.workId, null)
  assert.equal((await ideas.linkWork('nope', 'w1')).ok, false)
  assert.equal((await ideas.remove(added.item.id)).ok, true)
  assert.equal((await ideas.remove(added.item.id)).ok, false)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-inspirations.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/inspirations.js`**

```js
/**
 * 灵感：一句话就够，链接和标签都可选。
 *
 * @module dsh-vyra-media-studio/lib/inspirations
 */

import { rankRelated } from './keywords.js'
import { cleanList, cleanText, fail } from './outcome.js'

/** 一条灵感最多多少字。 */
const MAX_TEXT = 2000

const TOO_LONG = '灵感太长了，2000 字以内；长内容可以先记要点，正文放到作品里写'

/**
 * 规整标签：去掉开头的 #，去重，最多 8 个。
 * @param {unknown} value - 逗号分隔的字符串或数组。
 * @returns {string[]}
 */
export function normalizeTags(value) {
  const stripped = cleanList(value, { limit: 16, max: 30 })
    .map((tag) => tag.replace(/^#+/u, '').trim().slice(0, 20))
    .filter(Boolean)
  return [...new Set(stripped)].slice(0, 8)
}

/** 一条灵感用于比较相关度的文字。 */
const textOf = (row) => `${row.text} ${row.tags.join(' ')}`

/**
 * 创建灵感服务。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createInspirationService(store) {
  /** 读取一条灵感。 */
  const get = (id) => store.get('inspirations', id)

  /** 所有灵感，最新的在前。 */
  const sorted = () => store.rows('inspirations').sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  /**
   * 按关键词或标签筛选灵感。
   * @param {{ q?: string, tag?: string }} [filter]
   * @returns {object[]}
   */
  function list({ q, tag } = {}) {
    const needle = String(q ?? '').trim().toLowerCase()
    const wanted = String(tag ?? '').trim()
    return sorted().filter((row) => (!wanted || row.tags.includes(wanted))
      && (!needle || row.text.toLowerCase().includes(needle)
        || row.tags.some((entry) => entry.toLowerCase().includes(needle))))
  }

  /**
   * 所有标签及使用次数，次数多的在前。
   * @returns {Array<{ tag: string, count: number }>}
   */
  function tags() {
    const counts = new Map()
    for (const row of store.rows('inspirations')) {
      for (const tag of row.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  }

  /**
   * 记下一条灵感。
   * @param {{ text: string, link?: string, tags?: unknown, legacyRef?: string }} input
   */
  async function add({ text, link, tags: rawTags, legacyRef } = {}) {
    const value = String(text ?? '').trim()
    if (!value) return fail('先写一句灵感')
    if (value.length > MAX_TEXT) return fail(TOO_LONG)
    const at = store.now()
    const record = {
      id: store.newId(),
      text: value,
      link: cleanText(link, 1000),
      tags: normalizeTags(rawTags),
      workId: null,
      createdAt: at,
      updatedAt: at,
    }
    if (legacyRef) record.legacyRef = legacyRef
    await store.put('inspirations', record)
    return { ok: true, item: record }
  }

  /**
   * 修改灵感的内容、链接或标签。
   * @param {string} id
   * @param {{ text?: string, link?: string, tags?: unknown }} patch
   */
  async function update(id, patch = {}) {
    const existing = get(id)
    if (!existing) return fail('这条灵感不存在，可能已经删过了')
    const next = { ...existing, updatedAt: store.now() }
    if (patch.text !== undefined) {
      const value = String(patch.text ?? '').trim()
      if (!value) return fail('灵感不能为空')
      if (value.length > MAX_TEXT) return fail(TOO_LONG)
      next.text = value
    }
    if (patch.link !== undefined) next.link = cleanText(patch.link, 1000)
    if (patch.tags !== undefined) next.tags = normalizeTags(patch.tags)
    await store.put('inspirations', next)
    return { ok: true, item: next }
  }

  /**
   * 删除灵感；已经转成的作品不受影响。
   * @param {string} id
   */
  async function remove(id) {
    if (!get(id)) return fail('这条灵感不存在，可能已经删过了')
    await store.remove('inspirations', id)
    return { ok: true }
  }

  /**
   * 记录灵感转成了哪篇作品。
   * @param {string} id
   * @param {string | null} workId - 传 `null` 表示解除关联。
   */
  async function linkWork(id, workId) {
    const existing = get(id)
    if (!existing) return fail('这条灵感不存在，可能已经删过了')
    const next = { ...existing, workId: workId ?? null, updatedAt: store.now() }
    await store.put('inspirations', next)
    return { ok: true, item: next }
  }

  /**
   * 和某条灵感相关的其他灵感。
   * @param {string} id
   * @param {number} [limit]
   */
  function related(id, limit = 5) {
    const me = get(id)
    if (!me) return fail('这条灵感不存在，可能已经删过了')
    const others = sorted().filter((row) => row.id !== id)
    const items = rankRelated(textOf(me), others, textOf, { limit })
      .map(({ item, score }) => ({ ...item, score: Math.round(score * 100) / 100 }))
    return { ok: true, items }
  }

  return { get, list, tags, add, update, remove, linkWork, related }
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-inspirations.test.mjs`
Expected: PASS（7 个用例）

- [ ] **Step 5: Commit**

```powershell
git add lib/inspirations.js test/lite-inspirations.test.mjs
git commit -m "feat(media-studio): 新增灵感服务"
```

---

### Task 5: 作品服务

**Files:**
- Create: `lib/works.js`
- Test: `test/lite-works.test.mjs`

**Interfaces:**
- Consumes: `createInspirationService`（Task 4）；`emptyPlan`、`emptyResearch`（Task 1）；`fail`、`cleanText`、`cleanList`
- Produces:
  - `WORK_STAGES: string[]`、`METRIC_LABELS: Record<string, string>`
  - `hostOf(url: string): string`
  - `normalizeMetrics(input): { ok: true, metrics } | { ok: false, field }`
  - `mergePlan(base, patch): Plan`
  - `createWorkService(store, { inspirations })` → `{ get, list({ stage?, q? }?), create({ topic, title?, inspirationId?, legacyRef? }), fromInspiration(inspirationId), update(id, { topic?, title?, body?, plan?, stage? }), replaceBody(id, body, { title? }?), undoBody(id), addReference(id, { url?, title?, note? }), removeReference(id, refId), setDeskTag(id, tag), setResearch(id, patch), finishResearch(id, { references, plan?, summary?, terms?, notices?, error? }), saveReview(id, input), remove(id) }`
  - 所有写操作返回 `{ ok: true, item }` 或 `Fail`；`addReference` 额外返回 `reference`

- [ ] **Step 1: 写失败的测试**

`test/lite-works.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService } from '../lib/inspirations.js'
import { createWorkService, hostOf, mergePlan, normalizeMetrics } from '../lib/works.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 一个带灵感服务和作品服务的环境。 */
async function setup() {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  return { store, inspirations, works, close }
}

test('hostOf · 取域名，坏链接返回空串', () => {
  assert.equal(hostOf('https://www.zhihu.com/question/1'), 'zhihu.com')
  assert.equal(hostOf('不是链接'), '')
})

test('normalizeMetrics · 丢掉空值，拒绝负数和非数字', () => {
  assert.deepEqual(normalizeMetrics({ views: '120', likes: '', saves: null }), { ok: true, metrics: { views: 120 } })
  assert.deepEqual(normalizeMetrics({ likes: -1 }), { ok: false, field: 'likes' })
  assert.deepEqual(normalizeMetrics({ views: 'abc' }), { ok: false, field: 'views' })
  assert.deepEqual(normalizeMetrics(undefined), { ok: true, metrics: {} })
})

test('mergePlan · 只替换给出的字段', () => {
  const merged = mergePlan({ angles: ['a'], outline: ['o'], titles: [], hooks: [] }, { titles: ['t1', ' ', 't1'] })
  assert.deepEqual(merged, { angles: ['a'], outline: ['o'], titles: ['t1'], hooks: [] })
})

test('works · 空主题被拒绝；带灵感创建时回写灵感', async () => {
  const { inspirations, works, close } = await setup()
  assert.equal((await works.create({ topic: ' ' })).ok, false)
  const idea = await inspirations.add({ text: '灵感 A' })
  const created = await works.create({ topic: '灵感 A', inspirationId: idea.item.id })
  assert.equal(created.ok, true)
  assert.equal(created.item.stage, 'idea')
  assert.equal(inspirations.get(idea.item.id).workId, created.item.id)
  await close()
})

test('works · fromInspiration 幂等，并把灵感链接放进参考库', async () => {
  const { inspirations, works, close } = await setup()
  const idea = await inspirations.add({ text: '研究这个', link: 'https://example.com/a' })
  const first = await works.fromInspiration(idea.item.id)
  assert.equal(first.ok, true)
  assert.equal(first.item.topic, '研究这个')
  assert.equal(first.item.references.length, 1)
  assert.equal(first.item.references[0].origin, 'manual')
  assert.equal(first.item.references[0].source, 'example.com')
  const second = await works.fromInspiration(idea.item.id)
  assert.equal(second.existed, true)
  assert.equal(second.item.id, first.item.id)
  assert.equal((await works.fromInspiration('nope')).ok, false)
  await close()
})

test('works · update 校验阶段，写正文自动进入写作中，显式阶段优先', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.update(item.id, { stage: 'shipped' })).ok, false)
  assert.equal((await works.update(item.id, { topic: '' })).ok, false)
  const drafted = await works.update(item.id, { body: '第一段', plan: { outline: ['开头', '中间'] } })
  assert.equal(drafted.item.stage, 'drafting')
  assert.deepEqual(drafted.item.plan.outline, ['开头', '中间'])
  const published = await works.update(item.id, { stage: 'published' })
  assert.equal(published.item.stage, 'published')
  assert.equal((await works.update('nope', { title: 'x' })).ok, false)
  await close()
})

test('works · replaceBody 留备份，undoBody 来回切换', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.undoBody(item.id)).ok, false)
  await works.update(item.id, { body: '我写的' })
  const replaced = await works.replaceBody(item.id, 'AI 写的', { title: '新标题' })
  assert.equal(replaced.item.body, 'AI 写的')
  assert.equal(replaced.item.bodyBackup, '我写的')
  assert.equal(replaced.item.title, '新标题')
  const undone = await works.undoBody(item.id)
  assert.equal(undone.item.body, '我写的')
  assert.equal(undone.item.bodyBackup, 'AI 写的')
  await close()
})

test('works · 参考的增删', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  assert.equal((await works.addReference(item.id, {})).ok, false)
  const added = await works.addReference(item.id, { url: 'https://b.com/p', note: '想学它的开头' })
  assert.equal(added.ok, true)
  assert.equal(added.reference.title, 'https://b.com/p')
  assert.equal(added.reference.excerpt, '想学它的开头')
  assert.equal((await works.addReference(item.id, { url: 'https://b.com/p' })).ok, false)
  assert.equal((await works.removeReference(item.id, 'nope')).ok, false)
  const removed = await works.removeReference(item.id, added.reference.id)
  assert.equal(removed.item.references.length, 0)
  await close()
})

test('works · saveReview 标记已发布，只传总结时保留原数据', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  const bad = await works.saveReview(item.id, { metrics: { views: -3 } })
  assert.equal(bad.ok, false)
  assert.match(bad.errors[0], /阅读/u)
  const saved = await works.saveReview(item.id, { url: 'https://x.com/1', platform: '小红书', metrics: { views: '900', likes: '' } })
  assert.equal(saved.item.stage, 'published')
  assert.deepEqual(saved.item.review.metrics, { views: 900 })
  assert.ok(saved.item.review.publishedAt)
  const summarized = await works.saveReview(item.id, { summary: '开头太慢' })
  assert.deepEqual(summarized.item.review.metrics, { views: 900 })
  assert.equal(summarized.item.review.platform, '小红书')
  assert.equal(summarized.item.review.summary, '开头太慢')
  await close()
})

test('works · finishResearch 成功写入思路，失败保留旧思路', async () => {
  const { works, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  const reference = { id: 'r1', origin: 'search', title: '参考', url: '', source: '', excerpt: '', takeaway: '', highlight: '' }
  const done = await works.finishResearch(item.id, {
    references: [reference], plan: { outline: ['一', '二'] }, summary: '总结', terms: ['词'], notices: ['说明'],
  })
  assert.equal(done.item.research.status, 'done')
  assert.equal(done.item.research.summary, '总结')
  assert.deepEqual(done.item.plan.outline, ['一', '二'])
  assert.equal(done.item.stage, 'researched')

  const failed = await works.finishResearch(item.id, { references: [], error: '模型没答' })
  assert.equal(failed.item.research.status, 'failed')
  assert.equal(failed.item.research.error, '模型没答')
  assert.deepEqual(failed.item.plan.outline, ['一', '二'])
  assert.equal(failed.item.research.summary, '总结')
  await close()
})

test('works · 删除作品时解除灵感关联', async () => {
  const { inspirations, works, close } = await setup()
  const idea = await inspirations.add({ text: '灵感' })
  const created = await works.fromInspiration(idea.item.id)
  assert.equal((await works.remove(created.item.id)).ok, true)
  assert.equal(inspirations.get(idea.item.id).workId, null)
  assert.equal((await works.remove(created.item.id)).ok, false)
  await close()
})

test('works · list 按阶段和关键词筛选', async () => {
  const { works, close } = await setup()
  await works.create({ topic: '小红书标题' })
  const second = await works.create({ topic: '公众号排版' })
  await works.update(second.item.id, { stage: 'drafting' })
  assert.equal(works.list().length, 2)
  assert.equal(works.list({ stage: 'drafting' }).length, 1)
  assert.equal(works.list({ q: '标题' }).length, 1)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-works.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/works.js`**

```js
/**
 * 作品：一篇内容从研究到复盘的全部东西都在这一条记录里。
 *
 * 阶段可以自由切换，不做逐级限制；AI 覆盖正文之前，旧正文会存进 `bodyBackup`，
 * 所以每一次 AI 修改都能撤销。
 *
 * @module dsh-vyra-media-studio/lib/works
 */

import { emptyPlan, emptyResearch } from './domain.js'
import { cleanList, cleanText, fail } from './outcome.js'

/** 作品的四个阶段。 */
export const WORK_STAGES = ['idea', 'researched', 'drafting', 'published']

/** 复盘数据项的中文名。 */
export const METRIC_LABELS = { views: '阅读/播放', likes: '点赞', saves: '收藏', comments: '评论', shares: '转发' }

/** 写作思路的四个字段。 */
const PLAN_KEYS = ['angles', 'outline', 'titles', 'hooks']

/**
 * 从链接里取出域名。
 * @param {string} url
 * @returns {string} 去掉 `www.` 的域名；不是合法链接时返回空串。
 */
export function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./u, '')
  } catch {
    return ''
  }
}

/**
 * 规整复盘数据：空值丢掉，其余必须是非负数，四舍五入成整数。
 * @param {Record<string, unknown> | undefined} input
 * @returns {{ ok: true, metrics: Record<string, number> } | { ok: false, field: string }}
 */
export function normalizeMetrics(input) {
  const metrics = {}
  for (const key of Object.keys(METRIC_LABELS)) {
    const raw = input?.[key]
    if (raw === undefined || raw === null || String(raw).trim() === '') continue
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) return { ok: false, field: key }
    metrics[key] = Math.round(value)
  }
  return { ok: true, metrics }
}

/**
 * 合并写作思路：只替换补丁里给出的字段。
 * @param {object} base - 原来的思路。
 * @param {object} [patch] - 要替换的字段，值是字符串数组。
 * @returns {{ angles: string[], outline: string[], titles: string[], hooks: string[] }}
 */
export function mergePlan(base, patch) {
  const out = { ...emptyPlan(), ...(base ?? {}) }
  for (const key of PLAN_KEYS) {
    if (patch && Object.hasOwn(patch, key)) out[key] = cleanList(patch[key], { limit: 12, max: 300 })
  }
  return out
}

/** 正文非空且还在前两个阶段时，自动进入「写作中」。 */
function advanceForBody(work) {
  if (work.body.trim() && (work.stage === 'idea' || work.stage === 'researched')) return { ...work, stage: 'drafting' }
  return work
}

/**
 * 创建作品服务。
 * @param {object} store - `openStore` 返回的 store。
 * @param {{ inspirations: object }} deps - 灵感服务，用来维护双向关联。
 */
export function createWorkService(store, { inspirations }) {
  /** 读取一篇作品。 */
  const get = (id) => store.get('works', id)

  /** 写入并刷新 `updatedAt`。 */
  async function save(record) {
    const next = { ...record, updatedAt: store.now() }
    await store.put('works', next)
    return next
  }

  /**
   * 按阶段和关键词列出作品，最近更新的在前。
   * @param {{ stage?: string, q?: string }} [filter]
   */
  function list({ stage, q } = {}) {
    const needle = String(q ?? '').trim().toLowerCase()
    return store.rows('works')
      .filter((work) => (!stage || work.stage === stage)
        && (!needle || `${work.topic} ${work.title}`.toLowerCase().includes(needle)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /**
   * 新建作品。
   * @param {{ topic: string, title?: string, inspirationId?: string | null, legacyRef?: string }} input
   */
  async function create({ topic, title, inspirationId = null, legacyRef } = {}) {
    const value = cleanText(topic, 2000)
    if (!value) return fail('先写一句想写什么')
    const at = store.now()
    const record = {
      id: store.newId(),
      inspirationId: inspirationId || null,
      topic: value,
      title: cleanText(title, 120),
      stage: 'idea',
      research: emptyResearch(),
      references: [],
      plan: emptyPlan(),
      body: '',
      bodyBackup: '',
      deskTag: null,
      review: null,
      createdAt: at,
      updatedAt: at,
    }
    if (legacyRef) record.legacyRef = legacyRef
    await store.put('works', record)
    if (record.inspirationId && inspirations.get(record.inspirationId)) {
      await inspirations.linkWork(record.inspirationId, record.id)
    }
    return { ok: true, item: record }
  }

  /**
   * 把灵感转成作品；已经转过的直接返回原作品。
   * @param {string} inspirationId
   */
  async function fromInspiration(inspirationId) {
    const source = inspirations.get(inspirationId)
    if (!source) return fail('这条灵感不存在，可能已经删过了')
    const existing = source.workId ? get(source.workId) : undefined
    if (existing) return { ok: true, item: existing, existed: true }
    const created = await create({ topic: source.text, inspirationId })
    if (!created.ok || !source.link) return created
    const withLink = await addReference(created.item.id, { url: source.link })
    return withLink.ok ? { ok: true, item: withLink.item } : created
  }

  /**
   * 修改主题、标题、正文、思路或阶段。
   * @param {string} id
   * @param {{ topic?: string, title?: string, body?: string, plan?: object, stage?: string }} patch
   */
  async function update(id, patch = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    let next = { ...existing }
    if (patch.topic !== undefined) {
      const value = cleanText(patch.topic, 2000)
      if (!value) return fail('研究主题不能为空')
      next.topic = value
    }
    if (patch.title !== undefined) next.title = cleanText(patch.title, 120)
    if (patch.body !== undefined) next.body = String(patch.body ?? '')
    if (patch.plan !== undefined) next.plan = mergePlan(existing.plan, patch.plan)
    if (patch.stage !== undefined) {
      if (!WORK_STAGES.includes(patch.stage)) return fail('阶段只能是 待研究、已研究、写作中、已发布 之一')
      next.stage = patch.stage
    } else {
      next = advanceForBody(next)
    }
    return { ok: true, item: await save(next) }
  }

  /**
   * 用新正文替换旧正文，旧正文进入备份。
   * @param {string} id
   * @param {string} body
   * @param {{ title?: string }} [options] - 给了标题就一起替换。
   */
  async function replaceBody(id, body, { title = '' } = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const next = advanceForBody({
      ...existing,
      bodyBackup: existing.body,
      body: String(body ?? ''),
      title: title ? cleanText(title, 120) : existing.title,
    })
    return { ok: true, item: await save(next) }
  }

  /**
   * 在当前正文和备份之间切换。
   * @param {string} id
   */
  async function undoBody(id) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    if (!existing.bodyBackup) return fail('还没有可以回去的版本，AI 改过一次之后才能撤销')
    return { ok: true, item: await save({ ...existing, body: existing.bodyBackup, bodyBackup: existing.body }) }
  }

  /**
   * 手动加一条参考。
   * @param {string} id
   * @param {{ url?: string, title?: string, note?: string }} input
   */
  async function addReference(id, { url, title, note } = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const link = cleanText(url, 1000)
    const name = cleanText(title, 200) || link
    if (!name) return fail('参考至少要有链接或标题')
    if (link && existing.references.some((entry) => entry.url === link)) return fail('这条链接已经在参考库里了')
    const reference = {
      id: store.newId(),
      origin: 'manual',
      title: name,
      url: link,
      source: hostOf(link),
      excerpt: cleanText(note, 2000),
      takeaway: '',
      highlight: '',
    }
    const item = await save({ ...existing, references: [reference, ...existing.references] })
    return { ok: true, item, reference }
  }

  /**
   * 从参考库移除一条。
   * @param {string} id
   * @param {string} refId
   */
  async function removeReference(id, refId) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    if (!existing.references.some((entry) => entry.id === refId)) return fail('这条参考不存在，可能已经移除了')
    return { ok: true, item: await save({ ...existing, references: existing.references.filter((entry) => entry.id !== refId) }) }
  }

  /**
   * 记录交给自媒体工作台时用的回链标签。
   * @param {string} id
   * @param {string} tag
   */
  async function setDeskTag(id, tag) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    return { ok: true, item: await save({ ...existing, deskTag: tag }) }
  }

  /**
   * 局部更新研究状态（研究进行中使用）。
   * @param {string} id
   * @param {object} patch - `research` 里要改的字段。
   */
  async function setResearch(id, patch) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    return { ok: true, item: await save({ ...existing, research: { ...existing.research, ...patch } }) }
  }

  /**
   * 研究结束时落库。
   *
   * 成功时写入思路和总结，阶段从「待研究」推进到「已研究」；失败时只更新参考和说明，
   * 保留上一次成功的思路，用户不会因为一次失败丢掉已有内容。
   *
   * @param {string} id
   * @param {{ references: object[], plan?: object, summary?: string, terms?: string[], notices?: string[], error?: string }} result
   */
  async function finishResearch(id, { references, plan, summary = '', terms = [], notices = [], error = '' }) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const research = {
      ...existing.research,
      status: error ? 'failed' : 'done',
      step: '',
      error,
      terms,
      notices,
      finishedAt: store.now(),
    }
    const next = { ...existing, references, research }
    if (!error) {
      research.summary = summary
      next.plan = mergePlan(emptyPlan(), plan)
      if (existing.stage === 'idea') next.stage = 'researched'
    }
    return { ok: true, item: await save(next) }
  }

  /**
   * 保存复盘信息，并把作品标为已发布；没给的字段保持原值。
   * @param {string} id
   * @param {{ url?: string, platform?: string, publishedAt?: string, metrics?: object, notes?: string, summary?: string }} input
   */
  async function saveReview(id, input = {}) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    const previous = existing.review ?? {}
    const checked = normalizeMetrics(input.metrics === undefined ? previous.metrics : input.metrics)
    if (!checked.ok) return fail(`${METRIC_LABELS[checked.field]}要填不小于 0 的数字`)
    const pick = (key, max) => (input[key] === undefined ? (previous[key] ?? '') : cleanText(input[key], max))
    const review = {
      url: pick('url', 1000),
      platform: pick('platform', 40),
      publishedAt: typeof input.publishedAt === 'string' && input.publishedAt
        ? input.publishedAt
        : (previous.publishedAt ?? store.now()),
      metrics: checked.metrics,
      notes: input.notes === undefined ? (previous.notes ?? '') : String(input.notes ?? '').slice(0, 4000),
      summary: input.summary === undefined ? (previous.summary ?? '') : String(input.summary ?? '').slice(0, 1200),
    }
    return { ok: true, item: await save({ ...existing, review, stage: 'published' }) }
  }

  /**
   * 删除作品，并解除来源灵感上的关联。
   * @param {string} id
   */
  async function remove(id) {
    const existing = get(id)
    if (!existing) return fail('作品不存在，可能已经删过了')
    await store.remove('works', id)
    const source = existing.inspirationId ? inspirations.get(existing.inspirationId) : undefined
    if (source?.workId === id) await inspirations.linkWork(source.id, null)
    return { ok: true }
  }

  return {
    get,
    list,
    create,
    fromInspiration,
    update,
    replaceBody,
    undoBody,
    addReference,
    removeReference,
    setDeskTag,
    setResearch,
    finishResearch,
    saveReview,
    remove,
  }
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-works.test.mjs`
Expected: PASS（12 个用例）

- [ ] **Step 5: Commit**

```powershell
git add lib/works.js test/lite-works.test.mjs
git commit -m "feat(media-studio): 新增作品服务"
```

---

### Task 6: 历史收集与提示词

**Files:**
- Create: `lib/history.js`
- Create: `lib/prompts.js`
- Test: `test/lite-prompts.test.mjs`

**Interfaces:**
- Consumes: `rankRelated`（Task 2）；`extractJson`（`lib/research.js` 现有导出）
- Produces:
  - `historyFor(store, topic, { excludeWorkId?, excludeInspirationId?, limit = 3 }?)` → `{ works: Array<{ id, topic, title, stage, summary, metrics, score }>, inspirations: Array<{ id, text, score }>, lessons: Array<{ text, kind }> }`
  - `profileLines(profile): string[]`、`lessonLines(lessons): string[]`、`historyLines(history): string[]`
  - `researchMessages({ topic, profile, references, history })` → `{ system, user }`
  - `parseResearch(text, referenceCount)` → `{ ok: true, summary, plan, notes: Array<{ index, takeaway, highlight }> } | { ok: false, reason }`
  - `draftMessages({ work, profile, lessons })`、`reviseMessages({ work, instruction, profile })`、`reviewMessages({ work, profile, lessons })` → `{ system, user }`
  - `parseReview(text)` → `{ ok: true, summary, keep: string[], avoid: string[] } | { ok: false, reason }`
  - `cleanBody(text): string`、`titleOf(body): string`

- [ ] **Step 1: 写失败的测试**

`test/lite-prompts.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { historyFor } from '../lib/history.js'
import {
  cleanBody, draftMessages, parseResearch, parseReview, researchMessages, reviewMessages, titleOf,
} from '../lib/prompts.js'
import { createInspirationService } from '../lib/inspirations.js'
import { createLessonService } from '../lib/lessons.js'
import { createWorkService } from '../lib/works.js'
import { emptyPlan, emptyResearch } from '../lib/domain.js'
import { freshStore } from './helpers/studio-harness.mjs'

test('historyFor · 找相关作品和灵感，排除自己，带上最近的经验', async () => {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const lessons = createLessonService(store)
  const me = await works.create({ topic: '小红书标题怎么写' })
  const old = await works.create({ topic: '小红书标题的五个公式' })
  await works.saveReview(old.item.id, { summary: '数字标题点击高' })
  await works.create({ topic: '周末爬山' })
  await inspirations.add({ text: '小红书标题要带痛点' })
  await lessons.add({ text: '开头三秒给结论' })

  const history = historyFor(store, '小红书标题怎么写', { excludeWorkId: me.item.id })
  assert.deepEqual(history.works.map((entry) => entry.topic), ['小红书标题的五个公式'])
  assert.equal(history.works[0].summary, '数字标题点击高')
  assert.equal(history.inspirations.length, 1)
  assert.deepEqual(history.lessons, [{ text: '开头三秒给结论', kind: 'keep' }])
  await close()
})

test('researchMessages · 包含主题、设定、编号参考、历史和经验', () => {
  const { system, user } = researchMessages({
    topic: '用 AI 写周报',
    profile: { who: '产品经理', redLines: ['不夸大'] },
    references: [{ title: '周报模板', source: 'zhihu', origin: 'search', excerpt: '三段式' }],
    history: { works: [{ title: '旧文', topic: '旧文', summary: '反响一般' }], inspirations: [], lessons: [{ text: '多举例', kind: 'keep' }] },
  })
  assert.match(system, /只输出 JSON/u)
  assert.match(user, /灵感：用 AI 写周报/u)
  assert.match(user, /我是谁：产品经理/u)
  assert.match(user, /0\. \[zhihu\] 周报模板/u)
  assert.match(user, /旧文/u)
  assert.match(user, /有效：多举例/u)
  assert.match(researchMessages({ topic: 'x', references: [] }).user, /没有搜到/u)
})

test('parseResearch · 读出思路，丢掉越界的参考编号', () => {
  const text = '```json\n{"summary":"大家都在讲模板","references":[{"i":0,"takeaway":"给模板","highlight":"清单体"},{"i":5,"takeaway":"越界"}],"angles":["反模板"],"outline":["痛点","方法"],"titles":["别再写流水账"],"hooks":["你的周报没人看"]}\n```'
  const parsed = parseResearch(text, 1)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.summary, '大家都在讲模板')
  assert.deepEqual(parsed.plan.outline, ['痛点', '方法'])
  assert.deepEqual(parsed.notes, [{ index: 0, takeaway: '给模板', highlight: '清单体' }])
})

test('parseResearch · 格式不对或没有内容时说明原因', () => {
  assert.equal(parseResearch('我不知道', 0).ok, false)
  const empty = parseResearch('{"summary":"","angles":[],"outline":[]}', 0)
  assert.equal(empty.ok, false)
  assert.match(empty.reason, /重新研究/u)
})

test('draftMessages · 带上大纲、参考要点和经验', () => {
  const work = {
    topic: '周报', title: '', research: { ...emptyResearch(), summary: '总结' },
    plan: { ...emptyPlan(), outline: ['开头', '结尾'], hooks: ['你的周报没人看'] },
    references: [{ title: '参考', takeaway: '给模板', highlight: '' }],
  }
  const { system, user } = draftMessages({ work, profile: {}, lessons: [{ text: '多举例', kind: 'keep' }] })
  assert.match(system, /Markdown/u)
  assert.match(user, /1\. 开头/u)
  assert.match(user, /参考：给模板/u)
  assert.match(user, /有效：多举例/u)
})

test('reviewMessages 与 parseReview · 没数据时如实说明，解析经验', () => {
  const work = { topic: '周报', title: '', body: '正文', review: { platform: '', metrics: {}, notes: '' } }
  assert.match(reviewMessages({ work, profile: {}, lessons: [] }).user, /没有填数据/u)
  const parsed = parseReview('{"summary":"标题太平","keep":["用数字"],"avoid":["开头绕"]}')
  assert.deepEqual(parsed, { ok: true, summary: '标题太平', keep: ['用数字'], avoid: ['开头绕'] })
  assert.equal(parseReview('{"keep":[]}').ok, false)
  assert.equal(parseReview('乱码').ok, false)
})

test('cleanBody 与 titleOf · 去掉代码围栏并读出标题', () => {
  assert.equal(cleanBody('```markdown\n# 标题\n\n正文\n```'), '# 标题\n\n正文')
  assert.equal(cleanBody('  正文  '), '正文')
  assert.equal(titleOf('# 我的标题\n\n正文'), '我的标题')
  assert.equal(titleOf('没有标题'), '')
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-prompts.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/history.js`**

```js
/**
 * 为研究和写作收集相关历史：写过的作品、记过的灵感，以及最近的经验。
 *
 * @module dsh-vyra-media-studio/lib/history
 */

import { rankRelated } from './keywords.js'

/** 每次带进提示词的经验条数。 */
const LESSON_LIMIT = 8

/**
 * 收集和主题相关的历史。
 * @param {object} store - `openStore` 返回的 store。
 * @param {string} topic - 当前研究主题。
 * @param {{ excludeWorkId?: string | null, excludeInspirationId?: string | null, limit?: number }} [options]
 * @returns {{ works: object[], inspirations: object[], lessons: Array<{ text: string, kind: string }> }}
 */
export function historyFor(store, topic, { excludeWorkId = null, excludeInspirationId = null, limit = 3 } = {}) {
  const works = store.rows('works').filter((work) => work.id !== excludeWorkId)
  const relatedWorks = rankRelated(topic, works, (work) => `${work.topic} ${work.title}`, { limit })
    .map(({ item, score }) => ({
      id: item.id,
      topic: item.topic,
      title: item.title,
      stage: item.stage,
      summary: item.review?.summary ?? '',
      metrics: item.review?.metrics ?? {},
      score,
    }))

  const ideas = store.rows('inspirations')
    .filter((row) => row.id !== excludeInspirationId && (!excludeWorkId || row.workId !== excludeWorkId))
  const relatedIdeas = rankRelated(topic, ideas, (row) => row.text, { limit })
    .map(({ item, score }) => ({ id: item.id, text: item.text, score }))

  const lessons = store.rows('lessons')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, LESSON_LIMIT)
    .map((row) => ({ text: row.text, kind: row.kind }))

  return { works: relatedWorks, inspirations: relatedIdeas, lessons }
}
```

- [ ] **Step 4: 实现 `lib/prompts.js`**

```js
/**
 * 提示词的构造和模型输出的解析。
 *
 * 全部是纯函数：给定输入就得到固定的提示词，方便测试，也方便以后调整措辞时
 * 一眼看到改了什么。
 *
 * @module dsh-vyra-media-studio/lib/prompts
 */

import { extractJson } from './research.js'

/** 每段提示词末尾统一的语气要求。 */
const VOICE = '用大白话，开头第一句就说人话，别用「在当今」「随着」开头，少用破折号。'

/** 复盘数据项的中文名。 */
const METRIC_NAMES = { views: '阅读/播放', likes: '点赞', saves: '收藏', comments: '评论', shares: '转发' }

/**
 * 把模型给的数组规整成干净的字符串列表。
 * @param {unknown} value
 * @param {number} limit
 * @returns {string[]}
 */
function listOf(value, limit) {
  return (Array.isArray(value) ? value : [])
    .map((entry) => String(entry ?? '').trim())
    .filter(Boolean)
    .slice(0, limit)
    .map((entry) => entry.slice(0, 300))
}

/**
 * 作者设定转成提示词行，没填的项不出现。
 * @param {object} [profile]
 * @returns {string[]}
 */
export function profileLines(profile = {}) {
  const lines = []
  if (profile?.who) lines.push(`我是谁：${profile.who}`)
  if (profile?.audience) lines.push(`写给谁：${profile.audience}`)
  if (profile?.style) lines.push(`风格偏好：${profile.style}`)
  if (profile?.platforms?.length) lines.push(`常发平台：${profile.platforms.join('、')}`)
  if (profile?.redLines?.length) lines.push(`红线（绝对不写）：${profile.redLines.join('；')}`)
  return lines
}

/**
 * 经验转成提示词行。
 * @param {Array<{ text: string, kind: string }>} [lessons]
 * @returns {string[]}
 */
export function lessonLines(lessons = []) {
  return lessons.map((lesson) => `${lesson.kind === 'avoid' ? '避免' : '有效'}：${lesson.text}`)
}

/**
 * 相关历史转成提示词行。
 * @param {{ works?: object[], inspirations?: object[] }} [history]
 * @returns {string[]}
 */
export function historyLines(history = {}) {
  const lines = []
  for (const work of history.works ?? []) {
    lines.push(`- 写过：${work.title || work.topic}${work.summary ? `（复盘：${work.summary.slice(0, 120)}）` : ''}`)
  }
  for (const idea of history.inspirations ?? []) lines.push(`- 记过的相关灵感：${idea.text.slice(0, 80)}`)
  return lines
}

const RESEARCH_SYSTEM = [
  '你是一个帮自媒体作者做选题研究的助手。',
  '根据作者的灵感、参考文章、历史记录和经验，给出能直接动笔的写作思路。',
  '只输出 JSON，不要解释。格式：',
  '{"summary":"三到五句话总结同类内容在讲什么、还缺什么","references":[{"i":0,"takeaway":"这篇的核心观点","highlight":"值得借鉴的写法"}],"angles":["切入角度"],"outline":["第一段写什么"],"titles":["标题"],"hooks":["开头第一句"]}',
  'references 里的 i 是参考编号，从 0 开始；没有参考就给空数组。',
  'angles 给 3 个，outline 给 4 到 7 段，titles 给 5 个，hooks 给 3 个。',
  '角度要避开参考文章已经写烂的说法，优先用作者的经验和真实经历。',
].join('\n')

/**
 * 研究这一步的提示词。
 * @param {{ topic: string, profile?: object, references?: object[], history?: object }} input
 * @returns {{ system: string, user: string }}
 */
export function researchMessages({ topic, profile, references = [], history }) {
  const parts = [`灵感：${topic}`]
  const me = profileLines(profile)
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  if (references.length) {
    const rows = references.map((reference, index) => {
      const excerpt = String(reference.excerpt ?? '').replace(/\s+/gu, ' ').slice(0, 300)
      return `${index}. [${reference.source || reference.origin}] ${reference.title}${excerpt ? `\n   ${excerpt}` : ''}`
    })
    parts.push(`\n参考文章：\n${rows.join('\n')}`)
  } else {
    parts.push('\n参考文章：没有搜到，靠经验和常识给思路。')
  }
  const past = historyLines(history)
  if (past.length) parts.push(`\n历史记录：\n${past.join('\n')}`)
  const lessons = lessonLines(history?.lessons ?? [])
  if (lessons.length) parts.push(`\n作者的经验：\n${lessons.join('\n')}`)
  return { system: RESEARCH_SYSTEM, user: parts.join('\n') }
}

/**
 * 解析研究结果。
 * @param {string} text - 模型原文。
 * @param {number} referenceCount - 传给模型的参考条数，用来丢掉越界编号。
 */
export function parseResearch(text, referenceCount) {
  const parsed = extractJson(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: '模型没按格式回答，参考已保存，可以点「重新研究」再试' }
  }
  const plan = {
    angles: listOf(parsed.angles, 6),
    outline: listOf(parsed.outline, 12),
    titles: listOf(parsed.titles, 8),
    hooks: listOf(parsed.hooks, 6),
  }
  const summary = String(parsed.summary ?? '').trim().slice(0, 1200)
  if (!summary && plan.outline.length === 0 && plan.angles.length === 0) {
    return { ok: false, reason: '模型没给出可用的思路，参考已保存，可以点「重新研究」再试' }
  }
  const notes = (Array.isArray(parsed.references) ? parsed.references : [])
    .map((entry) => ({
      index: Number(entry?.i),
      takeaway: String(entry?.takeaway ?? '').trim().slice(0, 300),
      highlight: String(entry?.highlight ?? '').trim().slice(0, 300),
    }))
    .filter((entry) => Number.isInteger(entry.index) && entry.index >= 0 && entry.index < referenceCount)
  return { ok: true, summary, plan, notes }
}

const DRAFT_SYSTEM = [
  '你是作者本人，在写一篇要发出去的内容。',
  VOICE,
  '直接输出正文（Markdown），第一行用「# 」写标题，不要任何解释。',
].join('\n')

/**
 * 生成初稿的提示词。
 * @param {{ work: object, profile?: object, lessons?: object[] }} input
 * @returns {{ system: string, user: string }}
 */
export function draftMessages({ work, profile, lessons = [] }) {
  const parts = [`主题：${work.topic}`]
  if (work.title) parts.push(`标题：${work.title}`)
  if (work.research?.summary) parts.push(`\n研究总结：${work.research.summary}`)
  if (work.plan?.angles?.length) parts.push(`\n切入角度（挑最合适的一个）：\n${work.plan.angles.map((angle) => `- ${angle}`).join('\n')}`)
  if (work.plan?.outline?.length) parts.push(`\n大纲：\n${work.plan.outline.map((line, index) => `${index + 1}. ${line}`).join('\n')}`)
  if (work.plan?.hooks?.length) parts.push(`\n开头可以用：${work.plan.hooks[0]}`)
  const notes = (work.references ?? []).filter((entry) => entry.takeaway || entry.highlight).slice(0, 6)
  if (notes.length) {
    const rows = notes.map((entry) => `- ${entry.title}：${entry.takeaway}${entry.highlight ? `；写法：${entry.highlight}` : ''}`)
    parts.push(`\n参考要点（只借鉴思路，不要照抄）：\n${rows.join('\n')}`)
  }
  const me = profileLines(profile)
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  const learned = lessonLines(lessons)
  if (learned.length) parts.push(`\n作者的经验：\n${learned.join('\n')}`)
  return { system: DRAFT_SYSTEM, user: parts.join('\n') }
}

const REVISE_SYSTEM = [
  '你在帮作者改稿。',
  '只按作者的要求改，没提到的地方尽量保持原样。',
  VOICE,
  '直接输出改好的完整正文（Markdown），不要任何解释。',
].join('\n')

/**
 * 一句话改写的提示词。
 * @param {{ work: object, instruction: string, profile?: object }} input
 * @returns {{ system: string, user: string }}
 */
export function reviseMessages({ work, instruction, profile }) {
  const me = profileLines(profile)
  const parts = [`修改要求：${instruction}`]
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  parts.push(`\n原文：\n${work.body}`)
  return { system: REVISE_SYSTEM, user: parts.join('\n') }
}

const REVIEW_SYSTEM = [
  '你在帮作者复盘一篇已经发出去的内容。',
  '只输出 JSON，不要解释。格式：',
  '{"summary":"两三句话说清这篇表现怎么样、主要原因是什么","keep":["下次继续这么做的一条经验"],"avoid":["下次要避免的一条经验"]}',
  '每条经验不超过 60 字，要具体到能照着做；keep 和 avoid 各给 0 到 3 条。',
  '数据缺失时不要编数字，只根据已有信息判断。',
].join('\n')

/**
 * AI 复盘的提示词。
 * @param {{ work: object, profile?: object, lessons?: object[] }} input
 * @returns {{ system: string, user: string }}
 */
export function reviewMessages({ work, profile, lessons = [] }) {
  const review = work.review ?? {}
  const metrics = Object.entries(review.metrics ?? {})
    .map(([key, value]) => `${METRIC_NAMES[key] ?? key} ${value}`)
    .join('，') || '没有填数据'
  const parts = [`标题：${work.title || work.topic}`, `平台：${review.platform || '没填'}`, `数据：${metrics}`]
  if (review.notes) parts.push(`作者的观察：${review.notes}`)
  if (work.body) parts.push(`\n正文开头：\n${work.body.slice(0, 600)}`)
  const learned = lessonLines(lessons)
  if (learned.length) parts.push(`\n已有经验（不要重复）：\n${learned.join('\n')}`)
  const me = profileLines(profile)
  if (me.length) parts.push(`\n作者设定：\n${me.join('\n')}`)
  return { system: REVIEW_SYSTEM, user: parts.join('\n') }
}

/**
 * 解析 AI 复盘结果。
 * @param {string} text - 模型原文。
 */
export function parseReview(text) {
  const parsed = extractJson(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: '模型没按格式回答，再点一次试试' }
  }
  const summary = String(parsed.summary ?? '').trim().slice(0, 600)
  if (!summary) return { ok: false, reason: '模型没给出复盘结论，再点一次试试' }
  return { ok: true, summary, keep: listOf(parsed.keep, 3), avoid: listOf(parsed.avoid, 3) }
}

/**
 * 去掉模型给正文包上的代码围栏。
 * @param {string} text
 * @returns {string}
 */
export function cleanBody(text) {
  const raw = String(text ?? '').trim()
  const fenced = raw.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/u)
  return (fenced ? fenced[1] : raw).trim()
}

/**
 * 读出正文里的一级标题。
 * @param {string} body
 * @returns {string} 没有标题时返回空串。
 */
export function titleOf(body) {
  return String(body ?? '').match(/^#\s+(.+)$/mu)?.[1]?.trim().slice(0, 120) ?? ''
}
```

- [ ] **Step 5: 运行测试，确认通过**

Run: `node --test test/lite-prompts.test.mjs`
Expected: PASS（7 个用例）

- [ ] **Step 6: Commit**

```powershell
git add lib/history.js lib/prompts.js test/lite-prompts.test.mjs
git commit -m "feat(media-studio): 新增历史收集与研究/写作/复盘提示词"
```

---

### Task 7: 后台研究引擎

**Files:**
- Create: `lib/research-run.js`
- Test: `test/lite-research-run.test.mjs`

**Interfaces:**
- Consumes: `works.setResearch` / `works.finishResearch` / `works.get`（Task 5）；`hostOf`（Task 5）；`settings.get`（Task 3）；`historyFor`（Task 6）；`researchMessages`、`parseResearch`（Task 6）；`complete`、`plan`（`lib/research.js`）；`filterByQuery`（`lib/ai-filter.js`）；`reach.search(channel, query)` → `{ ok: true, leads } | { ok: false, blocked }`；`reach.read(url)` → `{ ok: true, title, body } | { ok: false, blocked }`
- Produces:
  - `MAX_REFERENCES = 8`
  - `createResearchRunner({ store, works, settings, reach, ctx, ai? })` → `{ start(workId): Promise<{ ok: true, status: 'running', already?: true } | Fail>, isRunning(workId): boolean, wait(workId): Promise<void>, recoverInterrupted(): Promise<number> }`
  - `ai` 可注入 `{ complete, plan, filter }`，签名与 `lib/research.js` / `lib/ai-filter.js` 中的同名函数一致

- [ ] **Step 1: 写失败的测试**

`test/lite-research-run.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService } from '../lib/inspirations.js'
import { createLessonService } from '../lib/lessons.js'
import { createSettingsService } from '../lib/settings.js'
import { createWorkService } from '../lib/works.js'
import { createResearchRunner } from '../lib/research-run.js'
import { freshStore } from './helpers/studio-harness.mjs'

const SYNTH = JSON.stringify({
  summary: '同类内容都在讲模板',
  references: [{ i: 0, takeaway: '给了模板', highlight: '清单体' }],
  angles: ['反模板'],
  outline: ['痛点', '方法', '案例'],
  titles: ['别再写流水账'],
  hooks: ['你的周报没人看'],
})

/** 组装一个可控的研究环境。 */
async function setup({ reach, ai } = {}) {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const settings = createSettingsService(store)
  const lessons = createLessonService(store)
  const calls = { search: [], complete: [] }
  const defaultReach = {
    async search(channel, query) {
      calls.search.push([channel, query])
      return { ok: true, leads: [
        { title: `${query} 结果一`, url: `https://a.com/${encodeURIComponent(query)}`, body: '正文一' },
        { title: '重复链接', url: 'https://a.com/same', body: '正文二' },
      ] }
    },
    async read() { return { ok: true, title: '手动文章', body: '手动正文' } },
  }
  const defaultAi = {
    plan: async () => ({ ok: true, terms: ['词一', '词二', '词三'] }),
    filter: async (_ctx, _query, items) => ({ ok: true, items: items.slice(0, 3), dropped: [] }),
    complete: async (_ctx, request) => { calls.complete.push(request); return { ok: true, text: SYNTH } },
  }
  const runner = createResearchRunner({
    store, works, settings, reach: reach === undefined ? defaultReach : reach, ctx: {}, ai: { ...defaultAi, ...ai },
  })
  return { store, works, settings, lessons, runner, calls, close }
}

test('research · 完整跑一遍：拆词、搜索、去重、筛选、写思路、落库', async () => {
  const { works, runner, calls, close } = await setup()
  const { item } = await works.create({ topic: '用 AI 写周报' })
  const started = await runner.start(item.id)
  assert.deepEqual(started, { ok: true, status: 'running' })
  assert.equal(works.get(item.id).research.status, 'running')
  await runner.wait(item.id)

  const done = works.get(item.id)
  assert.equal(done.research.status, 'done')
  assert.deepEqual(done.research.terms, ['词一', '词二'])
  assert.equal(calls.search.length, 2)
  assert.equal(done.references.length, 3)
  assert.equal(done.references[0].takeaway, '给了模板')
  assert.equal(done.references[0].source, 'web')
  assert.deepEqual(done.plan.outline, ['痛点', '方法', '案例'])
  assert.equal(done.research.summary, '同类内容都在讲模板')
  assert.equal(done.stage, 'researched')
  assert.equal(runner.isRunning(item.id), false)
  await close()
})

test('research · 研究中重复点击不会再跑一次', async () => {
  const { works, runner, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  const again = await runner.start(item.id)
  assert.equal(again.already, true)
  await runner.wait(item.id)
  await close()
})

test('research · 作品不存在时拒绝', async () => {
  const { runner, close } = await setup()
  assert.equal((await runner.start('nope')).ok, false)
  await close()
})

test('research · 没有搜索能力时照样出思路，并写明原因', async () => {
  const { works, runner, close } = await setup({ reach: null })
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.research.status, 'done')
  assert.ok(done.research.notices.some((line) => line.includes('Agent Reach')))
  await close()
})

test('research · 某个源失败只记说明，拆词失败就用原话搜', async () => {
  const reach = {
    async search(channel, query) { return channel === 'web' ? { ok: true, leads: [{ title: query, url: 'https://c.com/1' }] } : { ok: false, blocked: '需要登录' } },
  }
  const { works, settings, runner, close } = await setup({ reach, ai: { plan: async () => ({ ok: false, reason: '没模型' }) } })
  await settings.save({ research: { sources: ['web', 'bilibili'] } })
  const { item } = await works.create({ topic: '原话主题' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.deepEqual(done.research.terms, ['原话主题'])
  assert.ok(done.research.notices.some((line) => line.includes('没让 AI 拆词')))
  assert.ok(done.research.notices.some((line) => line.includes('bilibili') && line.includes('需要登录')))
  assert.equal(done.references.length, 1)
  await close()
})

test('research · 模型失败时标为失败，但保存搜到的参考', async () => {
  const { works, runner, close } = await setup({ ai: { complete: async () => ({ ok: false, reason: '还没选默认模型' }) } })
  const { item } = await works.create({ topic: '主题' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.research.status, 'failed')
  assert.match(done.research.error, /还没选默认模型/u)
  assert.ok(done.references.length > 0)
  assert.equal(done.stage, 'idea')
  await close()
})

test('research · 手动链接会被读出正文，并排在最前面', async () => {
  const { works, runner, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  await works.addReference(item.id, { url: 'https://m.com/post' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const done = works.get(item.id)
  assert.equal(done.references[0].origin, 'manual')
  assert.equal(done.references[0].title, '手动文章')
  assert.equal(done.references[0].excerpt, '手动正文')
  await close()
})

test('research · 提示词带上相关历史作品和经验', async () => {
  const { works, lessons, runner, calls, close } = await setup()
  const old = await works.create({ topic: '用 AI 写周报的三个坑' })
  await works.saveReview(old.item.id, { summary: '踩坑类标题点击高' })
  await lessons.add({ text: '开头三秒给结论' })
  const { item } = await works.create({ topic: '用 AI 写周报' })
  await runner.start(item.id)
  await runner.wait(item.id)
  const prompt = calls.complete[0].user
  assert.match(prompt, /踩坑类标题点击高/u)
  assert.match(prompt, /开头三秒给结论/u)
  assert.ok(works.get(item.id).references.some((entry) => entry.origin === 'history'))
  await close()
})

test('research · 重启后把卡在研究中的作品标为中断', async () => {
  const { works, runner, close } = await setup()
  const { item } = await works.create({ topic: '主题' })
  await works.setResearch(item.id, { status: 'running', step: '联网搜索' })
  assert.equal(await runner.recoverInterrupted(), 1)
  const after = works.get(item.id)
  assert.equal(after.research.status, 'interrupted')
  assert.match(after.research.error, /重新研究/u)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-research-run.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/research-run.js`**

```js
/**
 * 自动研究：拆词 → 联网搜索 → AI 筛选 → 读手动链接 → 翻历史 → AI 写思路 → 落库。
 *
 * 研究在后台跑，`start` 只负责把状态改成「研究中」并立刻返回，页面靠轮询看进度。
 * 每一步失败都尽量降级而不是中断：搜不到就靠历史和手动链接，筛选失败就不筛，
 * 只有最后「写思路」失败才把研究标为失败，而且已经搜到的参考照样保存。
 *
 * @module dsh-vyra-media-studio/lib/research-run
 */

import { complete as defaultComplete, plan as defaultPlan } from './research.js'
import { filterByQuery } from './ai-filter.js'
import { historyFor } from './history.js'
import { parseResearch, researchMessages } from './prompts.js'
import { hostOf } from './works.js'
import { cleanText, fail } from './outcome.js'

/** 一次研究最多保留几条搜索结果。 */
export const MAX_REFERENCES = 8

/** 最多带几篇自己写过的作品当参考。 */
const MAX_HISTORY_REFERENCES = 2

/** 一次研究最多读几条手动链接。 */
const MAX_MANUAL_READS = 5

/** 写思路这一步的超时。 */
const SYNTH_TIMEOUT_MS = 120_000

/**
 * 创建研究引擎。
 * @param {object} deps
 * @param {object} deps.store - `openStore` 返回的 store。
 * @param {object} deps.works - 作品服务。
 * @param {object} deps.settings - 设置服务。
 * @param {object | null} deps.reach - 搜索适配器（`search`、`read`），为空表示没有联网搜索能力。
 * @param {object} deps.ctx - 宿主上下文，用来调用模型。
 * @param {{ complete?: Function, plan?: Function, filter?: Function }} [deps.ai] - 测试时注入的模型调用。
 */
export function createResearchRunner({ store, works, settings, reach, ctx, ai = {} }) {
  const complete = ai.complete ?? defaultComplete
  const plan = ai.plan ?? defaultPlan
  const filter = ai.filter ?? filterByQuery
  /** 正在研究的作品 id → 研究结束时兑现的 Promise。 */
  const running = new Map()

  /** 更新研究进度。 */
  const step = (workId, patch) => works.setResearch(workId, patch)

  /**
   * 对每个「搜索词 × 搜索源」并发搜索，按链接去重。
   * @returns {Promise<object[]>}
   */
  async function searchAll(terms, sources, notices) {
    if (typeof reach?.search !== 'function') {
      notices.push('没装 Agent Reach，跳过了联网搜索，只用历史记录和手动链接')
      return []
    }
    const pairs = terms.flatMap((term) => sources.map((source) => [term, source]))
    const answers = await Promise.all(pairs.map(async ([term, source]) => {
      try {
        return { term, source, answer: await reach.search(source, term) }
      } catch (error) {
        return { term, source, answer: { ok: false, blocked: String(error?.message ?? error) } }
      }
    }))
    const seen = new Set()
    const leads = []
    for (const { term, source, answer } of answers) {
      if (!answer?.ok) {
        notices.push(`在 ${source} 搜「${term}」没结果：${answer?.blocked ?? '没有返回原因'}`)
        continue
      }
      for (const lead of answer.leads ?? []) {
        const title = String(lead?.title ?? '').trim()
        if (!title) continue
        const key = String(lead.url || title)
        if (seen.has(key)) continue
        seen.add(key)
        leads.push({ ...lead, title, platform: lead.platform || source })
      }
    }
    return leads
  }

  /**
   * 给还没有摘要的手动链接读正文。
   * @returns {Promise<object[]>}
   */
  async function readManual(references, notices) {
    let budget = MAX_MANUAL_READS
    return Promise.all(references.map(async (reference) => {
      if (reference.excerpt || !reference.url || typeof reach?.read !== 'function' || budget <= 0) return reference
      budget -= 1
      try {
        const answer = await reach.read(reference.url)
        if (!answer?.ok) {
          notices.push(`读不了 ${reference.source || reference.url}：${answer?.blocked ?? '没有返回原因'}`)
          return reference
        }
        return {
          ...reference,
          title: reference.title === reference.url && answer.title ? cleanText(answer.title, 200) : reference.title,
          excerpt: cleanText(answer.body || answer.excerpt, 2000),
        }
      } catch (error) {
        notices.push(`读不了 ${reference.source || reference.url}：${String(error?.message ?? error).slice(0, 80)}`)
        return reference
      }
    }))
  }

  /** 搜索结果转成参考。 */
  function toReference(lead) {
    return {
      id: store.newId(),
      origin: 'search',
      title: cleanText(lead.title, 200),
      url: cleanText(lead.url, 1000),
      source: cleanText(lead.platform || hostOf(lead.url), 40),
      excerpt: cleanText(lead.body || lead.excerpt, 2000),
      takeaway: '',
      highlight: '',
    }
  }

  /** 写过且有复盘总结的相关作品转成参考。 */
  function historyReferences(history) {
    return history.works
      .filter((work) => work.summary)
      .slice(0, MAX_HISTORY_REFERENCES)
      .map((work) => ({
        id: store.newId(),
        origin: 'history',
        title: cleanText(work.title || work.topic, 200),
        url: '',
        source: '我的作品',
        excerpt: cleanText(work.summary, 2000),
        takeaway: '',
        highlight: '',
      }))
  }

  /**
   * 研究的完整流程。
   * @param {string} workId
   */
  async function run(workId) {
    const notices = []
    const work = store.get('works', workId)
    if (!work) return
    const config = settings.get()

    await step(workId, { step: '拆搜索词' })
    let terms = [cleanText(work.topic, 40)]
    const planned = await plan(ctx, { question: work.topic, sources: config.research.sources })
    if (planned?.ok && planned.terms?.length) terms = planned.terms.slice(0, config.research.maxTerms)
    else notices.push(`没让 AI 拆词，直接用原话搜：${planned?.reason ?? '没有返回原因'}`)

    await step(workId, { step: '联网搜索', terms })
    const found = await searchAll(terms, config.research.sources, notices)
    let kept = found
    if (found.length > 0) {
      const judged = await filter(ctx, work.topic, found)
      if (judged?.ok) kept = judged.items
      else notices.push(`AI 筛选没跑，结果没过滤：${judged?.reason ?? '没有返回原因'}`)
    }
    const searchRefs = kept.slice(0, MAX_REFERENCES).map(toReference)

    await step(workId, { step: '读手动链接' })
    const current = store.get('works', workId)
    if (!current) return
    const manual = await readManual(current.references.filter((entry) => entry.origin === 'manual'), notices)

    await step(workId, { step: '翻历史记录' })
    const history = historyFor(store, work.topic, { excludeWorkId: workId, excludeInspirationId: work.inspirationId })
    const references = [...manual, ...searchRefs, ...historyReferences(history)]

    await step(workId, { step: 'AI 写思路' })
    const answer = await complete(ctx, {
      ...researchMessages({ topic: work.topic, profile: config.profile, references, history }),
      timeoutMs: SYNTH_TIMEOUT_MS,
    })
    if (!answer?.ok) {
      await works.finishResearch(workId, { references, terms, notices, error: `写思路这一步没成：${answer?.reason ?? '模型没有返回'}` })
      return
    }
    const parsed = parseResearch(answer.text, references.length)
    if (!parsed.ok) {
      await works.finishResearch(workId, { references, terms, notices, error: parsed.reason })
      return
    }
    for (const note of parsed.notes) {
      references[note.index] = { ...references[note.index], takeaway: note.takeaway, highlight: note.highlight }
    }
    await works.finishResearch(workId, { references, plan: parsed.plan, summary: parsed.summary, terms, notices })
  }

  /**
   * 开始研究：先把状态改成「研究中」，再在后台跑完整流程。
   * @param {string} workId
   */
  async function start(workId) {
    if (!store.get('works', workId)) return fail('作品不存在，可能已经删过了')
    if (running.has(workId)) return { ok: true, status: 'running', already: true }
    let release
    running.set(workId, new Promise((resolve) => { release = resolve }))
    try {
      await works.setResearch(workId, {
        status: 'running', step: '准备中', error: '', notices: [], terms: [], startedAt: store.now(), finishedAt: null,
      })
    } catch (error) {
      running.delete(workId)
      release()
      throw error
    }
    run(workId)
      .catch(async (error) => {
        await works.setResearch(workId, {
          status: 'failed',
          step: '',
          error: `研究中途出错：${String(error?.message ?? error).slice(0, 160)}`,
          finishedAt: store.now(),
        })
      })
      .finally(() => {
        running.delete(workId)
        release()
      })
    return { ok: true, status: 'running' }
  }

  /**
   * 把上次没跑完（插件重启打断）的研究标为中断。
   * @returns {Promise<number>} 标记了几篇。
   */
  async function recoverInterrupted() {
    let count = 0
    for (const work of store.rows('works')) {
      if (work.research.status !== 'running' || running.has(work.id)) continue
      await works.setResearch(work.id, {
        status: 'interrupted',
        step: '',
        error: '上次研究没跑完就被打断了（插件重启过），点「重新研究」再来一次',
      })
      count += 1
    }
    return count
  }

  return {
    start,
    isRunning: (workId) => running.has(workId),
    wait: (workId) => running.get(workId) ?? Promise.resolve(),
    recoverInterrupted,
  }
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-research-run.test.mjs`
Expected: PASS（9 个用例）

- [ ] **Step 5: Commit**

```powershell
git add lib/research-run.js test/lite-research-run.test.mjs
git commit -m "feat(media-studio): 新增后台自动研究引擎"
```

---

### Task 8: AI 写作与复盘

**Files:**
- Create: `lib/writer.js`
- Test: `test/lite-writer.test.mjs`

**Interfaces:**
- Consumes: `works.get` / `works.replaceBody` / `works.saveReview`（Task 5）；`settings.get`（Task 3）；`lessons.recent`（Task 3）；`draftMessages`、`reviseMessages`、`reviewMessages`、`parseReview`、`cleanBody`、`titleOf`（Task 6）；`complete`（`lib/research.js`）
- Produces:
  - `createWriter({ works, settings, lessons, ctx, ai? })` → `{ draft(id): Promise<{ ok, item } | Fail>, revise(id, instruction): Promise<{ ok, item } | Fail>, review(id): Promise<{ ok, item, suggestions: { keep: string[], avoid: string[] } } | Fail> }`

- [ ] **Step 1: 写失败的测试**

`test/lite-writer.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createInspirationService } from '../lib/inspirations.js'
import { createLessonService } from '../lib/lessons.js'
import { createSettingsService } from '../lib/settings.js'
import { createWorkService } from '../lib/works.js'
import { createWriter } from '../lib/writer.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装写作环境；`replies` 依次作为模型的回答。 */
async function setup(replies) {
  const { store, close } = await freshStore()
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const queue = [...replies]
  const seen = []
  const writer = createWriter({
    works,
    settings: createSettingsService(store),
    lessons: createLessonService(store),
    ctx: {},
    ai: { complete: async (_ctx, request) => { seen.push(request); return queue.shift() } },
  })
  return { works, writer, seen, close }
}

test('writer · 生成初稿时写入正文、补标题、进入写作中', async () => {
  const { works, writer, close } = await setup([{ ok: true, text: '```markdown\n# 周报别再写流水账\n\n正文\n```' }])
  const { item } = await works.create({ topic: '周报' })
  const answer = await writer.draft(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.item.body, '# 周报别再写流水账\n\n正文')
  assert.equal(answer.item.title, '周报别再写流水账')
  assert.equal(answer.item.stage, 'drafting')
  await close()
})

test('writer · 已有标题时不覆盖；模型失败时说明原因', async () => {
  const { works, writer, close } = await setup([{ ok: true, text: '# 模型标题\n\n正文' }, { ok: false, reason: '模型响应超时' }])
  const { item } = await works.create({ topic: '周报', title: '我的标题' })
  assert.equal((await writer.draft(item.id)).item.title, '我的标题')
  const failed = await writer.draft(item.id)
  assert.equal(failed.ok, false)
  assert.match(failed.errors[0], /模型响应超时/u)
  assert.equal((await writer.draft('nope')).ok, false)
  await close()
})

test('writer · 改写前检查指令和正文，改写后可以撤销', async () => {
  const { works, writer, seen, close } = await setup([{ ok: true, text: '改过的正文' }])
  const { item } = await works.create({ topic: '周报' })
  assert.match((await writer.revise(item.id, '开头更直接')).errors[0], /正文还是空的/u)
  await works.update(item.id, { body: '原来的正文' })
  assert.match((await writer.revise(item.id, '  ')).errors[0], /想怎么改/u)
  const revised = await writer.revise(item.id, '开头更直接')
  assert.equal(revised.item.body, '改过的正文')
  assert.equal(revised.item.bodyBackup, '原来的正文')
  assert.match(seen[0].user, /修改要求：开头更直接/u)
  await close()
})

test('writer · AI 复盘需要先有发布信息，结果写入总结并返回经验建议', async () => {
  const { works, writer, close } = await setup([{ ok: true, text: '{"summary":"标题太平","keep":["用数字"],"avoid":["开头绕"]}' }])
  const { item } = await works.create({ topic: '周报' })
  assert.match((await writer.review(item.id)).errors[0], /发布信息/u)
  await works.saveReview(item.id, { metrics: { views: 100 } })
  const answer = await writer.review(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.item.review.summary, '标题太平')
  assert.deepEqual(answer.item.review.metrics, { views: 100 })
  assert.deepEqual(answer.suggestions, { keep: ['用数字'], avoid: ['开头绕'] })
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-writer.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/writer.js`**

```js
/**
 * 作品上的三个 AI 动作：生成初稿、一句话改写、AI 复盘。
 *
 * 前两个写正文之前都经过 `works.replaceBody`，旧正文自动进入备份，随时能撤销。
 *
 * @module dsh-vyra-media-studio/lib/writer
 */

import { complete as defaultComplete } from './research.js'
import {
  cleanBody, draftMessages, parseReview, reviewMessages, reviseMessages, titleOf,
} from './prompts.js'
import { cleanText, fail } from './outcome.js'

/** 写正文给的时间更长：一篇文章比一段 JSON 长得多。 */
const DRAFT_TIMEOUT_MS = 150_000

/** 复盘只要一小段 JSON。 */
const REVIEW_TIMEOUT_MS = 60_000

/**
 * 创建写作服务。
 * @param {object} deps
 * @param {object} deps.works - 作品服务。
 * @param {object} deps.settings - 设置服务。
 * @param {object} deps.lessons - 经验服务。
 * @param {object} deps.ctx - 宿主上下文，用来调用模型。
 * @param {{ complete?: Function }} [deps.ai] - 测试时注入的模型调用。
 */
export function createWriter({ works, settings, lessons, ctx, ai = {} }) {
  const complete = ai.complete ?? defaultComplete

  /**
   * 生成初稿；作品还没有标题时，用正文里的一级标题补上。
   * @param {string} id
   */
  async function draft(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const answer = await complete(ctx, {
      ...draftMessages({ work, profile: settings.get().profile, lessons: lessons.recent() }),
      timeoutMs: DRAFT_TIMEOUT_MS,
    })
    if (!answer?.ok) return fail(`初稿没写出来：${answer?.reason ?? '模型没有返回'}`)
    const body = cleanBody(answer.text)
    if (!body) return fail('模型返回的正文是空的，再试一次')
    return works.replaceBody(id, body, { title: work.title ? '' : titleOf(body) })
  }

  /**
   * 按一句话指令改写正文。
   * @param {string} id
   * @param {string} instruction - 比如「开头更直接」。
   */
  async function revise(id, instruction) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const wanted = cleanText(instruction, 500)
    if (!wanted) return fail('写一句想怎么改，比如「开头更直接」')
    if (!work.body.trim()) return fail('正文还是空的，先生成初稿或者自己写几句')
    const answer = await complete(ctx, {
      ...reviseMessages({ work, instruction: wanted, profile: settings.get().profile }),
      timeoutMs: DRAFT_TIMEOUT_MS,
    })
    if (!answer?.ok) return fail(`没改成：${answer?.reason ?? '模型没有返回'}`)
    const body = cleanBody(answer.text)
    if (!body) return fail('模型返回的正文是空的，再试一次')
    return works.replaceBody(id, body)
  }

  /**
   * AI 复盘：写入总结，并返回可以采纳的经验建议（不会自动写进经验库）。
   * @param {string} id
   */
  async function review(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    if (!work.review) return fail('先在「复盘」里保存发布信息，再让 AI 复盘')
    const answer = await complete(ctx, {
      ...reviewMessages({ work, profile: settings.get().profile, lessons: lessons.recent() }),
      timeoutMs: REVIEW_TIMEOUT_MS,
    })
    if (!answer?.ok) return fail(`复盘没做成：${answer?.reason ?? '模型没有返回'}`)
    const parsed = parseReview(answer.text)
    if (!parsed.ok) return fail(parsed.reason)
    const saved = await works.saveReview(id, { summary: parsed.summary })
    if (!saved.ok) return saved
    return { ok: true, item: saved.item, suggestions: { keep: parsed.keep, avoid: parsed.avoid } }
  }

  return { draft, revise, review }
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-writer.test.mjs`
Expected: PASS（4 个用例）

- [ ] **Step 5: Commit**

```powershell
git add lib/writer.js test/lite-writer.test.mjs
git commit -m "feat(media-studio): 新增 AI 初稿、改写与复盘"
```

---

### Task 9: 与自媒体工作台握手

**Files:**
- Modify: `lib/bridge/media-desk.js`（在文件末尾追加 `workPack`）
- Create: `lib/desk-sync.js`
- Test: `test/lite-desk-sync.test.mjs`

**Interfaces:**
- Consumes: `readDesk({ home })`、`deskStatus({ home })`、`findItem(state, id)`、`collectFromItem(item)`、`linkTag(id)`（`lib/bridge/media-desk.js` 现有导出）；`works.get` / `works.setDeskTag` / `works.replaceBody` / `works.update`（Task 5）；`settings.get`（Task 3）
- Produces:
  - `workPack({ work, profile }): string`
  - `createDeskSync({ works, settings, home? })` → `{ pack(id): Promise<{ ok, pack, tag, item } | Fail>, collect(id): Promise<{ ok, item, status } | Fail>, status(): object }`

- [ ] **Step 1: 写失败的测试**

`test/lite-desk-sync.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createInspirationService } from '../lib/inspirations.js'
import { createSettingsService } from '../lib/settings.js'
import { createWorkService } from '../lib/works.js'
import { createDeskSync } from '../lib/desk-sync.js'
import { workPack } from '../lib/bridge/media-desk.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装环境，`home` 是一个临时的 DSH 目录。 */
async function setup() {
  const { store, close } = await freshStore()
  const home = mkdtempSync(join(tmpdir(), 'ms-desk-'))
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const settings = createSettingsService(store)
  const desk = createDeskSync({ works, settings, home })
  /** 写入工作台的状态文件。 */
  const writeDesk = (state) => {
    mkdirSync(join(home, 'media-desk'), { recursive: true })
    writeFileSync(join(home, 'media-desk', 'state.json'), JSON.stringify(state), 'utf8')
  }
  return {
    works, settings, desk, writeDesk,
    close: async () => { await close(); rmSync(home, { recursive: true, force: true }) },
  }
}

test('workPack · 包含主题、大纲、正文、红线和回链标签', () => {
  const text = workPack({
    work: { id: 'w1', topic: '周报', title: '标题', plan: { angles: ['反模板'], outline: ['痛点'], hooks: ['钩子'] }, body: '正文' },
    profile: { audience: '打工人', redLines: ['不夸大'] },
  })
  for (const expected of ['【主题】周报', '【标题】标题', '【写给谁】打工人', '1. 痛点', '- 钩子', '【正文】', '【红线】不夸大', 'studio:w1']) {
    assert.ok(text.includes(expected), expected)
  }
})

test('desk · pack 记下回链标签', async () => {
  const { works, desk, close } = await setup()
  const { item } = await works.create({ topic: '周报' })
  const answer = await desk.pack(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.tag, `studio:${item.id}`)
  assert.equal(works.get(item.id).deskTag, `studio:${item.id}`)
  assert.equal((await desk.pack('nope')).ok, false)
  await close()
})

test('desk · 工作台没装、没找到条目时说明原因', async () => {
  const { works, desk, writeDesk, close } = await setup()
  const { item } = await works.create({ topic: '周报' })
  assert.equal(desk.status().installed, false)
  assert.match((await desk.collect(item.id)).errors[0], /没有找到自媒体工作台/u)
  writeDesk({ items: [] })
  assert.match((await desk.collect(item.id)).errors[0], new RegExp(`studio:${item.id}`, 'u'))
  await close()
})

test('desk · 取回时替换正文和标题，旧正文进入备份', async () => {
  const { works, desk, writeDesk, close } = await setup()
  const { item } = await works.create({ topic: '周报' })
  await works.update(item.id, { body: '我的草稿' })
  writeDesk({ items: [{ tags: [`studio:${item.id}`], production: { title: '工作台标题', article: '工作台正文', status: 'done' } }] })
  const answer = await desk.collect(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.item.body, '工作台正文')
  assert.equal(answer.item.title, '工作台标题')
  assert.equal(answer.item.bodyBackup, '我的草稿')
  assert.equal(answer.status, 'done')
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-desk-sync.test.mjs`
Expected: FAIL，报错 `Cannot find module '.../lib/desk-sync.js'`

- [ ] **Step 3: 在 `lib/bridge/media-desk.js` 末尾追加 `workPack`**

```js
/**
 * 作品交给工作台时的写作包。
 *
 * 和 `writingPack` 一样是纯文本：用户在工作台新建灵感卡时整段粘进去，
 * 最后一行的回链标签让 `findItem` 能按标签把成稿找回来。
 *
 * @param {{ work: object, profile?: object }} input
 * @returns {string}
 */
export function workPack({ work, profile = {} }) {
  const lines = [`【主题】${work.topic}`]
  if (work.title) lines.push(`【标题】${work.title}`)
  if (profile?.audience) lines.push(`【写给谁】${profile.audience}`)
  if (work.plan?.angles?.[0]) lines.push(`【切入角度】${work.plan.angles[0]}`)
  if (work.plan?.outline?.length) {
    lines.push('', '【大纲】')
    work.plan.outline.forEach((line, index) => lines.push(`${index + 1}. ${line}`))
  }
  if (work.plan?.hooks?.length) {
    lines.push('', '【开头候选】')
    for (const hook of work.plan.hooks) lines.push(`- ${hook}`)
  }
  if (work.body?.trim()) lines.push('', '【正文】', work.body.trim())
  if (profile?.redLines?.length) lines.push('', `【红线】${profile.redLines.join('；')}`)
  lines.push('', `【回链标签】${linkTag(work.id)}`)
  return lines.join('\n')
}
```

- [ ] **Step 4: 实现 `lib/desk-sync.js`**

```js
/**
 * 作品和「自媒体工作台」之间的握手。
 *
 * 沿用插件一直以来的约定：只读工作台的状态文件，从不直接写它。交过去靠用户
 * 粘贴写作包，取回靠回链标签匹配。
 *
 * @module dsh-vyra-media-studio/lib/desk-sync
 */

import {
  collectFromItem, deskStatus, findItem, linkTag, readDesk, workPack,
} from './bridge/media-desk.js'
import { fail } from './outcome.js'

/**
 * 创建工作台握手服务。
 * @param {object} deps
 * @param {object} deps.works - 作品服务。
 * @param {object} deps.settings - 设置服务。
 * @param {string} [deps.home] - DSH 目录；不传时用 `DSH_HOME` 或 `~/.dsh`。
 */
export function createDeskSync({ works, settings, home } = {}) {
  /**
   * 生成写作包，并记下回链标签。
   * @param {string} id - 作品 id。
   */
  async function pack(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const tag = linkTag(id)
    const saved = work.deskTag === tag ? { ok: true, item: work } : await works.setDeskTag(id, tag)
    if (!saved.ok) return saved
    return { ok: true, pack: workPack({ work: saved.item, profile: settings.get().profile }), tag, item: saved.item }
  }

  /**
   * 从工作台按回链标签取回标题和正文。
   * @param {string} id - 作品 id。
   */
  async function collect(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const read = readDesk({ home })
    if (!read.present) return fail('没有找到自媒体工作台的数据，先在那边装上并打开一次')
    if (read.error) return fail(`自媒体工作台的数据读不了：${read.error}`)
    const item = findItem(read.state, id)
    if (!item) return fail(`自媒体工作台里还没有这条内容。新建灵感卡时带上标签 ${linkTag(id)}`)
    const got = collectFromItem(item)
    if (!got.body && !got.title) return fail('工作台那边还没写出内容，写完再来取')
    const result = got.body
      ? await works.replaceBody(id, got.body, { title: got.title })
      : await works.update(id, { title: got.title })
    return result.ok ? { ...result, status: got.status } : result
  }

  return { pack, collect, status: () => deskStatus({ home }) }
}
```

- [ ] **Step 5: 运行测试，确认通过**

Run: `node --test test/lite-desk-sync.test.mjs test/drafts.test.mjs`
Expected: PASS（新用例 4 个；`drafts.test.mjs` 不受影响）

- [ ] **Step 6: Commit**

```powershell
git add lib/bridge/media-desk.js lib/desk-sync.js test/lite-desk-sync.test.mjs
git commit -m "feat(media-studio): 作品与自媒体工作台的写作包和取回"
```

---

### Task 10: 服务组装、总览与旧数据迁移

**Files:**
- Create: `lib/studio.js`
- Create: `lib/migrate-v3.js`
- Test: `test/lite-studio.test.mjs`

**Interfaces:**
- Consumes: Task 3 到 Task 5 的四个服务工厂
- Produces:
  - `createStudio(store)` → `{ settings, lessons, inspirations, works, overview() }`
  - `overview()` → `{ ok: true, counts: { inspirations, fresh, works, researching, drafting, published, lessons }, totals: Record<metric, number>, averages: Record<metric, number>, best: Brief[], published: Brief[] }`，其中 `Brief = { id, title, topic, publishedAt, platform, metrics, summary }`
  - `metricStats(works)` → `{ totals, averages }`
  - `briefOf(work): Brief`
  - `migrateLegacy(store, studio)` → `Promise<{ ok: true, skipped: true } | { ok: true, inspirations, works, reviews, lessons }>`

- [ ] **Step 1: 写失败的测试**

`test/lite-studio.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createStudio, metricStats } from '../lib/studio.js'
import { migrateLegacy } from '../lib/migrate-v3.js'
import { freshStore } from './helpers/studio-harness.mjs'

const AT = '2026-01-01T00:00:00.000Z'

/** 一份合法的 v2 旧数据：一个账号、一条选题、一张已发布的工单。 */
const LEGACY = {
  accounts: [{
    id: 'a1', name: '蜗牛', positioning: { who: 'w', situation: 's', step: 'p' },
    facts: [{ id: 'f1', text: '带步骤的标题点击更高' }], createdAt: AT, updatedAt: AT,
  }],
  ideas: [{ id: 'i1', accountId: 'a1', no: 1, problem: '新手不会写标题', angle: '对比', source: { kind: 'manual' }, addedAt: AT }],
  drafts: [{ id: 'd1', accountId: 'a1', ideaId: 'i1', title: '标题怎么写', body: '旧正文', status: 'published', updatedAt: AT }],
  publishes: [{
    id: 'p1', accountId: 'a1', draftId: 'd1', url: 'https://x.com/1', publishedAt: AT,
    day24: { exposure: 1000, clicks: 100, completions: 50, interactions: 20 },
  }],
}

test('metricStats · 平均值只算填了这一项的作品', () => {
  const stats = metricStats([
    { review: { metrics: { views: 100, likes: 10 } } },
    { review: { metrics: { views: 300 } } },
    { review: null },
  ])
  assert.deepEqual(stats.totals, { views: 400, likes: 10 })
  assert.deepEqual(stats.averages, { views: 200, likes: 10 })
})

test('overview · 统计数量、排出表现最好的作品', async () => {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  const idea = await studio.inspirations.add({ text: '灵感一' })
  await studio.inspirations.add({ text: '灵感二' })
  const work = await studio.works.fromInspiration(idea.item.id)
  await studio.works.saveReview(work.item.id, { metrics: { views: 500, likes: 5 }, platform: '小红书' })
  const other = await studio.works.create({ topic: '另一篇' })
  await studio.works.update(other.item.id, { body: '正文' })

  const overview = studio.overview()
  assert.equal(overview.ok, true)
  assert.deepEqual(overview.counts, { inspirations: 2, fresh: 1, works: 2, researching: 0, drafting: 1, published: 1, lessons: 0 })
  assert.equal(overview.totals.views, 500)
  assert.equal(overview.best[0].title, '灵感一')
  assert.equal(overview.published[0].platform, '小红书')
  await close()
})

test('migrateLegacy · 把选题、工单、发布和事实迁过来', async () => {
  const { store, close } = await freshStore(LEGACY)
  const studio = createStudio(store)
  const result = await migrateLegacy(store, studio)
  assert.deepEqual(result, { ok: true, inspirations: 1, works: 1, reviews: 1, lessons: 1 })

  const [idea] = studio.inspirations.list()
  assert.equal(idea.text, '新手不会写标题（对比）')
  assert.deepEqual(idea.tags, ['蜗牛', '旧选题'])
  const [work] = studio.works.list()
  assert.equal(work.topic, '新手不会写标题')
  assert.equal(work.title, '标题怎么写')
  assert.equal(work.body, '旧正文')
  assert.equal(work.stage, 'published')
  assert.equal(idea.workId, work.id)
  assert.deepEqual(work.review.metrics, { views: 1000, likes: 20 })
  assert.match(work.review.notes, /点击 100/u)
  assert.equal(studio.lessons.list()[0].text, '带步骤的标题点击更高')
  assert.ok(studio.settings.get().migratedAt)
  await close()
})

test('migrateLegacy · 迁过一次就跳过；清掉标记重跑也不会重复', async () => {
  const { store, close } = await freshStore(LEGACY)
  const studio = createStudio(store)
  await migrateLegacy(store, studio)
  assert.deepEqual(await migrateLegacy(store, studio), { ok: true, skipped: true })

  await store.put('settings', { ...studio.settings.get(), migratedAt: null })
  const again = await migrateLegacy(store, studio)
  assert.deepEqual(again, { ok: true, inspirations: 0, works: 0, reviews: 0, lessons: 0 })
  assert.equal(studio.inspirations.list().length, 1)
  assert.equal(studio.works.list().length, 1)
  await close()
})

test('migrateLegacy · 没有旧数据时只打上标记', async () => {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  assert.deepEqual(await migrateLegacy(store, studio), { ok: true, inspirations: 0, works: 0, reviews: 0, lessons: 0 })
  assert.ok(studio.settings.get().migratedAt)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-studio.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/studio.js`**

```js
/**
 * 把灵感、作品、经验和设置四个服务装在一起，并给复盘页和导航算总览。
 *
 * @module dsh-vyra-media-studio/lib/studio
 */

import { createInspirationService } from './inspirations.js'
import { createLessonService } from './lessons.js'
import { createSettingsService } from './settings.js'
import { createWorkService } from './works.js'

/**
 * 一篇已发布作品的摘要。
 * @param {object} work
 * @returns {{ id: string, title: string, topic: string, publishedAt: string | null, platform: string, metrics: object, summary: string }}
 */
export function briefOf(work) {
  return {
    id: work.id,
    title: work.title || work.topic,
    topic: work.topic,
    publishedAt: work.review?.publishedAt ?? null,
    platform: work.review?.platform ?? '',
    metrics: work.review?.metrics ?? {},
    summary: work.review?.summary ?? '',
  }
}

/**
 * 汇总复盘数据；平均值只算填了这一项的作品，没填不等于 0。
 * @param {object[]} works
 * @returns {{ totals: Record<string, number>, averages: Record<string, number> }}
 */
export function metricStats(works) {
  const totals = {}
  const counted = {}
  for (const work of works) {
    for (const [key, value] of Object.entries(work.review?.metrics ?? {})) {
      totals[key] = (totals[key] ?? 0) + value
      counted[key] = (counted[key] ?? 0) + 1
    }
  }
  const averages = {}
  for (const key of Object.keys(totals)) averages[key] = Math.round(totals[key] / counted[key])
  return { totals, averages }
}

/** 发布时间（没有就用更新时间），用来给已发布作品排序。 */
const publishedKey = (work) => String(work.review?.publishedAt ?? work.updatedAt)

/**
 * 创建工作区。
 * @param {object} store - `openStore` 返回的 store。
 */
export function createStudio(store) {
  const settings = createSettingsService(store)
  const lessons = createLessonService(store)
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })

  /**
   * 导航计数和复盘页统计。
   */
  function overview() {
    const allWorks = store.rows('works')
    const ideas = store.rows('inspirations')
    const published = allWorks
      .filter((work) => work.stage === 'published')
      .sort((a, b) => publishedKey(b).localeCompare(publishedKey(a)))
    const best = published
      .filter((work) => typeof work.review?.metrics?.views === 'number')
      .sort((a, b) => b.review.metrics.views - a.review.metrics.views)
      .slice(0, 3)
    return {
      ok: true,
      counts: {
        inspirations: ideas.length,
        fresh: ideas.filter((row) => !row.workId).length,
        works: allWorks.length,
        researching: allWorks.filter((work) => work.research.status === 'running').length,
        drafting: allWorks.filter((work) => work.stage === 'drafting').length,
        published: published.length,
        lessons: store.rows('lessons').length,
      },
      ...metricStats(published),
      best: best.map(briefOf),
      published: published.map(briefOf),
    }
  }

  return { settings, lessons, inspirations, works, overview }
}
```

- [ ] **Step 4: 实现 `lib/migrate-v3.js`**

```js
/**
 * 从 v2（八步闭环）迁到 v3（轻量中枢）的一次性数据迁移。
 *
 * 只读旧表，不删不改；每条新记录都带 `legacyRef`，所以中途失败后重跑不会重复。
 * 全部迁完才打上 `settings.migratedAt`，之后启动直接跳过。
 *
 * @module dsh-vyra-media-studio/lib/migrate-v3
 */

/** 旧工单状态到新作品阶段的映射。 */
const DRAFT_STAGE = { idea: 'idea', outline: 'idea', draft: 'drafting', ready: 'drafting', published: 'published' }

/** 已经迁过的 `legacyRef` → 新记录 id。 */
function migratedRefs(store, table, prefix) {
  const map = new Map()
  for (const row of store.rows(table)) {
    if (typeof row.legacyRef === 'string' && row.legacyRef.startsWith(prefix)) {
      map.set(row.legacyRef.slice(prefix.length), row.id)
    }
  }
  return map
}

/**
 * 执行迁移。
 * @param {object} store - `openStore` 返回的 store。
 * @param {object} studio - `createStudio` 返回的工作区。
 * @returns {Promise<object>} 每类迁了几条；已迁过时返回 `{ ok: true, skipped: true }`。
 */
export async function migrateLegacy(store, studio) {
  if (studio.settings.get().migratedAt) return { ok: true, skipped: true }
  const counts = { inspirations: 0, works: 0, reviews: 0, lessons: 0 }
  const accountName = new Map(store.rows('accounts').map((account) => [account.id, account.name]))

  const inspirationOfIdea = migratedRefs(store, 'inspirations', 'idea:')
  for (const idea of store.rows('ideas')) {
    if (inspirationOfIdea.has(idea.id)) continue
    const head = idea.problem || idea.audience || idea.notes || '旧选题'
    const added = await studio.inspirations.add({
      text: `${head}${idea.angle ? `（${idea.angle}）` : ''}`,
      tags: [accountName.get(idea.accountId), '旧选题'],
      legacyRef: `idea:${idea.id}`,
    })
    if (added.ok) {
      inspirationOfIdea.set(idea.id, added.item.id)
      counts.inspirations += 1
    }
  }

  const workOfDraft = migratedRefs(store, 'works', 'draft:')
  for (const draft of store.rows('drafts')) {
    if (workOfDraft.has(draft.id)) continue
    const idea = store.get('ideas', draft.ideaId)
    const created = await studio.works.create({
      topic: idea?.problem || draft.title || '旧工单',
      title: draft.title,
      inspirationId: inspirationOfIdea.get(draft.ideaId) ?? null,
      legacyRef: `draft:${draft.id}`,
    })
    if (!created.ok) continue
    const outline = (draft.outline ?? []).map((section) => section?.text || section?.hint).filter(Boolean)
    await studio.works.update(created.item.id, {
      body: draft.body || outline.join('\n\n'),
      stage: DRAFT_STAGE[draft.status] ?? 'idea',
    })
    workOfDraft.set(draft.id, created.item.id)
    counts.works += 1
  }

  for (const publish of store.rows('publishes')) {
    const workId = workOfDraft.get(publish.draftId)
    const work = workId ? studio.works.get(workId) : undefined
    if (!work || work.review || (!publish.publishedAt && !publish.url)) continue
    const round = publish.day24 ?? publish.firstHour
    const saved = await studio.works.saveReview(workId, {
      url: publish.url ?? '',
      publishedAt: publish.publishedAt ?? undefined,
      metrics: round ? { views: round.exposure, likes: round.interactions } : {},
      notes: round ? `旧数据：点击 ${round.clicks}，完读 ${round.completions}` : '',
    })
    if (saved.ok) counts.reviews += 1
  }

  const lessonOfFact = migratedRefs(store, 'lessons', 'fact:')
  for (const account of store.rows('accounts')) {
    for (const fact of account.facts ?? []) {
      if (lessonOfFact.has(fact.id)) continue
      const added = await studio.lessons.add({ text: fact.text, kind: 'keep', legacyRef: `fact:${fact.id}` })
      if (added.ok && !added.duplicate) counts.lessons += 1
    }
  }

  await studio.settings.markMigrated(store.now())
  return { ok: true, ...counts }
}
```

- [ ] **Step 5: 运行测试，确认通过**

Run: `node --test test/lite-studio.test.mjs`
Expected: PASS（5 个用例）

- [ ] **Step 6: Commit**

```powershell
git add lib/studio.js lib/migrate-v3.js test/lite-studio.test.mjs
git commit -m "feat(media-studio): 工作区组装、总览统计与旧数据迁移"
```

---

### Task 11: HTTP 路由与启动接线

**Files:**
- Create: `lib/studio-routes.js`
- Modify: `index.js`
- Test: `test/lite-routes.test.mjs`

**Interfaces:**
- Consumes: `createStudio`、`migrateLegacy`（Task 10）；`createResearchRunner`（Task 7）；`createWriter`（Task 8）；`createDeskSync`（Task 9）；`routeTable`、`createHandler`（`lib/routes.js`）；`routesFor`（`lib/api.js` 现有导出）
- Produces:
  - `studioRoutes({ studio, runner, writer, desk, reach })` → `Array<[method, path, handler]>`，路径见 spec 第 9 节（不含 `/chat/*`）
  - `index.js` 启动顺序：打开 store → `createStudio` → `migrateLegacy` → 创建 runner → `recoverInterrupted` → 注册路由

- [ ] **Step 1: 写失败的测试**

`test/lite-routes.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'

import { createHandler, routeTable } from '../lib/routes.js'
import { studioRoutes } from '../lib/studio-routes.js'
import { createStudio } from '../lib/studio.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装一个只挂新路由的处理器，研究、写作、工作台都用桩。 */
async function setup() {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  const started = []
  const runner = {
    start: async (id) => { started.push(id); return { ok: true, status: 'running' } },
    isRunning: () => false,
  }
  const writer = { draft: async () => ({ ok: true }), revise: async () => ({ ok: true }), review: async () => ({ ok: true }) }
  const desk = { pack: async () => ({ ok: true }), collect: async () => ({ ok: true }), status: () => ({ installed: false, reason: '没装' }) }
  const reach = { probe: async () => ({ installed: true, channels: ['web'] }) }
  const definitions = studioRoutes({ studio, runner, writer, desk, reach })
  const handler = createHandler({ routes: routeTable(definitions), bindHost: () => '127.0.0.1' })

  /** 像浏览器一样发一次请求。 */
  async function call(method, path, body) {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    Object.assign(req, { method, url: `/api/media-studio${path}`, headers: { host: '127.0.0.1:53801' }, destroy: () => {} })
    const state = { status: 0, body: '' }
    await handler(req, { writeHead: (status) => { state.status = status }, end: (text) => { state.body = text } })
    return { status: state.status, ...JSON.parse(state.body) }
  }
  return { definitions, call, started, close }
}

test('routes · 没有重复的「方法 + 路径」', async () => {
  const { definitions, close } = await setup()
  const keys = definitions.map(([method, path]) => `${method} ${path}`)
  assert.equal(new Set(keys).size, keys.length)
  await close()
})

test('routes · 记灵感时打开立即研究，会建作品并开始研究', async () => {
  const { call, started, close } = await setup()
  const answer = await call('POST', '/inspirations', { text: '用 AI 写周报', research: true })
  assert.equal(answer.status, 200)
  assert.equal(answer.ok, true)
  assert.ok(answer.work.id)
  assert.equal(answer.item.workId, answer.work.id)
  assert.deepEqual(answer.research, { ok: true, status: 'running' })
  assert.deepEqual(started, [answer.work.id])

  const plain = await call('POST', '/inspirations', { text: '只是记一下' })
  assert.equal(plain.ok, true)
  assert.equal(plain.work, undefined)
  assert.equal(started.length, 1)
  await close()
})

test('routes · 空灵感返回业务错误而不是 HTTP 错误', async () => {
  const { call, close } = await setup()
  const answer = await call('POST', '/inspirations', { text: '' })
  assert.equal(answer.status, 200)
  assert.equal(answer.ok, false)
  await close()
})

test('routes · 灵感列表、转作品、读作品', async () => {
  const { call, close } = await setup()
  const added = await call('POST', '/inspirations', { text: '小红书标题', tags: '标题' })
  const list = await call('GET', '/inspirations?q=%E6%A0%87%E9%A2%98')
  assert.equal(list.items.length, 1)
  assert.deepEqual(list.tags, [{ tag: '标题', count: 1 }])

  const work = await call('POST', `/inspirations/${added.item.id}/work`, {})
  assert.equal(work.ok, true)
  const read = await call('GET', `/works/${work.item.id}`)
  assert.equal(read.item.topic, '小红书标题')
  assert.equal(read.running, false)
  assert.equal((await call('GET', '/works/nope')).ok, false)
  await close()
})

test('routes · 设置、状态和总览', async () => {
  const { call, close } = await setup()
  assert.equal((await call('PATCH', '/settings', { research: { sources: [] } })).ok, false)
  const saved = await call('PATCH', '/settings', { profile: { who: '我' } })
  assert.equal(saved.settings.profile.who, '我')
  assert.equal((await call('GET', '/settings')).settings.profile.who, '我')
  const status = await call('GET', '/settings/status')
  assert.equal(status.reach.installed, true)
  assert.equal(status.desk.installed, false)
  await call('POST', '/inspirations', { text: '一条' })
  assert.equal((await call('GET', '/overview')).counts.inspirations, 1)
  await close()
})

test('routes · 经验的增删', async () => {
  const { call, close } = await setup()
  const added = await call('POST', '/lessons', { text: '开头三秒给结论', kind: 'keep' })
  assert.equal(added.ok, true)
  assert.equal((await call('GET', '/lessons')).items.length, 1)
  assert.equal((await call('DELETE', `/lessons/${added.item.id}`)).ok, true)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-routes.test.mjs`
Expected: FAIL，报错 `Cannot find module '.../lib/studio-routes.js'`

- [ ] **Step 3: 实现 `lib/studio-routes.js`**

```js
/**
 * 轻量中枢的 HTTP 路由，挂在 `/api/media-studio` 下。
 *
 * 每个处理函数都直接返回服务的 `{ ok, ... }` 结果：业务失败是 200 + `ok: false`，
 * 和插件其他路由保持一致。
 *
 * @module dsh-vyra-media-studio/lib/studio-routes
 */

import { fail } from './outcome.js'

/**
 * 构造路由定义。
 * @param {object} deps
 * @param {object} deps.studio - `createStudio` 返回的工作区。
 * @param {object} deps.runner - 研究引擎（`start`、`isRunning`）。
 * @param {object} deps.writer - 写作服务（`draft`、`revise`、`review`）。
 * @param {object} deps.desk - 工作台握手（`pack`、`collect`、`status`）。
 * @param {object} deps.reach - 搜索适配器，只用到 `probe`。
 * @returns {Array<[string, string, Function]>}
 */
export function studioRoutes({ studio, runner, writer, desk, reach }) {
  const { inspirations, works, lessons, settings } = studio

  /**
   * 查询 Agent Reach 是否可用；查询本身出错时也给出原因。
   */
  async function reachStatus() {
    try {
      return await reach.probe()
    } catch (error) {
      return { installed: false, channels: [], hint: String(error?.message ?? error) }
    }
  }

  return [
    ['GET', '/overview', () => studio.overview()],

    // ---------------------------------------------------------------- 灵感
    ['GET', '/inspirations', ({ query }) => ({
      ok: true,
      items: inspirations.list({ q: query?.q, tag: query?.tag }),
      tags: inspirations.tags(),
    })],
    ['POST', '/inspirations', async ({ body }) => {
      const added = await inspirations.add(body ?? {})
      if (!added.ok || body?.research !== true) return added
      const work = await works.fromInspiration(added.item.id)
      if (!work.ok) return { ...added, errors: work.errors }
      const research = await runner.start(work.item.id)
      return { ok: true, item: inspirations.get(added.item.id), work: work.item, research }
    }],
    ['PATCH', '/inspirations/:id', ({ params, body }) => inspirations.update(params.id, body ?? {})],
    ['DELETE', '/inspirations/:id', ({ params }) => inspirations.remove(params.id)],
    ['GET', '/inspirations/:id/related', ({ params }) => inspirations.related(params.id)],
    ['POST', '/inspirations/:id/work', async ({ params, body }) => {
      const work = await works.fromInspiration(params.id)
      if (!work.ok || body?.research !== true) return work
      return { ...work, research: await runner.start(work.item.id) }
    }],

    // ---------------------------------------------------------------- 作品
    ['GET', '/works', ({ query }) => ({ ok: true, items: works.list({ stage: query?.stage, q: query?.q }) })],
    ['POST', '/works', ({ body }) => works.create({ topic: body?.topic, title: body?.title })],
    ['GET', '/works/:id', ({ params }) => {
      const item = works.get(params.id)
      return item ? { ok: true, item, running: runner.isRunning(params.id) } : fail('作品不存在，可能已经删过了')
    }],
    ['PATCH', '/works/:id', ({ params, body }) => works.update(params.id, body ?? {})],
    ['DELETE', '/works/:id', ({ params }) => works.remove(params.id)],
    ['POST', '/works/:id/research', ({ params }) => runner.start(params.id)],
    ['POST', '/works/:id/references', ({ params, body }) => works.addReference(params.id, body ?? {})],
    ['DELETE', '/works/:id/references/:refId', ({ params }) => works.removeReference(params.id, params.refId)],
    ['POST', '/works/:id/draft', ({ params }) => writer.draft(params.id)],
    ['POST', '/works/:id/revise', ({ params, body }) => writer.revise(params.id, body?.instruction)],
    ['POST', '/works/:id/undo-body', ({ params }) => works.undoBody(params.id)],
    ['POST', '/works/:id/review', ({ params, body }) => works.saveReview(params.id, body ?? {})],
    ['POST', '/works/:id/review/ai', ({ params }) => writer.review(params.id)],
    ['POST', '/works/:id/desk', ({ params }) => desk.pack(params.id)],
    ['POST', '/works/:id/desk/collect', ({ params }) => desk.collect(params.id)],

    // ---------------------------------------------------------------- 经验
    ['GET', '/lessons', ({ query }) => ({ ok: true, items: lessons.list({ kind: query?.kind }) })],
    ['POST', '/lessons', ({ body }) => lessons.add({ text: body?.text, kind: body?.kind, fromWorkId: body?.fromWorkId })],
    ['DELETE', '/lessons/:id', ({ params }) => lessons.remove(params.id)],

    // ---------------------------------------------------------------- 设置
    ['GET', '/settings', () => ({ ok: true, settings: settings.get() })],
    ['PATCH', '/settings', ({ body }) => settings.save(body ?? {})],
    ['GET', '/settings/status', async () => ({ ok: true, reach: await reachStatus(), desk: desk.status() })],
  ]
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-routes.test.mjs`
Expected: PASS（6 个用例）

- [ ] **Step 5: 在 `index.js` 中接线**

1）替换 import：把

```js
import { API_PREFIX, createHandler } from './lib/routes.js'
import { DOWNLOAD_PREFIX, createMediaHandler } from './lib/media.js'
import { buildRoutes } from './lib/api.js'
```

改为

```js
import { API_PREFIX, createHandler, routeTable } from './lib/routes.js'
import { DOWNLOAD_PREFIX, createMediaHandler } from './lib/media.js'
import { routesFor } from './lib/api.js'
import { createStudio } from './lib/studio.js'
import { migrateLegacy } from './lib/migrate-v3.js'
import { createResearchRunner } from './lib/research-run.js'
import { createWriter } from './lib/writer.js'
import { createDeskSync } from './lib/desk-sync.js'
import { studioRoutes } from './lib/studio-routes.js'
```

2）在 `Object.assign(service, attachPipeline(store, service, agentReach, probe))` 这一行之后插入：

```js
  // 轻量中枢：灵感、作品、经验、设置。旧数据迁移失败不影响启动，下次启动会重试。
  const studio = createStudio(store)
  try {
    const migrated = await migrateLegacy(store, studio)
    if (!migrated.skipped) ctx.logger?.info?.('media-studio: migrated legacy data', migrated)
  } catch (error) {
    ctx.logger?.warn?.('media-studio: legacy migration failed, will retry on next start', error)
  }
  const runner = createResearchRunner({ store, works: studio.works, settings: studio.settings, reach: agentReach, ctx })
  await runner.recoverInterrupted()
  const writer = createWriter({ works: studio.works, settings: studio.settings, lessons: studio.lessons, ctx })
  const desk = createDeskSync({ works: studio.works, settings: studio.settings })
```

3）把 `createHandler({ routes: buildRoutes( ... ), ... })` 中的 `routes` 一项改为：

```js
    routes: routeTable([
      ...studioRoutes({ studio, runner, writer, desk, reach: agentReach }),
      ...routesFor(
        service,
        reach,
        ctx.sessionController ? chat : undefined,
        // 扫码登录 owns a long-lived browser process, so it lives for the whole
        // plugin lifetime rather than per request.
        createLogin({ log: (message) => ctx.logger?.info?.(`media-studio: ${message}`) }),
      ),
    ]),
```

4）把 `return { store, service, registered: registration.registered, file }` 改为 `return { store, service, studio, registered: registration.registered, file }`。

- [ ] **Step 6: 用现有的启动冒烟测试验证接线**

Run: `node --test test/e2e.test.mjs`
Expected: PASS（插件能启动，旧路由仍然可用）

Run: `node -e "import('./index.js').then(() => console.log('index ok'))"`
Expected: 输出 `index ok`

- [ ] **Step 7: Commit**

```powershell
git add lib/studio-routes.js index.js test/lite-routes.test.mjs
git commit -m "feat(media-studio): 新增灵感/作品/经验/设置接口并在启动时迁移旧数据"
```

---

### Task 12: Agent 工具与预置技能

**Files:**
- Create: `lib/studio-tools.js`
- Modify: `index.js`（工具注册改用新工具）
- Rewrite: `preset/skills/media-studio/SKILL.md`
- Test: `test/lite-tools.test.mjs`

**Interfaces:**
- Consumes: `createStudio`（Task 10）；`runner.start`（Task 7）
- Produces:
  - `buildStudioToolDefs({ studio, runner })` → 3 个工具定义（`{ name, description, parameters, output, execute }`）：`media_studio_inspiration`、`media_studio_work`、`media_studio_lesson`

- [ ] **Step 1: 写失败的测试**

`test/lite-tools.test.mjs`：

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildStudioToolDefs } from '../lib/studio-tools.js'
import { createStudio } from '../lib/studio.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装工具，研究引擎用桩。 */
async function setup() {
  const { store, close } = await freshStore()
  const studio = createStudio(store)
  const started = []
  const runner = { start: async (id) => { started.push(id); return { ok: true, status: 'running' } } }
  const tools = Object.fromEntries(buildStudioToolDefs({ studio, runner }).map((tool) => [tool.name, tool]))
  return { studio, tools, started, close }
}

test('tools · 只有三个工具，定义完整', async () => {
  const { tools, close } = await setup()
  assert.deepEqual(Object.keys(tools).sort(), ['media_studio_inspiration', 'media_studio_lesson', 'media_studio_work'])
  for (const tool of Object.values(tools)) {
    assert.equal(typeof tool.description, 'string')
    assert.equal(tool.parameters.type, 'object')
    assert.equal(typeof tool.execute, 'function')
  }
  await close()
})

test('tools · 记灵感并顺手研究', async () => {
  const { tools, started, close } = await setup()
  const answer = await tools.media_studio_inspiration.execute({ action: 'add', text: '用 AI 写周报', research: true })
  assert.equal(answer.ok, true)
  assert.equal(answer.work.topic, '用 AI 写周报')
  assert.deepEqual(started, [answer.work.id])
  const list = await tools.media_studio_inspiration.execute({ action: 'list', q: '周报' })
  assert.equal(list.items.length, 1)
  await close()
})

test('tools · 读写作品，改正文后进入写作中', async () => {
  const { studio, tools, close } = await setup()
  const { item } = await studio.works.create({ topic: '周报' })
  const updated = await tools.media_studio_work.execute({ action: 'update', id: item.id, patch: { body: '第一段' } })
  assert.equal(updated.item.stage, 'drafting')
  const read = await tools.media_studio_work.execute({ action: 'get', id: item.id })
  assert.equal(read.item.body, '第一段')
  const listed = await tools.media_studio_work.execute({ action: 'list' })
  assert.equal(listed.items[0].id, item.id)
  const added = await tools.media_studio_work.execute({ action: 'add_reference', id: item.id, url: 'https://a.com/1' })
  assert.equal(added.ok, true)
  assert.equal((await tools.media_studio_work.execute({ action: 'get', id: 'nope' })).ok, false)
  await close()
})

test('tools · 经验与未知动作', async () => {
  const { tools, close } = await setup()
  assert.equal((await tools.media_studio_lesson.execute({ action: 'add', text: '开头三秒给结论', kind: 'keep' })).ok, true)
  assert.equal((await tools.media_studio_lesson.execute({ action: 'list' })).items.length, 1)
  const unknown = await tools.media_studio_work.execute({ action: 'explode' })
  assert.equal(unknown.ok, false)
  assert.match(unknown.errors[0], /explode/u)
  await close()
})
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test test/lite-tools.test.mjs`
Expected: FAIL，报错 `Cannot find module`

- [ ] **Step 3: 实现 `lib/studio-tools.js`**

```js
/**
 * 轻量中枢的 Agent 工具：灵感、作品、经验各一个。
 *
 * 工具和页面走同一套服务，页面上被拒绝的输入，Agent 也绕不过去。右下角助手浮窗
 * 里的「左聊右改」就是靠 `media_studio_work` 的 get / update 实现的。
 *
 * @module dsh-vyra-media-studio/lib/studio-tools
 */

import { fail } from './outcome.js'

/** JSON Schema 的字符串字段。 */
const str = (description) => ({ type: 'string', description })

/** JSON Schema 的字符串数组字段。 */
const strs = (description) => ({ type: 'array', description, items: { type: 'string' } })

/** JSON Schema 的宽松对象字段。 */
const obj = (description, properties = {}) => ({ type: 'object', description, properties, additionalProperties: true })

/**
 * 构造工具定义。
 * @param {{ studio: object, runner: object }} deps - 工作区和研究引擎。
 * @returns {object[]} 交给 `ctx.tools.register` 的定义。
 */
export function buildStudioToolDefs({ studio, runner }) {
  const { inspirations, works, lessons } = studio

  /** 把异常变成工具结果，而不是让整轮对话失败。 */
  const wrap = (call) => async (input) => {
    try {
      return await call(input ?? {})
    } catch (error) {
      return { ok: false, errors: [error?.message ?? String(error)] }
    }
  }

  /** 作品列表里只给摘要，避免一次塞太多正文。 */
  const brief = (work) => ({
    id: work.id,
    topic: work.topic,
    title: work.title,
    stage: work.stage,
    research: work.research.status,
    references: work.references.length,
    updatedAt: work.updatedAt,
  })

  /** 不认识的动作。 */
  const unknown = (action) => fail(`不认识的 action：${action}`)

  return [
    {
      name: 'media_studio_inspiration',
      description: '「内容决策」里的灵感。add 记一条灵感（text 必填，可以带 link、tags；research 为 true 时会顺手转成作品，并在后台自动研究）；'
        + 'list 翻已有灵感，可以按关键词 q 或标签 tag 筛。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'list'] },
          text: str('灵感原文，一句话就够'),
          link: str('顺手附上的链接，可选'),
          tags: strs('标签，可选'),
          research: { type: 'boolean', description: '为 true 时记下后立刻在后台研究' },
          q: str('list 时的关键词'),
          tag: str('list 时只看这个标签'),
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结果') },
      execute: wrap(async (input) => {
        if (input.action === 'list') {
          return { ok: true, items: inspirations.list({ q: input.q, tag: input.tag }).slice(0, 30) }
        }
        if (input.action !== 'add') return unknown(input.action)
        const added = await inspirations.add(input)
        if (!added.ok || input.research !== true) return added
        const work = await works.fromInspiration(added.item.id)
        if (!work.ok) return work
        return { ok: true, item: added.item, work: brief(work.item), research: await runner.start(work.item.id) }
      }),
    },
    {
      name: 'media_studio_work',
      description: '「内容决策」里的作品：一篇内容的参考、写作思路、正文和复盘都在这里。'
        + 'list 看有哪些作品（可以按 stage 筛：idea / researched / drafting / published）；get 读一篇的全部内容；'
        + 'update 改 title、topic、body、stage 或 plan（angles、outline、titles、hooks 都是字符串数组）。用户在对话里让你改稿时，先 get 再 update body；'
        + 'research 在后台开始自动研究，过一会儿再 get 看 research.status；add_reference 往参考库加一条链接。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'update', 'research', 'add_reference'] },
          id: str('作品 id；list 以外的动作都要传'),
          stage: str('list 时只看这个阶段'),
          q: str('list 时的关键词'),
          patch: obj('update 要改的字段：title、topic、body、stage、plan'),
          url: str('add_reference 的链接'),
          title: str('add_reference 的标题，可选'),
          note: str('add_reference 的备注，可选'),
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结果') },
      execute: wrap(async (input) => {
        if (input.action === 'list') return { ok: true, items: works.list({ stage: input.stage, q: input.q }).map(brief) }
        if (input.action === 'get') {
          const item = works.get(input.id)
          return item ? { ok: true, item } : fail('作品不存在，先用 list 看看有哪些')
        }
        if (input.action === 'update') return works.update(input.id, input.patch ?? {})
        if (input.action === 'research') return runner.start(input.id)
        if (input.action === 'add_reference') return works.addReference(input.id, { url: input.url, title: input.title, note: input.note })
        return unknown(input.action)
      }),
    },
    {
      name: 'media_studio_lesson',
      description: '经验库：复盘沉淀下来的「有效」和「避免」两类经验，会自动带进之后的研究和写作。'
        + 'list 读；add 记一条（text 4 到 200 字，kind 是 keep 或 avoid）。记之前先问用户要不要记。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'add'] },
          text: str('一条能照着做的经验'),
          kind: { type: 'string', enum: ['keep', 'avoid'] },
          fromWorkId: str('来自哪篇作品，可选'),
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结果') },
      execute: wrap(async (input) => {
        if (input.action === 'list') return { ok: true, items: lessons.list() }
        if (input.action === 'add') return lessons.add({ text: input.text, kind: input.kind, fromWorkId: input.fromWorkId })
        return unknown(input.action)
      }),
    },
  ]
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test test/lite-tools.test.mjs`
Expected: PASS（4 个用例）

- [ ] **Step 5: 在 `index.js` 中改用新工具**

1）把 `import { buildToolDefs } from './lib/tool-defs.js'` 改为 `import { buildStudioToolDefs } from './lib/studio-tools.js'`。

2）把工具注册循环中的

```js
    for (const definition of buildToolDefs(service, agentReach, ctx)) {
```

改为

```js
    for (const definition of buildStudioToolDefs({ studio, runner })) {
```

- [ ] **Step 6: 重写 `preset/skills/media-studio/SKILL.md`**

```markdown
---
name: media-studio
description: Use when the user is working on self-media content in DSH — jotting an idea, researching what others wrote on a topic, drafting or revising a piece, or reviewing how a published piece did. Reads and writes the 内容决策 workspace.
---

# 内容决策

这个工作区帮作者把一句灵感变成一篇发得出去的内容，并把发布后的经验攒下来。主线只有四步：

```
记灵感 → 自动研究 → 写出来 → 复盘沉淀
```

没有门禁：不用先建账号、不用写定位，任何一步都可以直接做。

---

## 什么时候用哪个工具

| 用户说 | 用 |
|---|---|
| 「记一下：……」「我有个想法」 | `media_studio_inspiration`（action: add） |
| 「帮我研究一下这个选题」 | `media_studio_inspiration`（add，research: true）或 `media_studio_work`（research） |
| 「我之前记过什么」 | `media_studio_inspiration`（list） |
| 「看看我有哪些在写的」 | `media_studio_work`（list，stage: drafting） |
| 「把第二段改得口语一点」「标题换成第三个」 | 先 `media_studio_work`（get），再 `media_studio_work`（update） |
| 「这篇参考一下这个链接」 | `media_studio_work`（add_reference） |
| 「我总结出来……下次要注意」 | 先问用户要不要记，再 `media_studio_lesson`（add） |

---

## 几条规则

- **研究在后台跑。** `research` 立刻返回 `status: running`，不要干等；告诉用户可以先干别的，过一会儿用 `get` 看 `research.status`（`done` / `failed` / `interrupted`），失败时把 `research.error` 原话告诉用户。
- **改稿只改用户要求的部分。** `update` 的 `body` 会整体替换正文，先 `get` 拿到原文再改。页面上有「回到上一版」只针对页面里的 AI 按钮，你通过工具改的内容请在回复里说明改了哪里。
- **经验要用户点头。** 经验会带进以后所有的研究和写作，不要自作主张往里写。
- **工具的拒绝是真的拒绝。** 返回 `ok: false` 时把 `errors` 告诉用户，不要换个说法重试。

---

## 写钩子和标题之前，先读 `media-studio-hook-craft`

钩子和标题是两样东西。真要动手写的时候读 `media-studio-hook-craft`。
```

- [ ] **Step 7: 跑全部新测试和现有测试**

Run: `node --test "test/*.test.mjs"`
Expected: 全部 PASS（旧测试直接调用旧模块，不受工具注册改动影响）

- [ ] **Step 8: Commit**

```powershell
git add lib/studio-tools.js index.js preset/skills/media-studio/SKILL.md test/lite-tools.test.mjs
git commit -m "feat(media-studio): 用三个新 Agent 工具替换旧的十四个"
```

---

## 第一阶段完成标准

- [ ] `node --test "test/*.test.mjs"` 全部通过；
- [ ] 插件能启动（`test/e2e.test.mjs` 通过），旧数据库启动后 `settings.migratedAt` 有值；
- [ ] 新接口通过 `test/lite-routes.test.mjs` 覆盖；
- [ ] 前端还是旧界面（第二阶段切换）。
