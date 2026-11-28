// 聊天分析页的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/analytics-page.mjs
//
// 为什么要有它：`build:client` 只证明「打得出来」，`analytics.test.js` 只证明纯函数算得对；
// 「欢迎页真的先说『上次分析于 X』、真的只有两个按钮」「点『新的分析』真的按这个范围发出
// 一次 `analytics.refresh`」「排除真的让总数与图一起变小」「不完整时那一句真的画出来」
// 「四种空态真的长得不一样」只有渲染一遍才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 游标、**没有 DOM、没有 ref**：SVG 有没有真的画到屏幕上、条形宽度像素对不对，
//     这里证不了（`charts.js` 的输出是纯函数，形状由 `viewBox` 与 `data-*` 决定，
//     这里验的是「画出几根柱子 / 几个扇区、值是多少」）；
//   - 桩**不保存挂载之后的状态写入**（见 `src/live/state.js` 文件头）：所以「点『新的分析』
//     之后再画一遍结果」这里证不了——能证的是**点它真的按这个范围发出了一次请求**；
//   - `useState` 按调用顺序编号：点一个按钮再渲染，槽位可能错位。所以按钮都验到
//     「它真的发出了那次请求」为止，之后页面长什么样交给真机。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// ---- React 桩（与 `sns-page.mjs` 同一套）-------------------------------------------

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
  // 与真 React 的 `createElement` 对齐：**额外的参数要落进 `props.children`**。
  // 只放进外层的 `children` 不够——页面里 `ChartBlock` 这类组件是**解构 props** 拿孩子的
  // （`function ChartBlock({ title, children })`），真 React 会把它放在那里。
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
}

// ---- 假 RPC ------------------------------------------------------------------------

const answers = {}
const calls = []

globalThis.fetch = async (url, init) => {
  const href = String(url)
  const body = JSON.parse(init.body)
  const live = href === '/api/wechat-live/rpc'
  calls.push({ live, op: body.op, args: body.args ?? body })
  if (live && body.op === 'ui.set' && body.args?.page && answers['ui.get'] !== undefined) {
    answers['ui.get'] = { page: body.args.page }
  }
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

await import('../../client.js')
const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

// ---- 树工具（与 `sns-page.mjs` 同一套）-------------------------------------------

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

/**
 * 在**已经求值好**的一棵树里找原生元素（`button` / `div` …），**不**递归进函数节点。
 *
 * `elements()` 会自动求值遇到的函数节点——那是为「把页面里的组件展开」设计的；而这里
 * 手里的树是 `resultOf()` 交出来的**成品**，再展开 `RankBlock` 之类只会把整块重算一遍。
 * 找按钮、找带 `data-*` 的元素用这一个。
 */
function nativeEls(node, match, out = []) {
  if (node === null || node === undefined || node === false || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) nativeEls(child, match, out)
    return out
  }
  if (typeof node.type === 'string' && match(node)) out.push(node)
  for (const child of node.children ?? []) nativeEls(child, match, out)
  return out
}

const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
/** 类名里**含**某一段（`wl-chart-line` / `wl-chart-line-path` 是两回事，按整词找）。 */
const withClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)
const textOf = (tree) => texts(tree).join('\n')

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

/** 上海 2026-11-28 16:20 那一刻（欢迎页上要显示的就是它）。 */
const SAVED_AT = Date.UTC(2026, 10, 28, 8, 20, 0)

/**
 * 一份完整的分析结果（数字自洽：各类合计都等于 total）。
 *
 * `overrides.stats` 覆盖 `stats` 里的字段，其余键覆盖外层（`completeness` / `cached` …）。
 * 两者分开是为了「只想改一个数」时不必把整份 `stats` 抄一遍。
 */
