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
const { compareSnapshots, makeDecision, reviewSummary, snapshotOf } = await import(pathToFileURL(`${PLUGIN}/lib/decisions.js`).href)
const { checkPlanText, specOf, templatePlans } = await import(pathToFileURL(`${PLUGIN}/lib/plan-forms.js`).href)
const { TOPIC_METRICS, metricLabel } = await import(pathToFileURL(`${PLUGIN}/lib/watch.js`).href)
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
// 第 3 期：决策记录 / 复盘 / 方案 / 告警用真实纯函数现算
const oldSnap = snapshotOf(analysis)
const past = { ...makeDecision({ topicId: baseTopics[0].id, verdict: 'watch', reason: '先看两轮', analysis }), snapshot: { ...oldSnap, kpis: { ...oldSnap.kpis, sellers: 1 } } }
const nowSnap = snapshotOf(analysis)
const reviewRows = compareSnapshots(past.snapshot, nowSnap)
const svcPlans = templatePlans({ name: '微信小程序代上架', form: 'service', price: { entry: 89, main: 95 } })
svcPlans[1] = { ...svcPlans[1], desc: '包过！拍下就行。' }
const planData = {
  topicId: baseTopics[0].id,
  mode: 'template',
  note: '没有可用的 AI 模型（模板生成，只写确定的事）',
  form: 'service',
  formLabel: '代办服务',
  must: specOf('service').must.map((m) => m.label),
  slots: specOf('service').slots,
  plans: svcPlans.map((p) => ({ ...p, check: checkPlanText(`${p.title}\n${p.desc}`, 'service') })),
  samples: [{ itemId: '1', title: '微信小程序代上架', price: 99, want: 35, hasDetail: true, len: 320 }],
  price: { entry: 89, main: 95, reason: '主推价取 P25 到中位之间', p25: 80, p50: 99, p75: 150 },
  generatedAt: '2026-12-18T10:00:00.000Z',
}
const fixtures = {
  'topics.classifyDelivery': { ok: true, data: { mode: 'ai', classified: 1, note: '' } },
  'topics.decisions': { ok: true, data: { items: [past] } },
  'topics.draft': { ok: true, data: { mode: 'ai', draft: { suggest: 'go', summary: '需求在，竞争不算挤，可以做', bullets: ['想要合计 61', '价格中位 149 元，能赚 88 元'], gaps: ['没有退款率'] }, unverified: ['88'], facts: [] } },
  'topics.decide': { ok: true, data: { decision: { ...past, id: 'd-new', verdict: 'go', reason: '需求稳' }, topic: { ...baseTopics[0], stage: 'plan', cadence: 'daily', decision: { id: 'd-new', verdict: 'go', reason: '需求稳', at: past.at, score: past.score } } } },
  'topics.plan': { ok: true, data: planData },
  'topics.planExport': { ok: true, data: { content: '# 方案', filename: 'a.md' } },
  plan: { ok: true, data: { titles: ['旧标题'], desc: '旧方案介绍', price: { entry: 9.9, main: 19.9 }, compliance: {}, media: [], evidence: [] } },
  'topics.watches': { ok: true, data: {
    rules: [{ id: 'w1', topicId: baseTopics[0].id, metric: 'sellers', op: '>=', threshold: 30, level: 'warn', channels: ['panel', 'im'] }],
    alerts: [{ id: 'a1', topicId: baseTopics[0].id, title: '课题｜卖家数 31 >= 30', firedAt: '2026-12-18T09:00:00.000Z' }],
    legacyRules: 1,
    metrics: TOPIC_METRICS.map((key) => ({ key, label: metricLabel(key), value: key === 'sellers' ? 2 : null })),
    cadence: 'every3d',
    nextDueAt: Date.parse('2026-12-19T09:10:00'),
  } },
  'topics.review': { ok: true, data: {
    decision: past,
    history: [past],
    now: nowSnap,
    rows: reviewRows,
    summary: reviewSummary(reviewRows, 'watch'),
    cadence: 'every3d',
    nextDueAt: Date.parse('2026-12-19T09:10:00'),
    watchTargets: [{ type: 'seller', subjectId: 's1', name: '码上上架', wantTotal: 120, priceMedian: 99, day: '2026-12-18' }],
  } },
  'watch.upsert': { ok: true, data: { watch: { id: 'w2' } } },
  'watch.list': { ok: true, data: {
    rules: [{ id: 'w1', topicId: baseTopics[0].id, metric: 'sellers', op: '>=', threshold: 30, level: 'warn', channels: ['panel', 'im'] }],
    alerts: [{
      id: 'old1', subjectId: 's1', subjectName: '码上上架', level: 'warn', channels: ['panel'],
      title: '码上上架｜想要密度 98.12 >= 90', detail: '旧告警',
      firedAt: '2026-12-09T07:01:23.329Z', readAt: '2026-12-09T08:44:06.629Z',
    }, {
      id: 'a1', topicId: baseTopics[0].id, watchId: 'w1', level: 'warn', channels: ['panel', 'im'],
      title: '微信小程序、APP、网站代发布｜卖家数 37 >= 30', detail: '最新 2026-12-19；直接竞品 41 条',
      firedAt: '2026-12-18T15:51:55.900Z', readAt: null,
    }],
  } },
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
const bodies = []
const deliveryBodies = []
let deliveryMode = 'ok'
const errors = []
const origError = console.error
console.error = (...a) => errors.push(a.map(String).join(' '))
let created = false
g.fetch = async (url, init) => {
  const body = init?.body ? JSON.parse(init.body) : {}
  if (String(url).includes('/api/xianyu-delivery/rpc')) {
    deliveryBodies.push(body)
    if (deliveryMode === 'missing') {
      return { ok: false, status: 404, json: async () => { throw new Error('not json') } }
    }
    if (deliveryMode === 'noaccount') {
      return { ok: true, status: 200, json: async () => ({ ok: false, error: '缺少账号' }) }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { ok: true, id: 12, status: 'draft' } }) }
  }
  calls.push(body.action)
  bodies.push(body)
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
  if (body.action === 'topics.watchAdd') {
    const list = fixtures['topics.review'].data.watchTargets
    const subjectId = body.type === 'seller' ? `seller-${body.value}` : `item-${String(body.value).replace(/\D/g, '').slice(-12)}`
    let target = list.find((t) => t.subjectId === subjectId)
    if (!target) {
      target = { type: body.type, subjectId, name: body.type === 'seller' ? body.value : '商品 3003', wantTotal: 26, priceMedian: 199, day: '2026-12-18' }
      list.push(target)
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { ok: true, target, topic: {} } }) }
  }
  if (body.action === 'topics.watchRemove') {
    fixtures['topics.review'].data.watchTargets = fixtures['topics.review'].data.watchTargets.filter((t) => t.subjectId !== body.subjectId)
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { ok: true, removed: body.subjectId, droppedSubject: true, topic: {} } }) }
  }
  if (body.action === 'topics.migrateWatches') {
    const data = fixtures['topics.watches'].data
    if (!data.rules.some((r) => r.id === 'w-mig')) {
      data.rules.push({ id: 'w-mig', topicId: baseTopics[0].id, metric: 'priceMedian', op: '>=', threshold: 60, level: 'warn', channels: ['panel'] })
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        data: {
          ok: true,
          added: 1,
          removed: 1,
          skipped: [{ id: 'w-old', metric: 'supply', label: '供给量', reason: '课题口径没有对应指标' }],
          ...data,
        },
      }),
    }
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
await click(btn('加入盯梢'))
await wait(150)
const watchSellerBody = bodies.find((b) => b.action === 'topics.watchAdd')
check('卖家抽屉可加入盯梢', Boolean(watchSellerBody) && watchSellerBody.type === 'seller' && watchSellerBody.value === '码上上架' && root.textContent.includes('已加入盯梢'))
document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
await wait(150)
check('Esc 关闭抽屉', !root.querySelector('.xhy-drawer'))
await click(btn('逐词报告'))
check('可切回逐词报告（旧）', root.querySelectorAll('.xhy-tab').length === 3)
await click(btn('课题分析'))
await wait(200)
await click(btn('AI 归类交付方式'))
await wait(200)
check('分析页 AI 归类交付方式：调 RPC 并提示结果', calls.includes('topics.classifyDelivery') && root.textContent.includes('已归类 1 个卖家'))

