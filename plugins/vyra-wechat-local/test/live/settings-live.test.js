// 「PC微信」设置页的 Live 设置：两个开关、落盘规则、以及它**只**管控制。
//
// 为什么要有这一份：设置页的四个页签与两个开关是渲染出来的，`client-check.mjs` 只能证明
// 「入口还在」。这里钉的是三件事：
//   1. 页签就那四个（`live` / `policy` / `account` / `distill-link`），顺序固定；
//   2. `sidebar` / `notify` 是**真开关**：读 `live-ui.json`、写 `live-ui.json`，且**不认识的值
//      与坏文件不许把页面卡在「读取中」**；
//   3. 设置页**不重复页面功能**：除了一个去 Live 的链接，设置页里没有任何页面内容。
//
// 开关的语义按 DSH 宿主自己的 sidebar 实现来读（`ui-sidebar` 的 `SidebarRoot`）：
//   panels.filter(({ id }) => id === 'plugins' || !hasEntryActions || !unpinned.includes(id))
// 也就是说「侧栏里不显示这一项」= 它在侧栏面板行里被过滤掉，而 `main` 面板照旧由
// `ctx.layout.selectPanel(id)` 打开。所以本插件里的「关掉侧栏」= **不登记** `sidebar.panellist`
// 这一条，而不是登记一个看不见的组件。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// ---- 一份最小的 React 替身 ---------------------------------------------------------
//
// 只够让设置页组件求值：它不是 React 渲染器，只把元素树原样交出来。
const React = {
  createElement: (type, props, ...rest) => {
    const flat = rest.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true)
    const merged = { ...(props ?? {}) }
    if (flat.length > 0) merged.children = flat.length === 1 ? flat[0] : flat
    return { type, props: merged }
  },
  Fragment: 'Fragment',
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useRef: (value) => ({ current: value }),
  default: null,
}
React.default = React

/** 一整棵元素树里的所有文本（组件按值展开，与冒烟同一套读法）。 */
function texts(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) texts(child, out)
    return out
  }
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    texts(node.type(node.props ?? {}), out)
    return out
  }
  const children = node.props?.children
  for (const child of children === undefined ? [] : Array.isArray(children) ? children : [children]) texts(child, out)
  return out
}

/** 所有带某个 `data-*` 属性的元素（按出现顺序）。 */
function byData(node, key) {
  const out = []
  const walk = (current) => {
    if (current === null || current === undefined || typeof current !== 'object') return
    if (Array.isArray(current)) {
      for (const child of current) walk(child)
      return
    }
    if (current.props?.[key] !== undefined) out.push(current)
    const children = current.props?.children
    for (const child of children === undefined ? [] : Array.isArray(children) ? children : [children]) walk(child)
  }
  walk(node)
  return out
}

/**
 * 设置页的 `useState` 桩：**记住写入**，这样「点一下开关」之后能重渲染。
 *
 * 设置页自己的 `useState` 用的是 import 进来的那份 React，而 `settings/ui.js` / 各个视图
 * 用的是 `import React from 'react'`——两者是同一个模块的两个具名导出（ESM 活绑定），所以
 * 在这里替换 `useState.default.useState` 会被**所有**设置页组件看到。游标按「一轮渲染」
 * 归零：设置页的钩子按调用顺序编号，与冒烟那份桩同一条规则。
 */
function withInteractiveHooks(fn) {
  const slots = []
  const setters = new Map()
  let cursor = 0
  const original = React.useState
  React.useState = (initial) => {
    const index = cursor
    cursor += 1
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
    if (!setters.has(index)) {
      setters.set(index, (next) => {
        slots[index] = typeof next === 'function' ? next(slots[index]) : next
      })
    }
    return [slots[index], setters.get(index)]
  }
  try {
    return fn({
      render: (Component) => {
        cursor = 0
        return Component({})
      },
      slots,
    })
  } finally {
    React.useState = original
  }
}

