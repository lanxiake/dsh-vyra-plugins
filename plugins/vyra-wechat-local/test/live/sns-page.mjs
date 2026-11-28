// 朋友圈页的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车、不读磁盘。
//
// 跑法：node plugins/vyra-wechat-local/test/live/sns-page.mjs
//
// 为什么要有它：`build:client` 只证明「打得出来」，`sns.test.js` 只证明纯函数算得对；
// 「四种空态在页面上真的长得不一样」「`skipped > 0` 真的画出那句『N 条无法解析』」
// 「换好友 / 时间范围真的按新的条件重查」「九宫格真的按 1/2/3/4/9 排版」
// 「媒体没缓存时不画破图」只有渲染一遍才看得见。
//
// ⚠️ 桩的能力边界（如实说，别拿它当页面证据）：
//   - 全局 hook 游标、**没有 DOM、没有 ref**：滚动（「滚到底自动加载更多」）、
//     `<img>` 真正的解码，这里都证不了；
//   - 桩**不保存挂载之后的状态写入**（见 `src/live/state.js` 文件头）：`useEffect` 里
//     `setState` 的值到不了下一轮渲染。所以「点『加载更多』之后再画一页」这里证不了——
//     能证的是**点它真的按 `offset` 发出了一次 `sns.timeline`**；
//   - `useState` 按**调用顺序**编号，而筛选条的胶囊数会随名单变化：点完一个胶囊再渲染一次，
//     槽位就会错位。所以「点好友 → 重渲染」这条路只验到「它真的发出了那次查询」，
//     之后页面长什么样交给真机。
//   - 页面自己的组件（`FriendFilter` / `KeywordBox` / `Footer`）与卡片里的九宫格都是嵌套的
//     函数组件，`elements()` 会展开它们；`byClass()` 只看本层，所以查嵌套件一律用 `elements()`。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// ---- React 桩（与 `resources-page.mjs` / `contacts-page.mjs` 同一套）-------------------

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
  // 把**同一个对象**挂成 `default`：`src/live/react.js` 写的是 `import React from 'react'`，
  // 产物里于是取 `require('react').default`——没有这一行，页面拿到的 hooks 是 `undefined`
  // （`resources-page.mjs` 也是这么给的，漏掉就是「所有 state 写入都悄悄失效」）。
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

// ---- 树工具（与 `resources-page.mjs` 同一套）---------------------------------------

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

/** 子树里**任何**元素上的某个属性等于 `value`（嵌套组件照常展开）。 */
function deepData(node, key, value) {
  if (node === null || node === undefined || node === false) return false
  if (Array.isArray(node)) return node.some((child) => deepData(child, key, value))
  if (typeof node !== 'object') return false
  if (node.props?.[key] === value) return true
  return (node.children ?? []).some((child) => deepData(child, key, value))
}

/** 某一类元素（`withClass`）里有没有哪一块带着 `props[key] === value`。 */
const hasIn = (nodes, key, value) => nodes.some((node) => deepData(node, key, value))

const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => elements(tree, (node) => node.props?.[key] === value)
const textOf = (tree) => texts(tree).join('\n')

/** 类名里含某一段的元素（九宫格的类在 `MediaGrid` 里，要展开嵌套件）。 */
const withClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }
/** 侧车 `live_sns_timeline.posts[]` 的一条。 */
function post(overrides = {}) {
  return {
    id: '13600000000000000001',
    tid: '41',
    username: 'wxid_friend_a',
    name: '小王',
    time: 1_768_478_400,
    text: '今天天气不错',
    type: 1,
    media: [],
    likes: ['小李'],
    comments: [{ id: '9001', username: 'wxid_b', nickname: '小李', content: '好看！' }],
    location: null,
    ...overrides,
  }
}

/** 一张「未缓存」的媒体项（`vyra_sns.judge_media` 这一版的产出）。 */
function mediaItem(index = 0, extra = {}) {
  return {
    url: `http://mmsns.qpic.cn/mmsns/${index}.jpg`,
    thumb: `http://mmsns.qpic.cn/mmsns/${index}_t.jpg`,
    md5: String(index).repeat(32).slice(0, 32),
    kind: 'image',
    cached: false,
    ...extra,
  }
}

/** 侧车 `live_sns_timeline` 的整份返回。 */
function payload(overrides = {}) {
  const posts = overrides.posts ?? [post()]
  return {
    ok: true,
    account: 'wxid_me',
    posts,
    total: posts.length,
    offset: 0,
    limit: 20,
    hasMore: false,
    skipped: 0,
    ...overrides,
  }
}

