// 侧栏开关的验收（Task 17）：**关掉之后侧栏没有「微信 Live」，但 `main` 照样打得开。**
//
// 这条只能从**产物**里证：`src/live/index.js` 决定「登记 / 不登记 `sidebar.panellist`」，
// 而它读的是打包进来的那一份 `settings-wiring.js`。测试 import 源码拿到的是另一份实例
// （与 `navigate.js` / `theater.js` 同一条理由），所以走产物上的 `liveSettings` 钩子。
//
// 开关的值本身从 `ui.get` 来（`lib/live/rpc.js`），真实值落盘在 `live-ui.json` 里；
// 落盘与合并写由 `settings-live.test.js` 钉，这里钉的是「值一变，座位跟着变」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'

// ---- React 桩（与 `sns-page.mjs` / `client-check.mjs` 同一套） ----------------------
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
const styleTags = []
globalThis.document = {
  head: { appendChild: (node) => styleTags.push(node) },
  createElement: () => ({ tagName: 'STYLE', dataset: {}, textContent: '', remove() {} }),
  addEventListener() {},
  removeEventListener() {},
}
// 这里**不给** `fetch`：Node 里没有浏览器的那一套，`refreshLiveUi` 应当按缺省值「显示」走，
// 既不抛，也不去猜。真实值由下面的 `set()` 直接推。

const release = acquireSharedArtifactLock('sidebar-switch:load')
try {
  await import('../../client.js')
} finally {
  release()
}
const plugin = globalThis.__plugin
assert.ok(plugin && typeof plugin.apply === 'function', 'client.js 要导出可 apply 的插件')

const hooks = plugin.liveSettings
assert.ok(hooks && hooks.wiring && hooks.openLive, '产物里要有 `liveSettings` 测试钩子（entry.js）')

/**
 * 按 `apply(ctx)` 装一次插件，收下三个座位与它们各自的清理函数。
 *
 * `layout` 给一个假的：宿主有 `ctx.layout.selectPanel` 时 `entry.js` 才会把「打开 Live」
 * 接上去；这里要证的就是接上之后它真的去选那块面板。
 */
