// 会话头部（聊天页消息面板顶上那一条）的**纯逻辑**：12 个图标各自「能不能用、点了做什么」。
//
// ## 为什么单独一个文件
//
// 与 `composer-logic.js` / `search.js` 同一条理由：这一排按钮里**每一条都有一句要说的话**——
// 能用的接的是哪条 op、不能用的为什么不能用、用户悬停时看到什么。把这些判定写进页面，
// 就会变成一串顺手写下的 `if`，而其中每一条都有真实的坑（见下面各自的说明）。放在这里：
// 页面只负责「按 `state` 画」，测试能直接把 12 条逐条钉死。
//
// ## 状态只有三种
//
//   'ready'    能点：`run()` 是**页面自己的**处理函数（跳页 / 刷新 / 开面板…）
//   'disabled' 现在点不了，但**条件变了就能点**：`reason` 说清缺什么
//   'soon'     这件事这一版做不到：`reason` 写明「为什么做不到」
//
// 后两种必须分开：前者只是此刻不适用（单聊里没有「群成员」），后者是真的没有这件能力。
// 混成一种，用户会以为插件坏了。
//
// ## 几条不能踩的线
//
// 1. **不许有点了没反应也不说明的按钮**：每一条（含禁用的）都有 `title`（`actionTitle` 给）。
// 2. **能做到什么才说能做到**。AI 那两个按钮接的是 `agent.open`：开一个**真的** DSH 会话，
//    把「读这个会话」作为第一条消息投进去。它做的是一件**有据可查的活**——会话建出来、
//    出现在 DSH 的会话列表里、之后可以在「AI Agent」页接着聊。所以页面上**不**说「分析好了」，
//    只说「已经在 DSH 里开好一个会话，去看它」。
// 3. **跳页只在主面板登记过切页入口时才成立**（`navigate.js` 的 `goTo` 返回 `false` 时什么都
//    没发生）。那一种由页面在回调里说「切不过去」，不在这里假装成功。
// 4. **AI 见解 / AI 总结共用一个会话范围**（`agentScope`）：它们都是「把这个会话交给 DSH 去读」。
//    两套实现只会出现两种说法，所以差别只有「群才给总结」与悬停说明里的一句话。
import { SCOPE_KINDS } from '../../../../lib/live/scope-prompt.js'
import { isGroupTalker } from '../../components/conversation-rows.js'

export { isGroupTalker }

/** 顶部那一排的 12 个图标（从左到右，与用户给的截图一致）。文字符号，不引图标库。 */
export const HEADER_ACTIONS = Object.freeze([
  // 图标名来自 lucide-react，**与 WeFlow 的 `ChatHeader.tsx` 是同一组**（它 import 的就是
  // `MessageSquarePlus / Sparkles / BrainCircuit / Newspaper / BarChart3 / Users / Download /
  // Aperture / Mic / Image / Calendar / Search / RefreshCw / Info`）。
  // 图形本体抄在 `components/lucide-icons.js`，由 `components/icon.js` 画成 `<svg>`——
  // 不再用 emoji：emoji 在不同系统上字形不同、大小不一，也和参考界面完全不是一套。
  { id: 'new', icon: 'MessageSquarePlus', label: '新建' },
  { id: 'insight', icon: 'Sparkles', label: 'AI 见解' },
  { id: 'summary', icon: 'Newspaper', label: 'AI 总结' },
  { id: 'analysis', icon: 'BarChart3', label: '聊天分析' },
  { id: 'members', icon: 'Users', label: '群成员' },
  { id: 'export', icon: 'Download', label: '导出' },
  { id: 'voice', icon: 'Mic', label: '语音' },
  { id: 'images', icon: 'Image', label: '图片' },
  { id: 'calendar', icon: 'Calendar', label: '日历' },
  { id: 'search', icon: 'Search', label: '搜索' },
  { id: 'refresh', icon: 'RefreshCw', label: '刷新' },
  { id: 'info', icon: 'Info', label: '信息' },
])

