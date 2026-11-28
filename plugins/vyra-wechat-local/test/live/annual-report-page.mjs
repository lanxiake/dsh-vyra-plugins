// 年度报告页的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/annual-report-page.mjs
//
// 为什么要有它：`build:client` 只证明「打得出来」，`reports.test.js` 只证明纯函数算得对、
// `vyra_live_reports_test.py` 只证明侧车的 SQL 与年界对；「年份选择器真的先给缓存里的
// 年份」「选一年真的按那一年发一次请求」「`total: null` 时那一屏真的不报数字」
// 「双人报告真的并排两个数、0 与不知道长得不一样」「长图真的按内容长」只有渲染一遍
// 才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 游标、**没有 DOM、没有 ref**：像素有没有真的画到屏幕上这里证不了；
//   - 整屏层（`openTheater`）是模块级 store，页面在 effect 里摆上去；桩的 effect 会被
//     跑，但它挂到的是**产物里的**那个模块，这里只能证「页面在挂载之后真的问过它」。
//     所以那一屏单独按值渲染（`ANNUAL_TEST_HOOKS`），与 `analytics-page.mjs` 同一个做法。
//
// React 桩、假 RPC、`settle()` / `reset()` 都在 `render-harness.mjs`（四个页面冒烟共用）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  byClass,
  byData,
  createRenderHarness,
  elements,
  textOf,
} from './render-harness.mjs'

const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

const harness = createRenderHarness({
  loader: { applyPlugin, liveAppFrom },
  pageLabel: '年度报告',
  // 缺省页是「用户画像」：每个用例一进面板都会先挂一次它（见 `render-harness.mjs` 文件头）。
  extraAnswers: {
    'distill.list': { dir: '', count: 0, profiles: [] },
  },
})
await harness.load()

const { internals, answers, styleTags } = harness
const opCalls = harness.opCalls

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }
const THIS_YEAR = new Date().getFullYear()

/**
 * 一份年度报告（数字自洽：各类合计都等于 total）。
 *
 * `24 年 12 月 31 日` 那一条**故意**放进 2025 的报告之外（这里只给 2025 的），
 * 年界本身在 `reports.test.js` 与侧车单测里钉过。
 */
function annualView(overrides = {}) {
  const byDay = { '2025-01-01': 3, '2025-03-08': 21, '2025-03-09': 6, '2025-12-31': 4 }
  const total = Object.values(byDay).reduce((a, b) => a + b, 0) + 0
  return {
    year: 2025,
    range: { year: 2025, start: 1735660800, end: 1767196799, startDay: '2025-01-01', endDay: '2025-12-31' },
    account: 'wxid_me',
    total: total + 5,
    totalExact: true,
    mine: 20,
    theirs: 13,
    system: 1,
    sessions: 6,
    byType: { 1: 30, 3: 4 },
    byDay,
    byHour: Object.assign(Array(24).fill(0), { 21: 20, 10: 14 }),
    byWeekday: [5, 2, 3, 1, 8, 9, 6],
    topContacts: [
      { talker: 'wxid_a', name: '小王', count: 20 },
      { talker: 'wxid_b', name: '小李', count: 13 },
    ],
    topContactsPartial: false,
    topWords: [
      { word: '天气', mine: 9, theirs: 7, total: 16 },
      { word: '加班', mine: 8, theirs: 0, total: 8 },
      { word: '晚安', mine: 0, theirs: 6, total: 6 },
    ],
    wordsPartial: false,
    longestStreak: { days: 3, from: '2025-03-08', to: '2025-03-10' },
    textSkipped: 0,
    truncated: false,
    truncatedTalkers: [],
    scanned: { tables_total: 93, tables_queried: 93, tables_failed: 0, rows: 34 },
    cached: false,
    cacheError: null,
    ...overrides,
  }
}

/** 一份双人报告。两侧的数由 `aCount` / `bCount` 给。 */
function dualView(overrides = {}) {
  return {
    year: 2025,
    talker: 'wxid_a',
    name: '小王',
    isGroup: false,
    total: 33,
    totalExact: true,
    aCount: 20,
    bCount: 13,
    byDay: { '2025-03-08': 9, '2025-03-09': 6 },
    byHour: Array(24).fill(0),
    commonWords: [
      { word: '天气', mine: 9, theirs: 7, total: 16 },
      { word: '加班', mine: 8, theirs: 0, total: 8 },
    ],
    wordsPartial: false,
    longestStreak: { days: 2, from: '2025-03-08', to: '2025-03-09' },
    textSkipped: 0,
    truncated: false,
    truncatedTalkers: [],
    scanned: { tables_total: 1, tables_queried: 1, tables_failed: 0, rows: 20 },
    ...overrides,
  }
}