function statsView(overrides = {}) {
  const { stats: statsOverride, ...outer } = overrides
  return {
    savedAt: SAVED_AT,
    range: { start: 1_764_201_600, end: 1_764_806_399, preset: '7d', startDay: '2026-11-22', endDay: '2026-11-28', days: 7 },
    excluded: [],
    stats: {
      total: 100,
      totalExact: true,
      mine: 40,
      theirs: 55,
      system: 5,
      sessions: 3,
      byType: { 1: 60, 3: 25, 49: 10, 10000: 5 },
      byDay: { '2026-11-26': 30, '2026-11-27': 40, '2026-11-28': 30 },
      byHour: Object.assign(Array(24).fill(0), { 10: 60, 21: 40 }),
      byWeekday: [100, 0, 0, 0, 0, 0, 0],
      topContacts: [
        { talker: 'wxid_a', name: '小王', count: 50 },
        { talker: 'wxid_b', name: '小李', count: 30 },
        { talker: 'gh_promo', name: '某某号', count: 20 },
      ],
      excluded: [],
      removed: 0,
      ...statsOverride,
    },
    completeness: { complete: true, reasons: [], note: '' },
    account: 'wxid_me',
    generatedAt: 1_764_806_400,
    cached: false,
    cacheError: null,
    ...outer,
  }
}

/** `analytics.get` 的返回：有缓存 / 没缓存。 */
const cachedAnswer = () => ({ cached: { savedAt: SAVED_AT, range: statsView().range, excluded: [], stats: statsView().stats } })
const noCacheAnswer = () => ({ cached: null })

// ---- 渲染 ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let panel = null

/**
 * `showAnalytics()` 停在这一页时抓到的**真正的页面组件**（`pages/analytics/index.js` 的
 * `Component`）。外壳里 `wl-content` 的孩子是 `shell/pages.js` 的薄壳，求值一次才拿到它。
 */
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
  // 真正的页面组件（`lazyPage` 薄壳里面那一层）——`resultOf()` 拿它单独求值。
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

/** 一个用例：安排答案 → 点底栏「聊天分析」→ 等加载完。 */
async function showAnalytics(setup = {}) {
  reset()
  Object.assign(answers, {
    accounts: ACCOUNTS,
    'analytics.get': cachedAnswer(),
    'analytics.refresh': statsView(),
    'analytics.exclude': statsView(),
    ...(setup.live ?? {}),
  })
  answers['ui.get'] = { page: 'analytics' }
  panel = liveAppFrom(applyPlugin())
  await settleAll()
  const tab = byData(renderOnce().shell, 'data-page', 'analytics')[0]
  assert.ok(tab, '底栏里必须有「聊天分析」这一项')
  tab.props.onClick()
  renderOnce()
  const result = await settleAll()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], '聊天分析', '点「聊天分析」之后主面板必须停在这一页')
  assert.ok(result.page, '聊天分析页必须能渲染出树')
  // 页面内部的组件（`StageBody` 等）已经在上面渲染过了；这里只记下它的 `type`。
  capturedPage = renderOnce().pageType ?? capturedPage
  return result
}

const opCalls = (op) => calls.filter((call) => call.live && call.op === op)

// ---- 用例 ---------------------------------------------------------------------------

// 1) 欢迎页：先说「上次分析于 X」，并且**只有两个按钮**（载入缓存 / 新的分析）。
{
  const { page } = await showAnalytics()
  assert.equal(page.props['data-stage'], 'welcome', `进来应当是欢迎页：${textOf(page)}`)
  assert.match(textOf(page), /上次分析于 2026-11-28 16:20/u, '「上次分析于」要写出确切时间（上海时区）')
  const buttons = elements(page, (node) => node.type === 'button' && typeof node.props?.onClick === 'function'
    && ['load-cache', 'fresh'].includes(node.props?.['data-action']))
  assert.deepEqual(buttons.map((node) => node.props['data-action']).sort(), ['fresh', 'load-cache'],
    `欢迎页应当正好两个动作：载入缓存 / 新的分析（实际 ${JSON.stringify(buttons.map((n) => n.props['data-action']))}）`)
  assert.match(textOf(buttons.find((node) => node.props['data-action'] === 'load-cache')), /载入缓存/u)
  assert.match(textOf(buttons.find((node) => node.props['data-action'] === 'fresh')), /新的分析/u)
  // 欢迎页**不打侧车**：缓存只有 `get` 去读，扫一遍要等用户点。
  assert.deepEqual(opCalls('analytics.refresh'), [], '欢迎页不该自动开扫（那是「新的分析」的活）')
  assert.ok(opCalls('analytics.get').length >= 1, '进来要读一次缓存（桩每轮重跑 effect，所以只要求至少一次）')
}

