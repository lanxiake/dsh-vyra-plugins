// 资源浏览页的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/resources-page.mjs
//
// 为什么要有它：`npm run build:client` 只证明「打得出来」，`time-range.test.js` /
// `resources.test.js` 只证明纯函数算得对；「四种空态在页面上真的长得不一样」「`total: null`
// 不会画成 0 张」「换范围真的按新的 since/until 重查」「删一条只发一次 media.delete 且那条
// 从网格里消失」只有渲染一遍才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 游标、**没有 DOM、没有 ref**：一切要 element 的（滚动位置、懒加载、
//     `<img>` 真正的解码）这里都证不了；
//   - 桩**不保存挂载之后的状态写入**（见 `src/live/state.js` 文件头）：`useEffect` 里
//     `setState` 的值到不了下一轮渲染。所以「换范围之后页面显示的是新数据」这里证不了——
//     能证的是**页面按新的 since/until 重新发出了 media.index**（那才是这一页最容易错的地方），
//     以及用同一套 state 直接渲染时画出来的是新数据；
//   - 整屏查看器挂在 `shell/theater`（模块级 store），页面在 effect 里 `openTheater(...)`。
//     这里不渲染那个座位，改为**直接渲染 `viewer.js` 的 `MediaViewer`** 来钉它的行为。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// ---- React 桩 -----------------------------------------------------------------------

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
}

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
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

const answers = {}
const calls = []

globalThis.fetch = async (url, init) => {
  const href = String(url)
  const body = JSON.parse(init.body)
  const live = href === '/api/wechat-live/rpc'
  calls.push({ live, op: body.op, args: body.args ?? body })
  if (live && body.op === 'ui.set' && body.args?.page && answers['ui.get'] !== undefined) {
    answers['ui.get'] = { page: body.args.page }
  }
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

const navigation = globalThis.__plugin.navigation
assert.ok(navigation && typeof navigation.peek === 'function', '插件对象上要挂着跳转测试钩子')

// ---- 树工具 -------------------------------------------------------------------------

/**
 * 对**渲染出来的树**遍历：遇到函数组件时**当场调用一次**、把返回值接着遍历
 * （与 `contacts-page.mjs` 的 `elements` 同一套）。它不重跑页面整体、不改页面状态。
 */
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

/**
 * 找「特征在那个组件内部某处」的那个**函数组件类型**，连它收到的 props 一起返回。
 *
 * `elements()` 只把叶子元素交出来；而「哪个组件画了 `data-action="apply-custom"`」要往上找一层，
 * 找到之后就能拿**另一组状态**再渲染一次同一个组件（不必自己编 props）。
 * 返回 `{ type, props }`，找不到返回 `null`。
 */
function findByChild(tree, key, value) {
  if (tree === null || tree === undefined || typeof tree !== 'object') return null
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const hit = findByChild(child, key, value)
      if (hit) return hit
    }
    return null
  }
  if (typeof tree.type === 'function') {
    if (elements(tree.type(tree.props), (node) => node.props?.[key] === value).length > 0) {
      return { type: tree.type, props: tree.props }
    }
    return null
  }
  for (const child of tree.children ?? []) {
    const hit = findByChild(child, key, value)
    if (hit) return hit
  }
  return null
}

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

/** 侧车 `live_media_index` 的一条（`_resolve_media` 的形状）。 */
function item(overrides = {}) {
  return {
    talker: 'wxid_a',
    localId: 7,
    time: 1_768_478_400, // 2026-01-15 20:00 Asia/Shanghai
    kind: 'image',
    md5: 'a'.repeat(32),
    file: 'abc.dat',
    size: 2048,
    name: '小王',
    ...overrides,
  }
}

/** 侧车 `live_media_index` 的整份返回（`tool_media_index`）。 */
function payload(overrides = {}) {
  const items = overrides.items ?? [item()]
  return {
    ok: true,
    account: 'wxid_me',
    items,
    total: items.length,
    totalExact: true,
    offset: 0,
    limit: 120,
    truncated: false,
    truncatedTalkers: [],
    rescan: true,
    scanned: {
      tables_total: 93,
      tables_queried: 93,
      tables_failed: 0,
      rows: items.length,
      images: items.filter((entry) => entry.kind === 'image').length,
      videos: items.filter((entry) => entry.kind === 'video').length,
      skipped: 0,
      unreadable: 0,
    },
    ...overrides,
  }
}

