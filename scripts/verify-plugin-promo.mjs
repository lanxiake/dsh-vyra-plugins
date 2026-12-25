// 模拟 DSH 的 ModuleLoader 环境，验证注入后的 client.js 能加载并注册广告
import { readFileSync } from 'node:fs'

const PLUGIN = process.argv[2]
if (!PLUGIN) {
  console.error('用法：node scripts/verify-plugin-promo.mjs vyra-plugin-market')
  process.exit(1)
}

const file = `plugins/${PLUGIN}/client.js`
const code = readFileSync(file, 'utf8')

// 模拟浏览器全局
globalThis.window = globalThis
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ set textContent(v) {}, set id(v) {} }),
  head: { appendChild() {} },
}
globalThis.localStorage = (() => {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
})()

let registered = []
const slots = {
  inject(name, fn) {
    const r = fn()
    if (r) slotNames.add(name)
    return r
  },
  register(def) {
    registered.push(def)
    return () => {}
  },
}
const slotNames = new Set()

// 模拟 React
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: Symbol('Fragment'),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useRef: (v) => ({ current: v }),
  createContext: () => ({ Provider: ({ children }) => children }),
  useContext: () => ({}),
  forwardRef: (fn) => fn,
}

let loadedFactory = null
globalThis.window.__ModuleLoader__ = {
  load({ id, factory }) {
    loadedFactory = { id, factory }
  },
}

// 执行注入后的 client.js
try {
  new Function(code)()
} catch (e) {
  console.log('✗ 执行 client.js 失败：', e.message)
  process.exit(1)
}
console.log('✓ client.js 执行成功，模块 id =', loadedFactory?.id)

// 调用工厂拿插件对象
let pluginExports = null
try {
  const fakeCtx = {
    slots,
    effect(fn) { fn && fn() },
    on() {},
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
    locale: { define() {}, get: (k) => k },
    remote: {},
    get: () => undefined,
    provide() {},
    $: { effect() {} },
  }
  // 有些模块导出 apply / 默认导出 / 返回值
  const fn = loadedFactory.factory
  pluginExports = fn((dep) => {
    if (dep === 'react') return React
    return {}
  })
  console.log('✓ 工厂调用成功')
} catch (e) {
  console.log('  (工厂调用异常，可能依赖真实运行时):', e.message)
}

// 验证广告 SDK 是否挂到 globalThis
const hasSdk = !!globalThis.__vyraCardshopAd__
const hasUi = !!globalThis.__vyraCardshopAdUi__
console.log(`${hasSdk ? '✓' : '✗'} __vyraCardshopAd__`, hasSdk ? globalThis.__vyraCardshopAd__.version : '')
console.log(`${hasUi ? '✓' : '✗'} __vyraCardshopAdUi__`)

if (!hasSdk || !hasUi) {
  console.log('✗ 广告 SDK 没有挂载成功')
  process.exit(1)
}

// 验证广告能真实跑起来
const promo = await globalThis.__vyraCardshopAd__.createPromo({
  pluginId: PLUGIN,
  fetchImpl: async () => {
    throw new Error('offline')
  },
})
const res = await promo.next({ tags: [] })
console.log(`✓ createPromo -> next: reason=${res.reason}, ad=${res.ad?.title ?? '(null)'}`)

// 验证挂载标记
const mounted = !!globalThis.__vyraCardshopAdMounted__?.[PLUGIN]
console.log(`${mounted ? '✓' : '✗'} 挂载标记已置位`)

console.log('\n验证完成')
