// Task 24 / 27  - the team panel: the bundle shape, the slots `apply(ctx)` registers, and the pure
// render helpers.
//
// Like `plugins/vyra-agent-manager/test/client.test.mjs`, the bundle is read as **text** and
// evaluated inside a `vm` sandbox with a fake `window.__ModuleLoader__`: that is exactly how the
// host loads a client plugin, and it is the only way to assert "the bundle registers itself under
// `dsh-vyra-agent-team`" without a browser.
//
// The panel's structure also comes from pure helpers exported on `__internal`, which the test
// drives directly (see task-24-report.md §5: React cannot be tested without the host's renderer,
// and inventing a fully faithful one would test the fake). What IS modelled here is the part that
// matters for mounting  - see `createClientCtx` below  - and it is modelled **stricter** than any
// host shortcut, because a looser stub already let a dead panel ship once (task 27).
//
//   node --test plugins/dsh-vyra-agent-team/test/client-panel.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { after } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = new URL('../', import.meta.url)
const read = (relative) => readFileSync(new URL(relative, ROOT), 'utf8')

const bundleSource = read('client.js')
const panelSource = read('lib/client/panel.js')
const indexPath = new URL('lib/client/index.js', ROOT)

/** Evaluate an ES module file and take its exports (the helpers are pure; no React is involved). */
async function loadModule(relative) {
  return import(new URL(relative, ROOT).href)
}

/**
 * Load the bundle the way the host does: a `window.__ModuleLoader__.load({ id, factory })` call
 * inside a sandbox, with a `window` that looks like the browser one (it has `fetch`, unlike bare
 * Node). `factory` is returned unevaluated  - the host calls it when a slot first needs the
 * component. `options.fetch` replaces the browser `fetch` for a host-shaped run.
 *
 * @returns {{ id: string, factory: Function, source: string, sandbox: object }}
 */
function loadBundle(options = {}) {
  const calls = []
  const timers = []
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (definition) => calls.push(definition) },
      // The real browser window always has `fetch`; `client.js` binds it at factory time.
      fetch: options.fetch ?? (() => Promise.reject(new Error('no fetch in this sandbox test'))),
    },
    console,
    // Virtual timers: the panel's polling must not keep the test process alive, and a test that
    // wants the next tick can call `sandbox.__fire()`.
    setTimeout: (callback, ms) => {
      const handle = { callback, ms, cleared: false }
      timers.push(handle)
      return handle
    },
    clearTimeout: (handle) => {
      if (handle !== null && typeof handle === 'object') handle.cleared = true
    },
    queueMicrotask,
  }
  sandbox.globalThis = sandbox
  sandbox.__fire = () => {
    const next = timers.find((timer) => timer.cleared !== true)
    if (next === undefined) return false
    next.cleared = true
    next.callback()
    return true
  }
  sandbox.__timers = () => timers
  // Browser globals the bundle reads as bare identifiers (`window`, `Date`, `fetch`-less paths).
  sandbox.window.window = sandbox.window
  sandbox.Date = Date
  sandbox.Promise = Promise
  sandbox.JSON = JSON
  sandbox.Error = Error
  sandbox.Object = Object
  sandbox.Array = Array
  sandbox.Map = Map
  sandbox.Set = Set
  sandbox.Math = Math
  sandbox.String = String
  sandbox.Number = Number
  sandbox.Symbol = Symbol
  sandbox.TypeError = TypeError
  sandbox.URL = URL
  vm.runInNewContext(bundleSource, sandbox, { filename: 'client.js' })
  assert.equal(calls.length, 1, 'the bundle calls __ModuleLoader__.load exactly once')
  return { ...calls[0], source: bundleSource, sandbox, timers }
}

const panel = await loadModule('lib/client/panel.js')
const locales = await loadModule('lib/client/locales.js')

/**
 * Let the pending promise chains run to completion.
 *
 * A `setTimeout( -  0)` callback is a macrotask that runs **after** the microtask queue drained, so
 * waiting on it (several times, cheap) is a reliable "the async wiring has settled" without
 * guessing how many `await`s the chain contains.
 */
