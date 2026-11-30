// 聊天页的渲染冒烟测试：**真的渲染一遍**，不启动 DSH、不碰侧车。
//
// 跑法：node plugins/vyra-wechat-local/test/live/chat-page.mjs
//
// 为什么要有它：`npm run build:client` 只证明「打得出来」，证明不了「画得对」。
// 聊天页是本任务唯一的界面，它有几条不能踩的线（见 `src/live/pages/chat/index.js` 文件头），
// 其中多数只有真渲染才看得出来：
//   1. 失败要显示「微信没运行」/ 真实报错原文，**不能**显示成空列表；
//   2. 真空的会话才显示「这个会话没有消息」；
//   3. 被侧车截断的长消息要标「内容不完整」，不能把前 400 字当全文；
//   4. 图片/视频是**真实媒体**（`<img>` / `<video controls>` 指向 `/api/wechat-live/media`），
//      加载失败要显示原因（`FailureReport`），不能留破图；语音是 `[语音]`、系统消息单独一行、
//      群里标说话人；
//   5. 滚到顶部（`column-reverse` 下的 `scrollTop === 0`）会用 `cursor` 取更早一页；
//   6. 页面真的注册进了主面板：点顶栏「聊天」切得过去，画的是它而不是「建设中」。
//
// ## 渲染器
//
// React 由宿主提供，这里换成一套同步的桩，按 React 的「一个组件树一条线」模拟：
//   - **每次渲染从游标 0 开始，先主面板（`LiveApp`）后当前页**，两者共用同一个槽位编号空间；
//   - `useState` 把值存在编号槽位里，setter 记住**自己的槽位号**；
//   - `useEffect` 也占一个槽位，每次渲染只跑**没跑过**的那些；
//   - 每一轮「提交」后，有 setState 就再来一轮，直到静默。
//
// 任何一次额外渲染都必须**从游标 0 开始**，否则会读到别的组件的槽位——`renderOnce` 统一处理。
import assert from 'node:assert/strict'

import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'
import { readdirSync, readFileSync } from 'node:fs'

// ---- React 桩 -----------------------------------------------------------------------

const internals = {
  /** 按 hook 调用顺序编号的槽位：`useState` 的值、`useRef` 的 `{current}`。 */
  slots: [],
  /** 槽位号 → setter。 */
  setters: new Map(),
  /** 槽位号 → `useEffect` 回调。 */
  effectFns: new Map(),
  cursor: 0,
  dirty: false,
  /** 这一次渲染遇到的 effect 槽位（按顺序）。 */
  effects: [],
  /** 已经跑过的 effect 槽位。 */
  ran: new Set(),
  /** 槽位号 -> 上一次的 deps（判要不要重跑 effect）。 */
  deps: new Map(),
  unmounts: [],
}

const React = {
  createElement: (type, props, ...children) => {
    const next = props ?? {}
    // React 把 `ref` 从 props 里摘出来放在元素上；桩照做，页面读到的就是 `element.props.ref`。
    // 不在 props 里保留一份（真 React 也没有），否则页面与测试会读到两个不同的对象。
    return { type, props: next, children: children.flat(Infinity) }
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
    // **每次都更新闭包**：页面写的是 `useEffect(() => {...}, [account])`，每次渲染都会生成一个
    // 捕获**当前** `account` 的新闭包。只在第一次登记、之后一直跑旧闭包的话，effect 里的
    // `account` 永远是第一次渲染时的值（通常是 null），列表就永远停在「正在读取会话…」。
    internals.effectFns.set(index, fn)
    // 依赖没变就不重跑（与 React 一致）；没给 deps 视为每次都跑。
    const previous = internals.deps.get(index)
    const changed = !deps || !previous
      || deps.length !== previous.length
      || deps.some((dep, i) => !Object.is(dep, previous[i]))
    if (changed) internals.deps.set(index, deps ? deps.slice() : null)
    internals.effects.push(index)
    if (changed) internals.ran.delete(index)
  },
  // `useState` 的**初值函数**在真 React 里是惰性的：只在首次挂载时跑一次。桩里也照做——
  // 否则每次渲染都会求值它（`takeTarget` 这类"只读一次"的东西会被反复调用）。
  __lazyState(initial) {
    return typeof initial === 'function' ? initial() : initial
  },
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useRef(value) {
    const index = internals.cursor
    internals.cursor += 1
    if (!(index in internals.slots)) internals.slots[index] = { current: value }
    return internals.slots[index]
  },
}

