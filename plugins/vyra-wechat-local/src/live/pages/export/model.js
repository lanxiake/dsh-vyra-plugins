// 导出页的纯数据逻辑：格式、会话归类、排序、默认配置与定时任务。
// 不从 lib/live/export.js 导入：那一半依赖 node:fs，进不了浏览器产物。
import { CONTACT_TYPE_LABELS } from '../../../../lib/live/contacts.js'
import { PRESET_LABELS, resolveRange } from '../../../../lib/live/time-range.js'
import { rangeLine } from '../../../../lib/live/footprint.js'
import { typeColumnsOf, totalOf } from './type-columns.js'

/** 这一期侧车真认的格式（与 lib/live/export.js 的 EXPORT_FORMATS 同一条）。 */
export const EXPORT_FORMATS = Object.freeze(['md', 'html', 'json', 'csv', 'pdf'])

/** 界面上列出的格式；不认的只展示为「暂不支持」。 */
export const FORMAT_CHOICES = Object.freeze([
  { id: 'md', label: 'Markdown（.md）', supported: true },
  { id: 'html', label: '网页（.html）', supported: true },
  { id: 'json', label: 'JSON（.json）', supported: true },
  { id: 'csv', label: 'CSV（表格）', supported: true },
  { id: 'pdf', label: 'PDF', supported: true },
  { id: 'xlsx', label: 'Excel（.xlsx）', supported: false },
  { id: 'txt', label: '纯文本（.txt）', supported: false },
  { id: 'pgsql', label: 'PGSQL（.sql）', supported: false },
  { id: 'chatlab', label: 'ChatLab', supported: false },
  { id: 'weclone', label: 'WeClone', supported: false },
])

/** 可选格式的用途说明。 */
export const FORMAT_HINTS = Object.freeze({
  md: '便于阅读与交给 AI 整理',
  html: '浏览器里直接打开查看',
  json: '保留完整消息字段',
  csv: 'Excel / WPS 可直接打开',
  pdf: '适合打印与转发',
})

/** 任务中心的轮询间隔（毫秒）。 */
export const POLL_MS = 1200

/** 一次最多勾多少个会话（与 Host 的 MAX_TALKERS 相同）。 */
export const MAX_PICK = 200

/** 会话表上方的分类页签。 */
export const TABLE_TABS = Object.freeze([
  { id: 'private', label: '私聊' },
  { id: 'group', label: '群聊' },
  { id: 'official', label: '公众号' },
  { id: 'former_friend', label: '曾经的好友' },
])

/** 导出命名方式：作用在导出目录 / 文件名上。 */
export const NAMING_MODES = Object.freeze([
  { id: 'classic', label: '会话名', hint: '示例：张三' },
  { id: 'date-range', label: '会话名 + 时间范围', hint: '示例：张三_20250101-20250131' },
])

/** 本机存储键。 */
export const DEFAULTS_KEY = 'wechat-live:export-defaults:v1'
export const SCHEDULE_KEY = 'wechat-live:export-schedules:v1'

/** 定时导出最短间隔（小时）。 */
export const MIN_INTERVAL_HOURS = 1
const HOUR_MS = 3_600_000

/** 全局导出默认值。 */
export const INITIAL_DEFAULTS = Object.freeze({ format: 'md', preset: 'all', customStart: '', customEnd: '', naming: 'classic' })

/**
 * 页面在哪个阶段：账号还在读时算加载；读失败与真的没有账号分开。
 */
export function exportStage({ account, accountStatus, rowsStatus, error } = {}) {
  if (!account) {
    if (accountStatus === 'loading') return 'loading'
    if (accountStatus === 'error') return error?.code === 'env_not_ready' || error?.stage === 'env' ? 'env' : 'error'
    return 'no-account'
  }
  if (rowsStatus === 'error') {
    return error?.code === 'env_not_ready' || error?.stage === 'env' ? 'env' : 'error'
  }
  return rowsStatus === 'ready' ? 'ready' : 'loading'
}

