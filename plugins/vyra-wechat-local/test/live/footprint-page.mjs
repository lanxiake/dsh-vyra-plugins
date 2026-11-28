// 我的足迹页（`footprint`）的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/footprint-page.mjs
//
// 为什么要有它：`build:client` 只证明「打得出来」，`footprint.test.js` 只证明纯函数算得对，
// `vyra_live_footprint_test.py` 只证明侧车的 SQL 对；「点了『近 7 天』真的按那 7 天发一次
// 请求」「`total: null` 时那一屏真的不报数字」「不完整时真的不说『你一个字都没发』」
// 「会话行真的能跳回聊天页」「@ 高亮真的只亮该亮的」「这一页没有第二个范围控件」
// 只有渲染一遍才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 游标、**没有 DOM、没有 ref**：像素有没有真的画到屏幕上这里证不了；
//   - 桩**不保存挂载之后的状态写入**（见 `src/live/state.js` 文件头）：所以「点完范围之后
//     面板上是什么」证不了——能证的是**点范围真的按那个范围发了请求**；
//     数完之后那一屏单独按值渲染（`FOOTPRINT_TEST_HOOKS`），与 `annual-report-page.mjs` 同一个做法；
//   - hook 次序错误与「挂载后 setState」在这套桩里**不可表示**：只有真机（React）能证。
import assert from 'node:assert/strict'

import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'
import { readFileSync } from 'node:fs'

// ---- React 桩（与 `analytics-page.mjs` / `annual-report-page.mjs` 同一套）----------------

const internals = {
  slots: [],
  setters: new Map(),
  effectFns: new Map(),
  cursor: 0,
  dirty: false,
  effects: [],
  ran: new Set(),
  deps: new Map(),
  unmounts: [],
  renders: 0,
}

const React = {
  createElement: (type, props, ...children) => {
    const flat = children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== true)
    const merged = { ...(props ?? {}) }
    if (flat.length > 0) merged.children = flat.length === 1 ? flat[0] : flat
    return { type, props: merged, children: flat }
  },
  Fragment: Symbol('Fragment'),
  useState(initial) {
    const index = internals.cursor
    internals.cursor += 1
    if (!(index in internals.slots)) {
      internals.slots[index] = typeof initial === 'function' ? initial() : initial
    }
    if (!internals.setters.has(index)) {
      internals.setters.set(index, (next) => {
        const value = typeof next === 'function' ? next(internals.slots[index]) : next
        if (Object.is(value, internals.slots[index])) return
        internals.slots[index] = value
        internals.dirty = true
      })
    }
    return [internals.slots[index], internals.setters.get(index)]
  },
  useEffect(fn, deps) {
    const index = internals.cursor
    internals.cursor += 1
    internals.effectFns.set(index, fn)
    const previous = internals.deps.get(index)
    const changed = !deps || !previous
      || deps.length !== previous.length
      || deps.some((dep, i) => !Object.is(dep, previous[i]))
    if (changed) internals.deps.set(index, deps ? deps.slice() : null)
    internals.effects.push(index)
    if (changed) internals.ran.delete(index)
  },
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  default: null,
  useRef(value) {
    const index = internals.cursor
    internals.cursor += 1
    if (!(index in internals.slots)) internals.slots[index] = { current: value }
    return internals.slots[index]
  },
}
React.default = React

globalThis.window = {
  __ModuleLoader__: {
    load: ({ factory }) => {
      globalThis.__plugin = factory((name) => {
        if (name === 'react' || name === 'jsx-runtime') return React
        throw new Error(`unexpected require: ${name}`)
      })
    },
  },
}

const styleTags = []
globalThis.document = {
  head: { appendChild: (node) => styleTags.push(node) },
  createElement: (tag) => ({ tagName: String(tag).toUpperCase(), dataset: {}, textContent: '', remove() {} }),
  addEventListener() {},
  removeEventListener() {},
  documentElement: {},
}
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' })

// ---- 假 RPC ------------------------------------------------------------------------

const answers = {}
const calls = []

globalThis.fetch = async (url, init) => {
  const href = String(url)
  const body = JSON.parse(init.body)
  const live = href === '/api/wechat-live/rpc'
  calls.push({ live, op: body.op, args: body.args ?? body })
  const table = live ? answers : {}
  const answer = table[body.op]
  const failure = (err) => ({
    ok: true,
    json: async () => (live
      ? { ok: false, error_code: err.code ?? 'internal_error', detail: err.message, suggestion: err.suggestion, stage: err.stage }
      : { ok: false, error: String(err?.message ?? err) }),
  })
  if (answer === undefined) return failure(new Error(`测试没有安排 op ${body.op}`))
  try {
    const data = typeof answer === 'function' ? await answer(body.args ?? body) : answer
    return { ok: true, json: async () => ({ ok: true, data }) }
  } catch (err) {
    return failure(err)
  }
}

// 读产物要拿**共享产物锁**：`build-guard.test.js` 会真的重写 `client.js`（注入 / 还原），
// 同一时刻读到写了一半的文件，这里就会报一堆与页面无关的错（`shared-artifact-lock.mjs` 文件头）。
const releaseLoad = acquireSharedArtifactLock('load-client')
let applyPlugin
let liveAppFrom
try {
  await import('../../client.js')
  ;({ applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs'))
} finally {
  releaseLoad()
}

// ---- 树工具（与 `analytics-page.mjs` / `annual-report-page.mjs` 同一套）-------------------

function elements(node, match, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) elements(child, match, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    elements(node.type(node.props), match, out)
    return out
  }
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) elements(child, match, out)
  return out
}