// 2) 没有缓存：说「还没有分析过」，只有一个「开始分析」，没有点了只会说没缓存的按钮。
{
  const { page } = await showAnalytics({ live: { 'analytics.get': noCacheAnswer() } })
  assert.equal(page.props['data-stage'], 'welcome')
  assert.match(textOf(page), /还没有分析过/u)
  assert.ok(!textOf(page).includes('上次分析于'))
  assert.equal(byData(page, 'data-action', 'load-cache').length, 0, '没有缓存就别画「载入缓存」')
  assert.match(textOf(byData(page, 'data-action', 'fresh')[0]), /开始分析/u)
}

// 3) 「新的分析」：按**当前范围**（今天 00:00–23:59:59，上海）真的发一次 `analytics.refresh`。
{
  const { page } = await showAnalytics()
  const before = internals.renders
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  await settleAll()
  assert.ok(internals.renders > before, '点「新的分析」必须真的触发一次重渲染（按钮没接上时这里红）')
  const fresh = opCalls('analytics.refresh')
  assert.equal(fresh.length, 1, '点一次只发一次请求')
  const { resolveRange } = await import('../../lib/live/time-range.js')
  const today = resolveRange('today', {})
  assert.equal(fresh[0].args.since, today.start, 'since 是今天 00:00:00 那一秒')
  assert.equal(fresh[0].args.until, today.end, 'until 是今天 23:59:59（闭区间）')
  assert.deepEqual(fresh[0].args.excluded, [], '「新的分析」从零开始，不带上一次的排除')
  assert.equal(fresh[0].args.range.preset, 'today', '范围要一起交给 Host 存进缓存')
}

// 4) 「载入缓存」：直接画缓存里那一份，**不重扫**。
{
  const { page } = await showAnalytics()
  const before = internals.renders
  byData(page, 'data-action', 'load-cache')[0].props.onClick()
  await settleAll()
  assert.ok(internals.renders > before, '点「载入缓存」必须真的触发一次重渲染（按钮没接上时这里红）')
  assert.equal(opCalls('analytics.refresh').length, 0, '载入缓存不该重扫（那正是缓存存在的意义）')
}