/** 查一个格式的定义。 */
export function formatChoice(id) {
  return FORMAT_CHOICES.find((row) => row.id === id) ?? { id, label: id, supported: EXPORT_FORMATS.includes(id) }
}

/** 字节 → 易读大小。 */
export function sizeLabel(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** 有限数字才返回，其余给 null。 */
function finite(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** 预览规模：侧车回的是 `matched` / `size_estimate`。 */
export function previewLine(view) {
  if (!view || typeof view !== 'object') return '还不知道这次有多大'
  const messages = finite(view.matched ?? view.messages)
  const bytes = finite(view.size_estimate ?? view.bytes)
  const parts = []
  if (messages !== null) parts.push(`${messages} 条消息`)
  if (bytes !== null && bytes > 0) parts.push(sizeLabel(bytes))
  const line = parts.length > 0 ? `这次大约 ${parts.join(' / ')}` : '这一次的大小还没算出来'
  return view.truncated === true ? `${line}（只统计了最近的一部分）` : line
}

/** 一个任务的状态说明。 */
export function taskNote(task) {
  const state = task?.state
  const total = Number(task?.total) || 0
  const finished = Number(task?.finished) || 0
  if (state === 'running') return `正在导出（${finished}/${total}）`
  if (state === 'done') return `导出完成（${total} 个会话）`
  if (state === 'cancelled') return `已取消（完成 ${finished}/${total}；已写完的那几份留在目录里）`
  if (state === 'failed') return `没有导出成（${finished}/${total}）`
  return '排队中'
}

/** 任务状态对应的语气。 */
export const TASK_TONE = { running: 'busy', done: 'good', cancelled: 'muted', failed: 'bad' }

/** 会话属于哪个页签。 */
export function tabOfRow(row) {
  const talker = String(row?.talker ?? '')
  if (talker.endsWith('@chatroom')) return 'group'
  const type = String(row?.type ?? '')
  if (type === 'official' || type === 'former_friend' || type === 'group') return type
  if (talker.startsWith('gh_')) return 'official'
  return 'private'
}

/** 时间戳统一成 Unix 秒。 */
export function secondsOf(value) {
  const n = finite(value)
  if (n === null || n <= 0) return null
  return Math.floor(n > 1e12 ? n / 1000 : n)
}

/** 毫秒时间 → `YYYY-MM-DD HH:mm`。 */
export function dateTimeLabel(ms) {
  const date = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 最新消息时间：24 小时内用相对时间，更早用具体日期。 */
export function latestTimeOf(ts, now = Date.now()) {
  const seconds = secondsOf(ts)
  if (seconds === null) return { text: '-', title: '' }
  const ms = seconds * 1000
  const absolute = dateTimeLabel(ms)
  const minutes = Math.floor(Math.max(0, now - ms) / 60_000)
  if (minutes < 1) return { text: '刚刚', title: absolute }
  if (minutes < 60) return { text: `${minutes} 分钟前`, title: absolute }
  if (minutes < 24 * 60) return { text: `${Math.floor(minutes / 60)} 小时前`, title: absolute }
  return { text: absolute, title: absolute }
}

/** 显示名：备注优先，其次名字；名字就是 id 时当作没有名字。 */
export function displayNameOf(row) {
  const talker = String(row?.talker ?? '')
  for (const value of [row?.remark, row?.name]) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text && text !== talker) return text
  }
  return '未命名'
}

/**
 * 会话列表补上通讯录信息。会话列表已经覆盖全部有消息表的会话，
 * 所以只追加统计里有消息、会话列表却没列出的联系人。
 */
export function mergeSessions(sessions, contacts, types) {
  const book = new Map()
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    if (contact?.talker) book.set(contact.talker, contact)
  }
  const seen = new Set()
  const rows = []
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const talker = session?.talker
    if (!talker || seen.has(talker)) continue
    seen.add(talker)
    const contact = book.get(talker)
    const name = session.name && session.name !== talker ? session.name : (contact?.name || session.name || '')
    rows.push({
      talker,
      name,
      remark: contact?.remark || session.remark || '',
      alias: contact?.alias || '',
      type: contact?.type || session.type || '',
      memberCount: contact?.memberCount ?? null,
      last: typeof session.last === 'string' ? session.last : '',
      ts: secondsOf(session.ts),
    })
  }
  if (types && typeof types === 'object') {
    for (const [talker, entry] of Object.entries(types)) {
      const contact = book.get(talker)
      if (seen.has(talker) || !contact || !(totalOf(entry) > 0)) continue
      rows.push({ talker, name: contact.name || '', remark: contact.remark || '', alias: contact.alias || '', type: contact.type || '', memberCount: contact.memberCount ?? null, last: '', ts: null })
    }
  }
  return rows
}