const PEOPLE = {
  ok: true,
  account: 'wxid_me',
  usernames: [
    { username: 'wxid_friend_a', name: '小王', posts: 12 },
  ],
}
// ---- 渲染 ---------------------------------------------------------------------------

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let panel = null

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
}

/** 一个用例：安排答案 → 点顶栏「朋友圈」→ 等加载完。 */
async function showSns(setup = {}) {
  reset()
  Object.assign(answers, {
    accounts: ACCOUNTS,
    'sns.timeline': payload(),
    'sns.usernames': PEOPLE,
  })
  Object.assign(answers, setup.live ?? {})
  answers['ui.get'] = { page: 'sns' }
  panel = liveAppFrom(applyPlugin())
  await settle()
  const tab = byData(renderOnce().shell, 'data-page', 'sns')[0]
  assert.ok(tab, '顶栏里必须有「朋友圈」这一项')
  tab.props.onClick()
  renderOnce()
  const result = await settle()
  const label = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(label?.props?.['aria-label'], '朋友圈', '点「朋友圈」之后主面板必须停在这一页')
  assert.ok(result.page, '朋友圈页必须能渲染出树')
  return result
}

const timelineCalls = () => calls.filter((call) => call.live && call.op === 'sns.timeline')

/** 好友筛选里**可点**的那几格（胶囊里还有一个纯展示的 span 也带 `data-username`）。 */
const chipsOf = (page, username) => elements(page, (node) => node.props?.['data-username'] === username
  && typeof node.props?.onClick === 'function')

// ---- 用例 ---------------------------------------------------------------------------

// 1) 默认「今天」：按今天的 00:00:00 – 23:59:59（上海）去查，不是全时间窗。
{
  const { page } = await showSns()
  const all = timelineCalls()
  assert.ok(all.length >= 1, '进页面就要查一次')
  const shapes = new Set(all.map((call) => JSON.stringify(call.args)))
  assert.equal(shapes.size, 1, `每次查的都是同一组条件：${[...shapes].join(' | ')}`)
  const first = all[0].args
  assert.equal(first.account, 'wxid_me')
  const { resolveRange } = await import('../../lib/live/time-range.js')
  const today = resolveRange('today', {})
  assert.equal(first.since, today.start, 'since 是今天 00:00:00 那一秒')
  assert.equal(first.until, today.end, 'until 是今天 23:59:59 那一秒（闭区间）')
  assert.equal('usernames' in first, false, '不选好友时请求里不带 usernames（侧车按「全部」）')
  assert.equal('keyword' in first, false, '没输关键词时不带 keyword')
  assert.equal(first.limit, 20, '一页 20 条')

  assert.equal(byData(page, 'data-preset', 'today')[0].props['aria-pressed'], 'true', '默认选中「今天」')
  for (const key of ['today', '7d', '30d', 'custom']) {
    assert.ok(byData(page, 'data-preset', key)[0], `缺「${key}」这一档（时间范围是共用件）`)
  }
  // 好友筛选：全部 + 发布者那一格，默认「全部」。
  const chips = chipsOf(page, '')
  const friend = chipsOf(page, 'wxid_friend_a')

  assert.equal(chips.length, 1, '有「全部」')
  assert.equal(chips[0].props['aria-pressed'], 'true')
  assert.equal(friend.length, 1, '名单里的发布者各有一格')
  assert.match(textOf(friend[0]), /小王/u)
  // 时间线：一条帖子一张卡。
  const cards = elements(page, (node) => node.props?.['data-tid'] !== undefined)
  assert.equal(cards.length, 1, `应当画出 1 条：${textOf(page)}`)
  assert.ok(textOf(cards[0]).includes('小王'))
  assert.ok(textOf(cards[0]).includes('今天天气不错'))
  assert.match(textOf(page), /已显示 1 条 · 到底了/u)
  assert.ok(!textOf(page).includes('无法解析'), '一条都没坏时不画那句')
}

