// AI Agent 页（`ai`）的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/ai-page.mjs
//
// 为什么要有它：`build:client` 只证明「打得出来」，`agent.test.js` 只证明首条消息拼得对；
// 「左列真的是 PC 微信的会话」「点一行之后范围真的变成那个会话」「预览里显示的就是会投递
// 出去的那段话」「点『在 DSH 会话里打开』真的发了一次 `agent.open`、参数就是屏幕上那个范围」
// 「投递失败真的画成失败块、并说清会话建没建」「这一页里**没有**消息流」——只有渲染一遍才看得见。
//
// ⚠️ 桩的能力边界（与 `footprint-page.mjs` / `sns-page.mjs` 同一条，如实说）：
//   - 全局 hook 游标、**没有 DOM、没有 ref**：像素与真实 React 的 hook 次序这里证不了；
//   - 桩**不保存挂载之后的状态写入**（见 `src/live/state.js` 文件头）。所以「点完之后那一屏」
//     分两段证：① 点下去 -> 真的重渲染了、真的发了请求；② 页面交给按钮的那几个 `actions`
//     单独调一遍（`actions.pickPreset` / `actions.open`），它们与页面里那次点击是同一个函数。
//     投递结果那一块（`OpenedNote` / `OpenReport`）按值单独渲染（`AI_TEST_HOOKS`）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// ---- React 桩（与 `footprint-page.mjs` / `sns-page.mjs` 同一套）--------------------------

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
    internals.effects.push(index)
    if (changed) internals.ran.delete(index)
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

// ---- 假 RPC ------------------------------------------------------------------------

const answers = {}
const calls = []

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
      ? { ok: false, error_code: err.code ?? 'internal_error', detail: err.message, suggestion: err.suggestion, stage: err.stage }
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

await import('../../client.js')
const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

// ---- 树工具（与 `footprint-page.mjs` 同一套）--------------------------------------------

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

const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)
const textOf = (tree) => texts(tree).join('\n')

/** 「这一屏上有这句话吗」：连组件元素的 `title` / `text` 一类字符串属性一起算（与足迹冒烟同一条）。 */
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
  }
  walk(tree)
  return parts.join('\n')
}

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

const SESSIONS = [
  { talker: 'wxid_a', name: '小李', last: '明天见', unread: 2, ts: 1_795_878_000 },
  { talker: '123@chatroom', name: '项目群', last: '收到', unread: 0, ts: 1_795_877_000 },
]

/** 首条消息的构造只有一份（`lib/live/agent.js`）：按值渲染「点完之后那一屏」时也用它。 */
const workers = {
  agent: await import('../../lib/live/agent.js'),
  timeRange: await import('../../lib/live/time-range.js'),
}

// ---- 渲染 ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let panel = null

function renderOnce() {
  internals.renders += 1
  internals.cursor = 0
  internals.effects = []
  const shell = panel({}, {})
  const content = (shell?.children ?? []).find(
    (child) => String(child?.props?.className ?? '').split(/\s+/).includes('wl-content'),
  )
  const node = content?.children?.[0]
  const type = typeof node === 'function' ? node : node?.type
  const pageTree = typeof type === 'function' ? type(node?.props ?? {}) : null
  const inner = pageTree?.type
  const resolvedTree = typeof inner === 'function' ? inner(pageTree.props ?? {}) : pageTree
  const pageType = typeof inner === 'function' ? inner : (typeof type === 'function' ? type : null)
  return { shell, page: resolvedTree, pageType, effects: internals.effects.slice() }
}

async function settleAll() {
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

/** 一个用例：安排答案 → 点顶栏「AI Agent」→ 等加载完。 */
async function showAgent(setup = {}) {
  reset()
  Object.assign(answers, {
    accounts: ACCOUNTS,
    'sessions.list': SESSIONS,
    'unread.list': [],
  })
  Object.assign(answers, setup.live ?? {})
  answers['ui.get'] = { page: 'ai' }
  panel = liveAppFrom(applyPlugin())
  await settleAll()
  const tab = byData(renderOnce().shell, 'data-page', 'ai')[0]
  assert.ok(tab, '顶栏里必须有「AI Agent」这一项')
  tab.props.onClick()
  renderOnce()
  const result = await settleAll()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], 'AI Agent', '点「AI Agent」之后主面板必须停在这一页')
  assert.ok(result.page, 'AI Agent 页必须能渲染出树')
  assert.ok(!/建设中/u.test(textOf(result.page)), `这一页不该是占位：${textOf(result.page)}`)
  return result
}

