// 导出页（`export`）的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/export-page.mjs
//
// 为什么要它：`build:client` 只证明「打得出来」，`export.test.js` 只证明 Host 那一半
// （任务怎么跑、文件怎么量），`rpc.test.js` 只证明 op 的形状。**「格式里那几个真的标着
// 暂不支持」「取消之后按钮真的不再写取消」「任务失败时屏幕上真的有那句原因」**只有渲染
// 一遍才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 光标、**没有 DOM、没有 ref**：像素有没有真的画上去，这里证不了；
//   - 桩**不保存挂载之后的状态写入**（见 `src/live/state.js` 文件头）：所以「点了取消之后
//     任务行长什么样」证不了——那一屏按值单独渲染（`EXPORT_TEST_HOOKS`），与
//     `footprint-page.mjs` 同一个做法；
//   - hook 次序错误与「挂载后 setState」在这套桩里**不可表示**：只有真机（React）能说。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// ---- React 桩（与 `footprint-page.mjs` / `analytics-page.mjs` 同一套）-------------------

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
  calls.push({ live, op: body.op, args: body.args ?? {} })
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
    const data = typeof answer === 'function' ? await answer(body.args ?? {}) : answer
    return { ok: true, json: async () => ({ ok: true, data }) }
  } catch (err) {
    return failure(err)
  }
}

await import('../../client.js')
const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

// ---- 树工具（与 `footprint-page.mjs` 同一套）-------------------------------------------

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
    texts(node.type(node.props), out)
    return out
  }
  for (const child of node.children ?? []) texts(child, out)
  return out
}

const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)
const textOf = (tree) => texts(tree).join('\n')

// ---- 夹具 --------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

const SESSIONS = [
  { talker: '123@chatroom', name: '项目群', last: '今天的进度', ts: 1_795_878_000, unread: 0 },
  { talker: 'wxid_a', name: '小李', last: '晚上吃饭？', ts: 1_795_877_000, unread: 2 },
  { talker: 'wxid_b', name: '', last: '……', ts: 1_795_876_000, unread: 0 },
]

const CONTACTS = {
  contacts: [
    { talker: 'wxid_a', name: '小李', remark: '', type: 'friend', isFriend: true },
    { talker: 'wxid_b', name: '', remark: '老同学', type: 'friend', isFriend: true },
    { talker: '123@chatroom', name: '项目群', remark: '', type: 'group', isFriend: false },
  ],
  counts: { friend: 2, group: 1, official: 0, former_friend: 0, blocked: 0 },
  countsComplete: true,
  total: 3,
  offset: 0,
  hasMore: false,
  self: { talker: 'wxid_me', name: '我' },
  savedAt: 1_795_878_400,
}

/** 一屏预览（`preview_export` 的形状）。 */
const PREVIEW = { session: '项目群', messages: 1234, bytes: 3_200_000, truncated: false }

/**
 * 一份任务（`lib/live/export.js` 的 `view()` 形状）。
 * `state: 'done'` 的那一份必须带真的 `path` 与 `bytes`——页面照抄，不自己编。
 */
function task(overrides = {}) {
  return {
    id: 'export-1',
    account: 'wxid_me',
    format: 'md',
    media: 'none',
    state: 'running',
    createdAt: 1_795_878_000_000,
    finishedAt: null,
    total: 2,
    finished: 0,
    talkers: ['123@chatroom', 'wxid_a'],
    results: [],
    files: [],
    dirs: ['C:\\Users\\me\\Documents\\微信 Live\\项目群', 'C:\\Users\\me\\Documents\\微信 Live\\小李'],
    current: '123@chatroom',
    error: null,
    ...overrides,
  }
}

// ---- 渲染 --------------------------------------------------------------------------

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
  return { shell, page: resolvedTree, effects: internals.effects.slice() }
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

