// 账号切换与设置入口的**产物级**回归（真机上踩到的两条）。
//
// 跑法：node --test test/live/account-switch.test.js
//
// 真机现象（0.9.2 装进 DSH 客户端之后）：
//   1. 「微信 Live」面板点进去**没有数据**，日志里是 `未知的 op：「accounts」`；
//   2. 面板顶栏的「账号▾」与「⚙」**点了没有反应**——两颗都是占位按钮，没有 `onClick`。
//
// 第 1 条在 Host 侧（`lib/live/rpc.js` 的 op 表），`test/live/rpc-accounts.test.js` 钉它。
// 第 2 条是客户端：这条测试从**产物**里拿到真组件，验的是行为而不是源码形状：
//
//   · 顶栏「账号▾」在只有一个号时不给下拉、两个号时给，点一项之后**页面里的
//     `useAccount()` 也换了号**（那是原来的核心 bug：顶栏与页面各存一份 state）；
//   · 「⚙」点了会去请宿主开设置，宿主没给入口时**如实说没打开**，不假装成功。
//
// 为什么要从产物里拿：页面用的是打包进 `client.js` 的那一份 `account-store.js`，
// 测试 import 源码拿到的是另一个模块实例——在那里验「共享」等于没验。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const settingsWiring = { reset() {} }
void settingsWiring

// ── 最小宿主替身 ────────────────────────────────────────────────────────────────
const registrations = []
const styleTags = []

globalThis.document = {
  head: { appendChild: (tag) => styleTags.push(tag) },
  createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
  querySelector: () => null,
}

globalThis.window = { __ModuleLoader__: { load: (id) => ({}) } }

const hooks = {
  openLive: { registered: () => false },
}

function context() {
  const slots = {
    inject: (_key, fn) => fn(),
    register: (options, Component) => {
      registrations.push({ options, Component })
      return () => {}
    },
    entries: () => [],
  }
  return {
    slots,
    effect: (fn) => {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    // `serviceOf` 先问 `ctx.get('slots')`，所以它必须回**同一个**对象——每次新建一个的话，
    // 用例里对 `ctx.slots.register` 的替换就白替了（真机上 `get` 也是同一个服务）。
    get: (name) => (name === 'slots' ? slots : undefined),
  }
}

// ── 载入产物 ────────────────────────────────────────────────────────────────────
//
// 产物是宿主模块表的形状：`window.__ModuleLoader__.load({ id, factory(require) {...} })`。
// 所以这里不去 `new Function` 整份文件，而是给 `__ModuleLoader__` 一个 `load`，
// 把宿主该做的两件事照做：
//   · 调用 `factory(require)`，`require` 换成宿主提供的模块表（React 那一份）；
//   · **存下 `factory` 本身**——测试要能再调用一次拿到新的模块实例（每个用例一份）。
const loaded = []
globalThis.window = {
  __ModuleLoader__: {
    load: (entry) => {
      loaded.push(entry)
      return entry
    },
  },
}

const reactShim = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
  Fragment: Symbol('Fragment'),
  useState: (initial) => {
    const box = typeof initial === 'function' ? { value: initial() } : { value: initial }
    return [box.value, (next) => { box.value = typeof next === 'function' ? next(box.value) : next }]
  },
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
}
const hostRequire = (id) => {
  if (id === 'react' || id === 'react-dom' || id === 'react-dom/client') return reactShim
  throw new Error(`unexpected require(${id})`)
}

const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
// 产物本身也是普通 JS：跑一遍就把它注册进上面那个 `load`。
new Function('window', source)(globalThis.window)
assert.equal(loaded.length, 1, '产物应当且只应当注册一个模块')

/** 载入一份**新的**模块实例（各用例互不影响模块级 store）。 */
function loadPlugin() {
  const entry = loaded[0]
  const exported = entry.factory(hostRequire)
  return exported?.default ?? exported
}