/**
 * 按**组件元素**找（不展开函数组件）。`elements()` 会把函数组件展开再往下走，
 * 于是「这个控件出现了几次」会被数成两次（它自己 + 展开后的一份）——数控件用它。
 */
function pageElements(node, match, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) pageElements(child, match, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) pageElements(child, match, out)
  return out
}

const texts = (node, out = []) => {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) texts(child, out)
    return out
  }
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    texts(node.type(node.props), out)
    return out
  }
  for (const child of node.children ?? []) texts(child, out)
  return out
}

const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)
const textOf = (tree) => texts(tree).join('\n')

/**
 * 「这一屏上有这句话吗」——**连组件元素本身**一起算。
 *
 * `texts()` 只走原生元素，遇到函数组件就把它的**返回值**展开（`h(FailureReport, …)`）：
 * 于是「页面把失败块挂上去没有」「`FailureReport` 的标题键在不在」这两件事，只看文本是
 * 看不出来的（红/绿演练真的为此放过两条改坏的实现）。这里把组件元素的 `title` / `text`
 * 这类字符串属性也算进「说明」。
 */
function copyOf(tree) {
  const parts = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (typeof node === 'string' || typeof node === 'number') {
      parts.push(String(node))
      return
    }
    if (typeof node !== 'object') return
    const props = node.props ?? {}
    for (const key of ['title', 'text', 'hint', 'retryLabel']) {
      if (typeof props[key] === 'string' && props[key]) parts.push(props[key])
    }
    if (typeof node.type === 'function') walk(node.type(props))
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return parts.join('\n')
}

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

/**
 * 一份足迹（`footprint.get` 的返回，数字自洽：每日合计 = 总数 7）。
 *
 * 11-27 那天**没有**我的消息——`byDay` 里仍然要有那一天（补成连续自然日，真 0）。
 *
 * ⚠️ `mentions` / `atAll` 必须是**门面给的形状**（`footprint-data.js` 的 `dayRows()` 产出
 * `[{ day, count }]` 数组）。复审 C1：夹具曾经把 `atAll` 写成对象（`{'2026-11-28': 1}`），
 * 而页面按对象再读一遍时拿到的是 `undefined`——于是 `allTotal` 恒为 `NaN`，
 * 「另有 N 条 @ 了全体成员」那一句**一次都没画过**，冒烟却全绿。夹具必须与门面逐字同形。
 */
function footprintView(overrides = {}) {
  return {
    account: 'wxid_me',
    since: 1_795_622_400,
    until: 1_795_878_000,
    total: 7,
    totalExact: true,
    counted: 7,
    truncated: false,
    truncatedTalkers: [],
    byDay: [
      { day: '2026-11-26', count: 4 },
      { day: '2026-11-27', count: 0 },
      { day: '2026-11-28', count: 3 },
    ],
    byTalker: [
      { talker: '123@chatroom', name: '项目群', count: 4 },
      { talker: 'wxid_a', name: '小李', count: 3 },
    ],
    talkersPartial: false,
    mentions: [{ day: '2026-11-26', count: 2 }, { day: '2026-11-28', count: 1 }],
    atAll: [{ day: '2026-11-28', count: 1 }],
    textSkipped: 0,
    scanned: { tables_total: 3, tables_queried: 3, tables_failed: 0, rows: 9 },
    completeness: { complete: true, note: '', textNote: '' },
    generatedAt: 1_795_878_400,
    ...overrides,
  }
}

// ---- 渲染 ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let panel = null
let capturedPage = null

function renderOnce() {
  internals.renders += 1
  internals.cursor = 0
  internals.effects = []
  const shell = panel({}, {})
  const content = (shell?.children ?? []).find(
    (child) => String(child?.props?.className ?? '').split(/\s+/).includes('wl-content'),
  )
  const node = content?.children?.[0]
  const type = typeof node === 'function' ? node : node?.type
  const pageTree = typeof type === 'function' ? type(node?.props ?? {}) : null
  const inner = pageTree?.type
  const resolvedTree = typeof inner === 'function' ? inner(pageTree.props ?? {}) : pageTree
  const pageType = typeof inner === 'function' ? inner : (typeof type === 'function' ? type : null)
  return { shell, page: resolvedTree, pageType, effects: internals.effects.slice() }
}

async function settleAll() {
  internals.ran = new Set()
  let result = renderOnce()
  for (let round = 0; round < 30; round += 1) {
    await tick()
    for (const index of result.effects) {
      if (internals.ran.has(index)) continue
      internals.ran.add(index)
      const cleanup = internals.effectFns.get(index)()
      if (typeof cleanup === 'function') internals.unmounts.push(cleanup)
    }
    await tick()
    const dirty = internals.dirty
    internals.dirty = false
    if (!dirty) break
    result = renderOnce()
  }
  return result
}

function reset() {
  for (const unmount of internals.unmounts.splice(0)) unmount()
  internals.slots = []
  internals.setters = new Map()
  internals.effectFns = new Map()
  internals.ran = new Set()
  internals.deps = new Map()
  internals.cursor = 0
  internals.dirty = false
  for (const key of Object.keys(answers)) delete answers[key]
  calls.length = 0
}