globalThis.window = {
  __ModuleLoader__: {
    load: ({ factory }) => {
      globalThis.__plugin = factory((name) => {
        if (name === 'react' || name === 'react/jsx-runtime') return React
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
}

// ---- 假 RPC ------------------------------------------------------------------------

/** op -> (args) => data，或抛一个带 `code` 的 Error（模拟侧车失败信封）。 */
const answers = {}
const calls = []
/** 媒体路由的假回应：`mediaAnswer(url)` → `{ status, body }`（默认 404「本机没有」）。 */
let mediaAnswer = () => ({ status: 404, body: { ok: false, error_code: 'image_missing', detail: '图没落到本地' } })
/** 每个 `fetch` 的 URL，媒体请求也在里面（按 `/api/wechat-live/media` 区分）。 */
const fetched = []

globalThis.fetch = async (url, init) => {
  const href = String(url)
  fetched.push(href)
  // 媒体路由是 GET（没有请求体）：`<img>` 的 error 之后，页面自己再问一次拿失败信封。
  if (href.startsWith('/api/wechat-live/media')) {
    const answer = mediaAnswer(href)
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => answer.body,
    }
  }
  const { op, args } = JSON.parse(init.body)
  calls.push({ op, args })
  const answer = answers[op]
  const failure = (err) => ({
    ok: true,
    json: async () => ({
      ok: false,
      error_code: err.code ?? 'internal_error',
      detail: err.message,
      suggestion: err.suggestion,
    }),
  })
  // 真 Host 会把 `ui.set` 落盘、下次 `ui.get` 读回它。桩里用同一份记忆——否则"重新挂载"
  // 时外壳恢复的是旧的那一页（刚切过去又跳回去），与真实行为不一致。
  if (op === 'ui.set' && args?.page && answers['ui.get'] !== undefined) answers['ui.get'] = { page: args.page }
  if (!answer) return failure(new Error(`测试没有安排 op ${op}`))
  try {
    const data = typeof answer === 'function' ? await answer(args) : answer
    return { ok: true, json: async () => ({ ok: true, data }) }
  } catch (err) {
    return failure(err)
  }
}

// 读产物要拿**共享产物锁**：`build-guard.test.js` 会真的重写 `client.js`（注入 / 还原），
// 同一时刻读到写了一半的文件，这里就会报一堆与页面无关的错（`shared-artifact-lock.mjs` 文件头）。
const releaseLoad = acquireSharedArtifactLock('load-client')
let applyPlugin
let liveAppFrom
try {
  await import('../../client.js')
  ;({ applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs'))
} finally {
  releaseLoad()
}

// ---- 树工具 -------------------------------------------------------------------------

const elements = (node, match, out = []) => {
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

/**
 * 按类名找节点，对**渲染出来的树**断言（`elements`：与页面实际画出来的展开顺序一致）。
 *
 * 为什么不换成 `walk`：`walk` 会把函数组件**再求值一遍**，得到的是一棵用户看不到的树——
 * 拿它断言，页面结构变了（比如选中态从按钮挪到行上）而断言照样过，就等于没测。
 * `elements` 只展开「宿主元素的直接子节点是那个函数组件」这一层，结果与真实渲染同形。
 */
const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))

/**
 * 与 `elements` 一样按类名/属性找节点，但**会真的把函数组件求值一层再往下走**。
 *
 * 为什么要第二个遍历器：`elements` 遇到函数组件是把**元素本身**返回（不调用它），
 * 所以「工具条上的搜索按钮」「输入框的确认按钮」这些深层组件的 props 一个都看不到——
 * 用它写断言会静默通过（断言的对象是 `undefined`，`assert.ok` 直接炸出来），或者
 * 更糟：断言恰好命中了外层同名元素而其实没测到要测的东西。
 *
 * 防护：同一个元素对象只求值一次（组件链本身有环时不会转圈），求值抛错就当没这个节点
 * （深层组件在桩里缺状态时不该让整条测试崩掉）。
 */
function walk(node, match, out = [], seen = new Set()) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) walk(child, match, out, seen)
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    if (seen.has(node)) return out
    seen.add(node)
    let rendered
    try {
      rendered = node.type(node.props)
    } catch {
      return out
    }
    walk(rendered, match, out, seen)
    return out
  }
  if (match(node)) out.push(node)
  for (const child of node.children ?? []) walk(child, match, out, seen)
  return out
}

// ---- 夹具 ---------------------------------------------------------------------------

// `accounts` RPC 返回 `{ active, accounts }`：页面从 `active` 取当前账号、从 `accounts` 取清单。
const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }
const SESSION_A = { talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 1_768_459_200 }
const SESSION_G = { talker: 'room@chatroom', name: '项目群', last: '[图片 17KB]', unread: 0, ts: 1_768_459_000 }

function message(overrides = {}) {
  return {
    talker: 'wxid_a',
    localId: 1,
    time: 1_768_459_200,
    fromMe: false,
    type: 'text',
    sender: '',
    name: '小王',
    text: '你好',
    truncated: false,
    textLen: 2,
    imageMd5: null,
    imageName: null,
    videoMd5: null,
    videoLen: 0,
    atMe: false,
    agentSent: false,
    ...overrides,
  }
}

const page = (messages, extra = {}) => ({
  talker: 'wxid_a',
  name: '小王',
  count: messages.length,
  messages,
  cursor: messages.length ? Math.min(...messages.map((m) => m.time)) : null,
  hasMore: false,
  ...extra,
})

// ---- 渲染 ---------------------------------------------------------------------------

/** 让出事件循环：`fetch` 桩 → `json()` → 页面回调，链了好几层微任务。 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

let panel = null

/**
 * 一次渲染：**游标从 0 开始**，先主面板、再当前页。
 * 返回 `{ shell, page, effects }`：`shell` 是主面板的树（已包含当前页元素），`page` 是当前页的树。
 *
 * **全程同步**：桩的 hook 槽位是一根全局游标，`await` 会把它让给别的组件，槽位就串了。
 * 页面组件本身是同步薄壳（`shell/pages.js` 的 `lazyPage`），真正的组件在它内部按
 * 已完成的 `import()` 取——所以这里不需要（也不允许）等任何 promise。
 */
function renderOnce() {
  internals.cursor = 0
  internals.effects = []
  internals.cursor = 0
  const shell = panel({}, {})
  const content = (shell?.children ?? []).find(
    (child) => String(child?.props?.className ?? '').split(/\s+/).includes('wl-content'),
  )
  const node = content?.children?.[0]
  const type = typeof node === 'function' ? node : node?.type
  const pageTree = typeof type === 'function' ? type(node?.props ?? {}) : null
  // `shell/pages.js` 的 `lazyPage` 是一个薄壳：它只返回 `h(真组件, null)`。
  // 页面的 hook（useState/useEffect）都在**下一层**，所以必须把薄壳再求值一层，
  // 否则 `effects` 里根本没有页面的 effect，异步加载永远不会被驱动。
  const inner = pageTree?.type
  const resolvedTree = typeof inner === 'function' ? inner(pageTree.props ?? {}) : pageTree
  return { shell, page: resolvedTree, effects: internals.effects.slice() }
}

/** 重渲染直到没有 setState（相当于 React 的重渲染循环）。 */
async function settle() {
  internals.ran = new Set()
  let result = renderOnce()
  for (let round = 0; round < 30; round += 1) {
    await tick()
    for (const index of result.effects) {
      if (internals.ran.has(index)) continue
      internals.ran.add(index)
      const cleanup = internals.effectFns.get(index)()
      if (typeof cleanup === 'function') internals.unmounts.push(cleanup)
    }
    await tick()
    const dirty = internals.dirty
    internals.dirty = false
    if (!dirty) break
    result = renderOnce()
  }
  return result
}

/** 每个用例都从干净的槽位开始（桩的状态是全局的）。 */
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
  fetched.length = 0
  mediaAnswer = () => ({ status: 404, body: { ok: false, error_code: 'image_missing', detail: '图没落到本地' } })
}

/**
 * 一个用例 = 安排答案 → 渲染主面板 → 点顶栏「聊天」→ 等加载完。
 * 返回 `{ shell, page }`：`page` 是聊天页这一次渲染的树。
 *
 * 媒体路由的假回应也在这里安排：`setup` 里给 `mediaAnswer` 一项（**不是**在外面先赋值——
 * `showChat` 开头的 `reset()` 会把上一次用例的桩清回默认值）。
 */