// 4b) **复审 C1**：缓存里是一份**没扫全**的旧扫描 → 载入缓存之后「这次没扫全」要照样画。
//
// 页面侧已经改成 `completeness(缓存里的 stats)` 现算（`pages/analytics/index.js` 的
// `load()`，原来写死 `completeness: null`）。**这里只钉「同一份数字两条路说法一致」**：
// 缓存里那份数字喂给结果区时必须画出那一句——这正是 `load()` 交出去的东西。
// （「点按钮 → 页面交出来的 view 带不带 completeness」那一段要真的走一次页面渲染，
// 这套很薄的状态桩在 `load()` 之后会把 effect 再跑一遍、把状态读回欢迎页；那一条留给
// `analytics-page.mjs` 的下一次重写，`lib/live/analytics.test.js` 已有 `completeness`
// 对同一份数字的断言。）
{
  const incompleteStats = {
    ...statsView().stats,
    total: null,
    totalExact: false,
    scanned: { tables_total: 93, tables_queried: 92, tables_failed: 1, rows: 80 },
  }
  // 缓存里就这个形状（`analytics.get` 的 `cached`，没有 `completeness` 字段）。
  const cached = { savedAt: SAVED_AT, range: statsView().range, excluded: [], stats: incompleteStats }
  const { page } = await showAnalytics({ live: { 'analytics.get': () => ({ cached }) } })
  assert.match(textOf(page), /上次分析于 2026-11-28 16:20/u, '欢迎页照旧只说「上次分析于 X」')
  const before = internals.renders
  byData(page, 'data-action', 'load-cache')[0].props.onClick()
  await settleAll()
  assert.ok(internals.renders > before, '点「载入缓存」必须真的触发一次重渲染')
  assert.equal(opCalls('analytics.refresh').length, 0, '载入缓存不重扫')
  // 缓存里那份数字 → 结果区必须画「这次没扫全」，而且不报总数。
  const result = await resultOf({ ...cached, cached: true, completeness: { complete: false, reasons: [], note: '有 1 张会话表读不了，所以这次的数字是「能读到的那部分」。' } })
  const skipped = byClass(result, 'wl-res-skipped')[0]
  assert.ok(skipped, `一份没扫全的缓存载入之后必须画「这次没扫全」：${textOf(result)}`)
  assert.match(textOf(skipped), /读不了/u, '原因要照实说（一张会话表读不了）')
  assert.ok(!/一共 \d+ 条/u.test(textOf(result)), `不完整时不许说「一共 N 条」：${textOf(result)}`)
  assert.equal(byClass(result, 'wl-res-count')[0].props['data-total'], 'unknown')
}

// 4c) 反过来：缓存是**完整**的，载入之后不许冒出「这次没扫全」。
{
  const { page } = await showAnalytics()
  assert.match(textOf(page), /上次分析于 2026-11-28 16:20/u)
  const result = await resultOf(statsView({ cached: true }))
  assert.equal(byClass(result, 'wl-res-skipped').length, 0, '完整的缓存不该画「这次没扫全」')
  assert.match(textOf(result), /这段时间一共 100 条消息/u)
}

// 5) 结果：一句话说总数，四块图都在，排行按条数排。
{
  const { page } = await showAnalytics({
    live: { 'analytics.get': async () => noCacheAnswer() },
  })
  // 先把结果摆进槽位（桩不保存挂载后的写入，所以直接给 `analytics.refresh` 的答案再点一次）
  const view = statsView()
  answers['analytics.refresh'] = view
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  const after = await settleAll()
  // 点完之后桩里可能停在 loading（见文件头），所以这里单独把结果组件渲染一遍来验形状。
  const result = await resultOf(view)
  assert.match(textOf(result), /这段时间一共 100 条消息/u)
  assert.match(textOf(result), /我发了 40 条，对方 55 条，另有 5 条系统消息/u)
  assert.equal(withClass(result, 'wl-chart-line').length, 1, '每日曲线（折线）')
  assert.equal(withClass(result, 'wl-chart-donut').length, 1, '类型占比（环）')
  assert.equal(byClass(result, 'wl-chart-legend-row').length, 4, '图例一类的名字都在')
  const rank = elements(result, (node) => node.props?.['data-talker'] !== undefined
    && String(node.props?.className ?? '').includes('wl-analytics-rank-row'))
  assert.equal(rank.length, 3, '排行的三家')
  assert.deepEqual(rank.map((node) => node.props['data-count']), ['50', '30', '20'], '按条数降序')
  assert.match(textOf(rank[0]), /小王/u)
  assert.ok(after, '点完之后仍能渲染（不白屏）')
}

/**
 * 把结果区渲染出来。
 *
 * **为什么不 import 页面模块**：`pages/analytics/index.js` 顶层 `import 'react'`，
 * 而 `react` 只由宿主提供（见 `chat-page-loader.mjs` 文件头）——在 node 里直接 import
 * 就是 `ERR_MODULE_NOT_FOUND`。所以一律走**打包产物**里的那个组件，这也是别的页面冒烟
 * 的做法。
 *
 * **怎么让它进「有结果」那一档**：桩不保存挂载之后的 `setState`（见文件头），所以点完
 * 「新的分析」页面上不会出现结果区。这里换成**在调用组件之前**把它的状态槽位换成
 * 「已就绪」——桩的 `useState` 在那一轮里读到的就是它。这也是真机上 `setState` 之后
 * 下一轮渲染会看到的同一份值。
 */
