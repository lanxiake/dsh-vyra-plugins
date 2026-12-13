import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { CHAT_WINDOW, chatWindowOf, isLocatable, isNearBottom, locatorEntries, moreChatWindow } from '../lib/client/chat-window.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

/**
 * 用户在 2026-12-09 提了两件事，都在这个模块上：
 *
 * 1. 「在群聊和私聊中提供和 DSH 会话中一样的，用户消息定位的组件」；
 * 2. 「查看历史消息时，支持一键回到最新消息。默认展示最新的 40 条消息」。
 *
 * 这里盯的是**行为**，不是实现：40 这个数、往上翻的步长、"贴底就收回 40"、
 * 以及"只有我自己发的消息才进定位列表"。
 */

const msg = (id, text, extra = {}) => ({ id, text, own: false, who: 'Lead', ...extra })

// ---------------------------------------------------------------------------
// 默认 40 条
// ---------------------------------------------------------------------------

test('★ 默认只显示最近 40 条（用户指定的数）', () => {
  assert.equal(CHAT_WINDOW, 40, '用户明确要求 40，别改成别的数')

  const many = Array.from({ length: 100 }, (_, i) => msg(`m${i}`, `第 ${i} 条`))
  const win = chatWindowOf({ messages: many })
  assert.equal(win.visible.length, 40)
  assert.equal(win.hidden, 60)
  assert.equal(win.hasMore, true)
  // 显示的是**最新的**那 40 条：最后一条必须在，最早那条必须不在。
  assert.equal(win.visible.at(-1).id, 'm99')
  assert.equal(win.visible[0].id, 'm60')
})

test('消息不足 40 条时全给，且不显示「往上翻」', () => {
  const few = Array.from({ length: 7 }, (_, i) => msg(`m${i}`, `第 ${i} 条`))
  const win = chatWindowOf({ messages: few })
  assert.equal(win.visible.length, 7)
  assert.equal(win.hidden, 0)
  assert.equal(win.hasMore, false, '没有更早的消息时不该出现「往上翻」')
})

test('正好 40 条：全给且没有更多', () => {
  const exact = Array.from({ length: CHAT_WINDOW }, (_, i) => msg(`m${i}`, `第 ${i} 条`))
  const win = chatWindowOf({ messages: exact })
  assert.equal(win.visible.length, CHAT_WINDOW)
  assert.equal(win.hasMore, false)
})

test('往上翻一页多给 40 条，步长与默认一致', () => {
  const many = Array.from({ length: 100 }, (_, i) => msg(`m${i}`, `第 ${i} 条`))
  const first = chatWindowOf({ messages: many })
  const second = chatWindowOf({ messages: many, limit: moreChatWindow(CHAT_WINDOW) })
  assert.equal(second.visible.length, 80)
  assert.equal(second.hidden, 20)
  // 翻过之后仍然以最新一条结尾，不能把尾巴丢掉。
  assert.equal(second.visible.at(-1).id, 'm99')
})

test('limit 小于一页时按一页算（否则点「往上翻」变不出东西）', () => {
  const many = Array.from({ length: 100 }, (_, i) => msg(`m${i}`, `第 ${i} 条`))
  const win = chatWindowOf({ messages: many, limit: 1 })
  assert.equal(win.visible.length, CHAT_WINDOW, '不足一页的 limit 会被抬到一页')
})

test('丑输入不抛，也不会返回越界的片段', () => {
  for (const bad of [undefined, null, {}, { messages: null }, { messages: 'nope' }, { messages: [], limit: -5 }]) {
    const win = chatWindowOf(bad)
    assert.ok(Array.isArray(win.visible))
    assert.equal(typeof win.hidden, 'number')
    assert.ok(win.hidden >= 0)
  }
  // limit 比消息总数还大：全部显示，hidden 归零而不是负数。
  const few = [msg('a', 'x'), msg('b', 'y')]
  const win = chatWindowOf({ messages: few, limit: 999 })
  assert.equal(win.visible.length, 2)
  assert.equal(win.hidden, 0)
})

