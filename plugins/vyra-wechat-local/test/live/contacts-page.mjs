// 通讯录页的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车。
//
// 跑法：node plugins/vyra-wechat-local/test/live/contacts-page.mjs
//
// 为什么要有它：`npm run build:client` 只证明「打得出来」，`contacts.test.js` 只证明纯函数
// 算得对；「页面上真的有那六个胶囊、真的是那五个数、失败时真的说失败」只有渲染一遍才看得见。
//
// 这里只断言**桩能诚实证明**的东西：
//   1. 五类 + 全部六个筛选胶囊，条数来自侧车的 `counts`；
//   2. 群有已知人数时名字旁边有「N 人」，人数未知时**一个字都没有**（更不是「0 人」）；
//   3. 搜名字/备注/微信号/wxid 都能过滤；搜不到时说「没有匹配」，不是「没有联系人」；
//   4. `contacts.list` 失败显示 `FailureReport`（「微信没运行」），**不是**空通讯录；
//   5. 点一个人 → 明细面板出他的字段与**当前回复策略档位**；
//   6. 改档位 → 真的走设置页那条 `policy.save`，且把**其他人原样带回去**（整份覆盖）；
//   7. 「看聊天」「看朋友圈」发出的是两个跳转目标（页面切过去、目标留给那一页）。
//
// 渲染器与 `chat-page.mjs` 是同一套同步桩（React 由宿主提供）：每次渲染从游标 0 开始，
// 先主面板后当前页。遍历一律用 `walk`（会真的求值函数组件，对「组件放在哪一层」不敏感）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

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
//
// 两条路：Live 的 `/api/wechat-live/rpc`（会话/通讯录…）与设置页的 `/api/wechat-local/rpc`
// （`policy` / `policy.save`）。响应形状也不同：前者 `{ ok, data }` / `{ ok:false, error_code }`，
// 后者 `{ ok, data }` / `{ ok:false, error }`。

const answers = {}
const settingsAnswers = {}
const calls = []

globalThis.fetch = async (url, init) => {
  const href = String(url)
  if (href === '/api/wechat-live/media') return { ok: false, status: 404, json: async () => ({}) }
  const body = JSON.parse(init.body)
  const live = href === '/api/wechat-live/rpc'
  calls.push({ live, op: body.op, args: body.args ?? body })
  const table = live ? answers : settingsAnswers
  const answer = table[body.op]
  const failure = (err) => ({
    ok: true,
    json: async () => (live
      ? { ok: false, error_code: err.code ?? 'internal_error', detail: err.message, suggestion: err.suggestion }
      : { ok: false, error: String(err?.message ?? err) }),
  })
  if (answer === undefined) return failure(new Error(`测试没有安排 ${live ? 'Live' : '设置'} op ${body.op}`))
  try {
    const data = typeof answer === 'function' ? await answer(body.args ?? body) : answer
    return { ok: true, json: async () => ({ ok: true, data }) }
  } catch (err) {
    return failure(err)
  }
}

// `navigate.js` 里还没被目标页取走的跳转目标（模块与页面共享同一个作用域）。
await import('../../client.js')
const { applyPlugin, liveAppFrom } = await import('./chat-page-loader.mjs')

/**
 * 页间跳转的测试钩子，**取自插件对象**（`entry.js` 的 `navigation`）。
 *
 * 为什么不用 `import('src/live/navigate.js')`：那是源码里的另一份模块实例，页面用的是打包进
 * 产物里的那一份——两份各自的模块变量，`peek` 永远看不到页面留下的目标。
 */
const navigation = globalThis.__plugin.navigation
assert.ok(navigation && typeof navigation.peek === 'function', '插件对象上要挂着跳转测试钩子')

// ---- 树工具 -------------------------------------------------------------------------

/** 会真的求值函数组件再往下走；同一个元素对象只求值一次。 */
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

/** 整页文字（含深层组件）。 */
const textOf = (tree) => walk(tree, () => true).flatMap((node) => texts(node.children ?? [])).join('\n')

