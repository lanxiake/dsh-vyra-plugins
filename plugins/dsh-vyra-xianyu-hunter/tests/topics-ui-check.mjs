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

const { buildTopicAnalysis } = await import(pathToFileURL(`${PLUGIN}/lib/analysis.js`).href)
const read = (f) => JSON.parse(readFileSync(`${PLUGIN}/fixtures/${f}`, 'utf8'))
const intent = { need: '微信小程序、APP、网站代发布', core: '代发布', coreSynonyms: ['代上架'], objects: ['微信小程序', 'APP', '网站'], form: 'service', mustHave: 'x', alternatives: [], exclude: [], buyer: '', source: 'rule' }
const items = [
  { itemId: '1', title: '微信小程序代上架', price: 99, want: 35, keywords: ['小红书下载'], class: 'direct', reason: '同时命中', judgeMode: 'rule' },
  { itemId: '2', title: '上架教程', price: 9.9, want: 12, keywords: ['小红书下载'], class: 'alternative', reason: '替代形态', judgeMode: 'rule' },
  { itemId: '9', title: '旧详情商品', price: 49, want: 8, keywords: ['小红书下载'], class: 'direct', reason: '同时命中', judgeMode: 'rule', detailFetched: true, description: '旧版详情正文' },
]
const topicsList = read('topics.list.json')
const baseTopics = topicsList.data.topics
const createdTopic = {
  ...baseTopics[0],
  id: 'topic-new',
  need: '微信小程序、APP、网站代发布',
  intent,
  stage: 'collect',
  status: 'researching',
  keywords: [{ word: '微信小程序代发布', role: 'core', reason: '', enabled: true, subjectId: 'kw-new', latestDay: null, sampled: null }],
  latestDay: null,
  counts: { direct: 0, alternative: 0, irrelevant: 0, unjudged: 0 },
  stats: { byAi: 0, byRule: 0, manual: 0 },
  detailCount: 0,
  days: 0,
  score: null,
  migratedFrom: '',
}
// 分析页数据用真实的 buildTopicAnalysis 现算，保证前端读的字段与后端一致
const detailOf = (browse, want, publishedAt, extra = {}) => ({ itemId: '', browse, want, publishedAt, sold: '20+', soldNum: 20, rating: '100%', sellerItemCount: 38, sellerSoldTotal: 1112, sellerRegisterAt: '2020-03-26', sellerGood: 494, sellerBad: 8, fetchedAt: '2026-12-18T09:00:00', ...extra })
const anaItems = [
  { itemId: '1', title: '微信小程序代上架【审核不过不收费】', price: 99, want: 35, seller: '码上上架', keywords: ['微信小程序代发布'], class: 'direct', detail: detailOf(700, 35, '2026-11-20T10:00:00') },
  { itemId: '3', title: 'APP应用商店代上架 华为小米vivo', price: 199, want: 26, seller: '安卓上架工作室', keywords: ['微信小程序代发布'], class: 'direct', detail: detailOf(520, 26, '2026-12-10T10:00:00', { sellerItemCount: 412 }) },
  { itemId: '2', title: '上架教程', price: 9.9, want: 12, seller: '教程铺', keywords: ['微信小程序代发布'], class: 'alternative', detail: null },
]
const analysis = buildTopicAnalysis({
  items: anaItems,
  keywords: [{ word: '微信小程序代发布', role: 'core' }],
  history: new Map([['1', [{ day: '2026-12-17', want: 20 }, { day: '2026-12-18', want: 35 }]]]),
  days: [],
  now: Date.parse('2026-12-18T12:00:00'),
})
const doneJob = {
  id: 'job-1', topicId: 'topic-new', status: 'ok', phase: 'done',
  search: { okCount: 1, failCount: 0, results: [] },
  judge: { mode: 'rule', counts: { direct: 1, alternative: 1, irrelevant: 0 } },
  detail: { round: 'first', planned: 2, fresh: 0, recheck: 0, fetched: 2, failed: 0, failedIds: [], error: null },
  lines: [], error: null,
}
const fixtures = {
  'subjects.list': read('subjects.list.json'),
  'topics.list': topicsList,
  report: read('report.json'),
  health: read('health.json'),
  'topics.items': { ok: true, data: { mode: 'rule', items, counts: { direct: 1, alternative: 1, irrelevant: 0 }, stats: { byAi: 0, byRule: 2, manual: 0 } } },
  'topics.understand': { ok: true, data: { mode: 'rule', intent, keywords: [{ word: '微信小程序代发布', role: 'core', reason: '', enabled: true, probe: { ok: true, count: 30, supply: 2140, note: '' } }] } },
  'topics.create': { ok: true, data: { topic: createdTopic } },
  'topics.collect': { ok: true, data: { job: { ...doneJob, status: 'running', phase: 'search', search: null, judge: null, detail: null } } },
  'topics.analysis': { ok: true, data: { topicId: 'x', unjudged: 0, ...analysis } },
  'topics.fetchDetail': { ok: true, data: { item: { ...items[0], detail: detailOf(700, 35, '2026-11-20T10:00:00'), detailFetched: true, conv: 0.05, ageDays: 28, dailyWant: 1.3 }, history: [], judge: { class: 'direct', reason: '同时命中', mode: 'rule', auto: null } } },
}
const calls = []
const errors = []
const origError = console.error
console.error = (...a) => errors.push(a.map(String).join(' '))
let created = false
g.fetch = async (_u, init) => {
  const body = init?.body ? JSON.parse(init.body) : {}
  calls.push(body.action)
  if (body.action === 'topics.create') {
    created = true
    return { ok: true, status: 200, json: async () => fixtures['topics.create'] }
  }
  if (body.action === 'topics.collectStatus') {
    // 新课题首次恢复故意晚 500ms 返回空：不能覆盖刚点「立即复采」拿到的任务
    if (!body.jobId && body.id === 'topic-new') {
      await new Promise((r) => setTimeout(r, 500))
      return { ok: true, status: 200, json: async () => ({ ok: true, data: { job: null } }) }
    }
    // 进页面按课题恢复：没有任务；按 jobId 轮询：已完成
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { job: body.jobId ? doneJob : null } }) }
  }
  if (body.action === 'topics.item') {
    const item = items.find((x) => x.itemId === String(body.itemId)) || items[0]
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        data: {
          item,
          history: [{ day: '2026-12-17', keyword: 'a', want: 20, price: 99, rank: 1 }, { day: '2026-12-18', keyword: 'a', want: 35, price: 99, rank: 2 }],
          judge: { class: item.class, reason: '同时命中', mode: 'rule', auto: null },
        },
      }),
    }
  }
  if (body.action === 'topics.list' && created) {
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { topics: [createdTopic, ...baseTopics] } }) }
  }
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
const stage = (label) => click([...root.querySelectorAll('.xhy-stage')].find((b) => b.textContent.includes(label)))
const out = []
const check = (label, ok) => { out.push(`${ok ? '✓' : '✗'} ${label}`); if (!ok) process.exitCode = 1 }