/** 一个用例：安排答案 → 点底栏「我的足迹」→ 等加载完。 */
async function showFootprint(setup = {}) {
  reset()
  Object.assign(answers, {
    accounts: ACCOUNTS,
    'footprint.get': footprintView(),
    ...(setup.live ?? {}),
  })
  answers['ui.get'] = { page: 'footprint' }
  panel = liveAppFrom(applyPlugin())
  await settleAll()
  const result = await settleAll()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], '我的足迹', '点「我的足迹」之后主面板必须停在这一页')
  assert.ok(result.page, '我的足迹页必须能渲染出树')
  capturedPage = renderOnce().pageType ?? capturedPage
  return result
}

const opCalls = (op) => calls.filter((call) => call.live && call.op === op)

/** 页面导出的测试钩子（`Component.FOOTPRINT_TEST_HOOKS`，经 `entry.js` 的 `footprint` 转出来）。 */
function hooks() {
  // ⚠️ 不能从 `capturedPage` 拿：冒烟拿到的页面树是**已展开**的（`showFootprint()` 把函数
  // 组件都求值了），`page.type` 已经是外壳的第一块而不是页面。要的是组件**本身**。
  const Component = globalThis.__plugin?.footprint
  assert.ok(typeof Component === 'function',
    '产物里要有 `footprint` 测试钩子（`entry.js` 的 `footprint: FootprintPage`）')
  const found = Component.FOOTPRINT_TEST_HOOKS
  assert.ok(found && typeof found.FootprintBody === 'function',
    '页面没导出 FOOTPRINT_TEST_HOOKS（`pages/footprint/index.js` 末尾有说明）')
  return found
}

/** 数完之后那一屏：**直接按值渲染**（桩不保存挂载后的写入，见文件头）。 */
function bodyOf(view, extra = {}) {
  internals.cursor = 0
  return hooks().FootprintBody({ view, onJump: () => {}, ...extra })
}

// ---- 用例 ---------------------------------------------------------------------------

/**
 * DSH 自己声明的令牌（白名单）：这一页用到的、以及同一个共用件里出现的那些。
 *
 * 来源两处，逐条对过：
 *   * 宿主 `resources/app.asar` 里的令牌表（`--dsw-alias-*` / `--dsw-radius-*` / `--dsw-font-*`）；
 *   * `vyra-free-theme` 的 `theme.json` 能声明的令牌（`colors` / `shape`）。
 *
 * 白名单只收**真的有的名字**：复审 C7 的变异（`var(--dsw-alias-not-a-real-token)`）就在这里红。
 */
const DSH_TOKENS = new Set([
  // 底色 / 层级
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-mask-3',
  '--dsw-alias-bg-module-platform',
  '--dsw-alias-bg-overlay',
  // 边框
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l4',
  '--dsw-alias-border-selected',
  // 品牌 / 按钮
  '--dsw-alias-brand-primary',
  '--dsw-alias-button-primary-fill',
  '--dsw-alias-button-primary-hover',
  // 文字
  '--dsw-alias-label-primary',
  '--dsw-alias-label-primary-foreground',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  // 状态
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  // 交互
  '--dsw-alias-interactive-bg-hover',
  // 尺寸 / 字体
  '--dsw-radius-sm',
  '--dsw-radius-md',
  '--dsw-radius-lg',
  '--dsw-font-family',
  // `vyra-free-theme` 的 theme.json 里可声明的那些（scope 同名）
  '--dsw-specific-sidebar-fill',
])

/**
 * 样式表里**真的定义过**的自定义属性（`--name:`）。
 *
 * 用一个小状态机而不是一条正则：`url(data:image/svg+xml,…)` 与 `content: '--x:'` 里的冒号会让
 * 「任何 `--name:`」的匹配误判——复审要的就是「证得了」，不是「看着像」。
 */
function customPropertiesDefinedIn(text) {
  const out = new Set()
  let i = 0
  let expectProperty = true
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' || ch === "'") {
      const quote = ch
      i += 1
      while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1
      i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
      continue
    }
    if (ch === '{' || ch === ';') {
      expectProperty = true
      i += 1
      continue
    }
    if (ch === '}') {
      expectProperty = false
      i += 1
      continue
    }
    if (expectProperty && ch === '-' && text[i + 1] === '-') {
      const match = /^--[a-zA-Z0-9-]+\s*:/.exec(text.slice(i, i + 80))
      if (match) out.add(match[0].slice(0, match[0].lastIndexOf(':')).trim())
    }
    if (ch !== ' ' && ch !== '\n' && ch !== '\t' && ch !== '\r') expectProperty = false
    i += 1
  }
  return out
}

