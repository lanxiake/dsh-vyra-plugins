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
//   2. `fromMe === true` 才算「我发的」；
//   3. 群里 `sender` 为空的**归 unknown**，绝不并进群自己（单聊归 `talker`）；
//   4. `type === 'system'` 计入总数与 `byType`，但**不计入** mine / theirs；
//   5. 年、日按 **Asia/Shanghai** 算；
//   6. 小时 0–23，星期 0–6（周日 = 0）；
//   7. 结果与进程时区无关（本文件从不读 `TZ`，也不调 `getTimezoneOffset()`）。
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
 * 把 unix 秒换成 Asia/Shanghai 的墙上时间各字段。
 *
 * 每次只 format 一次再拆 parts：一次 `formatToParts` 就够，别为年/月/日各读一遍。
 * 非有限数或非数字一律抛错——静默当成 0 会把坏数据算进 `1970-01-01`。
 */
function partsOf(ts) {
  const seconds = typeof ts === 'number' ? ts : Number(ts)
  if (!Number.isFinite(seconds)) throw new TypeError(`时间戳不合法：${JSON.stringify(ts)}`)
  const map = Object.create(null)
  for (const part of FORMATTER.formatToParts(new Date(seconds * 1000))) {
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
 * 聚合一批消息，得到三页共用的数字。
 *
 * @param {Array<object>} messages 归一后的消息（形状见文件头）
 * @param {{ me?: string }} [options] `me` 只用于将来按 wxid 判定「我」，当前 `fromMe` 已是权威
 * @returns {{
 *   total: number, sessions: number, mine: number, theirs: number, system: number,
 *   byHour: number[], byWeekday: number[], byType: Record<string, number>,
 *   topContacts: Array<{ talker: string, name: string, count: number }>,
 *   daily: Array<{ day: string, count: number }>,
 * }}
 */
export function aggregate(messages, { me } = {}) {
  void me // 见 doc：`fromMe` 已是归一层的结论，这里不再二次判定

  const byHour = Array(24).fill(0)
  const byWeekday = Array(7).fill(0)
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

    const parts = partsOf(message.time)
    byHour[parts.hour] += 1
    byWeekday[parts.weekday] += 1

    const day = ymd(parts)
    perDay.set(day, (perDay.get(day) ?? 0) + 1)

    const contact = contactOf(message)
    const name = typeof message.name === 'string' ? message.name : ''
    const entry = perContact.get(contact)
    if (entry) {
      entry.count += 1
      // 名字哪一条先到不确定：只补第一次见到的非空值，后来的空值不许把已有名字抹掉。
      if (!entry.name && name) entry.name = name
    } else {
      perContact.set(contact, { count: 1, name })
    }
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

  return {
    total,
    sessions: talkers.size,
    mine,
    theirs,
    system,
    byHour,
    byWeekday,
    // 转回普通对象：`Object.create(null)` 不继承 `toString` 等键，页面里拿它当普通对象
    // 用容易踩坑；测试里的 deepEqual 也更直观。
    byType: { ...byType },
    topContacts,
    daily,
  }
}