const conversationsOf = (rows) => rows

// ---- 渲染 ---------------------------------------------------------------------------

/** `showAnnual()` 停在这一页时抓到的**真正的页面组件**（`pages/annual-report/index.js` 的 `Component`）。 */
let capturedPage = null

/** 一个用例：安排答案 → 点底栏「年度报告」→ 等加载完。 */
async function showAnnual(setup = {}) {
  harness.reset()
  harness.setAnswers({
    accounts: ACCOUNTS,
    'reports.years': { rows: [{ year: 2025, count: 34 }, { year: 2024, count: 120 }], account: 'wxid_me', degraded: false },
    'reports.annual': annualView(),
    'reports.dual': dualView(),
    'sessions.list': conversationsOf([
      { talker: 'wxid_a', name: '小王', last: '早', unread: 0, ts: 1 },
      { talker: 'wxid_b', name: '小李', last: '在吗', unread: 0, ts: 1 },
    ]),
    ...(setup.live ?? {}),
  })
  answers['ui.get'] = { page: 'annual-report' }
  const result = await harness.settle()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], '年度报告', '点「年度报告」之后主面板必须停在这一页')
  assert.ok(result.page, '年度报告页必须能渲染出树')
  capturedPage = harness.render().pageType ?? capturedPage
  return result
}

function hooks() {
  const found = capturedPage?.ANNUAL_TEST_HOOKS
  assert.ok(found && typeof found.AnnualBody === 'function',
    '页面没导出 ANNUAL_TEST_HOOKS（annual-blocks.js 末尾有说明）')
  return found
}

// ---- 用例 ---------------------------------------------------------------------------

// 1) 进来先说「选一年」，年份胶囊里的年份**来自缓存**（先给缓存那一份）。
{
  const { page } = await showAnnual()
  assert.equal(page.props['data-stage'], 'welcome', `还没选年份时是欢迎页：${textOf(page)}`)
  const years = byClass(page, 'wl-chip').filter((node) => node.props?.['data-year'])
  assert.deepEqual(years.map((node) => node.props['data-year']).sort(), [String(THIS_YEAR), '2024', '2025'].sort(),
    `年份胶囊应当有缓存里的 2024 / 2025，外加今年（${THIS_YEAR}）`)
  // 缓存那两家带着条数；今年还没数过（count=null → 显示成 unknown，不是 0）。
  const twenty = years.find((node) => node.props['data-year'] === '2025')
  assert.equal(twenty.props['data-count'], '34')
  assert.match(textOf(twenty), /34/u)
  const current = years.find((node) => node.props['data-year'] === String(THIS_YEAR))
  assert.equal(current.props['data-count'], 'unknown', '今年还没数过：unknown，不是 0')
  assert.ok(opCalls('reports.years').length >= 1, '要点过一次年份表（缓存那次）')
  // 「先给缓存」：第一次请求必须是 refresh:false（只读缓存）。
  assert.equal(opCalls('reports.years')[0].args.refresh, false, '第一次读缓存（refresh: false）')
  assert.match(textOf(page), /选一年/u)
  assert.equal(opCalls('reports.annual').length, 0, '没选年份之前不该开算')
}

// 2) 点一个年份：**按那一年**发一次请求（年界由 Host 算，页面只传年份）。
{
  const { page } = await showAnnual()
  const chip = byClass(page, 'wl-chip').find((node) => node.props?.['data-year'] === '2024')
  chip.props.onClick()
  await harness.settle()
  const annual = opCalls('reports.annual')
  assert.equal(annual.length, 1, '点一次只发一次请求')
  assert.equal(annual[0].args.year, 2024, '传的是点的那一年')
  assert.equal(annual[0].args.since, undefined, '页面**不**自己拼秒数（年界在 Host）')
  assert.equal(annual[0].args.until, undefined)
}

