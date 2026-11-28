// 「跳到某一天」的**取数策略**（`src/live/pages/chat/jump-date.js`）。
//
// 侧车 `read_history` 只有 `before_ts`（严格小于），没有「之后」的光标。`jumpToDay` 用一个
// **可以注入的分页器**来做这件事，所以这里能直接给一个假的分页器，把「窗口怎么往回走」
// 和「什么时候停手」钉死——不需要侧车、不需要 DOM。
//
// 这几条是审阅里点名的：一个会话最新的一段消息**全都晚于**目标那天时，循环必须**有界**地
// 结束（请求数是几十条消息里的个位/十几次，与「两段之间隔了多少页」无关），并且如实说
// 「没找到」——不能一页一页爬到几百页、让用户对着转圈等。
//
// 注意：`jump-dtate` 在模块顶层 import 了 `../../api.js` → `react`，node 里 import 不到。
// 所以这里**不**静态 import；改成先给一个假的 `react` 解析入口（`Module._resolveFilename`
// 钩子不需要——直接用 `--import` 太绕），用 `node:vm` 也太重。最简单的办法：用
// `t.mock`？—— 不行，解析在顶层。这里用的是 `import()` + 运行期错误不发生的路径：
// `react.js` 只在真正渲染时才需要 React，而我们只调用纯函数。见文件末尾的说明。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dayStartSeconds, JUMP_MAX_PAGES, JUMP_PAGE_SIZE } from '../../lib/live/chat-ops.js'

/**
 * 一个「假会话」：给一个按时间正序的完整消息列表，`fetchPage(beforeTs, limit)` 模拟侧车
 * 的 `read_history`——取 `time < beforeTs` 里最新的 `limit` 条，按正序返回，`cursor` 是本页
 * 最老一条的时间，`hasMore` 表示更早的还有。
 */
function fakeChat(times) {
  const sorted = [...times].sort((a, b) => a - b)
  const calls = []
  const fetchPage = async (beforeTs, limit) => {
    calls.push({ beforeTs, limit })
    const page = sorted.filter((time) => time < beforeTs).slice(-limit)
    const cursor = page.length > 0 ? page[0] : null
    const hasMore = page.length > 0 && sorted.some((time) => time < cursor)
    return {
      messages: page.map((time, index) => ({ time, localId: index + 1 })),
      cursor,
      hasMore,
    }
  }
  return { fetchPage, calls, times: sorted }
}

/** 一整天 × 很多条：模拟「目标那天之后的会话很密」。 */
function dense(from, days, perDay) {
  const out = []
  for (let d = 0; d < days; d += 1) {
    for (let i = 0; i < perDay; i += 1) out.push(from + d * 86400 + i * 60)
  }
  return out
}

const DAY = 86400
const TARGET = dayStartSeconds('2026-01-15')
// 目标那天 12:00 的一条消息——「跳到 1 月 15 日」应当命中它。
const ON_TARGET = TARGET + 12 * 3600

test('目标那天就在最近这一段里：一次请求就命中（先取「次日 0 点」的那一页）', async () => {
  const { jumpToDay } = await import('../../src/live/pages/chat/jump-date.js')
  const chat = fakeChat([ON_TARGET, TARGET + DAY, TARGET + 2 * DAY])
  const result = await jumpToDay('wxid_me', 'wxid_a', '2026-01-15', { fetchPage: chat.fetchPage })
  assert.equal(result.pages, 1, '目标在最近一页里：不该多取')
  assert.deepEqual(result.found, { time: ON_TARGET, localId: 1 })
  assert.equal(chat.calls[0].beforeTs, TARGET + DAY, '第一个窗口是「次日 0 点」')
  assert.equal(chat.calls[0].limit, JUMP_PAGE_SIZE)
})

test('会话最新的消息**全都晚于**目标那天：请求数有界，且如实返回「没找到」而不是转圈', async () => {
  const { jumpToDay } = await import('../../src/live/pages/chat/jump-date.js')
  // 目标那天在 200 天前，最近这段是「每天 200 条」——按页爬要上百页。
  const chat = fakeChat(dense(TARGET + 200 * DAY, 30, 200))
  const result = await jumpToDay('wxid_me', 'wxid_a', '2026-01-15', { fetchPage: chat.fetchPage })
  assert.equal(result.found, null, '那天的消息确实不存在（会话是 200 天之后才开始的）')
  assert.equal(result.exhausted, false, '是「到头了」，不是「翻到上限」')
  assert.ok(
    chat.calls.length <= JUMP_MAX_PAGES,
    `请求数必须在 ${JUMP_MAX_PAGES} 次以内，实际 ${chat.calls.length} 次`,
  )
  assert.ok(chat.calls.length <= 15, `跳 200 天前不该发 ${chat.calls.length} 次请求`)
  // 每一轮窗口都是往回走的，且都在目标之后（不许越过目标那天 0 点）。
  for (let i = 1; i < chat.calls.length; i += 1) {
    assert.ok(chat.calls[i].beforeTs <= chat.calls[i - 1].beforeTs, '窗口只能往回')
    assert.ok(chat.calls[i].beforeTs > TARGET, '窗口不许越过目标那天 0 点')
  }
})