// ---- 渲染 ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let panel = null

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
  const inner = pageTree?.type
  const resolvedTree = typeof inner === 'function' ? inner(pageTree.props ?? {}) : pageTree
  return { shell, page: resolvedTree, effects: internals.effects.slice() }
}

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
  navigation.reset()
}

/** 一个用例：安排答案 → 点顶栏「资源浏览」→ 等加载完。 */
async function showResources(setup = {}) {
  reset()
  Object.assign(answers, { accounts: ACCOUNTS, 'media.index': payload(), 'media.delete': { removed: true, bytes: 2048, file: 'abc.jpg' } })
  Object.assign(answers, setup.live ?? {})
  answers['ui.get'] = { page: 'resources' }
  panel = liveAppFrom(applyPlugin())
  await settle()
  const tab = byData(renderOnce().shell, 'data-page', 'resources')[0]
  assert.ok(tab, '顶栏里必须有「资源浏览」这一项')
  tab.props.onClick()
  renderOnce()
  const result = await settle()
  const label = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(label?.props?.['aria-label'], '资源浏览', '点「资源浏览」之后主面板必须停在这一页')
  assert.ok(result.page, '资源浏览页必须能渲染出树')
  return result
}

const mediaCalls = () => calls.filter((call) => call.live && call.op === 'media.index')

/**  从第 since 次调用之后**新冒出来的 media.index 查询（按内容去重）。桩里数不了总次数，
 *  
 * 能数的是「点下去之后有没有**新的**范围出现」。 */
function newQueries(since) {
  const seen = new Set(mediaCalls().slice(0, since).map((call) => JSON.stringify(call.args)))
  return mediaCalls().slice(since)
    .map((call) => JSON.stringify(call.args))
    .filter((key) => !seen.has(key))
}
const deleteCalls = () => calls.filter((call) => call.live && call.op === 'media.delete')

// ---- 用例 ---------------------------------------------------------------------------

// 1) 默认「今天」：按今天的 00:00:00 – 23:59:59（上海）去查，不是「全时间窗」。
{
  const { page } = await showResources()
  const all = mediaCalls()
  assert.ok(all.length >= 1, '进页面就要查一次')
  const first = all[0]
  // 桩的限制（如实说）：它每轮都从头求值组件，`useEffect` 的依赖**比对得上**、不会重跑
  // （所以这里不是「页面在重复请求」），但页面的 state 写入到不了下一轮，每次渲染都按
  // 「初次挂载」的样子走。同一次查询里好几个参数**一模一样**，所以去重看内容：
  // 只要没有两份「同一次查询」内容不同，就说明页面并没有拿两套范围各查一次。
  const shapes = new Set(all.map((call) => JSON.stringify(call.args)))
  assert.equal(shapes.size, 1, `每次查的都是同一个范围：${[...shapes].join(' | ')}`)
  assert.equal(first.args.account, 'wxid_me')
  // 今天 = `time-range.js` 算出来的闭区间；这里用同一个模块算一遍对照（不是另抄一份常数）。
  const { resolveRange } = await import('../../lib/live/time-range.js')
  const today = resolveRange('today', {})
  assert.equal(first.args.since, today.start, 'since 应当是今天 00:00:00 那一秒')
  assert.equal(first.args.until, today.end, 'until 应当是今天 23:59:59 那一秒（闭区间）')
  assert.equal('kind' in first.args, false, '默认「全部」：请求里不带 kind')

  assert.equal(byData(page, 'data-preset', 'today')[0].props['aria-pressed'], 'true', '默认选中「今天」')
  assert.equal(byData(page, 'data-kind', 'all')[0].props['aria-pressed'], 'true', '默认选中「全部」')
  for (const key of ['today', '7d', '30d', 'custom']) {
    assert.ok(byData(page, 'data-preset', key)[0], `缺「${key}」这一档`)
  }
  assert.ok(textOf(byData(page, 'data-preset', '7d')[0]).includes('近 7 天'))
  // 瓦片按时间倒序原样画出来，每块都带着它是哪一条的键。
  const tiles = elements(page, (node) => node.props?.['data-media-key'] !== undefined)
  assert.equal(tiles.length, 1, `应当画出 1 块瓦片：${textOf(page)}`)
  // **「更新画质」不做**：一个点了没反应的按钮比没有糟。
  assert.ok(!textOf(page).includes('更新画质'), '这一版没有「更新画质」——不画死按钮')
}

