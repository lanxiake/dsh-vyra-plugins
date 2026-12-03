import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chatSidebar } from '../lib/client/bot-first.js'

const bots = [
  { id: 'b1', name: 'Lead', role: '队长', isDefault: true, tasks: [] },
  { id: 'b2', name: 'Bob', role: '后端', tasks: [] },
]

test('★ 群聊侧栏：分成「团队群聊」和「私聊」两段', () => {
  const out = chatSidebar({ bots, teams: [{ id: 't1', name: '新团队' }], botId: null })
  assert.equal(out.groups.length, 1, '一个团队 → 一条群聊')
  assert.equal(out.groups[0].name, '新团队')
  assert.equal(out.dms.length, 2, '两个 Bot → 两条私聊')
  assert.deepEqual(out.dms.map((r) => r.name), ['Lead', 'Bob'])
})

test('★ 群聊侧栏：每多一个团队就多一条群聊', () => {
  const out = chatSidebar({
    bots,
    teams: [{ id: 't1', name: 'A 组' }, { id: 't2', name: 'B 组' }, { id: 't3', name: 'C 组' }],
    botId: null,
  })
  assert.equal(out.groups.length, 3)
  assert.deepEqual(out.groups.map((r) => r.name), ['A 组', 'B 组', 'C 组'])
})

test('★ 群聊侧栏：顶部是「N 个团队」', () => {
  assert.match(chatSidebar({ bots, teams: [{ id: 't1', name: 'x' }] }).teamCountText, /1 个团队/u)
  assert.match(chatSidebar({ bots, teams: [{ id: 't1' }, { id: 't2' }] }).teamCountText, /2 个团队/u)
  // 拿不到团队列表也至少有 1 个（不是 0 个团队）
  assert.match(chatSidebar({ bots }).teamCountText, /1 个团队/u)
})

test('★ 群聊侧栏：群聊与私聊互斥高亮', () => {
  const onGroup = chatSidebar({ bots, teams: [{ id: 't1', name: 'x' }], botId: null })
  assert.equal(onGroup.groups[0].selected, true)
  assert.equal(onGroup.dms.some((r) => r.selected), false)

  const onDm = chatSidebar({ bots, teams: [{ id: 't1', name: 'x' }], botId: 'b2' })
  assert.equal(onDm.groups[0].selected, false, '选了私聊就不能高亮群聊')
  assert.equal(onDm.dms[1].selected, true)
  assert.equal(onDm.dms[0].selected, false)
})

test('★ 群聊侧栏：rows 仍是「群聊在前、私聊在后」（旧调用方兼容）', () => {
  const out = chatSidebar({ bots, teams: [{ id: 't1', name: 'x' }], botId: null })
  assert.equal(out.rows.length, 3)
  assert.equal(out.rows[0].isGroup, true)
  assert.equal(out.rows[1].isGroup, false)
  assert.equal(out.rows[2].isGroup, false)
})

test('★ 群聊侧栏：没有 Bot 时群聊行仍在（不是空栏）', () => {
  const out = chatSidebar({ bots: [], teams: [{ id: 't1', name: 'x' }] })
  assert.equal(out.groups.length, 1)
  assert.deepEqual(out.dms, [])
})

test('★ 群聊侧栏：丑输入不抛', () => {
  assert.equal(chatSidebar({}).groups.length, 1, '没有团队时退化成一条"当前团队"')
  assert.doesNotThrow(() => chatSidebar({ bots: null, teams: 'x', botId: 42 }))
})