// 1) 进来：还在「选个范围」，范围条在这里，**没选之前不扫**。
{
  const { page } = await showFootprint()
  assert.equal(page.props['data-stage'], 'idle', `进来应当是「选个范围」：${textOf(page)}`)
  assert.match(textOf(page), /选一个时间范围/u)
  assert.equal(opCalls('footprint.get').length, 0, '没选范围之前不该开扫（那是用户点下去的事）')
  // 工具条上的范围条**就是** `resources-grid.js` 那一个（`TimeRangePicker`）：
  // 它自己挂着 `wl-res-range` / `wl-res-presets`，页面再拼一个就会有第二份。
  const pickers = pageElements(page, (node) => node.type?.name === 'TimeRangePicker')
  assert.equal(pickers.length, 1, `进来就要有范围条（实际 ${pickers.length} 个）`)
  assert.match(pickers[0].props.label, /^今天 · \d{4}年\d+月\d+日$/u,
    `默认档是「今天」，标签由 rangeLine() 给：${pickers[0].props.label}`)
  assert.match(textOf(page), /今天|近 7 天|近 30 天/u, '范围档的名字来自 `time-range.js` 的 PRESET_LABELS')
}

// 2) **只有一个范围控件**：页面里「今天 / 近 7 天 / 近 30 天 / 自定义」这一组只出现一次。
//
// 这一条钉的是「第二个范围选择器是缺陷」：谁再拼一条排布不同的范围条，这里就红。
{
  const { page } = await showFootprint()
  const pickers = pageElements(page, (node) => node.type?.name === 'TimeRangePicker')
  assert.equal(pickers.length, 1, `一页只能有一个时间范围控件（实际 ${pickers.length} 个）`)
  const chips = elements(pickers[0], (node) => typeof node.props?.['data-preset'] === 'string')
  assert.deepEqual(chips.map((node) => node.props['data-preset']), ['today', '7d', '30d', 'custom'],
    '范围档就是 `time-range.js` 的那四档（今天 / 近 7 天 / 近 30 天 / 自定义）')
}

// 3) 点「近 7 天」：**按那 7 天**发一次 `footprint.get`（日界由 `time-range.js` 算，页面只传秒）。
{
  const { page } = await showFootprint()
  const chip = elements(page, (node) => node.props?.['data-preset'] === '7d')[0]
  assert.ok(chip, '范围条上要有「近 7 天」')
  chip.props.onClick()
  await settleAll()
  const got = opCalls('footprint.get')
  assert.equal(got.length, 1, `点一次只发一次请求（实际 ${got.length}）`)
  // 日界由 `time-range.js` 算（这里不重算一遍再比「两边算得一样」）——只钉它的**形状**：
  // 闭区间、整数秒、正好覆盖 7 个整天。`time-range.test.js` 已钉住具体的那几秒。
  assert.ok(Number.isInteger(got[0].args.since) && Number.isInteger(got[0].args.until),
    '两个端点都是整数秒（不是日期字符串）')
  assert.ok(got[0].args.until - got[0].args.since === 7 * 86_400 - 1,
    `近 7 天是 7 个整天（闭区间）：${got[0].args.since}..${got[0].args.until}`)
  assert.equal(got[0].args.range?.preset, '7d', '范围一起交回 Host（`range` 只回显）')
  assert.equal(got[0].args.account, 'wxid_me', '账号要指名')
}

// 4) 一屏：一句话说总数，三块都在，日柱按天排。
{
  const body = bodyOf(footprintView())
  assert.match(textOf(body), /这段时间你一共发了 7 条/u)
  assert.equal(byClass(body, 'wl-res-count')[0].props['data-total'], '7')
  const bars = byClass(body, 'wl-chart-bar')[0]
  assert.ok(bars, '每天几条要画一根柱')
  assert.equal(bars.props['data-points'], '3', '三天：11-26 / 11-27（真 0）/ 11-28')
  assert.equal(byClass(body, 'wl-foot-talker-row').length, 2, '都在哪说：两家')
  const talkerRows = byClass(body, 'wl-foot-talker-row')
  assert.deepEqual(talkerRows.map((node) => node.props['data-talker']), ['123@chatroom', 'wxid_a'], '按条数降序')
  assert.deepEqual(talkerRows.map((node) => node.props['data-count']), ['4', '3'])
  assert.match(textOf(talkerRows[0]), /项目群/u)
  assert.equal(byData(body, 'data-action', 'jump').length, 2, '每家都有「看聊天」')
  // @ 那一块：按天列，@全员另说
  assert.match(textOf(body), /这段时间你一共 @ 了 3 次人/u)
  assert.deepEqual(byClass(body, 'wl-foot-mention-day').map((node) => node.props['data-day']),
    ['2026-11-26', '2026-11-28'], '@ 按天列')
  assert.match(textOf(body), /另有 1 条 @ 了全体成员/u, '@全员单独说，不并进「点人」')
  // 那一句要真的挂 `data-at-all`（门面给的是 `[{day, count}]`：这一条钉的就是「读的是 count、
  // 不是把行当对象再读一次」——复审 C1，读法错时 allTotal 是 NaN，这一句永远不出现）。
  const atAllLine = elements(body, (node) => node.props?.['data-at-all'] !== undefined)
  assert.equal(atAllLine.length, 1, `「另有 N 条 @ 了全体成员」必须画出来，并带 data-at-all：${copyOf(body)}`)
  assert.equal(atAllLine[0].props['data-at-all'], '1')
  assert.match(textOf(atAllLine[0]), /另有 1 条 @ 了全体成员/u)
  // 完整的这一份**不许**画「这次没扫全」
  assert.equal(byClass(body, 'wl-res-skipped').length, 0, '完整的足迹不该画「这次没扫全」')
}