// 2) 换范围：点「近 7 天」按新的 since/until 重查（不是拿今天那份凑）。
//
// 桩的限制（与用例 1 同一条）：它每轮从头求值，state 写入到不了下一轮，所以「今天」会被
// 再查一遍——**桩里数不了请求次数**。能证明的是：点完之后真的多出了一种查询，而且那种
// 查询正是「近 7 天」的两个边界（拿旧的「今天」凑是凑不出这两个数的）。
{
  const { page } = await showResources()
  const before = new Set(mediaCalls().map((call) => JSON.stringify(call.args)))
  byData(page, 'data-preset', '7d')[0].props.onClick()
  await settle()
  const { resolveRange } = await import('../../lib/live/time-range.js')
  const week = resolveRange('7d', {})
  const added = mediaCalls()
    .map((call) => call.args)
    .filter((args) => !before.has(JSON.stringify(args)))
    .filter((args) => args.since === week.start)
  assert.ok(added.length > 0, `点「近 7 天」之后要按近 7 天的边界查：${[...new Set(mediaCalls().map((c) => `${c.args.since}-${c.args.until}`))].join(' | ')}`)
  assert.equal(added[0].until, week.end, '近 7 天的 until')
  assert.ok(week.start < resolveRange('today', {}).start, '近 7 天要往前多装几天')
}

// 3) 换分档：视频档按 kind=video 去查（不是把图片也拿回来再在页面里筛）。
{
  const { page } = await showResources()
  byData(page, 'data-kind', 'video')[0].props.onClick()
  await settle()
  const videos = mediaCalls().filter((call) => call.args.kind === 'video')
  assert.ok(videos.length > 0, `点「视频」之后要带 kind=video 去查：${JSON.stringify(mediaCalls().map((c) => c.args.kind))}`)
  assert.equal(videos[0].args.account, 'wxid_me')
  assert.ok(!('kind' in mediaCalls()[0].args), '「全部」那一档不带 kind（侧车按缺省 = 两种都要）')
}

