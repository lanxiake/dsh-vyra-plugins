// `lib/live/contacts.js` 的纯函数测试：通讯录页的六条规矩（见文件头）。
//
// 这里不碰 DOM、不碰 React、不碰侧车：页面渲染由 `contacts-page.mjs` 冒烟，Host 转接由
// `rpc.test.js` / `data.test.js` 钉。本文件只钉「给定侧车载荷，页面看到的是什么」——
// 那六条规矩各有各的坑，而且每一条错了都不会报错，只会安静地显示一个错数。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  OTHER_BUCKET,
  contactDisplayName,
  contactFields,
  contactsFromCache,
  contactsView,
  filterContacts,
  groupByLetter,
  groupContacts,
  letterIndex,
  matchContact,
  memberCountLabel,
  memberCountOf,
  normalizeContactQuery,
  normalizeCounts,
} from '../../lib/live/contacts.js'

/** 侧车的 `contacts[]` 一行（`tool_contacts` 的字段）。 */
function contact(overrides = {}) {
  return {
    talker: 'wxid_a',
    name: '小王',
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

/** 一份五类齐全的侧车载荷。 */
const FIVE = [
  contact({ talker: 'wxid_friend', name: '阿明', type: 'friend', basis: 'local_type=1' }),
  contact({ talker: 'room1@chatroom', name: '项目群', type: 'group', isFriend: false, memberCount: 12, memberCountKnown: true }),
  contact({ talker: 'gh_abc', name: '某个公众号', type: 'official', isFriend: false, basis: 'gh_ 前缀 + local_type=1' }),
  contact({
    talker: 'wxid_former',
    name: '老同学',
    type: 'former_friend',
    isFriend: false,
    remark: '大学同学',
    basis: 'local_type=3 + flag!=4 + 有备注/微信号/全拼',
  }),
  contact({ talker: 'wxid_blocked', name: '拉黑的人', type: 'blocked', isFriend: false, basis: 'flag & 8（黑名单）' }),
]

// ---------------------------------------------------------------------------
// 1. 五类分组
// ---------------------------------------------------------------------------

test('五类分组：每一类都落在自己那一格，顺序就是筛选条的顺序', () => {
  const groups = groupContacts(FIVE)
  assert.deepEqual(Object.keys(groups), [...CONTACT_TYPES])
  for (const type of CONTACT_TYPES) {
    assert.equal(groups[type].length, 1, `${type} 应当恰好 1 条`)
    assert.equal(groups[type][0].type, type)
  }
  assert.deepEqual(CONTACT_TYPES, ['friend', 'group', 'official', 'former_friend', 'blocked'])
})

test('五类分组：未知类型不炸，归 friend，原类型名保留在行上', () => {
  const out = groupContacts([{ type: 'group' }, { type: 'weird' }])
  assert.equal(out.group.length, 1)
  assert.equal(out.friend.length, 1)
  // 「归到 friend」不是「改成 friend」：原值还在，明细面板照旧能显示它是哪种没见过的东西。
  assert.equal(out.friend[0].type, 'weird')
})

test('五类分组：每一格都在（哪怕没有这一类），坏行直接跳过', () => {
  const out = groupContacts([null, undefined, 'x', 42, contact()])
  assert.deepEqual(Object.keys(out), [...CONTACT_TYPES])
  assert.equal(out.friend.length, 1)
  for (const type of CONTACT_TYPES) assert.ok(Array.isArray(out[type]), `${type} 必须是数组`)
  // 传进来不是数组也不炸。
  assert.equal(groupContacts(null).friend.length, 0)
})

test('五类分组：中文标签五类都有，且与类型名一一对应', () => {
  assert.deepEqual(Object.keys(CONTACT_TYPE_LABELS).sort(), [...CONTACT_TYPES].sort())
  assert.equal(CONTACT_TYPE_LABELS.former_friend, '曾经的好友')
})

// ---------------------------------------------------------------------------
// 2. counts 永远五个键
// ---------------------------------------------------------------------------

test('侧车给了全库条数：原样采用，一个不改', () => {
  const { counts, estimated } = normalizeCounts({ friend: 812, group: 59, official: 220, former_friend: 7, blocked: 6 })
  assert.deepEqual(counts, { friend: 812, group: 59, official: 220, former_friend: 7, blocked: 6 })
  assert.deepEqual(estimated, [])
})

test('counts 缺哪一类：五个键都在；手上没有联系人时补的是 0', () => {
  const { counts, estimated } = normalizeCounts({ friend: 3 }, { contacts: [] })
  assert.deepEqual(Object.keys(counts), [...CONTACT_TYPES])
  assert.deepEqual(counts, { friend: 3, group: 0, official: 0, former_friend: 0, blocked: 0 })
  // 侧车没说的那几类，拿「手上这 0 条」去顶会在界面上写「群聊 0」——那是一个结论，我们没有。
  // 所以点名：页面要说「按这一次读到的估的」，而不是把它当全库条数。
  assert.deepEqual(estimated, ['group', 'official', 'former_friend', 'blocked'])
})

test('counts 整个缺席 / 不是对象：仍然五个键，全 0', () => {
  for (const input of [undefined, null, 'x', 7, []]) {
    const { counts } = normalizeCounts(input)
    assert.deepEqual(counts, { friend: 0, group: 0, official: 0, former_friend: 0, blocked: 0 }, `输入 ${String(input)}`)
  }
})

test('counts 里有一类没说，但我们手上有联系人：按这一批数，并点名是估的', () => {
  const { counts, estimated } = normalizeCounts({ friend: 900 }, { contacts: FIVE })
  assert.equal(counts.friend, 900, '侧车说了就以它为准')
  assert.equal(counts.group, 1)
  assert.equal(counts.former_friend, 1)
  assert.deepEqual(estimated, ['group', 'official', 'former_friend', 'blocked'])
})

test('counts 里的坏值（负数 / 字符串 / NaN）不算数，按缺席处理', () => {
  const { counts, estimated } = normalizeCounts(
    { friend: -1, group: '59', official: Number.NaN, former_friend: 7.9, blocked: 6 },
    { contacts: [] },
  )
  assert.equal(counts.friend, 0)
  assert.equal(counts.group, 0)
  assert.equal(counts.official, 0)
  assert.equal(counts.former_friend, 7, '小数向下取整，不四舍五入')
  assert.equal(counts.blocked, 6)
  assert.deepEqual(estimated, ['friend', 'group', 'official'])
})

// ---------------------------------------------------------------------------
// 3. 群人数：未知不是 0
// ---------------------------------------------------------------------------

test('群人数：已知就显示「N 人」', () => {
  const row = contact({ type: 'group', memberCount: 12, memberCountKnown: true })
  assert.deepEqual(memberCountOf(row), { known: true, count: 12 })
  assert.equal(memberCountLabel(row), '12 人')
})

test('群人数：侧车的「0 + memberCountKnown:false」是未知，不是「0 人」', () => {
  // 侧车 `_fill_member_counts` 数不出来时给的就是这一对：0 与 false。
  const row = contact({ type: 'group', memberCount: 0, memberCountKnown: false })
  assert.deepEqual(memberCountOf(row), { known: false })
  assert.equal(memberCountLabel(row), '', '未知时**一个字都不显示**，不能是「0 人」')
  assert.ok(!memberCountLabel(row).includes('0'), '更不许显示 0')
})

test('群人数：null / 缺席 / 真给了 0 都算未知，永远不出 0', () => {
  const rows = [
    contact({ type: 'group', memberCount: null, memberCountKnown: null }),
    contact({ type: 'group', memberCount: null, memberCountKnown: true }),
    contact({ type: 'group' }),
    contact({ type: 'group', memberCount: 0, memberCountKnown: true }),
    contact({ type: 'group', memberCount: '12', memberCountKnown: true }),
    contact({ type: 'group', memberCount: Number.NaN }),
  ]
  for (const row of rows) {
    const info = memberCountOf(row)
    assert.equal(info.known, false, `这行应当未知：${JSON.stringify(row)}`)
    assert.equal('count' in info, false, '未知时不该带一个 count 字段')
    assert.notEqual(memberCountLabel(row), '0 人')
  }
})

test('群人数：非群永远未知（侧车对单聊给的就是 null）', () => {
  for (const row of [contact({ type: 'friend' }), contact({ type: 'official', memberCount: 3, memberCountKnown: true })]) {
    assert.deepEqual(memberCountOf(row), { known: false })
    assert.equal(memberCountLabel(row), '')
  }
})

test('明细面板：群成员一栏写「人数未知」，不写 0', () => {
  const unknown = contactFields(contact({ type: 'group', memberCount: 0, memberCountKnown: false }))
  const field = unknown.find((item) => item.key === 'memberCount')
  assert.equal(field.value, '人数未知')
  const known = contactFields(contact({ type: 'group', memberCount: 12, memberCountKnown: true }))
  assert.equal(known.find((item) => item.key === 'memberCount').value, '12 人')
  // 非群不显示这一格（空 = 「这一项没有」），不是「0 人」。
  assert.equal(contactFields(contact({ type: 'friend' })).find((item) => item.key === 'memberCount').value, '')
})

// ---------------------------------------------------------------------------
// 4. 字母索引
// ---------------------------------------------------------------------------

test('字母索引：拉丁字母开头 → 大写首字母', () => {
  assert.equal(letterIndex('Alice'), 'A')
  assert.equal(letterIndex('alice'), 'A')
  assert.equal(letterIndex('  bob'), 'B', '前导空格不该让它掉进 #')
  assert.equal(letterIndex('Zoe'), 'Z')
})

test('字母索引：中文、数字、符号、空名字 → #', () => {
  assert.equal(letterIndex('张三'), OTHER_BUCKET)
  assert.equal(letterIndex('123'), OTHER_BUCKET)
  assert.equal(letterIndex('🎉party'), OTHER_BUCKET)
  assert.equal(letterIndex(''), OTHER_BUCKET)
  assert.equal(letterIndex('   '), OTHER_BUCKET)
  assert.equal(letterIndex(null), OTHER_BUCKET)
  assert.equal(letterIndex(undefined), OTHER_BUCKET)
  assert.equal(OTHER_BUCKET, '#')
})

test('字母索引：全角字母与形似的西里尔/希腊字母都不许冒充拉丁字母', () => {
  // `'ａ'.toUpperCase()` 是 `'Ａ'`，`'А'.toUpperCase()` 是 `'А'`（西里尔）——
  // 靠 `toUpperCase` 判字母，这两种会一个进 A 一个进 #，纯看运气。
  assert.equal(letterIndex('ａlice'), OTHER_BUCKET)
  assert.equal(letterIndex('Анна'), OTHER_BUCKET)
  assert.equal(letterIndex('α'), OTHER_BUCKET)
})

test('按字母分组：# 永远最后，组内按名字排', () => {
  const rows = [
    contact({ talker: 'wxid_b', name: 'bob' }),
    contact({ talker: 'wxid_zhang', name: '张三' }),
    contact({ talker: 'wxid_a1', name: 'Alice' }),
    contact({ talker: 'wxid_a2', name: 'adam' }),
    contact({ talker: 'wxid_empty', name: '' }),
  ]
  const groups = groupByLetter(rows)
  assert.deepEqual(groups.map((group) => group.letter), ['A', 'B', '#'])
  assert.deepEqual(groups[0].rows.map((row) => row.name), ['adam', 'Alice'])
  // `#` 里按名字排（空名字排在最前），再按 talker 定序——中文在拼音序里晚于拉丁串。
  assert.deepEqual(groups[2].rows.map((row) => row.talker), ['wxid_empty', 'wxid_zhang'], '空名字也在 # 里，不被丢掉')
})

test('按字母分组：显示名是「未命名」时按备注排', () => {
  const rows = [contact({ talker: 'wxid_x', name: 'wxid_x', remark: 'Bob' })]
  assert.equal(contactDisplayName(rows[0]), '未命名')
  assert.deepEqual(groupByLetter(rows).map((group) => group.letter), ['B'])
})

// ---------------------------------------------------------------------------
// 5. 搜索
// ---------------------------------------------------------------------------

test('搜索：name / remark / alias / talker 四个字段都匹配，大小写不敏感', () => {
  const rows = [
    contact({ talker: 'wxid_1', name: 'Alice', remark: '同事', alias: 'alice_wx' }),
    contact({ talker: 'wxid_lookMe', name: '小王', remark: '', alias: '' }),
    contact({ talker: 'room@chatroom', name: '项目群', remark: 'Alice 的群', alias: '' }),
  ]
  assert.deepEqual(filterContacts(rows, 'alice').map((row) => row.talker), ['wxid_1', 'room@chatroom'], '名字与备注都算')
  assert.deepEqual(filterContacts(rows, 'ALICE').map((row) => row.talker), ['wxid_1', 'room@chatroom'], '大小写不敏感')
  assert.deepEqual(filterContacts(rows, '同事').map((row) => row.talker), ['wxid_1'], '备注')
  assert.deepEqual(filterContacts(rows, 'lookme').map((row) => row.talker), ['wxid_lookMe'], 'wxid（talker）也搜得到')
  assert.deepEqual(filterContacts(rows, '  ').length, 3, '空关键词 = 全部，不是全不匹配')
  assert.deepEqual(filterContacts(rows, '没这个人'), [])
})

test('搜索：alias 命中，且不把 undefined 当成字符串 "undefined"', () => {
  const rows = [contact({ talker: 'wxid_1', name: '小王', alias: 'wang.wechat' }), contact() /* 无 alias */]
  assert.deepEqual(filterContacts(rows, 'wang.wechat').map((row) => row.talker), ['wxid_1'])
  assert.equal(matchContact(rows[1], 'undefined'), false, '缺席字段不能命中 "undefined"')
  assert.equal(matchContact(rows[1], 'null'), false)
})

test('搜索：关键词归一（去空白、转小写），非字符串当空', () => {
  assert.equal(normalizeContactQuery('  AbC  '), 'abc')
  assert.equal(normalizeContactQuery(null), '')
  assert.equal(normalizeContactQuery(42), '')
  assert.equal(matchContact(contact({ name: 'Alice' }), 42), true, '非字符串关键词 = 不过滤')
})

// ---------------------------------------------------------------------------
// 6. 载荷归一（`contactsView`）
// ---------------------------------------------------------------------------

test('载荷归一：contacts / counts / total / hasMore / groups 一次给全', () => {
  const view = contactsView({ contacts: FIVE, counts: { friend: 1, group: 1, official: 1, former_friend: 1, blocked: 1 }, total: 5, offset: 0 })
  assert.equal(view.contacts.length, 5)
  assert.deepEqual(view.counts, { friend: 1, group: 1, official: 1, former_friend: 1, blocked: 1 })
  assert.equal(view.total, 5)
  assert.equal(view.hasMore, false)
  assert.equal(view.groups.group.length, 1)
})

test('载荷归一：侧车分页时 counts 是全库、contacts 是这一页，两者不互相污染', () => {
  const view = contactsView({
    contacts: [contact({ talker: 'wxid_a' })],
    counts: { friend: 812, group: 59, official: 220, former_friend: 7, blocked: 6 },
    total: 812,
    offset: 0,
  })
  assert.equal(view.contacts.length, 1, '列表是这一页')
  assert.equal(view.counts.friend, 812, '筛选条是全库')
  assert.equal(view.total, 812)
  assert.deepEqual(view.estimated, [], '侧车给了就不要拿页内数去顶')
})

test('载荷归一：这一页之外还有（total > offset + 条数）时 hasMore 为真', () => {
  const view = contactsView({ contacts: [contact()], counts: { friend: 40 }, total: 812, offset: 0 })
  assert.equal(view.hasMore, true)
})

test('载荷归一：不是对象 / 没有 contacts 数组 → 抛，不是「0 个联系人」', () => {
  for (const bad of [null, 'x', {}, { contacts: 'nope' }, { contacts: null }]) {
    assert.throws(() => contactsView(bad), /通讯录载荷/, `输入 ${JSON.stringify(bad)}`)
  }
})

test('载荷归一：坏行被跳过，counts 里没说的那几类按这一批数并点名', () => {
  const view = contactsView({ contacts: [{ type: 'group', talker: 'room@chatroom', name: '群' }, null, 'x'], counts: {} })
  assert.equal(view.contacts.length, 1)
  assert.equal(view.counts.group, 1)
  assert.deepEqual(view.estimated, ['friend', 'group', 'official', 'former_friend', 'blocked'])
})

test('缓存读回：形状对就用，形状不对就是 null（不要拿一份半截数据当通讯录）', () => {
  assert.ok(contactsFromCache({ contacts: FIVE, counts: { friend: 1 } }))
  for (const bad of [null, undefined, {}, { contacts: 'x' }, 'x']) {
    assert.equal(contactsFromCache(bad), null)
  }
})