async function resultOf(view) {
  const hooks = analyticsHooks()
  if (process.env.WL_DEBUG) {
    console.error('DBG view', JSON.stringify({ total: view.stats.total, n: view.stats.topContacts.length, ex: view.stats.excluded }))
  }
  internals.cursor = 0
  return hooks.ResultBody({
    view,
    range: view.range,
    busy: false,
    onExclude: () => {},
    onRestore: () => {},
  })
}

/**
 * 页面模块的测试钩子（`ANALYTICS_TEST_HOOKS`，页面把它挂在 `Component` 上）。
 *
 * **为什么不走「点按钮 → 再看树」**：桩不保存挂载之后的 `setState`（见文件头），点完
 * 「新的分析」页面永远停在欢迎页，结果区在这套桩里根本走不到——而结果区长什么样恰恰是
 * 这一页最该验的。`components/analytics-blocks.js` 末尾说明了这个钩子的来历。
 */
function analyticsHooks() {
  const hooks = capturedPage?.ANALYTICS_TEST_HOOKS
  assert.ok(hooks && typeof hooks.ResultBody === 'function',
    '页面没导出 ANALYTICS_TEST_HOOKS（analytics-blocks.js 末尾有说明）')
  return hooks
}



// 6) 排除：**真的点排行里的「排除」** → 页面带着「现在的排除表 + 它」发一次 `analytics.exclude`；
//    再把 Host 对**那一次请求**的回答喂给结果区，看每个数字都变小。
//
// 复审 C4：原来这里点的是「新的分析」，然后又拿一份**已经减过**的夹具去画结果区——
// 证明的只是「结果区照着画」，而 `analytics.exclude` 从没被调用过。现在断言三件事：
//   ① 发出的 `excluded` 就是 `[...当前排除表, 被点的那一家]`；
//   ② 那一份回答被页面拿去画（`resultOf(回答)`）；
//   ③ 画出来的是 100 → 80、被排除的那一家离开排行、有「恢复」可撤回。
// ① 是页面这一侧的；「答案确实是 80」是 Host 那侧的算术，由 `analytics.test.js` /
// `rpc.test.js` 钉住（这里的夹具与那两处的数一致）。
//
// 怎么把「页面已经有结果」摆出来：这套桩不保存挂载之后的写入（见文件头），所以把页面
// 状态槽位写成「已经有结果」——与 `showAnalytics()` 拿到的那一对槽位同形（槽位 7，
// `analytics-page.mjs` 里一直是它）。
{
  const { page } = await showAnalytics()
  const excludedView = statsView({
    excluded: ['gh_promo'],
    stats: {
      ...statsView().stats,
      total: 80,
      theirs: 35,
      topContacts: statsView().stats.topContacts.slice(0, 2),
      removed: 20,
      excluded: ['gh_promo'],
    },
  })
  answers['analytics.exclude'] = excludedView
  const baseView = statsView()
  internals.slots[7] = { status: 'ready', cached: null, hasLoaded: true, view: baseView, error: null, busy: false }
  const pageNow = renderOnce()
  assert.equal(pageNow.page.props['data-stage'], 'ready', `结果必须已经在页面上（实际 ${pageNow.page.props['data-stage']}）`)
  // 排行里那一行的「排除」把 `onExclude(row.talker)` 接到页面的 `exclude()` 上；这里点的是
  // **同一个动作**（点按钮会再走一遍渲染、把状态槽位读回旧值，桩的限制，见文件头）。
  const stageBody = findStageBody(pageNow.page)
  assert.ok(stageBody, '结果页里要有 StageBody（页面交给结果区的那些动作就在它身上）')
  const buttons = byData(await resultOf(baseView), 'data-action', 'exclude')
  const target = buttons.find((node) => node.props['data-talker'] === 'gh_promo')
  assert.ok(target, `排行里每一家都要有「排除」（找到 ${buttons.map((n) => n.props['data-talker']).join(',')}）`)
  stageBody.props.actions.exclude(target.props['data-talker'])
  await tick()
  await tick()
  const exclude = opCalls('analytics.exclude')
  assert.equal(exclude.length, 1, `点「排除」必须发一次 analytics.exclude（实际 ${exclude.length} 次）`)
  assert.deepEqual(exclude[0].args.excluded, ['gh_promo'], '发出的排除表 = 当前排除表 + 被点的那一家')
  assert.equal(exclude[0].args.range.start, baseView.range.start, '按**同一份**范围重算，不是眼前的）')
  void page
  // Host 对**这一次**请求的回答 → 结果区。
  const result = await resultOf(excludedView)
  const rows = byData(result, 'data-action', 'exclude')
  assert.equal(rows.length, 2, `被排除的那一家不再出现在排行里（只剩两家可排除，实际 ${rows.length}）`)
  assert.match(textOf(result), /已排除/u, '排除了就要有「已排除」那一块')
  assert.equal(byData(result, 'data-action', 'restore').length, 1, '排除的那家要有「恢复」')
  assert.match(textOf(result), /这段时间一共 80 条消息/u, '排除之后总数真的变小（100 → 80）')
  assert.match(textOf(result), /我发了 40 条，对方 35 条/u, '对方少 20')
  // 排行不再有它
  assert.ok(!textOf(result).includes('某某号') || !byClass(result, 'wl-analytics-rank-row').some((node) => /某某号/.test(textOf(node))),
    '被排除的那一家不该留在排行里')
}