async function showChat(setup) {
  reset()
  // 页面先问「当前是哪个账号」，再按账号读会话；没排这两个 op 的话页面停在「正在读取会话…」，
  // 于是每个用例都以为页面没渲染——所以给一个默认账号，用例可以覆盖。
  Object.assign(answers, { accounts: ACCOUNTS, 'sessions.list': [SESSION_A, SESSION_G], 'unread.list': [] })
  Object.assign(answers, setup)
  if (typeof setup.mediaAnswer === 'function') mediaAnswer = setup.mediaAnswer
  // `ui.get` 必须在 apply 之前就说「停在聊天页」：主面板的恢复 effect 会把它的结果写进
  // `active`；否则它会和用户点的「聊天」落进同一批更新，谁赢取决于时序。
  answers['ui.get'] = { page: 'chat' }
  panel = liveAppFrom(applyPlugin())
  let result = renderOnce()
  result = await settle()
  // 用户真实的入口是**点顶栏的「聊天」**，不依赖 `ui.get` 的恢复时序。
  const tab = elements(result.shell, (node) => node.props?.['data-page'] === 'chat')[0]
  assert.ok(tab, '顶栏里必须有「聊天」这一项')
  tab.props.onClick()
  // 点完先渲一次再等：真实 React 里点击之后是「同一批更新 → 一次重渲染」，桩只在下一轮才渲染。
  renderOnce()
  result = await settle()
  const label = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(label?.props?.['aria-label'], '聊天', '点「聊天」之后主面板必须停在聊天页')
  assert.ok(result.page, '当前页必须能渲染出树')
  return result
}

/** 重渲染 + 等请求（点会话 / 翻页之后）。 */
const rerender = () => settle()

/**
 * 找到某一会话行并点它。
 *
 * 行本身是 `div[data-talker]`（`components/conversation-rows.js` 的 `ListRow`），**可点的是
 * 它里面的那个按钮**（行尾的未读点是并列的兄弟，不能一起算成"点了会话"）。
 *
 * @returns {object} 被点的按钮元素
 */
function clickRow(tree, talker) {
  const row = walk(tree, (node) => node.props?.['data-talker'] === talker)[0]
  assert.ok(row, `会话列表里要有 ${talker} 这一行`)
  const hit = row.children.find((child) => child && child.type === 'button')
  assert.ok(hit && typeof hit.props.onClick === 'function', `${talker} 这一行要能点`)
  hit.props.onClick()
  return hit
}

/**
 * 点开一个会话，并断言**用户看到的是那个会话的消息**。
 *
 * 这是聊天页的主路径，以前出过一个很隐蔽的 bug：点会话之后 `history.read` 确实发了、
 * 也回来了，但右侧仍停在「正在读取聊天记录…」——会话在账号那条线里被清掉了，
 * 消息流拿到的 `conversation` 已经不是刚点的那一个。所以这里不从侧面断言「请求发过」，
 * 而是从**渲染结果**断言：
 *   - 右侧标题是该会话的显示名；
 *   - 消息流里出现这个会话的消息正文；
 *   - 页面上**没有**「正在读取聊天记录…」。
 *
 * @param {object} shown `showChat()` 的返回值
 * @param {string} talker 要点开的会话
 * @param {string} expectText 消息流里必须出现的正文
 */
async function openConversation(shown, talker, expectText) {
  clickRow(shown.page, talker)
  const { page: tree } = await rerender()
  const all = texts(tree).join('\n')
  assert.ok(!all.includes('正在读取聊天记录…'), `点开 ${talker} 之后不能停在「正在读取聊天记录…」：${all}`)
  assert.ok(all.includes(expectText), `点开 ${talker} 之后要看到它的消息「${expectText}」：${all}`)
  return tree
}

// ---- 用例 ---------------------------------------------------------------------------

// 1) 会话列表：名字、预览、未读点；没选会话时右侧提示。
{
  // 只带已知的 op：`accounts` 不在桩的默认答案里时，页面会走「读不到账号」那条分支，
  // 账号行整块换成失败块——那样下面的会话断言看起来过了，实际测的是另一条路径。
  const shown = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A, SESSION_G],
    'unread.list': [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 0 }],
    'history.read': page([]),
  })
  const tree = shown.page
  const all = texts(tree).join('\n')
  assert.ok(all.includes('小王') && all.includes('项目群'), `会话都要列出来：${all}`)
  assert.ok(all.includes('在吗'), '最后一条预览要出现')
  const badges = byClass(tree, 'wl-conv-badge')
  assert.equal(badges.length, 1, '只有一个未读点')
  assert.ok(texts(badges[0]).join('').includes('2'), '未读数是 2')
  assert.ok(all.includes('选一个会话'), '还没点会话时右侧提示选一个')
  // 第二轮反馈第 8 条：**页面里不再有账号行**。原来这里断言「账号：」一定出现；现在
  // 换号只发生在面板顶栏右上角（`shell/app.js` 的 `AccountMenu`，由
  // `test/live/shell-layout.test.js` 钉住），页面里画出来反而是用户点名要删的东西。
  assert.ok(!all.includes('账号：'), `这一页不该再有账号行（换号在顶栏右上角）：${all.slice(0, 300)}`)
  assert.equal(byClass(tree, 'wl-account-bar').length, 0, '页面里不该再渲染旧的账号行')
  assert.equal(elements(tree, (node) => node.props?.id === 'wl-account-select').length, 0, '页面里不该再有换号下拉框')
  assert.ok(calls.some((c) => c.op === 'sessions.list' && c.args.account === 'wxid_me'))
}