/** 12 个 id（顺序即界面顺序）。页面按它核对「自己画出来的正好是这 12 条」。 */
export const HEADER_ACTION_IDS = Object.freeze(HEADER_ACTIONS.map((action) => action.id))

/** 12 个图标**各自接的是什么**（报告与悬停说明共用这几句，不在两处各写一遍）。 */
export const ACTION_WIRING = Object.freeze({
  new: '这一版没有相关能力（灰）',
  insight: 'agent.open（开一个 DSH 会话，读这个会话）',
  summary: 'agent.open（同一个会话范围；只有群能用）',
  analysis: 'navigate → analytics 页',
  members: '本页「信息」面板里的人数（侧车只数得出人数）',
  export: 'navigate → export 页（带上当前会话）',
  voice: 'transcribe.voice（逐条：跳到本页最近的一条语音）',
  images: 'navigate → resources 页（只看当前会话）',
  calendar: '本页「跳到某一天」（jumpToDay → history.read）',
  search: '本页搜索面板（search，限定当前会话）',
  refresh: 'history.read（重新读这一页）',
  info: '本页「信息」面板',
})

/** 没选会话时每一条的说法。 */
const NO_CONVERSATION = '还没点开会话：先在左边点一个人或一个群'

/**
 * 「AI 见解 / AI 总结」让 DSH 读多久的一段：**最近 N 天**。
 *
 * 真机上给「不限时间」的代价是 AI 会一直翻页（几百条消息的群翻不完，还会自己重复同一个调用），
 * 最后只能回一句「没读完」。7 天是「最近在聊什么」这个问题的自然跨度：多数会话一次就读完。
 * 想看得更远，用户可以在 DSH 里接着让 Agent 往前翻——那件事本来就该由人决定。
 */
const INSIGHT_WINDOW_DAYS = 7

/**
 * 会话 id → 会话名（没有名字时回落 id）。与 `conversation-rows.js` 的 `displayName` 同一条
 * 口径；这里再写一份是因为那个文件 import 了 React 组件树（`h`），本文件要保持纯函数。
 */
export function nameOf(conversation) {
  const name = typeof conversation?.name === 'string' ? conversation.name.trim() : ''
  const talker = typeof conversation?.talker === 'string' ? conversation.talker.trim() : ''
  if (name && name !== talker) return name
  return talker
}

/**
 * 左侧那一块的两个值：名字（大字）与 wxid（小字）。
 *
 * `id` 永远是会话本身（`talker`）：群是 `xxx@chatroom`，单聊是对方的 wxid，文件传输助手是
 * `filehelper`。侧车拿不到名字时 `name` 会回落成 talker——那时大字显示「未命名」、小字仍然是
 * 那个 id：id 是唯一的线索，两行写成同一串长 # 没有任何信息量。
 *
 * @param {object|null} conversation `{ talker, name }`
 * @returns {{ title: string, id: string, group: boolean }}
 */
export function headerIdentity(conversation) {
  const talker = typeof conversation?.talker === 'string' ? conversation.talker : ''
  const name = nameOf(conversation)
  return {
    title: name && name !== talker ? name : '未命名',
    id: talker,
    group: isGroupTalker(talker),
  }
}

/**
 * 「会话类型」那一行：群 / 单聊 / 文件传输助手 / 公众号。
 *
 * 按 id 的形状认，与各页同一条口径（`isGroupTalker` 看 `@chatroom`；`gh_` 是公众号；
 * `filehelper` 是文件传输助手）。认不出的就是「单聊」——侧车那边非群的会话 id 本来就是一个 wxid。
 */
export function conversationKind(conversation) {
  const talker = typeof conversation?.talker === 'string' ? conversation.talker : ''
  if (!talker) return ''
  if (isGroupTalker(talker)) return '群聊'
  if (talker === 'filehelper') return '文件传输助手'
  if (/^gh_/u.test(talker)) return '公众号'
  return '单聊'
}

