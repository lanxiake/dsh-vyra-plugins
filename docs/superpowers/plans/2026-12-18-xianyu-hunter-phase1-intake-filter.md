# 闲鱼猎手第 1 期：立题与筛选 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把「研究对象」升级为「商机课题」：一句需求 → 结构化意图 → 最多 5 个搜索词 → 按完整意图三分类（直接竞品 / 替代品 / 无关），并在界面上用课题列表 + 七阶段导航把现有功能串起来；商品可点开看详情与改判。

**Architecture:** 新增三个纯函数模块：`lib/intent.js`（拆词、意图、规则判定，全插件唯一来源）、`lib/intake.js`（立题提示词与解析）、`lib/topics.js`（课题模型、迁移、合并去重）。`lib/relevance.js` 只负责调模型并退回 `intent.js` 规则。`lib/index.js` 新增 `topics.*` RPC；第 1 期 `subjects.json` 继续作为「每个搜索词的采集单元」，课题通过 `keywords[].subjectId` 引用，旧的报告、方案、监控按词照常工作。客户端拆成 `lib/ui/*.js` 片段，由 `scripts/build-client.mjs` 拼成宿主加载的 `lib/client.js`。

**Tech Stack:** Node ≥ 22 ESM、零外部依赖；React（宿主注入，`h = React.createElement`）；测试用 `node:assert/strict` 脚本 + jsdom 的 `tests/ui-check.mjs`。

**设计依据:** `docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md`、原型 `docs/superpowers/prototypes/2026-12-18-xianyu-hunter-lifecycle-prototype.html`。

## Global Constraints

- 回复与注释用中文；每个新函数写函数级注释（`/** ... */`）。
- 终端是 PowerShell：命令用 `;` 或 `&&`（PowerShell 7）连接，不要用 `\"` 转义。
- 所有命令默认在 `plugins/dsh-vyra-xianyu-hunter` 目录下执行：`Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-xianyu-hunter`。
- 仓库里有大量其他插件的未提交改动。**只能用明确路径提交**：`git add -- <路径...>; git commit -m "..." -- <路径...>`，绝不 `git add -A` / `git add .`。
- 第 1 期不改采集器（`collector/collect.py` 的 `is_related` 留到第 2 期两步采集时删）。
- `lib/client.js` 从 Task 8 起是**生成物**：只改 `lib/ui/*.js`，改完跑 `node scripts/build-client.mjs`。
- 不引入新依赖；`tests/ui-check.mjs` 用的 jsdom 来自 `~/.dsh/profiles/desktop/node_modules`（已存在）。

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `lib/intent.js` | 新建 | 需求拆分（共享后缀展开）、规则意图、搜索词规范化、`intentHash`、规则三分类、`titleTokens` |
| `lib/intake.js` | 新建 | 立题提示词、模型输出解析、规则兜底 |
| `lib/topics.js` | 新建 | 课题规范化、旧 subjects 迁移、跨词合并去重、分类计数、判定缓存键 |
| `lib/relevance.js` | 重写 | 分批调模型 + 退回规则；新增 `judgeItems`（三分类），保留 `classifyItems`（旧二分） |
| `lib/plan-ai.js` | 修改 | 删除本地 `keywordTokens`，改用 `intent.js` 的 `titleTokens` |
| `lib/writing-patterns.js` | 修改 | 删除没有调用方的 `keywordTokens` 与 `PLATFORM_WORDS` |
| `collector/relevance.py` | 删除 | 无任何引用 |
| `lib/store.js` | 修改 | 新增 `topics.json`、`judge-cache.json`、`judge-overrides.json` 读写 |
| `lib/index.js` | 修改 | `llmAndRoute`、`probeWords`、课题函数、`topics.*` RPC、报告按课题判定过滤 |
| `scripts/build-client.mjs` | 新建 | 拼接 `lib/ui/*.js` → `lib/client.js`，`--check` 校验 |
| `lib/ui/00-head.js`、`50-panel.js`、`90-register.js` | 新建（从 client.js 机械拆出） | 原客户端三段 |
| `lib/ui/20-topics.js` | 新建 | 课题列表、阶段导航、意图/搜索词编辑器、新课题弹窗、立题/采集/筛选阶段、商品详情抽屉 |
| `tests/intent-test.mjs`、`intake-test.mjs`、`judge-test.mjs`、`topics-test.mjs`、`topics-rpc-test.mjs` | 新建 | 单测与 RPC 测试 |
| `fixtures/topics.list.json` | 新建 | UI 检查夹具 |
| `tests/ui-check.mjs` | 修改 | 课题列表、阶段导航断言 |
| `tests/topics-ui-check.mjs` | 新建 | jsdom 交互冒烟：筛选、详情抽屉、立题、采集、新课题弹窗 |
| `package.json`、`README.md`、设计文档 | 修改 | 测试脚本、files、版本 0.6.0、说明 |

---

### Task 1: `lib/intent.js` —— 拆词与规则判定的唯一来源

**Files:**
- Create: `lib/intent.js`
- Test: `tests/intent-test.mjs`

**Constraints:** 纯函数，不读文件、不 import 其他 lib。

- [ ] **Step 1: 写失败的测试**

创建 `tests/intent-test.mjs`：

```js
// intent.js：共享后缀展开、规则意图、搜索词规范化、意图指纹、规则三分类。
import assert from 'node:assert/strict'
import {
  splitNeed, ruleIntent, ruleKeywords, normalizeIntent, normalizeKeywordPlan,
  intentHash, judgeByRule, titleTokens, MAX_KEYWORDS,
} from '../lib/intent.js'

/* 1. 拆需求：并列对象共享末尾的服务后缀 */
const SPLIT_CASES = [
  ['微信小程序、APP、网站代发布', ['微信小程序', 'APP', '网站'], '代发布'],
  ['微信小程序,APP/网站 代发布', ['微信小程序', 'APP', '网站'], '代发布'],
  ['闲鱼客服', ['闲鱼'], '客服'],
  ['抖音下载', ['抖音'], '下载'],
  ['小红书下载', ['小红书'], '下载'],
  ['闲鱼自动发货', ['闲鱼'], '自动发货'],
  ['AI短视频', ['AI短视频'], ''],
  ['我想做帮人把小程序上架的生意', ['我想做帮人把小程序上架的生意'], ''],
]
for (const [need, objects, core] of SPLIT_CASES) {
  assert.deepEqual(splitNeed(need), { objects, core }, `拆分：${need}`)
}

/* 2. 规则意图与搜索词 */
const dev = ruleIntent('微信小程序、APP、网站代发布')
assert.equal(dev.source, 'rule')
assert.equal(dev.form, 'service')
assert.ok(dev.coreSynonyms.includes('代上架'), '代发布的同义说法含代上架')
assert.ok(dev.mustHave.includes('代发布'))
assert.deepEqual(ruleKeywords(dev).map((k) => k.word), ['微信小程序代发布', 'APP代发布', '网站代发布'])
assert.ok(ruleKeywords(dev).every((k) => k.role === 'core' && k.enabled === true))
assert.equal(ruleIntent('小红书下载').form, 'tool')
assert.deepEqual(ruleKeywords(ruleIntent('AI短视频')).map((k) => k.word), ['AI短视频'])

/* 3. 模型给的意图：中英字段都认，缺的补默认 */
const fromAi = normalizeIntent({ 核心服务: '代发布', 服务对象: '微信小程序、APP', 排除: ['源码', '源码'], form: 'bad' }, '需求', 'ai')
assert.equal(fromAi.core, '代发布')
assert.deepEqual(fromAi.objects, ['微信小程序', 'APP'])
assert.deepEqual(fromAi.exclude, ['源码'])
assert.equal(fromAi.form, 'service', 'form 非法时按核心词猜')
assert.equal(fromAi.source, 'ai')
assert.equal(normalizeIntent({ source: 'manual' }, 'x', 'ai').source, 'manual')

/* 4. 搜索词：去重、核心词在前、最多 5 个、中文角色 */
const plan = normalizeKeywordPlan([
  { word: '软著代办', 角色: '相邻' },
  { word: '小程序代上架', role: 'core', reason: '卖家常用' },
  '小程序代上架',
  'a',
  'APP代上架', '网站代上线', '应用商店上架',
])
assert.equal(MAX_KEYWORDS, 5)
assert.equal(plan.length, 5)
assert.equal(plan[0].word, '小程序代上架')
assert.equal(plan.find((k) => k.word === '软著代办').role, 'adjacent')
assert.ok(!plan.some((k) => k.word === 'a'), '少于 2 字的词丢弃')

/* 5. 意图指纹：顺序无关、内容敏感 */
const h1 = intentHash({ core: '代发布', objects: ['APP', '网站'], exclude: [] })
assert.equal(h1, intentHash({ core: '代发布', objects: ['网站', 'APP'], exclude: [] }))
assert.notEqual(h1, intentHash({ core: '代发布', objects: ['APP', '网站'], exclude: ['源码'] }))
assert.match(h1, /^[0-9a-f]{8}$/)

/* 6. 规则三分类 */
const intent = { ...dev, exclude: ['小程序源码', 'APP会员'] }
const JUDGE_CASES = [
  ['微信小程序代上架 个人企业都可', 'direct'],
  ['APP应用商店代上架 华为小米vivo', 'direct'],
  ['网站上线部署 代上线 包备案指导', 'direct'],
  ['小程序上架全流程视频教程', 'alternative'],
  ['代发布朋友圈广告 文案代写', 'alternative'],
  ['微信小程序源码 商城 带后台', 'irrelevant'],
  ['XX APP 会员 VIP 年卡', 'irrelevant'],
  ['【直充】新浪微博vip会员月卡', 'irrelevant'],
  ['二手笔记本电脑 9成新', 'irrelevant'],
]
for (const [title, expected] of JUDGE_CASES) {
  const j = judgeByRule(intent, title)
  assert.equal(j.class, expected, `${title} → ${j.class}（${j.reason}）`)
  assert.ok(j.reason, '每条都有理由')
}
assert.equal(judgeByRule(intent, '微信小程序源码 商城').hard, true, '排除项是高置信结论')

const kf = ruleIntent('闲鱼客服')
assert.equal(judgeByRule(kf, '闲鱼AI客服自动回复 24h').class, 'direct')
assert.equal(judgeByRule(kf, '微博会员直充 不用联系客服').class, 'irrelevant')
assert.equal(judgeByRule(ruleIntent('抖音下载'), '抖音视频批量下载软件').class, 'direct')
assert.equal(judgeByRule(ruleIntent('AI短视频'), 'AI短视频一键生成工具').class, 'direct')

/* 7. 写法参考用的标题词元（原 plan-ai.js 的 keywordTokens，行为不变） */
assert.deepEqual(titleTokens('闲鱼客服'), { strict: ['闲鱼客服'], loose: ['客服'] })
assert.deepEqual(titleTokens(''), { strict: [], loose: [] })

console.log('intent-test ok')
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/intent-test.mjs`
Expected: FAIL，`Cannot find module ... lib/intent.js`

- [ ] **Step 3: 实现 `lib/intent.js`**

```js
/**
 * 商机课题的「意图」：一句需求 → 结构化意图 → 搜索词 / 规则三分类。
 *
 * 为什么单独成文件：拆词与「判同类」原来散在 relevance.js、relevance.py、plan-ai.js、
 * writing-patterns.js 四处，各写一套，互相不一致（「微信小程序、APP、网站代发布」
 * 被机械切成前 2 字 + 余下，后缀「代发布」只留给最后一段）。现在全插件只认这里。
 *
 * 纯函数：不读文件、不调模型。模型版意图由 intake.js 解析后交给 normalizeIntent。
 */

export const FORMS = ['resource', 'tool', 'service', 'other']
export const CLASSES = ['direct', 'alternative', 'irrelevant']
export const MAX_KEYWORDS = 5

/** 末段以这些词结尾时，视为前面各段共享的「核心服务」。按长度降序，保证最长匹配。 */
const SERVICE_SUFFIXES = [
  '代发布', '代上架', '代上线', '代部署', '代提交', '代开发', '代运营', '代办', '代做', '代写', '代改',
  '自动发货', '自动回复',
  '开发', '制作', '搭建', '定制', '设计', '维护', '部署', '安装', '上架', '发布',
  '下载', '教程', '模板', '源码', '客服',
].sort((a, b) => b.length - a.length)

/** 规则模式下核心服务的同义说法（模型模式由模型给 coreSynonyms） */
const CORE_SYNONYMS = {
  代发布: ['代上架', '代上线', '代提交', '代审核', '帮上架'],
  代上架: ['代发布', '代上线', '代提交', '帮上架'],
  代上线: ['代发布', '代上架', '代部署'],
  下载: ['解析', '提取', '保存', '去水印'],
  客服: ['自动回复', '机器人', '智能体'],
  自动发货: ['自动回复', '发货机器人'],
  开发: ['定制', '制作', '搭建'],
}

/** 服务对象在标题里的常见别名（键是小写规整后的对象） */
const OBJECT_ALIASES = {
  微信小程序: ['小程序'],
  app: ['应用', '安卓', 'ios', '苹果', '应用商店'],
  网站: ['网页', '官网', '域名', '服务器'],
}

/** 与任何课题都无关的高频噪声品类（只看标题前段；需求本身含这些词时不算） */
const HARD_NOISE = [
  ['微博', ['微博', 'weibo']],
  ['影音会员', ['vip会员', '会员月卡', '会员年卡', '会员直充', '直充会员', '音乐会员', '视频会员']],
  ['话费流量', ['话费', '流量卡', '流量包', '手机充值']],
  ['快递外卖', ['菜鸟裹裹', '丰巢', '寄件券', '外卖券']],
  ['游戏点卡', ['q币', '点卡', '游戏充值']],
]

/** 只有服务对象、又出现这些词时，归为替代形态 */
const DEFAULT_ALTERNATIVES = ['教程', '源码', '模板', '课程', '资料', '软件']

/** 平台词：说明「在哪卖」，不单独作判据 */
const PLATFORM_WORDS = ['闲鱼', '淘宝', '拼多多', '抖音', '快手', '小红书']

/** 去空白 + 小写，标题与词表统一口径 */
export function norm(text) {
  return String(text || '').replace(/\s+/g, '').toLowerCase()
}

/** 字符串或数组 → 去空、去重（按 norm）的字符串数组 */
function toList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[、，,/\n]+/)
  const seen = new Set()
  const out = []
  for (const v of raw) {
    const s = String(v ?? '').trim()
    if (!s || seen.has(norm(s))) continue
    seen.add(norm(s))
    out.push(s)
  }
  return out
}

/** 按核心服务猜商品形态 */
function guessForm(core) {
  if (!core) return 'other'
  if (core.startsWith('代') || ['开发', '制作', '搭建', '定制', '设计', '维护', '部署', '安装', '上架', '发布', '客服'].includes(core)) return 'service'
  if (['教程', '模板', '源码'].includes(core)) return 'resource'
  if (['下载', '自动发货', '自动回复'].includes(core)) return 'tool'
  return 'other'
}

/** 没给判定标准时的一句话默认值 */
function defaultMustHave(core, objects) {
  if (core && objects.length) return `标题同时体现「${core}」与任一服务对象（${objects.join('、')}）`
  if (core) return `标题体现「${core}」`
  if (objects.length) return `标题体现「${objects.join('、')}」`
  return ''
}

/**
 * 拆需求：按 、，,/|；和空白分段；末段以服务后缀结尾（或末段就是后缀）时，
 * 把后缀当作各段共享的核心服务，从每段末尾剥掉。
 * @param {string} need
 * @returns {{objects: string[], core: string}}
 */
export function splitNeed(need) {
  const segments = String(need || '').split(/[、，,/|；;\s]+/).map((s) => s.trim()).filter(Boolean)
  if (!segments.length) return { objects: [], core: '' }
  const last = segments[segments.length - 1]
  if (segments.length > 1 && SERVICE_SUFFIXES.includes(last)) {
    return { objects: toList(segments.slice(0, -1)), core: last }
  }
  const core = SERVICE_SUFFIXES.find((s) => last.endsWith(s) && last.length > s.length) || ''
  if (!core) return { objects: toList(segments), core: '' }
  const objects = segments.map((s) => (s.endsWith(core) && s.length > core.length ? s.slice(0, -core.length) : s))
  return { objects: toList(objects), core }
}

/**
 * 规范化意图：模型输出（中英字段均可）或手改结果 → 固定形状。
 * @param {object} raw
 * @param {string} need 需求原话（永不改写）
 * @param {'ai'|'rule'|'manual'} fallbackSource raw 里没有合法 source 时用它
 */
export function normalizeIntent(raw, need, fallbackSource = 'ai') {
  const r = raw && typeof raw === 'object' ? raw : {}
  const core = String(r.core ?? r.核心服务 ?? '').trim()
  const objects = toList(r.objects ?? r.服务对象)
  return {
    need: String(need ?? r.need ?? '').trim(),
    core,
    coreSynonyms: toList(r.coreSynonyms ?? r.同义说法).filter((w) => norm(w) !== norm(core)),
    objects,
    form: FORMS.includes(r.form) ? r.form : guessForm(core),
    mustHave: String(r.mustHave ?? r.必须满足 ?? '').trim() || defaultMustHave(core, objects),
    alternatives: toList(r.alternatives ?? r.替代形态),
    exclude: toList(r.exclude ?? r.排除),
    buyer: String(r.buyer ?? r.目标买家 ?? '').trim(),
    source: ['ai', 'rule', 'manual'].includes(r.source) ? r.source : fallbackSource,
  }
}

/** 无模型时的意图：拆需求 + 同义词表 + 形态猜测 */
export function ruleIntent(need) {
  const text = String(need || '').trim()
  const { objects, core } = splitNeed(text)
  return normalizeIntent({ core, coreSynonyms: CORE_SYNONYMS[core] || [], objects, source: 'rule' }, text, 'rule')
}

/**
 * 搜索词规范化：去重、丢弃少于 2 字的、核心词排在相邻词前、最多 max 个。
 * @returns {Array<{word:string, role:'core'|'adjacent', reason:string, enabled:boolean}>}
 */
export function normalizeKeywordPlan(list, max = MAX_KEYWORDS) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    const r = typeof raw === 'string' ? { word: raw } : raw || {}
    const word = String(r.word ?? r.词 ?? '').trim().slice(0, 20)
    if (word.length < 2 || seen.has(norm(word))) continue
    seen.add(norm(word))
    const roleRaw = r.role ?? r.角色
    out.push({
      word,
      role: roleRaw === 'adjacent' || roleRaw === '相邻' ? 'adjacent' : 'core',
      reason: String(r.reason ?? r.理由 ?? '').trim().slice(0, 60),
      enabled: r.enabled !== false,
    })
  }
  const core = out.filter((k) => k.role === 'core')
  const adjacent = out.filter((k) => k.role === 'adjacent')
  return [...core, ...adjacent].slice(0, max)
}

/** 规则搜索词：每个服务对象拼上核心服务；没有核心服务就用对象本身 */
export function ruleKeywords(intent) {
  const i = intent || {}
  const objects = Array.isArray(i.objects) ? i.objects : []
  const words = i.core ? objects.map((o) => `${o}${i.core}`) : objects.length ? objects : [i.need]
  return normalizeKeywordPlan(words.map((word) => ({ word, role: 'core', reason: '按需求原话拆分' })))
}

/**
 * 意图指纹（FNV-1a 32 位）：判定相关字段的内容一变，判定缓存键就变。
 * 数组按规整后排序，顺序不同不算变化。
 */
export function intentHash(intent) {
  const i = intent || {}
  const sorted = (list) => toList(list).map(norm).sort()
  const body = JSON.stringify([
    norm(i.core), sorted(i.coreSynonyms), sorted(i.objects),
    String(i.mustHave || ''), sorted(i.alternatives), sorted(i.exclude),
  ])
  let h = 0x811c9dc5
  for (let k = 0; k < body.length; k += 1) {
    h ^= body.charCodeAt(k)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** 服务对象 → 标题里可能出现的全部写法（原词、别名、去平台词后的核心） */
function objectTerms(objects) {
  const out = new Set()
  for (const o of objects || []) {
    const n = norm(o)
    if (!n) continue
    out.add(n)
    for (const a of OBJECT_ALIASES[n] || []) out.add(norm(a))
    let bare = n
    for (const p of PLATFORM_WORDS) bare = bare.split(p).join('')
    if (bare !== n && bare.length >= 2) out.add(bare)
  }
  return [...out]
}

/**
 * 规则三分类（模型不可用或漏答时的兜底）。
 * 顺序：排除项 → 无关品类 → 核心+对象（直接竞品）→ 对象+替代词 → 只命中一边（存疑，归替代品）→ 都没命中（无关）。
 * @returns {{class:'direct'|'alternative'|'irrelevant', reason:string, hard?:boolean}}
 *   hard=true 表示高置信的「无关」（排除项 / 噪声品类），旧二分筛选只信这类结论
 */
export function judgeByRule(intent, title) {
  const i = intent || {}
  const t = norm(title)
  const head = t.slice(0, 30)
  const need = norm(i.need)
  for (const w of i.exclude || []) {
    if (w && t.includes(norm(w))) return { class: 'irrelevant', reason: `命中排除项「${w}」`, hard: true }
  }
  for (const [label, words] of HARD_NOISE) {
    for (const w of words) {
      if (need.includes(w)) continue
      if (head.includes(w)) return { class: 'irrelevant', reason: `无关品类：${label}`, hard: true }
    }
  }
  const coreTerms = toList([i.core, ...(i.coreSynonyms || [])]).map(norm)
  const objTerms = objectTerms(i.objects)
  const hitCore = coreTerms.find((w) => t.includes(w))
  const hitObj = objTerms.find((w) => t.includes(w))
  if (!coreTerms.length) {
    return hitObj
      ? { class: 'direct', reason: `命中「${hitObj}」` }
      : { class: 'irrelevant', reason: '没有命中需求里的任何词' }
  }
  if (hitCore && (hitObj || !objTerms.length)) {
    return { class: 'direct', reason: hitObj ? `同时命中「${hitCore}」与「${hitObj}」` : `命中「${hitCore}」` }
  }
  const alt = toList([...(i.alternatives || []), ...DEFAULT_ALTERNATIVES]).map(norm).find((w) => t.includes(w))
  if (hitObj && alt) return { class: 'alternative', reason: `替代形态：${alt}` }
  if (hitCore) return { class: 'alternative', reason: `存疑：有「${hitCore}」但没提服务对象` }
  if (hitObj) return { class: 'alternative', reason: `存疑：只提到「${hitObj}」，没体现「${i.core}」` }
  return { class: 'irrelevant', reason: '既没有核心服务也没有服务对象' }
}

/**
 * 写法参考挑样本用的词元（原 plan-ai.js 的 keywordTokens，行为不变）：
 * ≥3 字的作强判据；去掉平台词后只剩 2 字的作弱判据（要出现在标题前段）。
 * @returns {{strict: string[], loose: string[]}}
 */
export function titleTokens(keyword) {
  const kw = String(keyword || '').trim()
  if (!kw) return { strict: [], loose: [] }
  const parts = kw.split(/[、，,/\s|]+/).filter((t) => t.length >= 2)
  const strict = new Set()
  const loose = new Set()
  for (const p of parts.length ? parts : [kw]) {
    let core = p
    for (const w of PLATFORM_WORDS) core = core.split(w).join('')
    if (core.length >= 3) {
      strict.add(core)
      for (let i = 0; i + 3 <= core.length; i += 1) strict.add(core.slice(i, i + 3))
    } else if (core.length === 2) {
      loose.add(core)
    }
    if (p.length >= 3) strict.add(p)
  }
  return { strict: [...strict], loose: [...loose] }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `node tests/intent-test.mjs`
Expected: `intent-test ok`。若某条三分类断言失败，先看报错里的 reason，只调词表（`SERVICE_SUFFIXES` / `CORE_SYNONYMS` / `OBJECT_ALIASES`），不要改判定顺序。

- [ ] **Step 5: 提交**

```powershell
git add -- lib/intent.js tests/intent-test.mjs
git commit -m "feat(hunter): intent.js 统一拆词与规则三分类" -- lib/intent.js tests/intent-test.mjs
```

---

### Task 2: `lib/intake.js` —— 立题提示词与解析

**Files:**
- Create: `lib/intake.js`
- Test: `tests/intake-test.mjs`

- [ ] **Step 1: 写失败的测试**

创建 `tests/intake-test.mjs`：

```js
// intake.js：立题提示词要教会模型共享后缀；解析要能补齐模型漏掉的字段。
import assert from 'node:assert/strict'
import { buildIntakeMessages, parseIntake, ruleIntake } from '../lib/intake.js'