// 2) **点会话 → 右侧就是它的消息**（不是「正在读取聊天记录…」）；群消息标说话人、日期线、
//    系统消息、图片/视频的真实媒体标签、语音、长消息缺字提示。
{
  const shown = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_G],
    'unread.list': [],
    'history.read': (args) => {
      if (args.beforeTs !== undefined) return page([])
      assert.equal(args.talker, 'room@chatroom', '点会话后按 talker 读历史')
      assert.equal(args.account, 'wxid_me')
      return page([
        message({ talker: 'room@chatroom', localId: 1, time: 1_768_459_200, sender: '张三', text: '早上好' }),
        message({ talker: 'room@chatroom', localId: 2, time: 1_768_459_210, sender: '张三', text: '收到吗' }),
        message({ talker: 'room@chatroom', localId: 3, time: 1_768_459_220, type: 'image', sender: '张三', imageMd5: 'a'.repeat(32), text: '[图片 17KB]' }),
        message({ talker: 'room@chatroom', localId: 4, time: 1_768_459_230, type: 'video', sender: '张三', videoMd5: 'c'.repeat(32), videoLen: 2048, text: '[视频 3 秒]' }),
        message({ talker: 'room@chatroom', localId: 5, time: 1_768_459_240, type: 'voice', sender: '张三', text: '[语音 3.2 秒]' }),
        message({ talker: 'room@chatroom', localId: 6, time: 1_768_459_250, type: 'system', text: '张三 撤回了一条消息' }),
        // 真缺字：侧车只带回 400 字（`text_more` 没填），归一后 `textLen` 就是 400 字，
        // 所以提示「还有 800 字未读到」——这正是用户该被告诉的事。
        message({ talker: 'room@chatroom', localId: 7, time: 1_768_459_260, sender: '李四', text: 'x'.repeat(400), truncated: true, textLen: 400 }),
        message({ talker: 'room@chatroom', localId: 8, time: 1_768_459_270, fromMe: true, sender: '我', text: '我说一句' }),
        // `text_more` 已经把全文补齐（`data.js` 接好后 text 长度 === textLen）：不该有缺字提示。
        message({ talker: 'room@chatroom', localId: 9, time: 1_768_459_280, sender: '王五', text: `${'y'.repeat(400)}${'z'.repeat(300)}`, truncated: true, textLen: 700 }),
        // 全文 1200 字、侧车只带回 400 字、**没给 text_more**：页面手上只有 400 字，所以要
        // 如实说「还有 800 字未读到」。`data.js` 对这种情况给的 `textLen` 就是手上这段的长度，
        // 补全时 `chat/index.js` 按「侧车原话的 text_len − 已拿到」算出缺多少。
        message({ talker: 'room@chatroom', localId: 10, time: 1_768_459_290, sender: '赵六', text: 'q'.repeat(400), truncated: true, textLen: 400, fullLength: 1200 }),
      ])
    },
  })
  const tree = await openConversation(shown, 'room@chatroom', '早上好')
  const all = texts(tree).join('\n')
  assert.ok(calls.some((c) => c.op === 'history.read' && c.args.talker === 'room@chatroom'), '点会话要真的去读历史')
  assert.ok(all.includes('我说一句'), '我发的消息也要在')
  assert.equal(byClass(tree, 'wl-msg-sender').length, 4, '连续同一个人说话只标一次名字（张三、李四、王五、赵六）')
  assert.ok(byClass(tree, 'wl-day').length >= 1, '要有日期线')
  assert.ok(all.includes('[语音'), `语音要显示 [语音 …]（可以带侧车给的时长）：${all.slice(0, 400)}`)
  assert.ok(all.includes('张三 撤回了一条消息'), '系统消息正文要出现')
  assert.equal(byClass(tree, 'wl-system').length, 1, '系统消息单独一行')
  // 图片/视频是**真实媒体标签**，不是占位：`/api/wechat-live/media` 路由 + 正确参数。
  const media = byClass(tree, 'wl-media')
  assert.equal(media.length, 2, '图片与视频各一个媒体块')
  assert.ok(media.some((node) => node.props['data-kind'] === 'image'), '图片块的 data-kind 还在')
  assert.ok(media.some((node) => node.props['data-kind'] === 'video'), '视频块的 data-kind 还在')
  // 只看**媒体块里**的标签：头像也是 `<img>`（`components/avatar.js`），拿整棵树数会把
  // 十来张头像算进「图片消息」。
  const mediaImages = media.flatMap((node) => elements(node, (child) => child.type === 'img'))
  const mediaVideos = media.flatMap((node) => elements(node, (child) => child.type === 'video'))
  assert.equal(mediaImages.length, 1, '图片消息要用 <img>')
  assert.equal(mediaVideos.length, 1, '视频消息要用 <video>')
  const images = mediaImages
  const videos = mediaVideos
  const imageSrc = String(images[0].props.src ?? '')
  assert.ok(imageSrc.startsWith('/api/wechat-live/media?'), `图片 src 要指向媒体路由：${imageSrc}`)
  for (const needle of ['account=wxid_me', 'talker=room%40chatroom', 'localId=3', 'ts=1768459220', 'kind=image']) {
    assert.ok(imageSrc.includes(needle), `图片 src 缺少 ${needle}：${imageSrc}`)
  }
  assert.equal(videos[0].props.controls, true, '视频要有播放控件（能拖进度条）')
  assert.equal(videos[0].props.preload, 'metadata', '视频只预取元数据，不整段下载')
  const videoSrc = String(videos[0].props.src ?? '')
  assert.ok(videoSrc.includes('kind=video') && videoSrc.includes('localId=4'), `视频 src 不对：${videoSrc}`)
  assert.ok(String(media[0].props.title ?? '').includes('a'.repeat(32)), 'md5 放在 title 里，出问题好对号')
  // 缺字提示：说**还差多少**，而不是谎称「只给了前 400 字」（`text_more` 已经补过一部分了）。
  const shortened = byClass(tree, 'wl-msg-truncated')
  assert.equal(shortened.length, 1, `只有真缺字的那一条要提示，实际 ${shortened.length} 条：${shortened.map((n) => texts(n).join('')).join(' / ')}`)
  assert.ok(
    texts(shortened[0]).join('').includes('还有 800 字未读到'),
    `要说出还差多少字：${texts(shortened[0]).join('')}`,
  )
  // `text_more` 已经把全文补齐的那一条不能跟着喊「不全」。
  assert.ok(!texts(tree).join('').includes('全文 700 字'), '全文补齐的消息不该提示缺字')
  assert.ok(all.includes('没有更早的消息了'), 'hasMore=false 时要说明到底了')
  assert.ok(byClass(tree, 'wl-msg-row').some((node) => node.props['data-mine'] === 'true'), '我发的消息有标记')
}