/**
 * 「信息」那一栏：`[{ key, label, value }]`，**只说手里真有的**。
 *
 *   - 名称 / wxid：左侧那一块显示过，这里再列一次是为了看完整的值（左边是省略号）；
 *   - 会话类型：`conversationKind`；
 *   - 群成员：**只有真的知道时才写人数**，否则「未知」——「0 人」是一个我们没有的结论
 *     （与通讯录页的 `memberCountLabel` 同一条）；
 *   - 消息：这一页读到了几条、最早一条在哪天（后面那句说清「更早的往上翻」，免得页面被当成
 *     整个会话的全部）；
 *   - 最近一条：会话列表那一行的时间（`conversation.ts`）。
 *
 * @param {object|null} conversation
 * @param {{ messages?: Array<object>, memberCount?: { known: boolean, count?: number }|null,
 *   dayLabel?: (seconds: number) => string }} [facts]
 */
export function infoRows(conversation, facts = {}) {
  if (!conversation || typeof conversation?.talker !== 'string' || !conversation.talker) return []
  const identity = headerIdentity(conversation)
  const messages = Array.isArray(facts.messages) ? facts.messages : []
  const oldest = messages.reduce((best, message) => {
    const time = Number(message?.time)
    if (!Number.isFinite(time) || time <= 0) return best
    return best === null || time < best ? time : best
  }, null)
  const dayLabel = typeof facts.dayLabel === 'function' ? facts.dayLabel : (seconds) => String(seconds)
  const memberCount = facts.memberCount && typeof facts.memberCount === 'object' ? facts.memberCount : null
  const rows = [
    { key: 'name', label: '名称', value: identity.title },
    { key: 'talker', label: 'wxid', value: identity.id },
    { key: 'kind', label: '会话类型', value: conversationKind(conversation) },
  ]
  // 群人数：单聊没有这一行（画一行空的「—」只会让人以为哪里坏了）。
  if (identity.group) {
    rows.push({
      key: 'members',
      label: '群成员',
      value: memberCount?.known === true && Number.isSafeInteger(memberCount.count) ? `${memberCount.count} 人` : '未知',
    })
  }
  rows.push({
    key: 'messages',
    label: '消息',
    value: messages.length === 0
      ? '这一页没有消息'
      : `本页 ${messages.length} 条${oldest === null ? '' : `，最早一条在 ${dayLabel(oldest)}`}（更早的往上翻）`,
  })
  const ts = Number(conversation.ts)
  rows.push({
    key: 'last',
    label: '最近一条',
    value: Number.isFinite(ts) && ts > 0 ? dayLabel(ts) : '不知道（会话列表没给时间）',
  })
  return rows
}

/**
 * 交给**导出页**的目标（`goTo('export', target)`）：`{ talker, name }`。
 *
 * 这里**不**直接调 `export.start`：一次导出会落几十个目录，格式与时间范围是用户该在导出页上
 * 亲手选的——一个图标不该替他决定。导出页挂载时把这个会话勾上（见那一页的 `takeTarget`）。
 */
export function exportTarget(conversation) {
  const talker = typeof conversation?.talker === 'string' ? conversation.talker : ''
  if (!talker) return null
  return { talker, name: nameOf(conversation) || talker }
}

/** 交给**资源浏览页**的目标：只看这个会话的图片与视频（形状同上）。 */
export function mediaTarget(conversation) {
  return exportTarget(conversation)
}

/**
 * AI 那两个按钮的会话范围：`{ kind: 'session', talker, name }`。
 *
 * **没有时间范围**（`start` / `end` 都不给）：这一版没有「读多久」的选择器，
 * `lib/live/scope-prompt.js` 对这种输入的写法是「不限时间（从最早的一条起）」——那是它自己的
 * 说法，这里不另编一句。`kind` 只取 `SCOPE_KINDS` 里合法的值：拼错一个，`agent.open` 会回
 * `bad_args`，用户只能看到「请求参数不对」。
 */
