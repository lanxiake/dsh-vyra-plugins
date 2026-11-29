// 通讯录页的渲染冒烟：**真的渲染一遍**，不启动 DSH、不碰侧车。
//
// 跑法：node plugins/vyra-wechat-local/test/live/contacts-page.mjs
//
// 为什么要有它：`npm run build:client` 只证明「打得出来」，`contacts.test.js` 只证明纯函数
// 算得对；「每行右边真的显示着回复策略档位」「通讯录读失败时不会一直转圈」只有渲染一遍才看得见。
//
// 这里只断言**桩能诚实证明**的东西（条数、文案、发出的 op、留下的目标），不假装能测到
// 滚动位置或 `position: sticky`（那要真 DOM）——后者在文件末尾明说。
import assert from 'node:assert/strict'

import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'
import { readFileSync, readdirSync } from 'node:fs'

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
    // `undefined` 也算「还没设过」——与真 React 一致，也与 `render-harness.mjs` 同一条
    // （那边有完整说明：只判 `in` 会让第一个 `useState()` 把这一格永久钉成 undefined，
    // 后面每一页开头的 hook 就整体错位一格）。
    if (!(index in internals.slots) || internals.slots[index] === undefined) {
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
// 两条路：Live 的 `/api/wechat-live/rpc` 与设置页的 `/api/wechat-local/rpc`（`policy`）。

const answers = {}
const settingsAnswers = {}
const calls = []

globalThis.fetch = async (url, init) => {
  const href = String(url)
  if (href === '/api/wechat-live/media') return { ok: false, status: 404, json: async () => ({}) }
  const body = JSON.parse(init.body)
  const live = href === '/api/wechat-live/rpc'
  calls.push({ live, op: body.op, args: body.args ?? body })
  // 真 Host 会把 `ui.set` 落盘、下次 `ui.get` 读回它。
  if (live && body.op === 'ui.set' && body.args?.page && answers['ui.get'] !== undefined) {
    answers['ui.get'] = { page: body.args.page }
  }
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

/** 页间跳转的测试钩子，取自插件对象（源码 import 拿到的是另一份模块实例）。 */
const navigation = globalThis.__plugin.navigation
assert.ok(navigation && typeof navigation.peek === 'function', '插件对象上要挂着跳转测试钩子')

// ---- 树工具 -------------------------------------------------------------------------

/**
 * 对**渲染出来的树**遍历。
 *
 * 注意它做了什么、没做什么：遇到函数组件时**当场调用一次**、把返回值接着遍历——
 * 也就是按真实的组件层次展开（`ConversationRow` 里面是 `ListRow` 里面才是那行 DOM）。
 * 这正是 `chat-page.mjs` 的 `elements` 的做法，`byClass` 用它就能对"用户看到的树"断言。
 *
 * 没做的是**整棵页面重渲染**：不会重新跑 `useState` / 整个页面的求值顺序，
 * 所以它看到的状态就是页面此刻的状态，不会被"另求值一遍"改掉。
 *
 * 这也说明了另一件事：桩里**不能**在这里断言"保存之后胶囊变成新档位"——
 * 页面把新策略写进 `latest`（挂载期的写入），本次渲染读到的是 `useState` 里那份旧的。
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

/** 设置页那份策略（`autoreply_rules` 的 `get`）。 */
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

/**
 * `policy.save` 的假回应：把收到的 `rules` **原样**存下来再读回整份策略。
 *
 * 走一遍 JSON 往返是为了和真 Host 一样**不共享对象**；`savedPolicy` 让后面的重读看到它。
 */
let savedRules = null
const echoSave = (args) => {
  savedRules = JSON.parse(JSON.stringify(args.rules))
  return { rules: savedRules }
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
  savedRules = null
  for (const key of Object.keys(answers)) delete answers[key]
  for (const key of Object.keys(settingsAnswers)) delete settingsAnswers[key]
  calls.length = 0
}

/** 一个用例：安排答案 → 点顶栏「通讯录」→ 等加载完。 */
async function showContacts(setup = {}) {
  reset()
  Object.assign(answers, { accounts: ACCOUNTS, 'contacts.list': contactsPayload() })
  Object.assign(settingsAnswers, { policy: policyPayload(), 'policy.save': echoSave })
  Object.assign(answers, setup.live ?? {})
  Object.assign(settingsAnswers, setup.settings ?? {})
  answers['ui.get'] = { page: 'contacts' }
  panel = liveAppFrom(applyPlugin())
  await settle()
  const tab = byData(renderOnce().shell, 'data-page', 'contacts')[0]
  assert.ok(tab, '顶栏里必须有「通讯录」这一项')
  tab.props.onClick()
  renderOnce()
  const result = await settle()
  const label = elements(result.shell, (node) => String(node.props?.className ?? '').includes('wl-content'))[0]
  assert.equal(label?.props?.['aria-label'], '通讯录', '点「通讯录」之后主面板必须停在通讯录页')
  assert.ok(result.page, '通讯录页必须能渲染出树')
  return result
}

/** 点某一行（`data-talker`）主区里的那个按钮。 */
function clickRow(tree, talker) {
  const row = byData(tree, 'data-talker', talker)[0]
  assert.ok(row, `名单里要有 ${talker} 这一行`)
  const hit = row.children.find((child) => child && child.type === 'button')
  assert.ok(hit && typeof hit.props.onClick === 'function', `${talker} 这一行要能点`)
  hit.props.onClick()
  return hit
}

/** 某一行**行尾**的档位胶囊（与主按钮并列，点它不会选中这个人）。 */
function tierChip(tree, talker) {
  const row = byData(tree, 'data-talker', talker)[0]
  assert.ok(row, `名单里要有 ${talker} 这一行`)
  const trailing = row.children.find((child) => child && String(child.props?.className ?? '').includes('wl-row-trailing'))
  if (!trailing) return null
  return byData(trailing, 'data-policy-chip', null)[0] ?? elements(trailing, (n) => n.props?.['data-policy-chip'] !== undefined)[0]
}

const chipCount = (tree, filter) => {
  const chip = byData(tree, 'data-filter', filter)[0]
  if (!chip) throw new Error(`要有 ${filter} 这个筛选胶囊`)
  const part = (cls) => texts(elements(chip, (node) => String(node.props?.className ?? '').split(/\s+/).includes(cls))[0]).join('|')
  return [part('wl-chip-label'), part('wl-chip-count')].join('|')
}

// ---- 用例 ---------------------------------------------------------------------------

// 1) 六个筛选胶囊 + **与列表同一个口径**的条数；字母分组与字母轨。
{
  const { page } = await showContacts({
    // 侧车报的全库数是「好友 812」，手上只有 7 个人：筛选条**必须**按手上这批算
    // （拿侧车的数就会变成「好友 812」下面只有 2 行）。
    live: {
      'contacts.list': {
        ...contactsPayload(),
        counts: { friend: 812, group: 59, official: 220, former_friend: 7, blocked: 6 },
        total: 812,
      },
    },
  })
  for (const type of ['friend', 'group', 'official', 'former_friend', 'blocked']) {
    assert.equal(byData(page, 'data-filter', type).length, 1, `缺 ${type} 的筛选胶囊`)
  }
  // 条数与列表同源（手上这 7 个人），不是侧车的全库数。
  assert.equal(chipCount(page, 'all'), '全部|7')
  assert.equal(chipCount(page, 'friend'), '好友|2')
  assert.equal(chipCount(page, 'group'), '群聊|2')
  assert.equal(chipCount(page, 'official'), '公众号|1')
  assert.equal(chipCount(page, 'former_friend'), '曾经的好友|1')
  assert.equal(chipCount(page, 'blocked'), '黑名单|1')
  assert.ok(calls.some((c) => c.op === 'contacts.list' && c.args.account === 'wxid_me'), '要用当前账号读通讯录')

  const letters = elements(page, (node) => node.props?.['data-letter'] !== undefined).map((n) => n.props['data-letter'])
  console.error('LETTERS', JSON.stringify(letters), 'STATUS', byClass(page, 'wl-contact-list')[0]?.props['data-status'], 'TEXT', JSON.stringify(textOf(page).slice(0, 500)))
  assert.ok(letters.includes('B'), `Bob 应当分在 B 组：${letters.join(',')}`)
  assert.equal(letters.at(-1), '#', `# 组永远最后：${letters.join(',')}`)

  // 字母轨：只列真实存在的字母，点一个就滚到那一组（`scrollIntoView` 记在组标题上）。
  const rail = byClass(page, 'wl-letter-rail')[0]
  assert.ok(rail, '要有字母轨（A–Z 索引）')
  const jumps = elements(rail, (node) => node.props?.['data-letter-jump'] !== undefined).map((n) => n.props['data-letter-jump'])
  assert.deepEqual(jumps, letters, '字母轨与分组一一对应')
  const scrolled = []
  const letterNodes = elements(page, (node) => node.props?.['data-letter'] !== undefined)
  for (const node of letterNodes) node.props.ref?.({ scrollIntoView: (opts) => scrolled.push([node.props['data-letter'], opts]) })
  const jumpB = elements(rail, (node) => node.props?.['data-letter-jump'] === 'B')[0]
  jumpB.props.onClick()
  assert.deepEqual(scrolled, [['B', { block: 'start' }]], '点字母轨要滚到对应分组')
}

// 2) **每行右边就是当前档位**（不需要点开任何人）；点它直接换到下一档。
{
  const { page } = await showContacts({
    settings: {
      policy: policyPayload([
        { id: 'wxid_aming', label: '阿明', mode: 'draft', trigger: 'all', keywords: [], cooldown_seconds: null },
        { id: 'wxid_blocked', label: '拉黑的人', mode: 'ignore', trigger: 'all', keywords: [], cooldown_seconds: null },
      ]),
    },
  })
  // 不点任何人：行上已经写着档位。
  const amingChip = tierChip(page, 'wxid_aming')
  assert.ok(amingChip, '行尾要有档位胶囊')
  assert.equal(amingChip.props['data-policy-chip'], 'draft', '阿明这一行直接显示「起草给我确认」')
  assert.equal(texts(amingChip).join(''), '起草给我确认')
  assert.equal(tierChip(page, 'wxid_blocked').props['data-policy-chip'], 'ignore', '拉黑的人显示黑名单那一档')
  assert.equal(tierChip(page, 'wxid_bob').props['data-policy-chip'], 'unlisted', '没配过的人显示「不在名单里」')
  // 一次都没点开过任何人：明细面板还是空的。
  assert.equal(byClass(page, 'wl-contact-detail')[0].props['data-status'], 'empty')

  // 点那个胶囊：直接换档（不经过明细面板），保存的是"其余人原样带回去"的整份策略。
  amingChip.props.onClick()
  await settle()
  const saved = calls.filter((c) => !c.live && c.op === 'policy.save').at(-1)
  assert.ok(saved, '点行尾胶囊要真的保存')
  const peers = saved.args.rules.peers
  assert.equal(peers.find((p) => p.id === 'wxid_aming').mode, 'notify', '起草 → 只提醒我（按四档顺序的下一档）')
  assert.equal(peers.find((p) => p.id === 'filehelper').mode, 'auto', '别人的档位原样带回去')
  assert.equal(peers.find((p) => p.id === 'wxid_blocked').mode, 'ignore', '被拉黑的那位没被动')
}

// 3) 群人数：已知 →「12 人」；未知 → **一个字都没有**（尤其不是「0 人」）。
{
  const { page } = await showContacts()
  const known = textOf(byData(page, 'data-talker', 'room_known@chatroom')[0])
  const unknownNode = byData(page, 'data-talker', 'room_unknown@chatroom')[0]
  assert.match(known, /12 人/, `已知人数的群要显示「12 人」：${known}`)
  assert.doesNotMatch(textOf(unknownNode), /0 人/, '未知人数**不许**显示「0 人」')
  assert.doesNotMatch(textOf(unknownNode), /人/, '未知人数时一个字都不提')
  assert.equal(byClass(unknownNode, 'wl-contact-members').length, 0, '没有人数徽标')
}

// 4) 行副标题：备注 / 微信号都要出现；「未命名」的人备注不能丢。
{
  const { page } = await showContacts({
    live: {
      'contacts.list': contactsPayload([
        contact({ talker: 'wxid_bob', name: 'Bob', remark: '同事', alias: 'bob_wx' }),
        contact({ talker: 'wxid_noname', name: 'wxid_noname', remark: '楼下修电脑的' }),
      ]),
    },
  })
  const bob = textOf(byData(page, 'data-talker', 'wxid_bob')[0])
  assert.match(bob, /同事/, '备注要显示')
  assert.match(bob, /bob_wx/, '微信号要显示')
  const noname = textOf(byData(page, 'data-talker', 'wxid_noname')[0])
  assert.match(noname, /未命名/)
  assert.match(noname, /楼下修电脑的/, '「未命名」的人也要看到备注（那是唯一的线索）')
}

// 5) 搜索：名字 / 备注 / 微信号 / wxid 都能搜到；搜不到说「没有匹配」，不是「没有联系人」。
{
  const { page: first } = await showContacts()
  const input = elements(first, (node) => node.props?.['aria-label'] === '搜索联系人')[0]
  assert.ok(input, '要有搜索框')
  const search = async (term) => {
    input.props.onChange({ target: { value: term } })
    const { page } = await settle()
    return { page }
  }

  let { page } = await search('aming_wx')
  assert.ok(textOf(page).includes('阿明'), '按微信号要搜得到')
  assert.ok(!textOf(page).includes('Bob'), '别的人也还在就说明没过滤')

  ;({ page } = await search('同事'))
  assert.ok(textOf(page).includes('Bob'), '按备注要搜得到')

  ;({ page } = await search('ROOM_KNOWN'))
  assert.ok(textOf(page).includes('项目群'), '按 wxid 不区分大小写')

  ;({ page } = await search('查无此人'))
  const all = textOf(page)
  assert.ok(all.includes('没有匹配'), `搜不到要说「没有匹配」：${all}`)
  assert.ok(!all.includes('通讯录里没有联系人'), '搜不到不是「没有联系人」')
}

// 6) **通讯录读失败：说失败，不是空列表，也**不能**是「正在读取通讯录…」**。（I4）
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
  assert.ok(!all.includes('通讯录里没有联系人'), '失败不能伪装成空通讯录')
  assert.ok(
    !all.includes('正在读取通讯录'),
    '失败不能一直画成「正在读取…」（那会让用户以为它在转，永远等下去）',
  )
  assert.equal(byClass(page, 'wl-contact-list')[0].props['data-status'], 'error', '列表容器的状态要说 error')
  const report = byClass(page, 'wl-report')[0]
  assert.ok(report, '失败用统一的 FailureReport')
  assert.equal(report.props['data-tone'], 'env', '环境问题与其它错分开')
  assert.ok(byClass(page, 'wl-button').some((node) => texts(node).join('') === '重试'), '失败要能重试')
}

// 6b) 正常的读取中：`data-status` 说 loading（与 error 分得开）。
{
  const { page } = await showContacts({
    live: {
      'contacts.list': () => new Promise(() => {}),
    },
  })
  assert.equal(byClass(page, 'wl-contact-list')[0].props['data-status'], 'loading')
  assert.match(textOf(page), /正在读取通讯录/)
}

// 7) 点一个人 → 明细面板：字段 + 当前档位（来自设置页那条 `policy`）+ 可就地改档。
{
  const { page } = await showContacts({
    settings: {
      policy: policyPayload([
        { id: 'wxid_aming', label: '阿明', mode: 'draft', trigger: 'all', keywords: ['报错'], cooldown_seconds: 30 },
      ]),
    },
  })
  const policyCall = calls.find((c) => !c.live && c.op === 'policy')
  assert.ok(policyCall, '要读回复策略（设置页那条 RPC）')
  assert.equal(policyCall.args.account, 'wxid_me')

  clickRow(page, 'wxid_aming')
  const next = await settle()
  const detail = byClass(next.page, 'wl-contact-detail')[0]
  assert.equal(detail.props['data-status'], 'ready')
  const all = textOf(detail)
  for (const needle of ['阿明', 'aming_wx', 'wxid_aming', '好友', '归类依据', '回复策略']) {
    assert.ok(all.includes(needle), `明细面板缺「${needle}」：${all}`)
  }
  const current = byData(detail, 'data-policy', 'draft')[0]
  assert.ok(current, `当前档位应当是「起草给我确认」：${all}`)
  assert.equal(texts(current).join(''), '起草给我确认')
  assert.equal(byData(detail, 'data-mode', 'draft')[0]?.props?.['aria-pressed'], 'true', '当前那一档要按下去')

  // 面板里改档 → 走同一条保存路径，其他人原样带回去。
  const auto = byData(detail, 'data-mode', 'auto')[0]
  auto.props.onClick()
  await settle()
  const saved = calls.filter((c) => !c.live && c.op === 'policy.save').at(-1)
  assert.ok(saved, '面板里改档也要保存')
  const peers = saved.args.rules.peers
  assert.equal(peers.find((p) => p.id === 'wxid_aming').mode, 'auto')
  assert.deepEqual(peers.find((p) => p.id === 'wxid_aming').keywords, ['报错'], '他自己的关键字原样带回去')
  assert.equal(peers.find((p) => p.id === 'filehelper').mode, 'auto')
}

// 8) 「不在名单里」→ 再选回来：**原样放回**（I3）。
//
// 这是**同一次会话里的往返**：点了「不在名单里」→ 再点「只提醒我」。第二次保存的整份策略里，
// 这个人必须带着他原来的 `trigger` / `keywords` / `cooldown_seconds`，并且**别人一个不少**
// （`policy.save` 是整份覆盖——用删之前那一份快照来保存，就会把中间那次删除又写回去）。
{
  const { page } = await showContacts({
    settings: {
      policy: policyPayload([
        { id: 'wxid_aming', label: '阿明', mode: 'draft', trigger: 'keyword', keywords: ['报错', '急'], cooldown_seconds: 60 },
      ]),
    },
  })
  clickRow(page, 'wxid_aming')
  let next = await settle()
  byData(byClass(next.page, 'wl-contact-detail')[0], 'data-mode', 'unlisted')[0].props.onClick()
  next = await settle()
  let saved = calls.filter((c) => !c.live && c.op === 'policy.save').at(-1)
  assert.equal(saved.args.rules.peers.some((p) => p.id === 'wxid_aming'), false, '「不在名单里」= 从名单删掉')

  // 再选一档（同一次会话、不重挂载）。
  const detail = byClass(next.page, 'wl-contact-detail')[0]
  const notify = byData(detail, 'data-mode', 'notify')[0]
  assert.ok(notify, '删掉之后明细面板里的档位按钮还在')
  notify.props.onClick()
  await settle()
  // **必须只多发了一次保存**：第二次保存带着这个人的原始设置。
  //
  // ⚠️ 桩的限制（如实说，别拿它当页面证据）：桩不保存挂载之后的 hook/ref 写入，所以第二次
  // 保存时 `latest.current` 里**还是删之前那份策略**（这个人仍在 `peers` 里，只是 `mode` 没变）。
  // 于是 `withPeerMode` 走的是"已存在就只改 mode"那一支——`restore` 传了还是没传，载荷都一样。
  // 结果是：**这条往返用例抓不到 `restore` 本身被删掉**（注入 `restore: null` 仍是绿的）。
  // `restore` 真正被用到的路径（本地那份已经不含这个人）只有真 React 里才走得到，
  // 所以那一支由 `contacts.test.js` 的纯函数用例钉住，页面这一侧钉的是**载荷原样**——
  // 那是用户在设置页真正看到的东西。
  const saves = calls.filter((c) => !c.live && c.op === 'policy.save')
  assert.equal(saves.length, 2, `点一次只该保存一次，实际 ${saves.length} 次`)
  saved = saves.at(-1)
  const back = saved.args.rules.peers.find((p) => p.id === 'wxid_aming')
  assert.ok(back, '再选一档要把这个人放回名单')
  assert.equal(back.mode, 'notify', '档位是这次选的')
  assert.equal(back.trigger, 'keyword', '触发方式原样：不能被打回 all')
  assert.deepEqual(back.keywords, ['报错', '急'], '关键字原样：不能丢')
  assert.equal(back.cooldown_seconds, 60, '冷却原样：不能变成 null')
  assert.equal(back.label, '阿明', '显示名原样')
  // 整份覆盖的两个方向都不能丢人：中间那次删除不能被"回写"，别人也不能被抹掉。
  assert.equal(saved.args.rules.peers.length, 3, `第二次保存应当有 3 个人：${JSON.stringify(saved.args.rules.peers.map((p) => p.id))}`)
  assert.ok(saved.args.rules.peers.some((p) => p.id === 'filehelper'))
  assert.ok(saved.args.rules.peers.some((p) => p.id === 'wxid_me'))
  assert.equal(saved.args.rules.default_mode, 'notify', '策略的其它设置原样带回去')
  // 「用删之前那一份快照来保存」的症状：这个人按删除前的原文回来了，但 `mode` 仍是删之前那个
  // （`draft`）——用户刚点的「只提醒我」没生效。上面 `mode === 'notify'` 已经挡住了它。

  // 页面也要跟上：**保存成功后本地那份就是新的**，下面这一次渲染显示的是新档位。
  //
  // 桩的限制如实说：渲染冒烟的桩**不保存挂载之后的 hook/ref 写入**——`apply()` 写进 `latest`
  // 的那个"最新策略"到不了下一轮渲染，所以这里每一次 `renderOnce()` 用的仍是挂载时读到的那份
  // （`draft`），而不是保存后的 `notify`。这是桩的限制，**不是**页面的缺陷：真 React 里
  // `setState` 触发一次重渲染、`latest.current` 已经是新值，页面立刻显示「只提醒我」。
  // 所以这一段不在这里断言"渲染出来的胶囊"（那会把桩的限制当成页面 bug）；真正的显示
  // 交给真机验收，这里钉的是**载荷**（上面那几条）——那才是这条链会出错的地方。
  const rerendered = await settle()
  assert.ok(tierChip(rerendered.page, 'wxid_aming'), '重渲染之后这个人还在列表里（没被删掉）')
  assert.equal(
    calls.filter((c) => !c.live && c.op === 'policy.save').length,
    2,
    '重渲染不该再发一次保存',
  )
}

// 9) 读策略失败：说「读不到回复策略」；行尾胶囊画「—」，**不**画成「没配过」（I4 的同一类坑）。
{
  const { page } = await showContacts({
    settings: {
      policy: () => {
        throw new Error('侧车没在运行')
      },
    },
  })
  const chip = tierChip(page, 'wxid_aming')
  assert.equal(chip.props['data-policy-chip'], 'unknown', '读不到时不许冒充「不在名单里」')
  assert.equal(texts(chip).join(''), '—')
  clickRow(page, 'wxid_aming')
  const next = await settle()
  const all = textOf(next.page)
  assert.ok(all.includes('读不到回复策略'), `策略读失败要照实说：${all}`)
  assert.ok(!all.includes('没配过'), '读不到 ≠ 没配过')
  assert.match(all, /侧车没在运行/, '原始原因要露出来')
}

// 10) 两个跳转：点下去真的留了目标给那一页（「进到那一页」见 chat-page.mjs 用例 12）。
{
  const { page } = await showContacts()
  clickRow(page, 'wxid_aming')
  const next = await settle()
  byData(next.page, 'data-action', 'open-chat')[0].props.onClick()
  assert.deepEqual({ ...navigation.peek() }, { page: 'chat', talker: 'wxid_aming', name: '阿明' })
}

{
  // 另一个用例、重新点开一个人：两个跳转分开钉，各自只走一次"页面里的点击"。
  const { page } = await showContacts()
  clickRow(page, 'room_known@chatroom')
  const next = await settle()
  const openSns = byData(next.page, 'data-action', 'open-sns')[0]
  assert.ok(openSns, '明细面板里要有「看朋友圈」')
  openSns.props.onClick()
  const sns = navigation.peek()
  assert.equal(sns.page, 'sns', '「看朋友圈」的目标页是朋友圈')
  assert.equal(sns.author, 'room_known@chatroom', '作者带过去（那一页按作者筛选）')
}

// 11) 侧车说全库 812、这里只有 7 个：说清楚，而不是把两个数都摆出来。
{
  const { page } = await showContacts({
    live: { 'contacts.list': { ...contactsPayload(), total: 812 } },
  })
  const note = byData(page, 'data-divergence', 'true')[0]
  assert.ok(note, '口径对不上要说一句')
  assert.match(textOf(note), /812/)
  assert.match(textOf(note), /7/)
  assert.equal(chipCount(page, 'all'), '全部|7', '筛选条与列表同一个口径（都是手上这 7 个）')
}

// 12) 样式与产物：**页面渲染到的每一份源码**里的类名都有样式，没有字面色值。
{
  const css = styleTags[styleTags.length - 1].textContent
  // 页面经由这些文件渲染（分页组件 + 共用件）：只扫 index.js 会漏掉 `.wl-row-trailing`、
  // `.wl-report-inline`、`.wl-conv-badge` 这些真正出现在页面上的类。
  const files = [
    ...readdirSync(new URL('../../src/live/pages/contacts/', import.meta.url))
      .filter((name) => name.endsWith('.js'))
      .map((name) => new URL(`../../src/live/pages/contacts/${name}`, import.meta.url)),
    ...readdirSync(new URL('../../src/live/components/', import.meta.url))
      .filter((name) => name.endsWith('.js'))
      .map((name) => new URL(`../../src/live/components/${name}`, import.meta.url)),
    // 外壳：顶/底栏、页面注册表、导航、整屏层——页面外框的类名都在这里。
    ...readdirSync(new URL('../../src/live/shell/', import.meta.url))
      .filter((name) => name.endsWith('.js'))
      .map((name) => new URL(`../../src/live/shell/${name}`, import.meta.url)),
    new URL('../../src/live/report.js', import.meta.url),
  ]
  const used = new Set(
    files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/className:\s*'([^']+)'|className:\s*`([^`]+)`/g)])
      .flatMap((match) => (match[1] ?? match[2]).split(/\s+/))
      .filter((cls) => /^wl-[a-z0-9-]+$/.test(cls)),
  )
  assert.ok(used.size > 20, `没扫到类名（扫到 ${used.size} 个），这条检查就白做了`)
  // 外壳/共用件里也有动态拼接的类名（`wl-pane wl-conv-pane ${className}`）：模板串里的静态部分也算。
  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css))
  assert.deepEqual(missing, [], `这些类名没有样式：${missing.join(', ')}`)
  for (const wanted of ['wl-row-trailing', 'wl-report-inline', 'wl-policy-chip', 'wl-letter-rail', 'wl-nav-item', 'wl-content', 'wl-root']) {
    assert.match(css, new RegExp(`\\.${wanted}\\b`), `${wanted} 要有样式`)
  }
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], [], '样式里不该出现字面色值')

  // 吸顶要让字母头**与行处在同一个滚动上下文**：`.wl-contact-groups` 不能是 flex，
  // 否则每个分组是一个 flex 项，`sticky` 相对那一项、滚过去就跟着走（I8）。
  // 这一条只能读样式表证明；真实滚动效果要真机看（桩没有布局）。
  const groupsRule = css.match(/\.wl-contact-groups\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(groupsRule, /display:\s*block/, '.wl-contact-groups 必须是块流（否则吸顶失效）')
  assert.doesNotMatch(groupsRule, /display:\s*flex/, '.wl-contact-groups 不能是 flex')
  const listRule = css.match(/\.wl-contact-list\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(listRule, /overflow-y:\s*auto/, '名单自己是滚动容器（sticky 相对它）')
  assert.match(css, /\.wl-contact-letter\s*\{[^}]*position:\s*sticky/s, '字母头要 sticky')

  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  for (const needle of ['wl-contacts-chips', 'wl-contact-detail', 'wl-policy-chip', 'wl-letter-rail', '看聊天', '看朋友圈', '不在名单里']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」`)
  }
}

console.log('contacts-page ok')
