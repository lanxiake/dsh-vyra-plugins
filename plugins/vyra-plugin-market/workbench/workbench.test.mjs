import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { planInstall, planSwitch } from './plan.mjs'
import { deriveFromMembers } from './derive.mjs'
import { isWorkbenchId, recordBundleName, WHEN_PLATFORMS } from './config.mjs'
import { readFileSync } from 'node:fs'

const template = {
  id: 'creator',
  members: [
    { name: 'a', required: true, enabled: true },
    { name: 'b', required: false, enabled: true },
    { name: 'c', required: false, enabled: false, when: { platforms: ['win32'] } },
  ],
}
const bundles = new Map([
  ['a', { name: 'a', installed: true, version: '1.0.0', enabled: true }],
  ['b', { name: 'b', installed: false }],
  ['c', { name: 'c', installed: false }],
])

test('a required member missing from the index blocks the whole template', () => {
  const plan = planInstall({ ...template, members: [{ ...template.members[0], name: 'ghost', required: true }] }, bundles, 'win32')
  assert.deepEqual(plan.blocked, ['members[0].name "ghost" is not in this index'])
})

test('a platform-skipped member is skipped, not failed, and does not enable', () => {
  const plan = planInstall(template, bundles, 'linux')
  const row = plan.rows.find((r) => r.name === 'c')
  assert.equal(row.state, 'platform-skip')
  assert.equal(row.enable, false)
})

test('rows classify install / have so nothing is reinstalled blindly', () => {
  const plan = planInstall(template, bundles, 'win32')
  assert.deepEqual(plan.rows.map((r) => [r.name, r.state]), [['a', 'have'], ['b', 'install'], ['c', 'install']])
  assert.equal(plan.rows.find((r) => r.name === 'c').enable, false, 'an optional member disabled by the template stays disabled')
})

test('switching disables only the old workbench own members, never a shared one', () => {
  // `shared` is enabled in the profile, so the switch gives it no order at all:
  // it is neither re-enabled nor disabled. `planSwitch` reads that from
  // `bundles`, which is why the entry is here.
  const current = { id: 'old', members: [{ name: 'a', enabled: true }, { name: 'shared', enabled: true }] }
  const target = { id: 'new', members: [{ name: 'shared', enabled: true }, { name: 'b', enabled: true }, { name: 'off', enabled: false }] }
  const plan = planSwitch(target, current, new Map([
    ['a', { name: 'a', installed: true, enabled: true }],
    ['shared', { name: 'shared', installed: true, enabled: true }],
  ]))
  assert.deepEqual(plan.enable.map((m) => m.name), ['b'], 'an already-enabled member is not re-issued')
  assert.deepEqual(plan.disable.map((m) => m.name), ['a'])
  assert.deepEqual(plan.shared.map((m) => m.name), ['shared'])
})

test('an already-enabled target member is not re-issued', () => {
  const current = { id: 'old', members: [{ name: 'a', enabled: true }] }
  const target = { id: 'new', members: [{ name: 'a', enabled: true }, { name: 'b', enabled: true }] }
  const plan = planSwitch(target, current, new Map([['a', { name: 'a', installed: true, enabled: true }]]))
  assert.deepEqual([...plan.enable.map((m) => m.name), ...plan.disable.map((m) => m.name)], ['b'])
})

test('a management-required member is never disabled, it is reported instead', () => {
  const current = { id: 'old', members: [{ name: 'market', enabled: true }] }
  const target = { id: 'new', members: [{ name: 'b', enabled: true }] }
  const plan = planSwitch(target, current, new Map([['market', { name: 'market', installed: true, enabled: true, readOnlyReason: 'management-required' }]]))
  assert.deepEqual(plan.disable, [])
  assert.deepEqual(plan.blocked.map((m) => m.name), ['market'])
})

test('derivation fills nav, actions and capabilities from member packages', () => {
  const packages = new Map([
    ['a', { dsh: { workbench: { nav: [{ id: 'a.home', label: { zh: '主页' } }], actions: [{ id: 'a.go', command: 'a.go' }], capabilities: { zh: '能做 A。' } } } }],
    ['b', { dsh: {} }],
  ])
  const derived = deriveFromMembers([{ name: 'a' }, { name: 'b' }], packages)
  assert.deepEqual(derived.nav.map((n) => n.id), ['a.home'])
  assert.deepEqual(derived.actions.map((n) => n.id), ['a.go'])
  assert.equal(derived.capabilities.zh, '能做 A。')
})

test('ids and record bundle names follow the one rule the service also uses', () => {
  assert.equal(isWorkbenchId('my-writer'), true)
  assert.equal(isWorkbenchId('../evil'), false)
  assert.equal(isWorkbenchId('A'), false)
  assert.equal(recordBundleName('my-writer'), 'dsh-vyra-workbench-my-writer-local')
})

test('the mirrored platform list still matches the one the service ships', () => {
  // The plugin installs standalone, so `config.mjs` copies the list from
  // `scripts/workbench-schema.mjs` rather than importing it — and a published
  // package cannot reach the repository at all. The comparison is therefore
  // against the *shipped* fixture this package carries
  // (`workbench/when-platforms.json`, a copy of the one the service generates
  // and validates against), not against a path three directories up. The build
  // side compares that fixture with the rule in
  // `scripts/workbench-build.test.mjs`; this is the client's half.
  const shipped = JSON.parse(readFileSync(new URL('./when-platforms.json', import.meta.url), 'utf8'))
  assert.deepEqual(WHEN_PLATFORMS, shipped, 'config.mjs mirrors the platforms the service validates against')
})
