// 用 jsdom + 真 React 19 验证外壳：**不可在真机上退化成白屏 / 卡死 / 盖住宿主**。
//
// ## 为什么必须有这一条
//
// `render-harness.mjs` 是手写桩，按「位置」发 hook 值，而且外壳/页面/子组件是逐个直接调用的。
// 它**看不见**两件事，而这两件恰好在真机上把用户坑了两次：
//
//   1. **无限重渲染**：`useAccountList` 的 effect 依赖 `revision`，而 effect 里
//      `subscribeAccount(..., { onMount: true })` 会连自己一起通知，于是
//      「挂载 → 通知 → 改 revision → effect 重跑 → 再挂载 …」。
//      React 抛 `Maximum update depth exceeded`，11 个页面**全部**卡死。
//      桩不跑真 effect 调度，所以 776 条测试全绿，真机一片死。
//
//   2. **面板盖住宿主**：`.wl-root { position: absolute; inset: 0 }` 会让面板相对视口铺满，
//      把 DSH 自己的标题栏与左侧菜单整块盖住（用户反馈「菜单消失、退不出去」）。
//      这是 CSS，桩根本不看。
//
// jsdom 提供真 DOM 与真事件，react-dom/client 会正常跑 effect 与重渲染——
// 所以它能回答这两个问题。
//
// 跑法：node --test test/live/shell-realdom.test.js
// （依赖 profile 里的 react / react-dom / jsdom；缺任何一个就 skip，不红）

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
const BUNDLE = `${root}client.js`

const PROFILES = [
  'C:/Users/75791/.dsh/profiles/desktop/node_modules',
  fileURLToPath(new URL('../../node_modules/', import.meta.url)),
]

/** 从 profile 里找一个能用的包；找不到返回 null（测试 skip）。 */
function tryRequire(name) {
  for (const base of PROFILES) {
    try {
      return require(`${base}/${name}`)
    } catch {
      // 换下一个
    }
  }
  return null
}

const React = tryRequire('react')
const ReactDOMClient = tryRequire('react-dom/client')
const jsdomMod = tryRequire('jsdom')

const skip = !React || !ReactDOMClient || !jsdomMod
  ? '没有可用的 react / react-dom / jsdom（真机验证在 profile 里跑）'
  : false

/**
 * 在全新的 jsdom 里挂载一次 LiveApp，返回观测结果。
 *
 * 每次调用都重建 DOM 与模块实例：模块级状态（account-store 的 `picked` 等）不会串味。
 */
async function mountApp({ page = 'chat', extraAnswer = () => ({ ok: true, data: {} }) } = {}) {
  const { JSDOM } = jsdomMod
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', {
    url: 'http://127.0.0.1/',
  })

  const saved = {}
  const keys = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'MouseEvent', 'Event']
  for (const key of keys) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true })
  }

  const loops = []
  const originalError = console.error
  console.error = (...args) => {
    const line = args.map(String).join(' ')
    if (/Maximum update depth/u.test(line)) {
      loops.push(line.slice(0, 120))
      return
    }
    originalError(...args)
  }

  const calls = []
  const savedFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    let op = 'unknown'
    try {
      op = JSON.parse(init?.body ?? '{}').op ?? 'unknown'
    } catch {
      // 忽略
    }
    calls.push(op)
    const answers = {
      accounts: { ok: true, data: { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', name: '我' }] } },
      status: { ok: true, data: { running: true } },
      'ui.get': { ok: true, data: { page } },
      'ui.settings': { ok: true, data: { sidebar: true } },
      'ui.set': { ok: true, data: { page } },
    }
    const answer = answers[op] ?? extraAnswer(op)
    return { ok: true, status: 200, json: async () => answer, text: async () => JSON.stringify(answer) }
  }

  const spec = { holder: null }
  dom.window.__ModuleLoader__ = { load: (s) => { spec.holder = s } }
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'navigator', readFileSync(BUNDLE, 'utf8'))(dom.window, globalThis.document, dom.window.navigator)

  const plugin = spec.holder.factory((name) => {
    if (name === 'react') return React
    if (name === 'react-dom') return tryRequire('react-dom')
    if (name === 'react-dom/client') return ReactDOMClient
    throw new Error(`bundle 请求了未知模块：${name}`)
  })

  const regs = []
  const slots = {
    inject: (n, cb) => { cb(); return () => {} },
    register: (o, C) => { regs.push({ o, C }); return () => {} },
  }
  plugin.apply({
    get: (k) => (k === 'slots' ? slots : undefined),
    slots,
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    layout: { selectPanel() {}, toggleSidebar() {} },
    locale: { register: () => () => {}, bind: () => (s) => s },
    theme: {},
  })

  const LiveApp = regs.find((r) => r.o?.name === 'main')?.C
  assert.ok(LiveApp, '必须注册 main 座位')

  const host = globalThis.document.getElementById('root')
  const reactRoot = ReactDOMClient.createRoot(host)
  reactRoot.render(React.createElement(LiveApp, {}))
  await new Promise((resolve) => setTimeout(resolve, 500))

  const snapshot = () => ({
    label: globalThis.document.querySelector('.wl-content')?.getAttribute('aria-label') ?? null,
    tabs: [...globalThis.document.querySelectorAll('[data-page]')].map((el) => el.getAttribute('data-page')),
    current: [...globalThis.document.querySelectorAll('[data-page][aria-current="page"]')].map((el) => el.getAttribute('data-page')),
    hasRoot: Boolean(globalThis.document.querySelector('.wl-root')),
    hasBottomBar: Boolean(globalThis.document.querySelector('.wl-bar-bottom')),
  })

  const cleanup = async () => {
    reactRoot.unmount()
    // 卸载后再等一拍：组件的 effect 里排着 `await fetch` 的后续回调，
    // 不消化掉的话 node:test 会报「generated asynchronous activity after the test ended」。
    await new Promise((resolve) => setTimeout(resolve, 120))
    console.error = originalError
    globalThis.fetch = savedFetch
    for (const key of keys) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key])
      else delete globalThis[key]
    }
  }

  return { dom, snapshot, loops, calls, cleanup }
}

