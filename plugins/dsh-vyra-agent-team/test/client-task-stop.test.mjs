import { test } from 'node:test'
import assert from 'node:assert/strict'

// 停止按钮的判据只在 botTaskRow 里写一次，渲染层只读 cell.cancellable。
const mod = await import('../lib/client/bot-first.js')

const bot = { id: 'b1', name: 'Lead', tasks: [] }
const row = (state) => mod.botTaskRow({ id: 't1', subject: 's', state })

test('★ 停止按钮：还在等 / 在跑 / 被卡住的任务可停', () => {
  for (const state of ['running', 'claimed', 'open', 'blocked', 'pending', 'in_progress']) {
    assert.equal(row(state).cancellable, true, `${state} 应当可停`)
  }
})

test('★ 停止按钮：已结束的任务不给停止', () => {
  for (const state of ['completed', 'failed', 'cancelled']) {
    assert.equal(row(state).cancellable, false, `${state} 不该给停止`)
  }
})

test('★ 停止按钮：未知状态默认不给停（宁可不显示，也不发无效请求）', () => {
  assert.equal(row('weird-state').cancellable, false)
  assert.equal(mod.botTaskRow({ id: 't2' }).cancellable, false)
})

test('★ 停止按钮：判据来自导出的同一个集合', () => {
  assert.deepEqual([...mod.CANCELABLE_STATES], ['running', 'claimed', 'open', 'blocked'])
})