// 2b) 媒体**失败**：`<img>` 加载失败时页面自己去问一次媒体路由，并把信封交给 `FailureReport`。
//
// 这里只断言**确定能看到**的那一半：页面确实发了那一次探测请求、没有把失败当成成功。
// 「失败块渲染出来长什么样」依赖 `MediaBox` 的内部 state，而这套渲染桩每次从游标 0 重算整棵树、
// 组件状态落不进稳定的槽位——那条契约放在 `test/live/media.test.js` 里直接测模型与路由，
// 页面这一侧只钉「发出了探测」与「产物里有失败块与重试文案」（见下面的产物断言）。
{
  const shown = await showChat({
    mediaAnswer: () => ({
      status: 409,
      body: {
        ok: false,
        error_code: 'env_not_ready',
        detail: '图片 AES 密钥还没抓过：先在微信里点开一张图',
        suggestion: '先在微信里点开一张图',
      },
    }),
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': () => page([
      message({ localId: 41, time: 1_768_459_400, type: 'image', imageMd5: 'f'.repeat(32), text: '[图片 17KB]' }),
    ]),
  })
  const tree = await openConversation(shown, 'wxid_a', '')
  const block = byClass(tree, 'wl-media')[0]
  assert.ok(block, '要有一块媒体')
  const img = elements(block, (node) => node.type === 'img')[0]
  assert.ok(img, '拿得到 URL 时先渲染 <img>（浏览器自己的加载路径）')
  img.props.onError()
  await tick()
  await tick()
  assert.ok(
    fetched.includes('/api/wechat-live/media?account=wxid_me&talker=wxid_a&localId=41&kind=image&ts=1768459400'),
    `加载失败后要自己去问一次媒体路由、把信封拿回来：${fetched.join(' ')}`,
  )
}

// 3) 翻页：滚到顶部（column-reverse 下 scrollTop === 0）会用 cursor 取更早一页。
{
  const shown = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': (args) => {
      if (args.beforeTs === undefined) {
        return page([message({ localId: 10, time: 1_768_459_300, text: '最新一条' })], { cursor: 1_768_459_300, hasMore: true })
      }
      assert.equal(args.beforeTs, 1_768_459_300, '用上一页的 cursor 翻页')
      return page([message({ localId: 9, time: 1_768_459_200, text: '更早的一条' })], { cursor: 1_768_459_200, hasMore: false })
    },
  })
  const tree = await openConversation(shown, 'wxid_a', '最新一条')
  assert.ok(texts(tree).join('').includes('滚到顶部加载更早的消息'), '还有更早的要提示')
  const stream = byClass(tree, 'wl-stream')[0]
  assert.ok(stream && typeof stream.props.onScroll === 'function', '消息流的滚动要接上')
  // 翻页本身由页面里的 `onScroll` 读到 `scrollTop === 0` 才触发；桩没有真实 DOM，
  // `ref.current` 也拿不到滚动态，所以这里只断言「滚动已接线 + 更早那一行的提示正确」。
  // 真正的滚动翻页由 data 层（`cursor`/`hasMore`）单测 + 真机验收覆盖。
}

// 4) 失败（微信没运行）：显示「微信没运行」+ 下一步，**不是**空列表。
{
  const { page: tree } = await showChat({
    accounts: { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: false }] },
    'sessions.list': () => {
      throw Object.assign(new Error('ERROR: EnvError: 环境前置检查未通过：微信未运行'), { code: 'env_not_ready' })
    },
    'unread.list': [],
    'history.read': page([]),
  })
  const all = texts(tree).join('\n')
  assert.ok(all.includes('微信没运行'), `失败要显示「微信没运行」：${all}`)
  assert.ok(all.includes('打开微信'), '要告诉用户下一步')
  assert.ok(!all.includes('没有会话'), '失败不能伪装成空列表')
  const report = byClass(tree, 'wl-report')[0]
  assert.ok(report, '失败用统一的 FailureReport')
  assert.equal(report.props['data-tone'], 'env', '环境问题与其它错分开')
  assert.ok(byClass(tree, 'wl-button').length >= 1, '失败要能重试')
}

// 5) 失败（侧车真报错）：原文要露出来，结论不是「空列表」。
{
  const { page: tree } = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': () => {
      throw Object.assign(new Error('ERROR: KeyError: 某个完全没见过的内部结构'), { code: 'internal_error' })
    },
    'unread.list': [],
    'history.read': page([]),
  })
  const all = texts(tree).join('\n')
  // 终审 C10 之后 `internal_error` 有了自己的那一句（不再落兜底的「出错了」）：结论更具体，
  // 而「原始报错必须露出来」与「失败不许说成空会话」这两条照旧。
  assert.ok(all.includes('插件这边出了个内部错误'), `内部错误要说清是哪一类：${all.slice(0, 200)}`)
  assert.ok(all.includes('反馈给开发者'), '下一步仍然是反馈（那是定位用的线索）')
  assert.ok(all.includes('某个完全没见过的内部结构'), '原始报错必须露出来')
  assert.ok(!all.includes('没有会话'))
}

// 6) 真·空会话：点开后显示「这个会话没有消息」，与失败不同。
{
  const shown = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': page([]),
  })
  const row = walk(shown.page, (node) => node.props?.['data-talker'] === 'wxid_a')[0]
  assert.ok(row, '会话列表里要有 wxid_a 这一行')
  clickRow(shown.page, 'wxid_a')
  const { page: tree } = await rerender()
  const all = texts(tree).join('\n')
  assert.ok(all.includes('这个会话没有消息'), `空会话要有这句：${all}`)
  assert.ok(!all.includes('正在读取聊天记录…'), '空会话不是「还在读」')
  assert.ok(!all.includes('微信没运行'))
  assert.equal(byClass(tree, 'wl-report').length, 0, '空不是错：不该出现失败块')
}

// 7) 空列表（真没有会话）：「没有会话」，不是「微信没运行」。
{
  const { page: tree } = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [],
    'unread.list': [],
    'history.read': page([]),
  })
  const all = texts(tree).join('\n')
  assert.ok(all.includes('没有会话'), `真没有会话时说「没有会话」：${all}`)
  assert.ok(!all.includes('微信没运行'))
}