/* 第 3 期：决策 */
/** 受控输入框赋值（React 需要走原型上的 setter 才能收到 onChange） */
const typeInto = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}
await stage('决策')
await wait(200)
check('决策页：机会分卡 + 三个决策按钮', root.querySelectorAll('.xhy-verdict button').length === 3 && root.textContent.includes('待校准'))
check('决策历史列出既有记录', root.textContent.includes('先看两轮') && root.textContent.includes('当前'))
await click(btn('生成草稿'))
check('草稿显示 AI 建议、缺口与可疑数字', root.textContent.includes('AI 建议：做') && root.textContent.includes('数据缺口：没有退款率') && root.textContent.includes('可能是模型编的，留档前核对：88'))
check('草稿的建议预选到「做」', Boolean(root.querySelector('.xhy-verdict button.go.on')))
check('没写理由不能保存', btn('保存决策').disabled === true)
typeInto(root.querySelector('textarea.xhy-ptextarea'), '需求稳，头部不垄断')
await wait(100)
await click(btn('保存决策'))
await wait(300)
const decideBody = bodies.find((b) => b.action === 'topics.decide')
check('保存决策带决策、理由与草稿', decideBody && decideBody.verdict === 'go' && decideBody.reason === '需求稳，头部不垄断' && decideBody.draft.startsWith('需求在'))
check('保存后跳到方案阶段', ((root.querySelector('.xhy-stage.on') || {}).textContent || '').includes('方案'))

