// 用户画像页（`profile`）的渲染冒烟：**真的渲染一遍**，不启动 DSH、不读磁盘、不碰真画像目录。
//
// 跑法：node plugins/vyra-wechat-local/test/live/profile-page.mjs
//
// 为什么要有它（终审 C7）：`profile` 是 `lib/live/pages.js` 的**缺省页**，可 `src/live/pages/`
// 里一直没有这个目录——全新安装（没有 `live-ui.json`）打开面板，第一屏是「用户画像 建设中」。
// 这条用例的第一件事就是**不带任何页面状态**挂载面板，断言第一屏是一张真的页面。
//
// 其余钉的是这一页的诚实范围（它**只读**）：
//   1. 全新安装：第一屏是「用户画像」，不是占位、不是「不在这个版本里」；
//   2. 画像清单读得到：本人排第一，其余按更新时间；点一份，右边是它的**原文**；
//   3. 画像清单读不到：画失败块（「读不到」），**不画成「还没有画像」**；
//   4. 真的一份都没有：说清去设置页生成，不在这一页造第二个生成入口；
//   5. 账号清单失败：账号行说「读不到本机微信账号」，画像照旧读（画像不按账号分）；
//   6. 样式与令牌：这一页用到的类名都有样式、没有字面色值、令牌都是 DSH 真有的。
//
// ⚠️ 桩的能力边界（与 `ai-page.mjs` / `footprint-page.mjs` 同一条）：全局 hook 游标、没有 DOM、
// 没有真 React 的调度；**挂载之后**写进去的状态到不了下一轮渲染（见 `src/live/state.js` 文件头）。
// 所以「点一份之后右边那一屏」按值渲染（`PROFILE_TEST_HOOKS.ProfileBody`），页面上那颗按钮的
// `onClick` 与它拿到的是**同一个函数**。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'

// ---- React 桩（与 `ai-page.mjs` / `footprint-page.mjs` 同一套）----------------------------

const internals = {
  slots: [],
  setters: new Map(),
  effectFns: new Map(),
  cursor: 0,
  dirty: false,
  effects: [],
  ran: new Set(),
  deps: new Map(),
  unmounts: [],
  renders: 0,
  // 页面的 hook 槽位。壳（`LiveApp`）与页面会同时进 `Component()`，两边都从 0 数起，
  // 共用一个游标；页面那一份单独存下来，跑 effect 时才能只跑页面的（见 `runPageEffects`）。
  pageSlots: [],
  pageSetters: new Map(),
  pageEffectFns: new Map(),
  pageDeps: new Map(),
  pageEffects: [],
  pageRuns: new Set(),
  pageUnmounts: [],
  // 游标此刻是不是「页面那一半」（见文件头「两套槽位」）。
  inPage: false,
  // 正处在 `draw()` 的页面那一趟里（那一趟才是真实的提交，见 `useEffect` 的最后一句）。
  inDraw: false,
  pageCursor: 0,
}

const React = {
  createElement: (type, props, ...children) => {
    const flat = children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== true)
    const merged = { ...(props ?? {}) }
    if (flat.length > 0) merged.children = flat.length === 1 ? flat[0] : flat
    return { type, props: merged, children: flat }
  },
  Fragment: Symbol('Fragment'),
  useState(initial) {
    // 页面那一半（见文件头「两套槽位」）用 `pageSlots`；壳那一半仍用 `slots`。
    const store = internals.inPage ? internals.pageSlots : internals.slots
    const setters = internals.inPage ? internals.pageSetters : internals.setters
    const index = internals.inPage ? internals.cursor - internals.pageCursor : internals.cursor
    internals.cursor += 1
    if (!(index in store)) store[index] = typeof initial === 'function' ? initial() : initial
    if (!setters.has(index)) {
      setters.set(index, (next) => {
        const value = typeof next === 'function' ? next(store[index]) : next
        if (Object.is(value, store[index])) return
        store[index] = value
        internals.dirty = true
      })
    }
    return [store[index], setters.get(index)]
  },
  useEffect(fn, deps) {
    const inPage = internals.inPage
    // 页面那一半按**它自己的**游标记（从页面那一趟的 `cursor` 起算）；壳的一半按全局游标记。
    const index = inPage ? internals.cursor - internals.pageCursor : internals.cursor
    internals.cursor += 1
    const fns = inPage ? internals.pageEffectFns : internals.effectFns
    const depsMap = inPage ? internals.pageDeps : internals.deps
    const list = inPage ? internals.pageEffects : internals.effects
    fns.set(index, fn)
    const previous = depsMap.get(index)
    const changed = !deps || !previous
      || deps.length !== previous.length
      || deps.some((dep, i) => !Object.is(dep, previous[i]))
    if (changed) depsMap.set(index, deps ? deps.slice() : null)
    // 同一个页面槽位在**同一次渲染**里只排一次队（`useEffect` 一轮只跑一次）。
    if (!list.includes(index)) list.push(index)
    // `draw()` 已经跑过这一趟、拿到的就是真实提交：这一趟里的 effect 不再排队（等价于
    // 「依赖没变」）。不这样做的话，冒烟里每按值渲染一次正文（`bodyOf`）都会把 `[]` 依赖的
    // effect 当成「刚挂载」重跑一遍——实测：每读一次页面就多打一次 `distill.list`。
    if (changed && !internals.inDraw) internals.pageRuns.delete(index)
  },
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  default: null,
  useRef(value) {
    const store = internals.inPage ? internals.pageSlots : internals.slots
    const index = internals.inPage ? internals.cursor - internals.pageCursor : internals.cursor
    internals.cursor += 1
    if (!(index in store)) store[index] = { current: value }
    return store[index]
  },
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
  fetch: (...args) => globalThis.fetch(...args),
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

