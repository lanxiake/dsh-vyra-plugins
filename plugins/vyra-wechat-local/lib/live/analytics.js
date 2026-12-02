// `lib/live/analytics.js` —— 聊天分析页的**纯函数**：排除会话的算术、缓存读写、诚实性文案。
//
// 与 `resources.js` / `sns.js` / `contacts.js` 同一条理由：页面里「什么时候说什么话」的判断
// 每一条都有真实的坑，写进 JSX 就变成一串顺手写的 `if`，而渲染冒烟只能证明「这一次渲染
// 长什么样」，证不了「哪种情况下该说哪句话」。判定放在这里，页面只负责画。
//
// 这一页最容易说错的话有四句，本文件逐条钉住：
//
//   1. **排除一个会话必须让每个数字都变小，不能只是把那一行藏起来。** 用户点「不看他」
//      的动机是「这家的骚扰/机器人/文件传输助手把我的统计带歪了」——排行里少一行、
//      而总数与曲线纹丝不动，等于告诉他「排除没生效」。所以排除同时扣 `total` /
//      `mine` / `theirs` / `system` / `daily` / `byType` / `byHour` / `byWeekday`，
//      并且**扣的是它真的贡献的那一份**（不是「猜一个比例」）。
//   2. **扣完不许出现负数，也不许凭空扣。** 一个会话贡献的条数不可能超过总数；
//      缓存是上一版侧车写的、或 pc 上的库在两次打开之间被清理过，都可能让「构建这份
//      统计时的数」与「现在要扣的数」对不上。对不上时**照实扣到 0 为止**并标
//      `clamped: true`——宁可少扣，也不要让曲线出现负数或跳变。
//   3. **`total: null` 永远保持 `null`。** 侧车在扫描不完整时给 `null`（有表读不了 /
//      有会话撞上限）。`null - 5` 在 JS 里是 `-5`，补成 `0` 就是「这段时间一条消息都没有」
//      ——两种都比 `null` 糟。所以 `applyExclusions` 只在**知道总数**时才做减法。
//   4. **不完整的扫描不许画成完整的。** `byDay` / `byType` 即使不完整也照样有值（那是
//      「这一批」的真实数字），页面可以画，但必须带一句「这次没有扫全」。判定在
//      `completeness()`，文案在 `completenessNote()`。
//
// 另外一个必须说清、但不在本文件里的事：**缓存里的数字与现在的库可能不一样**。
// `analytics.json` 存的是「上次分析于 X」的那一份，用户在两次之间可能删过聊天记录。
// 所以缓存永远带 `savedAt`，页面按它说「上次分析于 X」——**不说**「这是最新的」。
//
// 本文件**不 import React**，也不读文件：缓存通过 `cache.js` 的 `read` / `write` 拿
// （与 `data.js` 的通讯录缓存同一个入口），失败分类复用 `src/live/failure.js` 的
// `describeFailure`（**没有 React**，Host 侧在 node 里也 import 得动）。
import { TIME_ZONE } from './stats.js'
import { describeFailure } from './failure.js'

/** 缓存名（`cache.js` 的文件名，落成 `<账号>/analytics.json`）。 */
export const ANALYTICS_CACHE = 'analytics'

/**
 * 缓存结构版本。`value` 的形状一改就加一，旧文件由 `cache.js` 自动作废。
 *
 * v1 = `{ savedAt, range, excluded, stats }`。`stats` 是**排除之后**那一份
 * （页面拿缓存直接就是最终数字，不会再算一遍——两处各算一遍就是两种数字）。
 */
export const ANALYTICS_SCHEMA_VERSION = 1

/**
 * 排行最多显示几行。侧车已经只给前 20（`_STATS_TOP_CONTACTS`），页面再截一次是为了
 * 版式：10 行之外的部分要往下滚才看得到，而「谁跟我聊得最多」看前 10 个就够了。
 */
export const TOP_ROWS = 10

/** 一句话说「这次的范围」（与 `time-range.js` 的 `rangeLabel` 同一个口径，测试里对过账）。 */
export const RANGE_SCOPE = 'Asia/Shanghai'

/**
 * 不完整的原因 → 一句给用户的话。**只在真的不完整时才说**（见 `completeness`）。
 * 说法里刻意不出现任何**总数**：不完整时我们并不知道一共多少条。
 */