/** 一条会话在表格里要画的字段；没有统计时计数为 null。 */
export function tableRowOf(row, types) {
  const talker = String(row?.talker ?? '')
  const entry = types ? types[talker] : undefined
  const counted = totalOf(entry)
  return {
    talker,
    name: displayNameOf(row),
    nickname: row?.remark && row?.name && row.name !== row.remark ? row.name : '',
    alias: row?.alias || '',
    memberCount: row?.memberCount ?? null,
    last: typeof row?.last === 'string' ? row.last : '',
    type: CONTACT_TYPE_LABELS[row?.type] ?? '',
    tab: tabOfRow(row),
    ts: secondsOf(row?.ts),
    messages: counted,
    mine: finite(entry?.mine),
    theirs: finite(entry?.theirs),
    system: finite(entry?.system),
    text: entry?.byType && typeof entry.byType === 'object' ? (Number(entry.byType['1']) || 0) : null,
    types: typeColumnsOf(entry),
    counted: counted !== null,
  }
}

/** 搜索是否命中：名字、备注、微信号、wxid。 */
export function matchesQuery(row, query) {
  const keyword = String(query ?? '').trim().toLowerCase()
  if (!keyword) return true
  return [row?.name, row?.remark, row?.alias, row?.talker]
    .some((value) => typeof value === 'string' && value.toLowerCase().includes(keyword))
}

/** 按表头排序；没有数的行始终排在最后。 */
export function sortRows(rows, sort) {
  const key = sort?.key === 'messages' ? 'messages' : sort?.key === 'time' ? 'ts' : null
  if (!key) return rows.slice()
  const dir = sort?.dir === 'asc' ? 1 : -1
  return rows.slice().sort((left, right) => {
    const a = left[key]
    const b = right[key]
    if (a === null && b === null) return 0
    if (a === null) return 1
    if (b === null) return -1
    return (a - b) * dir
  })
}

/** 当前页签 + 搜索 + 排序之后的表格行。 */
export function visibleRowsOf({ rows, tab, query, sort, types }) {
  const listed = (Array.isArray(rows) ? rows : [])
    .filter((row) => tabOfRow(row) === tab && matchesQuery(row, query))
    .map((row) => tableRowOf(row, types))
  return sortRows(listed, sort)
}

/** 归一化一份导出配置（全局默认值与弹窗草稿共用）。 */
export function normalizeOptions(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const preset = PRESET_LABELS[value.preset] ? value.preset : INITIAL_DEFAULTS.preset
  const customStart = typeof value.customStart === 'string' ? value.customStart : ''
  const customEnd = typeof value.customEnd === 'string' ? value.customEnd : ''
  return {
    format: EXPORT_FORMATS.includes(value.format) ? value.format : INITIAL_DEFAULTS.format,
    preset: preset === 'custom' && !(customStart && customEnd) ? INITIAL_DEFAULTS.preset : preset,
    customStart,
    customEnd,
    naming: NAMING_MODES.some((mode) => mode.id === value.naming) ? value.naming : 'classic',
  }
}

/** 配置 → 时间范围；自定义日期坏了就抛出原错误。 */
export function rangeOfOptions(options, now = Date.now()) {
  if (options?.preset === 'custom') {
    return resolveRange('custom', { now, customStart: options.customStart, customEnd: options.customEnd })
  }
  return resolveRange(PRESET_LABELS[options?.preset] ? options.preset : 'all', { now })
}

