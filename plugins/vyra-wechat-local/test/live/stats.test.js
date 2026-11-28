// `lib/live/stats.js` —— 聊天分析 / 年度报告 / 我的足迹三页**共用的那份数字**。
//
// 这三个页面统计的是同一批消息。数字只要各算各的，页面之间就会互相打架，
// 所以规则逐条钉在这里：每条规则一个用例，改坏了哪条就红哪条。
//
// 消息形状（Task 5 的 `data.js` 归一后保证是这个形状）：
//   { talker, localId, time, fromMe, type, sender, name? }

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aggregate, yearOf, dayKey, hourOf, weekdayOf } from '../../lib/live/stats.js'

/** 2026-01-15 12:00 Asia/Shanghai，即 04:00Z。 */
const NOON = Date.UTC(2026, 0, 15, 4, 0, 0) / 1000

/** 造一条消息；默认是「2026-01-15 12:00 沪、对方发的单聊文本」。 */
function msg(overrides = {}) {
  return {
    talker: 'wxid_a',
    localId: 1,
    time: NOON,
    fromMe: false,
    type: 'text',
    sender: '',
    ...overrides,
  }
}

/** 单聊消息：单聊里 `sender` 本来就是空串，归属就是 talker。 */
function dm(overrides = {}) {
  return msg({ sender: undefined, ...overrides })
}

/** 群消息：群里说话的人看 `sender`。 */
function group(talker, sender, overrides = {}) {
  return msg({ talker, sender, ...overrides })
}

/** 上海本地时刻 → unix 秒。 */
function shanghai(y, mo, d, h = 12, mi = 0, s = 0) {
  return Date.UTC(y, mo, d, h - 8, mi, s) / 1000
}

const sum = (record) => Object.values(record).reduce((a, b) => a + b, 0)

test('talker+localId 重复只算一次；不同 talker 的同号消息是两条', () => {
  const messages = [
    dm({ localId: 1 }),
    dm({ localId: 1 }), // 完全重复
    dm({ localId: 1, talker: 'wxid_b' }), // 同一个 localId，但另一个会话
    dm({ localId: 2 }),
  ]
  const stats = aggregate(messages)
  assert.equal(stats.total, 3, '应按 talker+localId 去重，而不是按 localId')
  assert.equal(stats.sessions, 2)
})

test('type === system 计入 total 与 byType，但不计入 mine/theirs', () => {
  const messages = [
    dm({ localId: 1, fromMe: true }),
    dm({ localId: 2, fromMe: false }),
    // 系统消息若实现成「不是我就算 theirs」，这里就会变成 2。
    dm({ localId: 3, fromMe: false, type: 'system' }),
  ]
  const stats = aggregate(messages)
  assert.equal(stats.total, 3)
  assert.equal(stats.system, 1)
  assert.equal(stats.mine, 1)
  assert.equal(stats.theirs, 1, '系统消息不得变成「对方发的」')
  assert.equal(stats.byType.system, 1, 'byType 要数 system')
  assert.equal(stats.mine + stats.theirs + stats.system, stats.total)
})

test('群里 sender 为空的归到 unknown，绝不并进群本身', () => {
  const groupId = '123456@chatroom'
  const messages = [
    group(groupId, 'wxid_x', { localId: 1 }),
    group(groupId, '', { localId: 2 }), // 撤回 / 系统 / 拿不到成员信息
    group(groupId, '   ', { localId: 3 }), // 只有空白也算拿不到
    dm({ talker: 'wxid_a', localId: 1 }), // 单聊：没有 sender 是常态
  ]
  const stats = aggregate(messages)
  const who = Object.fromEntries(stats.topContacts.map((c) => [c.talker, c.count]))
  assert.equal(who.unknown, 2, '群里 sender 为空的 2 条')
  assert.equal(who.wxid_x, 1)
  assert.equal(who.wxid_a, 1, '单聊归到 talker')
  assert.equal(who[groupId], undefined, '群自己不应出现在联系人排行里')
  assert.deepEqual(
    stats.topContacts.map((c) => c.talker),
    ['unknown', 'wxid_a', 'wxid_x'],
    '同数时按 talker 升序',
  )
})

