// UI 回归检查：把 client.js 在 jsdom 里真挂载，用真实 RPC 夹具渲染，
// 然后断言结构、尺寸、控制台错误。改界面后跑一次即可，不用开 GUI。
//
// 用法：node tests/ui-check.mjs
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir } from 'node:os'

const NM =
  process.env.DSH_PROFILE_MODULES ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', 'desktop', 'node_modules')
const require = createRequire(`${NM}/`)
const { JSDOM } = require('jsdom')

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const FIX =
  process.env.XIANYU_FIXTURES || resolve(PLUGIN, 'fixtures')

const dom = new JSDOM('<!doctype html><html data-theme="dark"><body><div id="root"></div></body></html>', {
  pretendToBeVisual: true,
  url: 'http://127.0.0.1/',
})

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

const read = (f) => JSON.parse(readFileSync(`${FIX}/${f}`, 'utf8'))
const fixtures = {
  'subjects.list': read('subjects.list.json'),
  'topics.list': read('topics.list.json'),
  report: read('report.json'),
  plan: read('plan.json'),
  'watch.list': read('watch.json'),
  health: read('health.json'),
  'ai.ask': { ok: true, data: { ok: true, answer: '示例回答', evidence: [{ metric: 'wantDensity', value: 98.12 }] } },
  'plan.export': { ok: true, data: { content: '# 方案', filename: 'a.md' } },
  'collect.run': { ok: true, data: { okCount: 3, failCount: 0, lines: [] } },
  drill: {
    ok: true,
    data: { metric: 'priceMedian', label: '价格中位', formula: 'f', why: 'w', series: [{ day: 'a', value: 1 }, { day: 'b', value: 2 }], sample: [], note: '', breakdown: [] },
  },
}

const consoleErrors = []
const origError = console.error
console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')) }

g.fetch = async (_url, init) => {
  const body = init?.body ? JSON.parse(init.body) : {}
  return { ok: true, status: 200, json: async () => fixtures[body.action] || { ok: true, data: {} } }
}

dom.window.__ModuleLoader__ = { load: (d) => { g.__def = d } }
g.__def = null

await import(pathToFileURL(`${PLUGIN}/lib/client.js`).href)
const api = g.__def.factory((name) => (name === 'react' ? React : {}))

let Panel = null
let Icon = null
api.apply({
  slots: {
    inject: (_n, fn) => fn(),
    register: (meta, comp) => {
      if (meta.name === 'main') Panel = comp
      if (meta.name === 'sidebar.panellist') Icon = comp
      return () => {}
    },
  },
})

createRoot(document.getElementById('root')).render(React.createElement(Panel, {}))
// 分析阶段默认是课题分析；本检查覆盖旧的逐词报告，先切过去
for (let i = 0; i < 60; i += 1) {
  const legacy = [...document.querySelectorAll('#root button')].find((b) => b.textContent.includes('逐词报告'))
  if (legacy) {
    legacy.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    break
  }
  await new Promise((r) => setTimeout(r, 100))
}
// 等「数据真的进来」再抓：趋势区的日期文案出现，说明 report 已落地
for (let i = 0; i < 60; i += 1) {
  const ready = document.getElementById('root').textContent.includes('12-08')
  if (ready) break
  await new Promise((r) => setTimeout(r, 100))
}
await new Promise((r) => setTimeout(r, 300))

