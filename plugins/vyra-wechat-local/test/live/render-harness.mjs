// 页面渲染冒烟的**共用外壳**：React 桩 + 假 RPC + 画一遍 / 等它落地。
//
// ## 为什么要有这一份
//
// 四个页面冒烟（`analytics-page` / `annual-report-page` / `backup-page` / `export-page`）原本
// 各抄一份 React 桩。`0deb87d` 把「用户画像」补成缺省页之后，每个冒烟在**点底栏之前**都真的
// 挂载了一次用户画像页（它一发 `distill.list`），于是四个文件同时出现了三类偏差：
//
//   1. 桩对没安排的 op 回一个失败信封 → 画像页如实画成失败块，而失败块写进**共用槽位**；
//   2. 桩**从不调用** effect 的清理函数、`renderOnce()` 每画一次都把 `useEffect` 当成
//      「刚挂载」重排一次 → 迟到的答复落进**下一个用例**的槽位；
//   3. 每个文件各改各的，改到第三个就改岔了（上一轮就是这么停下的）。
//
// 所以外壳只做三件它们各自都没做对的事：
//
//   - **claim 戳**：每个 effect 排进队列时就记下「这一趟」，之后的重复渲染不再重排；
//   - **真的调用清理函数**：面板换页 / 用例结束都会跑（`reset()` 与文件收尾）；
//   - **等满 30 轮**：`settleAll()` 不提前 `break`，迟到的答复一定在这一个用例里落地。
//
// ## 怎么用（见四个冒烟文件头）
//
// ```js
// import { createRenderHarness, elements, texts, textOf, byClass, byData } from './render-harness.mjs'
// const harness = createRenderHarness({ app: liveAppFrom, pageLabel: '聊天分析' })
// const result = await harness.settle()          // 画一遍，等所有 effect 落地
// harness.render()                                // 再画一遍（不重排已跑过的 effect）
// harness.setAnswers({ accounts })                // 安排桩的答复
// harness.reset()                                 // 下个用例：跑清理、清槽位、清调用表
// ```
//
// ⚠️ 能力边界（与四个文件头一致，别拿它当页面证据）：没有 DOM、没有 ref；**挂载之后**写进
// 状态的答复，在**这一次** `settle()` 里能落到下一轮渲染（这正是它要修的），但「点按钮 →
// 再看一眼树」这类交互仍然按值渲染（各页的 `*_TEST_HOOKS`）。
import assert from 'node:assert/strict'

import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'

/** 一次 `settle()` 最多画几轮（不提前 break：见文件头第 3 条）。 */
const ROUNDS = 30

// ---------------------------------------------------------------------------
// React 桩
// ---------------------------------------------------------------------------

/**
 * 建一套 React 桩。返回的 `internals` 就是槽位表本身（冒烟要直接摆状态时用它）。
 *
 * `useEffect` 的行为是这一份的核心：每一轮渲染都会把 effect **排进队列**，但同一个槽位在
 * 「已经跑过、依赖没变」时不会再排（`claim` 戳记在**排队的这一趟**上）。清理函数由
 * `settle()` / `reset()` 调用，与真 React 的时序一致。
 */
export function createReactStub() {
  const internals = {
    slots: [],
    setters: new Map(),
    effectFns: new Map(),
    cursor: 0,
    dirty: false,
    /** 本轮排上队的 effect（槽位号）。 */
    effects: [],
    /** 已经跑过的槽位（下次依赖变了才重跑）。 */
    ran: new Set(),
    deps: new Map(),
    unmounts: [],
    renders: 0,
  }

  const React = {
    // 与真 React 的 `createElement` 对齐：**额外的参数要落进 `props.children`**。
    // 只放进外层的 `children` 不够——页面里 `ChartBlock` 这类组件是**解构 props** 拿孩子的
    // （`function ChartBlock({ title, children })`），真 React 会把它放在那里。
    createElement: (type, props, ...children) => {
      const flat = children
        .flat(Infinity)
        .filter((child) => child !== null && child !== undefined && child !== false && child !== true)
      const merged = { ...(props ?? {}) }
      if (flat.length > 0) merged.children = flat.length === 1 ? flat[0] : flat
      return { type, props: merged, children: flat }
    },

    Fragment: Symbol('Fragment'),

    useState(initial) {
      const index = internals.cursor
      internals.cursor += 1
      if (!(index in internals.slots)) {
        internals.slots[index] = typeof initial === 'function' ? initial() : initial
      }
      if (!internals.setters.has(index)) {
        internals.setters.set(index, (next) => {
          const value = typeof next === 'function' ? next(internals.slots[index]) : next
          if (Object.is(value, internals.slots[index])) return
          internals.slots[index] = value
          internals.dirty = true
        })
      }
      return [internals.slots[index], internals.setters.get(index)]
    },

    useEffect(fn, deps) {
      const index = internals.cursor
      internals.cursor += 1
      internals.effectFns.set(index, fn)
      const previous = internals.deps.get(index)
      const changed = !deps || !previous
        || deps.length !== previous.length
        || deps.some((dep, i) => !Object.is(dep, previous[i]))
      if (changed) internals.deps.set(index, deps ? deps.slice() : null)
      // claim 戳：这一趟已经排过、而且不必重跑 → 不重排（否则每画一次都像「刚挂载」，
      // 迟到的答复会被后面某一次渲染重新发出去，落进下一个用例）。
      if (!changed && internals.ran.has(index)) return
      if (!internals.effects.includes(index)) internals.effects.push(index)
    },

    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    default: null,

    useRef(value) {
      const index = internals.cursor
      internals.cursor += 1
      if (!(index in internals.slots)) internals.slots[index] = { current: value }
      return internals.slots[index]
    },
  }
  React.default = React
  return { React, internals }
}