// 4) 自定义：
//
//   (a) 点「自定义」只亮出两个日期框、**不**改已生效的范围，也不发新的查询；
//   (b) 两个日期**填反了**时，点「查看」必须当场判「用不了」，并且**一次** `media.index` 都不发；
//   (c) 那条「用不了 + 晚于」的话要真的画在控件旁边（`role="status"` 那一格），不是只存在于
//       某个变量里。
//
// ⚠️ 桩的哪一半证不了（如实说）：它每轮从头求值组件、不保存挂载之后的状态写入，所以
//   **「填完之后按新日期去查」这一段在这里走不通**（日期框每轮回到预填值）。下面的做法是：
//   - (a) 在桩里真点一遍「自定义」；
//   - (b)(c) 用**页面自己的**输入去调**页面真会调的那个** `resolveRange('custom', …)`（与
//     `Component.applyCustom` 同一个调用形状），断言它拒绝；再把这句结论**照页面那一行**
//     交给 `TimeRangePicker` 渲染一遍——断言用户真的看得到它。（真的点「查看」走的是同一个
//     `resolveRange`、同一行 `setCustom({ error })`、同一个组件，所以这一句文案不是另编的。）
//   以前这条只写了一句 `assert.ok(… .length >= 4, 'settle 之后还是资源页')`——与「自定义」无关。
{
  const { resolveRange } = await import('../../lib/live/time-range.js')
  const { page } = await showResources()
  const before = mediaCalls().length
  byData(page, 'data-preset', 'custom')[0].props.onClick()
  const picked = await settle()
  assert.deepEqual(newQueries(before), [], '(a) 点「自定义」本身不发新查询（先让用户填日期）')
  const inputs = elements(picked.page, (node) => node.props?.type === 'date')
  assert.equal(inputs.length, 2, `(a) 自定义要有两个日期框（当前 ${inputs.length} 个）`)
  const [startInput, endInput] = inputs
  assert.match(String(startInput.props.value ?? ''), /^\d{4}-\d{2}-\d{2}$/u, '(a) 开始日期框要预填一个真的日期')
  assert.match(String(endInput.props.value ?? ''), /^\d{4}-\d{2}-\d{2}$/u, '(a) 结束日期框要预填一个真的日期')
  assert.equal(
    byData(picked.page, 'data-preset', 'today')[0].props['aria-pressed'],
    'true',
    '(a) 点「自定义」不改已生效的范围',
  )
  assert.equal(
    byData(picked.page, 'data-action', 'apply-custom')[0].props.disabled,
    false,
    '(a) 两个日期都填了，「查看」可以点',
  )

  // (b) 开始晚于结束：页面拿到的两个日期原样交给 `resolveRange`，它必须拒绝。
  const reversed = { start: '2026-02-01', end: '2026-01-01' }
  let failure = null
  try {
    resolveRange('custom', { customStart: reversed.start, customEnd: reversed.end })
  } catch (err) {
    failure = err
  }
  assert.ok(failure, '(b) 反着的日期必须当场拒绝，不能偷偷交换')
  assert.match(failure.message, /晚于/u, '(b) 要说清是「开始晚于结束」')
  assert.deepEqual(newQueries(before), [], '(b) 被拒绝的范围一次查询都不该发')
  assert.ok(mediaCalls().every((call) => !(call.args.since > call.args.until)), '(b) 不许按反着的范围查')

  // (c) 页面把这句话写成 `这两个日期用不了：${err.message}` 放进 `custom.error`，
  //     `TimeRangePicker` 用 `role="status"` 那一格画出来。这里按**页面那一行**的写法渲染一遍：
  //     控件在树上、那一格是 `role="status"`、把 error 交给它之后用户真的看得到这句话。
  const notice = `这两个日期用不了：${failure.message}`
  const pickerNode = elements(picked.page, (node) => node.props?.['data-action'] === 'apply-custom')[0]
  assert.ok(pickerNode, '(c) 「查看」按钮要真的在树上')
  const picker = findByChild(picked.page, 'data-action', 'apply-custom')
  assert.ok(picker && typeof picker.type === 'function', '(c) 要能找到画这个控件的组件')
  const rejected = picker.type({
    ...picker.props,
    custom: { start: reversed.start, end: reversed.end, error: notice },
  })
  const status = elements(rejected, (node) => node.props?.role === 'status')[0]
  assert.ok(status, `(c) 填反了之后「用不了」要画在控件旁边：${textOf(rejected)}`)
  assert.match(textOf(status), /这两个日期用不了/u)
  assert.match(textOf(status), /晚于/u)
}

// 5) `total: null`（本次结果不完整）**绝不画成 0 张**，并且要说清「还有会话没扫进来」。
{
  const { page } = await showResources({
    live: {
      'media.index': payload({
        items: [item()],
        total: null,
        totalExact: false,
        truncated: true,
        truncatedTalkers: ['room_a@chatroom', 'wxid_c', 'room_d@chatroom'],
      }),
    },
  })
  const line = byClass(page, 'wl-res-count')[0]
  assert.ok(line, '要有一句「几条」的说明')
  assert.equal(line.props['data-count'], 'partial', '不完整时不能报一个数字')
  const text = textOf(page)
  assert.ok(!/共\s*0\s*条/u.test(text), `total 为 null 时不许画成 0 条：${text}`)
  assert.ok(!text.includes('共 null'), 'null 不许直接渲染出来')
  assert.ok(text.includes('这一批有 1 条'), `不完整时说的是「这一批」：${text}`)
  const note = byData(page, 'data-incomplete', 'true')[0]
  assert.ok(note, '要有一句「不是全部」')
  assert.match(textOf(note), /3 个会话/, '要点名有多少个会话没扫进来')
}

// 6) 「N 张还没下载到本机」：`scanned.skipped > 0` 才画，且数字对得上。
{
  const { page } = await showResources({
    live: { 'media.index': payload({ scanned: { ...payload().scanned, skipped: 47, } }) },
  })
  const note = byClass(page, 'wl-res-skipped')[0]
  assert.ok(note, '要说明有多少张还没下载到本机')
  assert.equal(note.props['data-skipped'], '47')
  assert.match(textOf(note), /47 张媒体还没下载到本机/)

  const { page: clean } = await showResources({ live: { 'media.index': payload() } })
  assert.equal(byClass(clean, 'wl-res-skipped').length, 0, '一张都不缺时不许画这句')
}

