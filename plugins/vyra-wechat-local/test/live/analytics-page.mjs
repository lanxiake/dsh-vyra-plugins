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
//   - `useState` 按调用顺序编号：点一个按钮再渲染，槽位可能错位。所以按钮都验到
//     「它真的发出了那次请求」为止，之后页面长什么样交给真机。
//
// React 桩、假 RPC、`settle()` / `reset()` 都在 `render-harness.mjs`（四个页面冒烟共用）：
// 它记 claim 戳、真的调用 effect 的清理函数、等满 30 轮，迟到的答复不会落进下一个用例。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  byClass,
  byData,
  createRenderHarness,
  elements,
  nativeEls,
  textOf,
  texts,
} from './render-harness.mjs'

const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

const harness = createRenderHarness({
  loader: { applyPlugin, liveAppFrom },
  pageLabel: '聊天分析',
  // 缺省页是「用户画像」（`lib/live/pages.js` 的 `DEFAULT_PAGE`）：每个用例一进面板都会先
  // 挂一次它。没安排这个 op 时画像页会如实画一块失败，那是**测试没给夹具**，不是页面的问题。
  extraAnswers: {
    'distill.list': { dir: '', count: 0, profiles: [] },
  },
})
await harness.load()

const { internals, calls, answers, styleTags } = harness
const opCalls = harness.opCalls

/** 类名里**含**某一段（`wl-chart-line` / `wl-chart-line-path` 是两回事，按整词找）。 */
const withClass = byClass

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

/**
 * `showAnalytics()` 停在这一页时抓到的**真正的页面组件**（`pages/analytics/index.js` 的
 * `Component`）。外壳里 `wl-content` 的孩子是 `shell/pages.js` 的薄壳，求值一次才拿到它。
 */
let capturedPage = null

/** 一个用例：安排答案 → 点底栏「聊天分析」→ 等加载完。 */
async function showAnalytics(setup = {}) {
  harness.reset()
  harness.setAnswers({
    accounts: ACCOUNTS,
    'analytics.get': cachedAnswer(),
    'analytics.refresh': statsView(),
    'analytics.exclude': statsView(),
    ...(setup.live ?? {}),
  })
  answers['ui.get'] = { page: 'analytics' }
  await harness.settle()
  const tab = byData(harness.render().shell, 'data-page', 'analytics')[0]
  assert.ok(tab, '底栏里必须有「聊天分析」这一项')
  tab.props.onClick()
  const result = await harness.settle()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], '聊天分析', '点「聊天分析」之后主面板必须停在这一页')
  assert.ok(result.page, '聊天分析页必须能渲染出树')
  // 页面内部的组件（`StageBody` 等）已经在上面渲染过了；这里只记下它的 `type`。
  capturedPage = harness.render().pageType ?? capturedPage
  return result
}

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
  // 一个用例只读一次缓存：桩的 claim 戳保证了「同一趟不重排」，所以这里能数成 1。
  assert.equal(opCalls('analytics.get').length, 1, `进页面只读一次缓存（实际 ${opCalls('analytics.get').length} 次）`)
  // 缺省页的 `distill.list` 不该在**这一页**再发一次（夹具给的是空清单，画像页画「还没有画像」）。
  assert.equal(opCalls('distill.list').length, 1, '缺省页的画像清单只在挂载时读一次（迟到的答复不许重排）')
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
  await harness.settle()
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
  await harness.settle()
  assert.ok(internals.renders > before, '点「载入缓存」必须真的触发一次重渲染（按钮没接上时这里红）')
  assert.equal(opCalls('analytics.refresh').length, 0, '载入缓存不该重扫（那正是缓存存在的意义）')
  // 载入之后**页面上真的换成结果区**（这一条以前证不了：桩把 `load()` 之后的效果又跑了一遍、
  // 状态被读回欢迎页。现在 claim 戳 + 等满 30 轮让它落在这一次用例里）。
  const loaded = harness.render()
  assert.equal(loaded.page.props['data-stage'], 'ready',
    `载入缓存之后主面板应当画结果区（实际 ${loaded.page.props['data-stage']}）：${textOf(loaded.page).slice(0, 200)}`)
  assert.match(textOf(loaded.page), /这段时间一共 100 条消息/u)
}