test('moreChatWindow：正常/边界都只加一页', () => {
  assert.equal(moreChatWindow(40), 80)
  assert.equal(moreChatWindow(80), 120)
  // 非法 limit 先按一页起算，再加一页 —— 绝不能变成 NaN（NaN 会让列表长度算成 0）。
  assert.equal(moreChatWindow(0), 80)
  assert.equal(moreChatWindow(undefined), 80)
  assert.equal(moreChatWindow(-3), 80)
  assert.ok(Number.isFinite(moreChatWindow('nope')))
})

// ---------------------------------------------------------------------------
// 贴底判定（"一键回到最新"要不要把窗口收回去）
// ---------------------------------------------------------------------------

test('isNearBottom：到底/差一点算贴底，离开就不算', () => {
  const base = { scrollHeight: 1000, clientHeight: 400 }
  assert.equal(isNearBottom({ ...base, scrollTop: 600 }), true, '正好到底')
  assert.equal(isNearBottom({ ...base, scrollTop: 590 }), true, '差 10px 在容差内')
  assert.equal(isNearBottom({ ...base, scrollTop: 100 }), false, '翻上去了就不是贴底')
  // 内容还没渲染完（scrollHeight 与 clientHeight 相等）也是最常见的"假贴底"，得认。
  assert.equal(isNearBottom({ scrollHeight: 300, clientHeight: 300, scrollTop: 0 }), true)
})

test('isNearBottom：拿不到数值时保守判定为"不是贴底"（不能误收历史）', () => {
  assert.equal(isNearBottom({}), false)
  assert.equal(isNearBottom({ scrollTop: Number.NaN, scrollHeight: 100, clientHeight: 50 }), false)
  assert.equal(isNearBottom(), false)
})

// ---------------------------------------------------------------------------
// 消息定位
// ---------------------------------------------------------------------------

test('★ 只有我自己发的、有正文的消息才进定位列表', () => {
  assert.equal(isLocatable(msg('a', '我说的', { own: true })), true)
  assert.equal(isLocatable(msg('a', '别人说的', { own: false })), false, '别人说的不定位')
  // 系统行与状态条不是消息。
  assert.equal(isLocatable({ id: 's', kind: 'system', text: '已交给 Lead', own: true }), false)
  assert.equal(isLocatable({ id: 'a', activity: true, text: '处理中', own: true }), false)
  // 空白正文不值得当锚点。
  assert.equal(isLocatable(msg('a', '   ', { own: true })), false)
  assert.equal(isLocatable(null), false)
  assert.equal(isLocatable('nope'), false)
})

test('locatorEntries：按时间正序、id 必填、摘要截断到 40 字', () => {
  const long = '很'.repeat(80)
  const entries = locatorEntries([
    msg('m1', '第一句', { own: true, who: '我' }),
    msg('m2', '别人的话', { own: false }),
    msg('m3', long, { own: true }),
    { id: '', own: true, text: '没有 id' },
  ])
  assert.equal(entries.length, 2)
  assert.deepEqual(entries.map((e) => e.id), ['m1', 'm3'], '正序，且空 id 被丢掉')
  assert.equal(entries[0].short, '第一句')
  assert.ok(entries[1].short.length <= 40, '摘要必须截断，否则列表会被一条长消息撑开')
  assert.ok(entries[1].short.endsWith('…'))
  // 完整正文保留在 text 里（按钮的 title 用它）。
  assert.equal(entries[1].text, long)
})

test('locatorEntries：没有可定位消息时给空数组（不是 null）', () => {
  assert.deepEqual(locatorEntries([]), [])
  assert.deepEqual(locatorEntries(null), [])
  assert.deepEqual(locatorEntries([msg('m1', '别人的')]), [])
})