export const INCOMPLETE_COPY = {
  'tables': (count) => `有 ${count} 张会话表读不了，所以这次的数字是「能读到的那部分」。`,
  'talkers': (count) => `有 ${count} 个会话消息太多、这次只扫了最近的一部分，所以它们没有算全。`,
  'unknown-total': () => '这次扫描的结果不完整，下面这些数字只是「能读到的那部分」。',
}

/**
 * 这次扫描到底缺了什么。返回 `{ complete, reasons, note }`；`complete: true` 时
 * `note` 是空串（页面什么都不画）。
 *
 * 判定只看**证据**：`totalExact === true` 且 `total` 是数字、没有 `truncated`、
 * `tables_failed === 0`。任何一个不满足都算不完整——「不知道」与「完整」必须分开。
 *
 * 三个原因各对应一条**真的会走到**的输入（`analytics.test.js` 各有一条用例）：
 *
 *   * `tables`      —— 有会话表读不了（`scanned.tables_failed > 0`）；
 *   * `talkers`     —— 有会话撞了逐会话上限（`truncatedTalkers` 点名的那几家）；
 *   * `unknown-total` —— 上面两条都不成立，但总数**就是不精确**（侧车给了个数字却说
 *     `totalExact: false`，或老版本根本没给这个字段）。`normalizeStats` 已经把那种
 *     `total` 置成 `null`，所以它不会再被画出来；但判定不能因此松口——
 *     「侧车说不知道」本身就是不完整的证据。
 *
 * @param {object|null|undefined} stats 侧车 `live_stats` 的返回（已是 `normalizeStats` 之后）
 */
export function completeness(stats) {
  const reasons = []
  const failed = countOf(stats?.scanned?.tables_failed)
  if (failed > 0) reasons.push({ kind: 'tables', count: failed })
  const talkers = Array.isArray(stats?.truncatedTalkers) ? stats.truncatedTalkers.length : 0
  if (talkers > 0) reasons.push({ kind: 'talkers', count: talkers })
  const exact = stats?.totalExact === true
    && typeof stats?.total === 'number'
    && Number.isSafeInteger(stats.total)
    && stats.total >= 0
  if (!exact && reasons.length === 0) reasons.push({ kind: 'unknown-total', count: 0 })
  // `complete` 要求 `exact` **且**没有任何原因：即使 `total` 是个数字，只要
  // 「这批数字缺了会话」（`tables` / `talkers`）就不完整——宁可多说一句，
  // 也不把一份缺了会话的数字说成全部。
  const complete = exact && reasons.length === 0
  const note = complete
    ? ''
    : reasons.map((one) => (INCOMPLETE_COPY[one.kind] ?? INCOMPLETE_COPY['unknown-total'])(one.count)).join(' ')
  return { complete, reasons, note }
}

