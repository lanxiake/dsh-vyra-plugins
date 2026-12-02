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

test('toOrders emits install orders only for rows that need one', () => {
  const template = { id: 't', members: [{ name: 'a', required: true }, { name: 'b' }] }
  const plan = planInstall(template, new Map([['a', { name: 'a', installed: true }]]), 'win32')
  const orders = toOrders(plan)
  assert.deepEqual(orders.map((o) => [o.action, o.name]), [['install', 'b']])
})
