import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/store.mjs'
import { validateUserWorkbench } from '../lib/schema.mjs'

// `beforeEach` hands every test a fresh root, so two tests can never see each
// other's workbenches and a failing assertion names the rule, not leftovers.
let store
beforeEach(() => { store = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) }) })

const wb = { schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, members: [{ name: 'a' }] }

test('write then read round-trips through disk', () => {
  assert.equal(store.write(wb).ok, true)
  assert.deepEqual(store.read('w1').members, [{ name: 'a', required: false, enabled: true, role: 'member' }])
  assert.deepEqual(store.list().map((w) => w.id), ['w1'])
})

test('an id that could escape the directory is refused', () => {
  for (const id of ['../evil', '/abs', 'a/b', 'A', '']) {
    assert.equal(store.write({ ...wb, id }).ok, false, `should refuse ${JSON.stringify(id)}`)
  }
})

test('credentials are stripped on write and reported', () => {
  const result = store.write({ ...wb, members: [{ name: 'a', apiToken: 'sk-1' }], password: 'p' })
  assert.deepEqual(result.stripped.sort(), ['members[0].apiToken', 'password'])
  const raw = readFileSync(join(store.root, 'workbenches', 'w1.json'), 'utf8')
  assert.equal(/sk-1|"password"/.test(raw), false)
})

test('write then snapshot then write then undo brings the definition back', () => {
  store.write(wb)
  store.snapshot('w1', 'before-edit')
  store.write({ ...wb, title: { zh: '改过' } })
  assert.equal(store.read('w1').title.zh, '改过')
  assert.equal(store.undo().ok, true)
  assert.equal(store.read('w1').title.zh, '我的')
})

test('history keeps at most 20 snapshots, dropping the oldest', () => {
  store.write(wb)
  for (let i = 0; i < 25; i += 1) store.snapshot('w1', `s${i}`)
  assert.equal(readdirSync(join(store.root, 'history', 'w1')).length, 20)
})

test('state keeps one active workbench and records the actor', () => {
  store.setState({ active: 'w1', actor: 'agent' })
  assert.equal(store.state().active, 'w1')
  assert.equal(store.state().history.at(-1).action, 'activate')
})

test('an imported document drops unknown keys and reports credentials', () => {
  const result = validateUserWorkbench({
    schema: 'vyra.workbench/1', id: 'w2', title: { zh: 'x' }, members: [{ name: 'a' }],
    token: 'secret', futureField: 1, origin: { kind: 'import' },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.stripped, ['token'])
  assert.deepEqual(Object.keys(result.value).filter((k) => k === 'futureField'), [])
})

test('the id and record-bundle rules agree with the market plugin', async () => {
  const local = await import('../lib/schema.mjs')
  // The two packages never import each other at runtime; this test is the only
  // place the duplicated rules meet, so drift shows up here instead of in a
  // user's profile.
  const market = await import('../../vyra-plugin-market/workbench/config.mjs')
  for (const id of ['my-writer', 'A', '../x', '']) {
    assert.equal(local.isWorkbenchId(id), market.isWorkbenchId(id), `isWorkbenchId(${JSON.stringify(id)})`)
  }
  assert.equal(local.recordBundleName('my-writer'), market.recordBundleName('my-writer'))
})

// The whitelist and the credential rule are two different answers to two
// different questions, and the two tests above pin each side: `token` is
// reported because it is known to be unsafe, `futureField` is dropped without a
// word because it is merely unknown to this version. This case states the kept
// half of the whitelist, so a field the store must preserve cannot be dropped
// by an over-eager `stripped` or whitelist change.
test('every whitelisted key survives a round trip through disk', () => {
  const full = {
    schema: 'vyra.workbench/1',
    id: 'w3',
    title: { zh: '写作台' },
    description: { zh: '一句话灵感' },
    origin: { kind: 'template', templateId: 'creator', templateUpdatedAt: '2026-12-01T00:00:00Z' },
    dirty: true,
    members: [{ name: 'a' }, { name: 'b', enabled: false, role: 'tool' }],
    nav: [{ id: 'a.home', label: { zh: '主页' }, workbench: 'a' }],
    actions: [{ id: 'a.go', label: { zh: '开始' }, command: 'a.go' }],
    capabilities: { zh: '能做 A。' },
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    lastEdit: { by: 'agent', at: '2026-12-02T00:00:00Z', note: '加上录屏' },
  }
  assert.equal(store.write(full).ok, true)
  const stored = store.read('w3')
  assert.deepEqual(stored.members.map((m) => [m.name, m.enabled, m.role]), [['a', true, 'member'], ['b', false, 'tool']])
  assert.deepEqual(Object.keys(stored).sort(), Object.keys(full).sort())
  assert.deepEqual(stored.origin, full.origin)
  assert.deepEqual(stored.lastEdit, full.lastEdit)
  assert.equal(stored.createdAt, full.createdAt, 'the creation time a caller supplied is kept')
})

test('an invalid document reports errors and writes nothing', () => {
  const result = store.write({ ...wb, members: [] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, ['members: must list at least 1 member'])
  assert.equal(store.read('w1'), undefined)
})