// ---- 假 RPC ------------------------------------------------------------------------

const answers = {}
const calls = []
// 页面 effect 里没接住的 rejection 会被静默吞掉（`void (async () => …)()`）：临时挂一个端子把它打出来。

globalThis.fetch = async (url, init) => {
  const href = String(url)
  const body = JSON.parse(init.body)
  const live = href === '/api/wechat-live/rpc'
  calls.push({ live, op: body.op, args: body.args ?? body })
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
    const data = typeof answer === 'function' ? await answer(body.args ?? body) : answer
    return { ok: true, json: async () => ({ ok: true, data }) }
  } catch (err) {
    return failure(err)
  }
}

// ⚠️ 桩的另一个坑：`liveRpc` 把 `globalThis.fetch` 存在**模块作用域**里读（`fetch(...)` 走全局
// 查找，那是运行时的事），但页面那一趟是 `Component()` 直接求值出来的——它不在真实的宏任务里。
// 实测：不显式导出成 `window.fetch` 时，`ui.settings` / `ui.get` 通了，而页面的
// `distill.list` 根本没发出去、也不报错。所以两边都挂上同一个假实现。
globalThis.window.fetch = globalThis.fetch

// ---- 加载产物（拿共享产物锁）---------------------------------------------------------

const releaseLoad = acquireSharedArtifactLock('profile-page:load')
let applyPlugin
let liveAppFrom
try {
  await import('../../client.js')
  ;({ applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs'))
} finally {
  releaseLoad()
}

// ---- 树工具 ------------------------------------------------------------------------

function elements(node, match, out = []) {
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

function pageElements(node, match, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) pageElements(child, match, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) pageElements(child, match, out)
  return out
}

const texts = (node, out = []) => {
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

const textOf = (tree) => texts(tree).join('\n')
const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)

/** 「这一屏上有这句话吗」：连组件元素的 `title` / `text` / `hint` 一类字符串属性一起算。 */
function copyOf(tree) {
  const parts = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    if (typeof node === 'string' || typeof node === 'number') {
      parts.push(String(node))
      return
    }
    if (typeof node !== 'object') return
    const props = node.props ?? {}
    for (const key of ['title', 'text', 'hint', 'retryLabel']) {
      if (typeof props[key] === 'string' && props[key]) parts.push(props[key])
    }
    if (typeof node.type === 'function') walk(node.type(props))
    for (const child of node.children ?? []) walk(child)
    return
  }
  walk(tree)
  return parts.join('\n')
}

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

/**
 * `wechat_core.profile_list` 的真实形状（`vendor/wechat/wechat_core.py`）：
 * 本人永远排第一，其余按更新时间新→旧。
 */
const PROFILES = {
  dir: 'C:/Users/me/.lumii/wechat-distill',
  count: 3,
  profiles: [
    { scope: 'self', rel: 'self.md', updated: '2026-11-20 10:00:00', age_days: 2.5, stale: false, bytes: 900 },
    { scope: 'wxid_a', rel: 'contacts/wxid_a.md', updated: '2026-11-22 09:00:00', age_days: 0.4, stale: false, bytes: 700 },
    { scope: '123@chatroom', rel: 'contacts/123@chatroom.md', updated: '2026-09-01 08:00:00', age_days: 88.5, stale: true, bytes: 500 },
  ],
}

const SELF_MD = '<!-- wechat-distill scope=self updated=2026-11-20 10:00:00 -->\n# 我\n\n- 作息：晚睡\n- 称呼朋友：老铁\n'
const PEER_MD = '<!-- wechat-distill scope=wxid_a updated=2026-11-22 09:00:00 -->\n## 小李\n\n- 常聊：外卖、拼单\n'

// ---- 渲染 ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * 画一次：壳（`LiveApp`）走一遍，页面也跟着走一遍——但**页面那一半换一套槽位**。
 *
 * 为什么必须分开（终局实测到的坑）：壳与页面都从 hook 游标 0 数起，而壳的 `useState` 槽位里
 * 存的恰好也是 `{ page }`、`{ tone }` 这类对象。共用一个 `slots` 数组时，页面读到的
 * 「账号」其实是壳的「上次那一页」、读到的「画像清单」其实是壳的状态灯——**两边都「成功」**，
 * 渲染出来却是 `ProfileContent()`（没有 `.wl-profile-body`）。所以 `Component()` 这一趟
 * 走 `pageSlots`，壳那一趟走 `slots`，各自推进自己的依赖。
 */
function draw() {
  internals.renders += 1
  internals.cursor = 0
  internals.effects = []
  internals.inPage = false
  const shell = panel({}, {})
  const content = (shell?.children ?? []).find(
    (child) => String(child?.props?.className ?? '').split(/\s+/).includes('wl-content'),
  )
  const node = content?.children?.[0]
  const type = typeof node === 'function' ? node : node?.type
  if (typeof type !== 'function') return { shell, page: null, pageType: null, effects: internals.effects.slice() }
  // 页面那一趟从壳停下的那个游标接着数：页面自己的第 0 个 hook 就是这个游标。
  // `pageCursor` 记着它，页面那一半的槽位与 effect 都按 `cursor - pageCursor` 归位——
  // 注意是**接着数**，不是清零：页面里的 hook 与壳的编号是连着的，清零会让两层撞在一起。
  internals.pageCursor = internals.cursor
  internals.pageEffects = []
  internals.inPage = true
  internals.inDraw = true
  let page = null
  let pageType = null
  try {
    const pageTree = type(node.props ?? {})
    pageType = pageTree?.type
    page = typeof pageType === 'function' ? pageType(pageTree.props ?? {}) : pageTree
  } finally {
    internals.inDraw = false
    internals.inPage = false
  }
  return { shell, page, pageType, effects: internals.effects.slice() }
}

/** 页面那一趟新排上队的 effect（按游标记，壳与页面各一份）。 */
function runPageEffects() {
  let ran = 0
  for (const index of internals.pageEffects) {
    if (internals.pageRuns.has(index)) continue
    internals.pageRuns.add(index)
    ran += 1
    const cleanup = internals.pageEffectFns.get(index)()
    if (typeof cleanup === 'function') internals.pageUnmounts.push(cleanup)
  }
  return ran
}

/** 壳那一趟新排上队的 effect（`ui.get` / `ui.settings` 两条）。 */
function runShellEffects() {
  let ran = 0
  for (const index of internals.effects) {
    if (internals.ran.has(index)) continue
    internals.ran.add(index)
    ran += 1
    const cleanup = internals.effectFns.get(index)()
    if (typeof cleanup === 'function') internals.unmounts.push(cleanup)
  }
  return ran
}

async function settleAll() {
  let result = draw()
  // 页面的读数在**上一轮还没跑完**时就会发作：`useEffect` 的答复要在「这一轮画完 + 宏任务」
  // 之后才轮得到。先跑 effect，再给一条 `await tick()` 的缝，然后才画——顺序反过来的话，
  // 一条已经在飞的请求会在下一次 `reset()` **之后**才落进调用表（实测：第 2 个用例的
  // `distill.list` 记到了第 1 个用例的表里）。
  let quiet = 0
  for (let round = 0; round < 60; round += 1) {
    const ran = runShellEffects() + runPageEffects()
    result = draw()
    const dirty = internals.dirty
    internals.dirty = false
    await tick()
    await Promise.resolve()
    await tick()
    if (ran === 0 && !dirty) {
      quiet += 1
      if (quiet >= 3) break
    } else {
      quiet = 0
    }
  }
  // 收尾：最后再跑一轮、再画一次，把刚刚落地的答复提交出来。
  runShellEffects()
  runPageEffects()
  return draw()
}

/** 把还没落地的答复（`await` 链）冲干净：连着几个宏任务，让上一轮的在途请求全部结算。 */
async function drain() {
  for (let i = 0; i < 6; i += 1) {
    await tick()
    await Promise.resolve()
  }
}

/** 画面侧的重置（壳的槽位、effect 表、调用表）。 */
function reset() {
  for (const unmount of internals.unmounts.splice(0)) unmount()
  internals.slots = []
  internals.setters = new Map()
  internals.effectFns = new Map()
  internals.ran = new Set()
  internals.deps = new Map()
  internals.cursor = 0
  internals.dirty = false
  for (const key of Object.keys(answers)) delete answers[key]
  calls.length = 0
}

/**
 * 页面侧的重置：**不换槽位的身份**，只换面板。
 *
 * 为什么不能像壳那样把 `pageSlots` 清空：`reset()` 清掉之后，上一个用例还在飞的答复会写进
 * 「新」数组的同一个下标——于是它既落在第 2 个用例的槽位里（所以我们量到 `ready` + 3 行），
 * 又记在第 1 个用例的调用表里（所以我们量到 0 次 `distill.list`）。槽位按「屏幕上的反应」重建：
 * 面板换新、旧答复照旧落到旧槽位，谁也串不到谁。
 */
function newPanel() {
  internals.pageSlots = []
  internals.pageSetters = new Map()
  internals.pageEffectFns = new Map()
  internals.pageDeps = new Map()
  internals.pageEffects = []
  internals.pageRuns = new Set()
  internals.pageUnmounts = []
  panel = liveAppFrom(applyPlugin())
}

let panel = null

/**
 * 一个用例：安排答案 → 挂载面板 → 等加载完。
 *
 * `page` 缺省是 `'profile'`；`page: null` 模拟**全新安装**——没有 `live-ui.json`，Host 的
 * `ui.get` 回的是缺省页（`rpc.js` 的 `readUiPage` 把它归一成 `DEFAULT_PAGE`）。
 */
async function showProfile(setup = {}) {
  // 上一个用例的假 `fetch` 可能在 `reset()` **之后**才落地（effect 的答复是一条 await 链）。
  // 不先把它们冲干净，它们会写进下一个用例的 `calls` 与槽位里——实测：第 2 个用例看到的
  // 调用表里一个 `distill.list` 都没有，因为它的那次请求被上一轮的迟到答复挤到了 `reset` 后面。
  await drain()
  reset()
  Object.assign(answers, {
    accounts: ACCOUNTS,
    'sessions.list': [],
    'unread.list': [],
    'distill.list': PROFILES,
    'distill.get': (args) => ({
      scope: args?.scope ?? 'self',
      content: args?.scope === 'wxid_a' ? PEER_MD : SELF_MD,
      updated: '2026-11-20 10:00:00',
      stale: false,
      exists: true,
    }),
  })
  Object.assign(answers, setup.live ?? {})
  answers['ui.get'] = { page: setup.page === null ? 'profile' : (setup.page ?? 'profile') }
  newPanel()
  // `settleAll` 结束时 `result` 就是**最后一次画出来**的那一屏（见 `settleAll` 里的说明）。
  return settleAll()
}

/**
 * 页面那块 `.wl-profile` 的**宿主**（`Component`），作用是拿页面的输入再渲染一次。
 *
 * 这一页没有在 `entry.js` 上开字段（那里只挂 AI/导出/备份/足迹四页），`Component` 的
 * `PROFILE_TEST_HOOKS` 藏在产物闭包里；渲染冒烟的桩会把页面树**整体展开**，所以「点完之后
 * 那一屏」直接用页面上真的 `ProfileBody` 再渲染一次即可——它与页面上那一份是同一个函数、
 * 同一份数据（页面上那颗按钮的 `onClick` 就是它的 `onPick`）。
 *
 * 为什么找的是**宿主**而不是 `.wl-profile` 元素本身：那块 `div` 的 `type` 是字符串 `'div'`
 * （宿主元素），拿着它 `.type(props)` 只会得到一个不是组件的东西。向上走两级——`div` 的父是
 * `Component`，`Component` 的父是 `registry.js` 的薄壳 `Page`。
 */
function pageComponentOf(result) {
  // `showProfile()` 回的是 `{ shell, page, pageType }`：`page` 是 `Component` 求值后的树，
  // `pageType` 就是 `Component` 自己（外面那层薄壳 `Page` 不算）。
  if (result && typeof result === 'object' && typeof result.pageType === 'function') return result.pageType
  const page = result && typeof result === 'object' && result.page ? result.page : result
  assert.ok(page && typeof page.type === 'function', '这一屏上要能拿到页面组件（渲染冒烟靠它按值再渲染）')
  return page.type
}

/** 从根到 `target` 的节点路径（只走 `children`）。 */
function pathTo(node, target, trail = []) {
  if (!node || typeof node !== 'object') return null
  const next = [...trail, node]
  if (node === target) return next
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = pathTo(child, target, trail)
      if (found) return found
    }
    return null
  }
  for (const child of node.children ?? []) {
    const found = pathTo(child, target, next)
    if (found) return found
  }
  return null
}