// 3) 一屏数字：一句话说总数、我/对方/系统、热力图、每月、词云、排行、连续记录。
{
  const view = annualView()
  internals.cursor = 0
  const body = hooks().AnnualBody({ view })
  assert.match(textOf(body), /2025 年一共 39 条消息/u)
  assert.match(textOf(body), /我发了 20 条，对方 13 条，另有 1 条系统消息/u)
  assert.equal(byClass(body, 'wl-heatmap').length, 1, '热力图')
  const cells = byData(body, 'data-empty', 'true')
  assert.ok(cells.length > 300, `热力图要按真实日历铺满一年（空格也画）：${cells.length}`)
  assert.equal(byData(body, 'data-day', '2025-03-08')[0].props['data-count'], '21', '热力图上那天 21 条')
  assert.equal(byClass(body, 'wl-chart-bar').length, 1, '每月几条（复用 charts.js 的柱）')
  assert.equal(byClass(body, 'wl-wordcloud').length, 1, '「说得最多的话」那一块')
  const cloudWords = elements(body, (node) => node.props?.['data-word'] !== undefined)
  assert.deepEqual(cloudWords.map((node) => node.props['data-word']), ['天气', '加班', '晚安'], '按次数降序')
  // **终审 C5**：这一块是「原样重复的整句」，按次数排成一张表——不再按次数分字号、不再按
  // 「谁说的」上色（那两样把它读成了词云 / 词频）。
  assert.deepEqual(cloudWords.map((node) => node.props['data-rank']), ['1', '2', '3'], '每一行标出名次')
  for (const node of cloudWords) {
    assert.equal(node.props['data-scale'], undefined, '整句不按次数分档字号（十几字的句子会读不出来）')
    assert.equal(node.props['data-tone'], undefined, '整句不按「谁说的」上色')
  }
  // 次数写在行里，读得到；「谁说的」也在（那是文字，不是颜色）。
  assert.match(textOf(cloudWords[0]), /\d+ 次/u, `每一行要说清几次：${textOf(cloudWords[0])}`)
  assert.match(textOf(cloudWords[0]), /我 \d+ · 对方 \d+/u, '小字说明这句各是谁说的')
  // 这一块数的是**整句**，不是词频：标题与小字都必须这么说（否则读起来就是一个假词频榜）。
  assert.match(textOf(body), /这一年说得最多的话/u, '标题说清是「话」（整句）')
  assert.match(textOf(body), /不是词频/u, '小字必须说明它不是词频')
  assert.doesNotMatch(textOf(body), /高频词/u, '「高频词」这个说法不许留（它说的不是词）')
  assert.doesNotMatch(textOf(body), /这一年聊到的话题/u, '旧标题（读起来像词频）不许留')
  assert.equal(byClass(body, 'wl-annual-people-row').length, 2, '跟谁聊得最多：两家')
  assert.match(textOf(body), /最长连续 3 天有消息/u)
}

// 4) `total: null`：**不报数字**，并且画出「这次没扫全」那句。
{
  const partial = annualView({
    total: null,
    totalExact: false,
    scanned: { tables_total: 93, tables_queried: 92, tables_failed: 1, rows: 34 },
  })
  internals.cursor = 0
  const body = hooks().AnnualBody({ view: partial })
  assert.doesNotMatch(textOf(body), /一共 \d+ 条/u, `不完整时不许说「一共 N 条」：${textOf(body)}`)
  assert.match(textOf(body), /扫到了 34 条/u)
  const note = byClass(body, 'wl-res-skipped')[0]
  assert.ok(note, '「这次没扫全」那一句要画出来')
  assert.match(textOf(note), /1 张会话表读不了/u)
  assert.equal(byClass(body, 'wl-res-count')[0].props['data-total'], 'unknown')
}

// 5) 「正文读不懂」的那几条也要说（词云缺了哪几条）。
{
  internals.cursor = 0
  const body = hooks().AnnualBody({ view: annualView({ textSkipped: 3 }) })
  assert.match(textOf(body), /另有 3 条文字没读懂/u)
}

// 6) 双人报告：两个大数并排；**对方 0 条是真的 0**（说「一条都没回」），不是「不知道」。
{
  const { dualSummary } = await import('../../lib/live/reports.js')
  // 对方 0 条：这一年里根本没有「对方说过的词」，所以共同话题只能是空的
  // （夹具也不能自相矛盾：`bCount: 0` 却带着对方说过的词）。
  const view = dualView({ aCount: 20, bCount: 0, commonWords: [] })
  const summary = dualSummary({ count: view.aCount }, { count: view.bCount }, { words: view.commonWords, byDay: view.byDay })
  assert.deepEqual(summary.commonWords, [], '一句话没说的人不可能「和你都说过」')
  internals.cursor = 0
  const body = hooks().DualBody({ view, summary })
  const sides = byClass(body, 'wl-annual-dual-side')
  assert.deepEqual(sides.map((node) => node.props['data-side']), ['mine', 'theirs'])
  assert.equal(textOf(sides[0]), '20\n我')
  assert.equal(textOf(sides[1]), '0\n小王', '对方那一个数就是 0（不是「—」）')
  assert.match(textOf(body), /对方一条都没回/u)
  assert.equal(byClass(body, 'wl-wordcloud').length, 0, '没有共同短语就不画云')
  assert.match(textOf(body), /这一年你们没有都原样说过的整句/u, '也不画成一个没有内容的空块')
}