/** 侧车计数：只认非负整数，其余（缺席 / 坏值 / 负数）一律 0。 */
function countOf(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

/** 侧车直方图（24 个 / 7 个桶）：坏值兜成 0，长度补齐——少一个桶会让图错位。 */
function fixedCounts(list, size) {
  const out = Array(size).fill(0)
  const source = Array.isArray(list) ? list : []
  for (let index = 0; index < size; index += 1) out[index] = countOf(source[index])
  return out
}

/**
 * 每日曲线 → `[{day, count}]`，按日期升序。
 *
 * **两种形状都认**：侧车 `live_stats` 给的是**对象**（`{'2026-11-28': 72, …}`，与
 * `stats.js` 的 `perDay` 同一个口径：只列有消息的天），而页面内部用数组更方便画。
 * 只认一种会让另一种悄悄变成「每天都是 0」——那是一条看得见、却没人解释得通的空曲线。
 */
function dailyRows(list) {
  const rows = []
  const push = (day, count) => {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return
    if (!Number.isSafeInteger(count) || count < 0) return
    rows.push({ day, count })
  }
  if (Array.isArray(list)) {
    for (const row of list) {
      if (row && typeof row === 'object') push(row.day, row.count)
    }
  } else if (list && typeof list === 'object') {
    for (const [day, count] of Object.entries(list)) push(day, count)
  }
  rows.sort((a, b) => compareText(a.day, b.day))
  return rows
}

/**
 * 侧车 `live_stats` → 页面与排除算术共用的那一份。
 *
 * **`total` 只认「精确」的那一份**：侧车说 `totalExact: false` 却仍给了个数字时，
 * 这里一律置 `null`（与 `data.js` 的 `mediaIndex` 同一条纪律）——一个来路不明的数字
 * 会让页面说「一共 N 条」，而真相是「不知道」。
 *
 * @param {unknown} raw 侧车返回
 * @returns {object} `{ total, mine, theirs, system, sessions, byType, byDay, byHour,
 *   byWeekday, topContacts, totalExact, truncated, truncatedTalkers, topContactsPartial,
 *   byTypePartial, scanned }`
 */
export function normalizeStats(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const exact = source.totalExact === true && Number.isSafeInteger(source.total) && source.total >= 0
  const byType = {}
  const rawTypes = source.byType && typeof source.byType === 'object' && !Array.isArray(source.byType)
    ? source.byType
    : {}
  for (const key of Object.keys(rawTypes).sort(compareText)) {
    const count = countOf(rawTypes[key])
    if (count > 0) byType[key] = count
  }
  const contacts = (Array.isArray(source.topContacts) ? source.topContacts : [])
    .filter((row) => row && typeof row === 'object' && typeof row.talker === 'string' && row.talker)
    .map((row) => ({
      talker: row.talker,
      name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.talker,
      count: countOf(row.count),
    }))
    .sort((a, b) => b.count - a.count || compareText(a.talker, b.talker))
  return {
    total: exact ? source.total : null,
    totalExact: exact,
    mine: countOf(source.mine),
    theirs: countOf(source.theirs),
    system: countOf(source.system),
    sessions: countOf(source.sessions),
    byType,
    byDay: dailyRows(source.byDay),
    byHour: fixedCounts(source.byHour, 24),
    byWeekday: fixedCounts(source.byWeekday, 7),
    topContacts: contacts,
    topContactsPartial: source.topContactsPartial === true,
    byTypePartial: source.byTypePartial === true,
    truncated: source.truncated === true,
    truncatedTalkers: (Array.isArray(source.truncatedTalkers) ? source.truncatedTalkers : [])
      .filter((talker) => typeof talker === 'string' && talker),
    scanned: {
      tables_total: countOf(source.scanned?.tables_total),
      tables_queried: countOf(source.scanned?.tables_queried),
      tables_failed: countOf(source.scanned?.tables_failed),
      rows: countOf(source.scanned?.rows),
    },
  }
}

/** 按码位比较（`<` / `>`），不受区域设置影响（与 `stats.js` 同一个写法）。 */
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * 把 `excluded` 归一成一张**去重、去空**的表。
 *
 * 接受数组（页面上的勾选）或对象（缓存里存的那一份）。不认识的形状一律当「没有排除」——
 * 一个读不懂的排除表比没有更危险：它会让页面画出一份「看起来排除了、其实没扣」的数字。
 */
export function exclusionSet(excluded) {
  const out = new Set()
  if (Array.isArray(excluded)) {
    for (const item of excluded) {
      if (typeof item === 'string' && item.trim()) out.add(item.trim())
    }
    return out
  }
  if (excluded && typeof excluded === 'object') {
    for (const key of Object.keys(excluded)) {
      if (excluded[key] === true || excluded[key] === 1) out.add(String(key).trim())
    }
    // 空串进不来：`String(undefined)` 之类的脏键不该变成一条「排除」。
    out.delete('')
    return out
  }
  return out
}

/**
 * 排除若干会话之后的那一份统计。**返回新对象**，入参不动（页面拿它当渲染输入）。
 *
 * 排除的对象是 `topContacts` / `byDay` 里出现的 **talker**（会话 id），不是「人」：
 * 侧车的排行里，单聊的条目就是会话本身，群里拿不到 sender 的那部分归 `unknown`。
 * 一个会话贡献多少条，只有侧车知道——所以排除要**重扫一次**（`excluded` 直接交给
 * 侧车按 `talker` 扣），而不是在这里按排行的那一行去猜。这个函数负责的是**另一条**：
 * 用侧车给的 `exclusions`（`[{talker, count, mine, theirs, system, byType, byDay}]`）
 * 把数字扣掉，扣不动的地方如实标出来。
 *
 * `counts` 可以缺席（老的缓存没有这一份），或者缺了某一家：那时只有 `topContacts`、
 * 总数与「我/对方/系统」能扣，**曲线与两张直方图原样保留**——并且在返回值的 `degraded`
 * 里标出来，`exclusionNote()` 据此多说一句「按会话的拆分没存下来，曲线没有扣」，
 * 画在「已排除」那一块的说明里（`analytics-blocks.js` 的 `ExcludedBlock`）。
 * 静默保留一份没扣的曲线，比缺一句说明糟得多；反过来说，拆分齐全时 `degraded` 必须是
 * 假，否则那句警告变成天天可见的噪音。
 *
 * @param {object} stats `normalizeStats()` 的结果
 * @param {Iterable<string>|Array<string>|object} excluded 要排除的 talker
 * @param {{ counts?: Record<string, object>, clamp?: boolean }} [options]
 * @returns {object} 新的 stats，多出 `{ excluded: string[], removed: number, clamped: boolean,
 *   degraded: boolean }`
 */
export function applyExclusions(stats, excluded, options = {}) {
  const base = stats && typeof stats === 'object' ? stats : {}
  const set = exclusionSet(excluded)
  const counts = options.counts && typeof options.counts === 'object' ? options.counts : null
  if (set.size === 0) {
    return {
      ...base,
      excluded: [],
      removed: 0,
      clamped: false,
      degraded: false,
    }
  }

  const contributing = (talker) => (counts ? counts[talker] : null)
  // 排行：被排除的**必须离开列表**（它的条数已经进了下面的减法）。
  const topContacts = (Array.isArray(base.topContacts) ? base.topContacts : [])
    .filter((row) => !set.has(row?.talker))
  // 每个被排除的会话：扣多少条？以 `counts` 为准（侧车按会话记的真实条数）。
  //
  // 拿不到 `counts` 里这一家时**只用排行那一行补总数**，直方图与每日曲线都不动：
  // 那一行只知道「它在这个范围内一共多少条」，不知道分在哪天、哪个小时、哪一类。
  // 之前这里把 `{ count }` 当成「完整的一份」塞进 `perTalker`，于是 `degraded` 不置真、
  // 页面不说「曲线没有扣」，而曲线里那些条数明明还在——**一张没人解释的图**，
  // 比少一行更糟。这一条是复审 C3 逼出来的：`degraded` 之所以「只写不读」还能被
  // 门禁放过，是因为真机上它压根没被置真过。
  const perTalker = new Map()
  let degraded = false
  for (const talker of set) {
    const known = contributing(talker)
    if (known && typeof known === 'object') {
      perTalker.set(talker, known)
      continue
    }
    const row = (Array.isArray(base.topContacts) ? base.topContacts : [])
      .find((entry) => entry?.talker === talker)
    // 有排行那一行：只够扣总数与排行的位置；没有：连条数都不知道。
    perTalker.set(talker, row ? { count: countOf(row.count) } : { count: 0 })
    degraded = true
  }

  const limit = typeof base.total === 'number' ? base.total : null
  let removed = 0
  let mine = countOf(base.mine)
  let theirs = countOf(base.theirs)
  let system = countOf(base.system)
  const byType = { ...(base.byType ?? {}) }
  const byHour = Array.isArray(base.byHour) ? base.byHour.slice() : fixedCounts([], 24)
  const byWeekday = Array.isArray(base.byWeekday) ? base.byWeekday.slice() : fixedCounts([], 7)
  const byDay = new Map((Array.isArray(base.byDay) ? base.byDay : [])
    .map((row) => [row.day, countOf(row.count)]))

  for (const one of perTalker.values()) {
    removed += countOf(one.count)
    mine -= countOf(one.mine)
    theirs -= countOf(one.theirs)
    system -= countOf(one.system)
    for (const [type, count] of Object.entries(one.byType ?? {})) {
      if (!Object.hasOwn(byType, type)) continue
      byType[type] = countOf(byType[type]) - countOf(count)
      if (byType[type] <= 0) delete byType[type]
    }
    if (Array.isArray(one.byHour)) {
      for (let hour = 0; hour < 24; hour += 1) byHour[hour] -= countOf(one.byHour[hour])
    }
    if (Array.isArray(one.byWeekday)) {
      for (let index = 0; index < 7; index += 1) byWeekday[index] -= countOf(one.byWeekday[index])
    }
    for (const [day, count] of Object.entries(one.byDay ?? {})) {
      if (!byDay.has(day)) continue
      byDay.set(day, byDay.get(day) - countOf(count))
    }
  }

  // **不越界**：`null` 保持 `null`（见文件头第 3 条）；缺席（`undefined`）也归一成 `null`
  // ——「不知道」只有一种写法，页面不必同时认两种（`normalizeStats` 给的就是 `null`）。
  let clamped = false
  const clamp = (value) => {
    if (value < 0) {
      clamped = true
      return 0
    }
    return value
  }
  let total = typeof base.total === 'number' ? clamp(limit - removed) : null
  mine = clamp(mine)
  theirs = clamp(theirs)
  system = clamp(system)
  for (const key of Object.keys(byType)) {
    byType[key] = clamp(countOf(byType[key]))
    if (byType[key] === 0) delete byType[key]
  }
  const hours = byHour.map(clamp)
  const weekdays = byWeekday.map(clamp)
  const days = [...byDay.entries()]
    .map(([day, count]) => ({ day, count: clamp(count) }))
    .sort((a, b) => compareText(a.day, b.day))
  // 扣成 0 的天不画（与「那天没有消息」同形——它确实没有剩下的消息了）。
  const keptDays = days.filter((row) => row.count > 0)
  // 「这一行扣掉的」比总数还多：说明这份拆分与总数不是同一次扫出来的（`counts` 是旧账）。
  // 总数 settle 到 0、没有负数；`clamped` 记下这件事（曲线照扣，因为账本身就是它给的）。
  if (typeof limit === 'number' && removed > limit) clamped = true
  // `removed` 与「总数真的少了多少」对不上时（缺 `counts`、或总数本来就不全），
  // 说明这份拆分不可信，页面要说「按会话的拆分没存下来」。
  if (!counts) degraded = true

  return {
    ...base,
    total,
    mine,
    theirs,
    system,
    byType,
    byDay: keptDays,
    byHour: hours,
    byWeekday: weekdays,
    topContacts,
    removed,
    excluded: [...set].sort(compareText),
    clamped,
    degraded,
    // 会话数只能**变少**：被排除的会话里可能一个是有消息的会话。扣到 0 为止。
    sessions: clamp(countOf(base.sessions) - perTalker.size),
  }
}

/**
 * 一句话说清「排除了哪几家、少了多少条」；没有排除时返回空串（页面不画）。
 *
 * `degraded` 为真时**一定**再补一句「按会话的拆分没存下来，曲线没有扣」：那种情况下
 * 每日曲线与两张直方图还留着被排除那几家的条数，只说「少了 N 条」会让图上多出来的
 * 一截没人解释（见 `applyExclusions` 的说明）。
 */
export function exclusionNote(stats) {
  const excluded = Array.isArray(stats?.excluded) ? stats.excluded : []
  if (excluded.length === 0) return ''
  const removed = countOf(stats?.removed)
  const head = `已排除 ${excluded.length} 个会话`
  const tail = stats?.total === null || stats?.total === undefined
    ? '（这次扫描不完整，总数不给）'
    : `少了 ${removed} 条`
  const degraded = stats?.degraded === true ? DEGRADED_COPY : ''
  return `${head}，${tail}。${degraded}`
}

/**
 * `degraded` 的那句话，单独给冒烟与页面测。已经拼在 `exclusionNote()` 后面；
 * 导出来是为了让用例能精确地断言「这句话在 / 不在」，不必正则整句。
 */
export const DEGRADED_COPY = '这一家的按会话拆分没存下来，所以曲线没有扣。'

/**
 * 缓存里那一份 → 页面能直接用的一份。**读不出来就返回 `null`**（页面回到欢迎页），
 * 不抛：一个写坏的缓存不该让整页白屏——那是对话页/资源页早已定下的规矩。
 *
 * 校验的重点是 `savedAt`：没有它，「上次分析于 X」就说不出来，那份缓存也就不该被
 * 当成「上次的分析」。
 *
 * @param {unknown} value `cache.read()` 的 `value`
 * @returns {null | { savedAt: number, range: object, excluded: string[], stats: object }}
 */
export function analyticsFromCache(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const savedAt = Number(value.savedAt)
  if (!Number.isFinite(savedAt) || savedAt <= 0) return null
  const stats = normalizeStats(value.stats)
  const range = value.range && typeof value.range === 'object' ? value.range : null
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)) return null
  return {
    savedAt,
    range: {
      start: range.start,
      end: range.end,
      preset: typeof range.preset === 'string' ? range.preset : '',
      startDay: typeof range.startDay === 'string' ? range.startDay : '',
      endDay: typeof range.endDay === 'string' ? range.endDay : '',
      days: Number.isInteger(range.days) ? range.days : 0,
    },
    excluded: [...exclusionSet(value.excluded)].sort(compareText),
    stats,
  }
}