// ---- 落盘：用 DSH_PROFILE_DIR 指到临时目录 -----------------------------------------
//
// 路径全插件只从 `lib/live/paths.js` 取，它认 `DSH_PROFILE_DIR`，所以这里不碰用户真实的
// `~/.dsh`。`paths.js` 的 `liveUiFile()` 每次调用都重新读环境变量，进程内改就生效。
const profile = mkdtempSync(join(tmpdir(), 'dsh-wechat-ui-'))
process.env.DSH_PROFILE_DIR = profile
const uiFile = join(profile, 'wechat-local', 'live-ui.json')

process.on('exit', () => rmSync(profile, { recursive: true, force: true }))

const { readLiveUi, writeLiveUi, LIVE_SWITCHES, DEFAULT_LIVE_UI } = await import('../../lib/live/ui-state.js')

/**
 * 设置页从**产物**里拿：`src/settings/*` 都 `import 'react'`，而 React 只由宿主提供（见
 * `scripts/build-client.mjs` 的 `external`）——直接 `node` import 源码就是
 * `ERR_MODULE_NOT_FOUND`。`client-check.mjs` / `sidebar-switch.test.js` 走的也是这条路。
 */
globalThis.window = {
  __ModuleLoader__: {
    load: ({ factory }) => {
      globalThis.__plugin = factory((name) => {
        if (name === 'react' || name === 'jsx-runtime') return React
        throw new Error(`unexpected require: ${name}`)
      })
    },
  },
}
const settingsBundle = await (async () => {
  const { acquireSharedArtifactLock } = await import('./shared-artifact-lock.mjs')
  const release = acquireSharedArtifactLock('settings-live:load')
  try {
    await import('../../client.js')
  } finally {
    release()
  }
  return globalThis.__plugin
})()

/** 设置页组件（产物里的那一个）。 */
function settingsPage() {
  const registrations = []
  settingsBundle.apply({
    slots: {
      inject: (_key, fn) => fn(),
      register: (options, Component) => {
        registrations.push({ options, Component })
        return () => {}
      },
    },
    effect: (fn) => {
      fn()
      return () => {}
    },
  })
  const section = registrations.find((r) => r.options.name === 'settings.section')
  assert.ok(section, '产物里要有「PC微信」设置入口')
  return section.Component
}

const readFileRaw = () => readFileSync(uiFile, 'utf8')
const writeFileRaw = (text) => {
  mkdirSync(join(profile, 'wechat-local'), { recursive: true })
  writeFileSync(uiFile, text, 'utf8')
}