// ---------------------------------------------------------------------------
// 树工具（四个冒烟共用的那一套）
// ---------------------------------------------------------------------------

/** 找 `match` 命中的元素；遇到函数组件会**求值**（所以它展开的是整棵页面树）。 */
export function elements(node, match, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) elements(child, match, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    elements(node.type(node.props), match, out)
    return out
  }
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) elements(child, match, out)
  return out
}

/** 只收集文字（也是唯一会被 `textOf` 拼起来的东西）。 */
export function texts(node, out = []) {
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
    texts(node.type(node.props), out)
    return out
  }
  for (const child of node.children ?? []) texts(child, out)
  return out
}

/** 在**已经求值好**的一棵树里找原生元素，**不**递归进函数节点（找按钮、找 `data-*` 用它）。 */
export function nativeEls(node, match, out = []) {
  if (node === null || node === undefined || node === false || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) nativeEls(child, match, out)
    return out
  }
  if (typeof node.type === 'string' && match(node)) out.push(node)
  for (const child of node.children ?? []) nativeEls(child, match, out)
  return out
}

export const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
export const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)
export const textOf = (tree) => texts(tree).join('\n')

// ---------------------------------------------------------------------------
// 外壳
// ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * 建一个页面冒烟的外壳。
 *
 * @param {object} options
 * @param {object} options.loader  `chat-page-loader.mjs`（`applyPlugin` / `liveAppFrom`）
 * @param {string} [options.pageLabel] 这一页在 `wl-content` 上的 `aria-label`（用例断言它）
 * @param {Record<string, unknown>} [options.extraAnswers] 每个用例都排上的 op（`distill.list` 这类）
 */