// 2) 一条帖子的八块：头像 / 昵称 / 时间 / 正文 / 九宫格 / 位置 / 赞 / 评论。
{
  const { page } = await showSns({
    live: {
      'sns.timeline': payload({
        posts: [post({
          text: '西湖边走走',
          media: [mediaItem(0), mediaItem(1), mediaItem(2)],
          location: { poiName: '西湖', poiAddress: '浙江省杭州市西湖区', latitude: 30.2461, longitude: 120.1466 },
          likes: ['小李', '小周'],
          comments: [
            { id: '1', username: 'wxid_b', nickname: '小李', content: '好看！' },
            { id: '2', username: 'wxid_c', nickname: '小周', content: '在哪儿？' },
          ],
        })],
      }),
    },
  })
  const card = elements(page, (node) => node.props?.['data-tid'] !== undefined)[0]
  assert.equal(withClass(card, 'wl-avatar').length, 1, '有头像（共用件 `Avatar`）')
  assert.match(textOf(withClass(card, 'wl-sns-name')[0]), /小王/u, '昵称')
  assert.equal(withClass(card, 'wl-sns-time').length, 1, '时间')
  assert.match(textOf(card), /西湖边走走/u, '正文')
  assert.match(textOf(card), /西湖\n/u, '位置（地点名）')
  assert.match(textOf(card), /浙江省杭州市西湖区/u, '位置（地址）')
  assert.match(textOf(card), /小李、小周/u, '点赞名单')
  const comments = withClass(card, 'wl-sns-comment')
  assert.equal(comments.length, 2, '两条评论')
  assert.match(textOf(comments[0]), /小李：/u)
  assert.match(textOf(comments[0]), /好看！/u)
  // 九宫格：3 张 → 3 列，每块都是「未缓存」占位，**不是破图**。
  const grid = withClass(card, 'wl-grid')[0]
  assert.ok(grid, '有九宫格')
  assert.equal(grid.props['data-layout'], '3')
  assert.equal(grid.props['data-columns'], '3')
  const tiles = withClass(card, 'wl-grid-tile')
  assert.equal(tiles.length, 3, '三块砖')
  assert.equal(elements(card, (node) => node.type === 'img').length, 0, '没缓存时**不许**画 <img>（破图）')
  assert.equal(withClass(card, 'wl-grid-placeholder').length, 3, '每块都是占位砖')
  for (const tile of tiles) assert.equal(tile.props['data-media-state'], 'placeholder')
  assert.match(textOf(card), /未缓存/u)
  assert.match(textOf(card), /不保存在本机/u, '要解释一句为什么看不到')
}

// 3) 九宫格的 1 / 2 / 3 / 4 / 9 版式（列数只由 `gridColumns()` 算，这里对同一份数字）。
{
  const cases = [
    { n: 1, layout: '1', columns: '1' },
    { n: 2, layout: '2', columns: '2' },
    { n: 3, layout: '3', columns: '3' },
    { n: 4, layout: '4', columns: '2' },
    { n: 9, layout: 'many', columns: '3' },
  ]
  for (const one of cases) {
    const media = Array.from({ length: one.n }, (_, i) => mediaItem(i))
    const { page } = await showSns({
      live: { 'sns.timeline': payload({ posts: [post({ media })] }) },
    })
    const grid = withClass(page, 'wl-grid')[0]
    assert.equal(grid.props['data-layout'], one.layout, `${one.n} 张的版式`)
    assert.equal(grid.props['data-columns'], one.columns, `${one.n} 张的列数`)
    assert.equal(withClass(page, 'wl-grid-tile').length, one.n, `${one.n} 张要画这么多块砖`)
  }
}

// 4) 视频帖：带播放符与「视频」角标，且**不预载视频字节**。
{
  const { page } = await showSns({
    live: {
      'sns.timeline': payload({
        posts: [post({ type: 15, text: '短一点', media: [mediaItem(0, { kind: 'video' })] })],
      }),
    },
  })
  const card = elements(page, (node) => node.props?.['data-tid'] !== undefined)[0]
  assert.equal(card.props['data-type'], '15')
  assert.equal(withClass(card, 'wl-grid-play').length, 1, '视频要有播放符')
  assert.equal(textOf(withClass(card, 'wl-grid-kind')[0]), '视频')
  assert.equal(elements(card, (node) => node.type === 'video').length, 0, '不预载视频字节')
  assert.match(textOf(withClass(card, 'wl-sns-kind')[0]), /视频/u, '帖子上有「视频」这一档')
}

// 5) 「N 条无法解析」：`skipped > 0` 才画，数字对得上。
{
  const { page } = await showSns({
    live: { 'sns.timeline': payload({ skipped: 4 }) },
  })
  const note = byClass(page, 'wl-res-skipped')[0]
  assert.ok(note, '要说明有多少条解析不了')
  assert.equal(note.props['data-skipped'], '4')
  assert.match(textOf(note), /4 条/u)
  assert.match(textOf(note), /无法解析/u)
  assert.ok(!textOf(page).includes('没有朋友圈'), '有几条读不懂时更不可以说「没有朋友圈」')
}

