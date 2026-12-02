/**
 * 面板的文案表（zh / en）与 `t()`。
 *
 * ## 约定
 *
 * - **键名是契约**：`panel.js` 只写 `t('card.progress')` 这种键，不写字面量；`test/client-panel.test.mjs`
 *   逐键检查 zh / en 都是非空字符串，且 zh 与 en 的键集完全一致（漏翻译就是红，不是回落到中文）。
 * - **占位符用 `{name}`**：`t('notice.cycle', { n: 3 })`。不认识的占位符**原样留着**（`{foo}`），
 *   而不是换成空串 —— 一个漏填的参数应该是"看得见的 `{foo}`"，不是一句读不通的话。
 * - **缺键露键名**：`t('nope.nope')` 返回 `'{nope.nope}'`。缺翻译在界面上刺眼，在日志里可查。
 * - **语言回落**：只认 `'en'`，其余（含 `undefined`、宿主给了新语言）一律 zh —— 与
 *   `vyra-agent-manager` 的做法一致（宿主面板的主用户是中文界面）。
 *
 * ## 为什么文案放在客户端而不是从服务端拿
 *
 * 面板要在**一次 304 之后**也立刻能画（304 没有 body），文案必须是本地常量；而且一个边
 * 边角角的提示语不值得一次往返。
 *
 * @module dsh-vyra-agent-team/client/locales
 */

/** 插件在宿主的 i18n 注册表里用的命名空间。 */
export const NS = 'dsh-vyra-agent-team'

/** 中文文案。 */
export const zh = Object.freeze({
  'app.title': 'Agent 团队',
  'app.refresh': '刷新',
  'app.teamPick': '团队',
  'app.readOnly': '只读',

  'badge.working': '工作中',
  'badge.failed': '有失败',
  'badge.blocked': '被挡住',
  'badge.delivered': '已交付',
  'badge.pending': '待办中',
  'badge.unassigned': '未派活',
  'badge.removed': '已离队',
  'badge.unknown': '状态未知',

  'agent.lead': 'Lead',
  'agent.member': '成员',
  'agent.stillRunning': '已离队，会话仍在收尾',
  'agent.progress': '进度 {n}%',
  'agent.counts': '{total} 个任务 · 完成 {completed} · 失败 {failed}',
  'agent.currentTask': '正在做：{subject}',
  'agent.unread': '{n} 封未读',
  'agent.unreadUnknown': '未读未知',
  'agent.add': '＋ 添加成员',
  'agent.edit': '编辑',
  'agent.remove': '移除',
  'section.agents': '成员（{n}）',
  'section.tasks': '任务（{n}）',
  'task.add': '＋ 新建任务',
  'task.cancel': '取消',

  'form.agentAdd': '添加成员',
  'form.agentEdit': '编辑成员',
  'form.taskAdd': '新建任务',
  'form.name': '名字',
  'form.nameHint': '2–32 字，不能重名、不能带 @ 或反引号',
  'form.role': '角色',
  'form.roleHint': '例如「后端」「测试」，供 Lead 派活时参考',
  'form.persona': '人设 / 工作守则',
  'form.capabilities': '能力',
  'form.subject': '任务标题',
  'form.description': '详细说明（可选）',
  'form.assignee': '指派给',
  'form.assigneeAny': '不指派（留给 Lead 分派）',
  'form.submit': '保存',
  'form.create': '创建',
  'form.cancel': '取消',
  'form.required': '必填',
  'form.unknownField': '提交被拒绝（{field}）',

  'task.open': '待执行',
  'task.claimed': '已认领',
  'task.running': '进行中',
  'task.blocked': '被挡住',
  'task.completed': '已完成',
  'task.failed': '失败',
  'task.cancelled': '已取消',
  'task.unknown': '状态未知',
  'task.inCycle': '在依赖环上',
  'task.evidenceMore': '还有 {n} 条证据',
  'task.unassigned': '未指派',

  'empty.title': '还没有团队',
  'empty.body': '先建一个 Lead + 成员的团队，然后就可以在这里 @ 它派活了。',
  'empty.action': '新建团队',
  'empty.defaultName': '新团队',

  'loading.title': '正在读取团队…',
  'loading.body': '第一次快照还没回来。连不上宿主的会写在这里。',

  'error.title': '读不到团队',
  'error.readOnly': '这个窗口只读',
  'error.network': '连不上宿主',
  'error.auth': '需要先登录',
  'error.notFound': '团队不在了',
  'error.schema': '插件版本太旧',
  'error.retry': '再试一次',
  'error.noRetry': '重试也没用，需要先处理上面的问题',

  'notice.inboxUnavailable': '读不到未读计数（协调账本不可用），成员的未读显示为空',
  'notice.halted': '团队已暂停：新的派活会被拒绝，已开始的活照常收尾',
  'notice.staged': '这个团队还没启动：下面是计划审阅，不是运行状态',
  'notice.cycle': '有 {n} 个任务在依赖环上，任务图已降级成列表',
  'notice.stale': '这份快照已经 {n} 秒没更新了',
  'notice.removedNearby': '{n} 名成员已离队',
  'notice.authoritative': '有 {n} 名成员的徽标由客户端兜底计算（服务端没给）',

  'tier.hot': '有活在做：每秒刷新',
  'tier.probe': '全员静止：每 5 秒刷新',

  // ── "先列 Bot"这一版界面（`lib/client/bot-first.js`）──────────────────────────
  // 这些键与上面那批**同表**：`panel.js` 的 `LOCALE_KEYS` 只列它自己用到的，本组由
  // `bot-first.js` 的 `BOT_FIRST_LOCALE_KEYS` 列清楚，两条用例各自逐键核对 zh/en。
  'bots.sidebar.title': '我的 Bot',
  'bots.add': '新建 Bot',
  'bots.empty': '还没有 Bot，点 + 新建',
  'bots.readout': '{n}/{m} 在跑',
  'bots.queued': '排队 {n}',
  'bots.full': '满',
  'bots.default': '默认',
  'bots.summary.running': '在跑 {n} 条：{names}',
  'bots.summary.queued': '排队 {n} 条',
  'bots.summary.sep': '、',
  'bots.summary.ellipsis': '…',
  'bots.view.home': '概览',
  'bots.view.tasks': '任务',
  'bots.view.chat': '群聊',
  'bots.view.settings': '设置',
  'bots.imBound': '已绑定 {channel}',
  'bots.imNone': '未绑定 IM',
  'bots.tasks.title': '这个 Bot 的任务（{n}）',
  'bots.tasks.empty': '这个 Bot 还没有任何任务。',
  'bots.task.session': '会话 {id}',
  'bots.task.noSession': '尚未分配会话',
  'bots.task.blockedBy': '等 {ids} 完成',
  'bots.home.note': '你看的是「{name}」这个 Bot，不是某一条会话：它同时跑的多条任务各有一条会话，上下文互不可见。',
  'bots.limit.title': '并发任务上限',
  'bots.limit.hint': '同时最多跑几个任务（{min}–{max}）。超出的会排队，在任务列表里看得见。',
  'bots.limit.bad': '请填 {min}–{max} 之间的整数（现在是 {value}）。超出上限的任务会排队，不需要填很大的数。',
  'bots.limit.empty': '空',
  'bots.mention.hint': '不 @ 任何人时，由默认 Bot 回话',
})