test('时区与进程无关：TZ 改成 UTC / America/New_York / Asia/Shanghai 结果一致', () => {
  const messages = [
    msg({ localId: 1, time: Date.UTC(2026, 0, 15, 4, 0, 0) / 1000 }), // 12:00 沪
    msg({ localId: 2, time: Date.UTC(2025, 11, 31, 16, 0, 0) / 1000 }), // 2026-01-01 00:00 沪
    msg({ localId: 3, time: Date.UTC(2025, 11, 31, 15, 59, 59) / 1000 }), // 2025-12-31 23:59:59 沪
  ]
  const original = process.env.TZ
  const results = []
  try {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = tz
      results.push(JSON.stringify({
        stats: aggregate(messages),
        year: messages.map((m) => yearOf(m.time)),
        day: messages.map((m) => dayKey(m.time)),
        hour: messages.map((m) => hourOf(m.time)),
        weekday: messages.map((m) => weekdayOf(m.time)),
      }))
    }
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
  assert.equal(results[1], results[0], 'America/New_York 与 UTC 必须得出同一结果')
  assert.equal(results[2], results[0], 'Asia/Shanghai 与 UTC 必须得出同一结果')
  // 再钉死具体值：跨年那一刻按上海算。
  const parsed = JSON.parse(results[0])
  assert.deepEqual(parsed.day, ['2026-01-15', '2026-01-01', '2025-12-31'])
  assert.deepEqual(parsed.year, [2026, 2026, 2025])
})

// ---------------------------------------------------------------------------
// 逐条钉住实现容易算错的规则
// ---------------------------------------------------------------------------

test('byType 把每种类型都数上，包括 system 与 other', () => {
  const types = ['text', 'text', 'image', 'video', 'voice', 'file', 'link', 'system', 'other']
  const messages = types.map((type, i) => msg({ localId: i + 1, type }))
  const { byType } = aggregate(messages)
  // 逐项比，不比键序——键序有它自己的用例（见下一个）。
  for (const type of new Set(types)) {
    assert.equal(byType[type], types.filter((t) => t === type).length, `byType.${type}`)
  }
  assert.equal(Object.keys(byType).length, new Set(types).size, '不多出别的键')
  assert.equal(sum(byType), types.length)
  assert.equal(sum(byType), aggregate(messages).total)
})

test('byType 的键序与输入顺序无关', () => {
  const types = ['text', 'image', 'video', 'voice', 'file', 'link', 'system', 'other']
  const forward = types.map((type, i) => msg({ localId: i + 1, type }))
  const backward = [...forward].reverse()
  const a = aggregate(forward).byType
  const b = aggregate(backward).byType
  assert.deepEqual(Object.keys(a), Object.keys(b), '同一批类型换个输入顺序，键序必须一致')
  assert.deepEqual(Object.keys(a), [...types].sort(), '键序是排好序的类型名')
  // 与「数组 vs 对象」无关的另一种写法也一样。
  assert.deepEqual(Object.keys(aggregate([...backward, ...forward]).byType), Object.keys(a))
})

test('type 是 __proto__ / constructor / toString 之类也不丢，合计仍等于 total', () => {
  const types = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'text']
  const stats = aggregate(types.map((type, i) => msg({ localId: i + 1, type })))
  assert.equal(stats.total, 5)
  assert.equal(sum(stats.byType), stats.total, '原型上的键不得让条数凭空消失')
  assert.equal(stats.byType['__proto__'], 1)
  assert.equal(stats.byType.constructor, 1)
  assert.equal(stats.byType.toString, 1)
  assert.equal(stats.byType.hasOwnProperty, 1)
  // 原型没被污染，读一个不存在的类型仍然是 undefined 而不是继承来的函数。
  assert.equal(stats.byType.valueOf, undefined)
})

test('联系人排行同数时按 talker 升序，与输入顺序无关', () => {
  const messages = [
    msg({ talker: 'wxid_b', localId: 1 }),
    msg({ talker: 'wxid_a', localId: 1 }),
    msg({ talker: 'wxid_c', localId: 1 }),
    msg({ talker: 'wxid_c', localId: 2 }),
    group('999@chatroom', '', { localId: 1 }), // 归 unknown，与 wxid_* 同数
  ]
  const ordered = aggregate(messages).topContacts.map((c) => c.talker)
  // 「unknown」 按码位排在 wxid_* 之前（'u' < 'w'），这是 ASCII 升序、也是默认 sort 的顺序。
  assert.deepEqual(ordered, ['wxid_c', 'unknown', 'wxid_a', 'wxid_b'], 'wxid_c 两条在前，其余按 talker 升序')

  // 换个输入顺序，排行不许变。
  const shuffled = [messages[3], messages[0], messages[4], messages[2], messages[1]]
  assert.deepEqual(aggregate(shuffled).topContacts.map((c) => c.talker), ordered)
})