/** 一个用例：安排答案 → 点底栏「导出」→ 等加载完。 */
async function showExport(setup = {}) {
  reset()
  Object.assign(answers, {
    accounts: ACCOUNTS,
    'sessions.list': SESSIONS,
    'contacts.list': CONTACTS,
    'export.list': { tasks: [] },
    'export.preview': PREVIEW,
    'export.start': { taskId: 'export-1', formats: [], formatsUnsupported: ['xlsx'] },
    'export.cancel': { task: task({ state: 'cancelled' }) },
    'export.reveal': { path: 'C:\\Users\\me\\Documents\\微信 Live', root: 'C:\\Users\\me\\Documents\\微信 Live', exists: true, isFile: false, opened: false, note: '' },
    ...(setup.live ?? {}),
  })
  answers['ui.get'] = { page: 'export' }
  panel = liveAppFrom(applyPlugin())
  await settleAll()
  const result = await settleAll()
  const content = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(content?.props?.['aria-label'], '导出', '点「导出」之后主面板必须停在这一页')
  assert.ok(result.page, '导出页必须能渲染出树')
  return result
}

const opCalls = (op) => calls.filter((call) => call.live && call.op === op)

/** 页面导出的测试钩子（`Component.EXPORT_TEST_HOOKS`）。 */
function hooks() {
  const Component = globalThis.__plugin?.exportPage
  assert.ok(typeof Component === 'function', '产物里要有 `exportPage` 测试钩子（`entry.js`）')
  const found = Component.EXPORT_TEST_HOOKS
  assert.ok(found && typeof found.TaskList === 'function', '页面没导出 EXPORT_TEST_HOOKS（`pages/export/index.js` 末尾有说明）')
  return found
}

/** 按值单独渲染一屏（桩不保存挂载后的写入，见文件头）。 */
function renderHook(name, props) {
  internals.cursor = 0
  return hooks()[name](props)
}

/** 一页的「主体」：`ExportBody` 按值渲染。 */
function bodyOf(overrides = {}) {
  const state = {
    source: 'sessions',
    contactType: 'friend',
    filter: '',
    visibleRows: SESSIONS.filter((row) => row.talker),
    capped: false,
    tasks: { status: 'ready', tasks: [], error: null },
    root: null,
    submitting: false,
    busy: false,
    revealBusy: false,
    revealNote: '',
    rejected: null,
    rows: { status: 'ready', rows: SESSIONS, error: null, account: 'wxid_me' },
    contacts: { status: 'ready', rows: CONTACTS.contacts, error: null, account: 'wxid_me' },
    ...overrides,
  }
  return renderHook('ExportBody', {
    stage: overrides.stage ?? 'ready',
    state,
    actions: actionsOf(),
    picked: overrides.picked ?? [],
    format: overrides.format ?? 'md',
    media: overrides.media ?? { includeMedia: false, includeFiles: false },
    custom: { start: '', end: '', error: null },
    customMode: false,
    range: overrides.range ?? { preset: '7d', range: { start: 1, end: 2, startDay: '2026-11-22', endDay: '2026-11-28' } },
    preview: overrides.preview ?? { status: 'ready', view: PREVIEW, error: null, talker: '123@chatroom' },
  })
}

/** 一套「点了会记账」的回调：冒烟据此证明「点了真的发请求」。 */
function actionsOf(log = []) {
  const record = (name) => (...args) => { log.push({ name, args }) }
  return {
    reload: record('reload'),
    refreshTasks: record('refreshTasks'),
    pickSource: record('pickSource'),
    pickType: record('pickType'),
    pickAllOfType: record('pickAllOfType'),
    filter: record('filter'),
    toggle: record('toggle'),
    clear: record('clear'),
    pickFormat: record('pickFormat'),
    toggleMedia: record('toggleMedia'),
    toggleFiles: record('toggleFiles'),
    pickPreset: record('pickPreset'),
    editCustom: record('editCustom'),
    applyCustom: record('applyCustom'),
    start: record('start'),
    cancel: record('cancel'),
    reveal: record('reveal'),
  }
}

