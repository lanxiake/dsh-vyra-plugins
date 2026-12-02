import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readState, summarize, toOrders } from './api.mjs'
import { planInstall } from './plan.mjs'

test('readState accepts only the documented shape and degrades to empty', () => {
  assert.deepEqual(readState(undefined), { available: false })
  assert.deepEqual(readState({ error: { code: 'not-found' } }), { available: false })
  const ok = readState({ version: 1, active: 'w1', workbenches: ['w1'], history: [] })
  assert.deepEqual(ok, { available: true, active: 'w1', workbenches: ['w1'], history: [] })
})

test('summarize never leaks the member array', () => {
  const summary = summarize({
    schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, dirty: true,
    members: [{ name: 'a', enabled: true }, { name: 'b', enabled: false }], updatedAt: 't',
  })
  assert.equal(summary.members, 2)
  assert.equal(summary.enabled, 1)
  assert.equal(summary.membersDetail, undefined)
  assert.equal(summary.title, '我的')
})

test('summarize keeps the last edit, so a card can name who changed it', () => {
  // The service's list answers `lastEdit` because it holds the whole document;
  // a card that only sees `dirty` cannot tell an Agent's edit from the person's
  // own, and would credit the person for the Agent's work.
  const edit = { by: 'agent', at: '2026-12-01T21:04:00Z' }
  const summary = summarize({
    id: 'w1', title: { zh: '我的' }, dirty: true,
    members: [{ name: 'a', enabled: true }], lastEdit: edit,
  })
  assert.deepEqual(summary.lastEdit, edit)
  assert.equal(summary.lastEdit.by, 'agent')
  // A workbench that was never edited follows its template, and `lastEdit` is
  // absent rather than invented.
  assert.equal(Object.hasOwn(summarize({ id: 'w2', members: [] }), 'lastEdit'), false)
})

test('toOrders emits install orders only for rows that need one', () => {
  const template = { id: 't', members: [{ name: 'a', required: true }, { name: 'b' }] }
  // `b` is in the index but absent from the profile: that is the one row that
  // needs a download, and `a` must not be ordered again.
  const plan = planInstall(template, new Map([
    ['a', { name: 'a', installed: true }],
    ['b', { name: 'b', installed: false }],
  ]), 'win32')
  assert.deepEqual(plan.rows.map((row) => [row.name, row.state]), [['a', 'have'], ['b', 'install']])
  const orders = toOrders(plan)
  assert.deepEqual(orders.map((o) => [o.action, o.name]), [['install', 'b']])
})

test('toOrders never orders a member the plan labels not-in-index', () => {
  // The plan says this row cannot be installed, so an order would make the
  // label a lie: the row would promise a failure and then attempt it anyway.
  const template = { id: 't', members: [{ name: 'a' }, { name: 'beta' }] }
  const plan = planInstall(template, new Map([['a', { name: 'a', installed: false }]]), 'win32')
  assert.deepEqual(plan.rows.map((row) => [row.name, row.state]), [['a', 'install'], ['beta', 'not-in-index']])
  // No index answers for any of them, so nothing can be downloaded.
  assert.deepEqual(toOrders(plan).map((o) => [o.action, o.name]), [['install', 'a']])
})

test('toOrders orders have, not-in-index and platform-skip rows nothing', () => {
  const plan = {
    rows: [
      { name: 'here', state: 'have', enable: true },
      { name: 'ghost', state: 'not-in-index', enable: false },
      { name: 'other-os', state: 'platform-skip', enable: false },
    ],
  }
  assert.deepEqual(toOrders(plan), [])
})