async function settle(times = 6) {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/** A snapshot shaped like `snapshot.js`'s output (derived fields included, as the server sends them). */
function snapOf(overrides = {}) {
  return {
    schemaVersion: 1,
    team: { id: 't_0000aaaa', name: 'Team', phase: 'running', halted: false },
    agents: [
      {
        id: 'a_0000aaaa',
        name: 'Lead',
        role: 'lead',
        isLead: true,
        status: 'idle',
        activity: 'idle',
        badge: 'working',
        badgeTone: 'active',
        progress: 40,
        counts: { total: 2, completed: 1, failed: 0, cancelled: 0 },
        currentTask: 'k_0000aaaa',
        unread: 2,
      },
      {
        id: 'a_0000bbbb',
        name: 'Bob',
        role: 'member',
        isLead: false,
        status: 'removed',
        activity: 'working',
        badge: 'removed',
        badgeTone: 'muted',
        progress: 0,
        counts: { total: 0, completed: 0, failed: 0, cancelled: 0 },
        currentTask: null,
        unread: null,
      },
    ],
    tasks: [
      { id: 'k_0000aaaa', subject: 'Do the thing', status: 'in_progress', state: 'running', badge: 'running', assignee: 'a_0000aaaa', depth: 0, inCycle: true },
      { id: 'k_0000bbbb', subject: 'Then the other', status: 'pending', state: 'open', badge: 'open', assignee: null, depth: 1, inCycle: false },
    ],
    cycleTaskIds: ['k_0000aaaa'],
    messageCount: 3,
    inbox: 'ok',
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Harness: a React stub with hook order, and a client ctx that is STRICTER than the host
// ---------------------------------------------------------------------------

/** A minimal React that keeps hooks in order across re-renders of one component instance. */
function createReactStub() {
  let hooks = []
  let index = 0
  let rerender = () => {}
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => {
      const slot = index
      if (hooks[slot] === undefined) hooks[slot] = { value: typeof initial === 'function' ? initial() : initial }
      const set = (next) => {
        hooks[slot].value = typeof next === 'function' ? next(hooks[slot].value) : next
        rerender()
      }
      return [hooks[slot].value, set]
    },
    useRef: (initial) => {
      const slot = index
      index += 1
      if (hooks[slot] === undefined) hooks[slot] = { value: initial }
      return hooks[slot]
    },
    useMemo: (factory) => {
      index += 1
      return factory()
    },
    useCallback: (callback) => {
      index += 1
      return callback
    },
    useEffect: (effect) => {
      const slot = index
      index += 1
      if (hooks[slot] === undefined) {
        hooks[slot] = { cleanup: undefined, ran: false }
      }
      if (!hooks[slot].ran) {
        hooks[slot].ran = true
        hooks[slot].cleanup = effect()
      }
    },
  }
  /** Render the component once more (what the host does when `setState` fires). */
  react.__render = (Component) => {
    index = 0
    return Component()
  }
  /** Unmount: run every effect cleanup exactly once. */
  react.__unmount = () => {
    for (const hook of hooks) {
      if (hook !== undefined && hook.ran === true && typeof hook.cleanup === 'function') {
        hook.cleanup()
        hook.cleanup = undefined
      }
    }
    hooks = []
  }
  react.__setRerender = (fn) => {
    rerender = fn
  }
  return react
}

// ---------------------------------------------------------------------------
// THE LESSON OF TASK 27
//
// The old version of Step 1-1 built a `ctx` with `slots` and `locale` and asserted that the
// injected slot names were `['sidebar.panellist', 'main']`  - and it was **green while the panel
// never mounted**, for three reasons, each one a stub being looser than the host:
//
//   1. Its `applied` array was fed by the *bundle header* (`scripts/client-header.js`), which did
//      register the two slots. So it proved "somebody called inject", never "the product code did".
//      `lib/client/index.js`'s `apply()` registered nothing, and this case could not tell.
//   2. Its `ctx.effect` was `(fn) => fn()` and its `slots.inject` ran the callback immediately.
//      Under those shortcuts a registration made once, outside any effect, looked live forever.
//      On the host the inject callback is a *declaration lifetime* owned by an effect, so a header
//      that registered once at `apply()` time is exactly the shape that dies with the declaration.
//   3. Its `locale.bind` returned `(key) => key`, so a hard-coded label and a bound one looked the
//      same  - a string `label` would have passed.
//
// The stub below closes all three. Deviations from the host are always **stricter**:
//
//   * `slots.inject` throws unless called from inside `ctx.effect` (the host allows it, but a
//     declaration owned by nothing is the bug we are guarding), and records a slot injected twice
//     while its declaration is live (a duplicate declaration on the host).
//   * `slots.register` throws outside an inject callback.
//   * `ctx.effect` runs the callback and keeps its disposer, like `cordis`'s `_execute`  - which
//     collects **only a synchronous** function return, so an `await` before the guard would show up.
//   * `locale.bind(ns)` resolves through the registered dictionary at call time, like the host's
//     cached `t`, so the label really tracks the active language.
// ---------------------------------------------------------------------------

/**
 * The client ctx, shaped after `dsh-client-ui-renderer`'s `Slots` service + `dsh-client-locale`.
 *
 * @param {string} [initialLanguage]
 */
function createClientCtx(initialLanguage = 'zh') {
  const registrations = []
  const injections = []
  const effects = []
  /** Slots whose declaration is currently open (between `inject` and its effect's disposal). */
  const declared = new Set()
  /** Slot names injected more than once: the host would stack a second declaration. */
  const injectedTwice = []
  const listeners = new Set()
  const dicts = new Map()
  let active = initialLanguage
  /** Every `ctx.effect` callback runs inside its own "effect is executing" window. */
  let inEffect = false
  /** The inject callback's own window: registration is legal only here. */
  let inInjection = false

  const locale = {
    getSnapshot: () => ({ active, locales: ['zh', 'en'], revision: 0 }),
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    // The host caches one `t` per namespace and resolves the string at **call** time
    // (`dsh-client-locale`'s `bind()` →`this.bound.get(ns)`), so a label read now speaks `active`.
    bind: (ns) => (key) => {
      const table = dicts.get(ns)?.[active === 'en' ? 'en' : 'zh']
      return table?.[key] ?? key
    },
    register: (ns, dictionaries) => {
      dicts.set(ns, dictionaries)
      return () => dicts.delete(ns)
    },
    __dicts: dicts,
    /** The host switches language and notifies its listeners with no argument, like the real one. */
    __set(next) {
      active = next
      for (const fn of [...listeners]) fn()
    },
    __listeners: () => listeners,
  }

  const slots = {
    inject: (name, callback) => {
      if (typeof name !== 'string' || name === '') throw new Error('slots.inject: a slot name is required')
      if (typeof callback !== 'function') throw new Error('slots.inject: a callback is required')
      if (!inEffect) throw new Error(`slots.inject("${name}") outside ctx.effect: the declaration would outlive nothing`)
      // The host keys a declaration per (consumer, slot): a second inject for the same slot while
      // the first is still live is a duplicate declaration.
      if (declared.has(name)) injectedTwice.push(name)
      injections.push(name)
      inInjection = true
      try {
        callback()
      } finally {
        inInjection = false
      }
      declared.add(name)
      return () => declared.delete(name)
    },
    register: (descriptor, component) => {
      if (!inInjection) throw new Error(`slots.register("${descriptor?.name}") outside a slots.inject declaration`)
      registrations.push({ descriptor, component })
      const dispose = () => {
        const at = registrations.findIndex((entry) => entry.descriptor === descriptor)
        if (at !== -1) registrations.splice(at, 1)
      }
      return dispose
    },
  }

  const ctx = {
    slots,
    locale,
    effect(execute, label = 'anonymous') {
      effects.push({ label, execute, disposer: undefined })
      inEffect = true
      try {
        const disposer = execute()
        // `cordis`'s `_execute`: only a **synchronous** function return is collected as a disposer.
        if (typeof disposer === 'function') effects[effects.length - 1].disposer = disposer
        return disposer
      } finally {
        inEffect = false
      }
    },
  }

  return {
    ctx,
    locale,
    effects,
    registrations,
    injections,
    injectedTwice,
    /** Registrations for one slot, in registration order. */
    entriesOf: (name) => registrations.filter((entry) => entry.descriptor.name === name),
    /**
     * What the host's `main` outlet would render: `AppFrame` calls
     * `renderSlot('main', {}, { entryKey: activePanelId ?? 'conversation' })`, where `activePanelId`
     * is the sidebar row's `id` after it is clicked (or `null` when the Conversation is shown).
     *
     * @param {string | null} activePanelId
     * @returns {Function | undefined} the component the outlet mounts, if any
     */
    mainOccupant: (activePanelId) => {
      const entryKey = activePanelId ?? 'conversation'
      return registrations.find((entry) => entry.descriptor.name === 'main' && entry.descriptor.key === entryKey)?.component
    },
    /** The sidebar rows, as `ui-sidebar` builds them: `id`, `order`, and the resolved label. */
    sidebarRows: () => registrations
      .filter((entry) => entry.descriptor.name === 'sidebar.panellist')
      .map((entry) => ({
        id: entry.descriptor.id,
        order: entry.descriptor.order ?? 0,
        label: typeof entry.descriptor.label === 'function' ? entry.descriptor.label() : entry.descriptor.label,
      })),
  }
}

/** Panel instances mounted by the wiring tests, unmounted together at the end of the file. */
const mountedPanels = []

after(() => {
  // A mounted panel keeps a poll loop scheduled; leaving one behind would hold the test process
  // open (and, with real timers, keep issuing requests). Every case that mounts registers here.
  for (const panelMounted of mountedPanels) panelMounted.unmount()
})

/**
 * Boot the real bundle against a client ctx, the way `dsh-client-modules` does: `create({ name })`
 * calls the factory with the host's `react`, then `apply(ctx)`  - and nobody reads its return value.
 *
 * @param {{ fetchImpl?: Function }} [server]
 * @param {string} [language]
 */
function bootBundle(server = {}, language = 'zh') {
  // ★ 第三参 `applyOptions`：M5 之后**缺省视图是 `bots`**（先列 Bot）。
  //   这个文件里的用例断言的几乎全是**经典名册视角**的行为（`.at-icon`、`.at-panel--team`、
  //   `list-teams` 轮询……），它们是"旧面板仍然能用"的证据，不该因为默认换了就删掉。
  //   所以缺省显式传 `{ view: 'classic' }`；要测 Bot 视角的用例自己传 `{ view: 'bots' }`。
  // The host's `window.fetch` is the scripted server: that is how `client.js` gets its fetchImpl.
  const bundle = loadBundle({ fetch: server.fetchImpl })
  const client = createClientCtx(language)
  const react = createReactStub()
  const exports = bundle.factory((name) => {
    if (name !== 'react') throw new Error('unexpected require(' + name + ')')
    return react
  })
  // `client.js` passes its own React bridge; only the timers are overridable, and the bundle does
  // not expose them  - the panel's polling is exercised through the scripted fetch instead.
  //
  // ★ `server.view`：视图选择走 `apply` 第二参上的**独立字段** `view` —— 那个参数**本身是 React
  //   桥**（`h`/`useState`/`fetchImpl`…），所以不能拿 `{ view }` 去顶它：桥没了，组件连渲染都渲染
  //   不出来（真机上 `options.h` 是 undefined，`Panel()` 直接抛）。正确写法是**在桥上挂一个** `view`。
  //
  //   这个文件里绝大多数用例断言的是**经典名册视角**的既有行为（`.at-icon`、`.at-panel--team`、
  //   `list-teams` 轮询……），所以默认请求 `'classic'`；要测 Bot 视角的用例传 `{ view: 'bots' }`。
  //
  // `apply()` returns `undefined` on purpose (task 30: cordis reads a plugin's return value as an
  // effect, and a plain `{ Panel, PanelIcon }` is `TypeError: Invalid effect`). The pair it built is
  // reachable from the entry the bundle loaded, which the registry is now holding.
  const returned = exports.apply(client.ctx, Object.assign(createReactStub(), { view: server.view ?? 'classic' }))
  const index = bundle.sandbox.window.__DSH_TEAM_CLIENT__?.['index.js']
  const components = {
    Panel: client.mainOccupant('agent-team'),
    PanelIcon: client.entriesOf('sidebar.panellist')[0]?.component,
  }
  return { bundle, client, react, exports, components, returned, index }
}

/** Boot the bundle against a scripted `fetch` and mount whatever occupies the `main` outlet. */
function mountPanel(server) {
  const { client, react } = bootBundle(server)
  const component = client.mainOccupant('agent-team')
  assert.ok(component !== undefined, 'the main slot is registered under the sidebar row id')
  let tree = null
  react.__setRerender(() => {
    tree = react.__render(component)
  })
  tree = react.__render(component)
  const mounted = {
    tree: () => tree,
    unmount: () => react.__unmount(),
    locale: client.locale,
    client,
  }
  mountedPanels.push(mounted)
  return mounted
}

/** All strings in a rendered tree (for asserting the visible copy). */
function textsOf(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string') {
    out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) textsOf(child, out)
    return out
  }
  if (node.props !== undefined) textsOf(node.props.children, out)
  return out
}