/** 一次「点完之后」的主体（回调记账版）。 */
function bodyWith(overrides = {}) {
  const log = []
  const tree = renderHook('ExportBody', {
    stage: 'ready',
    state: {
      source: 'sessions',
      contactType: 'group',
      filter: '',
      visibleRows: SESSIONS.filter((row) => row.talker),
      capped: false,
      tasks: { status: 'ready', tasks: [], error: null },
      root: null,
      submitting: false,
      busy: false,
      revealBusy: false,
      revealNote: '',
      rejected: null,
      rows: { status: 'ready', rows: SESSIONS, error: null, account: 'wxid_me' },
      contacts: { status: 'ready', rows: CONTACTS.contacts, error: null, account: 'wxid_me' },
      ...(overrides.state ?? {}),
    },
    actions: actionsOf(log),
    picked: overrides.picked ?? [],
    format: overrides.format ?? 'md',
    media: { includeMedia: false, includeFiles: false },
    custom: { start: '', end: '', error: null },
    customMode: false,
    range: { preset: '7d', range: { start: 1, end: 2, startDay: '2026-11-22', endDay: '2026-11-28' } },
    preview: overrides.preview ?? { status: 'ready', view: PREVIEW, error: null, talker: '123@chatroom' },
  })
  return { tree, log }
}


/** Host 的格式清单：从**源码**里读（这一页的冒烟不许 import Host 那一半）。 */
function loadHostChoices() {
  const source = readFileSync(new URL('../../lib/live/export.js', import.meta.url), 'utf8')
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gmu, '')
  const formats = clean.match(/export const EXPORT_FORMATS = \[([^\]]+)\]/u)
  assert.ok(formats, 'Host 要有 EXPORT_FORMATS')
  const choices = [...clean.matchAll(/\{\s*id:\s*'([a-z0-9]+)',\s*label:\s*'([^']*)',\s*supported:\s*(true|false)\s*\}/gu)]
    .map((match) => ({ id: match[1], supported: match[3] === 'true' }))
  assert.ok(choices.length > 0, 'Host 要有 FORMAT_CHOICES')
  return {
    formats: [...formats[1].matchAll(/'([a-z0-9]+)'/g)].map((one) => one[1]),
    choices,
  }
}

// ---- 用例 --------------------------------------------------------------------------

// 1) 一进来：主面板停在「导出」，会话已经列出来，勾选框在，任务中心说「还没有」。
{
  const { page } = await showExport()
  assert.equal(page.props['data-stage'], 'ready', `进来应当就是「可以选」：${textOf(page)}`)
  const picks = byClass(page, 'wl-xp-pick')
  assert.equal(picks.length, 3, `会话列表要有三行（实际 ${picks.length}）`)
  assert.deepEqual(picks.map((node) => node.props['data-talker']), ['123@chatroom', 'wxid_a', 'wxid_b'])
  assert.match(textOf(page), /还没有导出任务/u, '没有任务时要说「还没有」，不是一片空白')
  assert.match(textOf(page), /导出目录：\/home|导出目录：~/u, '底部要写导出目录在哪')
  // 一次「进来」只该读这几样
  assert.ok(opCalls('sessions.list').length >= 1, '会话列表要读（桩会把 effect 多跑一轮，这里只钉「读过」）')
  assert.ok(opCalls('export.list').length >= 1, '任务表要读一次（任务中心）')
  assert.equal(opCalls('export.preview').length, 0, '没勾之前不预览')
}