/** 英文文案（键集与中文严格一致）。 */
export const en = Object.freeze({
  'app.title': 'Agent team',
  'app.refresh': 'Refresh',
  'app.teamPick': 'Team',
  'app.readOnly': 'read-only',

  'badge.working': 'working',
  'badge.failed': 'has a failure',
  'badge.blocked': 'blocked',
  'badge.delivered': 'delivered',
  'badge.pending': 'has work',
  'badge.unassigned': 'unassigned',
  'badge.removed': 'left',
  'badge.unknown': 'unknown',

  'agent.lead': 'Lead',
  'agent.member': 'member',
  'agent.stillRunning': 'left the team, session still winding down',
  'agent.progress': '{n}% done',
  'agent.counts': '{total} tasks · {completed} done · {failed} failed',
  'agent.currentTask': 'Now: {subject}',
  'agent.unread': '{n} unread',
  'agent.unreadUnknown': 'unread unknown',
  'agent.add': '+ Add member',
  'agent.edit': 'Edit',
  'agent.remove': 'Remove',
  'section.agents': 'Members ({n})',
  'section.tasks': 'Tasks ({n})',
  'task.add': '+ New task',
  'task.cancel': 'Cancel',

  'form.agentAdd': 'Add member',
  'form.agentEdit': 'Edit member',
  'form.taskAdd': 'New task',
  'form.name': 'Name',
  'form.nameHint': '2–32 characters, unique, no @ or backtick',
  'form.role': 'Role',
  'form.roleHint': 'e.g. "backend" or "QA", used by the Lead when handing out work',
  'form.persona': 'Persona / working rules',
  'form.capabilities': 'Capabilities',
  'form.subject': 'Task title',
  'form.description': 'Details (optional)',
  'form.assignee': 'Assign to',
  'form.assigneeAny': 'Unassigned (leave it to the Lead)',
  'form.submit': 'Save',
  'form.create': 'Create',
  'form.cancel': 'Cancel',
  'form.required': 'required',
  'form.unknownField': 'The request was rejected ({field})',

  'task.open': 'open',
  'task.claimed': 'claimed',
  'task.running': 'running',
  'task.blocked': 'blocked',
  'task.completed': 'completed',
  'task.failed': 'failed',
  'task.cancelled': 'cancelled',
  'task.unknown': 'unknown',
  'task.inCycle': 'on a dependency cycle',
  'task.evidenceMore': '{n} more evidence items',
  'task.unassigned': 'unassigned',

  'empty.title': 'No team yet',
  'empty.body': 'Create a team of one Lead and its members, then @ it here to hand out work.',
  'empty.action': 'New team',
  'empty.defaultName': 'New team',

  'loading.title': 'Reading the team…',
  'loading.body': 'The first snapshot has not arrived. A host that cannot be reached is reported here.',

  'error.title': 'Cannot read the team',
  'error.readOnly': 'This window is read-only',
  'error.network': 'Cannot reach the host',
  'error.auth': 'Sign in first',
  'error.notFound': 'The team is gone',
  'error.schema': 'Plugin is out of date',
  'error.retry': 'Try again',
  'error.noRetry': 'Retrying will not help; fix the cause above first',

  'notice.inboxUnavailable': 'Unread counts are unavailable (the coordination ledger cannot be read)',
  'notice.halted': 'The team is halted: new work is refused, running work finishes normally',
  'notice.staged': 'This team has not started: what follows is the plan, not live state',
  'notice.cycle': '{n} tasks sit on a dependency cycle; the task graph is shown as a list',
  'notice.stale': 'This snapshot has not changed for {n} s',
  'notice.removedNearby': '{n} members have left',
  'notice.authoritative': 'The badge of {n} members was computed by the client (the server sent none)',

  'tier.hot': 'Work in flight: refreshing every second',
  'tier.probe': 'Everything still: refreshing every 5 s',

  // "Bot first" panel (`lib/client/bot-first.js`) — same table, keys mirror the zh block above.
  'bots.sidebar.title': 'My bots',
  'bots.add': 'New bot',
  'bots.empty': 'No bots yet. Click + to create one.',
  'bots.readout': '{n}/{m} running',
  'bots.queued': '{n} queued',
  'bots.full': 'full',
  'bots.default': 'default',
  'bots.summary.running': '{n} running: {names}',
  'bots.summary.queued': '{n} queued',
  'bots.summary.sep': ', ',
  'bots.summary.ellipsis': '…',
  'bots.view.home': 'Overview',
  'bots.view.tasks': 'Tasks',
  'bots.view.chat': 'Group chat',
  'bots.view.settings': 'Settings',
  'bots.imBound': 'bound to {channel}',
  'bots.imNone': 'no IM binding',
  'bots.tasks.title': "This bot's tasks ({n})",
  'bots.tasks.empty': 'This bot has no tasks yet.',
  'bots.task.session': 'session {id}',
  'bots.task.noSession': 'no session yet (queued)',
  'bots.task.blockedBy': 'waiting for {ids}',
  'bots.home.note': 'You are looking at the bot "{name}", not at one conversation: its parallel tasks each have their own session and cannot see each other.',
  'bots.limit.title': 'Concurrent task limit',
  'bots.limit.hint': 'How many tasks may run at once ({min}–{max}). The rest queue up and show in the task list.',
  'bots.limit.bad': 'Enter a whole number between {min} and {max} (yours is {value}). Extra tasks queue up, so there is no need for a big number.',
  'bots.limit.empty': 'empty',
  'bots.mention.hint': 'Without an @, the default bot answers',
})

