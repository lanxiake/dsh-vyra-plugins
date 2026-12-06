import { test } from 'node:test'
import assert from 'node:assert/strict'

import { paginateTasks, overviewCards, TASKS_PER_PAGE, TASKS_PER_BOT_MAX } from '../lib/client/overview.js'

const mkTasks = (n) => Array.from({ length: n }, (_, i) => ({ id: `k_${i}`, subject: `任务 ${i}`, status: 'pending' }))

test('★ 分页：默认每页 5 个，第 1 页给前 5 个', () => {
  const out = paginateTasks(mkTasks(12), 1)
  assert.equal(out.total, 12)
  assert.equal(out.pages, 3)
  assert.equal(out.items.length, 5)
  assert.equal(out.items[0].id, 'k_0')
  assert.equal(out.page, 1)
  assert.equal(out.hasPrev, false)
  assert.equal(out.hasNext, true)
})

test('★ 分页：最后一页不满也给剩下的那些', () => {
  const out = paginateTasks(mkTasks(12), 3)
  assert.equal(out.items.length, 2)
  assert.equal(out.items[0].id, 'k_10')
  assert.equal(out.hasNext, false)
  assert.equal(out.hasPrev, true)
})

test('★ 分页：页码越界夹回去，绝不给空列表', () => {
  assert.equal(paginateTasks(mkTasks(12), 99).page, 3, '超出 → 最后一页')
  assert.equal(paginateTasks(mkTasks(12), 0).page, 1, '0 / 负数 → 第一页')
  assert.equal(paginateTasks(mkTasks(12), -5).page, 1)
  assert.equal(paginateTasks(mkTasks(12), 99).items.length, 2, '夹回去后仍有内容')
})

test('★ 分页：没有任务时是 1 页 0 个（不是 0 页）', () => {
  const out = paginateTasks([], 1)
  assert.equal(out.total, 0)
  assert.equal(out.pages, 1)
  assert.equal(out.items.length, 0)
  assert.equal(out.hasPrev, false)
  assert.equal(out.hasNext, false)
})

test('★ 分页：丑陋输入不抛', () => {
  assert.equal(paginateTasks(null, 1).total, 0)
  assert.equal(paginateTasks(undefined, NaN).page, 1)
  assert.equal(paginateTasks([null, undefined, 'x'], 1).total, 0, '非对象条目被丢掉')
})

test('★ 分页：刚好整除时不留空页', () => {
  assert.equal(paginateTasks(mkTasks(10), 1).pages, 2)
  assert.equal(paginateTasks(mkTasks(10), 2).items.length, 5)
})

test('★ 常量：每页 5、每 Bot 上限 200', () => {
  assert.equal(TASKS_PER_PAGE, 5)
  assert.equal(TASKS_PER_BOT_MAX, 200)
})

test('★ 概览：每个 Bot 一张卡，标题是「Bot 名 + 任务数」', () => {
  const bots = [
    { id: 'b1', name: 'Lead', role: '队长', isDefault: true, tasks: mkTasks(7) },
    { id: 'b2', name: 'Bob', role: '后端', tasks: mkTasks(2) },
  ]
  const cards = overviewCards(bots)
  assert.equal(cards.length, 2, '两个 Bot → 两张卡')
  assert.equal(cards[0].titleText, 'Lead 的任务（7）')
  assert.equal(cards[1].titleText, 'Bob 的任务（2）')
  assert.equal(cards[0].taskTotal, 7)
  assert.equal(cards[0].pages, 2, '7 条 / 每页 5 → 2 页')
  assert.equal(cards[0].columns.length, 5, '第一页 5 列')
})

test('★ 概览：页码按 Bot 独立（翻 Lead 不影响 Bob）', () => {
  const bots = [
    { id: 'b1', name: 'Lead', tasks: mkTasks(12) },
    { id: 'b2', name: 'Bob', tasks: mkTasks(12) },
  ]
  const cards = overviewCards(bots, { pageOf: { b1: 2 } })
  assert.equal(cards[0].page, 2, 'Lead 在第 2 页')
  assert.equal(cards[1].page, 1, 'Bob 仍在第 1 页')
})

test('★ 概览：没有任务的 Bot 也给一张卡（显示 0，不是整卡消失）', () => {
  const cards = overviewCards([{ id: 'b1', name: 'Lead', tasks: [] }])
  assert.equal(cards.length, 1)
  assert.equal(cards[0].titleText, 'Lead 的任务（0）')
  assert.deepEqual(cards[0].columns, [])
})

test('★ 概览：丑输入不抛', () => {
  assert.deepEqual(overviewCards(null), [])
  assert.deepEqual(overviewCards([null, 'x']), [])
})

test('★ 概览：列是真正的任务行（带 isChat 标记）', () => {
  const bots = [{ id: 'b1', name: 'Lead', tasks: [{ id: 'k_1', subject: '和用户的主对话', status: 'in_progress', kind: 'chat' }] }]
  const cells = overviewCards(bots)[0].columns
  assert.equal(cells.length, 1)
  assert.equal(cells[0].isChat, true, 'chat 记录要能被标出来')
})
test('★ 概览卡带「正在处理」：只有开放的 chat 任务才算（用户 2026-12-04）', { timeout: 5000 }, () => {
  const bots = [
    { id: 'b1', name: 'Lead', tasks: [{ id: 'k1', kind: 'chat', status: 'in_progress', createdAt: 1000 }] },
    { id: 'b2', name: 'Bob', tasks: [{ id: 'k2', kind: 'task', status: 'in_progress' }] },
    { id: 'b3', name: 'Eve', tasks: [] },
  ]
  const cards = overviewCards(bots, { now: 4000, locale: 'zh' })
  assert.equal(cards[0].activity?.running, true)
  assert.match(cards[0].activity.text, /Lead 正在处理/u)
  assert.equal(cards[0].activity.elapsed, 3)
  assert.equal(cards[1].activity, null, '自己派的活不代表"我那句话还没答"')
  assert.equal(cards[2].activity, null)
})