/**
 * 正文那块的**组件元素**（`ProfileBody`）：`draw()` 返回的 `page` 里就是它，带着页面此刻的状态。
 * 按「组件元素 + props 里有 `list`」认——**不要再求值一次页面**（那会读到另一趟的槽位）。
 */
function bodySeat(result) {
  const seats = pageElements(result.page, (node) => typeof node.type === 'function'
    && node.props && typeof node.props === 'object'
    && node.props.list && typeof node.props.onPick === 'function')
  assert.equal(seats.length, 1, `这一屏上应当只有一份正文（实际 ${seats.length}）：${textOf(result.page).slice(0, 200)}`)
  return seats[0]
}

/** 正文那一块画出来（`ProfileBody` 的 `return`）；`overrides` 覆盖它的 props。 */
function bodyOf(result, overrides = {}) {
  const seat = bodySeat(result)
  internals.cursor = 0
  internals.pageCursor = 0
  internals.inPage = true
  try {
    return seat.type({ ...seat.props, ...overrides })
  } finally {
    internals.inPage = false
  }
}

/** 页面那一块正文的 props（`onPick` 等回调就是页面上接在按钮上的那个）。 */
function bodyProps(result) {
  return bodySeat(result).props
}

/** 页面是否落在占位/缺失上（C7 的两个失败形态）。 */
function isPlaceholder(page) {
  const copy = textOf(page)
  return /建设中/u.test(copy) || /不在这个版本里/u.test(copy)
}