// 6) 换好友：点一个发布者 → 按 `usernames` 重查（整份重查，不是往后追加）。
{
  const { page } = await showSns()
  const before = new Set(timelineCalls().map((call) => JSON.stringify(call.args)))
  const chip = chipsOf(page, 'wxid_friend_a')[0]
  assert.ok(chip, '好友筛选里要有可点的那一格')
  chip.props.onClick()
  await settle()
  const added = timelineCalls()
    .map((call) => call.args)
    .filter((args) => !before.has(JSON.stringify(args)))
    .filter((args) => Array.isArray(args.usernames) && args.usernames.includes('wxid_friend_a'))
  assert.ok(added.length > 0, `点好友之后要带 usernames 查：${JSON.stringify(timelineCalls().map((c) => c.args.usernames))}`)
  assert.equal(added[0].since, timelineCalls()[0].args.since, '换好友不该改时间范围')
  assert.ok(!('offset' in added[0]), '换好友必须从第一页重新查（在旧结果上追加会得到混合列表）')
}

// 7) 关键词：页面上真的能输入、能触发（输入 → 重查这条路在真机验收，见文件头）。
{
  const { page } = await showSns()
  const box = withClass(page, 'wl-sns-keyword')[0]
  assert.ok(box, '有关键词框')
  const input = elements(box, (node) => node.props?.type === 'search')[0]
  assert.ok(input, '有关键词输入框')
  assert.equal(typeof input.props.onChange, 'function', '输入要能改')
  const button = byData(page, 'data-action', 'search')[0]
  assert.ok(button, '有一个「找」按钮')
  assert.equal(input.props.value, '', '一开始没有关键词')
  // 首屏查询不带 keyword / offset（关键词一变就是一次新的第一页查询）。
  assert.ok(timelineCalls().every((call) => !('keyword' in call.args) && !('offset' in call.args)))
}

// 8) 时间范围：点「近 7 天」按新的 since/until 重查（共用件 `TimeRangePicker`）。
{
  const { page } = await showSns()
  byData(page, 'data-preset', '7d')[0].props.onClick()
  await settle()
  const { resolveRange } = await import('../../lib/live/time-range.js')
  const week = resolveRange('7d', {})
  const hit = timelineCalls().filter((call) => call.args.since === week.start)
  assert.ok(hit.length > 0, '点「近 7 天」之后要按近 7 天的边界查')
  assert.equal(hit[0].args.until, week.end)
}

// 9) 「加载更多」：`hasMore` 时画按钮，点它按 `offset = 已取条数` 再取一页；到底了不画按钮。
{
  const { page } = await showSns({
    live: { 'sns.timeline': payload({ posts: [post(), post({ tid: '42', time: 1_768_478_399 })], hasMore: true, total: 57 }) },
  })
  const more = byData(page, 'data-action', 'load-more')[0]
  assert.ok(more, '还有更多时要画「加载更多」')
  assert.match(textOf(page), /已显示 2 条 · 还有更多/u)
  assert.ok(!/共 57 条/u.test(textOf(page)), '还没翻完时不报总数')
  more.props.onClick()
  await settle()
  const paged = timelineCalls().filter((call) => call.args.offset === 2)
  assert.ok(paged.length > 0, `点「加载更多」要按 offset 取下一页：${JSON.stringify(timelineCalls().map((c) => c.args.offset))}`)
  assert.equal(paged[0].args.limit, 20)
  assert.equal(paged[0].args.since, timelineCalls()[0].args.since, '翻页不该改时间范围')

  // 已经到底：不画按钮，画一句「没有更早的朋友圈了」。
  const { page: done } = await showSns()
  assert.equal(byData(done, 'data-action', 'load-more').length, 0, '到底了不画按钮')
  assert.match(textOf(byClass(done, 'wl-sns-footer')[0]), /没有更早的朋友圈了/u)
}