/** 安全地取时间范围，坏的自定义范围回落到默认。 */
export function safeRange(options, now = Date.now()) {
  try {
    return rangeOfOptions(options, now)
  } catch {
    return resolveRange(INITIAL_DEFAULTS.preset, { now })
  }
}

/** 时间范围的说明文字。 */
export function rangeText(range) {
  if (range?.preset === 'all') return '全部历史'
  return rangeLine(range?.preset, range)
}

/** 生成交给 export.start 的命名表（只含这次要导出的会话）。 */
export function namesForExport(talkers, names, { naming, range } = {}) {
  const compact = (day) => String(day ?? '').replaceAll('-', '')
  const suffix = naming !== 'date-range'
    ? ''
    : range?.preset === 'all' || !range?.startDay ? `_${compact(range?.endDay)}` : `_${compact(range.startDay)}-${compact(range.endDay)}`
  const out = {}
  for (const talker of talkers) {
    const base = names?.[talker] && names[talker] !== '未命名' ? String(names[talker]) : talker
    out[talker] = `${base.slice(0, 60 - suffix.length)}${suffix}`
  }
  return out
}

/** 本机存储对象。 */
function storeOf(storage) {
  return storage ?? (typeof globalThis.localStorage === 'object' ? globalThis.localStorage : null)
}

/** 读取全局导出默认值。 */
export function readDefaults(storage) {
  try {
    const text = storeOf(storage)?.getItem?.(DEFAULTS_KEY)
    return normalizeOptions(text ? JSON.parse(text) : INITIAL_DEFAULTS)
  } catch {
    return { ...INITIAL_DEFAULTS }
  }
}

/** 写入全局导出默认值；失败时返回原因。 */
export function writeDefaults(options, storage) {
  const store = storeOf(storage)
  if (!store || typeof store.setItem !== 'function') return '这台环境没有本机存储，默认配置刷新后会丢失。'
  try {
    store.setItem(DEFAULTS_KEY, JSON.stringify(normalizeOptions(options)))
    return ''
  } catch (err) {
    return `默认配置没存下来（${String(err?.message ?? err)}）`
  }
}

/** 归一化一条定时任务；坏行返回 null。 */
export function normalizeSchedule(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null
  const options = normalizeOptions({
    format: raw.format,
    preset: raw.preset ?? 'today',
    customStart: raw.customStart,
    customEnd: raw.customEnd,
    naming: raw.naming,
  })
  /** 非负有限数。 */
  const count = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0)
  const picked = Array.isArray(raw.picked) ? raw.picked.filter((talker) => typeof talker === 'string' && talker).slice(0, MAX_PICK) : []
  const names = {}
  for (const talker of picked) {
    if (typeof raw.names?.[talker] === 'string') names[talker] = raw.names[talker]
  }
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : raw.id,
    account: typeof raw.account === 'string' ? raw.account : '',
    enabled: raw.enabled === true,
    ...options,
    picked,
    names,
    rangeLabel: typeof raw.rangeLabel === 'string' ? raw.rangeLabel : '',
    intervalHours: Math.max(MIN_INTERVAL_HOURS, Math.round(Number(raw.intervalHours) || 24)),
    lastRunAt: count(raw.lastRunAt),
    nextRunAt: count(raw.nextRunAt),
    stopAt: count(raw.stopAt),
    maxRuns: count(raw.maxRuns),
    runs: count(raw.runs),
    onlyNew: raw.onlyNew === true,
    lastStatus: typeof raw.lastStatus === 'string' ? raw.lastStatus : '',
  }
}

/** 读取本机保存的定时任务。 */
export function readSchedules(storage) {
  const store = storeOf(storage)
  if (!store || typeof store.getItem !== 'function') return { rows: [], error: null }
  let text
  try {
    text = store.getItem(SCHEDULE_KEY)
  } catch (err) {
    return { rows: [], error: `读不到定时任务（${String(err?.message ?? err)}）` }
  }
  if (!text) return { rows: [], error: null }
  try {
    const parsed = JSON.parse(text)
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.rows) ? parsed.rows : [])
    return { rows: list.map(normalizeSchedule).filter(Boolean), error: null }
  } catch {
    return { rows: [], error: '本机存的定时任务读不懂（那份记录坏了）；新建一条会用新的记录覆盖它。' }
  }
}

