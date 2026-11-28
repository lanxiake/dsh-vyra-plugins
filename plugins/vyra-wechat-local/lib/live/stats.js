// 聊天分析 / 年度报告 / 我的足迹三页**共用的那一份数字**。
//
// 三页统计的是同一批消息。数字只要各算各的，页面之间就会互相打架——同一段时间，
// 分析页说 100 条、年度报告说 96 条，用户没法判断哪个对。所以聚合规则只此一份：
// 页面（Task 11/12/13）只从这里取数，不自己数。
//
// **纯模块**：不读文件、不调侧车、不碰网络、不读配置。输入是一个已经归一好的消息数组，
// 输出是一组数字。这样它才能在单元测试里逐条钉住规则，也能在前端复算。
//
// 消息形状（Task 5 的 `data.js` 归一后保证）：
//   { talker, localId, time, fromMe, type, sender, name? }
//
// 规则（设计文档 §4）：
//   1. 唯一性按 `talker + localId`——不同会话里同号的两条是两条消息；
//   2. `fromMe === true` 才算「我发的」（`1` / `'true'` 都不算）；
//   3. 群里 `sender` 为空的**归 unknown**，绝不并进群自己（单聊归 `talker`）；
//   4. `type === 'system'` 计入总数与 `byType`，但**不计入** mine / theirs；
//   5. 年、日按 **Asia/Shanghai** 算；
//   6. 小时 0–23，星期 0–6（周日 = 0）；
//   7. 结果与进程时区无关（本文件从不读 `TZ`，也不调 `getTimezoneOffset()`）。
//
// **确定性**：同一批消息（不管数组顺序如何）必须得到完全相同的输出——键序、排行序、
// 名字都一样。页面每次刷新重画时图表不能翻来覆去。
//
// 实现口径：时区只走 `Intl.DateTimeFormat` 的**显式** `timeZone`，绝不依赖进程本地时区。
// `formatToParts` 取到的正是「那一瞬间在 Asia/Shanghai 的墙上时间」，所以 `TZ=UTC` 也好、
// `TZ=America/New_York` 也好，同一毫秒永远落在同一个桶里。

/** 全插件统一的时区：东八区，无夏令时，无需 `TZ`。 */
export const TIME_ZONE = 'Asia/Shanghai'

/** 群里拿不到发送人时的归属名。 */
export const UNKNOWN_CONTACT = 'unknown'

/** 群会话 id 的后缀：`<数字>@chatroom`。单聊的 talker 是 wxid 或 gh_ 开头的公众号。 */
const GROUP_SUFFIX = '@chatroom'

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/**
 * 秒与毫秒的分界。`1e12` 秒 ≈ 公元 33658 年，任何真实消息都到不了；
 * 而毫秒时间戳的现值（约 1.7e12）正好越过它。把毫秒当秒算会得出「58009 年」这种
 * **看起来像真的**的错值，所以宁可报错也不静默接受。
 */
const MILLISECONDS_THRESHOLD = 1e12

// `hourCycle: 'h23'` 让午夜是 `00` 而不是 `24`——`en-US` 的默认 `h24` 会把 00:30 写成 24:30，
// 直接算错小时桶。`en-CA` 的 `YYYY-MM-DD` 数字段顺序只用作兜底，日期一律按 parts 逐段拼。
const FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
})

/**
 * 校验时间戳：只接受 number（秒），且必须在 `[0, 1e12)`。
 *
 * 为什么不 `Number(ts)` 宽容一把：`Number(null)` 是 `0`（1970-01-01）、
 * `Number('1768449600')` 是合法数字——两者都会把坏数据悄悄算进某一年的桶里。
 * 归一层的契约是 number，越界与类型错都该**当场**炸，而不是给一个像模像样的年。
 */
function toSeconds(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) {
    throw new TypeError(`时间戳必须是有限的 unix 秒（number），收到 ${describe(ts)}`)
  }
  if (ts >= MILLISECONDS_THRESHOLD) {
    throw new TypeError(`时间戳疑似是毫秒（${ts}）：这里要求 unix 秒，请除以 1000`)
  }
  if (ts < 0) throw new TypeError(`时间戳不能是负数：${ts}`)
  return ts
}

/**
 * 报错里用：把任意值描成一句短的。
 *
 * **不能用 `JSON.stringify(value) ?? String(value)`**：`JSON.stringify(NaN)` 与
 * `JSON.stringify(Infinity)` 都返回**字符串 `"null"`**（不是 undefined），于是调用方
 * 传 `NaN` 会收到「收到 null」——正好毁掉这个 guard 存在的唯一理由（说清传错了什么）。
 * 所以 `NaN` / `±Infinity` / `BigInt` 先单独认出来。
 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value) // 含 ±Infinity
  if (typeof value === 'bigint') return `${value}n`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * 把 unix 秒换成 Asia/Shanghai 的墙上时间各字段。
 *
 * 每次只 format 一次再拆 parts：一次 `formatToParts` 就够，别为年/月/日各读一遍。
 */
function partsOf(ts) {
  const map = Object.create(null)
  for (const part of FORMATTER.formatToParts(new Date(toSeconds(ts) * 1000))) {
    map[part.type] = part.value
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    weekday: WEEKDAY_INDEX[map.weekday],
  }
}

/** 四个字段拼成 `'YYYY-MM-DD'`（年份不足四位补零，同 `Date#toISOString` 的写法）。 */
function ymd({ year, month, day }) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** unix 秒 → 该瞬间在 Asia/Shanghai 的年份。 */
export function yearOf(ts) {
  return partsOf(ts).year
}

/** unix 秒 → `'YYYY-MM-DD'`（Asia/Shanghai）。 */
export function dayKey(ts) {
  return ymd(partsOf(ts))
}