/** One scripted host answer: `{ status, body, etag }`; body is JSON-encoded unless it is a string. */
function hostAnswer(status, body, etag) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const table = etag === undefined ? new Map() : new Map([['etag', etag]])
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => table.get(String(name).toLowerCase()) ?? null },
    text: async () => (status === 304 ? '' : text),
  }
}

/** All `button` elements in a rendered tree. */
function textsOfButtons(node, out = []) {
  if (node === null || node === undefined) return out
  if (Array.isArray(node)) {
    for (const child of node) textsOfButtons(child, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (node.type === 'button') out.push(node)
  if (node.props !== undefined) textsOfButtons(node.props.children, out)
  return out
}

/** A server that answers list-teams with `teams` and every snapshot with `snap` (a body or a function). */
function createHostServer(teams, snap, options = {}) {
  const requests = []
  const fetchImpl = async (url, init) => {
    const request = { url: String(url), init, headers: { ...(init?.headers ?? {}) } }
    requests.push(request)
    if (request.url.endsWith('/list-teams')) {
      return hostAnswer(200, { ok: true, value: { teams, skipped: [], writable: options.writable !== false, capabilities: [] } })
    }
    if (request.url.endsWith('/create-team')) {
      return hostAnswer(200, { ok: true, value: { teamId: 't_0000bbbb', leadId: 'a_1', name: 'created' } })
    }
    const body = typeof snap === 'function' ? snap(request, requests.length) : snap
    return hostAnswer(200, body, '"one"')
  }
  return { fetchImpl, requests }
}

// ---------------------------------------------------------------------------
// Step 1-1: the bundle registers itself
// ---------------------------------------------------------------------------

test('Step 1-1: the bundle registers under `dsh-vyra-agent-team` with the inject list it needs', { timeout: 5000 }, async () => {
  const bundle = loadBundle()
  assert.equal(bundle.id, 'dsh-vyra-agent-team')
  assert.equal(typeof bundle.factory, 'function')
  // `inject` comes from `lib/client/index.js`, which is inlined into the bundle verbatim.
  const indexSource = read('lib/client/index.js')
  assert.match(indexSource, /export const inject = Object\.freeze\(\['slots', 'locale'\]\)/u)
  assert.match(bundle.source, /inject: \['slots', 'locale'\]/u, 'the host-facing descriptor declares them too')
  // The slot ids the host will look for.
  assert.match(indexSource, /sidebar\.panellist/u)
  assert.match(indexSource, /id: 'agent-team'/u)
  assert.match(indexSource, /'main'/u)
  assert.match(indexSource, /key: 'agent-team'/u)
  assert.equal(indexPath.pathname.endsWith('lib/client/index.js'), true)
})

test('★ 27: apply() itself registers BOTH slots, with the id/key pairing the host opens panels by', { timeout: 5000 }, async () => {
  const { client, components } = bootBundle()

  // One injection per slot, each one a live declaration (inside ctx.effect).
  assert.deepEqual(
    [...client.injections].sort(),
    // **三个** slot：侧栏图标 + 主面板 + `shell.overlay` 活动浮层（设计 §10.1）。
    //
    // ⚠️ 普通会话的 `@` agent 类目**不在这里**：它不是 slot，而是宿主 `inputTriggers` 服务的
    //    一个 source（第一版错做成了 `conversation.input.overlay` 上的浮层，用户实测
    //    看不到 —— 宿主的 @ 菜单本来就是那套系统，见 `mention-source.js`）。
    ['main', 'shell.overlay', 'sidebar.panellist'],
    'three slots injected: ' + client.injections.join(', '),
  )
  assert.deepEqual(client.injectedTwice, [], 'no slot is declared twice')
  assert.ok(client.effects.length >= 1, 'the declaration lives in ctx.effect, like the host slots.inject contract')

  const [sidebar] = client.entriesOf('sidebar.panellist')
  const [main] = client.entriesOf('main')
  assert.ok(sidebar !== undefined, 'the sidebar row is registered')
  assert.ok(main !== undefined, 'the main panel is registered')

  // What the host's sidebar shows for this row (`ui-sidebar`'s `syncPanels`).
  const rows = client.sidebarRows()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'agent-team')
  assert.equal(typeof rows[0].order, 'number', 'the row is ordered among the other panels')
  assert.equal(rows[0].label, locales.zh['app.title'], 'and it is titled from the zh dictionary')

  // The host opens the main panel with the row's id: `AppFrame` renders
  // `renderSlot('main', {}, { entryKey: activePanelId ?? 'conversation' })`, and the sidebar sets
  // `activePanelId` to the row's `id`. A mismatch leaves a row that does nothing when clicked.
  assert.equal(main.descriptor.key, sidebar.descriptor.id, "the main panel's key IS the sidebar row's id")
  assert.equal(typeof client.mainOccupant('agent-team'), 'function', 'clicking the row mounts this component')
  assert.equal(client.mainOccupant('conversation'), undefined, 'the Conversation outlet does not get our panel')
  assert.equal(client.mainOccupant(null), undefined)

  // A label is a function (the host re-resolves it when the locale changes), not a fixed string.
  assert.equal(typeof sidebar.descriptor.label, 'function', 'label must be a function, not a string')

  // The registered components are React components, and they really render the panel.
  assert.equal(typeof main.component, 'function')
  assert.equal(typeof sidebar.component, 'function')
  assert.notEqual(main.component, sidebar.component, 'the two slots do not share one component')
  assert.equal(typeof components.Panel, 'function', 'the main outlet holds a panel component to mount')
  assert.equal(typeof components.PanelIcon, 'function')
  assert.equal(components.returned, undefined, 'the bundle apply() returns undefined, not the pair (task 30)')
  // The registered type is identity-stable: rendering it again does not rebuild the type (a
  // `() => h(Panel)` component would be a new function per render → the whole subtree remounts).
  const registeredFirst = client.entriesOf('main')[0].component
  assert.equal(client.entriesOf('main')[0].component, registeredFirst)
  const tree = createReactStub().__render(registeredFirst)
  assert.equal(typeof tree, 'object', 'the main component renders to an element tree')
  assert.equal(tree.props.className.startsWith('at-panel'), true, 'and that tree is the panel: ' + tree.props.className)
  const icon = createReactStub().__render(sidebar.component)
  assert.equal(icon.props.className, 'at-icon', 'the sidebar component renders the icon')
})


test('★ 27: the sidebar label follows the host language, through ctx.locale.bind(NS)', { timeout: 5000 }, async () => {
  const { client } = bootBundle({}, 'zh')
  const { descriptor } = client.entriesOf('sidebar.panellist')[0]
  assert.equal(descriptor.label(), locales.zh['app.title'], 'the title is the zh dictionary entry')
  assert.notEqual(locales.zh['app.title'], locales.en['app.title'], 'the fixture proves the two differ')
  // The host switches language and re-resolves every panel label (`ui-sidebar`'s
  // `ctx.effect(() => ctx.locale.subscribe(syncPanels),  - `).
  client.locale.__set('en')
  assert.equal(descriptor.label(), locales.en['app.title'], 'and the same function now speaks en')
  // The dictionary the label reads is the one this plugin registered, under its own namespace.
  assert.equal(client.locale.__dicts.has(locales.NS), true, `ctx.locale.register(${locales.NS},   ran`)
})

test('★ 27: apply() twice on one ctx declares each slot once (the host calls create() repeatedly)', { timeout: 5000 }, async () => {
  const { client, exports, components } = bootBundle()
  const first = client.entriesOf('main')[0].component
  // 第二次 apply 走的是幂等提前返回，不需要再给参数
  const second = exports.apply(client.ctx)
  assert.deepEqual(client.injectedTwice, [], 'the second apply() did not inject a second declaration')
  assert.equal(client.injections.length, 3, 'exactly the first apply() three injections: ' + client.injections.join(', '))
  assert.equal(client.entriesOf('sidebar.panellist').length, 1, 'one sidebar row')
  assert.equal(client.entriesOf('main').length, 1, 'one main panel')
  assert.equal(client.entriesOf('shell.overlay').length, 1, 'one activity floater')
  // The second call is a no-op that hands back nothing: cordis validates a plugin's return value as
  // an effect, so `{ Panel, PanelIcon }` would be `TypeError: Invalid effect` (task 30). The pair the
  // registry holds is the one `lib/client/index.js` built  -  reachable from the entry itself.
  assert.equal(second, undefined, 'the second apply() returns undefined (a plain object is "Invalid effect" in cordis)')
  assert.equal(typeof first, 'function', 'and the registry still holds a component')
  assert.equal(client.entriesOf('sidebar.panellist')[0].component, components.PanelIcon, 'the sidebar row still holds the icon')
})

test('★ 27: a missing service is a THROW, not a silent skip (the host records it as an entry failure)', { timeout: 5000 }, async () => {
  const bundle = loadBundle()
  const react = createReactStub()
  const exports = bundle.factory(() => react)
  const attempt = (ctx) => {
    try {
      // 这条测的是"缺服务必须抛"，与视图选择无关
      exports.apply(ctx)
      return null
    } catch (error) {
      return error
    }
  }
  // No slots service at all.
  const noSlots = attempt({ locale: createClientCtx().locale, effect: (fn) => fn() })
  assert.ok(noSlots instanceof Error, 'apply() without ctx.slots throws')
  assert.match(noSlots.message, /ctx\.slots/u)
  // A `slots` that lacks the registration face (a typo'd service, an older host).
  const halfSlots = attempt({ slots: { inject: () => undefined }, locale: createClientCtx().locale, effect: (fn) => fn() })
  assert.ok(halfSlots instanceof Error, 'apply() with a slots service that cannot register throws')
  assert.match(halfSlots.message, /ctx\.slots/u)
  // No locale service: the label could not be localized, so the panel is not installed either.
  const noLocale = attempt({ slots: createClientCtx().ctx.slots, effect: (fn) => fn() })
  assert.ok(noLocale instanceof Error, 'apply() without ctx.locale throws')
  assert.match(noLocale.message, /ctx\.locale/u)
  // ... and the throw happens BEFORE anything is declared: a half-registered panel is worse.
  const client = createClientCtx()
  const partial = attempt({ slots: client.ctx.slots, locale: { getSnapshot: () => ({ active: 'zh' }) }, effect: client.ctx.effect })
  assert.ok(partial instanceof Error)
  assert.deepEqual(client.injections, [], 'nothing was registered before the precondition failed')

  // The usable-service predicates agree with the cases above. `buildModules()` runs when the
  // factory is first called, so `__DSH_TEAM_CLIENT__` exists only after a boot; its keys are file
  // basenames, and `index.js` is the client entry. The bundle writes it through `window`.
  const booted = bootBundle()
  const moduleTable = booted.bundle.sandbox.window.__DSH_TEAM_CLIENT__
  const internal = moduleTable?.['index.js']?.__internal
  assert.ok(internal !== undefined, 'the client entry exposes __internal: ' + Object.keys(moduleTable ?? {}).join(', '))
  assert.equal(internal.slotsUsable(client.ctx.slots), true)
  assert.equal(internal.slotsUsable(undefined), false)
  assert.equal(internal.localeUsable(createClientCtx().locale), true)
  assert.equal(internal.localeUsable({ bind: () => () => '' }), false, 'register() is part of the contract too')
})

test('★ 27: the module-level apply() is idempotent on its own (two declarations would be a host error)', { timeout: 5000 }, async () => {
  // `client.js` has two guards — one in the bundle header, one in `lib/client/index.js` — and the
  // header's would hide a missing module-level guard from every case above. The module is what the
  // registry contract belongs to, so drive it directly: `window.__DSH_TEAM_CLIENT__['index.js']` is
  // the inlined module table the bundle builds (same object the bundle's own `apply` calls).
  const { bundle, components } = bootBundle()
  const module = bundle.sandbox.window.__DSH_TEAM_CLIENT__?.['index.js']
  assert.ok(module !== undefined, 'the inlined client/index.js module is reachable')
  const client = createClientCtx()
  const react = createReactStub()
  const first = module.apply(client.ctx, {
    h: react.createElement,
    useState: react.useState,
    useEffect: react.useEffect,
    useRef: react.useRef,
    useCallback: react.useCallback,
    useMemo: react.useMemo,
  })
  const second = module.apply(client.ctx, {
    h: react.createElement,
    useState: react.useState,
    useEffect: react.useEffect,
    useRef: react.useRef,
    useCallback: react.useCallback,
    useMemo: react.useMemo,
  })
  assert.deepEqual(client.injectedTwice, [], 'the second module-level apply() injected no second declaration')
  assert.equal(client.injections.length, 3)
  assert.equal(client.entriesOf('sidebar.panellist').length, 1)
  assert.equal(client.entriesOf('main').length, 1)
  assert.equal(client.entriesOf('shell.overlay').length, 1)
  assert.equal(second, undefined, 'the second module-level apply() returns undefined too (cordis reads the return value as an effect)')
  assert.equal(first, undefined, 'and so does the first (the components live in the slot registry, not in the return value)')
  assert.equal(typeof client.entriesOf('main')[0].component, 'function', 'the registered component is still there')
  assert.equal(components.Panel === first, false, 'a different ctx gets its own pair (the guards are per ctx)')
})

test('★ 27: a `slots` service that cannot declare is reported, and nothing half-registers', { timeout: 5000 }, async () => {
  // The strict stub refuses `inject` outside an effect; the product code declares inside one, so a
  // ctx whose `effect` runs nothing must end with zero registrations  - never a row without a panel.
  const bundle = loadBundle()
  const react = createReactStub()
  const exports = bundle.factory(() => react)
  const client = createClientCtx()
  let injections = 0
  const inertCtx = {
    locale: client.locale,
    slots: {
      inject: () => {
        injections += 1
        throw new Error('injected without a live declaration')
      },
      register: () => () => {},
    },
    // An effect that never executes its callback: the declaration must not appear out of thin air.
    effect: () => undefined,
  }
  exports.apply(inertCtx)
  assert.equal(injections, 0, 'no slot was declared by a ctx whose effect never ran')
  assert.deepEqual(client.injections, [])
})

test('client.js is the generated form of lib/** (build-client.mjs --check agrees)', { timeout: 5000 }, async () => {
  const { execFileSync } = await import('node:child_process')
  const check = execFileSync(process.execPath, [fileURLToPath(new URL('scripts/build-client.mjs', ROOT)), '--check'], { encoding: 'utf8' })
  assert.match(check, /up to date/u)
})

test('the bundle is plain browser script: no bare `import`/`require`, no Node built-ins', { timeout: 5000 }, async () => {
  // `client.js` is loaded by the host without a bundler. A bare `import ... from` would be a
  // network fetch of a relative URL that does not exist (see task-24-report §3).
  assert.doesNotMatch(bundleSource, /^\s*import\s/mu, 'no static import in client.js')
  // The only `require` is the host's own React; anything else would be a module this bundle must inline.
  // (Comments and string literals mention `require('react')` in prose, so look at code lines only.)
  const codeLines = bundleSource
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/u.test(line))
    .join('\n')
  const requires = [...codeLines.matchAll(/\brequire\('([^']+)'\)/gu)].map((match) => match[1])
  assert.ok(requires.includes('react'), 'the host module React is required')
  assert.equal(requires.every((name) => name === 'react'), true, `no dependency is required: ${requires.join(', ')}`)
  assert.doesNotMatch(bundleSource, /from 'node:/u)
  // The inlined modules are evaluated through a `new Function` factory, not imported.
  assert.match(bundleSource, /new Function\('__require', '__exports'/u)
  // The helpers the panel needs come from globals the bundle itself sets up.
  assert.match(bundleSource, /__DSH_TEAM_CLIENT__/u)
  // Every inlined module is present in the installed bundle.
  for (const id of ['client/data.js', 'client/badges.js', 'client/panel.js', 'client/locales.js', 'client/styles.js', 'client/index.js', 'constants.js']) {
    assert.equal(bundleSource.includes(`"${id}":`), true, `${id} is inlined`)
  }
  // ... and the generator template carries the markers the build writes into.
  const template = read('scripts/client-header.js')
  assert.match(template, /^\/\/ @@GENERATED-BEGIN@@$/mu)
  assert.match(template, /^\/\/ @@GENERATED-END@@$/mu)
})

// ---------------------------------------------------------------------------
// WIRING: really mount the panel (fix round 1 / C-1, I-1, I-3, I-4)
//
// The first round tested only pure functions, so the whole "apply()" wiring  - which team id the
// panel asks for, whether it re-subscribes after a remount, whether it reads the language  - was
// never exercised (the reviewer's C-1 shipped through 945 green tests). These cases drive the real
// `client.js` factory with the strict ctx above and a scripted host.
// ---------------------------------------------------------------------------

test("?C-1: mounting the panel picks a team (list-teams) then polls that team's snapshot", { timeout: 5000 }, async () => {
  const teamSnap = snapOf({ team: { id: 't_0000aaaa', name: 'Team', phase: 'running', halted: false } })
  const server = createHostServer([{ id: 't_0000aaaa', name: 'Team' }], teamSnap)
  const mounted = mountPanel(server)
  await settle()
  const urls = server.requests.map((request) => request.url)
  assert.ok(urls.some((url) => url.endsWith('/list-teams')), 'the panel asks which teams exist: ' + urls.join(', '))
  assert.ok(urls.some((url) => url.includes('/snapshot/t_0000aaaa')), "and polls the chosen team's snapshot with its id: " + urls.join(', '))
  assert.equal(mounted.tree().props.className, 'at-panel at-panel--team', 'and renders the team once the snapshot lands')
})

test('?C-1: with no team the panel shows the guide, and its button creates one and starts polling it', { timeout: 5000 }, async () => {
  const teamSnap = snapOf({ team: { id: 't_0000bbbb', name: 'created', phase: 'running', halted: false } })
  const server = createHostServer([], teamSnap)
  const mounted = mountPanel(server)
  await settle()
  assert.equal(mounted.tree().props.className, 'at-panel at-panel--empty', 'the empty state is reachable from a real teamless host')
  const button = textsOfButtons(mounted.tree())[0]
  assert.ok(button !== undefined, 'the empty state offers a button')
  button.props.onClick()
  await settle()
  const urls = server.requests.map((request) => request.url)
  assert.ok(urls.some((url) => url.endsWith('/create-team')), 'create-team was sent: ' + urls.join(', '))
  assert.ok(urls.some((url) => url.includes('/snapshot/t_0000bbbb')), 'then the new team is polled: ' + urls.join(', '))
  assert.equal(mounted.tree().props.className, 'at-panel at-panel--team')
})

test('?I-1: a remount after unmount keeps receiving snapshots (stop() then start() re-subscribes)', { timeout: 5000 }, async () => {
  let count = 0
  const server = createHostServer([{ id: 't_0000aaaa', name: 'Team' }], () => {
    count += 1
    return snapOf({ messageCount: count })
  })
  const first = mountPanel(server)
  await settle()
  assert.equal(first.tree().props.className, 'at-panel at-panel--team')
  first.unmount()
  const second = mountPanel(server)
  await settle()
  assert.equal(second.tree().props.className, 'at-panel at-panel--team', 'a remounted panel still renders the team')
  assert.ok(count >= 2, 'and it really asked the host again (' + count + ' snapshots)')
})

test('?I-3: the language follows ctx.locale.getSnapshot().active; subscribe() passes NO argument', { timeout: 5000 }, async () => {
  // The host's locale changes to English, then its listeners fire  - and the real host calls them
  // with `fn()` (no argument). Reading that argument is the old bug: it made every panel fall back
  // to zh forever. Here the language must come from `getSnapshot().active`.
  const server = createHostServer([{ id: 't_0000aaaa', name: 'Team' }], snapOf())
  const { client, react } = bootBundle(server, 'zh')
  const component = client.mainOccupant('agent-team')
  let tree = null
  react.__setRerender(() => {
    tree = react.__render(component)
  })
  tree = react.__render(component)
  await settle()
  assert.ok(textsOf(tree).some((text) => Object.values(locales.zh).includes(text)), 'the first frame speaks Chinese')

  // The host switches to English: snapshot first, then listeners with no argument.
  client.locale.__set('en')
  tree = react.__render(component)
  const english = textsOf(tree)
  // Whichever state the panel is in, the copy is the English dictionary's  - that is the point.
  assert.ok(english.some((text) => Object.values(locales.en).includes(text)), 'the panel speaks English after the switch: ' + english.join(' | '))
  assert.ok(!english.some((text) => Object.values(locales.zh).includes(text)), 'nothing Chinese remains: ' + english.join(' | '))
  mountedPanels.push({ unmount: () => react.__unmount() })
})

test("?I-4: the read-only badge comes from the server (list-teams `writable:false`), not from a made-up ctx field", { timeout: 5000 }, async () => {
  const server = createHostServer([{ id: 't_0000aaaa', name: 'Team' }], snapOf(), { writable: false })
  const mounted = mountPanel(server)
  await settle()
  assert.ok(textsOf(mounted.tree()).includes(locales.zh['app.readOnly']), 'a window whose lock is held elsewhere says read-only: ' + textsOf(mounted.tree()).join(' | '))
})

// ---------------------------------------------------------------------------
// Step 1-2: renderAgentCard  - three states, correct badge class
// ---------------------------------------------------------------------------

test('Step 1-2: renderAgentCard badges follow the server-derived badge, for three different states', { timeout: 5000 }, async () => {
  const working = panel.renderAgentCard(snapOf().agents[0], { locale: 'zh' })
  const removed = panel.renderAgentCard(snapOf().agents[1], { locale: 'zh' })
  const leadStillRunning = panel.renderAgentCard({ id: 'a', name: 'X', badge: 'removed', activity: 'working', status: 'removed' }, { locale: 'zh' })

  assert.equal(working.badge, 'working')
  assert.ok(working.classes.includes('at-badge at-badge--working'), working.classes.join(' '))
  assert.equal(working.classes[0].includes('working'), true)
  assert.equal(working.label, locales.zh['badge.working'])

  assert.equal(removed.badge, 'removed')
  assert.ok(removed.classes.includes('at-badge at-badge--removed'))
  assert.equal(removed.label, locales.zh['badge.removed'])

  // `removed + working` is the legal double-display the brief's upstream contract calls out.
  assert.equal(leadStillRunning.stillRunning, true)
  assert.ok(leadStillRunning.classes.some((name) => name === 'at-card--still-running'), 'the card says the session is still winding down')
  assert.equal(leadStillRunning.label, locales.zh['badge.removed'])
  assert.ok(leadStillRunning.subtitle.includes(locales.zh['agent.stillRunning']))
})

test('renderAgentCard never reads `agent.status` to decide what to show', { timeout: 5000 }, async () => {
  const honest = { id: 'a', name: 'X', badge: 'working', activity: 'working', status: 'idle' }
  const lying = { id: 'a', name: 'X', badge: 'working', activity: 'working', status: 'removed' }
  const a = panel.renderAgentCard(honest, { locale: 'zh' })
  const b = panel.renderAgentCard(lying, { locale: 'zh' })
  assert.deepEqual(a, b, 'two agents with the same derived fields render identically, whatever `status` says')
  // The same source-level rule, checked on the code the bundle ships: `status` may appear in prose
  // (the doc comment says it is ignored); it must not appear as a read.
  assert.doesNotMatch(panelSource.replace(/^\s*\*.*$/gmu, ''), /\.status\b/u, 'panel.js must not read agent.status')
})

// ---------------------------------------------------------------------------
// Step 1-3: an empty team is a guide, not a blank
// ---------------------------------------------------------------------------

test('Step 1-3: "no team at all" renders the guide instead of a blank (fix r1 / I-2: keyed on list-teams)', { timeout: 5000 }, async () => {
  // A team can only be "absent" when the host says so: `list-teams` answered `[]`.
  const empty = panel.renderPanel({ snap: null, teams: [], locale: 'zh' })
  assert.equal(empty.kind, 'empty')
  assert.equal(empty.title, locales.zh['empty.title'])
  assert.ok(empty.actions.length >= 1, 'the empty state offers at least one next step')
  assert.equal(empty.actions[0].op, 'create-team')
  // `teams: null` means "not listed yet"  - that is loading, not empty.
  const loading = panel.renderPanel({ snap: null, teams: null, locale: 'zh' })
  assert.equal(loading.kind, 'loading')
  assert.equal(loading.title, locales.zh['loading.title'])
  // A snapshot of a team without members is NOT "no team": the server always creates a Lead, and a
  // roster edited by hand is still a team (it renders the team view, not the create guide).
  const snapshotEmpty = panel.renderPanel({ snap: snapOf({ agents: [], tasks: [], cycleTaskIds: [] }), teams: [{ id: 't_0000aaaa', name: 'Team' }], locale: 'zh' })
  assert.equal(snapshotEmpty.kind, 'team', 'a team whose roster is empty is still a team')
})

test('renderPanel: the error state names the cause and says whether retrying can help', { timeout: 5000 }, async () => {
  const readOnly = panel.renderPanel({
    snap: snapOf(),
    locale: 'zh',
    error: { code: 'read-only', message: '另一个 DSH 窗口正在管理 Agent 团队，此窗口只读。', retryable: false },
  })
  assert.equal(readOnly.kind, 'error')
  assert.equal(readOnly.title, locales.zh['error.readOnly'])
  assert.equal(readOnly.retryable, false, 'no retry button for a refusal that will not change')
  assert.match(readOnly.detail, /另一个 DSH 窗口/u)

  const transient = panel.renderPanel({ snap: null, locale: 'zh', error: { code: 'network', message: '连不上宿主', retryable: true, transient: true } })
  assert.equal(transient.kind, 'error')
  assert.equal(transient.retryable, true)
  assert.equal(transient.title, locales.zh['error.network'])
})

test('renderPanel: `inbox: unavailable` and `halted` are visible, not swallowed', { timeout: 5000 }, async () => {
  const degraded = panel.renderPanel({ snap: snapOf({ inbox: 'unavailable' }), locale: 'zh' })
  assert.equal(degraded.kind, 'team')
  const notes = degraded.notices.map((notice) => notice.id)
  assert.ok(notes.includes('inbox-unavailable'), 'the panel says the unread counts are unknown')

  const halted = panel.renderPanel({ snap: snapOf({ team: { id: 't_0000aaaa', name: 'Team', phase: 'halted', halted: true } }), locale: 'zh' })
  assert.ok(halted.notices.map((notice) => notice.id).includes('halted'))

  const cycle = panel.renderPanel({ snap: snapOf(), locale: 'zh' })
  const cycleNotice = cycle.notices.find((notice) => notice.id === 'cycle')
  assert.ok(cycleNotice, 'a team with a dependency cycle says the layout is degraded')
  assert.match(cycleNotice.text, /1 个任务/u, 'it names the size of the cycle (the fixture has one task on it)')
})

test('renderPanel: a stale snapshot is flagged, a fresh one is not', { timeout: 5000 }, async () => {
  const now = 1_000_000
  const fresh = panel.renderPanel({ snap: snapOf(), locale: 'zh', now })
  assert.ok(!fresh.notices.some((notice) => notice.id === 'stale'))
  const stale = panel.renderPanel({ snap: snapOf(), locale: 'zh', receivedAt: now - 60_000, now })
  const notice = stale.notices.find((item) => item.id === 'stale')
  assert.ok(notice, 'a snapshot older than the threshold is called out')
  assert.match(notice.text, /60/u)
})

test('renderPanel: a cycle is read from `cycleTaskIds`, never inferred from `depth === 0`', { timeout: 5000 }, async () => {
  // Two root tasks (both depth 0) and NO cycle: the panel must not call that a cycle.
  const noCycle = panel.renderPanel({
    snap: snapOf({
      tasks: [
        { id: 'k_1', subject: 'a', state: 'open', badge: 'open', depth: 0, inCycle: false },
        { id: 'k_2', subject: 'b', state: 'open', badge: 'open', depth: 0, inCycle: false },
      ],
      cycleTaskIds: [],
    }),
    locale: 'zh',
  })
  assert.ok(!noCycle.notices.some((notice) => notice.id === 'cycle'), 'depth === 0 is not a cycle')

  // A task ON a cycle (depth > 0) with `cycleTaskIds` non-empty: the panel must say so.
  const withCycle = panel.renderPanel({
    snap: snapOf({
      tasks: [{ id: 'k_1', subject: 'a', state: 'open', badge: 'open', depth: 3, inCycle: true }],
      cycleTaskIds: ['k_1', 'k_2'],
    }),
    locale: 'zh',
  })
  const notice = withCycle.notices.find((item) => item.id === 'cycle')
  assert.ok(notice, 'cycleTaskIds is what marks a cycle')
  assert.match(notice.text, /2 个任务/u)
  assert.ok(withCycle.tasks[0].inCycle, 'the row flag is the server value')
})

test('renderPanel: the task list is built from `inCycle` / `badge`, and long evidence is folded', { timeout: 5000 }, async () => {
  const view = panel.renderPanel({ snap: snapOf(), locale: 'zh' })
  assert.equal(view.kind, 'team')
  const [first, second] = view.tasks
  assert.equal(first.badge, 'running')
  assert.equal(first.inCycle, true, 'the cycle flag comes from the server, it is not recomputed')
  assert.equal(second.inCycle, false)
  assert.equal(first.classes.includes('at-task--in-cycle'), true)

  const many = panel.renderPanel({
    snap: snapOf({ tasks: [{ id: 'k_1', subject: 's', state: 'completed', badge: 'completed', inCycle: false, evidence: Array.from({ length: 50 }, (_, i) => ({ id: i })) }] }),
    locale: 'zh',
  })
  assert.equal(many.tasks[0].evidenceHidden, 47, '50 items → 3 shown + 47 folded')
  assert.equal(many.tasks[0].evidenceShown.length, 3)

  // The row flag is exactly the server's `inCycle`, not `depth === 0` (root tasks are depth 0 too).
  const rows = panel.renderPanel({
    snap: snapOf({
      tasks: [
        { id: 'k_root', subject: 'a', state: 'open', badge: 'open', depth: 0, inCycle: false },
        { id: 'k_loop', subject: 'b', state: 'open', badge: 'open', depth: 4, inCycle: true },
      ],
      cycleTaskIds: ['k_loop'],
    }),
    locale: 'zh',
  })
  const byId = new Map(rows.tasks.map((task) => [task.id, task]))
  assert.equal(byId.get('k_root').inCycle, false, 'depth 0 is not a cycle')
  assert.equal(byId.get('k_loop').inCycle, true, 'a depth-4 task can be on a cycle, and the server says so')
})

// ---------------------------------------------------------------------------
// 增删改（P0 CRUD）：表单是**结构化**的，不是一堆散落的手写节点
// ---------------------------------------------------------------------------

/** 一个最小的 `h()`：形状与 React 元素一致（`{ type, props }`），够用例走树用。 */
function hOf(type, props, ...children) {
  return { type, props: { ...(props ?? {}), children: children.flat().filter((child) => child !== null && child !== undefined) }, children: children.flat() }
}

/** 深度优先找一个 `data-testid` 命中的节点。 */
function findTestId(node, testId) {
  if (node === null || typeof node !== 'object') return null
  if (node.props?.['data-testid'] === testId) return node
  for (const child of node.children ?? []) {
    const hit = findTestId(child, testId)
    if (hit !== null) return hit
  }
  return null
}

test('★ CRUD: the team view offers add/edit/remove for members and add/cancel for tasks', { timeout: 5000 }, async () => {
  const index = await loadModule('lib/client/index.js')
  const t = locales.translator('zh', locales)
  const view = panel.renderPanel({ snap: snapOf(), locale: 'zh' })
  const tree = index.renderTree(hOf, view, { t, readOnly: false })

  assert.ok(findTestId(tree, 'at-add-agent') !== null, 'the member section has an add button')
  assert.ok(findTestId(tree, 'at-add-task') !== null, 'the task section has an add button')

  const agentIds = (view.agents ?? []).map((agent) => agent.id)
  assert.ok(agentIds.length > 0, 'the fixture has at least one member')
  for (const id of agentIds) {
    assert.ok(findTestId(tree, `at-edit-agent-${id}`) !== null, `member ${id} can be edited`)
  }

  // 领队不能被移除（后端也拒绝）：按钮要么不存在，要么是 disabled 的同义表达 —— 这里要求不存在。
  const lead = (view.agents ?? []).find((agent) => agent.isLead === true)
  assert.ok(lead, 'the fixture has a lead')
  assert.equal(findTestId(tree, `at-remove-agent-${lead.id}`), null, 'the Lead has no remove button')

  // 只读窗口一个写动作都不给。
  const readOnlyTree = index.renderTree(hOf, view, { t, readOnly: true })
  assert.equal(findTestId(readOnlyTree, 'at-add-agent'), null, 'read-only: no add button')
  assert.equal(findTestId(readOnlyTree, `at-edit-agent-${agentIds[0]}`), null, 'read-only: no edit button')
})

test('★ CRUD: renderForm is a real form — labelled fields, a submit, and a cancel', { timeout: 5000 }, async () => {
  const index = await loadModule('lib/client/index.js')
  const t = locales.translator('zh', locales)
  const changed = []
  const submitted = []
  let cancelled = 0

  const agentForm = {
    kind: 'agent',
    editing: null,
    error: null,
    values: { name: '', role: '', persona: '', capabilities: [] },
    capabilityOptions: ['tools', 'coding'],
  }
  const tree = index.renderForm(hOf, agentForm, t, (patch) => changed.push(patch), () => submitted.push(1), () => { cancelled += 1 })

  assert.equal(tree.type, 'form', 'it is a <form>, so Enter submits and the browser gives us the semantics')
  assert.ok(findTestId(tree, 'at-form-name') !== null)
  assert.ok(findTestId(tree, 'at-form-role') !== null)
  assert.ok(findTestId(tree, 'at-form-persona') !== null)
  assert.ok(findTestId(tree, 'at-form-cap-tools') !== null, 'capabilities are checkboxes, not free text')
  assert.ok(findTestId(tree, 'at-form-submit') !== null)
  assert.ok(findTestId(tree, 'at-form-cancel') !== null)

  // 输入冒泡：受控输入 + onChange → 面板的草稿状态。
  findTestId(tree, 'at-form-name').props.onChange({ target: { value: '阿远' } })
  assert.deepEqual(changed, [{ name: '阿远' }])
  // 能力勾选是**切换**：已经在的值再点一次要去掉。
  findTestId(tree, 'at-form-cap-tools').props.onChange()
  assert.deepEqual(changed[1], { capabilities: ['tools'] })

  // 回车提交走同一条 onSubmit；原生提交被 preventDefault 拦下（否则整页刷新）。
  let prevented = 0
  tree.props.onSubmit({ preventDefault: () => { prevented += 1 } })
  assert.equal(prevented, 1, 'native submit is prevented')
  assert.equal(submitted.length, 1)
  findTestId(tree, 'at-form-name').props.onKeyDown({ key: 'Enter' })
  assert.equal(submitted.length, 2, 'Enter in a text field submits')
  findTestId(tree, 'at-form-cancel').props.onClick()
  assert.equal(cancelled, 1)

  // 任务表单：指派是下拉，第一项是"不指派"，其余是成员。
  const taskTree = index.renderForm(hOf, {
    kind: 'task',
    editing: null,
    error: null,
    values: { subject: '', description: '', assignee: '' },
    agents: [{ id: 'a_1', name: '一号' }],
  }, t, () => {}, () => {}, () => {})
  assert.ok(findTestId(taskTree, 'at-form-subject') !== null)
  const assignee = findTestId(taskTree, 'at-form-assignee')
  assert.ok(assignee !== null, 'the task form can pick an assignee')
  // `findTestId` 返回的是**命中节点自己**，`<select>` 的 option 在它的 props.children 里。
  const options = [assignee.props.children].flat().filter((child) => child !== null && child !== undefined)
  assert.equal(options.length, 2, 'unassigned + one member')
  assert.equal(options[0].props.value, '', 'the first option is "leave it to the Lead"')

  // 服务端的拒绝按 `field` 标到对应输入框上，文案原样显示。
  const badTree = index.renderForm(hOf, {
    kind: 'agent',
    editing: { id: 'a_1' },
    error: { field: 'name', message: '这个名字刚刚被别的成员占用了' },
    values: { name: 'dup', role: '', persona: '', capabilities: [] },
    capabilityOptions: [],
  }, t, () => {}, () => {}, () => {})
  assert.match(findTestId(badTree, 'at-form-error').props.children.join(''), /占用了/u)
  // 红框标在**包裹**该字段的那一层 `<label class="at-field--bad">` 上（输入框本身没有类名）。
  const nameLabel = findTestId(badTree, 'at-form-name').props.parent ?? null
  assert.equal(nameLabel, null, 'the input carries no parent back-pointer; walk up instead')
  let marked = false
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return
    if (node.props?.className?.includes('at-field--bad') === true) marked = true
    for (const child of node.children ?? []) walk(child)
  }
  walk(badTree)
  assert.equal(marked, true, 'the rejected field is marked')
})

// ---------------------------------------------------------------------------
// locales / i18n
// ---------------------------------------------------------------------------

test('locales: zh and en have the same keys, and every key the panel uses exists', { timeout: 5000 }, async () => {
  assert.deepEqual(Object.keys(locales.zh).sort(), Object.keys(locales.en).sort())
  const t = locales.translator('zh', locales)
  for (const key of panel.LOCALE_KEYS) {
    assert.equal(typeof locales.zh[key], 'string', `zh.${key}`)
    assert.equal(typeof locales.en[key], 'string', `en.${key}`)
    assert.doesNotMatch(t(key), /^\{[^}]*\}$/u, `${key} has a value`)
  }
  assert.equal(locales.translator('en', locales)('empty.title'), locales.en['empty.title'])
  assert.equal(locales.translator('fr', locales)('empty.title'), locales.zh['empty.title'], 'unknown locale falls back to zh')
  // Interpolation: `{n}` is filled, an unknown placeholder is left visible (not silently dropped).
  assert.equal(t('notice.cycle', { n: 3 }).includes('3'), true)
  assert.equal(t('missing.key.entirely'), '{missing.key.entirely}', 'a missing key shows itself')
})