const opCalls = (op) => calls.filter((call) => call.live && call.op === op)

/**
 * 页面交给按钮的那几个 `actions`（`ActionsSeat` 那个组件元素的 props）。
 *
 * 页面里有且只有一个组件带 `actions`：它是页面自己拼的那个对象，`open` / `pickPreset` /
 * `toggleSns` 与页面上那几个按钮的 `onClick` 是**同一个函数**——桩不保存挂载后的写入，
 * 所以「点完之后」只能从这里再调一遍（见文件头）。
 */
function actionsOf(page) {
  const seats = pageElements(page, (node) => typeof node.type === 'function'
    && node.props?.actions && typeof node.props.actions === 'object'
    && typeof node.props.actions.open === 'function')
  assert.equal(seats.length, 1, `页面应当只交出一份 actions（实际 ${seats.length}）`)
  return seats[0].props.actions
}

/** 页面导出的测试钩子（经 `entry.js` 的 `ai` 字段拿到页面组件，它身上挂着 `AI_TEST_HOOKS`）。 */
function hooks() {
  const Component = globalThis.__plugin?.ai
  assert.equal(typeof Component, 'function', '产物里要有 `ai` 测试钩子（`entry.js` 的 `ai: AiPage`）')
  const found = Component.AI_TEST_HOOKS
  assert.ok(found && typeof found.PromptPreview === 'function',
    '页面没导出 AI_TEST_HOOKS（`pages/ai/index.js` 末尾有说明）')
  return found
}

/**
 * 页面右侧那一列（`ActionsSeat`）**按值渲染一遍**：与页面上那一份是同一个组件、同一份
 * `actions`，但调用方可以先把「用户点过的选择」写进去（桩不保存挂载后的写入，见文件头）。
 */
function seatOf(options = {}) {
  const { ActionsSeat } = hooks()
  internals.cursor = 0
  const selected = options.row ?? null
  const kind = options.effectiveKind ?? (selected ? 'session' : 'all')
  const { buildScopePrompt } = workers.agent
  const range = options.range ?? null
  let text = ''
  try {
    text = buildScopePrompt({
      scope: kind,
      talker: selected?.talker,
      start: range?.start,
      end: range?.end,
      includeSns: options.includeSns === true,
    })
  } catch {
    text = ''
  }
  return ActionsSeat({
    actions: options.actions ?? {},
    conversations: options.conversations ?? { status: 'ready', rows: [], error: null },
    account: options.account ?? 'wxid_me',
    row: selected,
    effectiveKind: kind,
    range,
    customMode: options.customMode === true,
    custom: options.custom ?? { start: '', end: '', error: null },
    includeSns: options.includeSns === true,
    blocks: previewBlocksOf(text),
    canOpen: options.canOpen !== false,
    busy: false,
    open: options.open ?? { status: 'idle', result: null, error: null },
  })
}

/** 页面挂载时取的那一个「现在」（桩的槽位里那个毫秒数）；按值渲染时用它，结果才与页面上一致。 */
function rawNow() {
  return internals.slots.find((slot) => typeof slot === 'number' && slot > 1e12) ?? Date.now()
}

/** 预览分段：与页面里 `previewBlocks` 同一件事（直接把产物里那一份拿来用）。 */
function previewBlocksOf(text) {
  return hooks().previewBlocks(text)
}

/**
 * DSH 自己声明的令牌（白名单）：与足迹冒烟里那一份逐条对过，是同一组名字。
 * 白名单只收**真的有的名字**——拼错一个字母（`--dsw-alias-not-a-real-token`）会在这里红。
 */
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

/** 样式表里真的定义过的自定义属性（`--name:`）：字符串与注释里的冒号不算。 */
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

