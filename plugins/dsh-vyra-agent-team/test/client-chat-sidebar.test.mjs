import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chatSidebar, messageVisibleIn, directMessageText } from '../lib/client/bot-first.js'

const bots = [
  { id: 'b1', name: 'Lead', role: '队长', isDefault: true, tasks: [] },
  { id: 'b2', name: 'Writer', role: '写作', tasks: [] },
]

test('★ 左侧：第一行永远是团队群聊，之后才是成员', () => {
  const { rows } = chatSidebar({ bots })
  assert.equal(rows.length, 3)
  assert.equal(rows[0].isGroup, true)
  assert.equal(rows[1].name, 'Lead')
  assert.equal(rows[2].name, 'Writer')
})

test('★ 左侧：群聊与成员互斥高亮', () => {
  const groupOn = chatSidebar({ bots, botId: null }).rows
  assert.equal(groupOn[0].selected, true)
  assert.equal(groupOn.slice(1).some((r) => r.selected), false)

  const leadOn = chatSidebar({ bots, botId: 'b1' }).rows
  assert.equal(leadOn[0].selected, false, '选了成员就不能高亮群聊')
  assert.equal(leadOn[1].selected, true)
  assert.equal(leadOn[2].selected, false)
})

test('★ 左侧：没有任何 Bot 时群聊行仍在（不是空白栏）', () => {
  const { rows } = chatSidebar({ bots: [] })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].isGroup, true)
})

test('★ 单聊过滤：只留这个 Bot 说的和系统行', () => {
  const messages = [
    { kind: 'say', whoId: 'b1', text: 'a' },
    { kind: 'say', whoId: 'b2', text: 'b' },
    { kind: 'system', text: 'c' },
  ]
  assert.deepEqual(messages.filter((m) => messageVisibleIn(m, 'b1')).map((m) => m.text), ['a', 'c'])
  assert.deepEqual(messages.filter((m) => messageVisibleIn(m, 'b2')).map((m) => m.text), ['b', 'c'])
})

test('★ 单聊过滤：群聊模式全都要', () => {
  const messages = [
    { kind: 'say', whoId: 'b1' },
    { kind: 'say', whoId: 'b2' },
    { kind: 'system' },
  ]
  assert.equal(messages.filter((m) => messageVisibleIn(m, null)).length, 3)
})

test('★ 单聊补 @：没有 @ 就补在开头', () => {
  assert.equal(directMessageText('查一下日志', 'Lead'), '@Lead 查一下日志')
})

test('★ 单聊补 @：已经有 @ 就不再补一次', () => {
  assert.equal(directMessageText('@Lead 查一下日志', 'Lead'), '@Lead 查一下日志')
})

test('★ 单聊补 @：群聊模式原样发送', () => {
  assert.equal(directMessageText('大家好', null), '大家好')
})