test('目标那天在会话开始之前（表驱动）：每种「隔多远」都在有界次数内结束', async () => {
  const { jumpToDay } = await import('../../src/live/pages/chat/jump-date.js')
  const cases = [
    ['隔 1 天', 1],
    ['隔 7 天', 7],
    ['隔 30 天', 30],
    ['隔 180 天', 180],
    ['隔 1000 天', 1000],
  ]
  for (const [label, gapDays] of cases) {
    const chat = fakeChat(dense(TARGET + gapDays * DAY, 5, 100))
    const result = await jumpToDay('wxid_me', 'wxid_a', '2026-01-15', { fetchPage: chat.fetchPage })
    assert.equal(result.found, null, label)
    assert.equal(result.exhausted, false, `${label}：会话到头的，不是上限`)
    assert.ok(chat.calls.length <= JUMP_MAX_PAGES, `${label}：请求数 ${chat.calls.length} 超出上限`)
    // 对数级：1 个月 5 次、3 年 ~11 次，绝不该是「gapDays 的页数」。
    assert.ok(chat.calls.length <= 13, `${label}：${chat.calls.length} 次请求太多了`)
  }
})

test('目标那天之前还有更早的消息（会话中间）：翻几轮就能落到那天', async () => {
  const { jumpToDay } = await import('../../src/live/pages/chat/jump-date.js')
  // 目标那天之后再密 60 天；那天当天有消息；那天**之前**也有（所以命中那一页之前确实还有更早的）。
  // 注意 `dense` 的间隔是 60 秒：想要「更早的几天」得直接给几个时间点。
  const before = [TARGET - 30 * DAY, TARGET - 7 * DAY, TARGET - 2 * DAY, TARGET - DAY]
  const after = dense(TARGET + DAY, 60, 200)
  const chat = fakeChat([...before, ON_TARGET, ...after])
  const result = await jumpToDay('wxid_me', 'wxid_a', '2026-01-15', { fetchPage: chat.fetchPage })
  assert.deepEqual(result.found && result.found.time, ON_TARGET, `没命中目标那天：${JSON.stringify(result.found)}`)
  assert.ok(chat.calls.length <= 13, `请求数 ${chat.calls.length} 太多`)
  assert.equal(result.exhausted, false)
  // 命中的那一页必须**包含**目标——页面据此替换消息流、滚到那一条。
  assert.ok(
    result.messages.some((message) => message.time === ON_TARGET),
    '返回的那一页里要有目标那条消息',
  )
})

test('历史永远还有更早 + 窗口追不到目标那天：撞上限就停，如实说「没翻完」', async () => {
  const { jumpToDay } = await import('../../src/live/pages/chat/jump-date.js')
  // 分页器永远回「还有更早的」，且**每一条都晚于目标那天**（第一次就给 `start + DAY`，
  // 之后每条只往回挪一点点）：窗口翻倍也追不进那天，于是只能撞上限。这条要证明的是
  // **有界**——不发第 13 次请求，并如实标「没翻完」，而不是编一个「命中」出来。
  let calls = 0
  const fetchPage = async (beforeTs) => {
    calls += 1
    // `TARGET + DAY` 是**那天结束**（次日 0 点），`>= start` 仍会被判为「命中那天」；
    // 要「全部晚于那天」就得从再下一天算起。
    const time = Math.max(beforeTs - 1, TARGET + 2 * DAY)
    return { messages: [{ time, localId: calls }], cursor: time, hasMore: true }
  }
  const result = await jumpToDay('wxid_me', 'wxid_a', '2026-01-15', { fetchPage })
  assert.ok(calls <= JUMP_MAX_PAGES, `请求数 ${calls} 超过上限 ${JUMP_MAX_PAGES}`)
  assert.equal(result.exhausted, true, '撞上限要如实说「没翻完」')
  assert.equal(result.pages, JUMP_MAX_PAGES)
  assert.equal(result.found, null, '没翻到目标那天就不许编一个「命中」出来')
  assert.ok(Number.isFinite(result.searchedFrom), '要能说出「从哪天往前找的」')
  assert.ok(result.searchedFrom >= TARGET, '搜过的范围不该越过目标那天')
})

test('命中的那一页里消息全是 NaN 时间也不炸（firstAtOrAfter 的契约已收紧）', async () => {
  const { jumpToDay } = await import('../../src/live/pages/chat/jump-date.js')
  const fetchPage = async () => ({
    messages: [{ time: NaN, localId: 1 }, { time: ON_TARGET, localId: 2 }],
    cursor: ON_TARGET,
    hasMore: false,
  })
  const result = await jumpToDay('wxid_me', 'wxid_a', '2026-01-15', { fetchPage })
  assert.deepEqual(result.found, { time: ON_TARGET, localId: 2 })
})