/**
 * 把一份结果写进缓存（`cache.write`）→ 落盘那份 `value`。
 *
 * **写盘失败要抛**（与 `rpc.js` 的 `writeUiPage` 同一条理由）：装作存好了，下次打开
 * 就回到欢迎页，比报错更难查。调用方（`analytics.get` / `analytics.refresh`）会把它
 * 说成「这次统计出来了，但没存下来」——数据照常显示，只有「上次分析于」这一句没有。
 */
export function saveAnalytics(cache, account, view) {
  const stats = normalizeStats(view?.stats)
  const value = {
    savedAt: Math.floor(Number(view?.savedAt) || Date.now()),
    range: view?.range ?? null,
    excluded: [...exclusionSet(view?.excluded)].sort(compareText),
    stats,
  }
  cache.write(account, ANALYTICS_CACHE, value, ANALYTICS_SCHEMA_VERSION)
  return value
}

/** 读缓存（`cache.read`）→ `analyticsFromCache()` 的结果；没有缓存就是 `null`。 */
export function loadAnalytics(cache, account) {
  let stored
  try {
    stored = cache.read(account, ANALYTICS_CACHE, ANALYTICS_SCHEMA_VERSION)
  } catch {
    // 账号名不合法（`safeSegment` 抛）之类：当作没有缓存。**不是**「上次分析于 1970」。
    return null
  }
  return analyticsFromCache(stored)
}