const byClass = (tree, name) => walk(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))
const byData = (tree, key, value) => walk(tree, (node) => node.props?.[key] === value)

// ---- 夹具 ---------------------------------------------------------------------------

const ACCOUNTS = { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }] }

function contact(overrides = {}) {
  return {
    talker: 'wxid_a',
    name: '阿明',
    remark: '',
    alias: '',
    type: 'friend',
    isFriend: true,
    deleted: false,
    basis: 'local_type=1',
    memberCount: null,
    memberCountKnown: null,
    ...overrides,
  }
}

const CONTACTS = [
  contact({ talker: 'wxid_aming', name: '阿明', alias: 'aming_wx', type: 'friend' }),
  contact({ talker: 'wxid_bob', name: 'Bob', remark: '同事', type: 'friend' }),
  // 群：人数已知
  contact({ talker: 'room_known@chatroom', name: '项目群', type: 'group', isFriend: false, memberCount: 12, memberCountKnown: true }),
  // 群：侧车数不出来（0 + Known:false）—— 页面上必须**什么都不显示**
  contact({ talker: 'room_unknown@chatroom', name: '老群', type: 'group', isFriend: false, memberCount: 0, memberCountKnown: false }),
  contact({ talker: 'gh_abc', name: '某个公众号', type: 'official', isFriend: false }),
  contact({ talker: 'wxid_former', name: '老同学', type: 'former_friend', isFriend: false }),
  contact({ talker: 'wxid_blocked', name: '拉黑的人', type: 'blocked', isFriend: false }),
]

/** 侧车 `live_contacts` 的形状（`data.js` 归一前）。 */
function contactsPayload(rows = CONTACTS) {
  const counts = { friend: 0, group: 0, official: 0, former_friend: 0, blocked: 0 }
  for (const row of rows) counts[row.type] += 1
  return {
    ok: true,
    account: 'wxid_me',
    self: { talker: 'wxid_me', name: '我' },
    contacts: rows,
    counts,
    total: rows.length,
    offset: 0,
    limit: 0,
  }
}

/** 设置页那份策略（`autoreply_rules` 的 `get`）：整份覆盖的写入对象。 */
function policyPayload(peers = []) {
  return {
    rules: {
      version: 2,
      enabled: true,
      mode: 'draft',
      private: true,
      reply_self: true,
      groups: 'at_me',
      default_mode: 'notify',
      peers: [
        { id: 'filehelper', label: '文件传输助手', mode: 'auto', trigger: 'all', keywords: [], cooldown_seconds: 60 },
        { id: 'wxid_me', label: '我自己', mode: 'auto', trigger: 'all', keywords: [], cooldown_seconds: 60 },
        ...peers,
      ],
    },
  }
}

// ---- 渲染 ---------------------------------------------------------------------------

/**
 * `policy.save` 的假回应：把收到的 `rules` **原样**存下来再读回整份策略。
 *
 * 走一遍 `JSON.parse(JSON.stringify(...))` 是为了和真 Host 一样**不共享对象**：
 * 直接返回调用方传进来的那个对象，页面拿到的"保存后的策略"就和它本地那份是同一个引用，
 * 于是"保存后重新显示当前档位"这一段在测试里永远是旧的——而真实现会重新读回一份新的。
 */
let savedRules = null
const echoSave = (args) => {
  // 记住这一次写进去的整份策略：下一次 `policy` 读回来就是它（模拟 `rules.json` 落盘）。
  savedRules = JSON.parse(JSON.stringify(args.rules))
  return { rules: savedRules }
}
const savedPolicy = () => ({ rules: savedRules })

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
  for (const key of Object.keys(settingsAnswers)) delete settingsAnswers[key]
  calls.length = 0
}

/**
 * 一个用例：安排答案 → 点顶栏「通讯录」→ 等加载完。
 * 返回 `{ shell, page }`：`page` 是通讯录页这一次渲染的树。
 */