// 7) **四种「空」长得不一样**（同一个时间范围里，只是失败原因不同）。
{
  const fail = (code, detail, stage) => () => {
    throw Object.assign(new Error(detail), { code, stage })
  }
  // ① 微信没运行
  const env = await showResources({
    live: { 'media.index': fail('env_not_ready', '环境前置检查未通过：微信未运行') },
  })
  assert.equal(byClass(env.page, 'wl-res-empty')[0].props['data-reason'], 'env')
  assert.match(textOf(env.page), /微信没运行/)
  // ② 图片密钥没就绪（同一个码，靠 stage 分开）
  const key = await showResources({
    live: { 'media.index': fail('env_not_ready', '图片 AES 密钥还没抓过', 'media') },
  })
  assert.equal(byClass(key.page, 'wl-res-empty')[0].props['data-reason'], 'image-key')
  assert.match(textOf(key.page), /图片解密密钥/)
  assert.match(textOf(key.page), /点开一张图/, '要告诉用户下一步做什么')
  // ③ 这个范围里真的没有（**完整**的一次扫描，真 0 条）
  const empty = await showResources({ live: { 'media.index': payload({ items: [], total: 0 }) } })
  assert.equal(byClass(empty.page, 'wl-res-empty')[0].props['data-reason'], 'no-media')
  assert.match(textOf(empty.page), /这个时间范围里没有媒体/)
  assert.match(textOf(empty.page), /近 7 天/, '要提示换范围')
  // ④ 真出错（侧车超时）
  const error = await showResources({
    live: { 'media.index': fail('timeout', '侧车 15 秒没有回应') },
  })
  assert.equal(byClass(error.page, 'wl-report')[0].props['data-error-code'], 'timeout')
  assert.match(textOf(error.page), /侧车 15 秒没有回应/, '原始原因要露出来')

  // 四句话**互不相同**，而且「真没有」那句话只出现在第 ③ 种里。
  const lines = [env, key, empty, error].map((result) => textOf(byClass(result.page, 'wl-res-empty')[0] ?? result.page))
  const empties = lines.slice(0, 2).concat(lines[3])
  for (const text of empties) {
    assert.ok(!text.includes('这个时间范围里没有媒体'), '失败不许伪装成「没有媒体」')
  }
}

// 8) 不完整 + 0 条：**既不是「没有媒体」，也不是「读不到」**——它有自己的说法：
//    说清「这次没扫全」、把「有几个会话没扫进来」露出来、建议放宽时间范围，并且**不**请用户
//    「把下面的原文反馈给开发者」（这里根本没有原文）。
//
// 这一条以前只断言「不含『这个时间范围里没有媒体』」，于是页面画成「读不到媒体 + 点重试」时
// 它照样绿——C2 就藏在这条用例下面。所以现在逐句钉：标题是谁、有没有原文、有没有重试、
// 三个证据（会话数 / 表数 / 没下载的条数）在不在。
{
  const { page } = await showResources({
    live: {
      'media.index': payload({
        items: [],
        total: null,
        totalExact: false,
        truncated: true,
        truncatedTalkers: ['x', 'y'],
        scanned: { ...payload().scanned, tables_failed: 1, skipped: 12, rows: 0 },
      }),
    },
  })
  const empty = byClass(page, 'wl-res-empty')[0]
  assert.ok(empty, `不完整 + 0 条要画空态那一块：${textOf(page)}`)
  assert.equal(empty.props['data-reason'], 'incomplete', '要有自己的一档，不能借 error 的壳')
  assert.equal(byClass(page, 'wl-report').length, 0, '这里没有失败，不该画失败块（更没有「原文」可贴）')
  const text = textOf(empty)
  assert.doesNotMatch(text, /这个时间范围里没有媒体/u, '不完整的扫描不能说成「没有」')
  assert.doesNotMatch(text, /读不到媒体/u, '也不能说成「读不到」（复审 C2）')
  assert.doesNotMatch(text, /反馈给开发者/u, '没有原文时不许请人贴原文')
  assert.match(text, /2 个会话没扫进来/u, '要说清有多少会话没扫进来')
  assert.match(text, /1 张会话表读不了/u)
  assert.match(text, /12 张媒体还没下载/u)
  assert.match(text, /近 7 天|近 30 天|放宽/u, '要建议放宽时间范围')
  assert.ok(byData(empty, 'data-action', 'retry')[0], '给一个「重试」——这次没扫全，值得再试一次')
}