// 4b) **复审 C1**：缓存里是一份**没扫全**的旧扫描 → 载入缓存之后「这次没扫全」要照样画。
//
// 页面侧已经改成 `completeness(缓存里的 stats)` 现算（`pages/analytics/index.js` 的
// `load()`，原来写死 `completeness: null`）。这一条**真的点「载入缓存」再读页面**：
// 画出来的是「这次没扫全」，而且不报总数。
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
  await harness.settle()
  assert.ok(internals.renders > before, '点「载入缓存」必须真的触发一次重渲染')
  assert.equal(opCalls('analytics.refresh').length, 0, '载入缓存不重扫')
  const shown = harness.render().page
  const skipped = byClass(shown, 'wl-res-skipped')[0]
  assert.ok(skipped, `一份没扫全的缓存载入之后必须画「这次没扫全」：${textOf(shown).slice(0, 300)}`)
  assert.match(textOf(skipped), /读不了/u, '原因要照实说（一张会话表读不了）')
  assert.ok(!/一共 \d+ 条/u.test(textOf(shown)), `不完整时不许说「一共 N 条」：${textOf(shown)}`)
  assert.equal(byClass(shown, 'wl-res-count')[0].props['data-total'], 'unknown')
}

// 4c) 反过来：缓存是**完整**的，载入之后不许冒出「这次没扫全」，而且真的说「一共 100 条」。
{
  const { page } = await showAnalytics()
  assert.match(textOf(page), /上次分析于 2026-11-28 16:20/u)
  byData(page, 'data-action', 'load-cache')[0].props.onClick()
  await harness.settle()
  const shown = harness.render().page
  assert.equal(byClass(shown, 'wl-res-skipped').length, 0, '完整的缓存不该画「这次没扫全」')
  assert.match(textOf(shown), /这段时间一共 100 条消息/u)
}

// 5) 结果：一句话说总数，四块图都在，排行按条数排。
{
  const { page } = await showAnalytics({
    live: { 'analytics.get': async () => noCacheAnswer() },
  })
  // 点「新的分析」：`analytics.refresh` 回来后合并进同一个状态对象（`{ ...base, status:'ready' }`），
  // 页面真的进结果区。
  const view = statsView()
  answers['analytics.refresh'] = view
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  const after = await harness.settle()
  assert.equal(after.page.props['data-stage'], 'ready',
    `「新的分析」回来之后主面板应当画结果区（实际 ${after.page.props['data-stage']}）：${textOf(after.page).slice(0, 300)}`)
  const result = after.page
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
  // 结果在屏幕上、范围没变：**不许**冒出「这份是别的范围」那一句（否则天天可见 = 没有意义）。
  // 页面这一次真的在这份范围上跑的（`analytics.refresh` 发出去的就是它），按它再画一遍。
  const sent = opCalls('analytics.refresh')[0].args
  // 夹具也必须说「就是这一段」（`statsView().range` 是「近 7 天」，而这个用例点的是「今天」）。
  const todayView = statsView({ range: { ...sent.range, start: sent.since, end: sent.until } })
  const sameRangeView = resultOf(todayView, { range: { start: sent.since, end: sent.until - 1, startDay: sent.range.startDay, endDay: sent.range.endDay } })
  assert.equal(elements(sameRangeView, (node) => node.props?.['data-stale-range'] !== undefined).length, 0)
  assert.ok(!textOf(sameRangeView).includes('你现在选的是'), `范围一致时不许说「你现在选的是」：${JSON.stringify(sent)} / ${textOf(sameRangeView).slice(0, 200)}`)
}

// 5b) **终审 C4**：结果已经画在屏幕上时换范围 —— 新数字回来之前，旧结果必须**戴着自己的
//     范围标签**，而且要说「你现在选的是别的范围」；新结果到了之后那一句消失。
{
  const { page } = await showAnalytics({ live: { 'analytics.get': async () => noCacheAnswer() } })
  const before = statsView()
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  await harness.settle()
  assert.equal(harness.render().page.props['data-stage'], 'ready', '先要有结果')

  // 换到「近 30 天」：重扫要等，屏幕上还是上一次那份（11-22 至 11-28）。
  const other = { ...before.range, start: before.range.start - 86_400 * 23, startDay: '2026-10-30', endDay: '2026-11-28', preset: '30d', days: 30 }
  const stale = resultOf(before, { range: other })
  const label = byClass(stale, 'wl-res-count')[0] && elements(stale, (node) => node.props?.['data-range-label'] !== undefined)[0]
  assert.ok(label, `结果区要有范围标签：${textOf(stale).slice(0, 200)}`)
  assert.match(label.props['data-range-label'], /11月22日 – 11月28日/u, '标签说的是**这份数字**的范围，不是刚选的那个（它不许变成 10月30日）')
  assert.ok(!label.props['data-range-label'].includes('10月30日'), '标签不许跟着新选的范围走')
  const warn = elements(stale, (node) => node.props?.['data-stale-range'] !== undefined)[0]
  assert.ok(warn, `旧数字戴着新范围的标签时要说清楚：${textOf(stale).slice(0, 300)}`)
  assert.match(textOf(warn), /这份是「2026-11-22 至 2026-11-28」，你现在选的是「2026-10-30 至 2026-11-28」/u, '两边都要点名')
  // 范围一致时不画那一句。
  assert.equal(elements(resultOf(before), (node) => node.props?.['data-stale-range'] !== undefined).length, 0)
}