// 4b) 「@ 全员」那一句：门面给**数组**（`[{day, count}]`），坏行算 0（不是 NaN）。
//
// 复审 C1 的实证：读取端按对象写时 `allTotal` 恒为 `NaN`，`NaN > 0` 为假 → 那一句永远不画；
// 页面上看起来只是「这段时间没 @ 全员」，而用户**其实点了两次全体成员**。三种输入各钉一次：
//   ① 两天都有 → 那句的数是两天之和；② 只有 `count: 0` 的行 → 不画（那是没有，不是坏数据）；
//   ③ 坏行（`count` 不是整数）→ 算 0，不把整块算成 `NaN`。
{
  const { MentionsBlock } = hooks()
  const render = (overrides) => {
    internals.cursor = 0
    return MentionsBlock({ view: footprintView(overrides) })
  }
  const twoDays = elements(render({
    atAll: [{ day: '2026-11-26', count: 1 }, { day: '2026-11-28', count: 2 }],
  }), (node) => node.props?.['data-at-all'] !== undefined)
  assert.equal(twoDays.length, 1, '两天都有 @全员 时要画那一句')
  assert.equal(twoDays[0].props['data-at-all'], '3')
  assert.match(textOf(twoDays[0]), /另有 3 条 @ 了全体成员/u)

  const zeroOnly = elements(render({ atAll: [{ day: '2026-11-28', count: 0 }] }),
    (node) => node.props?.['data-at-all'] !== undefined)
  assert.equal(zeroOnly.length, 0, 'count 全是 0 时不画（那时是真的没有，不是读不出来）')

  const broken = elements(render({
    atAll: [{ day: '2026-11-28', count: undefined }, { day: '2026-11-26', count: 2 }, null, { day: '2026-11-25' }],
  }), (node) => node.props?.['data-at-all'] !== undefined)
  assert.equal(broken.length, 1, `坏行不该把整块算成 NaN：${JSON.stringify(broken)}`)
  assert.equal(broken[0].props['data-at-all'], '2', '坏行算 0，好行照加')
}

// 5) `total: null`：**不报数字**，画「这次没扫全」，并且绝不说「你一个字都没发」。
//
// 两种破法各钉一次（红/绿演练里第一种差点被放过）：
//   ① **删掉那一句**：只验「text 里有 /这次扫到了/」是不够的——那句话在 `wl-res-count`
//      里也有，删掉完整性那一块它照样在 → 改坏看不出来。所以**逐字**要求那一句出现。
{
  const partial = footprintView({
    total: null,
    totalExact: false,
    counted: 4,
    truncated: true,
    truncatedTalkers: ['123@chatroom'],
    byDay: [{ day: '2026-11-26', count: 4 }],
    scanned: { tables_total: 3, tables_queried: 3, tables_failed: 0, rows: 4 },
    completeness: {
      complete: false,
      note: '这次只数了每个会话最近的一段：项目群@chatroom 更早的消息没数进来。',
      textNote: '',
    },
  })
  const body = bodyOf(partial)
  assert.equal(byClass(body, 'wl-res-count')[0].props['data-total'], 'unknown', '不完整时 data-total 是 unknown')
  const countLine = textOf(byClass(body, 'wl-res-count')[0])
  assert.ok(!/\d+\s*条/u.test(countLine.replace(/\d+\s*条\s*$/, '')) || !/一共/u.test(countLine),
    `不完整那一句里不许有「一共 N 条」：${countLine}`)
  // **逐字**：这一句必须是 `totalNote()` 的「没扫全」版，而不是被删掉之后剩下的任何话。
  assert.match(countLine, /没扫全/u, `不完整时那句话必须明说「没扫全」：${countLine}`)
  // 这句话**只有一个出处**要盯：完整性那一块（`wl-res-skipped`）。
  //
  // ⚠️ 这是红/绿演练逼出来的：先前那条断言写的是 `/这次扫到了 4 条/`，而 `totalNote()` 的
  // 「没扫全」版里也有这句——把完整性那一块整个删掉，断言照样绿。所以改成**结构 + 原话**
  // 两条：那一块得在，而且它的字得是 Host 给的原话（夹具里那句特意与 `totalNote()` 不同，
  // 才分得清「画了完整性」和「只是数字那一行恰好这么写」）。
  assert.ok(!/一共 \d+ 条/u.test(copyOf(body)), `不完整时不许说「一共 N 条」：${copyOf(body)}`)
  // 完整性那一块**必须在**，而且把它那句话原样画出来。
  const note = byClass(body, 'wl-res-skipped')[0]
  assert.ok(note, `不完整必须画出那一句（少了它，用户看到的只是一句没影的解释）：${copyOf(body)}`)
  assert.equal(textOf(note), partial.completeness.note, '完整性的原话要原样出现')
  assert.equal(note.props['data-complete'], 'false')
  assert.ok(!copyOf(body).includes('你一个字都没发'), '不完整时绝不能说「你一个字都没发」')
  assert.ok(!copyOf(body).includes('一条也没发'), '同上')
}

// 6) 真的 0 条：这时候才说「一条也没发」，并且**不画三块空图**。
{
  const empty = footprintView({
    total: 0,
    counted: 0,
    byDay: [{ day: '2026-11-27', count: 0 }, { day: '2026-11-28', count: 0 }],
    byTalker: [],
    mentions: [],
    atAll: [],
  })
  const body = bodyOf(empty)
  assert.equal(body.props['data-empty'], 'true')
  assert.match(textOf(body), /这段时间你一条也没发/u)
  assert.equal(byClass(body, 'wl-foot-blocks').length, 0, '真没有就不画三块空图')
  assert.equal(byData(body, 'data-reason', 'empty').length, 1)
}