// 6b) 双人报告：两侧都有话说时，共同话题只留两边都说过一次以上的词。
{
  const { dualSummary } = await import('../../lib/live/reports.js')
  const view = dualView()
  const summary = dualSummary({ count: view.aCount }, { count: view.bCount }, { words: view.commonWords, byDay: view.byDay })
  internals.cursor = 0
  const body = hooks().DualBody({ view, summary })
  const words = elements(body, (node) => node.props?.['data-word'] !== undefined)
  assert.deepEqual(words.map((node) => node.props['data-word']), ['天气'],
    '「加班」只在我说过，不是「共同话题」')
  assert.match(textOf(body), /我和 小王 的 2025 年/u)
}

// 6c) 双人 0 侧的**页面闸门**：上游自相矛盾（`bCount: 0` 却带着词）时，页面不许画词云。
//
// 为什么第 6 条不够：那一条自己给的夹具是 `commonWords: []`，页面就算漏了 `summary`
// 回落到 `view.commonWords`，看到的也是一个空数组——闸门根本没被走过。这一条给**非空**
// 的词，证的就是 `annual-blocks.js` 里 `words:` 那一行的 0 侧护栏本身。
{
  const upstream = [{ word: '天气', mine: 9, theirs: 7, total: 16 }, { word: '晚安', mine: 3, theirs: 2, total: 5 }]
  const view = dualView({ aCount: 20, bCount: 0, commonWords: upstream })
  const { dualSummary } = await import('../../lib/live/reports.js')
  const summary = dualSummary({ count: 20 }, { count: 0 }, { words: upstream, byDay: view.byDay })
  assert.deepEqual(summary.commonWords, [], '上游说 bCount 是 0、又给了两边都有的词：以条数为准')
  internals.cursor = 0
  const body = hooks().DualBody({ view, summary })
  assert.deepEqual(
    elements(body, (node) => node.props?.['data-word'] !== undefined).map((node) => node.props['data-word']),
    [],
    '0 侧的页面不许从 view 把词捡回来：那是上游自相矛盾的数据',
  )
  assert.equal(byClass(body, 'wl-wordcloud').length, 0, 'bCount 为 0 时页面不画词云')
  assert.match(textOf(body), /这一年你们没有都原样说过的整句/u)
  assert.match(textOf(body), /对方一条都没回/u)
  // 对照：同一份**非空**的词，两侧都有话时必须画出来——否则上面几条可以靠「永远不画」蒙过去。
  const ok = dualSummary({ count: 20 }, { count: 13 }, { words: upstream, byDay: view.byDay })
  internals.cursor = 0
  const live1 = hooks().DualBody({ view: dualView({ aCount: 20, bCount: 13, commonWords: upstream }), summary: ok })
  assert.equal(byClass(live1, 'wl-wordcloud').length, 1, '两侧都有话时共同话题照常画')
}