export function agentScope(conversation, { now = Date.now() } = {}) {
  const talker = typeof conversation?.talker === 'string' ? conversation.talker : ''
  if (!talker || !SCOPE_KINDS.includes('session')) return null
  // **给一段时间窗**（最近 7 天）。不给的话 scope-prompt 写的是「不限时间（从最早的一条起）」，
  // 于是一个几百条消息的群会让 AI 一遍遍翻页——真机实测里它连着提交同一个 read_history、
  // 自己都发现「我在重复发起同一个调用」，最后只能交回一句「没读完」。
  // 时间窗把「读多少」先框住，一次读得完，答案才有内容。
  const end = Math.floor(now / 1000)
  const start = end - INSIGHT_WINDOW_DAYS * 86_400
  return { kind: 'session', talker, name: nameOf(conversation) || talker, start, end }
}

/**
 * AI 那两个按钮建出来的 DSH 会话叫什么。
 *
 * 以 `PC微信 · ` 开头：`lib/live/scope-prompt.js` 的 `sessionTitle()` 给 `agent.open` 建的会话
 * 就是这个格式。用户在 DSH 的会话列表里一眼能分出「这是微信 Live 开的」，不混进日常对话。
 */
export function scopeTitle(kind, conversation) {
  const name = nameOf(conversation) || '未命名'
  return `PC微信 · ${name} · ${kind === 'summary' ? 'AI 总结' : 'AI 见解'}`
}

/** `config` 缺省：十二件事都还没接上、也没有 DSH。 */
const NO_CAPABILITIES = Object.freeze({
  dsh: false,
  members: false,
  images: false,
  analysis: false,
  exportPage: false,
})

/**
 * 12 个图标 → 这一次该画成什么样。
 *
 * @param {object} input
 * @param {object|null} input.conversation 选中的会话（`{ talker, name, ts }`）
 * @param {object} [input.config] 页面**确认过**的能力与回调：
 *   - `dsh: boolean`        DSH 会话服务可用（`agent.open` 开得出来）
 *   - `members: boolean`    通讯录里能读到这个群的成员数
 *   - `images: boolean`     「资源浏览」页存在且能按会话筛
 *   - `analysis: boolean`   「聊天分析」页存在
 *   - `exportPage: boolean` 「导出」页存在
 *   - 回调：`openInsight` / `openSummary` / `openMembers` / `openInfo` / `openSearch` /
 *     `openCalendar` / `openVoice` / `openImages` / `openExport` / `refresh` / `openPage`
 * @returns {Array<{ id: string, icon: string, label: string, title: string,
 *   state: 'ready'|'disabled'|'soon', reason?: string, run?: () => void }>}
 *   **顺序与条数就是 `HEADER_ACTIONS`**（12 条，一个不多一个不少）。
 */