const need = '微信小程序、APP、网站代发布'

const { system, user } = buildIntakeMessages(need)
assert.ok(system.includes('共享'), '提示词讲共享后缀')
assert.ok(system.includes('不能被拆散'), '提示词禁止拆散核心服务')
assert.ok(system.includes('最多 5 个'), '搜索词上限 5')
assert.ok(user.includes(need))

const raw = `好的：\n\`\`\`json\n${JSON.stringify({
  core: '代发布',
  coreSynonyms: ['代上架', '代上线'],
  objects: ['微信小程序', 'APP', '网站'],
  form: 'service',
  mustHave: '替别人把成品发布上架',
  alternatives: ['上架教程'],
  exclude: ['小程序源码'],
  buyer: '个人开发者',
  keywords: [
    { word: '小程序代上架', role: 'core', reason: '卖家常用说法' },
    { word: 'APP代上架', role: 'core' },
    { word: '软著代办', role: 'adjacent' },
    { word: '小程序代上架', role: 'core' },
  ],
})}\n\`\`\``
const parsed = parseIntake(raw, need)
assert.equal(parsed.intent.source, 'ai')
assert.equal(parsed.intent.need, need)
assert.equal(parsed.intent.core, '代发布')
assert.deepEqual(parsed.intent.exclude, ['小程序源码'])
assert.deepEqual(parsed.keywords.map((k) => k.word), ['小程序代上架', 'APP代上架', '软著代办'])
assert.equal(parsed.keywords[2].role, 'adjacent')

const thin = parseIntake('{"core":"代发布"}', need)
assert.deepEqual(thin.intent.objects, ['微信小程序', 'APP', '网站'], '模型漏了服务对象 → 用规则补')
assert.deepEqual(thin.keywords.map((k) => k.word), ['微信小程序代发布', 'APP代发布', '网站代发布'], '模型漏了搜索词 → 用规则补')

assert.equal(parseIntake('不是 JSON', need), null)
assert.equal(parseIntake('{坏的 json}', need), null)

const rule = ruleIntake(need)
assert.equal(rule.intent.source, 'rule')
assert.equal(rule.keywords.length, 3)

console.log('intake-test ok')
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/intake-test.mjs`
Expected: FAIL，找不到 `lib/intake.js`

- [ ] **Step 3: 实现 `lib/intake.js`**

```js
/**
 * 立题：一句需求 → 结构化意图 + 最多 5 个搜索词。
 *
 * 模型负责「懂行」（同义说法、相邻词、排除项），规则负责兜底：
 * 模型漏掉的服务对象 / 搜索词用 intent.js 的规则结果补齐，模型完全失败时整体退回规则。
 */

import { MAX_KEYWORDS, normalizeIntent, normalizeKeywordPlan, ruleIntent, ruleKeywords } from './intent.js'

/** 构造立题提示词：重点教共享后缀展开与核心服务不可拆 */
export function buildIntakeMessages(need) {
  const system = [
    '你是闲鱼商机研究员。用户给一句需求，你把它整理成结构化意图，并给出在闲鱼上搜索用的词。',
    '',
    '拆分规则（最重要）：',
    '1. 「A、B、C + 服务」这种并列写法，服务是共享的：「微信小程序、APP、网站代发布」= 对微信小程序、APP、网站三个对象做「代发布」，不是三件互不相干的东西。',
    '2. 核心服务不能被拆散：「代发布」不能变成「代」和「发布」。',
    '3. 搜索词要像买家在闲鱼会搜的说法，2–10 个字；不要把整句需求当搜索词。',
    `4. 搜索词最多 ${MAX_KEYWORDS} 个：role=core 直接对应需求；role=adjacent 是同一批买家会搜的相邻说法（同义、上下游）。`,
    '5. coreSynonyms 写闲鱼卖家真实在用的同义说法（例如 代发布 ≈ 代上架 ≈ 代上线）。',
    '6. exclude 写容易混进搜索结果、但不是这门生意的东西（例如源码出售、会员充值）。',
    '',
    '只输出 JSON，不要解释。格式：',
    '{"core":"代发布","coreSynonyms":["代上架"],"objects":["微信小程序","APP","网站"],"form":"service",',
    '"mustHave":"一句话：标题满足什么才算同一门生意","alternatives":["上架教程"],"exclude":["小程序源码"],"buyer":"目标买家",',
    '"keywords":[{"word":"小程序代上架","role":"core","reason":"一句话理由"}]}',
    'form 只能是 resource（资料资源）/ tool（工具软件）/ service（人工服务）/ other。',
  ].join('\n')
  return { system, user: `需求：「${String(need || '').trim()}」` }
}

/**
 * 解析模型输出。抠不出 JSON 返回 null（调用方退回 ruleIntake）。
 * @returns {{intent: object, keywords: Array}|null}
 */
export function parseIntake(raw, need) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed = null
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const rule = ruleIntent(need)
  const intent = normalizeIntent({
    ...parsed,
    core: String(parsed.core ?? parsed.核心服务 ?? '').trim() || rule.core,
    objects: Array.isArray(parsed.objects) && parsed.objects.length ? parsed.objects : rule.objects,
    source: 'ai',
  }, need, 'ai')
  const keywords = normalizeKeywordPlan(parsed.keywords ?? parsed.搜索词)
  return { intent, keywords: keywords.length ? keywords : ruleKeywords(intent) }
}

/** 模型不可用时的立题结果 */
export function ruleIntake(need) {
  const intent = ruleIntent(need)
  return { intent, keywords: ruleKeywords(intent) }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `node tests/intake-test.mjs`
Expected: `intake-test ok`

- [ ] **Step 5: 提交**

```powershell
git add -- lib/intake.js tests/intake-test.mjs
git commit -m "feat(hunter): 立题提示词与解析（意图 + 最多 5 个词）" -- lib/intake.js tests/intake-test.mjs
```

---

### Task 3: 重写 `lib/relevance.js` —— 按意图三分类，规则只来自 intent.js

**Files:**
- Modify (整体替换): `lib/relevance.js`
- Test: `tests/judge-test.mjs`（新建）、`tests/relevance-test.mjs`（不改，必须继续通过）

- [ ] **Step 1: 写失败的测试**

创建 `tests/judge-test.mjs`：

```js
// relevance.judgeItems：按课题完整意图三分类；模型失败 / 漏答 / 乱答都退回规则。
import assert from 'node:assert/strict'
import { buildJudgeMessages, parseJudgePayload, judgeItems } from '../lib/relevance.js'
import { ruleIntent } from '../lib/intent.js'

const intent = { ...ruleIntent('微信小程序、APP、网站代发布'), exclude: ['小程序源码'] }
const items = [
  { itemId: 'a', title: '微信小程序代上架 个人企业都可' },
  { itemId: 'b', title: '小程序上架全流程视频教程' },
  { itemId: 'c', title: '微信小程序源码 商城 带后台' },
]
const route = { provider: 'p', model: 'm' }

/** 假模型通道：reply 可以是字符串、Error 或返回它们的函数 */
function llmOf(reply) {
  return {
    calls: 0,
    stream() {
      this.calls += 1
      const out = typeof reply === 'function' ? reply() : reply
      return (async function* () {
        if (out instanceof Error) throw out
        yield { type: 'text-delta', text: out }
      })()
    },
  }
}

/* 1. 提示词带完整意图，而不是单个词 */
const { system, user } = buildJudgeMessages(intent, items)
assert.ok(system.includes('direct') && system.includes('alternative') && system.includes('irrelevant'))
assert.ok(user.includes('需求原文：微信小程序、APP、网站代发布'))
assert.ok(user.includes('核心服务：代发布'))
assert.ok(user.includes('服务对象：微信小程序、APP、网站'))
assert.ok(user.includes('排除：小程序源码'))
assert.ok(user.includes('1. 微信小程序代上架'))

/* 2. 解析：包裹格式能抠、未知分类丢弃、坏输入 null */
const parsed = parseJudgePayload('```json\n{"results":[{"i":1,"class":"direct","reason":"代上架"},{"i":2,"class":"maybe"}]}\n```')
assert.deepEqual(parsed, [{ i: 1, class: 'direct', reason: '代上架' }])
assert.equal(parseJudgePayload('没有 JSON'), null)
assert.equal(parseJudgePayload('{"results":[{"i":1,"class":"nope"}]}'), null)

/* 3. 没有模型 → 规则 */
const noLlm = await judgeItems(null, null, intent, items)
assert.equal(noLlm.mode, 'rule')
assert.deepEqual(noLlm.items.map((x) => x.class), ['direct', 'alternative', 'irrelevant'])
assert.deepEqual(noLlm.stats, { total: 3, direct: 1, alternative: 1, irrelevant: 1, byAi: 0, byRule: 3 })
assert.equal(noLlm.items[0].itemId, 'a', '原字段保留')

/* 4. 模型正常作答 → 用模型结论 */
const good = llmOf(JSON.stringify({ results: [
  { i: 1, class: 'direct', reason: '代上架服务' },
  { i: 2, class: 'direct', reason: '含代上架' },
  { i: 3, class: 'irrelevant', reason: '卖源码' },
] }))
const aiOut = await judgeItems(good, route, intent, items)
assert.equal(aiOut.mode, 'ai')
assert.deepEqual(aiOut.items.map((x) => [x.class, x.judgeMode]), [['direct', 'ai'], ['direct', 'ai'], ['irrelevant', 'ai']])

/* 5. 模型漏答 → 漏的那条用规则补 */
const partial = await judgeItems(llmOf('{"results":[{"i":1,"class":"direct","reason":"是"}]}'), route, intent, items)
assert.equal(partial.mode, 'ai')
assert.deepEqual(partial.items.map((x) => x.judgeMode), ['ai', 'rule', 'rule'])

/* 6. 模型抛错 / 乱答 → 整批规则 */
const thrown = await judgeItems(llmOf(new Error('boom')), route, intent, items)
assert.equal(thrown.mode, 'rule')
const garbage = await judgeItems(llmOf('我不会 JSON'), route, intent, items)
assert.equal(garbage.stats.byRule, 3)

console.log('judge-test ok')
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/judge-test.mjs`
Expected: FAIL，`buildJudgeMessages` 不是导出项

- [ ] **Step 3: 整体替换 `lib/relevance.js`**

```js
/**
 * AI 辅助判定：调模型给商品分类，失败就退回 intent.js 的确定性规则。
 *
 * 为什么需要 AI：中文商品标题表达极不固定。手写规则试了四版都顾此失彼：
 *   - 关键词「闲鱼客服」扩展出「客服」后，微博会员标题里的「联系客服」话术让它判为相关
 *   - 要求整串「抖音下载」出现，导致「抖音视频批量下载」全被误杀
 *   - 只要抓到关键词就放行，微博会员标题里含「闲鱼」字样又绕过去
 * 这些是语义判断问题，规则写不完。
 *
 * 设计原则：
 *   1. AI 只做「分类」，不产出数字——避免编造
 *   2. AI 失败/超时/返回格式不对 → 自动退回确定性规则，绝不阻断采集
 *   3. 每条判定都带理由，人能复核
 *   4. 拆词与规则判定只在 intent.js，这里不再有第二套
 *
 * 两个入口：
 *   - judgeItems(llm, route, intent, items)：按课题完整意图三分类（direct / alternative / irrelevant）
 *   - classifyItems(llm, route, keyword, items)：旧的「相关 / 不相关」二分，供 items.filter 使用
 */

import { CLASSES, judgeByRule, ruleIntent } from './intent.js'

const BATCH_SIZE = 20 // 一次最多判多少条，控制 prompt 长度
const CLASSIFY_TIMEOUT_MS = 20_000

/** 模型通道是否可用 */
function canAsk(llm, route) {
  return Boolean(llm && typeof llm.stream === 'function' && route)
}

/** 发一批 prompt 拿回全文；超时或异常一律返回空串，由调用方退回规则 */
async function askBatch(llm, route, { system, user }, timeoutMs) {
  let timer = null
  try {
    const controller = new AbortController()
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        try { controller.abort() } catch { /* 已结束 */ }
        resolve('')
      }, timeoutMs)
      if (typeof timer?.unref === 'function') timer.unref()
    })
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      system,
      signal: controller.signal,
    })
    const collect = (async () => {
      let text = ''
      for await (const chunk of stream) {
        if (chunk && chunk.type === 'text-delta') text += String(chunk.text ?? '')
      }
      return text
    })()
    return await Promise.race([collect, timeout])
  } catch {
    return ''
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 从模型输出里抠出 results 数组（模型常包 ```json 或加前言）；抠不到返回 null */
function extractResults(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(text.slice(start, end + 1).replace(/```json|```/g, '').trim())
    const results = Array.isArray(parsed?.results) ? parsed.results : []
    return results.length ? results : null
  } catch {
    return null
  }
}