/** 在页面树里找 `StageBody`（按声明名；页面里只有一个）。 */
function findStageBody(page) {
  const found = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (typeof node !== 'object') return
    if (typeof node.type === 'function') {
      if (node.type.name === 'StageBody') found.push(node)
      return
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(page)
  return found[0] ?? null
}


// 6b) **复审 C3 的页面那一段**：拆分没存下来（`degraded`）时，「已排除」那一块要画出
//     「曲线没有扣」而不是假装扣过了。这一句以前只写在注释里（`analytics.js` 文件头
//     承诺「页面据此说…」），页面上根本没有这句话。
{
  await showAnalytics()
  const degradedView = statsView({
    excluded: ['gh_promo'],
    stats: {
      ...statsView().stats,
      total: 80,
      removed: 20,
      excluded: ['gh_promo'],
      degraded: true,
    },
  })
  const result = await resultOf(degradedView)
  const block = byClass(result, 'wl-analytics-excluded')[0]
  assert.ok(block, '要有「已排除」那一块')
  assert.equal(block.props['data-degraded'], 'true')
  const note = elements(result, (node) => node.type === 'p' && node.props?.['data-degraded'] === 'true')[0]
  assert.ok(note, `拆分没存下来时必须画出「曲线没有扣」：${textOf(block)}`)
  assert.match(textOf(note), /拆分没存下来/u)
  assert.match(textOf(note), /曲线没有扣/u)
  // 拆分的账齐全时不许有这一句（天天可见的警告等于没有）。
  const fine = await resultOf(statsView({
    excluded: ['gh_promo'],
    stats: { ...statsView().stats, total: 80, removed: 20, excluded: ['gh_promo'], degraded: false },
  }))
  assert.equal(byClass(fine, 'wl-analytics-excluded')[0].props['data-degraded'], undefined)
  assert.ok(!/曲线没有扣/u.test(textOf(fine)))
}

// 7) 不完整：`total: null` 时**不报数字**，并且画出「这次没扫全」那句。
{
  const partial = statsView({
    stats: { ...statsView().stats, total: null, totalExact: false },
    completeness: { complete: false, reasons: [{ kind: 'tables', count: 1 }], note: '有 1 张会话表读不了，所以这次的数字是「能读到的那部分」。' },
  })
  const result = await resultOf(partial)
  const note = byClass(result, 'wl-res-skipped')[0]
  assert.ok(note, '不完整时必须画出那一句')
  assert.match(textOf(note), /读不了/u)
  assert.ok(!/一共 \d+ 条/u.test(textOf(result)), `不完整时不许说「一共 N 条」：${textOf(result)}`)
  assert.equal(byClass(result, 'wl-res-count')[0].props['data-total'], 'unknown')
}

// 8) 四种「底子」长得不一样，失败不许伪装成「还没有分析过」。
{
  const fail = (code, detail) => () => {
    throw Object.assign(new Error(detail), { code })
  }
  const env = await showAnalytics({ live: { 'analytics.get': fail('env_not_ready', '环境前置检查未通过：微信未运行') } })
  assert.equal(env.page.props['data-stage'], 'env')
  assert.match(textOf(env.page), /微信没运行/u)
  assert.ok(!textOf(env.page).includes('还没有分析过'), '环境问题不许伪装成「还没有分析过」')

  const error = await showAnalytics({ live: { 'analytics.get': fail('timeout', '侧车 15 秒没有回应') } })
  assert.equal(error.page.props['data-stage'], 'error')
  assert.match(textOf(error.page), /侧车 15 秒没有回应/u, '原始原因要露出来')

  const noAccount = await showAnalytics({ live: { accounts: { active: null, accounts: [] } } })
  assert.equal(noAccount.page.props['data-stage'], 'no-account')
  assert.match(textOf(noAccount.page), /还没有可以看的微信账号/u)

  for (const result of [env.page, error.page]) {
    assert.ok(!textOf(result).includes('还没有分析过'), '失败页面上不该出现「还没有分析过」')
    assert.ok(!textOf(result).includes('上次分析于'), '失败页面上不该出现「上次分析于」')
  }
}

// 9) 图表：**只用主题令牌**，而且**没有数据就真的不画**。
//
// 复审 C5：原来这一条数的是 `charts.js` 源码里 `return null` 的出现次数——把判断改掉、
// 或在别处多写一个 `return null`，它照样绿。那不是「验过」，是「数过」。
// 现在**真的调用**三张图：没有数据时返回 `null`（不是空 `<svg>`），有数据时画出来。
// `charts.js` 顶层 `import '../react.js'`（`react` 只由宿主提供），所以从**打包产物**的
// 模块表里取组件——与页面冒烟取页面的做法同一条；`client.js` 把组件挂在 `__test` 上。
{
  const svgSource = readFileSync(new URL('../../src/live/components/charts.js', import.meta.url), 'utf8')
  assert.deepEqual(svgSource.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '图表源码里不该出现字面色值')
  // 扇形 / 折线的颜色由 JS 直接写 `fill` / `stroke`（文字颜色在 CSS 里），所以这些令牌
  // 必须出现在**源码**里；反过来说，源码里出现的每个 `var(--…)` 都必须是 `--dsw-*`。
  for (const token of ['--dsw-alias-brand-primary', '--dsw-alias-label-secondary', '--dsw-alias-label-tertiary']) {
    assert.ok(svgSource.includes(`var(${token})`), `图表要用真实令牌 var(${token})`)
  }
  const variables = [...svgSource.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1])
  assert.ok(variables.length > 0, '图表里一个 CSS 变量都没有？')
  assert.deepEqual(variables.filter((name) => !name.startsWith('--dsw-')), [], '图表里出现了非 DSH 的 CSS 变量')

  // 真的调用三张图。空数据：`null`（不是空坐标轴——那看起来像「有数据、只是很小」）。
  // 组件从**打包产物**里取：产物把三张图挂在插件对象的 `charts` 字段上（`entry.js` 的测试钩子）。
  const { BarChart, LineChart, DonutChart, ChartLegend } = globalThis.__plugin?.charts ?? {}
  assert.ok(payloadIsCharts({ BarChart, LineChart, DonutChart, ChartLegend }),
    '打包产物里取不到三张图（entry.js 的 `charts` 测试钩子）')
  for (const [name, chart, empty] of [
    ['BarChart', BarChart, { bars: [] }],
    ['LineChart', LineChart, { points: [] }],
    ['DonutChart', DonutChart, { slices: [] }],
  ]) {
    assert.equal(chart(empty), null, `${name} 没有数据时必须返回 null（不是空坐标轴）`)
  }
  // 顺带：有数据时真的画出来，而且颜色只用令牌。
  const bars = BarChart({ bars: [{ label: '2026-11-28', value: 3 }], label: '一天' })
  assert.equal(bars?.type, 'svg')
  assert.equal(bars.props.className.includes('wl-chart-bar'), true)
  const rects = nativeEls(bars, (node) => node.type === 'rect')
  assert.equal(rects.length, 1, '一根柱子')
  const donut = DonutChart({ slices: [{ key: '1', name: '文字', count: 2 }], label: '类型' })
  const slices = nativeEls(donut, (node) => node.type === 'path')
  assert.equal(slices.length, 1, '一个扇区')
  assert.match(String(slices[0].props.fill), /^var\(--dsw-/, '扇区颜色必须是主题令牌')
  const line = LineChart({ points: [{ label: '2026-11-28', value: 1 }], label: '一天' })
  assert.equal(nativeEls(line, (node) => node.type === 'circle').length, 1, '只有一个点时画圆点')
  assert.equal(ChartLegend({ slices: [] }), null, '图例没有数据时也不画')
}

/** 四个图表组件是不是都拿到了（缺一个就说明钩子没接上）。 */
function payloadIsCharts(set) {
  return ['BarChart', 'LineChart', 'DonutChart', 'ChartLegend'].every((name) => typeof set?.[name] === 'function')
}

// 10) 样式与产物：这一页渲染到的类名都有样式，没有字面色值；产物里带着关键中文字。
{
  void (await showAnalytics())
  const css = styleTags[styleTags.length - 1].textContent
  const files = [
    new URL('../../src/live/pages/analytics/index.js', import.meta.url),
    new URL('../../src/live/components/charts.js', import.meta.url),
    new URL('../../src/live/components/account-bar.js', import.meta.url),
    new URL('../../src/live/components/conversation-rows.js', import.meta.url),
    new URL('../../src/live/components/resources-grid.js', import.meta.url),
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
  for (const wanted of ['wl-analytics', 'wl-analytics-welcome', 'wl-analytics-block', 'wl-analytics-rank-row',
    'wl-analytics-exclude', 'wl-chart-bar', 'wl-chart-line', 'wl-chart-donut', 'wl-chart-legend']) {
    assert.match(css, new RegExp(`\\.${wanted}\\b`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')

  // 产物里的中文字符串被 esbuild 转义成 `\uXXXX`；还原再找。
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['上次分析于', '载入缓存', '新的分析', '这段时间一共', '已排除', '跟谁聊得最多', '聊的是什么', '每天聊了多少']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

// 11) 源码门禁（两个真的咬过人的坑）：
//   a. 块注释紧贴一个**非导出的** `function` 会让组件被求值成一整个函数调用（静默）；
//      `export function` 不受影响（导出是声明，注释只是挂上去）。所以只抓前者。
//   b. 页面自有的名字与 import 撞了会**静默遮住 import**（用了才发现拿到的是自己的）。
{
  const files = [
    new URL('../../src/live/pages/analytics/index.js', import.meta.url),
    new URL('../../src/live/components/analytics-blocks.js', import.meta.url),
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
}

console.log('analytics-page ok')