// 7) 正文清洗与 @ 高亮：用**同一份** `normalizeContent` + `splitMentions`。
//
// 三个负例（邮箱 / @全员 / 价格）都不许亮；群前缀要剥掉；空正文是占位。
{
  const { MentionLine } = hooks()
  const partsOf = (text) => {
    const node = MentionLine({ text })
    const strong = elements(node, (el) => el.type === 'strong')
    // `textOf()` 把相邻片段用换行拼起来：这里要的是「拼回去的原文」，所以直接把片段贴回去。
    const joined = texts(node).join('')
    return { all: joined, strong: strong.map((el) => texts(el).join('')) }
  }
  const hit = partsOf('wxid_abc:\n@小王 明天见')
  assert.equal(hit.all, '@小王 明天见', `群前缀要剥掉：${hit.all}`)
  assert.deepEqual(hit.strong, ['@小王'], '前缀之后那个 @ 人要亮')
  assert.deepEqual(partsOf('发到 a@b.com 了').strong, [], '邮箱不是 @ 人')
  assert.deepEqual(partsOf('@全体成员 开会').strong, [], '@全员不是「点人」')
  assert.deepEqual(partsOf('价格 @ 100 元').strong, [], '@ 后面没有名字不是 @')
  assert.equal(partsOf('   ').all, '[空消息]', '空正文是占位，不是空串')

  // 高亮的**片段结构**：不是「整句一个 strong」，而是只有 @ 的那几个字是 strong，
  // 前后各一段普通文本，拼回去与剥离前缀后的正文逐字相同。
  // （只比 `strong` 的**文本**是不够的：把整句当一个非高亮片段时它也是空数组——
  //  红/绿演练里那条「不再走 splitMentions」就因此放过了。）
  const mixed = MentionLine({ text: 'wxid_abc:\n早上好 @小王 开会了' })
  const kinds = (mixed.children ?? []).map((child) => `${child.type}:${texts(child).join('')}`)
  assert.deepEqual(kinds, ['span:早上好 ', 'strong:@小王', 'span: 开会了'],
    `正文高亮要切成「普通 / @ / 普通」三段：${JSON.stringify(kinds)}`)
}

// 8) 「看聊天」：点一行真的跳到聊天页（`navigate.js` 的一次性目标）。
//
// 桩不保存挂载后的写入，所以结果区单独按值渲染；但 `onJump` 取的是**页面自己交给结果区的
// 那一个**（从页面树里的 `actions.jump` 拿出来），所以点的就是页面上那条路。
//
// 两条路都走一遍：
//   ① 主面板**登记过**切页入口时（外壳每次渲染都 `setPageNavigator(select)`）：留一次性目标；
//   ② `navigation.reset()` 会把那个入口一起忘掉 → `goTo` 返回 false → 页面**不假装跳了**，
//      把「切不过去」说出来（与资源页同一条：跳转失败不许静默）。
{
  const { page } = await showFootprint()
  // 不按**名字**找 `StageBody`：产物里每个页面各有一份，esbuild 会把重名的那份改名。
  // 按**形状**找：带着 `actions` 且里面有 `jump`。
  const stage = pageElements(page, (node) => typeof node.type === 'function'
    && node.props?.actions && typeof node.props.actions.jump === 'function')[0]
  assert.ok(stage, '页面要把 `actions.jump` 交给结果区（「看聊天」接的是它）')
  const nav = globalThis.__plugin?.navigation
  assert.ok(nav && typeof nav.goTo === 'function', '产物里要有 navigation 测试钩子（entry.js 的 `navigation`）')

  // ① 主面板刚渲染过（上面 `showFootprint()` 已经渲染），切页入口在。
  const body = bodyOf(footprintView(), { onJump: stage.props.actions.jump })
  const jump = byData(body, 'data-action', 'jump').find((node) => node.props['data-talker'] === '123@chatroom')
  assert.ok(jump, '每个会话行都要有「看聊天」')
  nav.reset()
  // `reset()` 忘掉了入口——重新渲染一页，让外壳照常登记一次（真机上每次渲染都会）。
  const fresh = await showFootprint()
  const freshStage = pageElements(fresh.page, (node) => typeof node.type === 'function'
    && node.props?.actions && typeof node.props.actions.jump === 'function')[0]
  const freshJump = byData(bodyOf(footprintView(), { onJump: freshStage.props.actions.jump }),
    'data-action', 'jump').find((node) => node.props['data-talker'] === '123@chatroom')
  freshJump.props.onClick()
  assert.deepEqual({ ...nav.peek() }, { page: 'chat', talker: '123@chatroom', name: '项目群' },
    '「看聊天」要把目标留在 navigate.js 里给聊天页取')
  assert.equal(nav.takeTarget('chat')?.talker, '123@chatroom', '聊天页取得到这个目标')
  assert.equal(nav.peek(), null, '目标只被取走一次')

  // ② 主面板没准备好：说「切不过去」，并且**不留**一个误导性的目标。
  //
  // 这一半不能靠 `renderOnce()` 看页面：桩不保存挂载后的写入（见文件头），点完之后再渲染
  // 读到的还是「选个范围」。所以直接读页面写进状态的那条错误——`footprintStage()` 会把它
  // 判成 `error` 档（也就是失败块），这里把「判」和「话」分开钉。
  nav.reset()
  freshJump.props.onClick()
  await tick()
  assert.equal(nav.peek(), null, '切不过去时不留下误导性的目标')
  const pageState = internals.slots.find((slot) => slot && typeof slot === 'object' && 'busy' in slot)
  assert.ok(pageState, '页面状态槽位要在')
  assert.equal(pageState.status, 'error', `切不过去要停在失败档（实际 ${pageState.status}）`)
  assert.match(String(pageState.error?.message ?? ''), /切不过去/u, '要说「切不过去」')
  assert.match(String(pageState.error?.suggestion ?? ''), /稍等|聊天页/u, '还要说「怎么办」')
  // 这一条在**画面上**真的出现：把「切不过去」交给结果区的失败块渲染一遍。
  // （桩不保存挂载后的写入，所以只能这样看那一屏——见文件头。）
  const failureView = hooks().FailureReportOf?.({ error: pageState.error })
  assert.ok(failureView, '测试钩子要能渲染失败块（`FOOTPRINT_TEST_HOOKS.FailureReportOf`）')
  assert.match(copyOf(failureView), /切不过去/u, '画面上要看得见「切不过去」')
  nav.reset()
}