export function buildHeaderActions({ conversation = null, config = {} } = {}) {
  const caps = { ...NO_CAPABILITIES, ...(config && typeof config === 'object' ? config : {}) }
  const has = Boolean(conversation && typeof conversation === 'object' && conversation.talker)
  const group = has && isGroupTalker(conversation.talker)
  // 回调没给时 `run` 是 `undefined`（`state` 仍然是 `ready`）：页面永远传齐，冒烟只按值调本函数。
  const call = (name) => (typeof config?.[name] === 'function' ? () => config[name]() : undefined)

  /** 12 条各自的判定：`{ state, reason?, run? }`。 */
  const decide = {
    // 这一版**没有「新建会话」**这件能力：侧车只能读本机已有的会话，唯一写通道是
    // 「在已有会话里发一条」（`send.confirm`）。画一个能点的「＋」比画一个灰的更糟。
    new: () => ({
      state: 'soon',
      reason: '侧车只能读本机已有的会话（不能新建会话；要找人说话，先在微信里发一条，它就会出现在左边）',
    }),
    insight: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : caps.dsh !== true
        ? { state: 'disabled', reason: 'DSH 会话服务这会儿不可用（「AI Agent」页也开不出会话）' }
        : { state: 'ready', run: call('openInsight') }),
    // 群聊里的「AI 总结」用的是同一条 op、同一个会话范围。单聊里这一版**没有范围选择器**，
    // 「总结我和某人的聊天」要么读全部、要么让模型自己猜一段时间——两种都不该由这里替用户决定。
    summary: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : !group
        ? { state: 'disabled', reason: '单聊没有「总结」这一档（它没有时间范围可挑；要整段交给 DSH，用左边的「AI 见解」）' }
        : caps.dsh !== true
          ? { state: 'disabled', reason: 'DSH 会话服务这会儿不可用（「AI Agent」页也开不出会话）' }
          : { state: 'ready', run: call('openSummary') }),
    analysis: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : caps.analysis !== true
        ? { state: 'disabled', reason: '这个版本没有「聊天分析」页' }
        : { state: 'ready', run: call('openPage') }),
    // 群成员：这一版拿不到成员明细（`group_members()` 只回显示名，没有 wxid），所以点开的
    // 是「信息」里那一行人数——不是一份编出来的名单。人数也读不到的群，这一条是灰的。
    members: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : !group
        ? { state: 'disabled', reason: '这是单聊，没有群成员' }
        : caps.members !== true
          ? { state: 'disabled', reason: '成员名单没做（侧车只数得出人数，而且这个群的人数没读到）' }
          : { state: 'ready', run: call('openMembers') }),
    export: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : caps.exportPage !== true
        ? { state: 'disabled', reason: '这个版本没有「导出」页' }
        : { state: 'ready', run: call('openExport') }),
    // 语音：转写是**逐条**的（`transcribe.voice` 要 localId + ts），没有「整段一起转」这条 op。
    // 所以这个按钮不转写任何东西，它只是把这一页里最近的一条语音找出来、替用户点它的「转文字」。
    voice: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : { state: 'ready', run: call('openVoice') }),
    images: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : caps.images !== true
        ? { state: 'disabled', reason: '这个版本没有「资源浏览」页' }
        : { state: 'ready', run: call('openImages') }),
    calendar: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : { state: 'ready', run: call('openCalendar') }),
    search: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : { state: 'ready', run: call('openSearch') }),
    refresh: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : { state: 'ready', run: call('refresh') }),
    info: () => (!has
      ? { state: 'disabled', reason: NO_CONVERSATION }
      : { state: 'ready', run: call('openInfo') }),
  }

  return HEADER_ACTIONS.map((action) => {
    const decided = typeof decide[action.id] === 'function'
      ? decide[action.id]()
      : { state: 'soon', reason: '这一版没有这个图标的功能' }
    return {
      ...action,
      state: decided.state,
      ...(decided.reason ? { reason: decided.reason } : {}),
      ...(decided.run ? { run: decided.run } : {}),
    }
  })
}

/**
 * 一条动作的悬停说明（`title`）。**每条都有**，禁用的也一样——这是「不许点了没反应也不说明」
 * 的落点：不用打开面板，鼠标停一下就看得到。
 *
 * @param {{ label: string, state: string, reason?: string }} action
 */
export function actionTitle(action) {
  const label = String(action?.label ?? '')
  if (action?.state === 'ready') return `${label} · 点一下就用`
  if (action?.state === 'soon') return `${label} · 暂未实现：${action?.reason || '这一版还没做'}`
  return `${label} · 现在点不了：${action?.reason || NO_CONVERSATION}`
}

/** 「能用的有几个」：`12 个里 9 个能用`（页脚那行小字）。 */
export function actionSummary(actions) {
  const list = Array.isArray(actions) ? actions : []
  const ready = list.filter((action) => action?.state === 'ready').length
  return `${list.length} 个里 ${ready} 个能用`
}

/**
 * 图标下面那条提示（用户截图里是「微信正在运行：改 / 删 / 新增消息需先退出微信」）。
 *
 * 按**我们这边的事实**写：这一页全部是读（发消息走输入框的两步确认，不在这里）；侧车读的是
 * 微信正在写的库，所以微信**不用**退出——但用户改完消息之后，这一页要「刷新」才看得到。
 */
export const LOCK_NOTICE = '微信正在运行也能看（这一页只读）；在微信里改过消息之后，点上面的「↻」重新读一遍'