// 2) 格式：五支能点，其余「暂不支持」——**而且是字，不是按钮**。
//    **逐项**按 id 断言形状。以前这里是「反向筛」：先按 `node.type !== 'button'` 挑出
//    「不像按钮的」，再比集合——于是「所有格式都渲染成可点按钮」这种坏形状根本不在判据里。
{
  const { page } = await showExport()
  const byFormat = new Map()
  for (const node of elements(page, (item) => item.props?.['data-format'] !== undefined)) {
    byFormat.set(node.props['data-format'], node)
  }
  const SUPPORTED = ['md', 'html', 'json', 'csv', 'pdf']
  const UNSUPPORTED = ['xlsx', 'txt', 'pgsql', 'chatlab', 'weclone']
  assert.deepEqual([...byFormat.keys()].sort(), [...SUPPORTED, ...UNSUPPORTED].sort(),
    '这一期要列的十条一个不多一个不少')
  for (const id of SUPPORTED) {
    const node = byFormat.get(id)
    assert.equal(node.type, 'button', `${id} 要能点（是 <button>）`)
    assert.notEqual(node.props.disabled, true, `${id} 不该是灰的`)
    assert.doesNotMatch(textOf(node), /暂不支持/u, `${id} 不写「暂不支持」`)
  }
  for (const id of UNSUPPORTED) {
    const node = byFormat.get(id)
    // **三种坏形状一起钉死**：换成 button / 去掉 aria-disabled / 去掉「暂不支持」都红。
    assert.equal(node.type, 'span', `${id} 必须是 <span>，不是可点的 <button>`)
    assert.equal(node.props.disabled, undefined, `${id} 不该带 disabled（那是按钮的属性）`)
    assert.equal(node.props['aria-disabled'], 'true', `${id} 要用 aria-disabled 说清楚`)
    assert.equal(node.props['data-supported'], 'false', `${id} 要标不认`)
    assert.match(textOf(node), /暂不支持/u, `${id} 要写「暂不支持」`)
    assert.equal(node.props.onClick, undefined, `${id} 不该有点击处理器`)
  }
}

// 3) 没勾会话时「开始导出」是灰的；勾上之后能点，点了真的发 `export.start`。
{
  const empty = bodyWith()
  const startButton = byData(empty.tree, 'data-action', 'start')[0]
  assert.ok(startButton, '要有「开始导出」')
  assert.equal(startButton.props.disabled, true, '一个会话都没勾时不许点')

  const { page } = await showExport()
  const first = byClass(page, 'wl-xp-pick')[0]
  const checkbox = elements(first, (node) => node.type === 'input')[0]
  checkbox.props.onChange()
  await settleAll()
  const checked = byClass(renderOnce().page, 'wl-xp-pick')
  assert.equal(checked[0].props['data-checked'], 'true', '勾上的那一行要看得见')
  // 勾上之后会去预览一次（页面真的发了请求）
  assert.ok(opCalls('export.preview').length >= 1, '勾上之后要估一次大小')
  assert.equal(opCalls('export.preview')[0].args.talker, '123@chatroom')
}

// 3b) 「开始导出」必须把**时间范围**一起交上去。
//     以前 `start()` 只发 talkers/format/media/names，范围只喂给了预览：页面上选「今天」，
//     预览说「今天 1234 条」，导出的却是全部历史——文件是真的、量磁盘全过、任务报 done。
{
  const { page } = await showExport()
  const first = byClass(page, 'wl-xp-pick')[0]
  elements(first, (node) => node.type === 'input')[0].props.onChange()
  await settleAll()
  const startButton = elements(renderOnce().page, (node) => node.props?.['data-action'] === 'start')[0]
  assert.ok(startButton, '勾上会话之后要有「开始导出」')
  assert.equal(startButton.props.disabled, false)
  startButton.props.onClick()
  await settleAll()
  const sent = opCalls('export.start')
  assert.equal(sent.length, 1, `点一次只发一次（实际 ${sent.length}）`)
  // 页面默认「今天」：`resolveRange('today')` 的 start/end 是那一整天的秒数
  assert.equal(typeof sent[0].args.since, 'number', '开始导出必须带上 since（否则导的是全部历史）')
  assert.equal(typeof sent[0].args.until, 'number', '开始导出必须带上 until')
  assert.ok(sent[0].args.until > sent[0].args.since)
  // 与预览用的是同一个范围：两次请求的 since/until 必须一致
  const preview = opCalls('export.preview')
  assert.ok(preview.length >= 1)
  assert.equal(sent[0].args.since, preview[0].args.since, '开始导出与预览必须用同一个范围')
  assert.equal(sent[0].args.until, preview[0].args.until)
}