/**
 * 分批问模型并逐条合并；整批失败或漏答的条目用 fallback 补。
 * @param {{build:(batch:Array)=>{system:string,user:string}, parse:(raw:string)=>Array|null,
 *          fallback:(item:object)=>object, timeoutMs:number}} opts
 * @returns {Promise<Array<object>>} 每条 = 原 item + 结论 + judgeMode
 */
async function judgeInBatches(llm, route, items, { build, parse, fallback, timeoutMs }) {
  const out = []
  const viaRule = (it) => out.push({ ...it, ...fallback(it), judgeMode: 'rule' })
  if (!canAsk(llm, route)) {
    items.forEach(viaRule)
    return out
  }
  for (let offset = 0; offset < items.length; offset += BATCH_SIZE) {
    const batch = items.slice(offset, offset + BATCH_SIZE)
    const results = parse(await askBatch(llm, route, build(batch), timeoutMs))
    if (!results) {
      batch.forEach(viaRule)
      continue
    }
    const byIndex = new Map(results.map((r) => [r.i, r]))
    batch.forEach((it, k) => {
      const r = byIndex.get(k + 1)
      if (!r) return viaRule(it)
      const { i, ...verdict } = r
      out.push({ ...it, ...verdict, reason: verdict.reason || 'AI 判定', judgeMode: 'ai' })
    })
  }
  return out
}

/* ---------------- 旧二分：相关 / 不相关 ---------------- */

/** 旧二分的规则兜底：只剔除高置信噪声（排除项 / 无关品类），宁可漏杀不可错杀 */
function fallbackJudge(keyword, item) {
  const j = judgeByRule(ruleIntent(keyword), item.title)
  return j.hard ? { relevant: false, reason: j.reason } : { relevant: true, reason: `规则放行（${j.reason}）` }
}

/** 构造二分 prompt：要求模型只输出 JSON，且必须给理由 */
export function buildClassifyMessages(keyword, items) {
  const lines = items.map((it, i) => `${i + 1}. ${String(it.title || '').slice(0, 80)}`)
  const system = [
    '你是一个电商商品相关性判别器。',
    '任务：判断每条商品是否与搜索关键词属于同一类商品。',
    '',
    '判定标准：',
    '- 「相关」= 卖的是关键词所指的东西本身，或实现同样目的的直接替代品',
    '- 「不相关」= 只是标题里碰巧出现了关键词的字，但卖的是别的东西',
    '- 例：搜「闲鱼客服」，卖「闲鱼客服自动回复工具」= 相关；',
    '  卖「微博VIP会员」即使描述里提到客服 = 不相关',
    '- 例：搜「抖音下载」，卖「抖音视频批量下载软件」= 相关（中间夹字不影响）',
    '- 拿不准就判相关，并在 reason 里写「存疑」',
    '',
    '只输出 JSON，不要任何解释文字。格式：',
    '{"results":[{"i":1,"relevant":true,"reason":"一句话理由"}]}',
  ].join('\n')
  const user = `关键词：「${keyword}」\n\n待判定的商品标题：\n${lines.join('\n')}`
  return { system, user }
}

/** 解析二分结果 */
export function parseClassifyPayload(raw) {
  const results = extractResults(raw)
  if (!results) return null
  return results
    .map((r) => ({ i: Number(r.i), relevant: r.relevant === true, reason: String(r.reason || '').slice(0, 60) }))
    .filter((r) => Number.isFinite(r.i) && r.i > 0)
}

/**
 * 旧二分入口：给一批 item 打相关性标签。
 * @returns {Promise<{mode:'ai'|'rule', items:Array, stats:object}>}
 */
export async function classifyItems(llm, route, keyword, items, { timeoutMs = CLASSIFY_TIMEOUT_MS } = {}) {
  const list = Array.isArray(items) ? items : []
  const judged = await judgeInBatches(llm, route, list, {
    build: (batch) => buildClassifyMessages(keyword, batch),
    parse: parseClassifyPayload,
    fallback: (it) => fallbackJudge(keyword, it),
    timeoutMs,
  })
  const stats = { total: list.length, relevant: 0, dropped: 0, byAi: 0, byRule: 0 }
  for (const j of judged) {
    if (j.relevant) stats.relevant += 1
    else stats.dropped += 1
    if (j.judgeMode === 'ai') stats.byAi += 1
    else stats.byRule += 1
  }
  return { mode: stats.byAi > 0 ? 'ai' : 'rule', items: judged, stats }
}

/* ---------------- 课题三分类 ---------------- */

/** 构造三分类 prompt：输入是课题完整意图，不是单个搜索词 */
export function buildJudgeMessages(intent, items) {
  const i = intent || {}
  const list = (v) => (Array.isArray(v) && v.length ? v.join('、') : '（无）')
  const lines = items.map((it, k) => `${k + 1}. ${String(it.title || '').slice(0, 80)}`)
  const system = [
    '你是闲鱼商品分类员。我给你一个商机课题的意图和一批商品标题，逐条判断属于哪一类：',
    '- direct：卖的就是课题要做的这门生意（核心服务与服务对象都对得上）',
    '- alternative：同一批买家可能买它来替代（教程、源码、工具、相邻服务），或拿不准的',
    '- irrelevant：只是碰巧出现了字，卖的是别的东西',
    '命中「排除」的一律 irrelevant。拿不准时判 alternative，并在 reason 里写「存疑」。',
    '',
    '只输出 JSON，不要解释。格式：',
    '{"results":[{"i":1,"class":"direct","reason":"一句话理由"}]}',
  ].join('\n')
  const syn = Array.isArray(i.coreSynonyms) && i.coreSynonyms.length ? `（同义：${i.coreSynonyms.join('、')}）` : ''
  const user = [
    `需求原文：${i.need || ''}`,
    `核心服务：${i.core || '（无）'}${syn}`,
    `服务对象：${list(i.objects)}`,
    `判定标准：${i.mustHave || '（无）'}`,
    `替代形态：${list(i.alternatives)}`,
    `排除：${list(i.exclude)}`,
    '',
    '待判定的商品标题：',
    ...lines,
  ].join('\n')
  return { system, user }
}

/** 解析三分类结果；未知分类的条目丢弃，全部无效返回 null */
export function parseJudgePayload(raw) {
  const results = extractResults(raw)
  if (!results) return null
  const out = results
    .map((r) => ({ i: Number(r.i), class: String(r.class || '').trim(), reason: String(r.reason || '').slice(0, 60) }))
    .filter((r) => Number.isFinite(r.i) && r.i > 0 && CLASSES.includes(r.class))
  return out.length ? out : null
}

/**
 * 课题三分类入口。
 * @returns {Promise<{mode:'ai'|'rule', items:Array, stats:{total,direct,alternative,irrelevant,byAi,byRule}}>}
 */
export async function judgeItems(llm, route, intent, items, { timeoutMs = CLASSIFY_TIMEOUT_MS } = {}) {
  const list = Array.isArray(items) ? items : []
  const judged = await judgeInBatches(llm, route, list, {
    build: (batch) => buildJudgeMessages(intent, batch),
    parse: parseJudgePayload,
    fallback: (it) => {
      const j = judgeByRule(intent, it.title)
      return { class: j.class, reason: j.reason }
    },
    timeoutMs,
  })
  const stats = { total: list.length, direct: 0, alternative: 0, irrelevant: 0, byAi: 0, byRule: 0 }
  for (const j of judged) {
    stats[j.class] += 1
    if (j.judgeMode === 'ai') stats.byAi += 1
    else stats.byRule += 1
  }
  return { mode: stats.byAi > 0 ? 'ai' : 'rule', items: judged, stats }
}
```

- [ ] **Step 4: 运行新旧测试**

Run: `node tests/judge-test.mjs; node tests/relevance-test.mjs`
Expected: `judge-test ok`；`relevance-test` 输出「全部通过」。（`relevance-test` 第 3 段依赖本机 `~/.dsh/xianyu-hunter/data/snapshots-2026-12-10.jsonl`；文件不存在时 `realItems` 为空，「规则模式能剔除微博会员」会失败——这是测试本身的环境依赖，先确认该文件存在再判断。）

- [ ] **Step 5: 提交**

```powershell
git add -- lib/relevance.js tests/judge-test.mjs
git commit -m "feat(hunter): 按课题意图三分类，规则兜底统一走 intent.js" -- lib/relevance.js tests/judge-test.mjs
```

---

### Task 4: 删除重复拆词逻辑

**Files:**
- Modify: `lib/plan-ai.js`（删本地 `PLATFORM_WORDS` 与 `keywordTokens`）
- Modify: `lib/writing-patterns.js`（删没有调用方的 `PLATFORM_WORDS` 与 `keywordTokens`）
- Delete: `collector/relevance.py`
- Modify: `package.json`（`files` 去掉 `collector/relevance.py`）

- [ ] **Step 1: 改 `lib/plan-ai.js`**

在 `import { renderCorpus } from './corpus.js'` 下一行加：

```js
import { titleTokens } from './intent.js'
```

删除这一段（`const PLATFORM_WORDS = ...` 到 `keywordTokens` 函数结束的 `}`）：

```js
const PLATFORM_WORDS = ['闲鱼', '淘宝', '拼多多', '抖音', '快手', '小红书']

/** 关键词拆词：≥3 字的作强判据，2 字词要出现在标题前段 */
function keywordTokens(keyword) {
  ...
  return { strict: [...strict], loose: [...loose] }
}
```

把 `pickSamples` 里的

```js
  const { strict, loose } = keywordTokens(keyword)
```

改为

```js
  const { strict, loose } = titleTokens(keyword)
```

- [ ] **Step 2: 改 `lib/writing-patterns.js`**

删除从注释 `/**\n * 把关键词拆成用于判相关的词元。` 开始、到 `keywordTokens` 函数结束 `}` 为止的整段（含 `const PLATFORM_WORDS = [...]`）。该函数在全插件没有调用方（`rg keywordTokens lib` 只剩 plan-ai.js 的定义）。

- [ ] **Step 3: 删除 Python 侧的重复实现**

```powershell
git rm -- collector/relevance.py
```

`package.json` 的 `files` 数组删除这一行：

```json
    "collector/relevance.py",
```

- [ ] **Step 4: 验证没有残留**

Run: `rg -n "keywordTokens|splitKeyword|SPLIT_HINTS|relevance\.py" lib collector package.json`
Expected: 无输出（`tests/collect-related-test.py` 测的是 collect.py 的 `is_related`，不在搜索范围内，第 2 期再删）。

Run: `node tests/plan-ai-test.mjs; node tests/patterns-test.mjs; node tests/intent-test.mjs`
Expected: 三个都通过（前两个输出「全部通过」或 ok）。

- [ ] **Step 5: 提交**

```powershell
git add -- lib/plan-ai.js lib/writing-patterns.js package.json
git commit -m "refactor(hunter): 删除重复拆词逻辑，统一用 intent.js" -- lib/plan-ai.js lib/writing-patterns.js package.json collector/relevance.py
```

---

### Task 5: `lib/topics.js` + store 扩展 —— 课题模型与迁移

**Files:**
- Create: `lib/topics.js`
- Modify: `lib/store.js`（`createState`）
- Test: `tests/topics-test.mjs`

- [ ] **Step 1: 写失败的测试**

创建 `tests/topics-test.mjs`：

```js
// topics.js：课题规范化、旧对象迁移、跨词合并去重、分类计数、判定缓存键。
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeTopic, migrateFromSubjects, mergeTopicItems, countClasses, judgeKey } from '../lib/topics.js'
import { createState } from '../lib/store.js'

/* 1. 规范化 */
const t = normalizeTopic({
  need: '微信小程序、APP、网站代发布',
  keywords: [{ word: '小程序代上架', subjectId: 'kw-1' }, { word: 'APP代上架', role: 'adjacent', enabled: false }],
})
assert.match(t.id, /^topic-/)
assert.equal(t.intent.core, '代发布', '没给意图时用规则意图')
assert.equal(t.intent.source, 'rule')
assert.match(t.intentHash, /^[0-9a-f]{8}$/)
assert.equal(t.stage, 'intake')
assert.equal(t.status, 'researching')
assert.equal(t.cadence, 'daily')
assert.equal(t.decision, null)
assert.equal(t.keywords[0].subjectId, 'kw-1')
assert.equal(t.keywords[1].enabled, false)
assert.equal(t.keywords[1].subjectId, '')
assert.throws(() => normalizeTopic({ need: '  ' }), /需求原话/)
assert.equal(normalizeTopic({ need: 'x 下载', stage: 'nope', cadence: '6h' }).stage, 'intake')

/* 2. 迁移：keyword → 单词课题；item/seller → 盯梢课题 */
const migrated = migrateFromSubjects([
  { id: 'kw-xhs', type: 'keyword', name: '小红书下载', cadence: 'manual', createdAt: '2026-12-01T00:00:00Z' },
  { id: 'seller-1', type: 'seller', name: '卖家「智趣」' },
])
assert.equal(migrated.length, 2)
assert.equal(migrated[0].id, 'topic-kw-xhs')
assert.equal(migrated[0].migratedFrom, 'kw-xhs')
assert.equal(migrated[0].cadence, 'off')
assert.equal(migrated[0].stage, 'analyze')
assert.equal(migrated[0].createdAt, '2026-12-01T00:00:00Z')
assert.deepEqual(migrated[0].keywords.map((k) => [k.word, k.subjectId]), [['小红书下载', 'kw-xhs']])
assert.equal(migrated[0].intent.core, '下载')
assert.deepEqual(migrated[1].watchTargets, [{ type: 'seller', subjectId: 'seller-1', name: '卖家「智趣」' }])
assert.equal(migrated[1].stage, 'track')
assert.deepEqual(migrateFromSubjects([]), [])

/* 3. 跨词合并去重 */
const merged = mergeTopicItems([
  { word: 'A', items: [{ itemId: '1', title: 'x' }, { itemId: '2', title: 'y' }] },
  { word: 'B', items: [{ item_id: '1', title: 'x' }, { itemId: '', title: '无 id 丢弃' }] },
])
assert.equal(merged.length, 2)
assert.deepEqual(merged[0].keywords, ['A', 'B'])
assert.equal(merged[0].itemId, '1')

/* 4. 计数与缓存键 */
assert.deepEqual(countClasses([{ class: 'direct' }, { class: 'direct' }, { class: 'irrelevant' }, { class: 'x' }]),
  { direct: 2, alternative: 0, irrelevant: 1 })
assert.equal(judgeKey({ id: 't', intentHash: 'abc' }, '1'), 't::abc::1')

/* 5. store：topics.json 是否存在决定要不要迁移 */
const st = createState({ dataDir: mkdtempSync(join(tmpdir(), 'xianyu-topics-store-')) })
assert.equal(st.hasTopics(), false)
st.saveTopics([t])
assert.equal(st.hasTopics(), true)
assert.equal(st.topics()[0].id, t.id)
st.saveJudgeCache({ k: { class: 'direct' } })
assert.deepEqual(st.judgeCache(), { k: { class: 'direct' } })
st.saveJudgeOverrides({ [t.id]: { 1: { class: 'irrelevant' } } })
assert.equal(st.judgeOverrides()[t.id]['1'].class, 'irrelevant')

console.log('topics-test ok')
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/topics-test.mjs`
Expected: FAIL，找不到 `lib/topics.js`

- [ ] **Step 3: 实现 `lib/topics.js`**

```js
/**
 * 商机课题（Topic）：一句需求 + 结构化意图 + 最多 5 个搜索词，贯穿立题到跟踪七个阶段。
 *
 * 第 1 期约定：subjects.json 仍是「每个搜索词的采集单元」，课题用 keywords[].subjectId 引用它，
 * 这样旧的报告、方案、监控按词照常工作；课题只负责把词串起来并做三分类。
 */

import { CLASSES, intentHash, normalizeIntent, normalizeKeywordPlan, ruleIntent } from './intent.js'

export const STAGES = ['intake', 'collect', 'filter', 'analyze', 'decide', 'plan', 'track']
export const STATUSES = ['researching', 'watching', 'dropped', 'done']
export const CADENCES = ['daily', 'every3d', 'off']