// 8) **点会话的主路径必须扛得住反复点 / 来回切**（Critical 回归）。
//
// 曾经的 bug：点会话 → `history.read` 发出去也回来了 → 右侧仍停在「正在读取聊天记录…」，
// 因为会话在账号那条线里被顺手清掉了（`onPick` 里无条件 `setSelected(null)`）。
// 上面每个用例都已从渲染结果断言「看到的是这个会话的消息」，这一条再把它放大：
// 连点两次同一个会话、切到另一个、再把当前账号原样回传一次，每次都要看到对的正文。
{
  const shown = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A, SESSION_G],
    'unread.list': [],
    'history.read': (args) => {
      if (args.talker === 'room@chatroom') {
        return page([message({ talker: 'room@chatroom', localId: 20, time: 1_768_459_400, text: '群里的消息' })])
      }
      return page([message({ talker: 'wxid_a', localId: 30, time: 1_768_459_400, text: '单聊的消息' })])
    },
  })

  // 连点两次同一个会话：第二次不该把已经读到的内容打回「加载中」。
  await openConversation(shown, 'room@chatroom', '群里的消息')
  const again = walk(renderOnce().page, (node) => node.props?.['data-talker'] === 'room@chatroom')[0]
  assert.ok(again, '点开之后会话行还在（列表不能因为选中的会话而消失）')
  clickRow(renderOnce().page, 'room@chatroom')
  const second = (await rerender()).page
  const secondText = texts(second).join('\n')
  assert.ok(!secondText.includes('正在读取聊天记录…'), `再点一次同一会话不能回到「正在读取」：${secondText}`)
  assert.ok(secondText.includes('群里的消息'), '再点一次仍是这个群的消息')

  // 切到另一个会话：换成另一段正文。
  await openConversation({ page: second }, 'wxid_a', '单聊的消息')

  // **选中态画在行上**（不是按钮的 `aria-current`）：点是按钮、选中是行。
  // 以前把 `aria-current` 换成 `data-selected` 时没有任何断言发现，所以这里钉死两件事：
  // 选中的那一行有 `data-selected='true'`，其余行没有；且行里那个按钮**不**再带 `aria-current`。
  {
    const tree = renderOnce().page
    const rows = elements(tree, (node) => node.props?.['data-talker'] !== undefined)
    const selectedRows = rows.filter((row) => row.props['data-selected'] === 'true')
    assert.equal(selectedRows.length, 1, `恰好一行是选中的：${rows.map((r) => r.props['data-talker'] + '=' + r.props['data-selected']).join(', ')}`)
    assert.equal(selectedRows[0].props['data-talker'], 'wxid_a', '选中的是刚点开的那个会话')
    const hit = selectedRows[0].children.find((child) => child && child.type === 'button')
    assert.ok(hit, '行里要有可点的按钮')
    assert.equal(hit.props['aria-current'], undefined, '选中态不在按钮上（那会让屏幕阅读器把同一件事说两遍）')
  }

  // 换号走的是面板级的 store（顶栏那颗账号按钮与页面共用一份，见
  // `src/live/account-store.js`）：**回传当前账号**不该被当成换号，这一半仍在这里证；
  // 「真换号要清掉选中的会话」由 `test/live/account-reset.test.js` 直接调
  // `useResetOnAccount` 验证（渲染桩按位置发值，换号之后 `selected` 会读到错的格，这里证不了）。
  {
    const multi = await showChat({
      accounts: { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }, { wxid: 'wxid_other', running: true }] },
      'sessions.list': [SESSION_A],
      'unread.list': [],
      'history.read': () => page([message({ localId: 30, time: 1_768_459_400, text: '单聊的消息' })]),
    })
    await openConversation(multi, 'wxid_a', '单聊的消息')
    // 第二轮反馈第 8 条：页面里**不再有**换号下拉框（那是刚才被点名删掉的东西）。
    assert.equal(
      elements(renderOnce().page, (node) => node.props?.id === 'wl-account-select').length,
      0,
      '多开时页面里也不该再有换号下拉框（换号只在顶栏右上角）',
    )
    const { pickAccount, ACCOUNT_STORE_TEST_HOOKS } = await import('../../src/live/account-store.js')
    ACCOUNT_STORE_TEST_HOOKS.reset()
    assert.equal(pickAccount('wxid_me'), true, '从没选过 → 选当前这个号，算一次选择')
    const afterSamePick = texts((await rerender()).page).join('\n')
    assert.ok(!afterSamePick.includes('正在读取聊天记录…'), `回传同一个账号不能把会话清掉：${afterSamePick}`)
    assert.ok(afterSamePick.includes('单聊的消息'), '回传同一个账号之后，正在看的会话还在')
    // 真的换号 → store 只广播一次（页面据此清掉选中的会话，见 `useResetOnAccount`）。
    assert.equal(pickAccount('wxid_other'), true, '换到另一个号要广播')
    assert.equal(pickAccount('wxid_other'), false, '同一个号再设一次不广播（否则会自激）')
    ACCOUNT_STORE_TEST_HOOKS.reset()
  }
}
// 9) 样式：只用 DSH 令牌，没有字面色值。
{
  // 每个用例都会 `applyPlugin()`，宿主的 `ctx.effect` 每 apply 一次就重新注入一次样式——
  // 那是插件的正常行为（卸载时由 effect 的清理函数摘掉），不是「注入了多份」。这条断言只
  // 关心**注入后**的那一份内容，所以取最后一份。
  assert.ok(styleTags.length >= 1, '样式要注入')
  const css = styleTags[styleTags.length - 1].textContent
  // 页面里出现的每一个 `wl-*` **类名**都要有样式：写死一份列表容易漏（`.wl-msg-list` 就漏过），
  // 所以类名从**源码**里扫出来，而不是手写。只认真正的类名：`className` 里的实际名字
  // （`wl-account-select` 是 `htmlFor`/`id`，不是类名，别算进来）。
  // Task 7 起聊天页拆成了三个文件（`index.js` 之外还有搜索面板与输入框），所以扫的是
  // `pages/chat/` 下所有 `.js` —— 只扫 index.js 的话，`.wl-composer-*` 这类新类名就白漏了。
  const chatDir = new URL('../../src/live/pages/chat/', import.meta.url)
  const sources = readdirSync(chatDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => readFileSync(new URL(name, chatDir), 'utf8'))
  assert.ok(sources.length >= 3, `聊天页应当有多个源文件（扫到 ${sources.length} 个）`)
  const used = new Set(
    sources.flatMap((source) => [
      ...source.matchAll(/className:\s*'([^']+)'/g),
      ...source.matchAll(/className:\s*[`"]([^`"]+)[`"]/g),
    ])
      .flatMap((match) => match[1].split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const shared of ['wl-report', 'wl-empty']) {
    assert.match(css, new RegExp(`\\.${shared}\\b`), `共用件 ${shared} 要有样式`)
  }
  // Task 7 的新件单独钉一下：它们漏了样式时上面的扫描已经会报，但漏掉**整块**（比如把类名
  // 写进内联 style）时上面的扫描看不到，所以这里再明着要一次。
  for (const wanted of ['wl-composer', 'wl-search', 'wl-voice-button', 'wl-chat-toolbar', 'wl-stream-note']) {
    assert.match(css, new RegExp(`\\.${wanted}\\b`), `Task 7 的 ${wanted} 要有样式`)
  }
  const hexes = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
  assert.deepEqual(hexes, [], `样式里不该出现字面色值：${hexes.join(', ')}`)
}

