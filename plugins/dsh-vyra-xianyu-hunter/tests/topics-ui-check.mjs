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