// 1) 进来：左列是 PC 微信的会话；右边是范围 + 预览 + 按钮；**没有消息流**。
{
  const { page } = await showAgent()
  assert.equal(page.props['data-stage'], 'ready')
  // 左列就是 PC 微信的会话（`sessions.list`）：页面树上真的画出了那两行。
  const rows = byClass(page, 'wl-row').filter((node) => node.props?.['data-talker'] !== undefined)
  assert.deepEqual(rows.map((node) => node.props['data-talker']), ['wxid_a', '123@chatroom'])
  assert.match(textOf(rows[0]), /小李/u)
  assert.ok(opCalls('sessions.list').length >= 1, '左列的会话来自 `sessions.list`（不是另一份数据）')
  // 没点之前一个 `agent.open` 都不该发。
  assert.equal(opCalls('agent.open').length, 0)

  // 右列（`ActionsSeat`）按值渲染：与页面上那一份同一个组件、同一份 `actions`。
  const seat = seatOf()
  // 范围档：两格，都是「读哪些会话」——与时间范围是两个东西。
  const scopeChips = elements(seat, (node) => typeof node.props?.['data-scope'] === 'string')
  assert.deepEqual(scopeChips.map((node) => node.props['data-scope']), ['session', 'all'])
  // 时间范围只有一件事：共用件 `TimeRangePicker`（别再拼第二个范围条）。
  const pickers = pageElements(seat, (node) => node.type?.name === 'TimeRangePicker')
  assert.equal(pickers.length, 1, `时间范围控件只能有一个（实际 ${pickers.length}）`)
  // 预览 + 按钮。
  assert.equal(byData(seat, 'data-action', 'open-session').length, 1, '要有「在 DSH 会话里打开」')
  assert.match(textOf(seat), /第一条消息会这样写/u)
  assert.match(textOf(seat), /读哪一段/u)
  assert.match(textOf(seat), /也看同一段时间的朋友圈/u)
  // **不内嵌消息渲染**：这一页上没有任何消息气泡 / 消息列表 / 输入框。
  assert.equal(byClass(seat, 'wl-msg').length + byClass(seat, 'wl-msg-list').length
    + byClass(seat, 'wl-stream').length + byClass(seat, 'wl-composer').length, 0,
  'AI Agent 页不画消息流、也不带输入框——它不是聊天窗口，对话在 DSH 里进行')
}

// 2) 默认是「全部会话」（没选人时）：预览里明说「不限会话」，按钮可点。
{
  const seat = seatOf()
  const chip = elements(seat, (node) => node.props?.['data-scope'] === 'all')[0]
  assert.equal(chip.props['aria-pressed'], 'true', '没选人时默认「全部会话」')
  const preview = byClass(seat, 'wl-agent-preview')[0]
  assert.ok(preview, '要画预览')
  assert.match(textOf(preview), /会话：不限（所有会话都算）/u)
  assert.equal(byData(seat, 'data-action', 'open-session')[0].props.disabled, false)
  // 「选中的会话」那一格在没人可选时是灰的。
  const session = elements(seat, (node) => node.props?.['data-scope'] === 'session')[0]
  assert.equal(session.props.disabled, true)
}

// 3) 点一行会话 → 真的重渲染，范围变成那个会话，预览里出现**它**（以数据形式出现的名字）。
{
  const { page } = await showAgent()
  const row = byClass(page, 'wl-row').find((node) => node.props?.['data-talker'] === 'wxid_a')
  assert.ok(row, '左列要有 wxid_a')
  const before = internals.renders
  row.props.onClick()
  await settleAll()
  assert.ok(internals.renders > before, '点一行必须真的触发重渲染（行没接上时这里红）')
  const after = renderOnce().page
  // 左列那一行真的被标成选中。
  const selectedRow = byClass(after, 'wl-row').find((node) => node.props?.['data-talker'] === 'wxid_a')
  assert.equal(selectedRow.props['data-selected'], 'true')
  // 点完之后那一屏（`ActionsSeat` 按值渲染，带着「选中的是 wxid_a」）。
  const seat = seatOf({ row: SESSIONS[0] })
  const sessionChip = elements(seat, (node) => node.props?.['data-scope'] === 'session')[0]
  assert.equal(sessionChip.props['aria-pressed'], 'true', '点了一个人就切到「选中的会话」')
  assert.equal(sessionChip.props.disabled, false)
  const preview = byClass(seat, 'wl-agent-preview')[0]
  assert.ok(preview, '点完之后预览还在')
  const previewText = textOf(preview)
  assert.match(previewText, /"wxid_a"/u, `预览里要有这个会话的 talker（作为数据）：${previewText}`)
  // 名字**不进**那段话（`buildScopePrompt` 只收 `talker`）：用户可控的名字只在左边那一行
  // 与标题里，prompt 里一个字符都不出现——这是「名字只能是数据」的最强形态。
  assert.ok(!previewText.includes('小李'), `名字不该出现在首条消息里：${previewText}`)
  assert.match(previewText, /不要换成别的会话/u, '要明说不许换一个会话去凑结果')
}