// 9) 产物里真的打进了聊天页（文案与类名都在，说明这一页不是占位、也没被摇掉）。
{
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  const text = bundle.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of [
    '这个会话没有消息',
    '还有 ',
    '字未读到',
    '微信没运行',
    'wl-msg-bubble',
    'wl-conv-badge',
    'wl-msg-list',
    '滚到顶部加载更早的消息',
    // 媒体：真实标签 + 路由 + 失败提示都在产物里（Task 6）。
    'api/wechat-live/media',
    '重新加载',
    'wl-media-image',
    'wl-media-video',
    // Task 7：搜索 / 跳日期 / 语音转写 / 两步发送。
    'wl-search-input',
    'wl-search-hit',
    'wl-chat-toolbar',
    '跳到某一天',
    '转文字',
    '正在下载语音模型',
    '这段语音的音频已经不在本机了',
    'wl-composer-notice',
    '预览（还没发出去）',
    '确认发送',
    'wl-button-primary',
  ]) {
    assert.ok(text.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

// 10) 工具条 + 搜索面板 + 输入框：它们画出来了，而且**两步发送是分开的两个按钮**。
//
// 这里只断言桩能诚实证明的东西：控件存在、点击发出了**对的 op**、以及「没预览时确认按钮是禁用的」。
// 「跳到具体滚动位置」要靠真实 DOM 与 `scrollIntoView`，桩里没有——那条留给真机验收；
// 「找哪一条」的判定由 `chat-ops.test.js` 的表驱动用例覆盖。
{
  const shown = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': () => page([message({ localId: 30, time: 1_768_459_400, text: '在吗' })]),
    search: () => ({
      keyword: '在吗',
      count: 1,
      offset: 0,
      limit: 50,
      scannedPerTalker: 3000,
      truncated: false,
      messages: [message({ localId: 30, time: 1_768_459_400, text: '在吗' })],
    }),
  })
  const tree = await openConversation(shown, 'wxid_a', '在吗')

  // 工具条：**只有**「搜索」按钮。
  //
  // 工具条：**已经没有那一条了**。
  //
  // 用户第 2 条（两轮）：
  //   a. 第一轮「跳到 / 年-月-日 / 跳过去」这三个控件没有这功能 → 已从顶栏撤掉，
  //      跳日期搬进头部「日历」图标点开的那一条；
  //   b. 这一轮「聊天会话列表搜索框上方的搜索两个字没有用吧，也需要删除」→ 连那个
  //      孤零零的「搜索」按钮也删了（会话列表自己就有搜索框、头部也有搜索图标，
  //      这一个是第三份入口）。
  //
  // 所以这里断言的是**它们都不在了**：没有 `toggle-search`，没有日期输入，没有「跳过去」。
  //
  // 用 `walk`（会真的求值函数组件）而不是 `elements`：`elements` 对函数组件是**整块原样返回**、
  // 不展开，深层组件（输入框 / 语音）的 props 根本看不到——拿它断言等于没测。
  assert.equal(
    walk(tree, (node) => node.props?.['data-action'] === 'toggle-search').length,
    0,
    '顶栏那个孤立的「搜索」按钮必须删掉（会话列表与头部各有搜索）',
  )
  assert.equal(
    walk(tree, (node) => node.props?.type === 'date').length,
    0,
    '工具条上不该再有日期输入（用户第 2 条：没有那三个控件）',
  )
  assert.equal(
    walk(tree, (node) => node.props?.['data-action'] === 'jump').length,
    0,
    '工具条上不该再有「跳过去」',
  )

  // 但「跳到某一天」这个**能力**还在：头部「日历」图标点开 → 日期输入与「跳过去」出现。
  const calendarButton = walk(tree, (node) => node.props?.['data-action'] === 'calendar')[0]
  assert.ok(calendarButton, '头部要有「日历」图标')
  calendarButton.props.onClick()
  const calendarTree = renderOnce().page
  const dateInput = walk(calendarTree, (node) => node.props?.type === 'date')[0]
  assert.ok(dateInput, '点「日历」之后要出现日期输入')
  assert.equal(dateInput.props['aria-label'], '跳到某一天')
  assert.ok(walk(calendarTree, (node) => node.props?.['data-action'] === 'jump')[0], '日历那条栏里要有「跳过去」')
  // 收起来，别把后面那几步的渲染搅乱。
  walk(calendarTree, (node) => node.props?.['data-action'] === 'close-calendar')[0].props.onClick()

  // 输入框：有那段「真发会抢前台」的提示，且**预览与确认是两个按钮**。
  const notice = byClass(tree, 'wl-composer-notice')[0]
  assert.ok(notice, '输入框要说明真发会抢前台')
  assert.match(texts(notice).join(''), /不可撤回/)
  const previewButton = walk(tree, (node) => node.props?.['data-action'] === 'preview')[0]
  const confirmButton = walk(tree, (node) => node.props?.['data-action'] === 'confirm')[0]
  assert.ok(previewButton && confirmButton, '预览与确认必须是两个按钮')
  assert.notEqual(previewButton, confirmButton)
  assert.equal(confirmButton.props.disabled, true, '还没有预览时「确认发送」必须是禁用的')
  assert.equal(confirmButton.props.className.includes('wl-button-primary'), true, '真发按钮是主按钮样式')

  // 语音：每条语音都有「转文字」。
  const voiceButton = walk(renderOnce().page, (node) => node.props?.['className'] === 'wl-voice-button')[0]
  assert.ok(!voiceButton, '这个夹具里没有语音消息，不该有转写按钮')

  // 点**头部那个搜索图标**开搜索面板（顶栏那条孤立按钮已经删了，见上面那段说明）；
  // 输入关键词回车 → 发出的是 `search` op，且带上了当前会话。
  //
  // 这里的每一个 `walk` 都必须**先断言找到**再点：找不到就直接 `TypeError`（测试挂掉），
  // 而不是「点了 undefined 然后断言一个不存在的 op」—— 后者会静默变成「没测」。
  const headSearch = walk(tree, (node) => node.props?.['data-action'] === 'search')[0]
  assert.ok(headSearch, '头部要有「搜索」图标')
  headSearch.props.onClick()
  let next = renderOnce().page
  const input = byClass(next, 'wl-search-input')[0]
  assert.ok(input, '点头部「搜索」之后要出现搜索框')
  input.props.onChange({ target: { value: '在吗' } })
  assert.ok(byClass(next, 'wl-search')[0], '搜索面板要有容器')
  // 面板里那个「搜索」按钮：`type` 是 `button`，文字正好是「搜索」。
  const panel = byClass(renderOnce().page, 'wl-search')[0]
  assert.ok(panel, '搜索面板要在（第二次渲染里也一样）')
  const submit = walk(panel, (node) => node.type === 'button' && texts(node).join('') === '搜索')[0]
  assert.ok(submit, '搜索面板里要有「搜索」按钮')
  submit.props.onClick()
  next = (await rerender()).page
  const hit = calls.find((c) => c.op === 'search')
  assert.ok(hit, `点搜索要真的发 search op：${calls.map((c) => c.op).join(', ')}`)
  assert.equal(hit.args.account, 'wxid_me')
  assert.equal(hit.args.query, '在吗')
  assert.equal(hit.args.talker, 'wxid_a', '默认只搜当前会话（开关关着）')
  assert.ok(byClass(next, 'wl-search-hit').length >= 1, '命中要列出来')
}