async function showContacts(setup = {}) {
  reset()
  // 上一个用例可能留下没被取走的跳转目标：每个用例从"干净的一页"开始。
  navigation.peek()
  Object.assign(answers, { accounts: ACCOUNTS, 'contacts.list': contactsPayload() })
  Object.assign(settingsAnswers, { policy: policyPayload() })
  Object.assign(answers, setup.live ?? {})
  Object.assign(settingsAnswers, setup.settings ?? {})
  answers['ui.get'] = { page: 'contacts' }
  panel = liveAppFrom(applyPlugin())
  await settle()
  const tab = walk(renderOnce().shell, (node) => node.props?.['data-page'] === 'contacts')[0]
  assert.ok(tab, '顶栏里必须有「通讯录」这一项')
  tab.props.onClick()
  renderOnce()
  const result = await settle()
  const label = walk(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(label?.props?.['aria-label'], '通讯录', '点「通讯录」之后主面板必须停在通讯录页')
  assert.ok(result.page, '通讯录页必须能渲染出树')
  return result
}

/** 点某一行（`data-talker`）里的那个按钮（行尾控件是并列的兄弟，不算）。 */
function clickRow(tree, talker) {
  const row = walk(tree, (node) => node.props?.['data-talker'] === talker)[0]
  assert.ok(row, `名单里要有 ${talker} 这一行`)
  const hit = row.children.find((child) => child && child.type === 'button')
  assert.ok(hit && typeof hit.props.onClick === 'function', `${talker} 这一行要能点`)
  hit.props.onClick()
}

const chipCount = (tree, filter) => {
  const chip = byData(tree, 'data-filter', filter)[0]
  assert.ok(chip, `要有 ${filter} 这个筛选胶囊`)
  return texts(chip).join('|')
}

// ---- 用例 ---------------------------------------------------------------------------

// 1) 六个筛选胶囊 + 侧车给的条数；点位面都画出来了（含未知人数的群只有一个名字）。
{
  const { page } = await showContacts()
  const all = textOf(page)
  for (const type of ['friend', 'group', 'official', 'former_friend', 'blocked']) {
    assert.ok(byData(page, 'data-filter', type).length === 1, `缺 ${type} 的筛选胶囊`)
  }
  assert.equal(chipCount(page, 'all'), '全部|7', '「全部」是手上这批的条数')
  assert.equal(chipCount(page, 'friend'), '好友|2')
  assert.equal(chipCount(page, 'group'), '群聊|2')
  assert.equal(chipCount(page, 'official'), '公众号|1')
  assert.equal(chipCount(page, 'former_friend'), '曾经的好友|1')
  assert.equal(chipCount(page, 'blocked'), '黑名单|1')
  assert.ok(calls.some((c) => c.op === 'contacts.list' && c.args.account === 'wxid_me'), '要用当前账号读通讯录')
  assert.ok(all.includes('阿明') && all.includes('项目群'), `人都要列出来：${all}`)
  // 字母分组：# 永远最后；拉丁名字在 A–Z 里。阿明/项目群/老同学都是中文 → #。
  const letters = walk(page, (node) => node.props?.['data-letter'] !== undefined).map((node) => node.props['data-letter'])
  assert.ok(letters.includes('B'), `Bob 应当分在 B 组：${letters.join(',')}`)
  assert.equal(letters.at(-1), '#', `# 组永远最后：${letters.join(',')}`)
}

// 2) 群人数：已知 →「12 人」；未知 → **一个字都没有**（尤其不是「0 人」）。
{
  const { page } = await showContacts()
  const known = byData(page, 'data-talker', 'room_known@chatroom')[0]
  const unknown = byData(page, 'data-talker', 'room_unknown@chatroom')[0]
  assert.ok(known && unknown, '两个群的行都要在')
  assert.match(textOf(known), /12 人/, `已知人数的群要显示「12 人」：${textOf(known)}`)
  assert.doesNotMatch(textOf(unknown), /0 人/, `未知人数**不许**显示「0 人」：${textOf(unknown)}`)
  assert.doesNotMatch(textOf(unknown), /人/, `未知人数时一个字都不提：${textOf(unknown)}`)
  assert.equal(unknown.children.some((child) => child && String(child.props?.className ?? '').includes('wl-contact-members')), false, '没有人数徽标')
}

// 3) 搜索：名字 / 备注 / 微信号 / wxid 都能搜到；搜不到说「没有匹配」，不是「没有联系人」。
{
  const { page: first } = await showContacts()
  const input = walk(first, (node) => node.props?.['aria-label'] === '搜索联系人')[0]
  assert.ok(input, '要有搜索框')
  const search = async (term) => {
    input.props.onChange({ target: { value: term } })
    const { page } = await settle()
    const box = walk(page, (node) => node.props?.['aria-label'] === '搜索联系人')[0]
    return { page, box }
  }

  let { page } = await search('aming_wx')
  assert.ok(textOf(page).includes('阿明'), `按微信号要搜得到：${textOf(page)}`)
  assert.ok(!textOf(page).includes('Bob'), '别的人也还在就说明没过滤')

  ;({ page } = await search('同事'))
  assert.ok(textOf(page).includes('Bob'), `按备注要搜得到：${textOf(page)}`)
  assert.ok(!textOf(page).includes('阿明'))

  ;({ page } = await search('ROOM_KNOWN'))
  assert.ok(textOf(page).includes('项目群'), '按 wxid 不区分大小写')

  ;({ page } = await search('查无此人'))
  const all = textOf(page)
  assert.ok(all.includes('没有匹配'), `搜不到要说「没有匹配」：${all}`)
  assert.ok(!all.includes('没有联系人'), '搜不到不是「没有联系人」')
}

// 4) 通讯录读失败：显示「微信没运行」，**不是**空通讯录。
{
  const { page } = await showContacts({
    live: {
      'contacts.list': () => {
        throw Object.assign(new Error('ERROR: EnvError: 环境前置检查未通过：微信未运行'), { code: 'env_not_ready' })
      },
    },
  })
  const all = textOf(page)
  assert.ok(all.includes('微信没运行'), `失败要显示「微信没运行」：${all}`)
  assert.ok(!all.includes('没有联系人'), '失败不能伪装成空通讯录')
  const report = byClass(page, 'wl-report')[0]
  assert.ok(report, '失败用统一的 FailureReport')
  assert.equal(report.props['data-tone'], 'env', '环境问题与其它错分开')
  assert.ok(byClass(page, 'wl-button').some((node) => texts(node).join('') === '重试'), '失败要能重试')
}

// 5) 点一个人 → 明细面板：字段 + 当前档位（来自设置页那条 `policy`）。
{
  const { page } = await showContacts({
    settings: {
      // 阿明的会话标识与通讯录一致（`wxid_aming`）：档位是按 `talker` 查的。
      policy: policyPayload([{ id: 'wxid_aming', label: '阿明', mode: 'draft', trigger: 'all', keywords: [], cooldown_seconds: null }]),
    },
  })
  const policyCall = calls.find((c) => !c.live && c.op === 'policy')
  assert.ok(policyCall, '要读回复策略（设置页那条 RPC）')
  assert.equal(policyCall.args.account, 'wxid_me')

  clickRow(page, 'wxid_aming')
  const next = await settle()
  const detail = byClass(next.page, 'wl-contact-detail')[0]
  assert.ok(detail, '点一个人要出明细面板')
  const all = textOf(detail)
  for (const needle of ['阿明', 'aming_wx', 'wxid_aming', '好友', '归类依据', '回复策略']) {
    assert.ok(all.includes(needle), `明细面板缺「${needle}」：${all}`)
  }
  const current = byData(detail, 'data-policy', 'draft')[0]
  assert.ok(current, `当前档位应当是「起草给我确认」（data-policy=draft）：${all}`)
  assert.equal(texts(current).join(''), '起草给我确认')
  const pressed = walk(detail, (node) => node.props?.['data-mode'] === 'draft')[0]
  assert.equal(pressed?.props?.['aria-pressed'], 'true', '当前那一档要按下去')
}

// 6) 改档位：走 `policy.save`，**整份覆盖**，其他人原样带回去。
{
  const { page } = await showContacts({
    settings: {
      policy: policyPayload([
        { id: 'wxid_aming', label: '阿明', mode: 'draft', trigger: 'all', keywords: ['报错'], cooldown_seconds: 30 },
      ]),
      'policy.save': echoSave,
    },
  })
  clickRow(page, 'wxid_aming')
  let next = await settle()
  const auto = walk(next.page, (node) => node.props?.['data-mode'] === 'auto')[0]
  assert.ok(auto, '明细面板要有「直接代回」这一档')
  auto.props.onClick()
  next = await settle()

  const saved = calls.find((c) => !c.live && c.op === 'policy.save')
  assert.ok(saved, `改档位要真的保存：${calls.map((c) => c.op).join(', ')}`)
  assert.equal(saved.args.account, 'wxid_me')
  const peers = saved.args.rules.peers
  const byId = (id) => peers.find((peer) => peer.id === id)
  assert.equal(byId('wxid_aming').mode, 'auto', '阿明改成直接代回')
  assert.equal(byId('wxid_aming').keywords.length, 1, '他自己的其它设置（关键字）原样带回去')
  assert.equal(byId('filehelper').mode, 'auto', '文件传输助手原样带回去')
  assert.equal(byId('wxid_me').mode, 'auto', '我自己原样带回去')

  // 保存回来后，面板上的「当前」就是新的那一档（不重新读策略）。
  void next
  // 见用例 7 的说明：本地状态那一步渲染冒烟证不了，用「重载后读回来」证。
}

// 6b) 保存之后**重载**（换号时重读策略）：读回来的就是新的那一档。
//
// 为什么绕一圈：渲染冒烟的桩每次 renderOnce 都把 hook 游标归零、组件重新求值，
// 页面里那次 setState（或 ref 写入）到不了"下一次渲染"——桩证不了"本地状态立刻更新"，
// 而真 React 里这毫无悬念。真正值得钉的是**写进去了**：换号 → 重读策略 → 阿明仍是「直接代回」。
{
  const before = savedRules
  assert.ok(before, '先前的保存要留下整份策略')
  assert.equal(before.peers.find((peer) => peer.id === 'wxid_aming').mode, 'auto')
  const { page } = await showContacts({
    settings: { policy: () => savedPolicy() },
    live: { accounts: { active: 'wxid_me', accounts: [{ wxid: 'wxid_me', running: true }, { wxid: 'wxid_other', running: false }] } },
  })
  const select = walk(page, (node) => node.props?.id === 'wl-account-select')[0]
  assert.ok(select, '多开时账号行要有下拉框（换一次号就会重读策略）')
  select.props.onChange({ target: { value: 'wxid_other' } })
  const next = await settle()
  clickRow(next.page, 'wxid_aming')
  const after = await settle()
  const current = byData(after.page, 'data-policy', 'auto')[0]
  assert.ok(current, `重读策略后阿明还是「直接代回」：${textOf(after.page).slice(0, 300)}`)
}

// 7) 不在名单里的人被设成一档 → 插入一行；再选「不在名单里」→ 删掉。
{
  const { page } = await showContacts({ settings: { 'policy.save': echoSave } })
  clickRow(page, 'wxid_bob')
  let next = await settle()
  const notify = walk(next.page, (node) => node.props?.['data-mode'] === 'notify')[0]
  notify.props.onClick()
  next = await settle()
  let saved = calls.filter((c) => !c.live && c.op === 'policy.save').at(-1)
  const inserted = saved.args.rules.peers.find((peer) => peer.id === 'wxid_bob')
  assert.ok(inserted, '名单外的人设一档要插进名单')
  assert.equal(inserted.mode, 'notify')

  const unlisted = walk(next.page, (node) => node.props?.['data-mode'] === 'unlisted')[0]
  assert.ok(unlisted, '「不在名单里」要是一个可点的处置')
  unlisted.props.onClick()
  next = await settle()
  saved = calls.filter((c) => !c.live && c.op === 'policy.save').at(-1)
  assert.equal(saved.args.rules.peers.some((peer) => peer.id === 'wxid_bob'), false, '「不在名单里」= 从名单删掉')
}

// 8) 读策略失败：说「读不到回复策略」，**不**把档位显示成「没配过」。
{
  const { page } = await showContacts({
    settings: {
      policy: () => {
        throw new Error('侧车没在运行')
      },
    },
  })
  clickRow(page, 'wxid_aming')
  const next = await settle()
  const all = textOf(next.page)
  assert.ok(all.includes('读不到回复策略'), `策略读失败要照实说：${all}`)
  assert.ok(!all.includes('没配过'), '读不到 ≠ 没配过')
  assert.match(all, /侧车没在运行/, '原始原因要露出来')
}

// 9) 两个跳转：点下去真的调了切页、真的把目标留给了那一页。
//
// 为什么不断言「当前页变成聊天」：渲染冒烟的桩在**页面里的**点击之后无法推进外壳的 `active`
// ——槽位按每次渲染的求值顺序编号，外壳与页面共用一根游标；点顶栏那一刻之所以能切，是因为
// 那次渲染自己重跑了一遍外壳。这是桩的限制，不是页面的：真 React 里 `setActive` 触发一次
// 重渲染就切过去了，「从通讯录点进来」与「点顶栏进来」走的是同一个 `select`。
//
// 所以拆成两半钉，合起来就是整条路：
//   a. 页面这边：点按钮 → 切页函数被调用、参数是目标页；目标（会话 / 作者）留给了那一页（这里）；
//   b. 目标页那边：`chat-page.mjs` 的用例 12——聊天页挂载时取走 `chat` 目标并打开那个会话。
// 「真的切过去了」这一段要真机验收（或真 DOM 端到端）。
{
  const { page } = await showContacts()
  clickRow(page, 'wxid_aming')
  const next = await settle()

  const openChat = walk(next.page, (node) => node.props?.['data-action'] === 'open-chat')[0]
  assert.ok(openChat, '明细面板里要有「看聊天」')
  openChat.props.onClick()
  const chatTarget = navigation.peek()
  assert.ok(chatTarget, '「看聊天」要留下一个目标给目标页')
  assert.equal(chatTarget.page, 'chat', '目标页是聊天')
  assert.equal(chatTarget.talker, 'wxid_aming', '目标里是这个人的会话标识')
  assert.equal(chatTarget.name, '阿明', '名字也带上（聊天页标题要用）')
}

{
  const { page } = await showContacts()
  clickRow(page, 'room_known@chatroom')
  const next = await settle()
  const openSns = walk(next.page, (node) => node.props?.['data-action'] === 'open-sns')[0]
  assert.ok(openSns, '明细面板里要有「看朋友圈」')
  openSns.props.onClick()
  const target = navigation.peek()
  assert.ok(target, '「看朋友圈」要留下一个目标给朋友圈页（那一页还没实现，挂载时自己取）')
  assert.equal(target.page, 'sns', '目标页是朋友圈')
  assert.equal(target.author, 'room_known@chatroom', '作者是这个人（朋友圈页按作者筛选）')
}

// 10) 样式与产物：新类名都有样式、没有字面色值；产物里真有这一页。
{
  const css = styleTags[styleTags.length - 1].textContent
  const source = readFileSync(new URL('../../src/live/pages/contacts/index.js', import.meta.url), 'utf8')
  const used = [...source.matchAll(/className:\s*'([^']+)'/g)].flatMap((match) => match[1].split(/\s+/))
  const missing = used.filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')

  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['wl-contacts-chips', 'wl-contact-detail', 'wl-chip-count', '看聊天', '看朋友圈', '不在名单里']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('contacts-page ok')