// 4) 点「在 DSH 会话里打开」→ **真的**发了一次 `agent.open`，参数就是屏幕上那个范围。
{
  const { page } = await showAgent()
  byClass(page, 'wl-row').find((node) => node.props?.['data-talker'] === '123@chatroom').props.onClick()
  await settleAll()
  const after = renderOnce().page
  const preview = textOf(byClass(after, 'wl-agent-preview')[0])
  const button = byData(after, 'data-action', 'open-session')[0]
  assert.equal(button.props.disabled, false)
  answers['agent.open'] = { sessionId: 's-1', title: 'PC微信 · 项目群', prompt: 'irrelevant' }
  button.props.onClick()
  await settleAll()
  const got = opCalls('agent.open')
  assert.equal(got.length, 1, `点一次只发一次（实际 ${got.length}）`)
  assert.equal(got[0].args.account, 'wxid_me', '账号要指名')
  assert.equal(got[0].args.scope.kind, 'session')
  assert.equal(got[0].args.scope.talker, '123@chatroom')
  assert.equal(got[0].args.scope.includeSns, false)
  // 屏幕上那段话与请求对得上：时段要么是共用件给的秒，要么明说「不限」。
  if (got[0].args.scope.start === undefined) {
    assert.match(preview, /不限时间/u)
  } else {
    assert.ok(Number.isInteger(got[0].args.scope.start) && Number.isInteger(got[0].args.scope.end))
    assert.ok(preview.includes(String(got[0].args.scope.start)), '预览里的时段就是请求里的时段')
  }
}