/** 生成课题 id */
export function newTopicId(now = Date.now()) {
  return `topic-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 课题规范化（写入前调用）：补默认值、规范意图与搜索词、重算 intentHash。
 * @throws 需求原话为空
 */
export function normalizeTopic(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const need = String(r.need || '').trim()
  if (!need) throw new Error('课题缺少需求原话')
  const intent = normalizeIntent(r.intent || ruleIntent(need), need, 'rule')
  const rawKeywords = Array.isArray(r.keywords) ? r.keywords : []
  const sidOf = new Map(rawKeywords.map((k) => [String(k?.word || '').trim(), String(k?.subjectId || '')]))
  return {
    id: String(r.id || '') || newTopicId(),
    need,
    intent,
    intentHash: intentHash(intent),
    keywords: normalizeKeywordPlan(rawKeywords).map((k) => ({ ...k, subjectId: sidOf.get(k.word) || '' })),
    stage: STAGES.includes(r.stage) ? r.stage : 'intake',
    status: STATUSES.includes(r.status) ? r.status : 'researching',
    cadence: CADENCES.includes(r.cadence) ? r.cadence : 'daily',
    decision: r.decision || null,
    watchTargets: (Array.isArray(r.watchTargets) ? r.watchTargets : [])
      .map((w) => ({ type: String(w?.type || ''), subjectId: String(w?.subjectId || ''), name: String(w?.name || '') }))
      .filter((w) => w.subjectId),
    migratedFrom: r.migratedFrom ? String(r.migratedFrom) : null,
    createdAt: r.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

/**
 * 旧 subjects → 课题（只在 topics.json 不存在时调用一次）。
 * keyword 对象 → 单词课题（id = topic-<旧 id>，历史快照按词关联，趋势不断）；
 * item / seller 对象 → 统一挂到一个「盯梢对象」课题的 watchTargets。
 */
export function migrateFromSubjects(subjects) {
  const list = Array.isArray(subjects) ? subjects : []
  const topics = list
    .filter((s) => s && s.type === 'keyword' && String(s.name || '').trim())
    .map((s) => normalizeTopic({
      id: `topic-${s.id}`,
      need: s.name,
      intent: ruleIntent(s.name),
      keywords: [{ word: s.name, role: 'core', subjectId: s.id }],
      stage: 'analyze',
      cadence: s.cadence === 'manual' ? 'off' : 'daily',
      migratedFrom: s.id,
      createdAt: s.createdAt,
    }))
  const targets = list.filter((s) => s && (s.type === 'item' || s.type === 'seller'))
  if (targets.length) {
    topics.push(normalizeTopic({
      id: 'topic-watch-targets',
      need: '盯梢对象（从旧版迁移）',
      keywords: [],
      stage: 'track',
      cadence: 'off',
      watchTargets: targets.map((s) => ({ type: s.type, subjectId: s.id, name: s.name })),
      migratedFrom: 'item/seller',
    }))
  }
  return topics
}

/**
 * 各搜索词的样本合并去重：同一 itemId 只留第一次出现的那条，keywords 记录被哪些词搜到。
 * @param {Array<{word:string, items:Array}>} groups
 */
export function mergeTopicItems(groups) {
  const byId = new Map()
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const it of g.items || []) {
      const id = String(it.itemId || it.item_id || '')
      if (!id) continue
      const prev = byId.get(id)
      if (prev) {
        if (!prev.keywords.includes(g.word)) prev.keywords.push(g.word)
        continue
      }
      byId.set(id, { ...it, itemId: id, keywords: [g.word] })
    }
  }
  return [...byId.values()]
}

/** 三分类计数（未知分类不计） */
export function countClasses(items) {
  const counts = Object.fromEntries(CLASSES.map((c) => [c, 0]))
  for (const it of items || []) if (it && counts[it.class] !== undefined) counts[it.class] += 1
  return counts
}

/** 判定缓存键：意图一变（intentHash 变）旧缓存自然失效 */
export function judgeKey(topic, itemId) {
  return `${topic.id}::${topic.intentHash}::${itemId}`
}
```

- [ ] **Step 4: 扩展 `lib/store.js` 的 `createState`**

`files` 对象里在 `assistant: join(dataDir, 'assistant.json'),` 后加：

```js
    topics: join(dataDir, 'topics.json'),
    judgeCache: join(dataDir, 'judge-cache.json'),
    judgeOverrides: join(dataDir, 'judge-overrides.json'),
```

返回对象里在 `saveAssistant` 方法之后（`}` 与 `return` 对象结束前）加：

```js
    /** 商机课题；文件不存在时由 index.js 触发一次性迁移 */
    hasTopics: () => existsSync(files.topics),
    topics: () => read('topics', { items: [] }).items || [],
    saveTopics: (items) => writeJson(files.topics, { items, updatedAt: new Date().toISOString() }),
    /** 课题三分类缓存：键 `topicId::intentHash::itemId` → { class, reason, judgeMode } */
    judgeCache: () => read('judgeCache', { items: {} }).items || {},
    saveJudgeCache: (items) => writeJson(files.judgeCache, { items, updatedAt: new Date().toISOString() }),
    /** 手动改判：{ topicId: { itemId: { class, reason, at } } }，跨意图修改保留 */
    judgeOverrides: () => read('judgeOverrides', { items: {} }).items || {},
    saveJudgeOverrides: (items) => writeJson(files.judgeOverrides, { items, updatedAt: new Date().toISOString() }),
```

（`existsSync` 已在 store.js 顶部 import。）

- [ ] **Step 5: 运行确认通过**

Run: `node tests/topics-test.mjs`
Expected: `topics-test ok`

- [ ] **Step 6: 提交**

```powershell
git add -- lib/topics.js lib/store.js tests/topics-test.mjs
git commit -m "feat(hunter): 课题模型、旧对象迁移与判定存储" -- lib/topics.js lib/store.js tests/topics-test.mjs
```

---

### Task 6: `lib/index.js` —— `topics.*` RPC

**Files:**
- Modify: `lib/index.js`
- Test: `tests/topics-rpc-test.mjs`（新建）

**Constraints:** 不改动现有 action 的行为（`subjects.*`、`items.filter`、`report` 等照旧可用）；新代码放在 `apply()` 内部，与现有函数同级。

- [ ] **Step 1: 写失败的测试**

创建 `tests/topics-rpc-test.mjs`：

```js
// 商机课题 RPC：迁移、立题（规则模式）、建课题、三分类、改判、详情、改意图、删除。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../lib/index.js'

const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-topics-'))

// 旧版数据：一个关键词对象 + 一个卖家对象，用来验证迁移
writeFileSync(join(dataDir, 'subjects.json'), JSON.stringify({ items: [
  { id: 'kw-old', type: 'keyword', name: '小红书下载', cadence: 'daily', params: { keyword: '小红书下载' } },
  { id: 'seller-x', type: 'seller', name: '卖家「码上上架」', cadence: 'manual', params: { sellerId: '码上上架' } },
] }))

/** 造一行快照 */
const snap = (keyword, day, items) => JSON.stringify({ _keyword: keyword, _ts: `${day}T08:00:00Z`, reported_match_count: 100, items })
const I1001 = { item_id: '1001', title: '微信小程序代上架 个人企业都可', price: '¥99', extra: '35人想要', seller_nick: '码上上架' }
writeFileSync(join(dataDir, 'snapshots-2026-12-17.jsonl'), [
  snap('微信小程序代发布', '2026-12-17', [
    I1001,
    { item_id: '1002', title: '小程序上架全流程视频教程', price: '¥9.9', extra: '12人想要', seller_nick: '教程铺' },
    { item_id: '1003', title: '【直充】新浪微博vip会员月卡', price: '¥6', extra: '300人想要', seller_nick: '充值号' },
  ]),
  snap('APP代发布', '2026-12-17', [
    { item_id: '1004', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '20人想要', seller_nick: '安卓上架工作室' },
  ]),
].join('\n') + '\n')
writeFileSync(join(dataDir, 'snapshots-2026-12-18.jsonl'), snap('APP代发布', '2026-12-18', [
  I1001,
  { item_id: '1004', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '26人想要', seller_nick: '安卓上架工作室' },
]) + '\n')

const routes = []
const disposers = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get: () => undefined, // 没有 llm：全程走规则
  effect(factory, key) {
    if (key === 'xianyu-hunter.auto-collect') return () => {} // 测试里不能真去采集
    const dispose = factory()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  inject(_names, callback) { callback(this) },
  tools: { register: () => () => {} },
  webServer: { register(route) { routes.push(route); return async () => {} } },
}
apply(ctx, { dataDir, snapshotDir: dataDir, inventoryFile: join(dataDir, 'inventory.json') })
const route = routes.find((r) => r.path === '/api/xianyu-hunter/rpc')

/** 调一次 RPC，断言成功并返回 data */
async function rpc(body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const out = { status: 0, body: '' }
  await route.handler(stream, { writeHead(status) { out.status = status }, end(text) { out.body = text } })
  const payload = JSON.parse(out.body)
  assert.equal(payload.ok, true, `${body.action}: ${payload.error}`)
  return payload.data
}
const subjectsOnDisk = () => JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items

/* 1. 迁移：一次、幂等 */
const listed = await rpc({ action: 'topics.list' })
const migrated = listed.topics.find((t) => t.migratedFrom === 'kw-old')
assert.ok(migrated, '旧关键词对象迁成课题')
assert.equal(migrated.need, '小红书下载')
assert.equal(migrated.keywords[0].subjectId, 'kw-old')
assert.equal(migrated.intent.core, '下载')
const watchTopic = listed.topics.find((t) => t.watchTargets.length)
assert.equal(watchTopic.watchTargets[0].subjectId, 'seller-x')
assert.equal((await rpc({ action: 'topics.list' })).topics.length, listed.topics.length, '再读不重复迁移')

/* 2. 立题（规则模式，不预检） */
const need = '微信小程序、APP、网站代发布'
const understood = await rpc({ action: 'topics.understand', need, probe: false })
assert.equal(understood.mode, 'rule')
assert.equal(understood.intent.core, '代发布')
assert.deepEqual(understood.intent.objects, ['微信小程序', 'APP', '网站'])
assert.deepEqual(understood.keywords.map((k) => k.word), ['微信小程序代发布', 'APP代发布', '网站代发布'])

/* 3. 建课题：没勾的词不建采集对象 */
const created = await rpc({
  action: 'topics.create',
  need,
  intent: { ...understood.intent, exclude: ['源码'] },
  keywords: understood.keywords.map((k) => ({ ...k, enabled: k.word !== '网站代发布' })),
})
const topic = created.topic
assert.equal(topic.stage, 'collect')
assert.ok(topic.keywords.filter((k) => k.enabled).every((k) => k.subjectId), '启用的词都有采集对象')
assert.ok(subjectsOnDisk().some((s) => s.type === 'keyword' && s.name === 'APP代发布'))
assert.ok(!subjectsOnDisk().some((s) => s.name === '网站代发布'), '没勾的词不建对象')
assert.equal(topic.latestDay, '2026-12-18')

/* 4. 三分类：跨词去重 + 规则判定 */
const pool = await rpc({ action: 'topics.items', id: topic.id })
assert.equal(pool.mode, 'rule')
assert.equal(pool.items.length, 4, '跨词去重后 4 条')
const byId = Object.fromEntries(pool.items.map((it) => [it.itemId, it]))
assert.equal(byId['1001'].class, 'direct')
assert.deepEqual(byId['1001'].keywords, ['微信小程序代发布', 'APP代发布'])
assert.equal(byId['1002'].class, 'alternative')
assert.equal(byId['1003'].class, 'irrelevant')
assert.equal(byId['1004'].class, 'direct')
assert.deepEqual(pool.counts, { direct: 2, alternative: 1, irrelevant: 1 })
assert.equal(pool.items[0].itemId, '1003', '按想要数降序')

/* 5. 改判 + 详情 */
await rpc({ action: 'topics.judge', id: topic.id, itemId: '1002', class: 'direct', reason: '一条龙含代上架' })
const d2 = await rpc({ action: 'topics.item', id: topic.id, itemId: '1002' })
assert.equal(d2.judge.class, 'direct')
assert.equal(d2.judge.mode, 'manual')
assert.equal(d2.judge.auto.class, 'alternative', '保留自动判定可对照')
const d4 = await rpc({ action: 'topics.item', id: topic.id, itemId: '1004' })
assert.deepEqual(d4.history.map((r) => [r.day, r.want]), [['2026-12-17', 20], ['2026-12-18', 26]])

/* 6. 报告按课题判定过滤：微信小程序代发布那天 3 条里剔除 1 条（微博会员） */
const wxSubject = topic.keywords.find((k) => k.word === '微信小程序代发布').subjectId
const rep = await rpc({ action: 'report', id: wxSubject })
assert.equal(rep.latest.dropped, 1)

/* 7. 改意图：intentHash 变；手动改判保留；清除改判后按新意图重判 */
const updated = await rpc({ action: 'topics.update', id: topic.id, intent: { ...topic.intent, exclude: ['源码', '教程'] } })
assert.equal(updated.intentChanged, true)
assert.equal(updated.topic.intent.source, 'manual')
const pool2 = await rpc({ action: 'topics.items', id: topic.id })
assert.equal(pool2.items.find((it) => it.itemId === '1002').class, 'direct', '手动改判跨意图保留')
await rpc({ action: 'topics.judge', id: topic.id, itemId: '1002', class: '' })
const pool3 = await rpc({ action: 'topics.items', id: topic.id })
assert.equal(pool3.items.find((it) => it.itemId === '1002').class, 'irrelevant', '新意图排除了教程')

/* 8. 删除：课题独占的搜索词对象一并删，别的不动 */
const removed = await rpc({ action: 'topics.delete', id: topic.id })
assert.equal(removed.removed, true)
assert.ok(!(await rpc({ action: 'topics.list' })).topics.some((t) => t.id === topic.id))
assert.ok(!subjectsOnDisk().some((s) => s.name === 'APP代发布'))
assert.ok(subjectsOnDisk().some((s) => s.id === 'kw-old'))

for (const dispose of disposers) {
  try { dispose() } catch { /* 清理 */ }
}
console.log('topics-rpc-test ok')
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/topics-rpc-test.mjs`
Expected: FAIL，`topics.list: 未知 action` 之类的错误（具体文案取决于 `dispatchRpc` 的 default 分支）。

- [ ] **Step 3: 改 import 与模型通道工具**

`lib/index.js` 顶部：

把 `import { classifyItems } from './relevance.js'` 改为：

```js
import { classifyItems, judgeItems } from './relevance.js'
import { CLASSES, intentHash, ruleIntent } from './intent.js'
import { buildIntakeMessages, parseIntake, ruleIntake } from './intake.js'
import { countClasses, judgeKey, mergeTopicItems, migrateFromSubjects, normalizeTopic } from './topics.js'
```

把整个 `classifyWithCtx` 函数替换为：

```js
/**
 * 拿 llm 服务与默认路由；缺任一项时 ready=false，调用方退回规则模式。
 * @returns {Promise<{llm: object|null, route: object|null, ready: boolean}>}
 */
async function llmAndRoute(ctx) {
  let llm = null
  try {
    llm = ctx && typeof ctx.get === 'function' ? ctx.get('llm') || null : null
  } catch {
    llm = null
  }
  let route = null
  try {
    route = await resolveRoute(ctx)
  } catch {
    route = null // 没配模型不是错误，规则兜底即可
  }
  return { llm, route, ready: Boolean(llm && typeof llm.stream === 'function' && route) }
}

/** 旧二分筛选（items.filter 用） */
async function classifyWithCtx(ctx, keyword, items) {
  const { llm, route } = await llmAndRoute(ctx)
  return classifyItems(llm, route, keyword, items)
}
```

- [ ] **Step 4: 抽出 `probeWords`，`subjects.upsert` 改用它**

在 `snapsByKeyword` 函数之后加：

```js
  /** 预检一批搜索词：历史快照优先，没有就现搜一次（每个词 10–30 秒） */
  function probeWords(words) {
    return probeKeywords(
      words,
      {
        snapshotOf: (word) => (snapsByKeyword(word).items.length ? snapsByKeyword(word) : null),
        search: async (word) => {
          await runCollect({
            subjects: [{ id: `probe:${word}`, type: 'keyword', name: word }],
            config: {
              collectScript: cfg.collectScript,
              collectCommand: cfg.collectCommand,
              dataDir: cfg.snapshotDir || cfg.dataDir,
              perKeywordLimit: cfg.perKeywordLimit || 30,
              maxSubjects: 1,
            },
          })
          return snapsByKeyword(word)
        },
      },
      () => {},
    )
  }
```

`subjects.upsert` 里 `probes = await probeKeywords(...)` 整个调用（从 `probes = await probeKeywords(` 到对应的 `)`）替换为：

```js
            probes = await probeWords(words.map((w) => w.word))
```

- [ ] **Step 5: 加课题函数**

在 `const subjectOf = ...` 之后、`payloadsOf` 之前插入：

```js
  /* ---------------- 商机课题 ---------------- */

  /**
   * 课题列表。第一次读时把旧 subjects 迁移成课题；topics.json 一旦存在就不再迁移（幂等）。
   * 第 1 期 subjects.json 仍是每个搜索词的采集单元，课题用 keywords[].subjectId 引用。
   */
  function topics() {
    if (!state.hasTopics()) state.saveTopics(migrateFromSubjects(subjects()))
    return state.topics()
  }
  const topicOf = (id) => topics().find((t) => t.id === String(id || '')) || null

  /** 写回一个课题（新课题放最前） */
  function saveTopic(topic) {
    const list = topics()
    const i = list.findIndex((t) => t.id === topic.id)
    if (i >= 0) list[i] = topic
    else list.unshift(topic)
    state.saveTopics(list)
    return topic
  }

  /** 启用的搜索词各对应一个 keyword 对象；同名对象复用，并按课题频率同步 cadence */
  function ensureKeywordSubjects(topic) {
    const list = subjects()
    const cadence = topic.cadence === 'off' ? 'manual' : 'daily'
    const keywords = topic.keywords.map((k) => {
      if (k.enabled === false) return k
      const i = list.findIndex((s) => s.type === 'keyword' && s.name === k.word)
      if (i >= 0) {
        list[i] = { ...list[i], cadence }
        return { ...k, subjectId: list[i].id }
      }
      const subject = normalizeSubject({ type: 'keyword', name: k.word, note: k.reason.slice(0, 80), cadence }, TYPES)
      if (!subject.id) subject.id = `keyword-${Date.now().toString(36)}-${list.length}`
      list.unshift(subject)
      return { ...k, subjectId: subject.id }
    })
    state.saveSubjects(list)
    return { ...topic, keywords }
  }

  /** 课题内启用且对象还在的搜索词 → [{ word, subject }] */
  function topicSubjects(topic) {
    return topic.keywords
      .filter((k) => k.enabled !== false && k.subjectId)
      .map((k) => ({ word: k.word, subject: subjectOf(k.subjectId) }))
      .filter((x) => x.subject)
  }

  /** 课题商品池：各词最新一天的样本合并去重（尚未判定） */
  function topicPool(topic) {
    return mergeTopicItems(topicSubjects(topic).map(({ word, subject }) => ({ word, items: itemsOf(subject) })))
  }

  /**
   * 单条商品的最终分类查询器：手动改判优先，其次判定缓存；都没有返回 null。
   * @param {object} topic
   * @param {object} [cache] 默认读 judge-cache.json；刚判完的结果可直接传进来
   */
  function verdictLookup(topic, cache = state.judgeCache()) {
    const overrides = state.judgeOverrides()[topic.id] || {}
    return (itemId) => {
      const auto = cache[judgeKey(topic, itemId)] || null
      const o = overrides[itemId]
      if (o) return { class: o.class, reason: o.reason, judgeMode: 'manual', auto }
      return auto ? { class: auto.class, reason: auto.reason, judgeMode: auto.judgeMode, auto } : null
    }
  }

  /**
   * 课题样本三分类：缓存命中直接用；没判过的、或上次是规则判而这次模型可用的，送去判定。
   * 规则结果也写缓存——这样没配模型时报告过滤同样生效，模型可用后自动升级为 AI 判定。
   */
  async function judgeTopic(topic, { refresh = false } = {}) {
    const pool = topicPool(topic)
    const ai = await llmAndRoute(ctx)
    let cache = state.judgeCache()
    const todo = pool.filter((it) => {
      if (refresh) return true
      const c = cache[judgeKey(topic, it.itemId)]
      return !c || (c.judgeMode === 'rule' && ai.ready)
    })
    let mode = 'cache'
    if (todo.length) {
      const result = await judgeItems(ai.llm, ai.route, topic.intent, todo)
      mode = result.mode
      cache = { ...cache }
      for (const it of result.items) {
        cache[judgeKey(topic, it.itemId)] = { class: it.class, reason: it.reason, judgeMode: it.judgeMode }
      }
      try {
        state.saveJudgeCache(cache)
      } catch {
        /* 缓存写失败不影响本次结果 */
      }
    }
    const lookup = verdictLookup(topic, cache)
    const items = pool
      .map((it) => {
        const v = lookup(it.itemId)
        return { ...it, class: v.class, reason: v.reason, judgeMode: v.judgeMode }
      })
      .sort((a, b) => (Number(b.want) || 0) - (Number(a.want) || 0))
    const stats = { byAi: 0, byRule: 0, manual: 0 }
    for (const it of items) stats[it.judgeMode === 'ai' ? 'byAi' : it.judgeMode === 'manual' ? 'manual' : 'byRule'] += 1
    return { mode, items, counts: countClasses(items), stats }
  }

  /** 列表用的课题摘要：每个词的最近采集日与样本数 + 已判定计数（只读缓存，不触发判定） */
  function topicSummary(topic) {
    const keywords = topic.keywords.map((k) => {
      const s = k.subjectId ? subjectOf(k.subjectId) : null
      const latest = s ? payloadsOf(s).slice(-1)[0] : null
      return {
        ...k,
        latestDay: latest?.day || null,
        sampled: latest ? latest.sampled ?? (latest.items || []).length : null,
      }
    })
    const lookup = verdictLookup(topic)
    const counts = { direct: 0, alternative: 0, irrelevant: 0, unjudged: 0 }
    for (const it of topicPool(topic)) {
      const v = lookup(it.itemId)
      counts[v ? v.class : 'unjudged'] += 1
    }
    const days = keywords.map((k) => k.latestDay).filter(Boolean).sort()
    return { ...topic, keywords, counts, latestDay: days.length ? days[days.length - 1] : null }
  }

  /** 单条商品在课题各词全部快照里的出现记录：每天取第一条（看想要数变化） */
  function itemHistory(topic, itemId) {
    const byDay = new Map()
    for (const { word, subject } of topicSubjects(topic)) {
      for (const p of payloadsOf(subject)) {
        const day = String(p.day || '').slice(0, 10)
        const hit = (p.items || []).find((x) => String(x.itemId || x.item_id || '') === itemId)
        if (!hit || !day || byDay.has(day)) continue
        byDay.set(day, {
          day,
          keyword: word,
          want: hit.want != null ? Number(hit.want) : parseWantRaw(hit),
          price: parsePriceRaw(hit.price),
          rank: hit.rank == null ? null : Number(hit.rank),
        })
      }
    }
    return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
  }

  /**
   * 报告过滤口径：搜索词属于某个课题时，按课题三分类只保留「直接竞品」；
   * 否则沿用旧的相关性缓存。返回 (item) => true 保留 / false 剔除 / null 未判定。
   */
  function keepFnFor(subject) {
    const topic = subject.type === 'keyword'
      ? topics().find((t) => t.keywords.some((k) => k.subjectId === subject.id))
      : null
    if (topic) {
      const lookup = verdictLookup(topic)
      return (it) => {
        const v = lookup(String(it.itemId || it.item_id || ''))
        return v ? v.class === 'direct' : null
      }
    }
    const cache = state.relevanceCache()
    return (it) => {
      const c = cache[`${subject.id}::${String(it.title || '').slice(0, 60)}`]
      return c ? c.relevant : null
    }
  }
```

- [ ] **Step 6: `reportOf` 改用 `keepFnFor`**

`reportOf` 里把：

```js
    const cache = state.relevanceCache()
    const keyOf = (it) => `${subject.id}::${String(it.title || '').slice(0, 60)}`
```

改为：

```js
    const keepOf = keepFnFor(subject)
```

把：

```js
      const judged = items.filter((it) => cache[keyOf(it)])
```

改为：

```js
      const judged = items.filter((it) => keepOf(it) !== null)
```

把：

```js
      const kept = items.filter((it) => {
        const c = cache[keyOf(it)]
        return !c || c.relevant
      })
```

改为：

```js
      const kept = items.filter((it) => keepOf(it) !== false)
```

同时把 `reportOf` 上方注释第一句改为「按课题三分类（或旧相关性判定）过滤当天样本，再算指标。」

- [ ] **Step 7: 加 RPC 分支**

在 `dispatchRpc` 的 `case 'subjects.list':` 之前插入：

```js
      // ---- 商机课题 ----
      case 'topics.list':
        return { topics: topics().map(topicSummary) }
      case 'topics.get': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return { topic: topicSummary(topic) }
      }
      case 'topics.understand': {
        // 需求 → 意图 + 搜索词 + 预检（不落盘）。模型失败不阻断，退回规则解析。
        const need = String(body.need || '').trim()
        if (need.length < 2) throw new Error('先写一句需求，至少 2 个字')
        const ai = await llmAndRoute(ctx)
        let parsed = null
        if (ai.ready) {
          try {
            parsed = parseIntake(await askOnce(ai.llm, ai.route, buildIntakeMessages(need)), need)
          } catch {
            parsed = null
          }
        }
        const { intent, keywords } = parsed || ruleIntake(need)
        const probes = body.probe === false ? [] : await probeWords(keywords.map((k) => k.word))
        const existing = new Set(subjects().filter((s) => s.type === 'keyword').map((s) => s.name))
        return {
          mode: parsed ? 'ai' : 'rule',
          intent,
          keywords: keywords.map((k) => {
            const p = probes.find((x) => x.word === k.word)
            return {
              ...k,
              enabled: p ? p.ok === true : k.enabled,
              exists: existing.has(k.word),
              probe: p ? { ok: p.ok === true, count: p.count ?? 0, supply: p.supply ?? null, note: p.note || '' } : null,
            }
          }),
        }
      }
      case 'topics.create': {
        const need = String(body.need || '').trim()
        if (need.length < 2) throw new Error('课题缺少需求原话')
        const draft = normalizeTopic({
          need,
          intent: body.intent && typeof body.intent === 'object' ? body.intent : ruleIntent(need),
          keywords: body.keywords,
          stage: 'collect',
          cadence: body.cadence,
        })
        if (!draft.keywords.some((k) => k.enabled !== false)) throw new Error('至少勾选一个搜索词')
        return { topic: topicSummary(saveTopic(ensureKeywordSubjects(draft))) }
      }
      case 'topics.update': {
        // 改意图 / 搜索词 / 阶段 / 复采频率。意图内容真的变了才标 manual。
        const prev = topicOf(body.id)
        if (!prev) throw new Error(`没有课题 ${body.id}`)
        const intent = body.intent && typeof body.intent === 'object'
          ? { ...body.intent, source: intentHash(body.intent) === prev.intentHash ? prev.intent.source : 'manual' }
          : prev.intent
        const next = normalizeTopic({
          ...prev,
          intent,
          keywords: Array.isArray(body.keywords) ? body.keywords : prev.keywords,
          stage: body.stage || prev.stage,
          cadence: body.cadence || prev.cadence,
          status: body.status || prev.status,
        })
        const touchesSubjects = Array.isArray(body.keywords) || Boolean(body.cadence)
        const topic = saveTopic(touchesSubjects ? ensureKeywordSubjects(next) : next)
        return { topic: topicSummary(topic), intentChanged: topic.intentHash !== prev.intentHash }
      }
      case 'topics.delete': {
        const topic = topicOf(body.id)
        if (!topic) return { removed: false, droppedSubjects: [] }
        const rest = topics().filter((t) => t.id !== topic.id)
        state.saveTopics(rest)
        const overrides = { ...state.judgeOverrides() }
        delete overrides[topic.id]
        state.saveJudgeOverrides(overrides)
        // 课题独占的搜索词对象一并删（快照文件保留）；别的课题还在用的不动
        const used = new Set(rest.flatMap((t) => [
          ...t.keywords.map((k) => k.subjectId),
          ...(t.watchTargets || []).map((w) => w.subjectId),
        ]))
        const drop = new Set(topic.keywords.map((k) => k.subjectId).filter((id) => id && !used.has(id)))
        if (drop.size && body.keepSubjects !== true) state.saveSubjects(subjects().filter((s) => !drop.has(s.id)))
        return { removed: true, droppedSubjects: [...drop] }
      }
      case 'topics.collect': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const ids = topicSubjects(topic).map((x) => x.subject.id)
        if (!ids.length) throw new Error('这个课题没有启用的搜索词')
        const result = await collectRun(ids)
        const ev = evaluateAll()
        return { ...result, alertsCreated: ev.created }
      }
      case 'topics.items': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        return { topicId: topic.id, intentHash: topic.intentHash, ...(await judgeTopic(topic, { refresh: body.refresh === true })) }
      }
      case 'topics.item': {
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const itemId = String(body.itemId || '')
        const { items } = await judgeTopic(topic)
        const item = items.find((it) => it.itemId === itemId)
        if (!item) throw new Error('这个商品不在课题最新的样本里')
        const v = verdictLookup(topic)(itemId) || {}
        return {
          item,
          history: itemHistory(topic, itemId),
          judge: { class: item.class, reason: item.reason, mode: item.judgeMode, auto: v.auto || null },
        }
      }
      case 'topics.judge': {
        // 手动改判；class 为空表示清除改判、恢复自动判定
        const topic = topicOf(body.id)
        if (!topic) throw new Error(`没有课题 ${body.id}`)
        const itemId = String(body.itemId || '')
        const cls = String(body.class || '')
        if (!itemId) throw new Error('缺少 itemId')
        if (cls && !CLASSES.includes(cls)) throw new Error(`未知分类 ${cls}`)
        const all = state.judgeOverrides()
        const mine = { ...(all[topic.id] || {}) }
        if (cls) mine[itemId] = { class: cls, reason: String(body.reason || '').trim().slice(0, 60) || '手动改判', at: new Date().toISOString() }
        else delete mine[itemId]
        state.saveJudgeOverrides({ ...all, [topic.id]: mine })
        return { itemId, class: cls || null }
      }
```

- [ ] **Step 8: 运行确认通过**

Run: `node tests/topics-rpc-test.mjs`
Expected: `topics-rpc-test ok`

Run: `node tests/assistant-rpc-test.mjs; node tests/item-overrides-test.mjs; node tests/want-missing-test.mjs; node tests/probe-test.mjs`
Expected: 全部通过（确认旧 action 没被改坏）。

- [ ] **Step 9: 提交**

```powershell
git add -- lib/index.js tests/topics-rpc-test.mjs
git commit -m "feat(hunter): topics.* RPC 与按课题判定过滤报告" -- lib/index.js tests/topics-rpc-test.mjs
```

---

### Task 7: 测试脚本接线

**Files:**
- Modify: `package.json`

- [ ] **Step 1: 更新 `scripts.test`**

```json
    "test": "node tests/intent-test.mjs && node tests/intake-test.mjs && node tests/judge-test.mjs && node tests/topics-test.mjs && node tests/topics-rpc-test.mjs && node tests/smoke.mjs && node tests/scheduler-test.mjs && node tests/assistant-rpc-test.mjs && node tests/item-overrides-test.mjs && node tests/probe-test.mjs && node tests/relevance-test.mjs && node tests/research-test.mjs && node tests/want-missing-test.mjs"
```

- [ ] **Step 2: 跑全量**

Run: `npm test`
Expected: 退出码 0。

- [ ] **Step 3: 提交**

```powershell
git add -- package.json
git commit -m "test(hunter): 新增意图、立题、三分类、课题测试接入 npm test" -- package.json
```

---

### Task 8: 客户端拆成片段 + 生成脚本（机械拆分，行为不变）

**Files:**
- Create: `scripts/build-client.mjs`
- Create: `lib/ui/00-head.js`、`lib/ui/50-panel.js`、`lib/ui/90-register.js`（从 `lib/client.js` 原样切出）
- Modify: `lib/client.js`（变为生成物，只多一行头部说明）
- Modify: `package.json`（test 前置 `--check`；`files` 排除 `lib/ui`）

- [ ] **Step 1: 写生成脚本**

创建 `scripts/build-client.mjs`：

```js
// 把 lib/ui/*.js 片段按文件名顺序拼成 lib/client.js（宿主直接加载的客户端包）。
//
//   node scripts/build-client.mjs           生成
//   node scripts/build-client.mjs --check   只检查（不一致 → 退出码 1）
//
// 为什么是「拼接」而不是模块：宿主经 window.__ModuleLoader__ 加载 client.js，没有打包步骤，
// 裸 import 会 404。各片段共享同一个 factory 作用域（React、h、rpc、配色 token 都在 00-head.js）。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PARTS = join(ROOT, 'lib', 'ui')
const ENTRY = join(ROOT, 'lib', 'client.js')
const BANNER = '// 本文件由 scripts/build-client.mjs 从 lib/ui/*.js 生成：请改 lib/ui 下的片段，再运行该脚本。\n'

/** 读取全部「两位数字-名字.js」片段，按文件名排序拼接，统一 LF */
function build() {
  const names = readdirSync(PARTS).filter((n) => /^\d{2}-[\w-]+\.js$/.test(n)).sort()
  if (!names.length) throw new Error(`${PARTS} 下没有片段`)
  return BANNER + names.map((n) => readFileSync(join(PARTS, n), 'utf8').replace(/\r\n/g, '\n')).join('')
}

const full = build()
let current = null
try {
  current = readFileSync(ENTRY, 'utf8').replace(/\r\n/g, '\n')
} catch {
  current = null
}

if (process.argv.includes('--check')) {
  if (current !== full) {
    process.stderr.write('lib/client.js 与 lib/ui 不一致：请运行 node scripts/build-client.mjs\n')
    process.exitCode = 1
  } else {
    process.stdout.write('lib/client.js is up to date\n')
  }
} else if (current !== full) {
  writeFileSync(ENTRY, full)
  process.stdout.write('lib/client.js regenerated\n')
} else {
  process.stdout.write('lib/client.js is up to date\n')
}
```

- [ ] **Step 2: 一次性切分（临时脚本，不提交）**

创建 `scripts/_split-once.mjs`：

```js
// 一次性：把现有 lib/client.js 按两个标记切成三段，写入 lib/ui。用完删除。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const text = readFileSync('lib/client.js', 'utf8').replace(/\r\n/g, '\n')
const lines = text.split('\n')
const panelAt = lines.indexOf('    function Panel(props) {')
const registerAt = lines.findIndex((l) => l.includes('10. 侧栏图标')) - 1 // 指向它上面那行 /* ====
if (panelAt < 0 || registerAt <= panelAt || !lines[registerAt].trim().startsWith('/*')) {
  throw new Error(`标记没找到：panel=${panelAt} register=${registerAt}`)
}
mkdirSync('lib/ui', { recursive: true })
writeFileSync('lib/ui/00-head.js', lines.slice(0, panelAt).join('\n') + '\n')
writeFileSync('lib/ui/50-panel.js', lines.slice(panelAt, registerAt).join('\n') + '\n')
writeFileSync('lib/ui/90-register.js', lines.slice(registerAt).join('\n'))
console.log(`split: head 1-${panelAt}, panel ${panelAt + 1}-${registerAt}, register ${registerAt + 1}-${lines.length}`)
```

Run: `node scripts/_split-once.mjs; Remove-Item scripts/_split-once.mjs; node scripts/build-client.mjs`
Expected: 打印切分行号；然后 `lib/client.js regenerated`。

- [ ] **Step 3: 验证生成物与原文件只差一行头部**

Run: `git diff --numstat -- lib/client.js`
Expected: `1	0	plugins/dsh-vyra-xianyu-hunter/lib/client.js`（只新增 1 行 banner）。

Run: `node scripts/build-client.mjs --check; node tests/ui-check.mjs`
Expected: `lib/client.js is up to date`；ui-check 「UI 检查全部通过」（与拆分前一致）。

- [ ] **Step 4: `package.json` 接线**

`scripts.test` 开头加 `node scripts/build-client.mjs --check && `。

`files` 数组在 `"lib",` 后加一行，避免把片段重复打进发布包：

```json
    "!lib/ui",
```

- [ ] **Step 5: 提交**

```powershell
git add -- scripts/build-client.mjs lib/ui/00-head.js lib/ui/50-panel.js lib/ui/90-register.js lib/client.js package.json
git commit -m "build(hunter): client.js 拆成 lib/ui 片段并由脚本生成" -- scripts/build-client.mjs lib/ui/00-head.js lib/ui/50-panel.js lib/ui/90-register.js lib/client.js package.json
```

---

### Task 9: `lib/ui/20-topics.js` —— 课题界面组件

**Files:**
- Create: `lib/ui/20-topics.js`
- Modify: `lib/client.js`（重新生成）

**Constraints:** 片段位于 factory 作用域内（缩进 4 格），可直接使用 00-head.js 里的 `React`、`h`、`useState`、`useEffect`、`useMemo`、`useCallback`、`rpc`、`int`、`money`、`dayText`、`IcoPlus`、`IcoSearch`、`IcoX`、配色常量 `B/T1/T2/T3/BRAND/OK/WARN/ERR/L1/L2`。只用宿主 token 配色。

- [ ] **Step 1: 写片段**

创建 `lib/ui/20-topics.js`：

```js
    /* ============================================================
       商机课题（第 1 期）：课题列表 · 阶段导航 · 立题 · 采集 · 筛选 · 商品详情
       ============================================================ */

    const STAGES = [
      { key: 'intake', label: '立题' },
      { key: 'collect', label: '采集' },
      { key: 'filter', label: '筛选' },
      { key: 'analyze', label: '分析' },
      { key: 'decide', label: '决策' },
      { key: 'plan', label: '方案' },
      { key: 'track', label: '跟踪' },
    ]
    const CLASS_META = {
      direct: { label: '直接竞品', tone: 'ok' },
      alternative: { label: '替代品', tone: 'warn' },
      irrelevant: { label: '无关', tone: 'err' },
    }
    const FORM_LABEL = { resource: '资料资源', tool: '工具软件', service: '人工服务', other: '其他' }
    const ROLE_LABEL = { core: '核心词', adjacent: '相邻词' }
    const JUDGE_MODE_LABEL = { ai: 'AI', rule: '规则', manual: '手动' }
    const MAX_TOPIC_KEYWORDS = 5

    /** 顿号/逗号/换行分隔的文本 → 去空数组 */
    function splitList(text) {
      return String(text || '').split(/[、，,\n]+/).map((s) => s.trim()).filter(Boolean)
    }

    /** 数组 → 顿号分隔文本 */
    function joinList(list) {
      return (Array.isArray(list) ? list : []).join('、')
    }

    /** 错误对象 → 文案 */
    function errText(err) {
      return String((err && err.message) || err)
    }

    /** 软引导的「建议下一步」：只高亮，不拦截 */
    function suggestStage(topic) {
      if (!topic) return 'intake'
      if (!topic.latestDay) return 'collect'
      if (topic.counts && topic.counts.unjudged > 0) return 'filter'
      return 'analyze'
    }

    /** 搜索词行右侧的说明：有预检结果显示货量，否则显示理由 */
    function probeText(k) {
      if (!k.probe) return k.reason || ''
      if (!k.probe.ok) return `没货：${k.probe.note || '搜不到'}`
      const supply = k.probe.supply != null ? ` · 供给 ${int(k.probe.supply)}` : ''
      return `有货 ${int(k.probe.count)} 条${supply}${k.exists ? ' · 已在采' : ''}`
    }

    const TOPIC_CSS = `
.xhy-topic{display:flex;flex-direction:column;gap:4px;padding:9px 10px;border-radius:9px;cursor:pointer;border:1px solid transparent}
.xhy-topic:hover{background:${L2}}
.xhy-topic.active{background:${L2};border-color:${B}}
.xhy-topic .tn{font-size:13px;font-weight:600;color:${T1};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-topic .tm{display:flex;gap:8px;font-size:11px;color:${T3};flex-wrap:wrap}
.xhy-stages{display:flex;gap:6px;padding:12px 16px 10px;overflow-x:auto;border-bottom:1px solid ${B}}
.xhy-stage{padding:6px 12px;border-radius:7px;border:1px solid ${B};background:transparent;color:${T2};font-size:12.5px;cursor:pointer;white-space:nowrap}
.xhy-stage.on{background:${BRAND};border-color:${BRAND};color:#fff}
.xhy-stage.next:not(.on){border-color:${BRAND};color:${BRAND}}
.xhy-stagebody{padding:14px 16px;display:flex;flex-direction:column;gap:12px;overflow:auto}
.xhy-igrid{display:grid;grid-template-columns:96px 1fr;gap:8px 10px;align-items:center}
.xhy-igrid>label{font-size:12px;color:${T3}}
.xhy-igrid input,.xhy-igrid select,.xhy-kwrow input[type=text],.xhy-kwrow select,.xhy-jrow select{box-sizing:border-box;padding:5px 8px;border-radius:7px;border:1px solid ${B};background:${L1};color:${T1};font-size:12.5px}
.xhy-igrid input,.xhy-igrid select{width:100%}
.xhy-kwrow{display:grid;grid-template-columns:22px 1fr 92px 1fr 26px;gap:8px;align-items:center;font-size:12px}
.xhy-ctabs{display:flex;gap:6px;flex-wrap:wrap}
.xhy-ctab{padding:6px 12px;border-radius:7px;border:1px solid ${B};background:transparent;color:${T2};font-size:12.5px;cursor:pointer}
.xhy-ctab.on{border-color:${BRAND};color:${T1};background:${L2}}
.xhy-jlist{display:flex;flex-direction:column;border:1px solid ${B};border-radius:9px;overflow:hidden}
.xhy-jrow{display:grid;grid-template-columns:minmax(0,1fr) 70px 80px 150px 110px;gap:10px;align-items:center;padding:8px 12px;border-top:1px solid ${B};font-size:12.5px}
.xhy-jrow:first-child{border-top:0}
.xhy-jrow .tt{color:${T1};cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-jrow .tt:hover{color:${BRAND}}
.xhy-jrow .why,.xhy-jrow .kw{color:${T3};font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xhy-jbadge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;border:1px solid currentColor}
.xhy-jbadge.ok{color:${OK}}
.xhy-jbadge.warn{color:${WARN}}
.xhy-jbadge.err{color:${ERR}}
.xhy-hist{width:100%;border-collapse:collapse;font-size:12px}
.xhy-hist th,.xhy-hist td{padding:5px 6px;border-top:1px solid ${B};text-align:left}
.xhy-hist th{color:${T3};font-weight:500}
`

    /** 左栏：课题列表（替代旧「研究对象」列表） */
    function TopicRail({ topics, sel, loading, error, onPick, onNew }) {
      const [q, setQ] = useState('')
      const list = useMemo(() => {
        const kw = q.trim().toLowerCase()
        if (!kw) return topics
        return topics.filter((t) => [t.need, ...(t.keywords || []).map((k) => k.word)].join(' ').toLowerCase().includes(kw))
      }, [topics, q])
      return h('aside', { className: 'xhy-rail' },
        h('div', { className: 'xhy-railhead' },
          h('div', { className: 'xhy-railtitle' },
            h('h2', null, `商机课题${topics.length ? ` · ${topics.length}` : ''}`),
            h('button', { type: 'button', className: 'xhy-addbtn', onClick: onNew }, h(IcoPlus, { size: 11 }), '新课题')),
          h('label', { className: 'xhy-search' },
            h(IcoSearch, null),
            h('input', { value: q, placeholder: '筛选课题 / 搜索词', 'aria-label': '筛选课题', onChange: (ev) => setQ(ev.target.value) }))),
        h('div', { className: 'xhy-list' },
          loading && !topics.length ? h('div', { className: 'xhy-empty' }, '读取课题…') : null,
          error ? h('div', { className: 'xhy-err-line', style: { margin: '6px 4px' } }, `课题读取失败：${error}`) : null,
          !loading && !error && !topics.length ? h('div', { className: 'xhy-empty' }, '还没有课题，点「新课题」写一句需求') : null,
          list.map((t) => {
            const c = t.counts || {}
            const stageLabel = (STAGES.find((s) => s.key === t.stage) || STAGES[0]).label
            return h('div', {
              key: t.id,
              role: 'button',
              tabIndex: 0,
              'aria-pressed': t.id === sel,
              className: `xhy-topic${t.id === sel ? ' active' : ''}`,
              onClick: () => onPick(t.id),
              onKeyDown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  onPick(t.id)
                }
              },
            },
              h('span', { className: 'tn', title: t.need }, t.need),
              h('span', { className: 'tm' },
                h('span', null, stageLabel),
                h('span', null, `${(t.keywords || []).filter((k) => k.enabled !== false).length} 个词`),
                h('span', null, t.latestDay ? `采于 ${dayText(t.latestDay)}` : '未采集'),
                c.direct ? h('span', null, `直接竞品 ${c.direct}`) : null))
          })))
    }

    /** 阶段导航：七个阶段都可点；建议下一步描边高亮 */
    function StageNav({ topic, stage, onStage }) {
      const next = suggestStage(topic)
      return h('nav', { className: 'xhy-stages', role: 'tablist', 'aria-label': '课题阶段' },
        STAGES.map((s) => h('button', {
          key: s.key,
          type: 'button',
          role: 'tab',
          'aria-selected': stage === s.key,
          className: `xhy-stage${stage === s.key ? ' on' : ''}${next === s.key ? ' next' : ''}`,
          title: next === s.key ? '建议下一步' : '',
          onClick: () => onStage(s.key),
        }, s.label)))
    }

    /** 列表输入框：编辑时保留原文，失焦时才拆成数组（否则打不出分隔符） */
    function ListInput({ value, placeholder, onChange }) {
      const joined = joinList(value)
      const [draft, setDraft] = useState(joined)
      useEffect(() => { setDraft(joined) }, [joined])
      return h('input', {
        type: 'text',
        value: draft,
        placeholder,
        onChange: (ev) => setDraft(ev.target.value),
        onBlur: () => onChange(splitList(draft)),
      })
    }

    /** 意图编辑器：新课题确认页与「立题」阶段共用 */
    function IntentEditor({ intent, onChange }) {
      const it = intent || {}
      const set = (patch) => onChange(Object.assign({}, it, patch))
      const text = (key, label, placeholder) => [
        h('label', { key: `${key}-l` }, label),
        h('input', { key: `${key}-i`, type: 'text', value: it[key] || '', placeholder, onChange: (ev) => set({ [key]: ev.target.value }) }),
      ]
      const list = (key, label, placeholder) => [
        h('label', { key: `${key}-l` }, label),
        h(ListInput, { key: `${key}-i`, value: it[key], placeholder, onChange: (v) => set({ [key]: v }) }),
      ]
      return h('div', { className: 'xhy-igrid' },
        ...text('core', '核心服务', '如：代发布'),
        ...list('coreSynonyms', '同义说法', '代上架、代上线（顿号分隔）'),
        ...list('objects', '服务对象', '微信小程序、APP、网站'),
        h('label', { key: 'form-l' }, '形态'),
        h('select', { key: 'form-i', value: it.form || 'other', onChange: (ev) => set({ form: ev.target.value }) },
          Object.keys(FORM_LABEL).map((k) => h('option', { key: k, value: k }, FORM_LABEL[k]))),
        ...text('mustHave', '判定标准', '标题满足什么才算同一门生意'),
        ...list('alternatives', '替代形态', '上架教程、开发+上架一条龙'),
        ...list('exclude', '排除', '小程序源码、APP会员'),
        ...text('buyer', '目标买家', '谁会买'))
    }

    /** 搜索词编辑器：勾选启用、改词、改角色、删除、追加（最多 5 个） */
    function KeywordEditor({ keywords, onChange }) {
      const list = Array.isArray(keywords) ? keywords : []
      const patch = (i, p) => onChange(list.map((k, j) => (j === i ? Object.assign({}, k, p) : k)))
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        list.map((k, i) => h('div', { key: i, className: 'xhy-kwrow' },
          h('input', { type: 'checkbox', checked: k.enabled !== false, 'aria-label': `启用 ${k.word}`, onChange: (ev) => patch(i, { enabled: ev.target.checked }) }),
          h('input', { type: 'text', value: k.word, onChange: (ev) => patch(i, { word: ev.target.value }) }),
          h('select', { value: k.role || 'core', onChange: (ev) => patch(i, { role: ev.target.value }) },
            h('option', { value: 'core' }, ROLE_LABEL.core),
            h('option', { value: 'adjacent' }, ROLE_LABEL.adjacent)),
          h('span', { className: 'xhy-muted', title: k.reason || '' }, probeText(k)),
          h('button', {
            type: 'button',
            className: 'xhy-iconbtn',
            title: '删除',
            'aria-label': `删除 ${k.word}`,
            onClick: () => onChange(list.filter((_, j) => j !== i)),
          }, h(IcoX, { size: 12 })))),
        list.length < MAX_TOPIC_KEYWORDS
          ? h('button', {
              type: 'button',
              className: 'xhy-btn sm',
              style: { alignSelf: 'flex-start' },
              onClick: () => onChange(list.concat([{ word: '', role: 'adjacent', enabled: true, reason: '手动添加' }])),
            }, '+ 加一个词')
          : h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, `最多 ${MAX_TOPIC_KEYWORDS} 个词`))
    }

    /** 新课题弹窗：写需求 → 理解（意图 + 搜索词 + 预检）→ 确认后建课题 */
    function IntakeModal({ onClose, onCreated }) {
      const [need, setNeed] = useState('')
      const [step, setStep] = useState('input') // input | loading | confirm | saving
      const [draft, setDraft] = useState(null) // { mode, intent, keywords }
      const [error, setError] = useState('')
      const busy = step === 'loading' || step === 'saving'

      /** 调 topics.understand，拿意图与搜索词 */
      async function understand() {
        if (need.trim().length < 2) {
          setError('先写一句需求，至少 2 个字')
          return
        }
        setStep('loading')
        setError('')
        try {
          const data = await rpc('topics.understand', { need: need.trim() })
          setDraft({ mode: data.mode, intent: data.intent, keywords: data.keywords || [] })
          setStep('confirm')
        } catch (err) {
          setError(errText(err))
          setStep('input')
        }
      }

      /** 用确认后的意图与搜索词建课题 */
      async function create() {
        const keywords = draft.keywords.filter((k) => String(k.word || '').trim())
        if (!keywords.some((k) => k.enabled !== false)) {
          setError('至少勾选一个搜索词')
          return
        }
        setStep('saving')
        setError('')
        try {
          const data = await rpc('topics.create', { need: need.trim(), intent: draft.intent, keywords })
          onCreated(data.topic)
        } catch (err) {
          setError(errText(err))
          setStep('confirm')
        }
      }

      const confirmView = draft && (step === 'confirm' || step === 'saving')
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: busy ? undefined : onClose }),
        h('div', { className: 'xhy-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '新课题', style: { width: 'min(720px, 94vw)' } },
          h('div', { className: 'mhd' }, '新课题',
            h('div', { className: 'sub' }, '写一句想研究的生意，例如「微信小程序、APP、网站代发布」。AI 会整理成意图和搜索词，确认后再建。')),
          h('div', { className: 'mbd' },
            h('label', { className: 'xhy-field' },
              h('label', null, '需求原话'),
              h('input', {
                value: need,
                autoFocus: true,
                disabled: step !== 'input',
                placeholder: '微信小程序、APP、网站代发布',
                onChange: (ev) => setNeed(ev.target.value),
                onKeyDown: (ev) => { if (ev.key === 'Enter' && step === 'input') understand() },
              })),
            step === 'loading' ? h('div', { className: 'xhy-muted' }, '正在理解需求并预检搜索词（每个词约 10–30 秒）…') : null,
            confirmView && draft.mode === 'rule'
              ? h('div', { className: 'xhy-note', style: { borderLeftColor: WARN } }, '模型不可用，这是规则解析的结果，建议逐项检查。')
              : null,
            confirmView
              ? h('div', { className: 'xhy-sec' },
                  h('div', { className: 'hd' }, '意图'),
                  h('div', { className: 'bd' }, h(IntentEditor, { intent: draft.intent, onChange: (intent) => setDraft(Object.assign({}, draft, { intent })) })))
              : null,
            confirmView
              ? h('div', { className: 'xhy-sec' },
                  h('div', { className: 'hd' }, '搜索词', h('span', { className: 'hint' }, '核心词直接对应需求；相邻词覆盖同一批买家')),
                  h('div', { className: 'bd' }, h(KeywordEditor, { keywords: draft.keywords, onChange: (keywords) => setDraft(Object.assign({}, draft, { keywords })) })))
              : null,
            error ? h('div', { className: 'xhy-err-line' }, error) : null),
          h('div', { className: 'mft' },
            h('button', { type: 'button', className: 'xhy-btn', disabled: busy, onClick: onClose }, '取消'),
            confirmView
              ? h(React.Fragment, null,
                  h('button', { type: 'button', className: 'xhy-btn', disabled: busy, onClick: () => { setStep('input'); setDraft(null) } }, '改需求'),
                  h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: create }, step === 'saving' ? '建立中…' : '建立课题'))
              : h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: understand }, step === 'loading' ? '理解中…' : '理解需求'))))
    }

    /** 「立题」阶段：查看与修改意图、搜索词；删除课题 */
    function IntakeStage({ topic, onSaved, onDeleted }) {
      const [intent, setIntent] = useState(topic.intent)
      const [keywords, setKeywords] = useState(topic.keywords)
      const [saving, setSaving] = useState(false)
      const [confirming, setConfirming] = useState(false)
      const [error, setError] = useState('')
      useEffect(() => {
        setIntent(topic.intent)
        setKeywords(topic.keywords)
        setError('')
        setConfirming(false)
      }, [topic.id, topic.updatedAt])

      /** 保存意图与搜索词；意图变了后端会让判定缓存自动失效 */
      async function save() {
        setSaving(true)
        setError('')
        try {
          const data = await rpc('topics.update', {
            id: topic.id,
            intent,
            keywords: keywords.filter((k) => String(k.word || '').trim()),
          })
          onSaved(data.topic)
        } catch (err) {
          setError(errText(err))
        } finally {
          setSaving(false)
        }
      }

      /** 删除课题（快照文件保留） */
      async function remove() {
        try {
          await rpc('topics.delete', { id: topic.id })
          onDeleted()
        } catch (err) {
          setError(errText(err))
        }
      }

      const sourceHint = intent && intent.source === 'rule' ? '规则解析，建议检查' : intent && intent.source === 'manual' ? '手动修改过' : 'AI 整理'
      return h('div', { className: 'xhy-stagebody' },
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '需求原话', h('span', { className: 'hint' }, '原话不改写；改意图后判定会按新意图重做')),
          h('div', { className: 'bd' }, topic.need)),
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '意图', h('span', { className: 'hint' }, sourceHint)),
          h('div', { className: 'bd' }, h(IntentEditor, { intent, onChange: setIntent }))),
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '搜索词'),
          h('div', { className: 'bd' }, h(KeywordEditor, { keywords, onChange: setKeywords }))),
        error ? h('div', { className: 'xhy-err-line' }, error) : null,
        h('div', { className: 'xhy-row' },
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: saving, onClick: save }, saving ? '保存中…' : '保存'),
          h('span', { style: { flex: 1 } }),
          confirming
            ? h(React.Fragment, null,
                h('span', { className: 'xhy-muted', style: { fontSize: '12px' } }, '课题独占的搜索词会停止采集，快照保留'),
                h('button', { type: 'button', className: 'xhy-btn', onClick: () => setConfirming(false) }, '取消'),
                h('button', { type: 'button', className: 'xhy-btn danger', onClick: remove }, '确认删除'))
            : h('button', { type: 'button', className: 'xhy-btn', onClick: () => setConfirming(true) }, '删除课题')))
    }

    /** 「采集」阶段：各词最近采集情况、复采频率、立即采集 */
    function CollectStage({ topic, onChanged }) {
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState(null)
      const [error, setError] = useState('')

      /** 采集本课题全部启用的词 */
      async function run() {
        setBusy(true)
        setError('')
        setResult(null)
        try {
          setResult(await rpc('topics.collect', { id: topic.id }))
          onChanged()
        } catch (err) {
          setError(errText(err))
        } finally {
          setBusy(false)
        }
      }

      /** 改复采频率（第 1 期只有每天 / 关闭） */
      async function setCadence(cadence) {
        try {
          await rpc('topics.update', { id: topic.id, cadence })
          onChanged()
        } catch (err) {
          setError(errText(err))
        }
      }

      const rows = (topic.keywords || []).filter((k) => k.enabled !== false)
      return h('div', { className: 'xhy-stagebody' },
        h('div', { className: 'xhy-sec' },
          h('div', { className: 'hd' }, '搜索词与最近采集'),
          h('div', { className: 'bd' },
            h('table', { className: 'xhy-hist' },
              h('thead', null, h('tr', null, h('th', null, '搜索词'), h('th', null, '角色'), h('th', null, '最近一天'), h('th', null, '样本'))),
              h('tbody', null, rows.map((k) => h('tr', { key: k.word },
                h('td', null, k.word),
                h('td', null, ROLE_LABEL[k.role] || k.role),
                h('td', null, k.latestDay ? dayText(k.latestDay) : '未采集'),
                h('td', null, k.sampled == null ? '—' : int(k.sampled)))))))),
        h('div', { className: 'xhy-row' },
          h('label', { className: 'xhy-muted', style: { fontSize: '12px' } }, '自动复采 ',
            h('select', { value: topic.cadence === 'off' ? 'off' : 'daily', onChange: (ev) => setCadence(ev.target.value) },
              h('option', { value: 'daily' }, '每天'),
              h('option', { value: 'off' }, '关闭'))),
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: busy, onClick: run },
            busy ? '采集中…（每个词 10–30 秒）' : '立即采集这个课题')),
        result
          ? h('div', { className: 'xhy-note', style: { borderLeftColor: OK } },
              `完成：成功 ${int(result.okCount)} 个词，失败 ${int(result.failCount)} 个。下一步去「筛选」看三分类。`)
          : null,
        error ? h('div', { className: 'xhy-err-line' }, error) : null)
    }

    /** 「筛选」阶段：三分类页签、判定理由与来源、一键改判、点标题看详情 */
    function FilterStage({ topic, version, onOpenItem }) {
      const [cls, setCls] = useState('direct')
      const [state, setState] = useState({ loading: true, error: '', data: null })

      /** 拉三分类结果；refresh=true 忽略缓存重判 */
      const load = useCallback(async (refresh) => {
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        try {
          const data = await rpc('topics.items', refresh ? { id: topic.id, refresh: true } : { id: topic.id })
          setState({ loading: false, error: '', data })
        } catch (err) {
          setState({ loading: false, error: errText(err), data: null })
        }
      }, [topic.id])
      useEffect(() => { load(false) }, [load, topic.intentHash, version])

      /** 手动改判后刷新列表 */
      async function rejudge(itemId, next) {
        try {
          await rpc('topics.judge', { id: topic.id, itemId, class: next })
          load(false)
        } catch (err) {
          setState((s) => Object.assign({}, s, { error: errText(err) }))
        }
      }

      const data = state.data
      const counts = (data && data.counts) || {}
      const stats = (data && data.stats) || {}
      const items = data ? data.items.filter((it) => it.class === cls) : []
      return h('div', { className: 'xhy-stagebody' },
        h('div', { className: 'xhy-row', style: { justifyContent: 'space-between' } },
          h('div', { className: 'xhy-ctabs', role: 'tablist' },
            Object.keys(CLASS_META).map((k) => h('button', {
              key: k,
              type: 'button',
              role: 'tab',
              'aria-selected': cls === k,
              className: `xhy-ctab${cls === k ? ' on' : ''}`,
              onClick: () => setCls(k),
            }, `${CLASS_META[k].label} ${int(counts[k] || 0)}`))),
          h('div', { className: 'xhy-row' },
            data ? h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
              `AI ${int(stats.byAi || 0)} · 规则 ${int(stats.byRule || 0)} · 手动 ${int(stats.manual || 0)}`) : null,
            h('button', { type: 'button', className: 'xhy-btn sm', disabled: state.loading, onClick: () => load(true) },
              state.loading ? '判定中…' : '重新判定'))),
        data && data.mode === 'rule'
          ? h('div', { className: 'xhy-note', style: { borderLeftColor: WARN } }, '模型不可用，本次用规则判定；拿不准的放在「替代品」里并写了「存疑」。')
          : null,
        state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
        !state.loading && data && !data.items.length ? h('div', { className: 'xhy-empty' }, '还没有样本，先去「采集」跑一轮') : null,
        items.length
          ? h('div', { className: 'xhy-jlist' },
              items.map((it) => h('div', { key: it.itemId, className: 'xhy-jrow' },
                h('div', { style: { minWidth: 0 } },
                  h('div', {
                    className: 'tt',
                    role: 'button',
                    tabIndex: 0,
                    title: it.title,
                    onClick: () => onOpenItem(it),
                    onKeyDown: (ev) => { if (ev.key === 'Enter') onOpenItem(it) },
                  }, it.title),
                  h('div', { className: 'why', title: it.reason }, `${JUDGE_MODE_LABEL[it.judgeMode] || '规则'}：${it.reason || '—'}`)),
                h('span', null, money(it.price)),
                h('span', null, it.want == null ? '—' : `${int(it.want)} 想要`),
                h('span', { className: 'kw', title: (it.keywords || []).join(' / ') }, (it.keywords || []).join(' / ')),
                h('select', { value: it.class, 'aria-label': '改判', onChange: (ev) => rejudge(it.itemId, ev.target.value) },
                  Object.keys(CLASS_META).map((k) => h('option', { key: k, value: k }, CLASS_META[k].label))))))
          : null)
    }

    /** 商品详情抽屉：基础字段、判定与改判、想要数历史（详情字段第 2 期接入） */
    function ItemDrawer({ topicId, itemId, onClose, onChanged }) {
      const [state, setState] = useState({ loading: true, error: '', data: null })

      /** 读单条商品详情 */
      const load = useCallback(async () => {
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        try {
          setState({ loading: false, error: '', data: await rpc('topics.item', { id: topicId, itemId }) })
        } catch (err) {
          setState({ loading: false, error: errText(err), data: null })
        }
      }, [topicId, itemId])
      useEffect(() => { load() }, [load])

      /** 改判（空串 = 恢复自动判定） */
      async function rejudge(next) {
        try {
          await rpc('topics.judge', { id: topicId, itemId, class: next })
          await load()
          onChanged()
        } catch (err) {
          setState((s) => Object.assign({}, s, { error: errText(err) }))
        }
      }

      const d = state.data
      const it = (d && d.item) || {}
      const judge = (d && d.judge) || {}
      const meta = CLASS_META[judge.class] || null
      const autoMeta = judge.auto ? CLASS_META[judge.auto.class] : null
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: onClose }),
        h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '商品详情' },
          h('div', { className: 'dhd' },
            h('h3', { title: it.title || '' }, it.title || '商品详情'),
            h('button', { type: 'button', className: 'xhy-iconbtn x', title: '关闭', 'aria-label': '关闭', onClick: onClose }, h(IcoX, { size: 15 }))),
          h('div', { className: 'dbd' },
            state.loading && !d ? h('div', { className: 'xhy-muted' }, '读取中…') : null,
            state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
            d ? h(React.Fragment, null,
              h('div', { className: 'xhy-price-row' },
                h('span', { className: 'xhy-pricebig' }, money(it.price)),
                h('span', { className: 'xhy-pill' }, h('i', null), it.want == null ? '想要 —' : `${int(it.want)} 人想要`),
                meta ? h('span', { className: `xhy-jbadge ${meta.tone}` }, meta.label) : null),
              h('div', { className: 'xhy-kv' },
                h('b', null, '商品 ID'), h('span', null, it.itemId || '—'),
                h('b', null, '卖家'), h('span', null, it.seller || '—'),
                h('b', null, '地区'), h('span', null, it.region || '—'),
                h('b', null, '命中搜索词'), h('span', null, (it.keywords || []).join(' / ') || '—'),
                h('b', null, '首次观测'), h('span', null, it.firstSeen ? dayText(it.firstSeen) : '—'),
                h('b', null, '链接'), h('span', { style: { wordBreak: 'break-all' } },
                  it.url ? h('a', { href: it.url, target: '_blank', rel: 'noreferrer noopener' }, '在闲鱼打开') : '—')),
              h('div', { className: 'xhy-sec' },
                h('div', { className: 'hd' }, '判定', h('span', { className: 'hint' }, `${JUDGE_MODE_LABEL[judge.mode] || '规则'}判定`)),
                h('div', { className: 'bd' },
                  h('div', null, judge.reason || '—'),
                  judge.mode === 'manual' && autoMeta
                    ? h('div', { className: 'xhy-muted', style: { fontSize: '11.5px', marginTop: '4px' } },
                        `自动判定原为：${autoMeta.label}（${judge.auto.reason || ''}）`)
                    : null,
                  h('div', { className: 'xhy-row', style: { marginTop: '8px' } },
                    Object.keys(CLASS_META).map((k) => h('button', {
                      key: k,
                      type: 'button',
                      className: `xhy-btn sm${judge.class === k ? ' primary' : ''}`,
                      onClick: () => rejudge(k),
                    }, CLASS_META[k].label)),
                    judge.mode === 'manual'
                      ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => rejudge('') }, '恢复自动判定')
                      : null))),
              h('div', { className: 'xhy-sec' },
                h('div', { className: 'hd' }, '想要数历史', h('span', { className: 'hint' }, '每次采集记一笔；浏览、收藏、上架时间等详情字段第 2 期接入')),
                h('div', { className: 'bd' },
                  d.history && d.history.length > 1
                    ? h('table', { className: 'xhy-hist' },
                        h('thead', null, h('tr', null, h('th', null, '日期'), h('th', null, '搜索词'), h('th', null, '想要'), h('th', null, '价格'), h('th', null, '排名'))),
                        h('tbody', null, d.history.map((r) => h('tr', { key: r.day },
                          h('td', null, dayText(r.day)),
                          h('td', null, r.keyword),
                          h('td', null, r.want == null ? '—' : int(r.want)),
                          h('td', null, money(r.price)),
                          h('td', null, r.rank == null ? '—' : String(r.rank))))))
                    : h('div', { className: 'xhy-muted' }, '只有一次采集记录，多采几天才能看出变化')))) : null)))
    }
```

- [ ] **Step 2: 生成并做语法检查**

Run: `node scripts/build-client.mjs; node --check lib/client.js`
Expected: `lib/client.js regenerated`；`node --check` 无输出（语法正确）。组件此时还没被 Panel 使用，界面行为不变。

Run: `node tests/ui-check.mjs`
Expected: 仍然全部通过。

- [ ] **Step 3: 提交**

```powershell
git add -- lib/ui/20-topics.js lib/client.js
git commit -m "feat(hunter): 课题界面组件（课题列表、阶段导航、立题、采集、筛选、商品详情）" -- lib/ui/20-topics.js lib/client.js
```

---

### Task 10: Panel 接入课题与阶段导航，移除旧对象管理界面

**Files:**
- Modify: `lib/ui/50-panel.js`
- Modify: `lib/client.js`（重新生成）

**Constraints:** 「分析 / 决策 / 方案 / 跟踪」阶段沿用现有页面（按当前选中的搜索词对象工作），本期不重写它们。

- [ ] **Step 1: 加状态**

在 `const [toastMsg, setToastMsg] = useState('')` 之后加：

```js
      // 商机课题：左栏是课题列表，主区按阶段切换
      const [topicBoot, setTopicBoot] = useState({ loading: true, error: '', topics: [] })
      const [selTopic, setSelTopic] = useState('')
      const [stage, setStage] = useState('')
      const [intakeOpen, setIntakeOpen] = useState(false)
      const [itemOpen, setItemOpen] = useState('')
      const [filterVersion, setFilterVersion] = useState(0)
```

删除这三行状态（旧对象管理专用）：

```js
      const [modal, setModal] = useState(null)
      const [confirmDel, setConfirmDel] = useState(null)
      const [explodePreview, setExplodePreview] = useState(null) // null=关闭；{url,title,price,want,seller,region}
```

以及它上面那行注释 `// AI 拆词预览：{ core, buyer, items:[...], busy }`。

- [ ] **Step 2: 加 `loadTopics` 并在挂载时调用**

在 `const loadSubjects = useCallback(...)` 整个定义之后加：

```js
      /** 读课题列表；保留当前选中，没有就选第一个 */
      const loadTopics = useCallback(async () => {
        setTopicBoot((b) => Object.assign({}, b, { loading: true, error: '' }))
        try {
          const data = await rpc('topics.list', {})
          const topics = Array.isArray(data.topics) ? data.topics : []
          setTopicBoot({ loading: false, error: '', topics })
          setSelTopic((prev) => (prev && topics.some((t) => t.id === prev) ? prev : (topics[0] && topics[0].id) || ''))
        } catch (err) {
          setTopicBoot({ loading: false, error: String((err && err.message) || err), topics: [] })
        }
      }, [])
```

挂载 effect 里 `loadSubjects()` 的下一行加 `loadTopics()`。

- [ ] **Step 3: Esc 处理改为新弹层**

把 Esc effect 改为：

```js
      useEffect(() => {
        const onKey = (ev) => {
          if (ev.key !== 'Escape') return
          if (itemOpen) setItemOpen('')
          else if (intakeOpen) setIntakeOpen(false)
          else if (drawer) setDrawer(null)
          else if (alertOpen) setAlertOpen(false)
          else if (drill) setDrill(null)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [itemOpen, intakeOpen, drawer, alertOpen, drill])
```

- [ ] **Step 4: 删除旧对象管理逻辑**

删除以下整段定义：`saveSubject`、`confirmExplode`、`deleteSubject`（三个 `useCallback`），`renderRail`、`renderModal`、`renderForm`、`renderExplodePreview`（四个函数，含上方的注释块）。

在 `renderResearch` 里删除 `renderExplodePreview(),` 这一行；`renderResearch` 空状态里 `onClick: () => setModal({...})` 的按钮改为 `onClick: () => setIntakeOpen(true)`，按钮文字改为 `'+ 新课题'`。

Run: `rg -n "setModal|confirmDel|setConfirmDel|explodePreview|setExplodePreview|saveSubject|confirmExplode|deleteSubject|renderRail|renderForm|renderModal|renderExplodePreview" lib/ui`
Expected: 无输出。有残留就按同样方式删掉或改成 `setIntakeOpen(true)`。

- [ ] **Step 5: 课题派生数据与切换**

在 `pickSubject` 的 `useCallback` 定义之后加：

```js
      const topic = useMemo(() => topicBoot.topics.find((t) => t.id === selTopic) || null, [topicBoot.topics, selTopic])

      /** 课题内可切换的研究对象：启用的搜索词 + 盯梢对象（分析 / 方案 / 跟踪沿用旧页面，按对象工作） */
      const topicSubjectIds = useMemo(() => {
        if (!topic) return []
        return [
          ...(topic.keywords || []).filter((k) => k.enabled !== false && k.subjectId).map((k) => k.subjectId),
          ...(topic.watchTargets || []).map((w) => w.subjectId),
        ].filter(Boolean)
      }, [topic])

      // 换课题：回到它记住的阶段，旧页面切到该课题的第一个对象
      useEffect(() => {
        if (!topic) return
        setStage(topic.stage || suggestStage(topic))
        setItemOpen('')
        if (topicSubjectIds.length && !topicSubjectIds.includes(selRef.current)) pickSubject(topicSubjectIds[0])
      }, [topic && topic.id])

      /** 切阶段：本地立即切，后台记住（软引导，不拦） */
      const changeStage = useCallback((key) => {
        setStage(key)
        if (tab === 'accounts') setTab('research')
        if (selTopic) rpc('topics.update', { id: selTopic, stage: key }).catch(() => {})
      }, [selTopic, tab])

      /** 课题建立 / 修改 / 删除后：刷新课题与对象，筛选重新拉取 */
      const afterTopicChanged = useCallback(async (nextTopic) => {
        await Promise.all([loadTopics(), loadSubjects()])
        if (nextTopic && nextTopic.id) setSelTopic(nextTopic.id)
        setFilterVersion((v) => v + 1)
      }, [loadTopics, loadSubjects])
```

- [ ] **Step 6: 子页签只留分析用的三个**

`renderTabs` 的 `list` 改为：

```js
        const list = [
          { key: 'research', label: '调研' },
          { key: 'compare', label: '对比', cnt: cmpPick.length ? String(cmpPick.length) : '' },
          { key: 'insight', label: '洞察', cnt: insights.length ? String(insights.length) : '' },
        ]
```

- [ ] **Step 7: 主区按阶段路由**

把 `renderMain` 整个替换为：

```js
      /** 分析 / 决策 / 方案 / 跟踪沿用旧页面：顶部一排词，切换旧页面看的是哪个对象 */
      function renderKeywordSwitch() {
        if (topicSubjectIds.length < 2) return null
        return h('div', { className: 'xhy-ctabs', key: 'kwswitch', style: { padding: '10px 16px 0' } },
          topicSubjectIds.map((id) => {
            const s = subjects.find((x) => x.id === id)
            return h('button', {
              key: id,
              type: 'button',
              className: `xhy-ctab${sel === id ? ' on' : ''}`,
              onClick: () => pickSubject(id),
            }, (s && s.name) || id)
          }))
      }

      /** 主区：账号管理优先；否则阶段导航 + 当前阶段内容 */
      function renderMain() {
        if (tab === 'accounts') {
          return h('main', { className: 'xhy-main', key: 'main' },
            h('div', { className: 'xhy-row', style: { padding: '12px 16px 0' } },
              h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setTab('research') }, '← 返回课题')),
            renderAccounts())
        }
        if (!topic) {
          return h('main', { className: 'xhy-main', key: 'main' },
            h('div', { className: 'xhy-empty', style: { margin: '40px auto' } },
              topicBoot.loading ? '读取课题…' : '还没有课题，点左上「新课题」写一句需求'))
        }
        let body = null
        if (stage === 'intake') {
          body = h(IntakeStage, {
            key: `intake-${topic.id}`,
            topic,
            onSaved: (t) => afterTopicChanged(t),
            onDeleted: () => { setSelTopic(''); afterTopicChanged(null) },
          })
        } else if (stage === 'collect') {
          body = h(CollectStage, { key: `collect-${topic.id}`, topic, onChanged: () => afterTopicChanged(topic) })
        } else if (stage === 'filter') {
          body = h(FilterStage, { key: `filter-${topic.id}`, topic, version: filterVersion, onOpenItem: (it) => setItemOpen(it.itemId) })
        } else if (stage === 'analyze') {
          body = h(React.Fragment, null, renderKeywordSwitch(), renderTabs(),
            tab === 'compare' ? renderCompare() : tab === 'insight' ? renderInsight() : renderResearch())
        } else if (stage === 'decide') {
          body = h(React.Fragment, null, renderKeywordSwitch(),
            h('div', { className: 'xhy-note', key: 'decide-note', style: { margin: '12px 16px 0', borderLeftColor: BRAND } },
              '决策留档（做 / 观望 / 放弃 + 理由）在第 3 期上线；现在先看下面的洞察与机会分。'),
            renderInsight())
        } else if (stage === 'plan') {
          body = h(React.Fragment, null, renderKeywordSwitch(), renderPlanTab())
        } else {
          body = h(React.Fragment, null, renderKeywordSwitch(), renderWatchBlock())
        }
        return h('main', { className: 'xhy-main', key: 'main' },
          h(StageNav, { key: 'stages', topic, stage, onStage: changeStage }),
          body)
      }
```

- [ ] **Step 8: 组装处替换左栏、挂弹层与样式**

组装处 `h('div', { className: 'xhy-body', key: 'body' }, renderRail(), renderMain(), renderAside())` 改为：

```js
          h('div', { className: 'xhy-body', key: 'body' },
            h(TopicRail, {
              key: 'rail',
              topics: topicBoot.topics,
              sel: selTopic,
              loading: topicBoot.loading,
              error: topicBoot.error,
              onPick: setSelTopic,
              onNew: () => setIntakeOpen(true),
            }),
            renderMain(),
            renderAside()),
```

删除组装处的 `renderModal(),` 与 `renderForm(),` 两行；在 `renderDrawer(),` 之后加：

```js
          intakeOpen
            ? h(IntakeModal, {
                key: 'intake',
                onClose: () => setIntakeOpen(false),
                onCreated: (t) => { setIntakeOpen(false); afterTopicChanged(t) },
              })
            : null,
          itemOpen && topic
            ? h(ItemDrawer, {
                key: 'item',
                topicId: topic.id,
                itemId: itemOpen,
                onClose: () => setItemOpen(''),
                onChanged: () => setFilterVersion((v) => v + 1),
              })
            : null,
```

在 `h('style', { key: 'assist-css' }, ASSIST_CSS),` 之后加：

```js
        h('style', { key: 'topic-css' }, TOPIC_CSS),
```

- [ ] **Step 9: 生成并语法检查**

Run: `node scripts/build-client.mjs; node --check lib/client.js`
Expected: 生成成功、无语法错误。（ui-check 要等 Task 11 的夹具，此时预期会因缺 `topics.list` 夹具而失败。）

- [ ] **Step 10: 提交**

```powershell
git add -- lib/ui/50-panel.js lib/client.js
git commit -m "feat(hunter): 面板改为课题列表 + 七阶段导航，旧页面按阶段挂载" -- lib/ui/50-panel.js lib/client.js
```

---

### Task 11: UI 检查夹具与断言

**Files:**
- Create: `fixtures/topics.list.json`
- Modify: `tests/ui-check.mjs`

- [ ] **Step 1: 写夹具**

创建 `fixtures/topics.list.json`（与 `fixtures/subjects.list.json` 的 4 个对象对应：3 个迁移来的单词课题 + 1 个盯梢课题；第一个停在「分析」阶段，使现有调研页断言继续有效）：

```json
{
  "ok": true,
  "data": {
    "topics": [
      {
        "id": "topic-kw-xhs",
        "need": "小红书下载",
        "intent": { "need": "小红书下载", "core": "下载", "coreSynonyms": ["解析", "提取", "保存", "去水印"], "objects": ["小红书"], "form": "tool", "mustHave": "标题同时体现「下载」与任一服务对象（小红书）", "alternatives": [], "exclude": [], "buyer": "", "source": "rule" },
        "intentHash": "1a2b3c4d",
        "keywords": [{ "word": "小红书下载", "role": "core", "reason": "", "enabled": true, "subjectId": "kw-xhs", "latestDay": "2026-12-09", "sampled": 30 }],
        "stage": "analyze", "status": "researching", "cadence": "daily", "decision": null, "watchTargets": [],
        "migratedFrom": "kw-xhs", "counts": { "direct": 21, "alternative": 6, "irrelevant": 3, "unjudged": 0 },
        "latestDay": "2026-12-09", "createdAt": "2026-12-08T00:00:00.000Z", "updatedAt": "2026-12-18T00:00:00.000Z"
      },
      {
        "id": "topic-kw-dy",
        "need": "抖音下载",
        "intent": { "need": "抖音下载", "core": "下载", "coreSynonyms": ["解析", "提取", "保存", "去水印"], "objects": ["抖音"], "form": "tool", "mustHave": "标题同时体现「下载」与任一服务对象（抖音）", "alternatives": [], "exclude": [], "buyer": "", "source": "rule" },
        "intentHash": "2b3c4d5e",
        "keywords": [{ "word": "抖音下载", "role": "core", "reason": "", "enabled": true, "subjectId": "kw-dy", "latestDay": "2026-12-09", "sampled": 30 }],
        "stage": "analyze", "status": "researching", "cadence": "daily", "decision": null, "watchTargets": [],
        "migratedFrom": "kw-dy", "counts": { "direct": 0, "alternative": 0, "irrelevant": 0, "unjudged": 30 },
        "latestDay": "2026-12-09", "createdAt": "2026-12-08T00:00:00.000Z", "updatedAt": "2026-12-18T00:00:00.000Z"
      },
      {
        "id": "topic-kw-ai",
        "need": "AI短视频",
        "intent": { "need": "AI短视频", "core": "", "coreSynonyms": [], "objects": ["AI短视频"], "form": "other", "mustHave": "标题体现「AI短视频」", "alternatives": [], "exclude": [], "buyer": "", "source": "rule" },
        "intentHash": "3c4d5e6f",
        "keywords": [{ "word": "AI短视频", "role": "core", "reason": "", "enabled": true, "subjectId": "kw-ai", "latestDay": null, "sampled": null }],
        "stage": "collect", "status": "researching", "cadence": "daily", "decision": null, "watchTargets": [],
        "migratedFrom": "kw-ai", "counts": { "direct": 0, "alternative": 0, "irrelevant": 0, "unjudged": 0 },
        "latestDay": null, "createdAt": "2026-12-08T00:00:00.000Z", "updatedAt": "2026-12-18T00:00:00.000Z"
      },
      {
        "id": "topic-watch-targets",
        "need": "盯梢对象（从旧版迁移）",
        "intent": { "need": "盯梢对象（从旧版迁移）", "core": "", "coreSynonyms": [], "objects": ["盯梢对象（从旧版迁移）"], "form": "other", "mustHave": "", "alternatives": [], "exclude": [], "buyer": "", "source": "rule" },
        "intentHash": "4d5e6f70",
        "keywords": [],
        "stage": "track", "status": "researching", "cadence": "off", "decision": null,
        "watchTargets": [{ "type": "seller", "subjectId": "seller-zhiqu", "name": "卖家「智趣资源库」" }],
        "migratedFrom": "item/seller", "counts": { "direct": 0, "alternative": 0, "irrelevant": 0, "unjudged": 0 },
        "latestDay": null, "createdAt": "2026-12-08T00:00:00.000Z", "updatedAt": "2026-12-18T00:00:00.000Z"
      }
    ]
  }
}
```

- [ ] **Step 2: 改 `tests/ui-check.mjs`**

`fixtures` 对象里 `'subjects.list': read('subjects.list.json'),` 后加：

```js
  'topics.list': read('topics.list.json'),
```

把这两条断言：

```js
check('四个 Tab', q('.xhy-tab') === 4, String(q('.xhy-tab')))
```

```js
check('左栏对象 4 个', q('.xhy-subject') === 4, String(q('.xhy-subject')))
```

分别替换为：

```js
check('分析阶段三个子页签', q('.xhy-tab') === 3, String(q('.xhy-tab')))
check('七个阶段', q('.xhy-stage') === 7, String(q('.xhy-stage')))
check('当前阶段是分析', (root.querySelector('.xhy-stage.on') || {}).textContent === '分析')
check('有新课题入口', [...root.querySelectorAll('button')].some((b) => b.textContent.includes('新课题')))
```

```js
check('左栏课题 4 个', q('.xhy-topic') === 4, String(q('.xhy-topic')))
check('左栏课题显示阶段与采集日', text.includes('采于 12-09'))
```

在「尺寸」那组 CSS 断言后加：

```js
check('课题 CSS 已注入', cssText.includes('.xhy-stages{') && cssText.includes('.xhy-jrow{'))
```

- [ ] **Step 3: 运行**

Run: `node tests/ui-check.mjs`
Expected: 「UI 检查全部通过」。若「样本商品表有数据」等旧断言失败，先确认 `sel` 是否被设成 `kw-xhs`（Task 10 Step 5 的 effect），不要放宽断言。

- [ ] **Step 4: 交互冒烟：筛选、详情抽屉、立题、采集、新课题弹窗**

创建 `tests/topics-ui-check.mjs`：

```js
// 课题界面交互冒烟：在 jsdom 里点一遍筛选、详情抽屉、立题、采集、新课题弹窗，确认组件运行无报错。
// 用法：node tests/topics-ui-check.mjs（jsdom 来自 ~/.dsh/profiles/desktop/node_modules，与 ui-check 相同）
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir } from 'node:os'

const NM =
  process.env.DSH_PROFILE_MODULES ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', 'desktop', 'node_modules')
const require = createRequire(`${NM}/`)
const { JSDOM } = require('jsdom')
const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { pretendToBeVisual: true, url: 'http://127.0.0.1/' })
const g = globalThis
g.window = dom.window
g.document = dom.window.document
Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true })
g.HTMLElement = dom.window.HTMLElement
g.Node = dom.window.Node
g.getComputedStyle = dom.window.getComputedStyle
g.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 16)
g.cancelAnimationFrame = (id) => clearTimeout(id)
const React = require('react')
const { createRoot } = require('react-dom/client')

const read = (f) => JSON.parse(readFileSync(`${PLUGIN}/fixtures/${f}`, 'utf8'))
const intent = { need: '微信小程序、APP、网站代发布', core: '代发布', coreSynonyms: ['代上架'], objects: ['微信小程序', 'APP', '网站'], form: 'service', mustHave: 'x', alternatives: [], exclude: [], buyer: '', source: 'rule' }
const items = [
  { itemId: '1', title: '微信小程序代上架', price: 99, want: 35, keywords: ['小红书下载'], class: 'direct', reason: '同时命中', judgeMode: 'rule' },
  { itemId: '2', title: '上架教程', price: 9.9, want: 12, keywords: ['小红书下载'], class: 'alternative', reason: '替代形态', judgeMode: 'rule' },
]
const fixtures = {
  'subjects.list': read('subjects.list.json'),
  'topics.list': read('topics.list.json'),
  report: read('report.json'),
  health: read('health.json'),
  'topics.items': { ok: true, data: { mode: 'rule', items, counts: { direct: 1, alternative: 1, irrelevant: 0 }, stats: { byAi: 0, byRule: 2, manual: 0 } } },
  'topics.item': { ok: true, data: { item: items[0], history: [{ day: '2026-12-17', keyword: 'a', want: 20, price: 99, rank: 1 }, { day: '2026-12-18', keyword: 'a', want: 35, price: 99, rank: 2 }], judge: { class: 'direct', reason: '同时命中', mode: 'rule', auto: null } } },
  'topics.understand': { ok: true, data: { mode: 'rule', intent, keywords: [{ word: '微信小程序代发布', role: 'core', reason: '', enabled: true, probe: { ok: true, count: 30, supply: 2140, note: '' } }] } },
}
const calls = []
const errors = []
const origError = console.error
console.error = (...a) => errors.push(a.map(String).join(' '))
g.fetch = async (_u, init) => {
  const body = init?.body ? JSON.parse(init.body) : {}
  calls.push(body.action)
  return { ok: true, status: 200, json: async () => fixtures[body.action] || { ok: true, data: {} } }
}
dom.window.__ModuleLoader__ = { load: (d) => { g.__def = d } }
await import(pathToFileURL(`${PLUGIN}/lib/client.js`).href)
const api = g.__def.factory((n) => (n === 'react' ? React : {}))
let Panel = null
api.apply({ slots: { inject: (_n, fn) => fn(), register: (m, c) => { if (m.name === 'main') Panel = c; return () => {} } } })
createRoot(document.getElementById('root')).render(React.createElement(Panel, {}))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const root = document.getElementById('root')
/** 按文字找按钮 */
const btn = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text || b.textContent.includes(text))
/** 点一下并等渲染 */
const click = async (el) => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await wait(250) }
/** 点某个阶段 */
const stage = (label) => click([...root.querySelectorAll('.xhy-stage')].find((b) => b.textContent === label))
const out = []
const check = (label, ok) => { out.push(`${ok ? '✓' : '✗'} ${label}`); if (!ok) process.exitCode = 1 }

await wait(800)
await stage('筛选')
check('筛选页有三分类页签', root.querySelectorAll('.xhy-ctab').length >= 3)
check('筛选页列出直接竞品', root.textContent.includes('微信小程序代上架'))
await click(root.querySelector('.xhy-jrow .tt'))
check('详情抽屉打开且有想要历史', root.textContent.includes('想要数历史') && root.querySelectorAll('.xhy-hist tbody tr').length === 2)
await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
check('详情抽屉可关闭', !root.querySelector('.xhy-drawer[aria-label="商品详情"]'))
await stage('立题')
check('立题页显示意图编辑器', root.querySelectorAll('.xhy-igrid input').length >= 6)
await stage('采集')
check('采集页有立即采集按钮', Boolean(btn('立即采集这个课题')))
check('切阶段会记住（topics.update）', calls.includes('topics.update'))
await click(btn('新课题'))
const input = root.querySelector('.xhy-modal input')
Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, '微信小程序、APP、网站代发布')
input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
await wait(100)
await click(btn('理解需求'))
await wait(300)
check('弹窗进入确认页（规则解析提示 + 搜索词预检）', root.textContent.includes('规则解析') && root.textContent.includes('有货 30 条'))
check('无 React 报错', errors.length === 0)

console.error = origError
console.log(out.join('\n'))
if (errors.length) console.log(errors.slice(0, 3).join('\n'))
process.exit(process.exitCode || 0)
```

Run: `node tests/topics-ui-check.mjs`
Expected: 9 行全是 ✓（计划自查时已在插件副本上实跑通过）。

- [ ] **Step 5: 提交**

```powershell
git add -- fixtures/topics.list.json tests/ui-check.mjs tests/topics-ui-check.mjs
git commit -m "test(hunter): UI 检查覆盖课题列表、阶段导航与课题交互" -- fixtures/topics.list.json tests/ui-check.mjs tests/topics-ui-check.mjs
```

---

### Task 12: 浏览器实测（宿主里真跑一遍）

**Files:** 无代码改动（发现问题回到对应 Task 修）。

- [ ] **Step 1: 在 DSH 宿主里打开闲鱼猎手**，依次验证并截图：
  1. 左栏是「商机课题」，旧关键词对象都已迁成课题，点任一课题停在「分析」，调研页数据正常。
  2. 「新课题」输入 `微信小程序、APP、网站代发布` → 「理解需求」：意图里核心服务是「代发布」（或模型给的同义说法），服务对象是三个；搜索词 ≤5 个且每个都带「代发布 / 代上架」语义；预检显示货量。
  3. 建立课题 → 停在「采集」→「立即采集这个课题」成功。
  4. 「筛选」：三个页签有数；直接竞品里没有源码、模板、会员类商品；点标题打开详情抽屉，改判后列表同步变化，「恢复自动判定」可用。
  5. 「立题」里改排除项并保存 → 回「筛选」结果按新意图变化。
  6. 「分析 / 方案 / 跟踪」顶部能在课题的多个词之间切换，旧页面正常。

- [ ] **Step 2:** 记录与设计第 10 节第 1 期验收标准的对照结果（通过 / 不通过 + 截图路径），写进 Task 13 的 README 变更说明。

---

### Task 13: 文档、版本与收尾

**Files:**
- Modify: `README.md`
- Modify: `package.json`（version → `0.6.0`，description 提到商机课题）
- Modify: `docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md`（4.2、4.4、6、7 与实现对齐）

- [ ] **Step 1: README** 在功能说明开头加一节「商机课题」（中文，简短）：一句需求 → 意图 + 最多 5 个搜索词 → 三分类；七阶段导航（立题 / 采集 / 筛选可用，分析 / 方案 / 跟踪沿用原页面，决策第 3 期）；数据文件 `topics.json`、`judge-cache.json`、`judge-overrides.json`；旧研究对象首次启动自动迁移、`subjects.json` 保留。

- [ ] **Step 2: `package.json`** `"version": "0.6.0"`；description 开头改为「闲鱼猎手：卖家视角的商机研究面板。一句需求立题，AI 整理意图与搜索词，按意图把商品分成直接竞品 / 替代品 / 无关；……」（其余保留）。`scripts/market-manifest.ts` 属于仓库发布流程，本期不改。

- [ ] **Step 3: 设计文档对齐实现**
  - 4.2：判定缓存改为独立文件 `judge-cache.json`（键 `topicId::intentHash::itemId`，规则结果也缓存、模型可用后升级）；手动改判存 `judge-overrides.json`，跨意图保留。
  - 4.4：第 1 期 `subjects.json` 继续作为每个搜索词的采集单元（课题经 `keywords[].subjectId` 引用），迁移只新建 `topics.json`、不改写 `subjects.json` 与 `watches.json`；item/seller 对象统一进「盯梢对象（从旧版迁移）」课题；`subjects.legacy.json` 与 watches 改写挪到第 3 期。
  - 6：客户端拆分方式改为 `lib/ui/NN-*.js` 片段 + `scripts/build-client.mjs` 拼接生成 `lib/client.js`。
  - 7：`topics.updateIntent` 改名 `topics.update`（意图 / 搜索词 / 阶段 / 复采频率）；新增 `topics.judge`（改判，空 class 清除）；`topics.collect` 第 1 期同步返回，jobId 轮询放第 2 期。

- [ ] **Step 4: 全量验证**

Run: `npm test; node tests/ui-check.mjs; node tests/topics-ui-check.mjs`
Expected: 三者退出码均为 0。

- [ ] **Step 5: 提交**

```powershell
git add -- README.md package.json ../../docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md
git commit -m "docs(hunter): 0.6.0 商机课题说明，设计文档与第 1 期实现对齐" -- README.md package.json ../../docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md
```

---

## 验收（对应设计第 10 节第 1 期）

- 「微信小程序、APP、网站代发布」无论模型模式还是规则模式，拆出的词都带「代发布 / 代上架」语义（`tests/intent-test.mjs`、`tests/topics-rpc-test.mjs` 第 2 段、Task 12 第 2 条）。
- 直接竞品里不再出现源码、模板、会员（`tests/intent-test.mjs` 第 6 段、`tests/judge-test.mjs`、Task 12 第 4 条）。
- 旧研究对象无损迁移、旧页面在「分析 / 方案 / 跟踪」阶段照常可用（`tests/topics-rpc-test.mjs` 第 1 段、`tests/ui-check.mjs`）。
- 商品可点开看详情与改判（`tests/topics-rpc-test.mjs` 第 5 段、Task 12 第 4 条）；指标 / 卖家 / 分组的下钻抽屉随第 2 期的分析页一起做。