/** 所有语言表。 */
export const LOCALES = Object.freeze({ zh, en })

/** 支持的语言（之外的回落 {@link FALLBACK}）。 */
export const LANGUAGES = Object.freeze(['zh', 'en'])

/** 回落语言。 */
export const FALLBACK = 'zh'

/**
 * 把任意宿主给的语言标签收成一个支持的语言。
 * @param {unknown} value
 * @returns {string} `'zh'` 或 `'en'`
 */
export function normalizeLocale(value) {
  if (typeof value !== 'string') return FALLBACK
  const tag = value.trim().toLowerCase()
  if (tag.startsWith('en')) return 'en'
  return FALLBACK
}

/**
 * 取一张语言表。
 * @param {unknown} language
 * @param {{ zh: object, en: object }} [tables]
 * @returns {object}
 */
export function dictionaryOf(language, tables = LOCALES) {
  return tables[normalizeLocale(language)] ?? tables[FALLBACK]
}

/**
 * 造一个 `t(key, params)`。
 *
 * @param {unknown} language - 语言（不认识的回落 zh）。
 * @param {{ zh: object, en: object }} [tables]
 * @returns {(key: string, params?: Record<string, unknown>) => string}
 */
export function translator(language, tables = LOCALES) {
  const table = dictionaryOf(language, tables)
  return (key, params) => {
    const template = typeof table[key] === 'string' ? table[key] : `{${String(key)}}`
    if (params === null || typeof params !== 'object') return template
    return template.replace(/\{(\w+)\}/gu, (whole, name) => (Object.hasOwn(params, name) ? String(params[name]) : whole))
  }
}