// 5) 时间范围 + 朋友圈：那两个东西真的进了请求（点的是页面上真的那两格）。
{
  const { page } = await showAgent()
  assert.ok(byData(page, 'data-preset', '7d')[0], '范围条上要有「近 7 天」')
  // ① 点「近 7 天」那一格（页面上真的那个 onClick）。
  byData(page, 'data-preset', '7d')[0].props.onClick()
  await settleAll()
  // ② 勾上「也看朋友圈」（页面上真的那个 onChange）。
  byData(renderOnce().page, 'data-action', 'include-sns')[0].props.onChange()
  await settleAll()
  const latest = renderOnce().page
  // 那一格真的被勾上了（桩保存的是真 `useState` 槽位：勾选会写进去）。
  assert.equal(byData(latest, 'data-action', 'include-sns')[0].props.checked, true, '勾上之后那一格要是勾上的')
  // 勾选之后的那一屏（`ActionsSeat` 按值渲染）：预览里多出一节。
  const checkedSeat = seatOf({ includeSns: true, range: workers.timeRange.resolveRange('7d', { now: rawNow() }) })
  assert.match(textOf(byClass(checkedSeat, 'wl-agent-preview')[0]), /## 还要看朋友圈/u, '勾上之后预览里多一节')
  assert.equal(elements(checkedSeat, (node) => node.props?.['data-preset'] === '7d')[0].props['aria-pressed'], 'true',
    '选中的档位跟着变')

  // ③ 点「打开」：这两个选择都要真的进请求。
  answers['agent.open'] = { sessionId: 's-2', title: 'PC微信 · AI Agent', prompt: '' }
  byData(latest, 'data-action', 'open-session')[0].props.onClick()
  await settleAll()
  const got = opCalls('agent.open')
  assert.equal(got.length, 1, `应当只发一次（实际 ${got.length}）`)
  assert.equal(got[0].args.scope.includeSns, true)
  assert.equal(got[0].args.scope.kind, 'all')
  assert.ok(Number.isInteger(got[0].args.scope.start), '近 7 天的两个端点要一起进请求')
  assert.equal(got[0].args.scope.end - got[0].args.scope.start, 7 * 86_400 - 1,
    '闭区间、7 个整天（日界由 time-range.js 算，页面不自己乘）')
}

// 5b) 页面交给按钮的那一份 `actions`：与按钮上挂的是同一个函数（桩不保存挂载后的写入，
//     所以「点完之后」只能从这里再走一遍——见文件头）。
{
  const { page } = await showAgent()
  const actions = actionsOf(page)
  assert.equal(actions.open, byData(page, 'data-action', 'open-session')[0].props.onClick,
    '「在 DSH 会话里打开」接的就是 actions.open')
  assert.equal(actions.toggleSns, byData(page, 'data-action', 'include-sns')[0].props.onChange)
  // 范围条与范围档那几格包了一层 `(key) => actions.pickPreset(key)`（极限组件的惯例）：
  // 从 `AI_TEST_HOOKS` 直接渲染 `ActionsSeat`（不经页面）来核对它**行为一样**。
  const { ActionsSeat } = hooks()
  const seen = []
  internals.cursor = 0
  const probe = ActionsSeat({
    actions: {
      pickPreset: (key) => void seen.push(key),
      pickKind: (key) => void seen.push(key),
      open: () => void seen.push('open'),
    },
    account: 'wxid_me',
    conversations: { status: 'ready', rows: [], error: null },
    row: null,
    effectiveKind: 'all',
    range: null,
    customMode: false,
    custom: { start: '', end: '', error: null },
    includeSns: false,
    blocks: [],
    canOpen: true,
    busy: false,
    open: { status: 'idle', result: null, error: null },
  })
  elements(probe, (node) => node.props?.['data-preset'] === '7d')[0].props.onClick()
  elements(probe, (node) => node.props?.['data-scope'] === 'all')[0].props.onClick()
  byData(probe, 'data-action', 'open-session')[0].props.onClick()
  assert.deepEqual(seen, ['7d', 'all', 'open'], '范围条 / 范围档 / 按钮点下去交回的就是那一格')
  const row = byClass(page, 'wl-row').find((node) => node.props?.['data-talker'] === 'wxid_a')
  answers['agent.open'] = { sessionId: 's-3', title: 'PC微信 · 小李', prompt: '' }
  internals.cursor = 0
  actions.pickPreset('30d')
  actions.toggleSns()
  await settleAll()
  byData(renderOnce().page, 'data-action', 'open-session')[0].props.onClick()
  await settleAll()
  const got = opCalls('agent.open')
  assert.equal(got.length, 1)
  assert.ok(got[0].args.scope.end - got[0].args.scope.start >= 29 * 86_400, '「近 30 天」的时段进了请求')
  assert.equal(got[0].args.scope.includeSns, true)
  assert.equal(got[0].args.scope.kind, 'all', '没选人时是「全部会话」')
  assert.equal(row.props['data-selected'], undefined, '没点过这一行时它不该是选中的')
}

// 6) 投递失败：失败块画出来，`prompt_failed` 那句话**说清会话可能已经建了**。
{
  const fail = (code, detail, extra = {}) => () => {
    throw Object.assign(new Error(detail), { code, ...extra })
  }
  const { page } = await showAgent({
    live: { 'agent.open': fail('prompt_failed', '会话已建立，但第一条消息没投递出去：session not running', { sessionId: 's-9' }) },
  })
  byData(page, 'data-action', 'open-session')[0].props.onClick()
  await settleAll()
  assert.equal(opCalls('agent.open').length, 1, '失败也要真的发过请求')
  // 桩不保存挂载后的写入：按值把那一块渲染一遍（`AI_TEST_HOOKS.OpenReport`，页面用的就是它）。
  const { OpenReport } = hooks()
  internals.cursor = 0
  const block = OpenReport({
    error: Object.assign(new Error('会话已建立，但第一条消息没投递出去：session not running'), {
      code: 'prompt_failed',
      suggestion: '把下面的原文反馈给开发者。',
      sessionId: 's-9',
    }),
  })
  const copy = copyOf(block)
  assert.match(copy, /会话可能已经建好了/u, `要说清「会话可能已经建了」：${copy}`)
  assert.match(copy, /没投进去/u)
  assert.match(copy, /not running/u, '原话要带着')
  assert.equal(byClass(block, 'wl-report').length, 1, '走统一的失败块')
  assert.equal(byData(block, 'data-error-code', 'prompt_failed').length, 1)
  assert.ok(copyOf(block).includes('再试一次'), '带「再试一次」——重试是用户最自然的下一步')
  // 没有会话 id（`not_available` / `session_failed`）：不冒充「已经建好了」。
  internals.cursor = 0
  const plain = OpenReport({ error: Object.assign(new Error('DSH 会话服务不可用'), { code: 'not_available' }) })
  assert.ok(!copyOf(plain).includes('会话可能已经建好了'), '会话没建成时不许说「可能已经建好了」')
}

// 7) 开好了：那一块说标题、会话 id 与「去 DSH 里看」；空预览说为什么。
{
  const { OpenedNote, PromptPreview, ScopeChoices } = hooks()
  internals.cursor = 0
  const note = OpenedNote({ result: { sessionId: 's-42', title: 'PC微信 · 小李', prompt: '' } })
  assert.equal(byData(note, 'data-session-id', 's-42').length, 1)
  const copy = textOf(note)
  assert.match(copy, /会话开好了/u)
  assert.match(copy, /PC微信 · 小李/u)
  assert.match(copy, /去 DSH 的会话列表里打开它/u)
  assert.match(copy, /这一页不显示消息/u, '别让人以为这里能看到对话')
  // 空预览：说为什么，而不是画一个空框。
  internals.cursor = 0
  const empty = PromptPreview({ blocks: [] })
  assert.equal(byClass(empty, 'wl-agent-preview')[0].props['data-empty'], 'true')
  assert.match(textOf(empty), /先在左边选一个会话/u)
  // 范围档：没选人时「选中的会话」是灰的（点不动）。
  internals.cursor = 0
  const chips = ScopeChoices({ kind: 'all', talker: '', onPick() {} })
  const session = elements(chips, (node) => node.props?.['data-scope'] === 'session')[0]
  assert.equal(session.props.disabled, true, '没人可选时不能点「选中的会话」')
}

// 8) 会话列表读失败：画失败块，**不画成空列表**（与其它页同一条）；没账号时说「先打开微信」。
{
  const { page } = await showAgent({
    live: {
      'sessions.list': () => {
        throw Object.assign(new Error('环境前置检查未通过：微信未运行'), { code: 'env_not_ready' })
      },
    },
  })
  const report = byClass(page, 'wl-report')[0]
  assert.ok(report, `读不到会话要画失败块：${textOf(page)}`)
  assert.match(copyOf(report), /微信没运行/u)
  assert.equal(byClass(page, 'wl-row').length, 0, '失败时不许画空列表')
  // 默认「全部会话」照样可以开——这一页不依赖左列读没读到。
  assert.equal(byData(page, 'data-action', 'open-session')[0].props.disabled, false)

  const none = await showAgent({ live: { accounts: { active: null, accounts: [] } } })
  assert.equal(none.page.props['data-stage'], 'no-account')
  assert.match(textOf(none.page), /还没有可以看的微信账号/u)
  assert.equal(byData(none.page, 'data-action', 'open-session')[0].props.disabled, true,
    '没有账号时按钮是灰的（`agent.open` 要指名账号）')
}

// 9) 源码门禁（与足迹页 / 朋友圈页同一套的两个坑）：块注释紧贴非导出 `function`、名字撞 import。
{
  const file = new URL('../../src/live/pages/ai/index.js', import.meta.url)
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
  // 首条消息只在 `lib/live/agent.js` 里拼一次：页面用的是 Host 投递的那一份构造。
  assert.match(text, /buildScopePrompt/u, '预览用的就是 Host 投递的那一份构造')
  // 时间范围只有共用件一份：页面不自带 `data-preset`。
  assert.ok(!/data-preset/u.test(text), '时间范围只有共用件一份')
}

// 10) 样式与产物：这一页渲染到的类名都有样式；没有字面色值；令牌都是真的。
{
  await showAgent()
  const css = styleTags[styleTags.length - 1].textContent
  const files = [
    new URL('../../src/live/pages/ai/index.js', import.meta.url),
    new URL('../../src/live/components/resources-grid.js', import.meta.url),
    new URL('../../src/live/components/account-bar.js', import.meta.url),
    new URL('../../src/live/components/conversation-list.js', import.meta.url),
    new URL('../../src/live/components/conversation-rows.js', import.meta.url),
    new URL('../../src/live/report.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of ['wl-agent', 'wl-agent-body', 'wl-agent-main', 'wl-agent-scope', 'wl-agent-preview',
    'wl-agent-actions', 'wl-agent-opened', 'wl-agent-check', 'wl-agent-row']) {
    assert.match(css, new RegExp(`\\.${wanted}(?![a-z0-9-])`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')
  const pageCss = css.slice(css.indexOf('.wl-agent'))
  const variables = [...pageCss.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1])
  assert.ok(variables.length > 0, 'AI Agent 那一段一个 CSS 变量都没有？')
  const defined = definedIn(css)
  const unknown = [...new Set(variables)].filter((name) => !DSH_TOKENS.has(name) && !defined.has(name))
  assert.deepEqual(unknown, [], `这些令牌既不是 DSH 真有的、样式表里也没定义过：${unknown.join(', ')}`)
  // 产物里的中文字符串被 esbuild 转义成 `\uXXXX`；把 `\uXXXX` 逐个还原再找。
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['在 DSH 会话里打开', '第一条消息会这样写', '会话开好了', '也看同一段时间的朋友圈', '读哪一段']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('ai-page ok')