const root = document.getElementById('root')
const errors = []
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ' — ' + extra : ''}`)
  if (!cond) errors.push(label)
}
const q = (s) => root.querySelectorAll(s).length
const h = (s) => { const el = root.querySelector(s); return el ? Math.round(el.getBoundingClientRect().height) : null }
const text = root.textContent.replace(/\s+/g, ' ').trim()

/* 结构 */
check('侧边栏图标已导出', Boolean(Icon))
check('分析阶段三个子页签', q('.xhy-tab') === 3, String(q('.xhy-tab')))
check('七个阶段', q('.xhy-stage') === 7, String(q('.xhy-stage')))
check('当前阶段是分析', ((root.querySelector('.xhy-stage.on') || {}).textContent || '').includes('分析'))
check('有新课题入口', [...root.querySelectorAll('button')].some((b) => b.textContent.includes('新课题')))
check('七张指标卡（含想要增量）', q('.xhy-card') === 7, String(q('.xhy-card')))
check('有想要增量卡', root.textContent.includes('想要增量'))
check('两栏布局（左栏 + 主区，无右栏）', getComputedStyle(root.querySelector('.xhy-body')).display === 'grid' && q('.xhy-rail') === 1 && q('.xhy-aside') === 0)
check('左栏课题 4 个', q('.xhy-topic') === 4, String(q('.xhy-topic')))
check('左栏课题显示阶段与采集日', text.includes('阶段：分析') && text.includes('已采 1 天'))
check('顶栏有商机研究标签与账号状态', text.includes('商机研究') && text.includes('个采集账号可用'))
check('课题头有决策标签与阶段导航', text.includes('未决策') && q('.xhy-head .xhy-stages') === 1)
check('样本商品表有数据', q('tbody tr') >= 10, String(q('tbody tr')))
// 「+ 手动添加」入口：有数据和空态两种分支都必须有，否则样本为空时没法手工补
check('样本区有「+ 手动添加」按钮',
  [...root.querySelectorAll('button')].some((b) => b.textContent.trim() === '+ 手动添加'))
check('监控与告警块', text.includes('监控与告警'))
check('告警铃', !!root.querySelector('[class*="bell"], [title*="告警"]') || text.includes('告警'))

/* 尺寸：jsdom 没有布局引擎（rect 恒为 0），所以这里断言 CSS 规则本身，
   真正的像素测量在浏览器里做（见报告里的浏览器实测）。 */
const cssText = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n')
check('顶栏 CSS 高 48px', cssText.includes('height:48px'))
check('Tab 选择器已提权（.xhy-tabs .xhy-tab）', cssText.includes('.xhy-tabs .xhy-tab{'))
check('Tab 上下内边距已生效', /\.xhy-tabs \.xhy-tab\{[^}]*padding:11px 13px 13px/.test(cssText))
check('左栏列宽 260px', cssText.includes('260px'))
check('指标卡间距 10px', cssText.includes('gap:10px'))
check('图标尺寸兼容 number/props', /iconSize\s*=/.test(readFileSync(`${PLUGIN}/lib/client.js`, 'utf8')))
check('课题 CSS 已注入', cssText.includes('.xhy-stages{') && cssText.includes('.xhy-ptable{'))

/* 内容 */
check('指标卡有数值', /5,818|5818/.test(text))
check('价格中位正确', text.includes('1.88'))
check('机会分显示', /机会分\s*67|67/.test(text))
check('有下钻入口', text.includes('点开明细') || q('[class*="hint"]') > 0)
check('复制入口存在', q('[class*="cp"]') > 0 || text.includes('复制'))

/* 图表配色（曾经退化成"供给线是灰的、面积是绿的"） */
const trendSvg = [...root.querySelectorAll('svg')].find((el) => el.querySelectorAll('polyline').length >= 2)
check('趋势图有两条线', Boolean(trendSvg))
if (trendSvg) {
  // jsdom 不把 SVG 呈现属性映射到 computed style，这里读属性本身
  const strokes = [...trendSvg.querySelectorAll('polyline')].map((pl) => String(pl.getAttribute('stroke') || ''))
  check('价格线是品牌色', strokes.some((s) => /brand-primary|2bc48a/i.test(s)), strokes.join(' / '))
  check('供给线是图表蓝（不能是灰/次级文字色）', strokes.some((s) => /4f8ff7/i.test(s)), strokes.join(' / '))
  const stops = [...trendSvg.querySelectorAll('stop')].map((st) => String(st.getAttribute('stop-color') || ''))
  check('供给面积是蓝渐变', stops.some((s) => /4f8ff7/i.test(s)), stops.join(' / '))
  const legend = root.querySelector('[class*="legend"]')
  if (legend) {
    const swatch = [...legend.querySelectorAll('i')].map((el) => String((el.getAttribute('style') || '')))
    check('图例第二个色块是蓝', swatch.some((s) => /4f8ff7|79,\s*143,\s*247/i.test(s)), swatch.join(' / '))
  }
}

/* 样本表：价格/想要必须有值（曾经因为后端给的是 "¥1.67" 字符串 + want=null 而全空） */
const rows = [...root.querySelectorAll('tbody tr')].filter((tr) => tr.querySelector('.xhy-want'))
check('样本行渲染', rows.length > 0, String(rows.length))
if (rows.length) {
  const wantText = rows[0].querySelector('.xhy-want b')?.textContent || ''
  check('想要列有数字（不是 —）', /\d/.test(wantText), wantText)
  const cells = [...rows[0].querySelectorAll('td')]
  const priceCell = cells.find((td) => /^¥/.test((td.textContent || '').trim()))
  check('价格列有值（¥开头）', Boolean(priceCell), priceCell ? priceCell.textContent.trim() : '无')
}

/* 复制按钮：反馈样式必须存在且在 CSS 里有定义 */
check('复制按钮反馈样式已定义', cssText.includes('.xhy-cp.is-on{') && cssText.includes('.xhy-copytxt.is-on{'))

/* 监控告警：告警条目要真的渲染（不只是规则） */
const alertsBox = root.querySelector('.xhy-watch .alerts')
check('监控区有告警列表容器', Boolean(alertsBox) || root.textContent.includes('无告警'))
if (alertsBox) check('告警条目可见', alertsBox.querySelectorAll('.alert').length > 0, String(alertsBox.querySelectorAll('.alert').length))

/* 分页与排序 */
check('样本表有分页控件', Boolean(root.querySelector('.xhy-pager')))
check('每页条数受限（<=10）', rows.length <= 10, String(rows.length))
// 表头单元格里现在是「文字 + 箭头」，取文字部分再比对
const headCells = [...root.querySelectorAll('.xhy-table thead th')]
const headTexts = headCells.map((th) => {
  const clone = th.cloneNode(true)
  clone.querySelectorAll('.sortar').forEach((n) => n.remove())
  return clone.textContent.trim()
})
const sortableHeads = headCells.filter((th) => th.classList.contains('sortable')).map((th) => {
  const clone = th.cloneNode(true)
  clone.querySelectorAll('.sortar').forEach((n) => n.remove())
  return clone.textContent.trim()
})
check('排序做在表头上（价格/想要/首次观测可点）',
  ['价格', '想要', '首次观测'].every((k) => sortableHeads.includes(k)),
  sortableHeads.join(' | '))
check('当前排序列有箭头', Boolean(root.querySelector('.xhy-table th.sortable.on .sortar')))
check('已移除独立排序工具条', !root.querySelector('.xhy-tools'))

// 浏览量：闲鱼接口不返回该字段，所以没有数据时这一列不显示
const hasViewCol = headTexts.includes('浏览量')
check('无浏览量数据时不显示该列', hasViewCol === false, String(hasViewCol))

/* 监控告警弹窗入口 */
check('监控区有展开按钮', [...root.querySelectorAll('button')].some((b) => b.textContent.trim() === '展开'))

// 新增列：划线价、标签必须存在且真有数据
check('有划线价列', headTexts.includes('划线价'))
check('有标签列', headTexts.includes('标签'))
check('有卖家列', headTexts.includes('卖家'))
check('标题已截断（不超 40 字）',
  [...root.querySelectorAll('.xhy-table .ttl')].every((el) => el.textContent.length <= 40),
  String((root.querySelector('.xhy-table .ttl') || {}).textContent?.length))

// 监控数据配色与建议动作
check('监控数值有色彩标识', cssText.includes('.xhy-mv.hot') && cssText.includes('.xhy-mv.warm') && cssText.includes('.xhy-mv.safe'))
check('告警建议动作样式已定义', cssText.includes('.xhy-adv.good') && cssText.includes('.xhy-adv.bad'))
check('有首次观测列', headTexts.includes('首次观测'))

// 关键：表头列数必须等于每行列数，否则值会整体错位（曾经差过一列）
const headerCells = [...root.querySelectorAll('.xhy-table thead tr')][0]
const headCount = headerCells ? headerCells.querySelectorAll('th').length : 0
const bodyRows = [...root.querySelectorAll('.xhy-table tbody tr')]
const badRows = bodyRows.filter((tr) => tr.querySelectorAll('td').length !== headCount)
check('表头与行单元格数一致', headCount > 0 && badRows.length === 0,
  `表头 ${headCount} 列，异常行 ${badRows.length}/${bodyRows.length}`)

/* AI 相关性筛选：jsdom 里没有真实 RPC，只断言能力已接线（样式 + 文案） */
check('相关性筛选样式已定义',
  cssText.includes('.xhy-fbar{') && cssText.includes('.xhy-fbtn.on') && cssText.includes('.xhy-dropwhy'))
check('被剔除理由样式为红色', /\.xhy-dropwhy\{[^}]*#ef4444/.test(cssText))

/* 指标必须基于「相关商品」计算，且能对照原始值 */
const wantCard = [...root.querySelectorAll('.xhy-card')].find((c) => (c.textContent || '').includes('想要密度'))
check('有想要密度指标卡', Boolean(wantCard))
if (wantCard) {
  const v = (wantCard.textContent || '').replace(/\s+/g, ' ')
  check('想要密度是合理量级（不是被噪声拉高的千级）',
    !/[1-9]\d{3,}/.test(v.replace(/[¥,]/g, '')), v.slice(0, 50))
}

/* 深度研究：样式与开关已接线（jsdom 里不真跑研究） */
check('深度研究开关样式已定义', cssText.includes('.xhy-rmbtn.on') && cssText.includes('.xhy-rbox'))
check('研究进度与报告样式已定义',
  cssText.includes('.xhy-rstep.running') && cssText.includes('.xhy-rtext') && cssText.includes('.xhy-rerr'))

/* 运行时 */
check('无 React 报错', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '))

const html = root.innerHTML
writeFileSync(`${FIX}/../rendered-panel.html`, `<!doctype html><html data-theme="dark"><head><meta charset="utf-8">
<style>:root{--dsw-alias-bg-base:#14161a;--dsw-alias-bg-layer-1:#1b1e23;--dsw-alias-bg-layer-2:#22262d;
--dsw-alias-border-l1:#2b3038;--dsw-alias-border-l2:#3a4049;--dsw-alias-label-primary:#e8eaee;
--dsw-alias-label-secondary:#9aa1ad;--dsw-alias-label-tertiary:#6b7280;--dsw-alias-brand-primary:#2bc48a;
--dsw-alias-state-success-primary:#2bc48a;--dsw-alias-state-warn-primary:#e0a13a;--dsw-alias-state-error-primary:#f0616d}
body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.55 -apple-system,"Segoe UI","PingFang SC",sans-serif}
#root{height:100vh}</style>
${[...document.querySelectorAll('style')].map((s) => `<style>${s.textContent}</style>`).join('\n')}
</head><body><div id="root">${html}</div></body></html>`, 'utf8')

console.log('\n=== 结果 ===')
if (errors.length) {
  console.log('失败:', errors.length, errors)
  process.exitCode = 1
} else {
  console.log('UI 检查全部通过；快照已写入 rendered-panel.html')
}
console.error = origError
process.exit(errors.length ? 1 : 0)