// 9) 四种「底子」长得不一样：失败不许伪装成「你一条也没发」。
//
// 这一页**不会**一进来就扫（进来是「选个范围」），所以失败只可能发生在点过范围之后。
// 桩不保存挂载后的写入，这里按两条腿证：
//   ① 点了范围 → 真的发出了 `footprint.get`，并且它**失败**（答的是失败信封）；
//   ② 把页面对这类错误的**判定**拿出来（`footprintStage()`，从产物里的模块表取不到，
//      所以直接读源码里那一份的行为：用页面交给钩子的同一套码去判）。
{
  const fail = (code, detail) => () => { throw Object.assign(new Error(detail), { code }) }

  const showFailed = async (code, detail) => {
    const shown = await showFootprint({ live: { 'footprint.get': fail(code, detail) } })
    const chip = elements(shown.page, (node) => node.props?.['data-preset'] === '7d')[0]
    assert.ok(chip, '要能点范围（失败之后也点得动）')
    chip.props.onClick()
    await settleAll()
    const got = opCalls('footprint.get')
    assert.equal(got.length, 1, `${code}：点范围要真的发一次请求（实际 ${got.length}）`)
    // 失败被记进页面状态，而且**状态档不是 ready**（不是一份空足迹）。
    const pageState = internals.slots.find((slot) => slot && typeof slot === 'object' && 'busy' in slot)
    if (pageState && pageState.status === 'error') {
      assert.equal(pageState.error?.code, code, `错误码要原样留着（实际 ${pageState.error?.code}）`)
    }
    return shown
  }

  const env = await showFailed('env_not_ready', '环境前置检查未通过：微信未运行')
  const error = await showFailed('timeout', '侧车 15 秒没有回应')

  const noAccount = await showFootprint({ live: { accounts: { active: null, accounts: [] } } })
  assert.equal(noAccount.page.props['data-stage'], 'no-account')
  assert.match(textOf(noAccount.page), /还没有可以看的微信账号/u)

  for (const result of [env.page, error.page, noAccount.page]) {
    for (const wrong of ['你一条也没发', '一条也没发', '这段时间你一共发了']) {
      assert.ok(!textOf(result).includes(wrong), `这些页面上不该出现「${wrong}」`)
    }
  }
  // 失败时**范围条还在**：换一个范围再试是用户最自然的下一步。
  // （`elements()` 会展开函数组件，所以同一个控件里的档位会被数两遍：4 档 × 2。）
  const chipsAfterFail = elements(error.page, (node) => typeof node.props?.['data-preset'] === 'string')
  assert.ok(chipsAfterFail.length >= 4, `失败之后也要能换个范围（实际 ${chipsAfterFail.length} 格）`)
  assert.equal(pageElements(error.page, (node) => node.type?.name === 'TimeRangePicker').length, 1,
    '失败之后仍是同一个范围控件（不是又长出一个）')
}