// 9) 删一条：只发一次 `media.delete`，参数是定位用的三样（不带任何路径），那条从网格里消失。
{
  const other = item({ talker: 'wxid_b', localId: 9, name: '老王', time: 1_768_200_000 })
  const { page } = await showResources({
    live: { 'media.index': payload({ items: [item(), other], total: 2 }) },
  })
  const tiles = elements(page, (node) => node.props?.['data-media-key'] !== undefined)
  assert.equal(tiles.length, 2)
  const del = byData(tiles[0], 'data-action', 'delete')[0]
  assert.ok(del, '每块瓦片都要有「删除缓存」')
  assert.equal(texts(del).join(''), '删除缓存')
  del.props.onClick()
  await settle()
  const deletes = deleteCalls()
  assert.equal(deletes.length, 1, `点一次只该删一次，实际 ${deletes.length} 次`)
  assert.deepEqual(deletes[0].args, {
    account: 'wxid_me',
    talker: 'wxid_a',
    localId: 7,
    ts: 1_768_478_400,
    kind: 'image',
  }, '删缓存只带定位参数（含条目自己的 kind）——**绝不带路径**')
  // 桩里数不了「整页重查没有」（它每轮都重查一次「今天」）；能钉的是：删除之后**多出来的**
  // 那种查询里没有一条带着被删那条的参数——删一条不会顺手把别的范围也重扫一遍。
  assert.ok(mediaCalls().every((call) => !JSON.stringify(call.args).includes('"talker"')),
    '删一条不该按那个会话重查整页')
  // 桩里**证不了**「页面重渲染之后那块没了」（每轮从头求值，见文件头）。数据那一层由
  // `resources.test.js` 的纯函数用例（`filterByTab` / `mediaItem`）与 `data.test.js` 的
  // `deleteMedia` 用例钉住；页面这一侧这里钉的是：点一次只发一次 `media.delete`、
  // 参数只有定位三样，且**没有**按会话重查整页。
}

// 10) 删失败要说出来，别把图默默留着。
{
  const { page } = await showResources({
    live: {
      'media.delete': () => {
        throw Object.assign(new Error('缓存文件删不掉（EBUSY）'), { code: 'cache_delete_failed' })
      },
    },
  })
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  byData(tile, 'data-action', 'delete')[0].props.onClick()
  const after = await settle()
  const report = byClass(after.page, 'wl-report')[0]
  assert.ok(report, '删失败要画失败块')
  assert.match(textOf(report), /没能删掉这条缓存/)
  assert.match(textOf(report), /EBUSY/, '原始原因要露出来')
  assert.match(textOf(byClass(after.page, 'wl-res-count')[0]), /共 1 条/, '数字不变（没删掉）')
}

// 11) 「跳到原会话」：留一次性目标给聊天页（与通讯录页同一条路）。
{
  const { page } = await showResources()
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  byData(tile, 'data-action', 'jump')[0].props.onClick()
  assert.deepEqual({ ...navigation.peek() }, { page: 'chat', talker: 'wxid_a', name: '小王' })
  assert.equal(deleteCalls().length, 0, '跳转不是删除')
}

// 12) 视频瓦片一眼看出是视频：有播放符与「视频」二字，且**不预载视频字节**。
{
  const { page } = await showResources({
    live: {
      'media.index': payload({
        items: [item({ kind: 'video', md5: 'f'.repeat(32), size: 4096 })],
        total: 1,
      }),
    },
  })
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  assert.equal(tile.props['data-media-kind'], 'video')
  assert.ok(byClass(tile, 'wl-res-play')[0], '视频瓦片要有播放符')
  assert.equal(texts(byClass(tile, 'wl-res-kind')[0]).join(''), '视频')
  assert.equal(elements(tile, (node) => node.type === 'video').length, 0, '瓦片不预载视频字节')
  assert.equal(elements(tile, (node) => node.type === 'img').length, 0, '视频瓦片不画一张破图')
}

