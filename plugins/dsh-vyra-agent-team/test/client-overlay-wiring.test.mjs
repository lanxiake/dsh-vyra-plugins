import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

/**
 * 活动浮层的**装配链路**用例（P1 / 设计 §10.1 `shell.overlay`）。
 *
 * 前面两个文件分别钉住判据（`client-overlay-model.test.mjs`）与画法
 * （`client-overlay-view.test.mjs`），但它们都是**直接 import** 那两个模块。
 * 真机上真正会出问题的是**第三段**：`apply()` 有没有把 `OverlayPanel` 注册进
 * `shell.overlay`、它有没有真的拿到 `useSessions`、以及它在不该显示时是不是回 `null`。
 *
 * 这一段只有"从 bundle 的 `apply()` 走一遍"能覆盖 —— 与 `needs-attention` 那次
 * "判定全绿、链路是断的"是同一类风险。
 */

const ROOT = new URL('../', import.meta.url)
const bundleSource = readFileSync(new URL('client.js', ROOT), 'utf8')

const h = (type, props, children) => ({
  type,
  props: { ...(props ?? {}), children: children === undefined ? [] : (Array.isArray(children) ? children : [children]) },
})

/** 最小 React 桥：`apply()` 会从这里取 `h` / `useState` / `useMemo` / `useEffect` / `useRef`。 */
function createReactStub() {
  return {
    createElement: h,
    // 每个 hook 都退化成"直接求值"：注册与一次性渲染都能跑通，且不需要真 React。
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useMemo: (factory) => factory(),
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
  }
}

/** 最小的宿主 ctx：只提供 `apply()` 的前置条件与我们要断言的登记表。 */
function createHostCtx(overrides = {}) {
  const registrations = []
  const dictionaries = new Map()
  const ctx = {
    slots: {
      inject(name, callback) {
        callback()
        return () => {}
      },
      register(descriptor, component) {
        registrations.push({ descriptor, component })
        return () => {}
      },
    },
    locale: {
      getSnapshot: () => ({ active: 'zh', locales: [], revision: 0 }),
      subscribe: () => () => {},
      bind: () => (key) => dictionaries.get('dsh-vyra-agent-team')?.zh?.[key] ?? key,
      register: (ns, tables) => {
        dictionaries.set(ns, tables)
        return () => dictionaries.delete(ns)
      },
    },
    layout: { selectPanel: () => {} },
    effect: (execute) => execute(),
    ...overrides,
  }
  return {
    ctx,
    registrations,
    overlayEntry: () => registrations.find((entry) => entry.descriptor.name === 'shell.overlay') ?? null,
    entriesOf: (name) => registrations.filter((entry) => entry.descriptor.name === name),
  }
}

/**
 * 从打包好的 `client.js` 里取出 `apply`。
 *
 * bundle 的契约是"宿主用 `<script>` 把它放进页面全局作用域，再调
 * `__ModuleLoader__.load(...)`"（`client.js` 头部注释）。所以这里必须**给出那个全局加载器**
 * 并读它拿到的对象 —— 直接读 `window.__DSH_TEAM_CLIENT__` 是拿不到的：那是插件内部的
 * 模块表缓存，不是宿主契约。
 */
function loadApply() {
  let registered = null
  const sandbox = {
    window: {
      __DSH_TEAM_CLIENT__: undefined,
      __ModuleLoader__: {
        load(entry) {
          registered = entry
        },
      },
    },
    document: undefined,
    console,
    fetch: () => Promise.resolve({ ok: false, status: 0, json: () => Promise.resolve({}) }),
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(bundleSource, sandbox, { filename: 'client.js' })
  assert.ok(registered !== null, 'bundle 调用了 __ModuleLoader__.load(...)')
  assert.equal(registered.id, 'dsh-vyra-agent-team', '登记在我们的 entry id 上')
  assert.equal(typeof registered.factory, 'function', '条目是一个 factory(require)')
  // factory 是懒的：宿主真正 `create()` 时才求值。这里手动求一次。
  const exports = registered.factory((name) => {
    if (name === 'react') return createReactStub()
    throw new Error('unexpected require(' + name + ')')
  })
  assert.equal(typeof exports.apply, 'function', '求值结果上有 apply()')
  return exports
}

test('★ 装配：apply() 把 OverlayPanel 注册进 shell.overlay，id 是我们自己的', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())

  const entry = host.overlayEntry()
  assert.ok(entry !== null, '★ shell.overlay 必须有我们那一格（没有它浮层永远不会出现）')
  assert.equal(typeof entry.component, 'function', '浮层是个组件')
  assert.equal(entry.descriptor.id, 'agent-team.activity', '★ id 必须是自己的：复用宿主已有的 id 会替换掉别人那一格')
  assert.equal(entry.descriptor.order, 70, '排在 experts-panel(60) 之后、录屏(90) 之前')
})