// 5c) **终审 C4**：换范围之后**重扫失败** —— 屏幕上的那一份**留着**，原因是一句横幅，
//     不是把已经看到的换成一个失败块。
{
  const { page } = await showAnalytics({ live: { 'analytics.get': async () => noCacheAnswer() } })
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  await harness.settle()
  assert.equal(harness.render().page.props['data-stage'], 'ready', '先要有结果')
  // 再换一个范围，并且这一次重扫失败。
  answers['analytics.refresh'] = () => {
    throw Object.assign(new Error('侧车 15 秒没有回应'), { code: 'timeout' })
  }
  // 换范围走页面的 `pickPreset`（结果区自己的组件树里没有选择器，选择器在页面那一层）。
  const shown = harness.render().page
  const stageBody = findStageBody(shown)
  assert.ok(stageBody, `结果页里要有 StageBody（换范围的动作在它身上）：${textOf(shown).slice(0, 200)}`)
  stageBody.props.actions.range.onPreset('30d')
  await harness.settle()
  const after = harness.render().page
  assert.equal(after.props['data-stage'], 'ready', `重扫失败不许把已经看到的结果换成失败块（实际 ${after.props['data-stage']}）`)
  assert.match(textOf(after), /这段时间一共 100 条消息/u, '上一次的数字还在屏幕上')
  const banner = byData(after, 'data-requery', 'error')[0]
  assert.ok(banner, `原因要单独一句画出来：${textOf(after).slice(0, 300)}`)
  assert.match(textOf(banner), /这次没扫成/u)
  assert.match(textOf(banner), /侧车 15 秒没有回应/u, '失败原因带原文')
}

// 5d) **终审 C4**：还**没有**结果时重扫失败 —— 那才是失败块（不许把「什么都没画」说成成功）。
{
  const { page } = await showAnalytics({
    live: {
      'analytics.get': async () => noCacheAnswer(),
      'analytics.refresh': () => {
        throw Object.assign(new Error('环境前置检查未通过：微信未运行'), { code: 'env_not_ready' })
      },
    },
  })
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  const after = await harness.settle()
  assert.equal(after.page.props['data-stage'], 'env', '没有旧结果可留时，失败就是失败块')
  assert.match(textOf(after.page), /微信没运行/u)
}

/**
 * 把结果区渲染出来（**按值**）。
 *
 * `ResultBody` 是纯函数 `(view, …) => 元素`，上面第 4/5 条已经证明了「页面真的会把它画出来」；
 * 这里要验的是**同一块组件喂别的数据**长什么样（不完整、排除之后、拆分没存下来）。
 */
function resultOf(view, overrides = {}) {
  const hooks = analyticsHooks()
  internals.cursor = 0
  return hooks.ResultBody({
    view,
    range: view.range,
    busy: false,
    onExclude: () => {},
    onRestore: () => {},
    ...overrides,
  })
}

/**
 * 页面模块的测试钩子（`ANALYTICS_TEST_HOOKS`，页面把它挂在 `Component` 上）。
 *
 * `pages/analytics/index.js` 顶层 `import 'react'`，在 node 里直接 import 就是
 * `ERR_MODULE_NOT_FOUND`；所以一律走**打包产物**里的那个组件（与别的页面冒烟同一条）。
 */