// ---- 样式与令牌 ---------------------------------------------------------------------

const DSH_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-mask-3',
  '--dsw-alias-bg-module-platform',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l4',
  '--dsw-alias-border-selected',
  '--dsw-alias-brand-primary',
  '--dsw-alias-button-primary-fill',
  '--dsw-alias-button-primary-hover',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-primary-foreground',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-radius-sm',
  '--dsw-radius-md',
  '--dsw-radius-lg',
  '--dsw-font-family',
  '--dsw-specific-sidebar-fill',
])

function definedIn(text) {
  const out = new Set()
  let i = 0
  let expectProperty = true
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' || ch === "'") {
      const quote = ch
      i += 1
      while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1
      i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
      continue
    }
    if (ch === '{' || ch === ';') {
      expectProperty = true
      i += 1
      continue
    }
    if (ch === '}') {
      expectProperty = false
      i += 1
      continue
    }
    if (expectProperty && ch === '-' && text[i + 1] === '-') {
      const match = /^--[a-zA-Z0-9-]+\s*:/.exec(text.slice(i, i + 80))
      if (match) out.add(match[0].slice(0, match[0].lastIndexOf(':')).trim())
    }
    if (ch !== ' ' && ch !== '\n' && ch !== '\t' && ch !== '\r') expectProperty = false
    i += 1
  }
  return out
}