test('sessions 只数去重后的 talker：全是重复消息也只是一个会话', () => {
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1 }),
    dm({ talker: 'wxid_a', localId: 1 }),
    dm({ talker: 'wxid_a', localId: 1 }),
  ])
  assert.equal(stats.total, 1)
  assert.equal(stats.sessions, 1, '重复消息不得多算出一个会话')
})

// 这个 fixture 是评审给的：它**不能**杀死「去重前记 talker」的变异（那是等价变异，见报告 I3），
// 但它是「sessions 与 total 去重口径一致」这一契约的直接钉子——会话数不得回落到原始数组长度。
test('sessions 与去重后的 total 同口径：[A/1, A/1, B/1] 是两个会话', () => {
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1 }),
    dm({ talker: 'wxid_a', localId: 1 }), // 重复
    dm({ talker: 'wxid_b', localId: 1 }),
  ])
  assert.equal(stats.total, 2)
  assert.equal(stats.sessions, 2)
  // 照着原始数组（3 条）数就会得到 3；照着未去重的 talker 序列数也还是 2，
  // 所以这条专门钉「不按原始条数算会话」。
  assert.notEqual(stats.sessions, 3)
})

test('上海的本地 00:00:00 与 23:59:59 同属一天', () => {
  const midnight = Date.UTC(2026, 2, 1, 16, 0, 0) / 1000 // 2026-03-02 00:00 沪
  const lastSecond = Date.UTC(2026, 2, 2, 15, 59, 59) / 1000 // 2026-03-02 23:59:59 沪
  assert.equal(dayKey(midnight), '2026-03-02')
  assert.equal(dayKey(lastSecond), '2026-03-02')
  // 两侧的邻居必须换天，否则「同属一天」是空话。
  assert.equal(dayKey(midnight - 1), '2026-03-01')
  assert.equal(dayKey(lastSecond + 1), '2026-03-03')

  const stats = aggregate([
    msg({ localId: 1, time: midnight }),
    msg({ localId: 2, time: lastSecond }),
  ])
  assert.deepEqual(stats.daily, [{ day: '2026-03-02', count: 2 }])
})

test('daily 只列有消息的天，按日期升序，不补空档', () => {
  const stats = aggregate([
    msg({ localId: 1, time: shanghai(2026, 0, 10, 9) }),
    msg({ localId: 2, time: shanghai(2026, 0, 3, 9) }),
    msg({ localId: 3, time: shanghai(2026, 0, 3, 21) }),
  ])
  assert.deepEqual(stats.daily, [
    { day: '2026-01-03', count: 2 },
    { day: '2026-01-10', count: 1 },
  ])
})

test('daily 按日期排，不按条数排', () => {
  // 让「日期序」与「条数序」故意相反：早的那天 1 条，晚的那天 3 条。
  // 若实现成 .sort((a, b) => b.count - a.count)，这里就会翻过来。
  const stats = aggregate([
    msg({ localId: 1, time: shanghai(2026, 0, 1, 9) }),
    msg({ localId: 2, time: shanghai(2026, 0, 5, 9) }),
    msg({ localId: 3, time: shanghai(2026, 0, 5, 10) }),
    msg({ localId: 4, time: shanghai(2026, 0, 5, 11) }),
  ])
  assert.deepEqual(stats.daily, [
    { day: '2026-01-01', count: 1 },
    { day: '2026-01-05', count: 3 },
  ])
})

test('hourOf 0–23、weekdayOf 0–6（周日为 0）', () => {
  assert.equal(hourOf(shanghai(2026, 0, 15, 0)), 0)
  assert.equal(hourOf(shanghai(2026, 0, 15, 23)), 23)
  // 2026-01-12 是周一，…，2026-01-18 是周日。
  assert.equal(weekdayOf(shanghai(2026, 0, 12, 12)), 1)
  assert.equal(weekdayOf(shanghai(2026, 0, 17, 12)), 6)
  assert.equal(weekdayOf(shanghai(2026, 0, 18, 12)), 0)

  const stats = aggregate([
    msg({ localId: 1, time: shanghai(2026, 0, 15, 0) }),
    msg({ localId: 2, time: shanghai(2026, 0, 15, 23) }),
    msg({ localId: 3, time: shanghai(2026, 0, 18, 12) }),
  ])
  assert.equal(stats.byHour.length, 24)
  assert.equal(stats.byWeekday.length, 7)
  assert.equal(stats.byHour[0], 1)
  assert.equal(stats.byHour[23], 1)
  assert.equal(stats.byWeekday[0], 1, '周日落在 0 号桶')
  assert.equal(stats.byWeekday.reduce((a, b) => a + b, 0), stats.total)
})