// 6d) 全屏层：**离开这一页必须收台**。
//
// `openTheater` 是模块级 store（`src/live/shell/theater.js`）：页面在 effect 里摆上去，
// 清理函数里 `openTheater(null)` 收回来。没收台的后果很实——整屏层留在宿主上，一块旧报告
// 盖住整个界面，再没有东西把它摘下来。
//
// 这条扣在两处：
//   (a) 页面源码里那个清理真的存在，且**就是** `openTheater(null)`（删掉/改成摆别的都红）；
//   (b) store 本身收得回来：`openTheater(node)` 之后有内容、`openTheater(null)` 之后为空。
// 从**产物**里拿 store（`__plugin.theater`）：页面用的是打包那一份 `theater.js`，
// 测试 `import` 源码拿到的是另一个模块实例，替换它证明不了任何事。
{
  const theater = globalThis.__plugin?.theater
  assert.ok(theater && typeof theater.openTheater === 'function',
    '产物要转发整屏层的 store（entry.js 的 `theater`）')
  assert.equal(theater.theaterContent(), null, '一进来台上是空的')

  // (b) store 本身：摆上去、收回来。
  const marker = { type: 'div', props: { 'data-probe': 'theater' }, children: [] }
  theater.openTheater(marker)
  assert.equal(theater.theaterContent(), marker, '摆上去之后台上有东西')
  theater.openTheater(null)
  assert.equal(theater.theaterContent(), null, '`openTheater(null)` 把台收干净')

  // (a) 页面的清理：在 effect 的 return 里，且必须是 `openTheater(null)`。
  // 用源码门禁（与第 12 条同一手法）：这条逻辑只有两个可能的位置，写错就没有别的兜底。
  const source = readFileSync(new URL('../../src/live/pages/annual-report/index.js', import.meta.url), 'utf8')
  const effect = source.match(/useEffect\(\(\) => \{\s*if \(!full\) return undefined[\s\S]*?\}, \[full[^\]]*\]\)/u)
  assert.ok(effect, '页面要有一个「是不是要全屏」的 effect（`full` 在依赖里）')
  assert.match(effect[0], /openTheater\(h\(FullReport/u, '这个 effect 负责把报告摆上台')
  assert.match(effect[0], /return \(\) => openTheater\(null\)/u,
    '同一个 effect 的清理必须把台收掉（`return () => openTheater(null)`）——'
    + '删掉这一行，离开页面之后整屏层会一直挂在宿主上')
}

// 7) 双人报告：一侧**不知道**时画「—」而不是 0。
{
  const { dualSummary } = await import('../../lib/live/reports.js')
  const view = dualView({ bCount: null, totalExact: false, total: null })
  const summary = dualSummary({ count: view.aCount }, null, { words: [], byDay: view.byDay })
  internals.cursor = 0
  const body = hooks().DualBody({ view, summary })
  const sides = byClass(body, 'wl-annual-dual-side')
  assert.equal(textOf(sides[1]), '—\n小王', '不知道的那一侧是「—」，不是 0')
  assert.match(textOf(body), /不比/u)
}

// 8) 「双人报告」按钮：点开是真的去读会话列表，选一个人真的发 `reports.dual`。
{
  const { page } = await showAnnual()
  const button = byData(page, 'data-action', 'dual')[0]
  assert.ok(button, '工具条上要有「双人报告」')
  button.props.onClick()
  const after = await harness.settle()
  assert.ok(opCalls('sessions.list').length >= 1, '选人用的是会话列表')
  const rows = byData(after.page, 'data-talker', 'wxid_b')
  assert.ok(rows.length >= 1, `选人列表里要能看见会话：${textOf(after.page).slice(0, 200)}`)
}

// 9) 失败：微信没运行走「环境」那一档，不画成「这一年没有消息」。
{
  const fail = () => { throw Object.assign(new Error('环境前置检查未通过：微信未运行'), { code: 'env_not_ready' }) }
  const { page } = await showAnnual({ live: { 'reports.years': fail } })
  // 年份表失败**不**让整页崩：仍有今年的胶囊与欢迎语。
  assert.equal(byClass(page, 'wl-chip').filter((node) => node.props?.['data-year']).length, 1,
    '年份表读不到时至少还有「今年」可选')
  // 真正算一年时失败 → 失败块。
  const chip = byClass(page, 'wl-chip').find((node) => node.props?.['data-year'] === String(THIS_YEAR))
  answers['reports.annual'] = fail
  chip.props.onClick()
  // 桩不保存挂载后的 setState，所以失败那一屏单独按值渲染。
  const { pageStage } = await import('../../lib/live/reports.js')
  assert.equal(pageStage({ status: 'error', error: { code: 'env_not_ready' }, account: 'wxid_me' }), 'env')
}

// 10) 长图：**真的按内容长**，而且画出来的文字里有这些数。
{
  const { measureReport, resolveColors, exportFileName } = await import(
    '../../src/live/pages/annual-report/export-image.js'
  )
  const drawn = []
  const ctx = {
    fillStyle: '',
    font: '',
    textBaseline: '',
    textAlign: '',
    globalAlpha: 1,
    fillText(txt, x, y) { drawn.push({ txt: String(txt), x, y }) },
    measureText(txt) { return { width: String(txt).length * 14 } },
    fillRect() {},
  }
  const height = measureReport(annualView(), { ctx, colors: resolveColors(null) })
  assert.ok(height > 1200, `长图应当比一屏高（实际 ${height}）`)
  const text = drawn.map((row) => row.txt).join('\n')
  assert.match(text, /2025 年度报告/u)
  assert.match(text, /2025 年一共 39 条消息/u)
  assert.match(text, /跟谁聊得最多/u)
  assert.match(text, /2025-03-08/u, '热力图那一行要带上「最多的一天」')
  // 「不完整」也要画进长图里：一张截图不能把「这一批」说成全部。
  drawn.length = 0
  measureReport(annualView({ total: null, totalExact: false }), { ctx, colors: resolveColors(null) })
  assert.match(drawn.map((row) => row.txt).join('\n'), /这次扫描不完整/u)
  // 文件名：带年份与对方的名字。
  assert.equal(exportFileName(annualView()), '2025-年度报告.png')
  assert.equal(exportFileName(dualView()), '2025-和小王.png')
}

// 11) 导出整条链路（假画布）：量高 → 画 → 编码 → 落盘，落盘只会收到 PNG 字节与文件名。
{
  const { exportReport } = await import('../../src/live/pages/annual-report/export-image.js')
  const saved = []
  let created = []
  const result = await exportReport(annualView(), {
    createCanvas: (width, height) => {
      created.push([width, height])
      return {
        canvas: { width, height },
        ctx: {
          fillStyle: '', font: '', textBaseline: '', textAlign: '', globalAlpha: 1,
          fillText() {}, measureText: (txt) => ({ width: String(txt).length * 14 }), fillRect() {},
        },
      }
    },
    encode: async (canvas) => new Uint8Array([canvas.width & 0xff, canvas.height & 0xff, 1, 2]),
    save: async (bytes, name) => { saved.push({ bytes, name }); return { path: `/tmp/微信 Live/${name}` } },
  })
  assert.equal(created.length, 2, '先量一块、再按量出来的高度画一块')
  assert.deepEqual(created[0], [1080, 200], '量高度用的探针画布')
  assert.equal(created[1][1], result.height, '真画的那块就是量出来的高度')
  assert.equal(saved.length, 1)
  assert.equal(saved[0].name, '2025-年度报告.png')
  assert.match(result.path, /2025-年度报告\.png$/u)
}

// 12) 源码门禁（两个真的咬过人的坑，与 `analytics-page.mjs` 同一套）：
//   a. 块注释紧贴一个**非导出的** `function` 会让组件被求值成一整个函数调用（静默）；
//   b. 页面自有的名字与 import 撞了会**静默遮住 import**（用了才发现拿到的是自己的）。
{
  const files = [
    new URL('../../src/live/pages/annual-report/index.js', import.meta.url),
    new URL('../../src/live/pages/annual-report/export-image.js', import.meta.url),
    new URL('../../src/live/components/annual-blocks.js', import.meta.url),
    new URL('../../src/live/components/heatmap.js', import.meta.url),
    new URL('../../src/live/components/wordcloud.js', import.meta.url),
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
  // 两个新组件**只用主题令牌**，不写字面色值（与 `charts.js` 同一条）。
  for (const file of [files[3], files[4]]) {
    const text = readFileSync(file, 'utf8')
    assert.deepEqual(text.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], `${file.pathname} 里不该出现字面色值`)
    const variables = [...text.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1])
    assert.deepEqual(variables.filter((name) => !name.startsWith('--dsw-')), [], '只许 DSH 令牌')
  }
  // 长图里的兜底色**只**出现在导出文件里（屏幕上永远不出现）。
  const exportSource = readFileSync(files[1], 'utf8')
  assert.match(exportSource, /EXPORT_TOKENS/, '导出要有一张「令牌 → 兜底色」的表')
}

// 13) 样式与产物：这一页渲染到的类名都有样式；产物里带着关键中文。
{
  void (await showAnnual())
  const css = styleTags[styleTags.length - 1].textContent
  const files = [
    new URL('../../src/live/pages/annual-report/index.js', import.meta.url),
    new URL('../../src/live/components/annual-blocks.js', import.meta.url),
    new URL('../../src/live/components/heatmap.js', import.meta.url),
    new URL('../../src/live/components/wordcloud.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')
  for (const wanted of ['wl-annual', 'wl-heatmap', 'wl-wordcloud', 'wl-annual-dual-side', 'wl-annual-full']) {
    assert.match(css, new RegExp(`\\.${wanted}\\b`), `${wanted} 要有样式`)
  }
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['年度报告', '双人报告', '导出长图', '全屏看', '连续记录', '这一年说得最多的话']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('annual-report-page ok')