// 3c) **已经有一个导出在跑时，「开始导出」点不了**（终审 C1）。
//     任务中心那边已经按目录占位挡住「同一个会话落进同一个目录」，但界面也不该让用户点出
//     第二个任务：他要的通常是「这一个导完了没有」。
{
  const idle = bodyWith({ picked: ['123@chatroom'], state: { tasks: { status: 'ready', tasks: [task({ state: 'done', finished: 2 })], error: null } } })
  const idleButton = byData(idle.tree, 'data-action', 'start')[0]
  assert.equal(idleButton.props.disabled, false, '没有任务在跑时可以点（做完的那些不算）')
  assert.match(textOf(idleButton), /开始导出/u)

  const running = bodyWith({ picked: ['123@chatroom'], state: { tasks: { status: 'ready', tasks: [task({ current: '123@chatroom' })], error: null } } })
  const button = byData(running.tree, 'data-action', 'start')[0]
  assert.equal(button.props.disabled, true, '有一个在跑时不许再点「开始导出」')
  assert.equal(button.props['data-running'], 'true', '按钮要标出「正在跑」')
  assert.match(textOf(button), /导出中/u, `按钮上要说清为什么点不了：${textOf(button)}`)
  assert.match(textOf(running.tree), /已经有一个导出在跑/u, '旁边要写明怎么办（等它做完，或去任务中心取消）')
  // 点了也不会发请求（回调拦掉了）
  button.props.onClick()
  assert.equal(running.log.filter((item) => item.name === 'start').length, 0, '灰掉的按钮不该还能触发开始')
}

// 4) 预览那一行：数字照抄 Host，**不自己编**。
{
  const { tree } = bodyWith()
  assert.match(textOf(tree), /1234 条消息/u)
  assert.match(textOf(tree), /3\.1 MB/u)
  const truncated = bodyWith({ preview: { status: 'ready', view: { ...PREVIEW, truncated: true }, error: null, talker: 'x' } })
  assert.match(textOf(truncated.tree), /只统计了最近的一部分/u, '截断要如实说')
  const failed = bodyWith({ preview: { status: 'error', view: null, error: new Error('超时'), talker: 'x' } })
  assert.match(textOf(failed.tree), /算不出来/u, '预览失败不能说「0 条」')
}