// 10) **四种「空」长得不一样**，而且失败不许伪装成「没有朋友圈」。
{
  const fail = (code, detail) => () => {
    throw Object.assign(new Error(detail), { code })
  }
  // ① 微信没运行
  const env = await showSns({ live: { 'sns.timeline': fail('env_not_ready', '环境前置检查未通过：微信未运行') } })
  assert.equal(byClass(env.page, 'wl-res-empty')[0].props['data-reason'], 'env')
  assert.match(textOf(env.page), /微信没运行/u)
  // ② 朋友圈库打不开（与 ① 不同的说法与下一步）
  const db = await showSns({
    live: { 'sns.timeline': fail('db_error', '读取朋友圈数据库失败：OperationalError: unable to open database file') },
  })
  assert.equal(byClass(db.page, 'wl-res-empty')[0].props['data-reason'], 'db')
  assert.match(textOf(db.page), /朋友圈数据库打不开/u)
  assert.match(textOf(db.page), /打开一次朋友圈/u)
  assert.match(textOf(db.page), /unable to open database file/u, '原始原因要露出来')
  // ③ 真的没有
  const none = await showSns({ live: { 'sns.timeline': payload({ posts: [], total: 0 }) } })
  assert.equal(byClass(none.page, 'wl-res-empty')[0].props['data-reason'], 'no-posts')
  assert.match(textOf(none.page), /没有朋友圈/u)
  // ④ 真出错
  const error = await showSns({ live: { 'sns.timeline': fail('timeout', '侧车 15 秒没有回应') } })
  assert.equal(byClass(error.page, 'wl-report')[0].props['data-error-code'], 'timeout')
  assert.match(textOf(error.page), /侧车 15 秒没有回应/u, '原始原因要露出来')

  for (const result of [env, db, error]) {
    const block = byClass(result.page, 'wl-res-empty')[0] ?? result.page
    assert.ok(!/^没有朋友圈$/mu.test(textOf(block)), '失败不许伪装成「没有朋友圈」')
  }
  // 「没有朋友圈」这一句只出现在**真没有**的那一页。
  assert.match(textOf(byClass(none.page, 'wl-empty-text')[0]), /^没有朋友圈$/u)
  for (const result of [env, db, error]) {
    assert.ok(!textOf(result.page).includes('没有朋友圈'), '失败页面上不该出现「没有朋友圈」')
  }
}

// 11) 整库一条都解析不出来：说「读不懂」，不说「没有朋友圈」。
{
  const { page } = await showSns({
    live: { 'sns.timeline': payload({ posts: [], total: 0, skipped: 12 }) },
  })
  assert.ok(byClass(page, 'wl-report')[0], '应当是失败块（读不懂），不是空结果')
  assert.ok(!textOf(page).includes('没有朋友圈'), '读不懂不等于没有')
  assert.match(textOf(page), /12 条/u)
}

// 12) 好友名单读不到：照实说，不画一排空胶囊；时间线照常。
{
  const { page } = await showSns({
    live: {
      'sns.usernames': () => {
        throw Object.assign(new Error('读取朋友圈发布者失败'), { code: 'db_error' })
      },
    },
  })
  const people = withClass(page, 'wl-sns-people')[0]
  assert.equal(people.props['data-status'], 'error')
  assert.match(textOf(people), /读不到好友名单/u)
  // 不画空胶囊：一个「全部」都没有（错误态只给一句原因 + 重试）。
  assert.equal(elements(people, (node) => node.props?.['data-username'] !== undefined).length, 0, '不画空胶囊')
  assert.equal(elements(page, (node) => node.props?.['data-tid'] !== undefined).length, 1, '好友名单坏了不影响时间线')
}

// 13) 样式与产物：这一页渲染到的**每一份源码**里的类名都有样式，没有字面色值。
{
  void (await showSns())
  const css = styleTags[styleTags.length - 1].textContent
  const dirs = [
    new URL('../../src/live/pages/sns/', import.meta.url),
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
    'wl-sns', 'wl-sns-post', 'wl-sns-feed', 'wl-sns-people', 'wl-sns-keyword', 'wl-sns-footer',
    'wl-sns-comments', 'wl-sns-comment', 'wl-sns-likes', 'wl-sns-location', 'wl-sns-media-note',
    'wl-grid', 'wl-grid-tile', 'wl-grid-placeholder', 'wl-grid-play', 'wl-grid-kind',
  ]) {
    assert.match(css, new RegExp(`\\.${wanted}\\b`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')

  // 产物里的中文字符串被 esbuild 转义成 `\uXXXX`；把 `\uXXXX` 逐个还原再找
  // （只动这一种转义，别的反斜杠原样留着——用 JSON 解整份产物会被 CSS 里的转义噎住）。
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['wl-sns-post', 'wl-grid-placeholder', '未缓存', '无法解析', '加载更多', '没有朋友圈', '朋友圈数据库打不开']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('sns-page ok')