await wait(800)
check('课题头显示需求与机会分', root.textContent.includes('机会分 67') && root.textContent.includes('首轮，趋势待积累'))
await stage('筛选')
check('筛选页有三分类页签', root.querySelectorAll('.xhy-pseg button').length >= 3)
check('筛选页列出直接竞品', root.textContent.includes('微信小程序代上架'))
const firstRow = root.querySelector('.xhy-ptable tr.click')
check('筛选表行可键盘聚焦', Boolean(firstRow) && firstRow.getAttribute('tabindex') === '0')
await click(firstRow)
check('详情抽屉打开且有想要历史', root.textContent.includes('想要数变化') && root.querySelectorAll('.xhy-drawer .xhy-ptable tbody tr').length === 2)
check('未抓详情时显示「抓取详情」按钮', Boolean(btn('抓取详情')) && root.textContent.includes('未抓详情'))
await click(btn('抓取详情'))
await wait(200)
const kv = root.querySelector('.xhy-drawer .xhy-kv4').textContent
check('抓取详情后显示浏览量 / 转化率 / 上架天数 / 服务已售', calls.includes('topics.fetchDetail') && kv.includes('700') && kv.includes('5.0%') && kv.includes('28 天') && kv.includes('20+'))
check('卖家卡显示卖家档案', root.querySelector('.xhy-drawer .xhy-seller').textContent.includes('累计卖出 1,112'))
await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
check('详情抽屉可关闭', !root.querySelector('.xhy-drawer[aria-label="商品详情"]'))
const legacyRow = [...root.querySelectorAll('.xhy-ptable tr.click')].find((tr) => tr.textContent.includes('旧详情商品'))
check('旧详情商品行可点击', Boolean(legacyRow))
if (legacyRow) {
  await click(legacyRow)
  check('旧版详情显示「旧详情（仅正文）」与「补齐详情」', root.textContent.includes('旧详情（仅正文）') && Boolean(btn('补齐详情')))
  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
}
await stage('分析')
await wait(200)
check('分析页 10 张指标卡', root.querySelectorAll('.xhy-pkpi').length === 10, String(root.querySelectorAll('.xhy-pkpi').length))
check('分析页有机会分与待校准标签', root.textContent.includes(`机会分 ${analysis.score.score}`) && root.textContent.includes('待校准'))
check('分析页有头部卖家卡', root.querySelectorAll('.xhy-seller.click').length === 2)
const priceCard = [...root.querySelectorAll('.xhy-pcard')].find((c) => c.textContent.includes('价格带'))
const priceBtn = priceCard ? [...priceCard.querySelectorAll('.xhy-phist button')].find((b) => !b.disabled) : null
check('价格带标签带 ¥', Boolean(priceBtn) && priceBtn.textContent.includes('¥'))
if (priceBtn) {
  await click(priceBtn)
  check('价格带抽屉标题带 ¥', Boolean(root.querySelector('.xhy-drawer[aria-label^="价格 ¥"]')))
  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
}
const clickableRow = [...root.querySelectorAll('.xhy-ptable tr.click')].find((tr) => tr.getAttribute('tabindex') === '0')
check('可点击表格行可键盘聚焦', Boolean(clickableRow))
if (clickableRow) {
  clickableRow.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await wait(150)
  check('键盘 Enter 打开分析抽屉', Boolean(root.querySelector('.xhy-drawer')))
  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
}
await click(root.querySelector('.xhy-pkpi'))
check('点指标卡打开口径抽屉', root.textContent.includes('口径') && root.textContent.includes('直接竞品「N人想要」求和'))
const drawerItemRow = root.querySelector('.xhy-drawer .xhy-ptable tr.click')
check('抽屉商品行可键盘聚焦', Boolean(drawerItemRow) && drawerItemRow.getAttribute('tabindex') === '0')
await click(drawerItemRow)
check('抽屉里的商品可点进商品详情并能返回', root.querySelector('.xhy-drawer[aria-label="商品详情"]') && Boolean(btn('← 返回')))
await click(btn('← 返回'))
check('返回到口径抽屉', root.textContent.includes('直接竞品「N人想要」求和'))
await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
const sellerCard = root.querySelector('.xhy-seller.click')
check('卖家卡支持键盘操作', Boolean(sellerCard) && sellerCard.getAttribute('role') === 'button' && sellerCard.getAttribute('tabindex') === '0')
if (sellerCard) {
  sellerCard.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await wait(150)
} else {
  await click(sellerCard)
}
check('点卖家卡打开卖家抽屉', Boolean(root.querySelector('.xhy-drawer[aria-label="码上上架"]')) && root.textContent.includes('本课题里的商品'))
document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
await wait(150)
check('Esc 关闭抽屉', !root.querySelector('.xhy-drawer'))
await click(btn('逐词报告'))
check('可切回逐词报告（旧）', root.querySelectorAll('.xhy-tab').length === 3)
await click(btn('课题分析'))
await stage('立题')
await click(btn('编辑'))
check('立题页显示意图编辑器', root.querySelectorAll('.xhy-pfield').length >= 7 && root.querySelectorAll('.xhy-pfield input').length >= 3)
await stage('采集')
check('采集页有立即复采按钮', Boolean(btn('立即复采')))
check('采集页显示三步分开跑', root.textContent.includes('搜索 → 判定 → 详情，三步分开跑'))
check('切阶段会记住（topics.update）', calls.includes('topics.update'))
await click(btn('新课题'))
const input = root.querySelector('.xhy-modal textarea')
Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, '微信小程序、APP、网站代发布')
input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
await wait(100)
await click(btn('理解需求'))
await wait(300)
check('弹窗进入确认页（规则解析提示 + 搜索词预检）', root.textContent.includes('规则解析') && root.textContent.includes('有货 · 30 条'))
check('确认页可编辑意图与搜索词', root.querySelectorAll('.xhy-modal .xhy-pfield').length >= 7 && root.querySelectorAll('.xhy-modal .xhy-ptable input').length >= 2)
await click(btn('建立课题并开始采集'))
await wait(700)
check('建立课题会关弹窗并自动开始首轮采集', calls.includes('topics.create') && calls.includes('topics.collect') && !root.querySelector('.xhy-modal'))
check('采集任务运行中显示「采集中…」', Boolean(btn('采集中…')))
await wait(1800)
check('轮询到任务结束并显示结果', calls.includes('topics.collectStatus') && root.textContent.includes('完成：成功 1 个词') && root.textContent.includes('详情抓到 2 / 2 条'))
check('无 React 报错', errors.length === 0)

console.error = origError
console.log(out.join('\n'))
if (errors.length) console.log(errors.slice(0, 3).join('\n'))
process.exit(process.exitCode || 0)