// 5) 任务中心：三种状态各画各的，取消 / 打开文件夹只在能做的时候出现。
{
  const running = renderHook('TaskRow', { task: task({ current: '123@chatroom' }), onCancel: () => {}, onReveal: () => {} })
  assert.equal(running.props['data-state'], 'running')
  assert.ok(byData(running, 'data-action', 'cancel')[0], '跑着的任务要有「取消」')
  assert.equal(byData(running, 'data-action', 'reveal')[0], undefined, '还没写完就别给「打开文件夹」')
  assert.match(textOf(running), /正在导出（0\/2）/u)

  const done = renderHook('TaskRow', {
    task: task({
      state: 'done',
      finished: 2,
      results: [
        { talker: '123@chatroom', name: '项目群', dir: 'C:\\x\\项目群', path: 'C:\\x\\项目群\\chat.md', bytes: 2048, state: 'done' },
        { talker: 'wxid_a', name: '小李', dir: 'C:\\x\\小李', path: 'C:\\x\\小李\\chat.md', bytes: 1024, state: 'done' },
      ],
    }),
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.equal(done.props['data-state'], 'done')
  assert.equal(byData(done, 'data-action', 'cancel')[0], undefined, '做完了就不该再有「取消」')
  assert.ok(byData(done, 'data-action', 'reveal')[0], '做完要给「打开所在文件夹」')
  assert.match(textOf(done), /导出完成（2 个会话）/u)
  assert.ok(textOf(done).includes('chat.md'), '每一份都写清落在哪（含文件名）')
  assert.ok(textOf(done).includes('项目群'), '每一行都写清是哪一家')

  const failed = renderHook('TaskRow', {
    task: task({
      state: 'failed',
      finished: 1,
      results: [
        { talker: 'wxid_a', name: '小李', dir: 'C:\\x\\小李', state: 'failed', code: 'export_empty', detail: '磁盘上没有这个文件：C:\\x\\小李\\chat.md' },
        { talker: '123@chatroom', name: '项目群', dir: 'C:\\x\\项目群', state: 'skipped', detail: '前面的会话导出失败，这一个没有开始' },
      ],
      error: { code: 'export_empty', detail: '磁盘上没有这个文件：C:\\x\\小李\\chat.md', suggestion: '点「重试」再导一次。' },
    }),
    onCancel: () => {},
    onReveal: () => {},
  })
  assert.equal(failed.props['data-state'], 'failed')
  // **失败要说出原因**：屏幕上必须有那句 detail 与 suggestion，不是一句「出错了」
  assert.match(textOf(failed), /磁盘上没有这个文件/u)
  assert.match(textOf(failed), /点「重试」再导一次/u)
  const rows = byClass(failed, 'wl-xp-task-result')
  assert.deepEqual(rows.map((node) => node.props['data-state']), ['failed', 'skipped'])
  assert.match(textOf(failed), /没有开始/u)

  const cancelled = renderHook('TaskRow', { task: task({ state: 'cancelled', finished: 1 }), onCancel: () => {}, onReveal: () => {} })
  assert.equal(cancelled.props['data-state'], 'cancelled')
  assert.match(textOf(cancelled), /已取消/u)
  assert.equal(byData(cancelled, 'data-action', 'cancel')[0], undefined, '取消了就不该还写着「取消」')
}

// 6) 点了「取消」：真的发 `export.cancel`，参数是那一行的任务号。
{
  const shot = await showExport({
    live: { 'export.list': { tasks: [task({ current: '123@chatroom' })] } },
  })
  const cancelButton = elements(shot.page, (node) => node.props?.['data-action'] === 'cancel')[0]
  assert.ok(cancelButton, `跑着的任务要画出来：${textOf(shot.page)}`)
  cancelButton.props.onClick()
  await settleAll()
  const cancelled = opCalls('export.cancel')
  assert.equal(cancelled.length, 1, `点一次只发一次（实际 ${cancelled.length}）`)
  assert.equal(cancelled[0].args.taskId, 'export-1')
}
// 7) 「打开所在文件夹」与底部的「打开导出目录」：都真的发 `export.reveal`，参数分别是哪个目录。
{
  const { page } = await showExport({
    live: { 'export.list': { tasks: [task({ state: 'done', finished: 2 })] } },
  })
  const reveal = elements(page, (node) => node.props?.['data-action'] === 'reveal')[0]
  assert.ok(reveal, '做完的任务要有「打开所在文件夹」')
  reveal.props.onClick()
  await settleAll()
  const rootButton = elements(renderOnce().page, (node) => node.props?.['data-action'] === 'reveal-root')[0]
  assert.ok(rootButton, '底部要有「打开导出目录」')
  rootButton.props.onClick()
  await settleAll()
  const called = opCalls('export.reveal')
  assert.equal(called.length, 2)
  assert.equal(called[0].args.path, 'C:\\Users\\me\\Documents\\微信 Live\\项目群', '第一下开的是这个任务的目录')
  assert.deepEqual(called[1].args, {}, '第二下开的是导出根（不带 path）')
}

// 7b) 这一页的依赖树**浏览器自己**就要打得出来：不许从 Host 那一半（`lib/live/export.js`）里借词。
//     这条是踩出来的：格式清单原先是 `import { FORMAT_CHOICES } from '.../lib/live/export.js'`，
//     esbuild 当场报 `Could not resolve "node:fs"` —— 那一半要写盘、要拼路径，进不了浏览器。
//     这里用 esbuild 单独打一遍这一页（不经过 `scripts/build-client.mjs`），没插件也得过。
{
  // `bundleOurPage()` 会**直接把构建失败抛出来**。以前这里写的是
  // `.catch((err) => ({ errors: err.errors ?? [] }))`：esbuild 抛的错被兜成一个普通对象，
  // `outputFiles` 于是是 `undefined`，下一行的 `text` 必然 TypeError——看上去也「红」，但红的
  // 是另一条断言；而且只要有人把这个 `catch` 改成真正吞掉错误，坏 import 就**完全静默通过**
  // （`build:client --check` 只比产物字节，也不拦）。所以：失败就抛，并把自检也钉住。
  const { build } = await import('esbuild')
  const bundleOurPage = async (entry) => {
    let result
    try {
      result = await build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'browser',
        external: ['react'],
        logLevel: 'silent',
      })
    } catch (err) {
      // 手写的 `catch` 不会变成 `{errors: []}`：构建失败**必须**冒出来。
      const why = Array.isArray(err?.errors) && err.errors.length > 0
        ? err.errors.map((e) => `${e.text} @ ${e.location?.file}:${e.location?.line}`).join('；')
        : String(err?.message ?? err)
      throw new Error(`导出页的依赖树浏览器打不出来：${why}`)
    }
    // 打出来了但没产物，同样不是「过」。
    if (!result?.outputFiles?.[0]?.text) {
      throw new Error('导出页的依赖树打出来了，却没有产物（outputFiles 是空的）')
    }
    return result.outputFiles[0].text
  }
  const text = await bundleOurPage(fileURLToPath(new URL('../../src/live/pages/export/index.js', import.meta.url)))
  assert.ok(!/require\("node:/.test(text), '产物里不许有 node 内建模块')

  // 自检：护栏自己会抛。喂一个**必定打不出来**的入口（它 import 了 `node:fs`，而
  // platform 是 browser、只有 react 在 external 里），断言抛的是一句人话，不是 TypeError。
  const brokenEntry = fileURLToPath(new URL('../../lib/live/export.js', import.meta.url))
  await assert.rejects(
    () => bundleOurPage(brokenEntry),
    (err) => {
      assert.match(String(err?.message), /导出页的依赖树浏览器打不出来/u,
        `构建失败必须被说成人话（实际：${String(err?.message)}）`)
      assert.match(String(err?.message), /node:/u, '错误里要带上「哪个 node 内建模块没解析出来」')
      return true
    },
    '把 Host 那半边（要 node:fs）当入口打给浏览器，护栏必须自己抛错',
  )
  // 格式这份词汇与 Host 的白名单**逐项相同**（两边各写一份，靠这条测试对齐）。
  // 以前只 `includes('md') && includes('pdf')`——等于什么都没比：页面多加一项、Host 不动，
  // 页面会画出一个点了必然 bad_args 的按钮，而所有闸门全绿。
  const pageSource = readFileSync(new URL('../../src/live/pages/export/index.js', import.meta.url), 'utf8')
  const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gmu, '')
  const pageFormats = stripComments(pageSource).match(/export const EXPORT_FORMATS = [^\n]+/u)
  assert.ok(pageFormats, '页面要自己声明 EXPORT_FORMATS')
  const pageList = [...pageFormats[0].match(/'([a-z0-9]+)'/g)].map((one) => one.slice(1, -1))
  const host = loadHostChoices()
  assert.deepEqual(pageList, host.formats, '页面能点的格式必须与 Host 的白名单逐项相同')
  const pageChoices = [...stripComments(pageSource).matchAll(
    /\{\s*id:\s*'([a-z0-9]+)',\s*label:\s*'([^']*)',\s*supported:\s*(true|false)\s*\}/gu,
  )].map((match) => ({ id: match[1], supported: match[3] === 'true' }))
  assert.ok(pageChoices.length > 0, '页面要列出格式清单（FORMAT_CHOICES）')
  // 逐项比 id + supported（order 也一致：界面上就是按这个顺序排的）
  assert.deepEqual(
    pageChoices,
    host.choices.map((row) => ({ id: row.id, supported: row.supported })),
    '页面的格式清单与 Host 的 FORMAT_CHOICES 漂移了（标「暂不支持」的也要对得上）',
  )
  // label 只比「有没有写」，不比措辞（那是给人看的，两边可以不一样）
  for (const row of pageChoices) {
    const literal = stripComments(pageSource).match(new RegExp(`id: '${row.id}', label: '([^']*)'`))
    assert.ok(literal && literal[1].trim(), `${row.id} 要有中文标签`)
  }
}
// 8) 四种「没东西」各说各的：没有账号 / 微信没运行 / 会话读不出来 / 真的没有会话。
{
  const noAccount = await showExport({ live: { accounts: { active: null, accounts: [] } } })
  assert.equal(noAccount.page.props['data-stage'], 'no-account')
  assert.match(textOf(noAccount.page), /还没有可以导出的微信账号/u)

  const env = await showExport({
    live: {
      'sessions.list': () => {
        throw Object.assign(new Error('环境前置检查未通过：微信未运行'), { code: 'env_not_ready', suggestion: '先打开微信并登录' })
      },
    },
  })
  assert.equal(env.page.props['data-stage'], 'env')
  assert.match(textOf(env.page), /微信没运行/u, '失败块要把结论画出来')
  assert.match(textOf(env.page), /打开微信、登录/u, '失败块还要说「怎么办」')
  assert.equal(byClass(env.page, 'wl-xp-pick').length, 0, '失败时不许画一个空列表')

  const empty = await showExport({ live: { 'sessions.list': [] } })
  assert.equal(empty.page.props['data-stage'], 'ready')
  assert.match(textOf(empty.page), /这个账号下没有会话/u)
}