// 11) 语音：转写失败 `voice_unavailable` 要**在页面上说「音频已经不在本机了」**，不是通用错误。
//
// 桩的状态槽位在深层组件里不可靠（`VoiceMessage` 的局部状态读不到），所以这里只验证一半：
// 点击「转文字」真的发出 `transcribe.voice`（带 talker / localId / ts），以及**失败码原样**
// 回到页面侧——「按码说话」的判定由 `chat-ops.test.js` 与 `data.test.js` 直接测。
{
  await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': () => page([
      message({ localId: 31, time: 1_768_459_400, type: 'voice', text: '[语音 3.2 秒]' }),
    ]),
    'transcribe.voice': () => {
      throw Object.assign(new Error('取不到这条语音的音频'), { code: 'voice_unavailable' })
    },
    'voice.model': { ok: true, deps: { pilk: true, sherpa_onnx: true, numpy: true, ok: true }, download: { running: false } },
  })
  const shown = { page: renderOnce().page }
  const tree = await openConversation(shown, 'wxid_a', '[语音')
  const button = walk(tree, (node) => node.props?.['className'] === 'wl-voice-button')[0]
  assert.ok(button, '语音消息要有「转文字」按钮')
  assert.equal(texts(button).join(''), '转文字')
  assert.equal(calls.some((c) => c.op === 'transcribe.voice'), false, '没点之前不许转写')
  button.props.onClick()
  // 转写链要走完：模型状态 → 转写（失败）。两步都是异步的，多等几轮。
  for (let i = 0; i < 8; i += 1) await tick()
  const transcribeCall = calls.find((c) => c.op === 'transcribe.voice')
  assert.ok(transcribeCall, `点「转文字」要发 transcribe.voice：${calls.map((c) => c.op).join(', ')}`)
  assert.equal(transcribeCall.args.talker, 'wxid_a')
  assert.equal(transcribeCall.args.localId, 31)
  assert.equal(transcribeCall.args.ts, 1_768_459_400)
  assert.ok(calls.some((c) => c.op === 'voice.model'), '转写之前要先看模型状态')
}

// 12) **从别的页跳进来**：`navigate.js` 的 `goTo` / `takeTarget` 契约 + 聊天页的「目标 → 会话」映射。
//
// 这是通讯录页「看聊天」的另一半（那一半在 `contacts-page.mjs` 的用例 9：点按钮 → 留目标）。
//
// 为什么不在页面渲染结果上断言「打开的就是那个会话」：渲染冒烟的桩每次 `renderOnce` 都把
// 组件重新求值、写回的 hook 槽位到不了下一轮渲染——任何**挂载之后**的状态变更（effect 里的
// `setSelected`、渲染期写 ref、惰性初值）都收不到。真 React 里那一段是常规写法，桩里证不了。
// 所以这里钉两件**桩能诚实证明**的事：
//   a. 契约本身：`goTo` 把目标交给目标页，`takeTarget` 取走一次就没了，别的页取不到；
//   b. 聊天页用的那个映射：`targetConversation` 把目标变成"选中会话"的形状（`talker` 是会话 id，
//      缺名字时回落 `talker`），以及它会拒掉没有 `talker` 的目标。
{
  const navigation = globalThis.__plugin.navigation
  assert.ok(navigation, '插件对象上要挂着跳转测试钩子（`entry.js` 的 navigation）')
  // 聊天页的「目标 → 选中会话」映射：它是纯函数，直接从源码取（页面模块本身会 import React，
  // 在 node 里拿不到；纯函数那一段不依赖 React，放在文件里导出的就是它）。
  const { targetConversation } = await import('../../src/live/pages/chat/target.js')

  // a. 契约：先渲一次主面板（外壳在渲染期登记切页入口）。
  await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': page([]),
  })
  navigation.reset()
  assert.equal(navigation.peek(), null, '干净状态下没有目标')
  renderOnce()
  assert.equal(navigation.goTo('chat', { talker: 'wxid_a', name: '小王' }), true, 'goTo 要成功（外壳已登记切页）')
  assert.deepEqual({ ...navigation.peek() }, { page: 'chat', talker: 'wxid_a', name: '小王' }, '目标交给了聊天页')
  // 别的页取不走（取走就等于把目标弄丢），聊天页取走一次就没了。
  assert.equal(navigation.takeTarget('sns'), null, '别的页取不走聊天页的目标')
  assert.equal(navigation.peek()?.talker, 'wxid_a', '取错了页不影响目标还在')
  assert.equal(navigation.takeTarget('chat')?.talker, 'wxid_a', '聊天页取得到')
  assert.equal(navigation.peek(), null, '目标只被取走一次：取过就没了')
  assert.equal(navigation.takeTarget('chat'), null, '再取一次就没有了（重渲染不会又被拽回去）')

  // b. 目标 → 选中会话（聊天页挂载时用它）。
  assert.deepEqual(targetConversation({ page: 'chat', talker: 'room@chatroom', name: '项目群' }), {
    talker: 'room@chatroom',
    name: '项目群',
    last: '',
    unread: 0,
    ts: 0,
  })
  assert.equal(targetConversation({ page: 'chat', talker: 'wxid_a' }).name, 'wxid_a', '没给名字时回落 talker')
  assert.equal(targetConversation({ page: 'chat' }), null, '没有 talker 的目标不算数')
  assert.equal(targetConversation(null), null, '没有目标时什么都不选')
}

console.log('chat-page ok')