function analyticsHooks() {
  const hooks = capturedPage?.ANALYTICS_TEST_HOOKS
  assert.ok(hooks && typeof hooks.ResultBody === 'function',
    '页面没导出 ANALYTICS_TEST_HOOKS（analytics-blocks.js 末尾有说明）')
  return hooks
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

// 6) 排除：**真的点排行里的「排除」** → 页面带着「现在的排除表 + 它」发一次 `analytics.exclude`；
//    再把 Host 对**那一次请求**的回答喂给结果区，看每个数字都变小。
//
// 复审 C4：原来这里点的是「新的分析」，然后又拿一份**已经减过**的夹具去画结果区——
// 证明的只是「结果区照着画」，而 `analytics.exclude` 从没被调用过。现在断言三件事：
//   ① 发出的 `excluded` 就是 `[...当前排除表, 被点的那一家]`；
//   ② 那一份回答被页面拿去画；
//   ③ 画出来的是 100 → 80、被排除的那一家离开排行、有「恢复」可撤回。
// ① 是页面这一侧的；「答案确实是 80」是 Host 那侧的算术，由 `analytics.test.js` /
// `rpc.test.js` 钉住（这里的夹具与那两处的数一致）。
//
// 「页面已经有结果」怎么摆出来：先点「新的分析」等它进结果区（第 5 条证明了这条路通），
// 再点**页面上那个真的「排除」按钮**。
{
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
  const { page } = await showAnalytics({ live: { 'analytics.get': async () => noCacheAnswer() } })
  answers['analytics.exclude'] = excludedView
  byData(page, 'data-action', 'fresh')[0].props.onClick()
  const ready = await harness.settle()
  assert.equal(ready.page.props['data-stage'], 'ready', '先要有结果')
  const target = byData(ready.page, 'data-action', 'exclude').find((node) => node.props['data-talker'] === 'gh_promo')
  assert.ok(target, `排行里每一家都要有「排除」（找到 ${byData(ready.page, 'data-action', 'exclude').map((n) => n.props['data-talker']).join(',')}）`)
  target.props.onClick()
  await harness.settle()
  const exclude = opCalls('analytics.exclude')
  assert.equal(exclude.length, 1, `点「排除」必须发一次 analytics.exclude（实际 ${exclude.length} 次）`)
  assert.deepEqual(exclude[0].args.excluded, ['gh_promo'], '发出的排除表 = 当前排除表 + 被点的那一家')
  assert.equal(exclude[0].args.range.start, statsView().range.start, '按**同一份**范围重算，不是眼前的）')
  // 点完之后页面上是**排除过的那一份**（100 → 80）。
  const after = harness.render().page
  assert.match(textOf(after), /这段时间一共 80 条消息/u, `排除之后总数真的变小（100 → 80）：${textOf(after).slice(0, 200)}`)
  const rows = byData(after, 'data-action', 'exclude')
  assert.equal(rows.length, 2, `被排除的那一家不再出现在排行里（只剩两家可排除，实际 ${rows.length}）`)
  assert.match(textOf(after), /已排除/u, '排除了就要有「已排除」那一块')
  assert.equal(byData(after, 'data-action', 'restore').length, 1, '排除的那家要有「恢复」')
  assert.match(textOf(after), /我发了 40 条，对方 35 条/u, '对方少 20')
  assert.ok(!byClass(after, 'wl-analytics-rank-row').some((node) => /某某号/.test(textOf(node))),
    '被排除的那一家不该留在排行里')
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
  const result = resultOf(degradedView)
  const block = byClass(result, 'wl-analytics-excluded')[0]
  assert.ok(block, '要有「已排除」那一块')
  assert.equal(block.props['data-degraded'], 'true')
  const note = elements(result, (node) => node.type === 'p' && node.props?.['data-degraded'] === 'true')[0]
  assert.ok(note, `拆分没存下来时必须画出「曲线没有扣」：${textOf(block)}`)
  assert.match(textOf(note), /拆分没存下来/u)
  assert.match(textOf(note), /曲线没有扣/u)
  // 拆分的账齐全时不许有这一句（天天可见的警告等于没有）。
  const fine = resultOf(statsView({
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
  const result = resultOf(partial)
  const note = byClass(result, 'wl-res-skipped')[0]
  assert.ok(note, '不完整时必须画出那一句')
  assert.match(textOf(note), /读不了/u)
  assert.ok(!/一共 \d+ 条/u.test(textOf(result)), `不完整时不许说「一共 N 条」：${textOf(result)}`)
  assert.equal(byClass(result, 'wl-res-count')[0].props['data-total'], 'unknown')
}

// 8) 五种「底子」长得不一样，失败不许伪装成「还没有分析过」。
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

  // 终审 C3：**账号清单读不到**是另一回事——不许说成「还没有可以看的微信账号」。
  const accountError = await showAnalytics({
    live: { accounts: () => { throw Object.assign(new Error('微信侧车没在运行'), { code: 'not_running' }) } },
  })
  assert.equal(accountError.page.props['data-stage'], 'account-error')
  assert.match(textOf(accountError.page), /读不到本机微信账号/u, '账号清单读不到要说「读不到」')
  assert.match(textOf(accountError.page), /微信侧车没在运行/u, '失败块要带原文')
  assert.ok(!/还没有可以看的微信账号/u.test(textOf(accountError.page)), '「读不到」不许说成「还没有」')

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
// 模块表里取组件——与页面冒烟取页面的做法同一条；`client.js` 把组件挂在 `charts` 上。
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

harness.dispose()
console.log('analytics-page ok')