function mount({ withLayout = true } = {}) {
  hooks.wiring.reset()
  const registrations = []
  const cleanups = []
  const selected = []
  const ctx = {
    slots: {
      inject: (_key, fn) => fn(),
      register: (options, Component) => {
        const entry = { options, Component, disposed: false }
        registrations.push(entry)
        const dispose = () => {
          entry.disposed = true
        }
        cleanups.push(dispose)
        return dispose
      },
    },
    effect: (fn) => {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
  }
  if (withLayout) ctx.layout = { selectPanel: (id) => selected.push(id) }
  const teardown = plugin.apply(ctx)
  const live = () => registrations.filter((entry) => !entry.disposed)
  return {
    registrations,
    live,
    selected,
    byName: (name) => live().filter((entry) => entry.options.name === name),
    teardown: () => {
      if (typeof teardown === 'function') teardown()
      for (const dispose of cleanups) dispose()
    },
  }
}

// ---- 1. 缺省：侧栏那一行在，main 在，覆盖层在 ---------------------------------------

test('缺省（还没读到值）：侧栏那一行登记一次，id 与 main 的 key 一致', () => {
  const app = mount()
  try {
    const sidebar = app.byName('sidebar.panellist')
    assert.equal(sidebar.length, 1, '侧栏入口应当只登记一次')
    assert.equal(sidebar[0].options.id, 'wechat-live')
    assert.equal(sidebar[0].options.label(), '微信 Live')
    const main = app.byName('main')
    assert.equal(main.length, 1, '主面板应当只登记一次')
    assert.equal(main[0].options.key, 'wechat-live')
    assert.equal(app.byName('shell.overlay').length, 1)
  } finally {
    app.teardown()
  }
})

// ---- 2. 验收：关掉侧栏 → 那一行没了，**main 还在** ---------------------------------

test('关掉侧栏：不再登记「微信 Live」那一行，但 main 与 shell.overlay 一个不少', () => {
  const app = mount()
  try {
    assert.equal(app.byName('sidebar.panellist').length, 1, '前提：一开始那一行在')
    // 真实链路里这个值来自 `ui.get` 的 `sidebar: false`（见 `settings-wiring.js`）。
    hooks.wiring.set(false)
    assert.equal(app.byName('sidebar.panellist').length, 0, '关掉之后侧栏里不该还有「微信 Live」')
    // 「main 仍可打开」：它还在座位上，而且宿主按这个 key 选得到它。
    const main = app.byName('main')
    assert.equal(main.length, 1, 'main 面板不许跟着侧栏一起消失')
    assert.equal(main[0].options.key, 'wechat-live')
    assert.equal(typeof main[0].Component, 'function', 'main 的组件还在（面板照样画得出来）')
    assert.equal(app.byName('shell.overlay').length, 1, '覆盖层也不受影响')
  } finally {
    app.teardown()
  }
})

test('再打开：那一行回来，而且只登记一次（关一下开一下不叠两行）', () => {
  const app = mount()
  try {
    hooks.wiring.set(false)
    assert.equal(app.byName('sidebar.panellist').length, 0)
    hooks.wiring.set(true)
    assert.equal(app.byName('sidebar.panellist').length, 1, '打开之后只能有一行')
    assert.equal(app.byName('sidebar.panellist')[0].options.id, 'wechat-live')
    hooks.wiring.set(true)
    assert.equal(app.byName('sidebar.panellist').length, 1, '重复同一个值不该再叠一行')
  } finally {
    app.teardown()
  }
})

// ---- 3. 「面板仍可打开」的那条真路：设置页 → 宿主 selectPanel -----------------------

test('宿主给了 layout：设置页的跳转真的去选 wechat-live 那块面板，并留下要停的那一页', async () => {
  const app = mount({ withLayout: true })
  try {
    assert.equal(hooks.openLive.registered(), true, '有 layout 时「打开 Live」要接上')
    const opened = await hooks.openLive.open('profile')
    assert.equal(opened, true)
    assert.deepEqual(app.selected, ['wechat-live'], '宿主按 main 的 key 选面板')
    assert.equal(hooks.openLive.take(), 'profile', '面板挂载时要知道停在「用户画像」')
    assert.equal(hooks.openLive.take(), null, '只取一次：用户自己再点导航不该被拽回去')
    // 不认识的页 id 当场拒，也不去碰宿主。
    assert.equal(await hooks.openLive.open('no-such-page'), false)
    assert.deepEqual(app.selected, ['wechat-live'])
  } finally {
    app.teardown()
  }
})

test('宿主没有 layout（旧版本 / 单测）：不登记跳转，按钮那边会如实说「还没接上」', async () => {
  const app = mount({ withLayout: false })
  try {
    assert.equal(hooks.openLive.registered(), false)
    assert.equal(await hooks.openLive.open('profile'), false, '没接上就回 false，不假装打开了')
  } finally {
    app.teardown()
  }
})

// ---- 3b. 反射代理：没 inject 的服务**读一下就抛**，不许因此丢掉座位 ------------------
//
// 这条钉的是真机上那个 bug（2026-11-29）：宿主的 `ctx` 是反射代理，读没 inject 过的属性
// 不是 `undefined` 而是当场抛 `cannot get property "layout" without inject`。`apply()` 里
// 有一行裸读 `ctx.layout`，它排在 `registerLive()` **之前** —— 一抛，设置页两个座位挂上了，
// `sidebar.panellist` / `main` / `shell.overlay` 一个都没有。
//
// 症状：设置页里「PC微信」在，**左侧菜单里没有微信 Live**。
//
// 上面那些用例用的是普通对象，读不存在的属性得到 `undefined`，所以全绿也拦不住它。
// 这里按宿主的语义造一个代理：声明过的服务的读得到，其余一律抛。

test('反射代理：读没 inject 的服务会抛，apply 仍要把三个座位全挂上', () => {
  hooks.wiring.reset()
  const registrations = []
  const selected = []
  const declared = new Set(['slots']) // 与 package.json / plugin.inject 一致：只有 slots
  const services = {
    slots: {
      inject: (_key, fn) => fn(),
      register: (options, Component) => {
        registrations.push({ options, Component, disposed: false })
        return () => {}
      },
    },
  }
  const ctx = new Proxy(
    {
      effect: (fn) => {
        const dispose = fn()
        return typeof dispose === 'function' ? dispose : undefined
      },
      get: (name) => services[name],
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop]
        if (prop === 'then') return undefined
        if (declared.has(prop)) return services[prop]
        // 宿主 ReflectService.handler.get 的形状
        throw new Error(`cannot get property "${String(prop)}" without inject`)
      },
    },
  )

  let threw = null
  let teardown
  try {
    teardown = plugin.apply(ctx)
  } catch (err) {
    threw = err
  }
  try {
    assert.equal(threw, null, `apply 不许抛（真机上抛的就是它）: ${threw?.message ?? ''}`)
    const names = registrations.map((entry) => entry.options.name)
    assert.ok(names.includes('sidebar.panellist'), '左栏那一行必须在')
    assert.ok(names.includes('main'), 'main 面板必须在')
    assert.ok(names.includes('shell.overlay'), '覆盖层必须在')
    assert.ok(names.includes('settings.section'), '设置页座位照旧')
    // 拿不到 layout 时不该登记跳转，但也不该因此中断。
    assert.equal(hooks.openLive.registered(), false, 'layout 拿不到就不接跳转')
  } finally {
    if (typeof teardown === 'function') teardown()
  }
})

// ---- 4. 产物与源码对得上 ------------------------------------------------------------

test('产物：侧栏那一条按开关登记，面板按宿主自己的 selectPanel 打开', () => {
  const releaseRead = acquireSharedArtifactLock('sidebar-switch:bundle')
  let bundle
  try {
    bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  } finally {
    releaseRead()
  }
  assert.match(bundle, /sidebar\.panellist/u)
  assert.match(bundle, /function subscribeSidebar/u, '侧栏登记要经过 subscribeSidebar')
  assert.match(bundle, /selectPanel/u, '「打开 Live」要落到宿主自己的 selectPanel 上')
})