/** 写回定时任务；失败时返回原因。 */
export function writeSchedules(storage, rows) {
  const store = storeOf(storage)
  if (!store || typeof store.setItem !== 'function') return '这台环境没有本机存储，定时任务存不下来。'
  try {
    store.setItem(SCHEDULE_KEY, JSON.stringify({ version: 1, rows }))
    return ''
  } catch (err) {
    return `定时任务没存下来（${String(err?.message ?? err)}）：关上页面就丢了。`
  }
}

/** 这条定时任务是否已经满足终止条件。 */
export function scheduleEnded(schedule, now = Date.now()) {
  if (schedule.maxRuns && schedule.runs >= schedule.maxRuns) return true
  return Boolean(schedule.stopAt && now >= schedule.stopAt)
}

/** 下一次触发时间（毫秒）。 */
export function nextRunOf(schedule) {
  if (schedule.nextRunAt) return schedule.nextRunAt
  return schedule.lastRunAt + schedule.intervalHours * HOUR_MS
}

/** 现在到期的定时任务；从不补跑多次。 */
export function dueSchedules(rows, now, account) {
  const at = Number.isFinite(Number(now)) && now !== undefined && now !== null ? Number(now) : Date.now()
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const schedule = normalizeSchedule(row)
    if (!schedule || !schedule.enabled || schedule.picked.length === 0) return false
    if (account && schedule.account && schedule.account !== account) return false
    if (scheduleEnded(schedule, at)) return false
    return at >= nextRunOf(schedule)
  })
}

/** 定时任务这一次交给 export.start 的参数。 */
export function planAutomation(row, { now, resolveRange: resolve } = {}) {
  const schedule = normalizeSchedule(row)
  if (!schedule) return null
  const at = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  const range = resolve ? resolve(schedule.preset, { now: at, customStart: schedule.customStart, customEnd: schedule.customEnd }) : safeRange(schedule, at)
  return {
    talkers: schedule.picked,
    format: schedule.format,
    since: range?.start,
    until: range?.end,
    names: namesForExport(schedule.picked, schedule.names, { naming: schedule.naming, range }),
  }
}

/** 「有新消息才导出」时，过滤出上次执行之后有动静的会话。 */
export function freshTalkers(schedule, sessions) {
  if (!schedule.onlyNew || !schedule.lastRunAt) return schedule.picked
  const since = Math.floor(schedule.lastRunAt / 1000)
  const latest = new Map((Array.isArray(sessions) ? sessions : []).map((row) => [row?.talker, secondsOf(row?.ts)]))
  return schedule.picked.filter((talker) => (latest.get(talker) ?? 0) > since)
}

/** 记一次触发，并安排下一次。 */
export function afterRun(schedule, now, { ok, status }) {
  const runs = schedule.runs + (ok ? 1 : 0)
  const next = { ...schedule, runs, lastRunAt: ok ? now : schedule.lastRunAt, nextRunAt: now + schedule.intervalHours * HOUR_MS, lastStatus: status }
  return scheduleEnded(next, now) ? { ...next, enabled: false } : next
}

/** 间隔的易读文字。 */
export function intervalText(hours) {
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return `每 ${[days ? `${days} 天` : '', rest ? `${rest} 小时` : ''].filter(Boolean).join(' ')}`
}

/** 毫秒 → datetime-local 输入值。 */
export function toLocalInput(ms) {
  return ms ? dateTimeLabel(ms).replace(' ', 'T') : ''
}

/** datetime-local 输入值 → 毫秒；空或非法给 0。 */
export function fromLocalInput(value) {
  const ms = value ? new Date(value).getTime() : 0
  return Number.isFinite(ms) ? ms : 0
}
