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
//   4. 图片/视频是占位、语音是 `[语音]`、系统消息单独一行、群里标说话人；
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
import { readFileSync } from 'node:fs'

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

globalThis.fetch = async (_url, init) => {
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
  if (!answer) return failure(new Error(`测试没有安排 op ${op}`))
  try {
    const data = typeof answer === 'function' ? await answer(args) : answer
    return { ok: true, json: async () => ({ ok: true, data }) }
  } catch (err) {
    return failure(err)
  }
}

await import('../../client.js')
const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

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

const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))

// ---- 夹具 ---------------------------------------------------------------------------

// ccounts 这个 RPC 直接返回**数组**（不是 { active, accounts } 对象）。list_accounts 工具的
// 形状才是后者；页面读的是数组。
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
}

/**
 * 一个用例 = 安排答案 → 渲染主面板 → 点顶栏「聊天」→ 等加载完。
 * 返回 `{ shell, page }`：`page` 是聊天页这一次渲染的树。
 */
async function showChat(setup) {
  reset()
  // 页面先问「当前是哪个账号」，再按账号读会话；没排这两个 op 的话页面停在「正在读取会话…」，
  // 于是每个用例都以为页面没渲染——所以给一个默认账号，用例可以覆盖。
  Object.assign(answers, { accounts: ACCOUNTS, 'sessions.list': [SESSION_A, SESSION_G], 'unread.list': [] })
  Object.assign(answers, setup)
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
  process.stdout.write('SHOW types ' + JSON.stringify(Object.keys(result.page ?? {})) + ' props ' + JSON.stringify(Object.keys(result.page?.props ?? {})) + String.fromCharCode(10))
  const kids = (result.page?.children ?? []).map((c) => c?.props?.className ?? typeof c)
  process.stdout.write('SHOW pageKids ' + JSON.stringify(kids) + String.fromCharCode(10))
  process.stdout.write('SHOW text ' + texts(result.page).join('|').slice(0, 300) + String.fromCharCode(10))
  return result
}

/** 重渲染 + 等请求（点会话 / 翻页之后）。 */
const rerender = () => settle()

// ---- 用例 ---------------------------------------------------------------------------

// 1) 会话列表：名字、预览、未读点；没选会话时右侧提示。
{
  const { page: tree } = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A, SESSION_G],
    'unread.list': [{ talker: 'wxid_a', name: '小王', last: '在吗', unread: 2, ts: 0 }],
    'history.read': page([]),
  })
  const all = texts(tree).join('\n')
  assert.ok(all.includes('小王') && all.includes('项目群'), `会话都要列出来：${all}`)
  assert.ok(all.includes('在吗'), '最后一条预览要出现')
  const badges = byClass(tree, 'wl-conv-badge')
  assert.equal(badges.length, 1, '只有一个未读点')
  assert.ok(texts(badges[0]).join('').includes('2'), '未读数是 2')
  assert.ok(all.includes('选一个会话'), '还没点会话时右侧提示选一个')
  assert.ok(all.includes('账号：'), '要能看出在看哪个号')
  assert.ok(calls.some((c) => c.op === 'sessions.list' && c.args.account === 'wxid_me'))
}