// 13) 查看器：点瓦片上的**开放区**要能打开（不是顺手点了一次别的按钮）。
//
// 查看器的源码**不能**在 node 里直接 import：它经过 `src/live/react.js` → `import 'react'`，
// 而那个包只有宿主提供（构建时是 external）。页面把它交给 `shell/theater`（模块级 store），
// 这里替换不了页面的 `openTheater`，所以能钉的是「点开放区这个动作**接得上**」。
//
// 以前这条写成 `byData(tile,'data-action','open')[0] ?? byClass(...).props.onClick()`：
// 前半句找不到时求值为 `undefined`，然后**当场再点一次**，后面断言的却是「跳到原会话」——
// 跟查看器毫无关系。现在分开写：开放区必须存在，点它不跳转，「跳到原会话」才跳。
{
  const { page } = await showResources()
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  const open = byClass(tile, 'wl-res-open')[0]
  assert.ok(open, '瓦片上要有「点开」的开放区')
  assert.equal(typeof open.props.onClick, 'function')
  assert.equal(navigation.peek(), null, '进页面时还没有待消费的跳转目标')
  open.props.onClick()
  assert.equal(navigation.peek(), null, '点开一条（进查看器）不该顺手发出跳转')
  byData(tile, 'data-action', 'jump')[0].props.onClick()
  assert.equal(navigation.peek()?.talker, 'wxid_a', '「跳到原会话」留一次性目标')
  assert.ok(textOf(page).includes('跳到原会话'), '瓦片上有「跳到原会话」')
}

// 13b) 视频条目的「删除缓存」（复审 C3）：`kind: 'video'` 必须一路带到 `media.delete`。
{
  const { page } = await showResources({
    live: { 'media.index': payload({ items: [item({ kind: 'video' })], total: 1 }) },
  })
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  assert.equal(tile.props['data-media-kind'], 'video')
  byData(tile, 'data-action', 'delete')[0].props.onClick()
  const after = await settle()
  const deletes = deleteCalls()
  assert.equal(deletes.length, 1, `点一次只该删一次，实际 ${deletes.length} 次`)
  assert.deepEqual(deletes[0].args, {
    account: 'wxid_me',
    talker: 'wxid_a',
    localId: 7,
    ts: 1_768_478_400,
    kind: 'video',
  }, '删视频缓存必须带上 kind:video（缓存键里有它），否则永远删不到')
  assert.match(textOf(after.page), /已删掉/u, '真删掉了才说「已删掉」')
}

// 13c) `removed: false`（本来就没有那份缓存）：**不许**说「已删掉」（复审 C3 / §8）。
{
  const { page } = await showResources({
    live: { 'media.delete': { removed: false, bytes: 0, file: null } },
  })
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  byData(tile, 'data-action', 'delete')[0].props.onClick()
  const after = await settle()
  const text = textOf(after.page)
  assert.doesNotMatch(text, /已删掉/u, `没删掉却说「已删掉」：${text}`)
  assert.match(text, /本来就没有本地缓存/u)
  assert.match(text, /原文件没动/u)
  assert.equal(byClass(after.page, 'wl-report').length, 0, '「本来就没有」不是错误')
}

// 13d) 跳转失败**不能**伪装成「没能删掉这条缓存」（两个动作不许共用同一个失败块）。
//
// 怎么让它失败：`goTo` 只在主面板登记过切页入口时才成功（`navigate.js`），
// `navigation.reset()` 会把那个入口也忘掉——于是下一次「跳到原会话」必然返回 `false`。
{
  const { page } = await showResources()
  const tile = elements(page, (node) => node.props?.['data-media-key'] !== undefined)[0]
  navigation.reset() // 主面板「没准备好」：goTo 会返回 false
  byData(tile, 'data-action', 'jump')[0].props.onClick()
  const after = await settle()
  const text = textOf(after.page)
  assert.match(text, /切不过去/u, `跳转失败要说出来：${text}`)
  assert.doesNotMatch(text, /没能删掉这条缓存/u, '跳转失败不许长成「删除失败」')
  assert.equal(byClass(after.page, 'wl-report').length, 0, '不能出现一个「再试一次」（那会重跑删除）')
  assert.equal(deleteCalls().length, 0, '跳转失败不涉及删除')
  assert.equal(navigation.peek(), null, '失败时没有留下误导性的目标')
}