test('外壳：11 项导航同一行、无底栏、按 ui.get 停在那一页', { skip }, async () => {
  const app = await mountApp({ page: 'sns' })
  try {
    const view = app.snapshot()
    assert.equal(app.loops.length, 0, `不许出现无限重渲染（会卡死整页）：\n${app.loops[0] ?? ''}`)
    assert.equal(view.hasRoot, true, '要渲染出 .wl-root')
    assert.equal(view.hasBottomBar, false, '底栏已并进顶栏，不该再有 .wl-bar-bottom')
    // 2026-12-02：用户要求隐藏「年度报告」「我的足迹」，导航是 9 项。
    // （它们仍在 `PAGES` 里标 `hidden: true`，`pageById` 照旧认，只是不上导航。）
    assert.deepEqual(
      view.tabs,
      ['chat', 'profile', 'ai', 'sns', 'contacts', 'resources', 'analytics', 'export', 'backup'],
      '同一行 9 项，聊天在前（年度报告 / 我的足迹 已隐藏）',
    )
    assert.equal(view.label, '朋友圈', 'ui.get 说停在朋友圈，就应该停在朋友圈')
    assert.deepEqual(view.current, ['sns'], '当前项要标出来')
  } finally {
    await app.cleanup()
  }
})

test('外壳：点导航能真的切页', { skip }, async () => {
  const app = await mountApp({ page: 'chat' })
  try {
    for (const target of ['profile', 'sns', 'analytics', 'backup']) {
      const tab = globalThis.document.querySelector(`[data-page="${target}"]`)
      assert.ok(tab, `导航里要有 ${target}`)
      tab.dispatchEvent(new app.dom.window.MouseEvent('click', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 200))
      const view = app.snapshot()
      assert.deepEqual(view.current, [target], `点了 ${target}，选中项应当切到它`)
      assert.equal(app.loops.length, 0, '切页过程中不许出现无限重渲染')
    }
  } finally {
    await app.cleanup()
  }
})

test('外壳：账号清单只加载有限次（不许自我触发重载）', { skip }, async () => {
  const app = await mountApp({ page: 'chat' })
  try {
    // `useAccountList` 曾经把 `onMount` 通知喂回 `revision`，effect 自己触发自己，
    // 于是 `accounts` 被无限重复请求。挂载稳定之后它应当只有个位数次。
    const times = app.calls.filter((op) => op === 'accounts').length
    assert.ok(times > 0, '要真的读一次账号')
    assert.ok(times < 10, `accounts 被请求了 ${times} 次，说明又在自己触发自己`)
  } finally {
    await app.cleanup()
  }
})