/* 第 3 期：方案 */
await wait(200)
check('方案页三套方案卡', root.querySelectorAll('.xhy-plan').length === 3)
check('方案页按服务形态：必答项与素材槽位', root.textContent.includes('商品形态：代办服务') && root.textContent.includes('✓ 买家需提供什么') && root.textContent.includes('服务流程图'))
check('模板生成时如实提示', root.textContent.includes('模板生成，只写确定的事'))
await click(root.querySelectorAll('.xhy-plan')[1])
check('选方案 B 显示缺项与「包过」风险', root.textContent.includes('✗ 服务流程') && root.textContent.includes('⚠ 承诺结果'))
check('有缺项或风险时提示建草稿前核对', root.textContent.includes('当前方案有必答项缺项或风险用语'))
await click(btn('交给发布插件建草稿'))
await wait(200)
const handoffBody = deliveryBodies.find((b) => b.op === 'draftSave')
check('课题方案直接交给发布插件建草稿', Boolean(handoffBody) && handoffBody.fields.title === svcPlans[1].title && handoffBody.fields.desc === svcPlans[1].desc && Array.isArray(handoffBody.fields.images) && handoffBody.fields.images.length === 0 && handoffBody.fields.price === 95 && handoffBody.fields.original_price === 150 && handoffBody.fields.delivery === '无需邮寄' && handoffBody.fields.post_price === 0)
check('建草稿成功提示草稿号且说明不自动发布', root.textContent.includes('方案 B 已建成发布插件草稿 #12') && root.textContent.includes('这里不会自动发布'))
deliveryMode = 'missing'
await click(btn('交给发布插件建草稿'))
await wait(150)
check('发布插件未安装时提示安装并给出兜底', root.textContent.includes('请先安装并启用「闲鱼自动发货」') && root.textContent.includes('手动新建草稿'))
deliveryMode = 'noaccount'
await click(btn('交给发布插件建草稿'))
await wait(150)
check('发布插件未登录账号时提示扫码登录', root.textContent.includes('请先在「闲鱼自动发货」里扫码登录'))
deliveryMode = 'ok'
await click(btn('复制方案 B'))
check('复制方案走 topics.planExport', bodies.some((b) => b.action === 'topics.planExport' && b.key === 'B'))
await click(btn('重新生成'))
check('重新生成带 refresh', bodies.some((b) => b.action === 'topics.plan' && b.refresh === true))
const sampleRow = [...root.querySelectorAll('.xhy-ptable tr.click')].find((tr) => tr.textContent.includes('详情 320 字'))
check('参考样本行可键盘聚焦', Boolean(sampleRow) && sampleRow.getAttribute('tabindex') === '0')
if (sampleRow) {
  await click(sampleRow)
  check('参考样本点开商品详情', Boolean(root.querySelector('.xhy-drawer[aria-label="商品详情"]')))
  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
}
await click(btn('逐词方案（旧）'))
await wait(100)
check('可切回逐词方案（旧）', !root.querySelector('.xhy-plan'))
check('逐词方案（旧）会拉旧 plan', bodies.some((b) => b.action === 'plan'))
const legacyBefore = deliveryBodies.length
await click(btn('交给发货插件建草稿'))
await wait(150)
const legacyHandoff = deliveryBodies[legacyBefore]
check('逐词方案（旧）交接同样调发布插件草稿接口', Boolean(legacyHandoff) && legacyHandoff.op === 'draftSave' && legacyHandoff.fields.title === '旧标题' && legacyHandoff.fields.desc === '旧方案介绍')
await click(btn('课题方案'))