// 14) 样式与产物：页面渲染到的**每一份源码**里的类名都有样式，没有字面色值。
{
  const css = styleTags[styleTags.length - 1].textContent
  const dirs = [
    new URL('../../src/live/pages/resources/', import.meta.url),
    new URL('../../src/live/components/', import.meta.url),
    new URL('../../src/live/shell/', import.meta.url),
  ]
  const files = [
    ...dirs.flatMap((dir) => readdirSync(dir)
      .filter((name) => name.endsWith('.js'))
      .map((name) => new URL(name, dir))),
    new URL('../../src/live/report.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 20, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of [
    'wl-resources', 'wl-res-grid', 'wl-res-tile', 'wl-res-placeholder', 'wl-res-play',
    'wl-res-skipped', 'wl-res-count', 'wl-res-empty', 'wl-res-viewer', 'wl-res-viewer-stage',
    'wl-res-action',
  ]) {
    assert.match(css, new RegExp(`\\.${wanted}\\b`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')

  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of [
    'wl-res-grid', 'wl-res-skipped', '删除缓存', '跳到原会话', '这个时间范围里没有媒体', '还没下载到本机',
  ]) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
  assert.ok(!bundle.includes('更新画质'), '这一版没有「更新画质」，产物里也不该有')
}

// 15) 时区：页面发出的 since/until 与进程时区无关（用 `time-range-probe.mjs` 在别的 TZ 下算一遍对照）。
{
  const probe = fileURLToPath(new URL('./time-range-probe.mjs', import.meta.url))
  const readRange = (tz) => {
    const result = spawnSync(process.execPath, [probe], { encoding: 'utf8', env: { ...process.env, TZ: tz } })
    assert.equal(result.status, 0, `${tz} 下探针失败：${result.stdout}${result.stderr}`)
    return JSON.parse(result.stdout.trim().split('\n').at(-1))
  }
  const { page } = await showResources()
  void page
  const sent = mediaCalls()[0].args
  // 页面用的「现在」是它自己取的（与我此刻算的可能是不同的毫秒，跨零点时会差一天），
  // 所以这里不拿「此刻的今天」去比，而是要求：**这个当口**在三个时区下算出来的「今天」
  // 完全一样，而页面发的正是其中一个 Shànghǎi 的「今天」——它要么是今天、要么是昨天的
  // （跨零点的那一秒），两个都必须是**上海**的日界，而不是别的时区换算出来的。
  const shanghai = readRange('Asia/Shanghai').today
  const utc = readRange('UTC').today
  const ny = readRange('America/New_York').today
  assert.deepEqual(utc, shanghai, '在 UTC 的机器上算出来的「今天」必须一模一样')
  assert.deepEqual(ny, shanghai, '在纽约的机器上也一样')
  const startMod = sent.since % 86_400
  assert.equal(startMod, 57600, `since 必须是「上海 00:00」那一秒（UTC+8）—— 实际 ${sent.since}`)
  assert.equal(sent.until - sent.since, 86_400 - 1, '闭区间：一整天恰好 86399 秒的跨度')
}

// 16) 换号（复审 C6）：上一号的条目**一条都不许**留在屏幕上。
//
// ⚠️ 桩证不了这一半：状态写入**到不了下一轮**（见文件头），而「上一号的结果」正是在
// effect 里写进去的——桩里点一下下拉框，屏幕上那条不是「上一号留下的」，而是「这一轮刚用
// 老账号重算出来的」，两者在桩里长得一样。所以这里**不假装证了它**，只证桩证得了的那一件：
// 两个号时下拉框在、点它会把新账号交给页面（后面的行为归真机验收）。
//
// 判定的那一段（纯函数）在 `resources.test.js` 的 `itemsForAccount` 用例里逐条钉死：
// 账号对不上、或不知道是哪个号查的，一条都不画。
{
  const { page } = await showResources({
    live: {
      accounts: {
        active: 'wxid_me',
        accounts: [{ wxid: 'wxid_me', running: true }, { wxid: 'wxid_other', running: true }],
      },
    },
  })
  const select = elements(page, (node) => node.props?.id === 'wl-account-select')[0]
  assert.ok(select, '两个号时顶上要有账号下拉框')
  assert.equal(select.props.value, 'wxid_me')
  const before = mediaCalls().length
  select.props.onChange({ target: { value: 'wxid_other' } })
  const after = await settle()
  const next = elements(after.page, (node) => node.props?.id === 'wl-account-select')[0]
  assert.ok(next, '换号之后账号行还在')
  assert.equal(
    mediaCalls().slice(before).every((call) => call.args.account === 'wxid_other'),
    true,
    `换号之后新发出的查询必须带新账号：${JSON.stringify(mediaCalls().slice(before).map((c) => c.args.account))}`,
  )
}
console.log('resources-page ok')