// ---------------------------------------------------------------------------
// 显示格式（Asia/Shanghai，与 `format.js` / `resources.js` 同一套口径）。
// ---------------------------------------------------------------------------

const STAMP_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/**
 * 「上次分析于」那一句里的时间：`2026-11-28 16:20`（毫秒时间戳，按上海）。
 * 不是合法时间就给空串——页面据此不画那一句，而不是画「1970-01-01」。
 */
export function stampText(ms) {
  const value = Number(ms)
  if (!Number.isFinite(value) || value <= 0) return ''
  const map = Object.create(null)
  for (const part of STAMP_FORMATTER.formatToParts(new Date(value))) map[part.type] = part.value
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`
}

/** 消息类型的名字（与 `lib/live/data.js` 的 `messageTypeOf` 同一套中文）。 */
export const TYPE_LABELS = {
  1: '文字',
  3: '图片',
  34: '语音',
  42: '名片',
  43: '视频',
  47: '表情',
  48: '位置',
  49: '链接/文件',
  50: '通话',
  10000: '系统',
}

/**
 * 类型键（侧车给的是数字字符串）→ `{ key, name }`。认不出的给「其它（类型 N）」——
 * **不吞**：吞掉的那一块会让环形图的总和与总数对不上，而画图的人看不出为什么。
 */
export function typeLabel(key) {
  const raw = String(key ?? '')
  const numeric = Number(raw)
  const known = Number.isFinite(numeric) ? TYPE_LABELS[numeric] : undefined
  return known ?? (raw ? `其它（类型 ${raw}）` : '其它')
}

/**
 * 类型分布 → 环形图要的扇区。**按条数降序**；合并相邻的「其它」**只在真的超上限时**，
 * 且合并后的「其它」是**实实在在的合计**（不是估算）——`rest` 告诉页面它包含几类。
 *
 * @param {Record<string, number>} byType
 * @param {{ limit?: number }} [options]
 * @returns {Array<{ key: string, name: string, count: number, rest: number }>}
 */
export function donutSlices(byType, { limit = 6 } = {}) {
  const rows = Object.entries(byType ?? {})
    .map(([key, count]) => ({ key, name: typeLabel(key), count: countOf(count) }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count || compareText(a.key, b.key))
  if (rows.length <= limit) return rows.map((row) => ({ ...row, rest: 0 }))
  const head = rows.slice(0, limit - 1).map((row) => ({ ...row, rest: 0 }))
  const tail = rows.slice(limit - 1)
  head.push({
    key: '__rest__',
    name: '其它',
    count: tail.reduce((sum, row) => sum + row.count, 0),
    rest: tail.length,
  })
  return head
}

/**
 * 每日曲线：把侧车的稀疏日序列铺成**连续的自然日**（缺的那天补 0）。
 *
 * 为什么补：侧车只给有消息的天（`stats.js` 的 `daily` 同一条口径），折线图于是把
 * 「11 月 3 日 → 11 月 9 日」直接连成一条斜线，看起来像「那天聊得挺多」。补 0 之后
 * 曲线上的空档就是真的空档。
 *
 * **两端以范围为准**：给了 `startDay` / `endDay` 就铺满整个范围（「今天」就一个点，
 * 「近 30 天」就 30 个点）；没给就只铺到首尾有消息的那两天之间。
 *
 * @param {Array<{day: string, count: number}>} daily
 * @param {{ startDay?: string, endDay?: string, max?: number }} [options]
 *   `max` 是护栏：超过就只取**最后** `max` 天（最近的那一段），别让一年的日序列
 *   把 SVG 画成几千个点。
 * @returns {Array<{day: string, count: number}>}
 */
export function fillDaily(daily, { startDay, endDay, max = 62 } = {}) {
  // 侧车给的是**对象**（`{'2026-11-28': 72}`），缓存里存的是数组（`[{day, count}]`）：
  // 两种都要认（与 `normalizeStats` 的 `dailyRows` 同一条口径）。只认数组的话，真机上
  // 曲线会整条贴在 0 上——一条看得见、却没人解释得通的空曲线。
  const entries = Array.isArray(daily)
    ? daily.filter((row) => row && typeof row === 'object').map((row) => [row.day, row.count])
    : (daily && typeof daily === 'object' ? Object.entries(daily) : [])
  const known = new Map(entries
    .filter(([day, count]) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
      && Number.isSafeInteger(count) && count >= 0)
    .map(([day, count]) => [day, count]))
  const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  const first = isDay(startDay)
    ? startDay
    : [...known.keys()].sort(compareText)[0] ?? null
  const last = isDay(endDay)
    ? endDay
    : [...known.keys()].sort(compareText).pop() ?? null
  if (!first || !last || first > last) return []
  const days = []
  let cursor = first
  for (let guard = 0; guard < 4000; guard += 1) {
    days.push({ day: cursor, count: known.get(cursor) ?? 0 })
    if (cursor === last) break
    cursor = nextDay(cursor)
    if (cursor > last) break
  }
  return days.length > max ? days.slice(days.length - max) : days
}

/** `'YYYY-MM-DD'` 的下一天（纯日历，跨月/闰年由 `Date.UTC` 负责，与进程时区无关）。 */
export function nextDay(day) {
  const [year, month, date] = String(day).split('-').map(Number)
  const stamp = Date.UTC(year, month - 1, date) + 86_400_000
  const next = new Date(stamp)
  return `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

/** 一句话说「这段时间一共多少条」。`total` 是 `null`（这次没扫全）时**不许**报一个数。 */
export function totalNote(stats) {
  const total = stats?.total
  if (typeof total !== 'number') {
    const rows = countOf(stats?.scanned?.rows)
    return rows > 0
      ? `这次扫到了 ${rows} 条，但没扫全，所以不给总数。`
      : '这次没扫全，所以不给总数。'
  }
  return `这段时间一共 ${total} 条消息。`
}

/** 「我 / 对方 / 系统」那一行。系统消息单独说，因为它既不算我、也不算对方。 */
export function splitLine(stats) {
  const mine = countOf(stats?.mine)
  const theirs = countOf(stats?.theirs)
  const system = countOf(stats?.system)
  const tail = system > 0 ? `，另有 ${system} 条系统消息` : ''
  return `我发了 ${mine} 条，对方 ${theirs} 条${tail}。`
}

/**
 * 页面此刻该显示哪一种「底子」。
 *
 * 与朋友圈页/资源页同一条纪律：**失败先判**，再判有没有账号，最后才判是不是还没查。
 * 反过来（先判账号）会让一个真实的失败（侧车超时、库打不开）永远看不到。
 *
 * @param {object} state
 * @param {'welcome'|'loading'|'ready'|'error'} state.status
 * @param {unknown} [state.error]
 * @param {string|null} [state.account]
 * @returns {'welcome'|'no-account'|'env'|'error'|'loading'|'ready'}
 */
export function pageStage(state) {
  if (state?.status === 'error') {
    const failure = describeFailure(state.error)
    return failure.env ? 'env' : 'error'
  }
  // **账号清单本身读不到**要先于「没有账号」判（终审 C3）：`useAccount` 读失败时 `account` 是
  // `null`，先判 `!account` 就会把「读不到本机微信账号」说成「还没有可以看的微信账号」。
  if (state?.accountStatus === 'error') return 'account-error'
  if (!state?.account) return 'no-account'
  // 欢迎页**先看缓存再看查询**：进来时状态是 `welcome`，点「新的分析」才进 `loading`。
  if (state.status === 'ready') return 'ready'
  if (state.status === 'loading') return 'loading'
  return 'welcome'
}

/**
 * 缓存对账：缓存里那份统计属于哪个范围、排除了谁 —— 与**当前选中**的范围对不上时，
 * 页面要说清楚「你看到的这份是 X 的，不是你现在选的 Y」。
 *
 * 返回 `{ stale, note }`：`stale` 为真时 `note` 会点名两边的区别。
 */
export function cacheMismatch(cached, range, excluded, { where = 'welcome' } = {}) {
  if (!cached) return { stale: false, note: '' }
  const parts = []
  if (range && cached.range && (cached.range.start !== range.start || cached.range.end !== range.end)) {
    parts.push(`这份是「${cached.range.startDay || '?'} 至 ${cached.range.endDay || '?'}」，你现在选的是「${range.startDay || '?'} 至 ${range.endDay || '?'}」`)
  }
  const was = new Set(cached.excluded ?? [])
  const now = exclusionSet(excluded)
  const same = was.size === now.size && [...was].every((talker) => now.has(talker))
  if (!same) parts.push('排除的会话与上次不一样')
  if (parts.length === 0) return { stale: false, note: '' }
  // 两句的**去向不一样**：欢迎页上是「还没画」，让用户点「新的分析」；结果区里是「已经画了
  // 旧的那一份」，点「新的分析」会换掉它——那里说的是「等这次的数字回来」（终审 C4）。
  const hint = where === 'result'
    ? '上面的数字是这一段的；这次的结果回来之后会自动换成新的。'
    : '点「新的分析」按现在的条件重算一次。'
  return { stale: true, note: `${parts.join('；')}。${hint}` }
}

/**
 * 按名字给联系人一句话（排行与排除控件共用）。
 *
 * ## 规则（2026-12-02 重写）
 *
 * `name` 有就用 `name`——**不管它和 `talker` 是否相同**。
 *
 * 原来的规则是「`name === talker` 就说未命名」，那是按**会话行**的语义写的：
 * 会话的 `talker` 是会话 id（`wxid_xxx` / `xxx@chatroom`），名字与 id 相同确实意味着
 * "没取到名字"。
 *
 * 但 `live_stats` 的 `topContacts` **不是会话行**：它的 `talker` 字段装的是
 * **发送人显示名**（侧车 `{"talker": t, "name": t}`，`t` 来自 `Name2Id` 反解）。
 * 于是 `name === talker` 永远成立，五个人全被显示成「未命名」——
 * 用户截图里那一列「未命名」就是这么来的，名字其实一直在数据里。
 *
 * 现在只把"看着像 id"的当作没名字：`wxid_…`、`…@chatroom`、`gh_…`、纯数字。
 * 真名字（哪怕和 talker 字符串相同）照常显示。
 */
const ID_PATTERN = /^(wxid_[0-9a-zA-Z]+|gh_[0-9a-zA-Z]+|\d+@chatroom|[0-9a-f]{32})$/u

/** 这个字符串看着像标识（wxid / 群号 / 公众号）而不是人名吗？ */
export function looksLikeId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value.trim())
}

export function contactLabel(row) {
  const name = typeof row?.name === 'string' ? row.name.trim() : ''
  const talker = typeof row?.talker === 'string' ? row.talker.trim() : ''
  // 有名字、且**看着像人名**（不是 wxid / 群号 / 公众号）→ 用它。
  //
  // 这里不再要求 `name !== talker`：`topContacts` 的形状是 `{talker: 人名, name: 人名}`，
  // 两者相同是**正常**的，而旧规则把它判成"没名字"，于是整列「未命名」。
  // 真正该判成没名字的是"名字字段里装的是 id"——那就用 `looksLikeId` 判。
  if (name && !looksLikeId(name)) return { text: name, title: name }
  // 没真名：talker 是人名就用它（`topContacts` 那种只有名字的形状）。
  if (talker && !looksLikeId(talker)) return { text: talker, title: talker }
  // 两个都是 id / 都空：说未命名，把 id 留给 title（悬停能看到）。
  return { text: '未命名', title: talker || name || '未命名' }
}