test('topContacts 按条数降序，name 缺省时回落 talker', () => {
  const messages = [
    dm({ talker: 'wxid_a', localId: 1, name: '阿明' }),
    dm({ talker: 'wxid_a', localId: 2, name: '阿明' }),
    dm({ talker: 'wxid_b', localId: 1 }), // 没有 name
  ]
  const stats = aggregate(messages)
  assert.deepEqual(stats.topContacts, [
    { talker: 'wxid_a', name: '阿明', count: 2 },
    { talker: 'wxid_b', name: 'wxid_b', count: 1 },
  ])
})

// --- name 的解析：**按时间**取，不按到达顺序 -------------------------------
//
// 真实触发场景：`live_contacts` 是懒加载的，早期消息没有 `name`，后面某条才带上。
// 「第一个非空值留着」会让名字取决于哪条消息先落进数组，同一批数据换个顺序结论就变。

test('name 后面才到也能补上（晚到的那条带名字）', () => {
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1, time: shanghai(2026, 0, 10, 9) }),
    dm({ talker: 'wxid_a', localId: 2, time: shanghai(2026, 0, 12, 9), name: '阿明' }),
  ])
  assert.deepEqual(stats.topContacts, [{ talker: 'wxid_a', name: '阿明', count: 2 }])
})

test('name 先到、后面无名字也不会被抹掉', () => {
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1, time: shanghai(2026, 0, 10, 9), name: '阿明' }),
    dm({ talker: 'wxid_a', localId: 2, time: shanghai(2026, 0, 12, 9) }),
  ])
  assert.deepEqual(stats.topContacts, [{ talker: 'wxid_a', name: '阿明', count: 2 }])
})

test('同一个会话里两个不同的名字：时间晚的那个赢', () => {
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1, time: shanghai(2026, 0, 10, 9), name: '旧名' }),
    dm({ talker: 'wxid_a', localId: 2, time: shanghai(2026, 0, 12, 9), name: '新名' }),
  ])
  assert.equal(stats.topContacts[0].name, '新名')

  // 反过来排输入：结论不变（这就是「按时间」而不是「按到达顺序」的意思）。
  const reversed = aggregate([
    dm({ talker: 'wxid_a', localId: 2, time: shanghai(2026, 0, 12, 9), name: '新名' }),
    dm({ talker: 'wxid_a', localId: 1, time: shanghai(2026, 0, 10, 9), name: '旧名' }),
  ])
  assert.equal(reversed.topContacts[0].name, '新名')
})

test('同一时间戳的两个名字：localId 大的赢', () => {
  const at = shanghai(2026, 0, 10, 9)
  for (const localIdOrder of [[1, 2], [2, 1]]) {
    const stats = aggregate(localIdOrder.map((localId) => dm({
      talker: 'wxid_a',
      localId,
      time: at,
      name: localId === 2 ? '后一条' : '前一条',
    })))
    assert.equal(stats.topContacts[0].name, '后一条', `localId 顺序 ${localIdOrder.join('→')}`)
  }
})

test('空名字与不存在的名字都不参与：全都没有就回落 talker', () => {
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1, name: '' }),
    dm({ talker: 'wxid_a', localId: 2, name: '   ' }),
    dm({ talker: 'wxid_a', localId: 3 }),
  ])
  assert.deepEqual(stats.topContacts, [{ talker: 'wxid_a', name: 'wxid_a', count: 3 }])
})

test('fromMe 只认 === true：1 / "true" / 真值对象都不算我发的', () => {
  const stats = aggregate([
    dm({ localId: 1, fromMe: true }),
    dm({ localId: 2, fromMe: 1 }),
    dm({ localId: 3, fromMe: 'true' }),
    dm({ localId: 4, fromMe: {} }),
    dm({ localId: 5, fromMe: false }),
  ])
  assert.equal(stats.mine, 1, '只有严格的 true 算我发的')
  assert.equal(stats.theirs, 4, '其余都算对方发的——而不是被忽略')
  assert.equal(stats.mine + stats.theirs, stats.total)
})