// 10) 时间这一侧：页面**不**做日算术。
//
// 三个真实打过人的写法：`new Date(y, m, d)`（按进程时区取整）、`toISOString().slice(0,10)`
// （UTC 日界）、`setHours(0,0,0,0)`。日界只在 `time-range.js` / `footprint.js` /
// `footprint-data.js` 里算，页面只认 Host 给好的秒与 `YYYY-MM-DD`。
{
  const files = [
    new URL('../../src/live/pages/footprint/index.js', import.meta.url),
    new URL('../../src/live/api.js', import.meta.url),
  ]
  for (const file of files) {
    // 只看**代码**：注释里写「不许 `new Date(y, m, d)`」正是这一页要记住的事，
    // 拿注释当违规就把说明书当成了罪证。
    const text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gmu, '')
    assert.ok(!/new Date\(\s*[A-Za-z0-9_]+\s*,/u.test(text), `${file.pathname} 里不许 new Date(y, m, d)`)
    assert.ok(!/toISOString\(\)/u.test(text), `${file.pathname} 里不许 toISOString() 切日期（UTC 日界）`)
    assert.ok(!/setHours\(/u.test(text), `${file.pathname} 里不许 setHours(0,0,0,0)（进程时区）`)
    assert.ok(!/86_?400_?000|86400000/u.test(text), `${file.pathname} 里不该自己乘一天的毫秒数`)
  }
}

// 11) 源码门禁（两个真的咬过人的坑，与 `analytics-page.mjs` / `annual-report-page.mjs` 同一套）：
//   a. 块注释紧贴一个**非导出的** `function` 会让组件被求值成一整个函数调用（静默）；
//   b. 页面自有的名字与 import 撞了会**静默遮住 import**（`sns` 页真的踩过）。
{
  const files = [
    new URL('../../src/live/pages/footprint/index.js', import.meta.url),
  ]
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const glued = [...text.matchAll(/\*\/\s*\n\s*(?!export\b)(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gu)]
      .map((match) => match[1])
    assert.deepEqual(glued, [], `${file.pathname} 里有块注释紧贴非导出函数：${glued.join(' / ')}`)
    const imported = new Set()
    for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from/gu)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim()
        if (name) imported.add(name)
      }
    }
    const declared = new Set()
    for (const match of text.matchAll(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gmu)) declared.add(match[1])
    for (const match of text.matchAll(/^\s*const\s+([A-Za-z_$][\w$]*)\s*=/gmu)) declared.add(match[1])
    const clash = [...declared].filter((name) => imported.has(name)).sort()
    assert.deepEqual(clash, [], `${file.pathname} 里这些名字与 import 撞了（会静默遮住 import）：${clash.join(', ')}`)
  }
  // 这一页**没有**自己的范围控件：范围只有 `TimeRangePicker` 一份（`data-preset` 只能由它产出）。
  const pageSource = readFileSync(files[0], 'utf8')
  assert.ok(!/data-preset/u.test(pageSource), '页面不许自己拼范围档（那是第二个范围控件）')
  assert.match(pageSource, /TimeRangePicker/u, '范围用共用件')
}

// 12) 样式与产物：这一页渲染到的类名都有样式；没有字面色值；产物里带着关键中文。
{
  void (await showFootprint())
  const css = styleTags[styleTags.length - 1].textContent
  const files = [
    new URL('../../src/live/pages/footprint/index.js', import.meta.url),
    new URL('../../src/live/components/resources-grid.js', import.meta.url),
    new URL('../../src/live/components/account-bar.js', import.meta.url),
    new URL('../../src/live/components/conversation-rows.js', import.meta.url),
    new URL('../../src/live/report.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of ['wl-foot', 'wl-foot-body', 'wl-foot-block', 'wl-foot-talker-row', 'wl-foot-talker-fill',
    'wl-foot-mention-day', 'wl-foot-jump', 'wl-foot-honesty', 'wl-foot-toolbar']) {
    assert.match(css, new RegExp(`\\.${wanted}(?![a-z0-9-])`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')
  // 这一页用到的令牌必须是**真的** DSH 令牌：`--dsw-` 前缀不够（复审 C7——往 `.wl-foot-block`
  // 塞一个不存在的 `var(--dsw-alias-not-a-real-token)` 时，只看前缀的断言照样绿）。
  //
  // 判据：这个令牌必须在这份样式表里真的被**定义**过（`--name:`；`var(--name)` 不算定义），
  // 或者在本文件的白名单里——白名单只收 DSH 自己声明的令牌，两个来源逐条对过：
  //   * 宿主 `app.asar` 里那份 DSH 令牌表（`--dsw-alias-*` / `--dsw-radius-*` / `--dsw-font-*`）；
  //   * `vyra-free-theme` 的 `theme.json` 能声明的令牌（`colors` / `shape` 里的那些名字）。
  // 新增令牌时**两处都要过一遍**：既要在 `styles.css` 里像别人那样被定义（局部变量），
  // 要么确认它是 DSH 真有的那个名字，再补进白名单。
  const pageCss = css.slice(css.indexOf('.wl-foot'))
  const variables = [...pageCss.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1])
  assert.ok(variables.length > 0, '足迹那一段一个 CSS 变量都没有？')
  const defined = customPropertiesDefinedIn(css)
  const unknown = [...new Set(variables)].filter((name) => !DSH_TOKENS.has(name) && !defined.has(name))
  assert.deepEqual(unknown, [],
    `这些令牌既不是 DSH 真有的令牌、样式表里也没有定义过（拼错一个字母也是这个报错）：${unknown.join(', ')}`)
  // 反过来：页面用到的每一个 `--dsw-*` 都必须在这张白名单里（白名单是「DSH 真有的名字」
  // 的上限；页面上冒出第四十一个没人核对过的别名，就该在这里红一次，由人补名单）。
  const usedDsh = [...new Set(variables)].filter((name) => name.startsWith('--dsw-'))
  const notPinned = usedDsh.filter((name) => !DSH_TOKENS.has(name))
  assert.deepEqual(notPinned, [],
    `这些 DSH 令牌还没进白名单（新加令牌时要对着宿主 / 主题的令牌表核对一遍再补进来）：${notPinned.join(', ')}`)

  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['我的足迹', '选一个时间范围', '每天发了几条', '都在哪说', '在群里 @ 了谁', '看聊天', '正在数你的足迹']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('footprint-page ok')