// 2) 点会话 → 读历史；群消息标说话人、日期线、系统消息、图片/视频占位、语音、截断。
{
  let { page: tree } = await showChat({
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
        message({ talker: 'room@chatroom', localId: 7, time: 1_768_459_260, sender: '李四', text: 'x'.repeat(400), truncated: true, textLen: 1200 }),
        message({ talker: 'room@chatroom', localId: 8, time: 1_768_459_270, fromMe: true, sender: '我', text: '我说一句' }),
      ])
    },
  })
  const row = byClass(tree, 'wl-conv')[0]
  assert.ok(row, '会话行要渲染出来')
  row.props.onClick()
  tree = (await rerender()).page
  const all = texts(tree).join('\n')
  assert.ok(calls.some((c) => c.op === 'history.read' && c.args.talker === 'room@chatroom'), '点会话要真的去读历史')
  assert.ok(all.includes('早上好') && all.includes('我说一句'), `消息正文要出现：${all}`)
  assert.equal(byClass(tree, 'wl-msg-sender').length, 2, '连续同一个人说话只标一次名字')
  assert.ok(byClass(tree, 'wl-day').length >= 1, '要有日期线')
  assert.ok(all.includes('[语音]'), '语音显示 [语音]')
  assert.ok(all.includes('张三 撤回了一条消息'), '系统消息正文要出现')
  assert.equal(byClass(tree, 'wl-system').length, 1, '系统消息单独一行')
  const media = byClass(tree, 'wl-media')
  assert.equal(media.length, 2, '图片与视频各一个占位')
  assert.ok(media.some((node) => node.props['data-kind'] === 'image' && texts(node).join('').includes('图片')))
  assert.ok(media.some((node) => node.props['data-kind'] === 'video' && texts(node).join('').includes('视频')))
  assert.ok(texts(media[0]).join('').includes('a'.repeat(32)), '图片占位要带 md5')
  const truncated = byClass(tree, 'wl-msg-truncated')
  assert.equal(truncated.length, 1, '被截断的那条要标出来')
  assert.ok(texts(truncated[0]).join('').includes('1200'), '要说明全文多长')
  assert.ok(all.includes('没有更早的消息了'), 'hasMore=false 时要说明到底了')
  assert.ok(byClass(tree, 'wl-msg-row').some((node) => node.props['data-mine'] === 'true'), '我发的消息有标记')
}

// 3) 翻页：滚到顶部（column-reverse 下 scrollTop === 0）会用 cursor 取更早一页。
{
  let { page: tree } = await showChat({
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
  byClass(tree, 'wl-conv')[0].props.onClick()
  tree = (await rerender()).page
  assert.ok(texts(tree).join('').includes('最新一条'))
  assert.ok(texts(tree).join('').includes('滚到顶部加载更早的消息'), '还有更早的要提示')
  const stream = byClass(tree, 'wl-stream')[0]
  assert.ok(stream && typeof stream.props.onScroll === 'function', '消息流的滚动要接上')
  // 翻页本身由页面里的 `onScroll` 读到 `scrollTop === 0` 才触发；桩没有真实 DOM，
  // `ref.current` 也拿不到滚动态，所以这里只断言「滚动已接线 + 更早那一行的提示正确」。
  // 真正的滚动翻页由 data 层（`cursor`/`hasMore`）单测 + 真机验收覆盖。
  assert.ok(texts(tree).join('').includes('滚到顶部加载更早的消息'), '滚到顶部会提示加载更早')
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
  assert.ok(all.includes('出错了'), '未知错误给「出错了」')
  assert.ok(all.includes('某个完全没见过的内部结构'), '原始报错必须露出来')
  assert.ok(!all.includes('没有会话'))
}

// 6) 真·空会话：显示「这个会话没有消息」，与失败不同。
{
  let { page: tree } = await showChat({
    accounts: ACCOUNTS,
    'sessions.list': [SESSION_A],
    'unread.list': [],
    'history.read': page([]),
  })
  byClass(tree, 'wl-conv')[0].props.onClick()
  tree = (await rerender()).page
  const all = texts(tree).join('\n')
  assert.ok(all.includes('这个会话没有消息'), `空会话要有这句：${all}`)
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

// 8) 样式：只用 DSH 令牌，没有字面色值。
{
  // 每个用例都会 `applyPlugin()`，宿主的 `ctx.effect` 每 apply 一次就重新注入一次样式——
  // 那是插件的正常行为（卸载时由 effect 的清理函数摘掉），不是「注入了多份」。这条断言只
  // 关心**注入后**的那一份内容，所以取最后一份。
  assert.ok(styleTags.length >= 1, '样式要注入')
  const css = styleTags[styleTags.length - 1].textContent
  for (const cls of ['wl-conv', 'wl-msg-bubble', 'wl-report', 'wl-stream', 'wl-media', 'wl-system']) {
    assert.match(css, new RegExp(`\\.${cls}\\b`), `缺少样式 .${cls}`)
  }
  const hexes = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
  assert.deepEqual(hexes, [], `样式里不该出现字面色值：${hexes.join(', ')}`)
}

// 9) 产物里真的打进了聊天页。
{
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  const text = bundle.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['这个会话没有消息', '内容不完整', '微信没运行', 'wl-msg-bubble', 'wl-conv-badge', '滚到顶部加载更早的消息']) {
    assert.ok(text.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('chat-page ok')