/** unix 秒 → 小时 0–23（Asia/Shanghai）。 */
export function hourOf(ts) {
  return partsOf(ts).hour
}

/** unix 秒 → 星期 0–6，周日为 0（Asia/Shanghai）。 */
export function weekdayOf(ts) {
  return partsOf(ts).weekday
}

/**
 * 一条消息归给谁。
 *
 * **单聊**里 `sender` 本来就是空的（对方就是会话本身），所以归属就是 `talker`。
 * **群**里 `talker` 是群号、`sender` 才是说话的人——拿群号当联系人，排行里就会出现
 * 「某个群说了 5000 句」。群的 `sender` 为空（撤回、系统提示、拿不到成员信息）时归
 * `unknown`，**不**回落到群号：宁可承认不知道，也不把陌生人的话记到群头上。
 *
 * 判定群看 id 后缀而不是「sender 是否为空」：单聊也可能带 sender，群也可能没带。
 */
function contactOf(message) {
  const talker = String(message.talker ?? '')
  if (!talker.endsWith(GROUP_SUFFIX)) return talker
  const sender = typeof message.sender === 'string' ? message.sender.trim() : ''
  return sender || UNKNOWN_CONTACT
}

/** 按码位比较（`<` / `>`），不受 `localeCompare` 的区域设置影响。 */
function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * 名字取哪一条：**时间晚的赢，同一时间按 `localId` 大的赢**。
 *
 * 不用「先见到的非空值」：`live_contacts` 是懒加载的，早期消息没有 `name`、后来才带上，
 * 「先到先赢」会让结论取决于数组顺序（同一批数据换个顺序，联系人可能显示 wxid，
 * 也可能显示真名）。时间是最接近「谁更新」的、与顺序无关的依据。
 * 空名字（含全空白）不参与竞争——它不是「更晚的名字」，只是「没有名字」。
 *
 * 每个归属只存**当前胜者**的 `(time, localId)`；还没有名字时是 `null`，第一条带名字的直接赢。
 */
function isLaterCandidate(candidate, current) {
  if (!current) return true
  if (candidate.time !== current.time) return candidate.time > current.time
  return candidate.localId > current.localId
}

/**
 * 聚合一批消息，得到三页共用的数字。
 *
 * @param {Array<object>} messages 归一后的消息（形状见文件头）
 * @returns {{
 *   total: number, sessions: number, mine: number, theirs: number, system: number,
 *   byHour: number[], byWeekday: number[], byType: Record<string, number>,
 *   topContacts: Array<{ talker: string, name: string, count: number }>,
 *   daily: Array<{ day: string, count: number }>,
 * }}
 */
export function aggregate(messages) {
  const byHour = Array(24).fill(0)
  const byWeekday = Array(7).fill(0)
  // 原型为 null：`type` 可能是 `__proto__` / `constructor` / `toString`，
  // 用普通对象会把它们写到原型上，键消失且合计 < total。
  const byType = Object.create(null)
  const perContact = new Map()
  const perDay = new Map()
  const talkers = new Set()
  const seen = new Set()

  let total = 0
  let mine = 0
  let theirs = 0
  let system = 0

  for (const message of messages ?? []) {
    const time = toSeconds(message.time)

    // 规则 1：唯一键是 talker + localId。用 NUL 分隔，避免 ('a1', 2) 与 ('a', 12) 撞键。
    const key = `${message.talker}\u0000${message.localId}`
    if (seen.has(key)) continue
    seen.add(key)

    total += 1
    // 会话数只数去重后的 talker：重复消息不该多算出一个会话。
    talkers.add(message.talker)

    // 规则 4：系统消息进总数与 byType，但不进 mine / theirs。
    const type = typeof message.type === 'string' && message.type ? message.type : 'other'
    byType[type] = (byType[type] ?? 0) + 1
    if (type === 'system') system += 1
    else if (message.fromMe === true) mine += 1
    else theirs += 1

    const parts = partsOf(time)
    byHour[parts.hour] += 1
    byWeekday[parts.weekday] += 1

    const day = ymd(parts)
    perDay.set(day, (perDay.get(day) ?? 0) + 1)

    const contact = contactOf(message)
    const entry = perContact.get(contact) ?? { count: 0, name: '', winner: null }
    entry.count += 1
    const name = typeof message.name === 'string' ? message.name.trim() : ''
    const candidate = { time, localId: message.localId ?? 0 }
    if (name && isLaterCandidate(candidate, entry.winner)) {
      entry.name = name
      entry.winner = candidate
    }
    perContact.set(contact, entry)
  }

  const topContacts = [...perContact.entries()]
    .map(([talker, entry]) => ({
      talker,
      name: entry.name || talker, // 名字缺省就回落 talker：空串在页面上是一行空白
      count: entry.count,
    }))
    // 条数降序；同数按 talker 升序——否则排行顺序取决于输入顺序，每次刷新都可能变。
    .sort((a, b) => b.count - a.count || compareText(a.talker, b.talker))

  // 只列有消息的天，按日期升序；空档不补（最长连续记录由 Task 12 自己在有空洞的序列上算）。
  const daily = [...perDay.entries()]
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => compareText(a.day, b.day))

  // 键**排过序**：`byType` 的键按首次出现顺序插入的话，同一批消息换个输入顺序，
  // 页面画出来的类型分布图就会换一种排列——数字对、图在抖。类型名是固定的小集合，
  // 按码位排序最省事，也不受区域设置影响。
  const byTypeSorted = Object.create(null)
  for (const type of Object.keys(byType).sort(compareText)) byTypeSorted[type] = byType[type]

  return {
    total,
    sessions: talkers.size,
    mine,
    theirs,
    system,
    byHour,
    byWeekday,
    byType: byTypeSorted,
    topContacts,
    daily,
  }
}
