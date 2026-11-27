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

/** 造一条消息；`fromMe` 缺省当作「对方发的」。 */
function msg(overrides = {}) {
  return {
    talker: 'wxid_a',
    localId: 1,
    time: Date.UTC(2026, 0, 15, 4, 0, 0) / 1000, // 2026-01-15 12:00 Asia/Shanghai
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

// ---------------------------------------------------------------------------
// 简报里的四条
// ---------------------------------------------------------------------------

test('talker+localId 重复只算一次；不同 talker 的同号消息是两条', () => {
  const messages = [
    dm({ localId: 1 }),
    dm({ localId: 1 }), // 完全重复
    dm({ localId: 1, talker: 'wxid_b' }), // 同一个 localId，但另一个会话
    dm({ localId: 2 }),
  ]
  const stats = aggregate(messages, { me: 'wxid_me' })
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
  const stats = aggregate(messages, { me: 'wxid_me' })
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
  const stats = aggregate(messages, { me: 'wxid_me' })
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
        stats: aggregate(messages, { me: 'wxid_me' }),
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
  const stats = aggregate(messages, { me: 'wxid_me' })
  assert.deepEqual(stats.byType, {
    text: 2, image: 1, video: 1, voice: 1, file: 1, link: 1, system: 1, other: 1,
  })
  assert.equal(Object.values(stats.byType).reduce((a, b) => a + b, 0), stats.total)
})

test('联系人排行同数时按 talker 升序，与输入顺序无关', () => {
  const messages = [
    msg({ talker: 'wxid_b', localId: 1 }),
    msg({ talker: 'wxid_a', localId: 1 }),
    msg({ talker: 'wxid_c', localId: 1 }),
    msg({ talker: 'wxid_c', localId: 2 }),
    group('999@chatroom', '', { localId: 1 }), // 归 unknown，与 wxid_* 同数
  ]
  const ordered = aggregate(messages, { me: 'wxid_me' }).topContacts.map((c) => c.talker)
  // 「unknown」 按码位排在 wxid_* 之前（'u' < 'w'），这是 ASCII 升序、也是默认 sort 的顺序。
  assert.deepEqual(ordered, ['wxid_c', 'unknown', 'wxid_a', 'wxid_b'], 'wxid_c 两条在前，其余按 talker 升序')

  // 换个输入顺序，排行不许变。
  const shuffled = [messages[3], messages[0], messages[4], messages[2], messages[1]]
  assert.deepEqual(
    aggregate(shuffled, { me: 'wxid_me' }).topContacts.map((c) => c.talker),
    ordered,
  )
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
  ], { me: 'wxid_me' })
  assert.deepEqual(stats.daily, [{ day: '2026-03-02', count: 2 }])
})

test('daily 只列有消息的天，按日期升序，不补空档', () => {
  const at = (y, mo, d, h) => Date.UTC(y, mo, d, h - 8, 0, 0) / 1000
  const stats = aggregate([
    msg({ localId: 1, time: at(2026, 0, 10, 9) }),
    msg({ localId: 2, time: at(2026, 0, 3, 9) }),
    msg({ localId: 3, time: at(2026, 0, 3, 21) }),
  ], { me: 'wxid_me' })
  assert.deepEqual(stats.daily, [
    { day: '2026-01-03', count: 2 },
    { day: '2026-01-10', count: 1 },
  ])
})

test('hourOf 0–23、weekdayOf 0–6（周日为 0）', () => {
  const shanghai = (y, mo, d, h, mi = 0) => Date.UTC(y, mo, d, h - 8, mi, 0) / 1000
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
  ], { me: 'wxid_me' })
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
  const stats = aggregate(messages, { me: 'wxid_me' })
  assert.deepEqual(stats.topContacts, [
    { talker: 'wxid_a', name: '阿明', count: 2 },
    { talker: 'wxid_b', name: 'wxid_b', count: 1 },
  ])
})

test('名字后到时能补上，也不会被后来的空名字抹掉', () => {
  // 同一会话里前几条没有 name、后面带上了（联系人表补上名字的顺序不可控）。
  const stats = aggregate([
    dm({ talker: 'wxid_a', localId: 1 }),
    dm({ talker: 'wxid_a', localId: 2, name: '阿明' }),
    dm({ talker: 'wxid_a', localId: 3, name: '' }),
  ], { me: 'wxid_me' })
  assert.deepEqual(stats.topContacts, [{ talker: 'wxid_a', name: '阿明', count: 3 }])
})

test('空输入不炸：各计数为 0，桶是定长数组', () => {
  const stats = aggregate([], { me: 'wxid_me' })
  assert.equal(stats.total, 0)
  assert.equal(stats.sessions, 0)
  assert.equal(stats.mine, 0)
  assert.equal(stats.theirs, 0)
  assert.equal(stats.system, 0)
  assert.deepEqual(stats.byHour, Array(24).fill(0))
  assert.deepEqual(stats.byWeekday, Array(7).fill(0))
  assert.deepEqual(stats.byType, {})
  assert.deepEqual(stats.topContacts, [])
  assert.deepEqual(stats.daily, [])
})