// 9) 会话行：「名字就是 wxid」时显示「未命名」（共用件的规矩），不是一串 wxid。
{
  const lane = renderHook('PickList', {
    rows: [{ talker: 'wxid_b', name: '' }],
    picked: [],
    onToggle: () => {},
    emptyText: '没有',
    capped: false,
  })
  assert.match(textOf(lane), /未命名/u)
  assert.ok(!textOf(lane).includes('wxid_b'), '没有名字时不该把 id 当名字画出来')
}

// 10) 源码门禁（两个真的咬过人的坑，与足迹页 / 年度报告页同一套）：
//   a. 块注释紧贴一个**非导出** `function` 会让组件被求值成一整个函数调用（静默）；
//   b. 页面自有名字与 import 撞了会**静默遮住 import**。
{
  const file = new URL('../../src/live/pages/export/index.js', import.meta.url)
  const text = readFileSync(file, 'utf8')
  const glued = [...text.matchAll(/\*\/\s*\n\s*(?!export\b)(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gu)]
    .map((match) => match[1])
  assert.deepEqual(glued, [], `块注释紧贴非导出函数：${glued.join(' / ')}`)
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

// 11) 时间这一侧：页面**不**做日算（与足迹页同一条），范围由 `time-range.js` 给。
{
  const file = new URL('../../src/live/pages/export/index.js', import.meta.url)
  const text = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gmu, '')
  assert.ok(!/toISOString\(\)/u.test(text), '不许用 toISOString() 切日期')
  assert.ok(!/setHours\(/u.test(text), '不许多一次 setHours(0,0,0,0)')
  assert.ok(!/86_?400_?000|86400000/u.test(text), '不许多乘一天的毫秒数')
}

// 12) 样式与产物：这一页画到的类名都有样式；没有字面色值；只用手里的 DSH 令牌。
{
  void (await showExport())
  const css = styleTags[styleTags.length - 1].textContent
  const files = [
    new URL('../../src/live/pages/export/index.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 10, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of ['wl-xp', 'wl-xp-main', 'wl-xp-pick', 'wl-xp-task', 'wl-xp-task-fill',
    'wl-xp-unsupported', 'wl-xp-bar', 'wl-xp-footer']) {
    assert.match(css, new RegExp(`\\.${wanted}(?![a-z0-9-])`), `${wanted} 要有样式`)
  }
  const pageCss = css.slice(css.indexOf('.wl-xp {'))
  assert.deepEqual(pageCss.match(/#[0-9a-fA-F]{3,8}\\b/g) ?? [], [], '导出页的样式里不该出现字面色值')

  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['暂不支持', '开始导出', '任务中心', '打开导出目录', '已取消', '还没有导出任务']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

// ---- 收尾 ---------------------------------------------------------------------------
for (const unmount of internals.unmounts.splice(0)) unmount()
console.log('export-page ok')
