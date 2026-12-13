/** 在 jsdom 里真实挂载 React，点击表头验证排序真的会重排。 */
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { readFileSync } from 'node:fs'

const NM =
  process.env.DSH_PROFILE_MODULES ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', 'desktop', 'node_modules')
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const FIX =
  process.env.XIANYU_FIXTURES || resolve(PLUGIN, 'fixtures')

const require = createRequire(`${NM}/`)
const { JSDOM } = require('jsdom')

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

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
g.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }

const React = require('react')
const { createRoot } = require('react-dom/client')

const read = (f) => JSON.parse(readFileSync(`${FIX}/${f}`, 'utf8'))
const fixtures = {
  'subjects.list': read('subjects.list.json'),
  report: read('report.json'),
  plan: read('plan.json'),
  'watch.list': read('watch.json'),
  health: read('health.json'),
  'items.filter': { ok: true, data: { mode: 'cache', stats: { total: 30, relevant: 30, dropped: 0 }, items: [] } },
}

g.fetch = async (_url, init) => {
  const body = init?.body ? JSON.parse(init.body) : {}
  const data = fixtures[body.action] || { ok: true, data: {} }
  return { ok: true, json: async () => data }
}

const store = new Map()
g.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}
Object.defineProperty(g.window, 'localStorage', { value: g.localStorage, configurable: true })

// 加载 client bundle：走它自己的 __ModuleLoader__ 协议
console.error = () => {}
dom.window.__ModuleLoader__ = { load: (d) => { g.__def = d } }
g.__def = null

await import(`file:///${PLUGIN.replace(/\\/g, '/')}/lib/client.js`.replace(/^file:\/\/\/+/, 'file:///'))
const api = g.__def.factory((name) => (name === 'react' ? React : {}))

let PanelComp = null
api.apply({
  slots: {
    inject: (_n, fn) => fn(),
    register: (meta, comp) => {
      if (meta.name === 'main') PanelComp = comp
      return () => {}
    },
  },
})
check('拿到 Panel 组件', Boolean(PanelComp))

if (PanelComp) {
  const root = createRoot(dom.window.document.getElementById('root'))
  root.render(React.createElement(PanelComp, {}))
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  await sleep(900)

  const doc = dom.window.document
  const ths = [...doc.querySelectorAll('.xhy-table thead th.sortable')]
  check('表头有可排序列', ths.length >= 3, `${ths.length} 个`)

  const nameOf = (th) => {
    const c = th.cloneNode(true)
    c.querySelectorAll('.sortar').forEach((n) => n.remove())
    return c.textContent.trim()
  }
  const activeName = () => {
    const t = doc.querySelector('.xhy-table thead th.sortable.on')
    return t ? nameOf(t) : '(无)'
  }
  const colValues = (idx) =>
    [...doc.querySelectorAll('.xhy-table tbody tr')].map((tr) => {
      const td = tr.querySelectorAll('td')[idx]
      return td ? td.textContent.trim() : ''
    })
  const nums = (idx) => colValues(idx).map((t) => parseFloat(t.replace(/[¥,]/g, '')) || 0)

  console.log('  初始排序列:', activeName())

  const priceTh = ths.find((t) => nameOf(t) === '价格')
  check('找到价格表头', Boolean(priceTh))

  if (priceTh) {
    priceTh.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await sleep(350)
    check('点击后价格成为排序列', activeName() === '价格', activeName())
    const d1 = nums(2)
    check('价格降序', d1.every((v, i) => i === 0 || d1[i - 1] >= v), d1.slice(0, 6).join(', '))

    priceTh.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await sleep(350)
    const d2 = nums(2)
    check('再点切换升序', d2.every((v, i) => i === 0 || d2[i - 1] <= v), d2.slice(0, 6).join(', '))
    check('箭头随方向变化',
      (doc.querySelector('.xhy-table thead th.sortable.on .sortar')?.textContent || '') === '↑',
      doc.querySelector('.xhy-table thead th.sortable.on .sortar')?.textContent || '')
  }

  // 想要列
  const wantTh = ths.find((t) => nameOf(t) === '想要')
  if (wantTh) {
    wantTh.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await sleep(350)
    check('点击想要表头生效', activeName() === '想要', activeName())
    const w = nums(4)
    check('想要列降序', w.every((v, i) => i === 0 || w[i - 1] >= v), w.slice(0, 6).join(', '))
  }
}

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