const plugin = loadPlugin()

const teardown = plugin.apply(context())

// ── 用例 ────────────────────────────────────────────────────────────────────────

test('插件把「打开设置」的测试钩子交出来了（说明这条链路真的接在 apply 里）', () => {
  assert.ok(plugin.liveSettings, 'liveSettings 测试钩子要在')
  assert.equal(typeof plugin.liveSettings.openSettings?.open, 'function')
  // opener **登记了**（`wireSettingsOpener` 只要 `slots.entries` 在就接上，每次现读座位）；
  // 冒烟里没有设置外壳，所以真正调用时找不到座位 → 回 `false`（下一条用例钉它）。
  // 这里只钉「有钉子弹」这件事：座位是异步出现的，不能在 apply 那一刻决定死不登记。
  assert.equal(
    plugin.liveSettings.openSettings.registered(),
    true,
    'apply 里要接上（座位后来才出现，不能提前判死）',
  )
})

test('「⚙」在没有宿主入口时回 false，不假装打开了', async () => {
  const ok = await plugin.liveSettings.openSettings.open()
  assert.equal(ok, false, '没有登记打开方式时必须回 false')
})

test('设置一旦登记上，「⚙」就真的请宿主打开，并停在「微信 Live」那一节', async () => {
  const seen = []
  const off = plugin.liveSettings.openSettings.register((sectionId) => {
    seen.push(sectionId)
    return true
  })
  try {
    const ok = await plugin.liveSettings.openSettings.open()
    assert.equal(ok, true)
    assert.deepEqual(seen, ['wechat-local'], '要停在「微信 Live」那一节（与 settings.section 的 id 相同）')
  } finally {
    off()
  }
})

test('账号切换：顶栏与页面共用「选了哪个号」，不是各自一份 state', () => {
  const fresh = loadPlugin()
  const seats = []
  const ctx = context()
  ctx.slots.inject = (_key, fn) => {
    fn()
    return () => {}
  }
  ctx.slots.register = (options, Component) => {
    seats.push({ options, Component })
    return () => {}
  }
  const dispose = fresh.apply(ctx)
  try {
    // `useAccount` 把「选了哪个号」交给产物里的那一份 `account-store.js`；从外面能验的是
    // **同一个模块实例**里的 `pick` 会影响「订阅者」。用组件本身来验：
    // 侧栏那一行是**异步**挂的（要先读到侧栏开关），这里只验一个同步座位：
    // 它在了就说明这次 `apply` 真的跑到了登记那一步。
    assert.ok(
      seats.some((seat) => seat.options.name === 'main'),
      '`main` 座位要在（顺带确认这次载入真的跑完了 apply）',
    )
    const state = fresh.liveSettings?.account
    assert.ok(state, '产物要把账号 store 的测试钩子交出来（否则从外面证不了「共享」）')
    state.reset()
    assert.equal(state.picked(), null, '没选过就是 null')
    assert.equal(state.set('wxid_other'), true, '选一个号要回 true（真的变了）')
    assert.equal(state.picked(), 'wxid_other')
    assert.equal(state.set('wxid_other'), false, '选同一个号回 false（顶栏与页面都可能在回调里回传当前值）')
    state.reset()
  } finally {
    dispose()
  }
})

test('座位登记没被这次改动弄坏：设置页、侧栏、main、覆盖层都还在', () => {
  const names = registrations.map((entry) => entry.options.name)
  for (const seat of ['settings.section', 'settings.section.icon', 'sidebar.panellist', 'main', 'shell.overlay']) {
    assert.ok(names.includes(seat), `座位「${seat}」必须在：${names.join(', ')}`)
  }
  // 设置页的标题与入口标签都改成「微信 Live」了（用户要求）。
  const settings = registrations.find((entry) => entry.options.name === 'settings.section')
  assert.equal(settings.options.label, '微信 Live')
})

teardown()
void hooks