// ---- 用例 ---------------------------------------------------------------------------

// 1) **全新安装**：没有 `live-ui.json`（`ui.get` 只回缺省页）→ 第一屏必须是「用户画像」本身。
//
// 终审 C7 就是这一条：`profile` 是缺省页，却没有 `src/live/pages/profile/`，
// `pageComponent('profile')` 回 `undefined`，第一屏画的是「用户画像 建设中」。
{
  const { page, shell } = await showProfile({ page: null })
  const content = ((shell?.children ?? []).find(
    (child) => String(child?.props?.className ?? '').split(/\s+/).includes('wl-content'),
  ))
  assert.equal(content?.props?.['aria-label'], '用户画像', '全新安装的第一屏必须停在「用户画像」')
  assert.equal(isPlaceholder(page), false, `全新安装的第一屏不能是占位：${textOf(page).slice(0, 300)}`)
  // 真的发出了读画像的请求（不是一个空壳页面）。
  assert.ok(calls.some((call) => call.live && call.op === 'distill.list'), '这一页要真的去读画像清单')
  // 那个 id 在页面表里就是缺省页（两处不能各写各的）。
  const defs = await import('../../lib/live/pages.js')
  assert.equal(defs.DEFAULT_PAGE, 'profile', '缺省页是 profile：这条用例钉的就是它必须真存在')
}

// 2) 画像清单读得到：本人排第一，其余按更新时间；行上是名字与「多久没更新」。
{
  const result = await showProfile()
  const body = bodyOf(result)
  const rows = byClass(body, 'wl-profile-row')
  assert.deepEqual(rows.map((node) => node.props['data-scope']), ['self', 'wxid_a', '123@chatroom'],
    '本人永远排第一，其余按更新时间新→旧（与 `wechat_core.profile_list` 同一条）')
  assert.match(textOf(rows[0]), /我/u, '本人那一行说「我」')
  assert.match(textOf(rows[1]), /2 天前更新|1 天前更新|今天更新|天前更新/u, `行上要有「多久没更新」：${textOf(rows[1])}`)
  // 过期（≥30 天）那一份要看得出来。
  assert.equal(rows[2].props['data-stale'], 'true', '很久没更新的那一份要标出来')
  assert.match(textOf(rows[2]), /该更新了/u)
  // 清单下面是画像目录：白盒 Markdown 在哪。
  assert.match(textOf(body), /wechat-distill/u, '要说画像在哪（可手改）')
  assert.equal(calls.filter((call) => call.live && call.op === 'distill.list').length, 1,
    `进页面只读一次清单（实际调用：${calls.map((call) => `${call.live ? 'live' : 'set'}:${call.op}`).join(', ')}）`)
  // **这一页现在自己就是生成入口**（Task 2 对齐 WeFlow）：页头三颗按钮，批量面板在左列底部。
  // 以前的那条断言钉的是「不提供生成入口」，那是只读版本的范围，已经作废。
  const head = byClass(result.page, 'wl-profile-head-actions')[0]
  assert.ok(head, '页头要有那三颗按钮')
  const headText = textOf(head)
  for (const label of ['刷新', '预览我的画像', '生成我的画像']) {
    assert.ok(headText.includes(label), `页头要有「${label}」：${headText}`)
  }
  assert.equal(byClass(result.page, 'wl-profile-batch-toggle').length, 1, '左列要有「批量生成」折叠条')
  // 批量面板**折着**的时候不该去打会话清单：能看画像的人不一定在看会话。
  assert.equal(calls.filter((call) => call.live && (call.op === 'sessions.list' || call.op === 'unread.list')).length, 0,
    '没展开「批量生成」就不去读会话清单')
}

