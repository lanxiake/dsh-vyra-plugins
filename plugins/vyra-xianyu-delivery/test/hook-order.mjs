// 模拟连续多次渲染：每次渲染记录 hook 调用序列，序列变化就说明会触发 React #300。
// #300 的含义是「本次渲染的 hook 数量比上次少」——通常来自条件分支里的 hook。
import fs from 'node:fs'

globalThis.window = { __ModuleLoader__: { load(def) { globalThis.__def = def } } }
await import('../client.js')
const def = globalThis.__def

const hookTrace = []
let currentTrace = []
let stateIdx = 0
const overrides = {}
let forceRerender = null

function createElement(type, props, ...children) {
  const merged = { ...(props || {}) }
  if (children.length) merged.children = children.length === 1 ? children[0] : children
  if (typeof type === 'function') {
    const saved = currentTrace
    currentTrace = []
    try {
      return type(merged)
    } finally {
      hookTrace.push(currentTrace)
      currentTrace = saved
    }
  }
  return { type, props: merged }
}

const React = {
  createElement,
  useState(init) {
    stateIdx += 1
    currentTrace.push('state')
    const forced = overrides[stateIdx]
    if (forced !== undefined) return forced
    return [typeof init === 'function' ? init() : init, () => {}]
  },
  useRef: (init) => { currentTrace.push('ref'); return { current: init } },
  useEffect: () => { currentTrace.push('effect') },
  useCallback: (fn) => { currentTrace.push('cb'); return fn },
  useMemo: (fn) => { currentTrace.push('memo'); return fn() },
}

const mod = def.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected require: ${name}`)
})

const registered = []
mod.apply({
  slots: {
    inject: (_n, cb) => cb(),
    register: (config, component) => { registered.push({ config, component }); return { dispose() {} } },
  },
})

const main = registered.find((r) => r.config.name === 'main')
for (const r of registered) console.log('slot:', r.config.name)

const shopItem = { item_id: '1095', title: '测试商品', price: '1.99', image_url: 'http://x/y.png', status: '在售' }
const service = { id: 1, name: '客服A', skills: 's1', enabled: 1, auto_deliver: 1 }
const linked = { item_id: '1095', title: '测试商品', service_id: 1 }

function runOnce(scenario, label) {
  stateIdx = 0
  forceRerender = null
  hookTrace.length = 0
  Object.assign(overrides, scenario)
  try {
    main.component({})
    console.log(`OK   ${label}  hooks=${hookTrace.length}`)
    return true
  } catch (e) {
    console.log(`FAIL ${label}: ${String(e.message || e).slice(0, 160)}`)
    return false
  }
}

// 一个空壳会话：先渲染一次拿到基线，再逐个切换 tab 看 hook 数会不会变。
// tab 是第 1 个 useState。
const base = { 1: ['start', () => {}] }
runOnce(base, 'start')

for (const tab of ['orders', 'chat', 'cards', 'items', 'services', 'deliveries', 'netdisk', 'notify', 'pending', 'migrate', 'start']) {
  runOnce({ ...base, 1: [tab, () => {}] }, `tab=${tab}`)
}

// 商品详情 / 发布 弹窗
runOnce({ ...base, 1: ['items', () => {}], 30: [{ kind: 'item', itemId: '1095', title: 'T' }, () => {}] }, 'product-dialog')
runOnce({ ...base, 1: ['items', () => {}], 30: [{ kind: 'new' }, () => {}] }, 'publish-dialog')
runOnce({ ...base, 1: ['items', () => {}], 29: [shopItem, () => {}] }, 'item-detail-legacy')
runOnce({ ...base, 1: ['services', () => {}], 24: [{ service, skills: [service] }, () => {}] }, 'service-dialog')
runOnce({ ...base, 1: ['chat', () => {}], 15: [{ session_id: 'c1', peer_nick: '买家', system: 1, ts: Date.now() }, () => {}] }, 'chat-system-session')
runOnce({ ...base, 1: ['chat', () => {}], 15: [{ session_id: 'c1', peer_nick: '买家', system: 0, ts: Date.now() }, () => {}] }, 'chat-normal-session')