/* 第 3 期：跟踪 */
await stage('跟踪')
await wait(250)
const cadenceBtns = [...root.querySelectorAll('[aria-label="复采频率"] button')]
check('跟踪页：复采频率三档 + 下次复采', cadenceBtns.map((b) => b.textContent).join('|') === '每天|每 3 天|停采' && root.textContent.includes('下次复采'))
check('课题告警规则显示当前值与推送说明', root.textContent.includes('卖家数 >= 30') && root.textContent.includes('当前 2') && root.textContent.includes('推送：面板红点 + IM'))
check('跟踪页提示还有逐词规则', root.textContent.includes('另有 1 条逐词规则'))
await click(btn('迁成课题规则'))
await wait(250)
check('逐词规则可迁成课题规则', bodies.some((b) => b.action === 'topics.migrateWatches' && b.id === baseTopics[0].id))
check('迁移结果说明新建与跳过', root.textContent.includes('已迁移 1 条逐词规则（新建 1 条课题规则）') && root.textContent.includes('跳过 1 条（供给量：课题口径没有对应指标）'))
check('迁移后的课题规则出现在列表', root.textContent.includes('价格中位 >= 60'))
check('盯梢对象列出卖家', root.textContent.includes('码上上架') && root.textContent.includes('想要 120'))
await click(btn('+ 盯梢'))
const sellerPick = root.querySelector('select[aria-label="盯梢卖家"]')
check('盯梢表单：卖家下拉来自分析页卖家', Boolean(sellerPick) && [...sellerPick.options].some((o) => o.value === '安卓上架工作室'))
if (sellerPick) {
  sellerPick.value = '安卓上架工作室'
  sellerPick.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  await wait(100)
  await click(btn('加入'))
  await wait(200)
  const addBody = bodies.find((b) => b.action === 'topics.watchAdd' && b.value === '安卓上架工作室')
  check('跟踪页可新增盯梢卖家并刷新', Boolean(addBody) && addBody.type === 'seller' && addBody.id === baseTopics[0].id && root.textContent.includes('安卓上架工作室'))
  const targetRow = [...root.querySelectorAll('.xhy-pcard .xhy-row')].find((r) => r.textContent.includes('安卓上架工作室'))
  const delBtn = targetRow ? [...targetRow.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除') : null
  check('盯梢对象行有删除按钮', Boolean(delBtn))
  if (delBtn) {
    await click(delBtn)
    await wait(200)
    const rmBody = bodies.find((b) => b.action === 'topics.watchRemove')
    check('跟踪页可删除盯梢对象', Boolean(rmBody) && rmBody.subjectId === 'seller-安卓上架工作室' && !root.textContent.includes('安卓上架工作室'))
  }
}
await click(btn('+ 盯梢'))
const typePick = root.querySelector('select[aria-label="盯梢类型"]')
if (typePick) {
  typePick.value = 'item'
  typePick.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  await wait(100)
  const itemInput = root.querySelector('input[aria-label="商品链接或 ID"]')
  check('盯梢表单切到商品有链接输入', Boolean(itemInput))
  if (itemInput) {
    typeInto(itemInput, 'https://www.goofish.com/item?id=1029631392052')
    await wait(100)
    await click(btn('加入'))
    await wait(200)
    const itemAdd = bodies.find((b) => b.action === 'topics.watchAdd' && b.type === 'item')
    check('跟踪页可新增盯梢商品', Boolean(itemAdd) && itemAdd.value.includes('1029631392052') && root.textContent.includes('商品 3003'))
    const itemRow = [...root.querySelectorAll('.xhy-pcard .xhy-row')].find((r) => r.textContent.includes('商品 3003'))
    const itemDel = itemRow ? [...itemRow.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除') : null
    if (itemDel) await click(itemDel)
    await wait(200)
    check('删掉盯梢商品后列表移除', !root.textContent.includes('商品 3003'))
  }
}
await click(btn('+ 规则'))
typeInto(root.querySelector('.xhy-ruleform input[type=text]'), '0.5')
await wait(100)
await click(btn('保存规则'))
const ruleBody = bodies.find((b) => b.action === 'watch.upsert')
check('新建课题规则带 topicId 与 IM 通道', ruleBody && ruleBody.watch.topicId === baseTopics[0].id && ruleBody.watch.threshold === '0.5' && ruleBody.watch.channels.includes('im'))
check('复盘表：决策时 vs 现在 + 当时的理由', root.textContent.includes('复盘：决策当时 vs 现在') && root.textContent.includes('当时的理由') && root.textContent.includes('先看两轮'))
check('复盘行卖家数变多标红', Boolean([...root.querySelectorAll('.xhy-diff.worse')].length))
const reviewRow = [...root.querySelectorAll('.xhy-ptable tr.click')].find((tr) => tr.textContent.includes('卖家数'))
check('复盘行可点', Boolean(reviewRow))
if (reviewRow) {
  await click(reviewRow)
  check('复盘行点开指标口径抽屉', Boolean(root.querySelector('.xhy-drawer')) && root.textContent.includes('直接竞品按卖家昵称去重'))
  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
}
await click(root.querySelector('[aria-label="复采频率"] button'))
check('改复采频率走 topics.update', bodies.some((b) => b.action === 'topics.update' && b.cadence === 'daily'))
await click(btn('逐词监控（旧）'))
check('可切回逐词监控（旧）', root.textContent.includes('监控'))
await click(btn('课题跟踪'))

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

/* 顶栏告警铃：未读红点 + 课题告警跳跟踪 */
const bell = root.querySelector('[data-bell]')
check('顶栏告警铃显示未读数', Boolean(bell) && (bell.querySelector('.n') || {}).textContent === '1')
await click(bell)
check('告警弹窗列出课题告警并可看课题', Boolean(root.querySelector('.xhy-pop')) && root.textContent.includes('卖家数 37 >= 30') && Boolean(btn('看课题')))
check('告警弹窗按时间倒序，新告警排前面', ((root.querySelector('.xhy-pop .xhy-alert b') || {}).textContent || '').includes('卖家数 37 >= 30'))
await click(btn('看课题'))
check('点告警跳到课题跟踪阶段', ((root.querySelector('.xhy-stage.on') || {}).textContent || '').includes('跟踪') && root.textContent.includes('课题跟踪'))
check('无 React 报错', errors.length === 0)

console.error = origError
console.log(out.join('\n'))
if (errors.length) console.log(errors.slice(0, 3).join('\n'))
process.exit(process.exitCode || 0)