export function createRenderHarness({ loader, pageLabel = '', extraAnswers = {} } = {}) {
  assert.equal(typeof loader?.liveAppFrom, 'function', 'createRenderHarness 需要 loader（chat-page-loader.mjs）')
  const { React, internals } = createReactStub()

  /** 每个用例共用的答复（`Object.assign` 到每个用例的答案表上）。 */
  const defaults = { ...extraAnswers }

  // ---- 宿主给的那两样 -----------------------------------------------------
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
    createElement: (tag) => ({ tagName: String(tag).toUpperCase(), dataset: {}, textContent: '', remove() {} }),
    addEventListener() {},
    removeEventListener() {},
    documentElement: {},
  }
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' })

  // ---- 计时器 -------------------------------------------------------------
  //
  // 备份 / 导出两页会在 effect 里 `setInterval` 轮询任务表（Host 在后台打包）。桩的 effect
  // 真的会跑，所以不接管计时器的话：每个用例都留一个永远不清的 interval，Node 进程于是
  // **永不退出**（实测：探针跑完四轮渲染之后挂住 120 秒被杀）。这里借住两个全局，
  // 由 `reset()` / `dispose()` 一起清掉。
  const timers = new Set()
  const realSetInterval = globalThis.setInterval
  const realSetTimeout = globalThis.setTimeout
  const realClearInterval = globalThis.clearInterval
  const realClearTimeout = globalThis.clearTimeout
  globalThis.setInterval = (fn, ms, ...rest) => {
    const id = realSetInterval(fn, ms, ...rest)
    timers.add(id)
    return id
  }
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = realSetTimeout(fn, ms, ...rest)
    timers.add(id)
    return id
  }
  const forget = (clear) => (id) => {
    timers.delete(id)
    return clear(id)
  }
  globalThis.clearInterval = forget(realClearInterval)
  globalThis.clearTimeout = forget(realClearTimeout)

  const clearTimers = () => {
    for (const id of timers) {
      realClearInterval(id)
      realClearTimeout(id)
    }
    timers.clear()
  }

  // ---- 假 RPC -------------------------------------------------------------
  const answers = {}
  const calls = []

  globalThis.fetch = async (url, init) => {
    const href = String(url)
    const body = JSON.parse(init.body)
    const live = href === '/api/wechat-live/rpc'
    calls.push({ live, op: body.op, args: body.args ?? {} })
    // `ui.set` 记下来：下一次 `ui.get` 要回同一页（与真 Host 的 `ui-state.js` 同一条）。
    if (live && body.op === 'ui.set' && body.args?.page && answers['ui.get'] !== undefined) {
      answers['ui.get'] = { page: body.args.page }
    }
    const table = live ? answers : {}
    const answer = table[body.op]
    const failure = (err) => ({
      ok: true,
      json: async () => (live
        ? {
          ok: false,
          error_code: err.code ?? 'internal_error',
          detail: err.message,
          suggestion: err.suggestion,
          stage: err.stage,
          ...(typeof err.sessionId === 'string' && err.sessionId ? { sessionId: err.sessionId } : {}),
        }
        : { ok: false, error: String(err?.message ?? err) }),
    })
    if (answer === undefined) return failure(new Error(`测试没有安排 op ${body.op}`))
    try {
      const data = typeof answer === 'function' ? await answer(body.args ?? {}) : answer
      return { ok: true, json: async () => ({ ok: true, data }) }
    } catch (err) {
      return failure(err)
    }
  }
  // `liveRpc` 走全局查找；`profile-page.mjs` 里实测过：不显式挂到 `window` 上，页面那一趟
  // （`Component()` 是直接求值的）会发不出请求也不报错。
  globalThis.window.fetch = globalThis.fetch

  // ---- 加载产物（拿共享产物锁）--------------------------------------------
  const locked = acquireSharedArtifactLock('render-harness:load')

  let plugin = null
  let panel = null

  const harness = {
    internals,
    styleTags,
    calls,
    answers,
    defaults,

    /** 加载 `client.js`（在锁里），返回外壳自己的引用。 */
    async load() {
      try {
        await import('../../client.js')
      } finally {
        locked()
      }
      plugin = globalThis.__plugin
      harness.plugin = plugin
      return harness
    },

    /** 当前这一屏的面板组件（第一次用到时注册一遍）。 */
    panel() {
      if (!panel) panel = loader.liveAppFrom(loader.applyPlugin())
      return panel
    },

    /** 重新注册一遍（一个用例换一张「屏幕」：注册表是 `apply` 时收集的，素材要重新给）。 */
    newPanel() {
      panel = loader.liveAppFrom(loader.applyPlugin())
      return panel
    },

    /** 安排答案（叠加在 `defaults` 上；`ui.get` 由调用方给）。 */
    setAnswers(extra = {}) {
      Object.assign(answers, extra)
      return harness
    },

    /** 某个 op 发出过的请求。 */
    opCalls(op) {
      return calls.filter((call) => call.live && call.op === op)
    },

    /** 画一帧（不跑 effect）。 */
    render() {
      const current = harness.panel()
      internals.renders += 1
      internals.cursor = 0
      internals.effects = []
      const shell = current({}, {})
      const content = (shell?.children ?? []).find(
        (child) => String(child?.props?.className ?? '').split(/\s+/).includes('wl-content'),
      )
      const node = content?.children?.[0]
      const type = typeof node === 'function' ? node : node?.type
      const pageTree = typeof type === 'function' ? type(node?.props ?? {}) : null
      const inner = pageTree?.type
      const resolvedTree = typeof inner === 'function' ? inner(pageTree.props ?? {}) : pageTree
      const pageType = typeof inner === 'function' ? inner : (typeof type === 'function' ? type : null)
      return {
        shell,
        content,
        page: resolvedTree,
        pageType,
        effects: internals.effects.slice(),
        label: content?.props?.['aria-label'],
      }
    },

    /** 画一遍，并且**等所有 effect 的答复落地**（固定 30 轮，见文件头第 3 条）。 */
    async settle() {
      let result = harness.render()
      for (let round = 0; round < ROUNDS; round += 1) {
        for (const index of result.effects) {
          if (internals.ran.has(index) && round > 0) continue
          internals.ran.add(index)
          const cleanup = internals.effectFns.get(index)?.()
          if (typeof cleanup === 'function') internals.unmounts.push(cleanup)
        }
        await tick()
        // 再画一趟：这会排上**新的** effect（依赖变了的），下一轮接着跑。
        result = harness.render()
        await tick()
      }
      return result
    },

    /** 只跑 effect、不再画（给「点一下之后等答复落地」用）。 */
    async flush() {
      for (let i = 0; i < 6; i += 1) await tick()
    },

    /** 下一个用例：跑清理、清槽位、清调用表，再把共用夹具排回去。 */
    reset() {
      for (const unmount of internals.unmounts.splice(0)) unmount()
      internals.slots = []
      internals.setters = new Map()
      internals.effectFns = new Map()
      internals.ran = new Set()
      internals.deps = new Map()
      internals.cursor = 0
      internals.dirty = false
      internals.renders = 0
      for (const key of Object.keys(answers)) delete answers[key]
      Object.assign(answers, structuredClone(defaults))
      calls.length = 0
      // 上一个用例留下的轮询计时器：不关掉它，下一个用例的被调用次数里会混进它的请求。
      clearTimers()
      panel = null
    },

    /** 收尾（文件最后一行）：把还挂着的清理函数与计时器都跑掉 / 关掉。 */
    dispose() {
      for (const unmount of internals.unmounts.splice(0)) unmount()
      clearTimers()
      globalThis.setInterval = realSetInterval
      globalThis.setTimeout = realSetTimeout
      globalThis.clearInterval = realClearInterval
      globalThis.clearTimeout = realClearTimeout
    },
  }

  return harness
}