test('time 为 null / undefined / 字符串数字 / 毫秒时间戳都拒绝，不悄悄落到 1970', () => {  // null 会被 Number(null) 变成 0 → 1970-01-01；这是最隐蔽的一种。
  for (const time of [null, undefined]) {
    assert.throws(() => aggregate([dm({ time })]), TypeError, `time=${String(time)} 必须抛错`)
    assert.throws(() => dayKey(time), TypeError)
    assert.throws(() => yearOf(time), TypeError)
    assert.throws(() => hourOf(time), TypeError)
    assert.throws(() => weekdayOf(time), TypeError)
  }
  // 字符串数字同样拒绝：归一层的契约是 number，放宽会让 '1768449600' 与 1768449600 混着算。
  assert.throws(() => dayKey('1768449600'), TypeError)
  // 布尔也不行：`Number(null)` 会变 0、`Number(false)` 也是 0，都静默落到 1970-01-01。
  for (const time of [false, true, '', '0', {}, []]) {
    assert.throws(() => dayKey(time), TypeError, `dayKey(${JSON.stringify(time)}) 必须抛错`)
    assert.throws(() => aggregate([dm({ time })]), TypeError, `aggregate 的 time=${JSON.stringify(time)} 必须抛错`)
  }

  // 毫秒时间戳：1768449600000 若当秒算会得到 58009 年——看起来像真的，所以必须明确拒绝。
  assert.equal(dayKey(1768449600), '2026-01-15')
  assert.throws(() => dayKey(1768449600 * 1000), /毫秒/)
  assert.throws(() => aggregate([dm({ time: 1768449600 * 1000 })]), /毫秒/)

  // 边界：恰好 1e12 秒以内的正常时间戳照样能用（1e12 秒 ≈ 33658 年）。
  assert.equal(yearOf(1e12 - 1), 33658)
  assert.throws(() => dayKey(1e12), /毫秒/)
})

test('time 为负数一律拒绝（不把 1969 年算进统计）', () => {
  // 负时间戳没有业务含义，多半是解析错误（例如把带符号的偏移量当成了时间）。
  for (const time of [-1, -0.5, -1768449600]) {
    assert.throws(() => dayKey(time), TypeError, `dayKey(${time})`)
    assert.throws(() => yearOf(time), TypeError, `yearOf(${time})`)
    assert.throws(() => hourOf(time), TypeError, `hourOf(${time})`)
    assert.throws(() => weekdayOf(time), TypeError, `weekdayOf(${time})`)
    assert.throws(() => aggregate([dm({ time })]), TypeError, `aggregate 的 time=${time}`)
  }
  // 0 是合法边界（1970-01-01 00:00:00Z = 上海 08:00），不能被负数规则误伤。
  assert.equal(dayKey(0), '1970-01-01')
  assert.equal(hourOf(0), 8)
})

test('报错要说出调用方真正传了什么：NaN / ±Infinity / null 不会被说成同一个东西', () => {
  // `JSON.stringify(NaN)` 返回的是字符串 "null"，照搬会把「传了 NaN」报成「收到 null」，
  // 而这条 guard 存在的唯一理由就是把传错的值说准。
  const messageFor = (value) => {
    try {
      dayKey(value)
    } catch (err) {
      return err.message
    }
    throw new Error(`dayKey(${String(value)}) 本应抛错`)
  }

  assert.match(messageFor(NaN), /NaN/, 'NaN 的报错里必须出现 NaN')
  assert.doesNotMatch(messageFor(NaN), /收到 null/, 'NaN 不得被说成 null')
  assert.match(messageFor(Infinity), /Infinity/)
  assert.match(messageFor(-Infinity), /-Infinity/)
  assert.match(messageFor(null), /收到 null/)
  assert.match(messageFor(undefined), /收到 undefined/)

  // 三个值必须互相可区分：不能出现「不同的错值、同一条报错」。
  const messages = [NaN, Infinity, -Infinity, null, undefined].map(messageFor)
  assert.equal(new Set(messages).size, messages.length, `报错信息必须两两不同：${JSON.stringify(messages)}`)

  // aggregate 走的是同一条 guard。
  assert.throws(() => aggregate([dm({ time: NaN })]), /NaN/)
})

test('空输入不炸：各计数为 0，桶是定长数组', () => {
  const stats = aggregate([])
  assert.equal(stats.total, 0)
  assert.equal(stats.sessions, 0)
  assert.equal(stats.mine, 0)
  assert.equal(stats.theirs, 0)
  assert.equal(stats.system, 0)
  assert.deepEqual(stats.byHour, Array(24).fill(0))
  assert.deepEqual(stats.byWeekday, Array(7).fill(0))
  // 原型为 null 的普通空对象：`deepEqual` 只看自有键，`{...x}` 与 `x.foo` 两种用法都安全。
  assert.equal(Object.keys({ ...stats.byType }).length, 0)
  assert.equal(stats.byType.text, undefined)
  assert.deepEqual(stats.topContacts, [])
  assert.deepEqual(stats.daily, [])
})