// 2a) 「批量生成」展开：勾两个人 → 生成 → 进度 `第 1/N`、`第 2/N`，并且**没有**批量后端 op。
{
  const result = await showProfile({
    live: {
      'sessions.list': [
        { talker: 'wxid_a', name: '张三', unread: 0 },
        { talker: '123@chatroom', name: '项目群', unread: 3 },
        { talker: 'wxid_ghost', name: '张三的同事', unread: 0 },
      ],
      'distill.generate': { scope: 'wxid_a', sessionId: 's-1', title: 'PC微信 · 画像 张三', prompt: '…' },
    },
  })
  const props = bodyProps(result)
  assert.equal(typeof props.onBatchOpen, 'function', '批量面板的开关要接在页面上')
  // 展开：读一次会话清单，候选项按搜索词过滤。
  //
  // ⚠️ 这一步**不能**走 `props.onBatchOpen(true)` 再等：桩的 setter 只写槽位，挂载之后的写入
  // 到不了下一轮渲染（见 `src/live/state.js` 文件头），"展开之后"那个状态只能按值渲染出来。
  // 所以这里钉两件事：`onBatchOpen` 确实是「设置展开」那一个回调（直接调它不报错），
  // 以及候选行 / 勾选 / 进度长什么样——用 `bodyOf` 把 `batch` 换掉。
  props.onBatchOpen(true)
  bodyProps(result).onBatchOpen(false)
  await drain()
  const opened = bodyOf(result, {
    batch: { open: true, keyword: '张三', picked: [], running: false, index: 0, total: 0, line: '' },
    sessions: {
      status: 'ready',
      error: null,
      rows: [
        { talker: 'wxid_a', name: '张三', unread: 0 },
        { talker: '123@chatroom', name: '项目群', unread: 3 },
        { talker: 'wxid_ghost', name: '张三的同事', unread: 0 },
      ],
    },
  })
  assert.equal(byClass(opened, 'wl-profile-batch-body').length, 1, '展开之后要有面板本体')
  const items = byClass(opened, 'wl-profile-batch-item')
  assert.deepEqual(items.map((node) => node.props.title), ['wxid_a', 'wxid_ghost'], '搜索词只留匹配的会话（名字或 wxid）')
  assert.match(textOf(items[0]), /张三/u)
  // 勾中两格：按钮上的数字跟着走。
  const checked = bodyOf(result, {
    batch: { open: true, keyword: '', picked: ['wxid_a', '123@chatroom'], running: false, index: 0, total: 0, line: '' },
    sessions: {
      status: 'ready',
      error: null,
      rows: [
        { talker: 'wxid_a', name: '张三', unread: 0 },
        { talker: '123@chatroom', name: '项目群', unread: 3 },
      ],
    },
  })
  const actions = byClass(checked, 'wl-profile-batch-actions')[0]
  assert.match(textOf(actions), /生成选中（2）/u, '按钮上要写勾了几个')
  assert.equal(byClass(checked, 'wl-profile-batch-count')[0] ? textOf(byClass(checked, 'wl-profile-batch-count')[0]) : '', '已选 2')
  // 进度条：跑起来时写 `第 i/N`，锁定勾选。
  const rows2 = [{ talker: 'wxid_a', name: '张三', unread: 0 }, { talker: '123@chatroom', name: '项目群', unread: 3 }]
  const running = bodyOf(result, {
    batch: { open: true, keyword: '', picked: ['wxid_a', '123@chatroom'], running: true, index: 1, total: 2, line: '第 1/2：正在生成「wxid_a」…', done: null },
    sessions: { status: 'ready', error: null, rows: rows2 },
    busy: 'generating:batch',
  })
  const progress = byClass(running, 'wl-profile-batch-progress')[0]
  assert.ok(progress, '跑的时候要有一行进度')
  assert.match(textOf(progress), /第 1\/2/u, `进度要写「第 i/N」：${textOf(progress)}`)
  assert.match(textOf(byClass(running, 'wl-profile-batch-actions')[0]), /生成中（1\/2）/u)
  assert.equal(byClass(running, 'wl-profile-batch-item')[0].children[0].props.disabled, true, '跑的时候不许再改勾选')
  assert.equal(calls.filter((call) => /batch/u.test(call.op)).length, 0, '批量生成不该有专门的后端 op')
}