/** 设置页 RPC 的假实现：与 `index.js` 的 `live.settings*` 两条 op 同一形状。 */
function fakeSettingsFetch(store) {
  return async (url, init) => {
    const body = JSON.parse(init.body)
    if (body.op === 'live.settings') {
      return { ok: true, json: async () => ({ ok: true, data: { ...readLiveUi(), file: uiFile } }) }
    }
    if (body.op === 'live.settings.save') {
      const patch = {}
      for (const key of LIVE_SWITCHES) if (key in body) patch[key] = body[key]
      try {
        writeLiveUi(patch)
      } catch (err) {
        return { ok: true, json: async () => ({ ok: false, error: String(err.message) }) }
      }
      store.saves.push(patch)
      return { ok: true, json: async () => ({ ok: true, data: { ...readLiveUi(), file: uiFile } }) }
    }
    return { ok: true, json: async () => ({ ok: false, error: `测试没有安排 op ${body.op}` }) }
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 等页面读回设置：`void load()` 之后就绪。 */
async function settle() {
  for (let i = 0; i < 5; i += 1) await tick()
}

// ---- 1. 两个开关的默认值与落盘 ------------------------------------------------------

test('默认：侧栏显示、系统通知打开；文件不存在也给出完整的一份', () => {
  rmSync(uiFile, { force: true })
  assert.deepEqual(LIVE_SWITCHES, ['sidebar', 'notify'])
  const state = readLiveUi()
  assert.equal(state.sidebar, true, '侧栏开关默认开')
  assert.equal(state.notify, true, '通知开关默认开')
  // `page` 也一起给：读出来的永远是完整的一份（缺省页由 `lib/live/pages.js` 说了算）。
  assert.equal(state.page, DEFAULT_LIVE_UI.page, '缺省页跟着 pages.js 走')
  assert.deepEqual(state, { ...DEFAULT_LIVE_UI })
})

test('写一个开关时不动另一个，也不丢别的键', () => {
  rmSync(uiFile, { force: true })
  writeLiveUi({ sidebar: false })
  const after = JSON.parse(readFileRaw())
  assert.equal(after.sidebar, false)
  assert.equal(after.notify, true, '只改 sidebar 时 notify 保持原值')
  // 别的键（页面停在哪一页）不许被这两个开关冲掉。
  writeFileRaw(JSON.stringify({ page: 'chat', sidebar: true, notify: false }))
  writeLiveUi({ notify: true })
  const kept = JSON.parse(readFileRaw())
  assert.equal(kept.page, 'chat', '写开关不该抹掉页面状态')
  assert.equal(kept.notify, true)
})

test('坏文件与不认识的值：回到默认，不抛、不把页面卡住', () => {
  writeFileRaw('{ not json')
  assert.deepEqual(readLiveUi(), { ...DEFAULT_LIVE_UI }, '坏 JSON 回到默认')
  writeFileRaw(JSON.stringify({ sidebar: 'no', notify: 0, page: 'chat' }))
  const state = readLiveUi()
  assert.equal(state.sidebar, true, '非布尔值不当作「关」')
  assert.equal(state.notify, true, '0 不当作 false')
  assert.equal(state.page, 'chat', '不归我们管的键原样读回')
})

test('只认布尔：写进别的类型要拒，且不碰磁盘', () => {
  rmSync(uiFile, { force: true })
  writeLiveUi({ sidebar: false })
  const before = readFileRaw()
  assert.throws(() => writeLiveUi({ sidebar: 'yes' }), /布尔|boolean/i)
  assert.throws(() => writeLiveUi({ notify: 1 }), /布尔|boolean/i)
  assert.equal(readFileRaw(), before, '拒绝时磁盘上那份一个字都不该变')
})

// ---- 2. 设置页的四个页签 ------------------------------------------------------------

test('设置页就是四个页签：live / policy / account / distill-link', () => {
  rmSync(uiFile, { force: true })
  const tree = settingsPage()({})
  const tabs = byData(tree, 'data-tab').map((node) => node.props['data-tab'])
  assert.deepEqual(tabs, ['live', 'policy', 'account', 'distill-link'], `页签就这四个，顺序固定（实际 ${JSON.stringify(tabs)}）`)
  // 默认停在「Live 设置」：初始化与开关都在这一页。
  assert.match(texts(tree).join('\n'), /Live 设置/u)
})

test('设置页不重复页面功能：除去 Live 的跳转外，没有页面内容', () => {
  // ① 编译期：设置页（以及它引用的每一个视图）都不许 import Live 的页面组件。
  const VIEWS = ['index', 'live', 'distill-link', 'policy', 'status', 'distill']
  for (const name of VIEWS) {
    const view = readFileSync(new URL(`../../src/settings/${name}.js`, import.meta.url), 'utf8')
    assert.doesNotMatch(view, /from '\.\.\/live\/pages\//u, `src/settings/${name}.js 不该 import Live 页面组件`)
  }
  rmSync(uiFile, { force: true })
  const page = settingsPage()

  // ② 产物里那两个跳转：`live` 页签的「打开微信 Live」= 面板本身；`distill-link` = 用户画像。
  //    （设置页用 `useState` 记当前页签，桩里拿不到「点一下」之后的状态，所以按产物文本验。）
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  assert.match(bundle, /"data-open-live": "panel"/u, 'Live 设置页签：一个打开面板的入口')
  assert.match(bundle, /"data-open-live": "profile"/u, '画像蒸馏页签：一个去用户画像的入口')
  // 除了这两个，产物里不许再有第三个 `data-open-live`（设置页不该长出别的跳转）。
  assert.equal((bundle.match(/data-open-live/g) || []).length, 2,
    '设置页里只该有两个「去 Live」的跳转（面板本身 / 用户画像）')

  // ③ 四个页签，顺序固定（不认识的页签在这里就会被发现）。
  assert.deepEqual(byData(page({}), 'data-tab').map((node) => node.props['data-tab']),
    ['live', 'policy', 'account', 'distill-link'])
})