test('★ 装配：浮层是独立的 inject —— 它挂了不该带走主面板', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  assert.equal(host.entriesOf('main').length, 1, '主面板还在')
  assert.equal(host.entriesOf('sidebar.panellist').length, 1, '侧栏还在')
  assert.equal(host.entriesOf('shell.overlay').length, 1, '浮层只有一格')
})

test('★ 渲染：没有当前会话（useSessions 缺失）→ 浮层回 null，不猜一个会话', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const Overlay = host.overlayEntry().component
  // 宿主没给 useSessions（老版本 / 测试装配）：`currentSessionOf` 必须回 null。
  assert.equal(Overlay({}), null)
  assert.equal(Overlay({ useSessions: () => ({ byId: {}, list: {} }) }), null, '会话列表是空的 → 也不显示')
})

test('★ 渲染：属于**别的**会话 → null（门控真的生效，不是只写在注释里）', () => {
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const Overlay = host.overlayEntry().component
  // 一条与任何团队都无关的当前会话：不该显示任何东西。
  const tree = Overlay({ useSessions: () => ({ current: 'some-other-session' }) })
  assert.equal(tree, null, '★ 别的会话不该看到这支团队的浮层')
})

test('★ 渲染：该显示时画得出来（不抛错、给出元素树）', () => {
  // 这条走的是"真的有当前会话 + 真的有一个属于它的团队"那条路。数据源（`data.js`）
  // 在 Node 里没有 fetch，所以快照是空的 —— 那时浮层同样回 null，**但必须不抛错**。
  // 抛错会让整个 `shell.overlay` 层崩掉（它是根作用域的，宿主没有错误边界兜它）。
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, createReactStub())
  const Overlay = host.overlayEntry().component
  assert.doesNotThrow(() => Overlay({ useSessions: () => ({ current: 'agent-team-task-abc' }) }))
})

test('★ 渲染：hook 数量两次渲染必须一致（useMemo 不执行 ≠ 可以少调 hook）', () => {
  // 上一版把 `props.useSessions()` 写在 `useMemo` 的工厂里：依赖没变时工厂不执行，
  // 于是第二次渲染会少调一个 hook —— React 抛 `Rendered fewer hooks than expected`
  // （生产包 #300），整个 `shell.overlay` 条目被摘掉。这条钉住"每次渲染 hook 数相同"。
  let calls = 0
  const memoCache = new Map()
  const react = {
    createElement: h,
    useState: (initial) => { calls += 1; return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useMemo: (factory, deps) => {
      calls += 1
      const key = String(deps)
      if (!memoCache.has(key)) memoCache.set(key, factory())
      return memoCache.get(key)
    },
    useEffect: () => { calls += 1 },
    useRef: (initial) => { calls += 1; return { current: initial } },
  }
  const index = loadApply()
  const host = createHostCtx()
  index.apply(host.ctx, react)
  const Overlay = host.overlayEntry().component
  // 宿主 hook 也算一个 hook：它被少调一次，React 看到的就是"少了一个 hook"。
  const props = { useSessions: () => { calls += 1; return { current: 'agent-team-task-abc' } } }
  calls = 0
  Overlay(props)
  const first = calls
  assert.ok(first > 0, '渲染确实走了一遍')
  calls = 0
  Overlay(props)
  assert.equal(calls, first, '★ 两次渲染的 hook 调用数必须相同，否则 React 直接抛 #300')
})

test('★ 源码：浮层根节点点击穿透，否则一块透明层会盖住整个应用', () => {
  // 宿主的 `shell.overlay` 整层是 click-through，但插件自己铺一层全屏 div 会把它盖死。
  // 这条钉的是**产品代码**里的那个样式（用例里的渲染不跑 CSS）。
  const src = readFileSync(new URL('lib/client/overlay-view.js', ROOT), 'utf8')
  assert.match(src, /pointerEvents: 'none'/u, '★ 根节点必须 pointer-events:none')
  assert.match(src, /pointerEvents: 'auto'/u, '★ 面板本体要收回点击')
})