// 2c) 预览态：WeFlow 那一屏「预览：xxx」+ 丢弃 / 保存，正文只读（`<pre>`）。
{
  const result = await showProfile()
  const shown = bodyOf(result, {
    preview: { scope: 'wxid_a', title: 'wxid_a', content: PEER_MD, note: '这一份来自编辑框，**还没保存**' },
  })
  const pane = byClass(shown, 'wl-profile-pane')[0]
  assert.equal(pane.props['data-mode'], 'preview', '预览态要标成 preview')
  assert.match(textOf(byClass(pane, 'wl-profile-pane-title')[0]), /预览：wxid_a/u, '标题写「预览：<名字>」')
  const pre = byClass(pane, 'wl-profile-text')[0]
  assert.equal(pre.type, 'pre', '预览是只读的 <pre>（不是编辑框）')
  assert.match(textOf(pre), /常聊：外卖、拼单/u, '预览里是那份正文')
  assert.ok(!textOf(pre).includes('<!--'), '时间戳注释不出现在预览里')
  const actions = textOf(byClass(pane, 'wl-profile-pane-actions')[0])
  assert.match(actions, /丢弃/u)
  assert.match(actions, /保存/u)
}

// 2d) 编辑态：正文可编辑；没改过时「保存」是灰的，改过才亮。
{
  const result = await showProfile()
  const base = {
    picked: { scope: 'wxid_a', status: 'ready', content: PEER_MD, updated: '2026-11-22 09:00:00', stale: false, error: null },
    draft: { scope: 'wxid_a', text: PEER_MD.trimEnd(), saved: PEER_MD.trimEnd() },
  }
  const clean = bodyOf(result, base)
  const editor = byClass(clean, 'wl-profile-editor')[0]
  assert.ok(editor, '编辑态要有一个编辑框')
  assert.equal(editor.type, 'textarea')
  assert.match(editor.props.value, /常聊：外卖、拼单/u, '编辑框里是这份正文')
  const cleanSave = byClass(clean, 'wl-profile-pane-actions')[0].children
    .find((node) => typeof node === 'object' && /保存/u.test(textOf(node)))
  assert.equal(cleanSave.props.disabled, true, '没改过时「保存」不该能点（点了等于覆盖重写一遍）')
  const dirty = bodyOf(result, { ...base, draft: { ...base.draft, text: `${base.draft.text}\n- 新的一条` } })
  const dirtySave = byClass(dirty, 'wl-profile-pane-actions')[0].children
    .find((node) => typeof node === 'object' && /保存/u.test(textOf(node)))
  assert.equal(dirtySave.props.disabled, false, '改过之后「保存」要能点')
  // 删除要走二次确认：先点「删除」，再点「确认删除」。
  const asked = bodyOf(result, { ...base, confirm: 'wxid_a' })
  const confirmBox = byClass(asked, 'wl-profile-confirm')[0]
  assert.ok(confirmBox, '点「删除」之后要有一块确认')
  assert.match(textOf(confirmBox), /不能恢复/u, '要说清删了不能恢复')
}


// 2b) 点一份 → 去读它的正文，读回来的是**原文**（时间戳那一行注释去掉，其余逐字保留）。
{
  const result = await showProfile()
  const props = bodyProps(result)
  // 页面上那一行接的就是同一个 `onPick`。
  const row = byClass(bodyOf(result), 'wl-profile-row')[1]
  assert.equal(typeof props.onPick, 'function')
  row.props.onClick()
  await settleAll()
  const got = calls.filter((call) => call.live && call.op === 'distill.get')
  assert.equal(got.length, 1, '点一份就发一次 `distill.get`')
  assert.equal(got[0].args.scope, 'wxid_a', '读的就是点的那一份')
  // 「点完之后那一屏」按值渲染（桩不保存挂载后的写入，见文件头）。
  const shown = bodyOf(result, { picked: { scope: 'wxid_a', status: 'ready', content: PEER_MD, updated: '2026-11-22 09:00:00', stale: false, error: null }, draft: { scope: 'wxid_a', text: PEER_MD.trimEnd(), saved: PEER_MD.trimEnd() } })
  const pane = byClass(shown, 'wl-profile-pane')[0]
  assert.ok(pane, `右边要画出这份画像：${textOf(shown).slice(0, 300)}`)
  // 点开一份进的是**编辑态**（WeFlow 同一条：能读就能改），但正文一个字都没改。
  const body = byClass(pane, 'wl-profile-editor')[0]
  const text = String(body?.props?.value ?? '')
  assert.match(text, /常聊：外卖、拼单/u, '正文里要有画像的内容')
  // 编辑框里留着头注释是**故意的**：保存时侧车会重写文件头，而用户看不见那一行；
  // 如果这里把它去掉，打开一份没改过的画像「保存」就会亮着（点一下等于把文件头删了重写）。
  // 所以这条反过来钉：注释在框里，而**显示**的那一屏（预览态）把它去掉。
  assert.match(text, /^<!-- wechat-distill/u, '编辑框里保留完整原文（含文件头注释）')
  assert.match(textOf(pane), /2026-11-22 09:00:00 更新/u, '正文上面写它什么时候更新的')
  assert.match(textOf(pane), /小李|wxid_a/u, '标题是这一份画像的名字')
}

// 3) 画像清单**读不到**：画失败块，绝不画成「还没有生成过画像」（失败 ≠ 空结果）。
{
  const result = await showProfile({
    live: {
      'distill.list': () => {
        throw Object.assign(new Error('微信侧车没在运行'), { code: 'not_running' })
      },
    },
  })
  const report = byClass(result.page, 'wl-report')[0]
  assert.ok(report, `读不到画像要画失败块：${textOf(result.page).slice(0, 300)}`)
  assert.match(copyOf(report), /读不到画像清单/u, '标题说清是哪一步没成')
  assert.equal(byData(report, 'data-error-code', 'not_running').length, 1, '码原样留在失败块上')
  const copy = copyOf(result.page)
  assert.ok(!copy.includes('还没有生成过画像'), `「读不到」不许说成「还没有」：${copy.slice(0, 400)}`)
}

// 4) 真的一份都没有：这一页自己就能生成（不再把人赶去设置页）。
{
  const result = await showProfile({ live: { 'distill.list': { dir: 'C:/x/wechat-distill', count: 0, profiles: [] } } })
  const copy = copyOf(result.page)
  assert.match(copy, /还没有生成过画像/u)
  assert.match(copy, /生成我的画像/u, '要说清这一页就能生成')
  assert.match(copy, /批量生成/u, '也要指到批量生成')
  assert.ok(!copy.includes('读不到画像清单'), '真没有的时候不许说读不到')
}

// 5) 账号清单失败：账号行说「读不到本机微信账号」；画像照旧读（画像不按账号分）。
{
  const result = await showProfile({
    live: {
      accounts: () => {
        throw Object.assign(new Error('环境前置检查未通过：微信未运行'), { code: 'env_not_ready' })
      },
    },
  })
  const accountBar = byClass(result.page, 'wl-account-bar')[0]
  assert.ok(accountBar, '账号行要在')
  assert.match(textOf(accountBar), /读不到本机微信账号/u, '账号清单失败要说「读不到」')
  // 画像清单照旧读到了（不是被账号的失败拖成空）。
  assert.ok(byClass(result.page, 'wl-profile-row').length === 3, `画像清单不该被账号失败拖空：${textOf(result.page).slice(0, 300)}`)
}

// 6) 样式与产物：这一页渲染到的类名都有样式；没有字面色值；令牌都是真的。
{
  const result = await showProfile()
  bodyOf(result, { picked: { scope: 'self', status: 'ready', content: SELF_MD, updated: '', stale: false, error: null } })
  const css = styleTags[styleTags.length - 1].textContent
  const files = [
    new URL('../../src/live/pages/profile/index.js', import.meta.url),
    new URL('../../src/live/components/account-bar.js', import.meta.url),
    new URL('../../src/live/report.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/[\s${}?:.]+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 5, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of ['wl-profile', 'wl-profile-body', 'wl-profile-list', 'wl-profile-row',
    'wl-profile-stale', 'wl-profile-view', 'wl-profile-text', 'wl-profile-editor',
    'wl-profile-batch', 'wl-profile-batch-toggle', 'wl-profile-batch-item', 'wl-profile-batch-progress']) {
    assert.match(css, new RegExp(`\\.${wanted}(?![a-z0-9-])`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')
  const pageCss = css.slice(css.indexOf('.wl-profile'))
  const variables = [...pageCss.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1])
  assert.ok(variables.length > 0, '用户画像那一段一个 CSS 变量都没有？')
  const defined = definedIn(css)
  const unknown = [...new Set(variables)].filter((name) => !DSH_TOKENS.has(name) && !defined.has(name))
  assert.deepEqual(unknown, [], `这些令牌既不是 DSH 真有的、样式表里也没定义过：${unknown.join(', ')}`)

  // 产物里的中文被 esbuild 转义成 `\uXXXX`；还原后再找。读 `client.js` 也要拿锁。
  const releaseRead = acquireSharedArtifactLock('profile-page:bundle')
  let bundle
  try {
    bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  } finally {
    releaseRead()
  }
  bundle = bundle.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['用本地统计和真实原话整理出', '还没有生成过画像', '读不到画像清单', '生成选中（']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」——构建可能漏了这一页`)
  }
}

// 7) 源码门禁（与 AI Agent 页 / 足迹页同一套的两个坑）：块注释紧贴非导出 `function`、名字撞 import。
{
  const file = new URL('../../src/live/pages/profile/index.js', import.meta.url)
  const text = readFileSync(file, 'utf8')
  const glued = [...text.matchAll(/\*\/\s*\n\s*(?!export\b)(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gu)]
    .map((match) => match[1])
  assert.deepEqual(glued, [], `有块注释紧贴非导出函数：${glued.join(' / ')}`)
  const imported = new Set()
  for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from/gu)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim()
      if (name) imported.add(name)
    }
  }
  const declared = new Set()
  for (const match of text.matchAll(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gmu)) declared.add(match[1])
  for (const match of text.matchAll(/^\s*const\s+([A-Za-z_$][\w$]*)\s*=/gmu)) declared.add(match[1])
  const clash = [...declared].filter((name) => imported.has(name)).sort()
  assert.deepEqual(clash, [], `这些名字与 import 撞了（会静默遮住 import）：${clash.join(', ')}`)
}

console.log('profile-page ok')
