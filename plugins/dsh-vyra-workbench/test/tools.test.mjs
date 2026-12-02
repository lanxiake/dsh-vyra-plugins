import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTools } from '../lib/tools.mjs'
import { createStore } from '../lib/store.mjs'

const TEMPLATES = [
  { schema: 'vyra.workbench/1', id: 'starter', title: { zh: '入门' }, members: [{ name: 'dsh-vyra-free-model', required: true }, { name: 'dsh-vyra-file-manager' }] },
]
let store, tools
beforeEach(() => {
  store = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) })
  store.write({ schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, members: [{ name: 'dsh-vyra-free-model' }] })
  tools = createTools({ store, templates: () => TEMPLATES, root: store.root })
})

test('workbench_list reports templates with coverage and the local workbenches', () => {
  const answer = tools.list.execute({})
  assert.equal(answer.templates[0].id, 'starter')
  assert.equal(answer.templates[0].installed, 1, 'one of its members is installed')
  assert.deepEqual(answer.workbenches.map((w) => w.id), ['w1'])
  assert.equal(answer.active, null)
})

test('workbench_get returns one workbench and refuses an unknown id', () => {
  assert.equal(tools.get.execute({ id: 'w1' }).workbench.title.zh, '我的')
  assert.throws(() => tools.get.execute({ id: 'nope' }), /unknown workbench/)
})

// The brief wrote this test with a top-level `await` inside a non-async `test`
// callback, which is a SyntaxError and would fail the whole file at parse time:
// every other test in it would never run. The `await import(...)` is therefore
// hoisted to module scope, and the test below is unchanged otherwise. The
// `.catch(() => ({}))` still allows the file to load when the market package is
// not beside this one (the two are installed independently).
//
// The second change is the fixture. The brief's assertion is
//   [['dsh-vyra-free-model', 'have'], ['dsh-vyra-file-manager', 'install']]
// but its `bundles` map holds only `dsh-vyra-free-model`. `planInstall` answers
// `install` only for a member the index CARRIES and this machine does not have;
// a member the index does not carry at all is `not-in-index` (spec §6.1 — it is
// what `blocked` / `warnings` report). So the brief's map is one bundle short of
// its own expectation, and the market's `planInstall` — the implementation the
// same test cross-asserts against — answers `not-in-index` for that input too.
// The map below therefore carries `dsh-vyra-file-manager` as a known, not
// installed bundle; the expected rows are exactly the brief's. Nothing the test
// checks was weakened: the `have` row, the `install` row and the agreement
// assertion all still run, and the two extra tests after it hold the copy to
// the market on every remaining branch (`not-in-index`, `platform-skip`,
// an index that is empty, and `planSwitch`).
const market = await import('../../vyra-plugin-market/workbench/plan.mjs').catch(() => ({}))
const { planInstall } = market

test('workbench_preview agrees with the market plan for the same input', () => {
  const bundles = new Map([
    ['dsh-vyra-free-model', { name: 'dsh-vyra-free-model', installed: true, enabled: true }],
    ['dsh-vyra-file-manager', { name: 'dsh-vyra-file-manager', installed: false, enabled: false }],
  ])
  const preview = tools.preview.execute({ template: 'starter', bundles: [...bundles.entries()] })
  assert.deepEqual(preview.rows.map((r) => [r.name, r.state]), [['dsh-vyra-free-model', 'have'], ['dsh-vyra-file-manager', 'install']])
  if (planInstall) {
    const fromMarket = planInstall(TEMPLATES[0], bundles, process.platform)
    assert.deepEqual(preview.rows.map((r) => r.state), fromMarket.rows.map((r) => r.state), 'the two implementations agree')
  }
})

// Beyond the brief's single example: the brief asks that the copy be identical
// in behaviour, not only on the one case above. These cases exercise every
// branch `planInstall` and `planSwitch` have — an index nobody is in, a
// platform rule, an optional member missing from the index, a required one,
// a member the template itself disables, and a switch — and hold the copy to
// the market's answer on each. They are skipped, with a visible reason, only
// when the market package is not installed beside this one.
const temp = (members) => ({ schema: 'vyra.workbench/1', id: 'probe', title: { zh: '探针' }, members })
const ELABORATE = [
  // every member absent from an empty index: three `not-in-index` rows
  { template: temp([{ name: 'a', required: true }, { name: 'b' }, { name: 'c', required: true }]), bundles: [] },
  // a member that only applies on Linux, one the template disables
  { template: temp([{ name: 'a', when: { platforms: ['linux'] } }, { name: 'b', enabled: false }, { name: 'c' }]), bundles: [['a', { installed: true }], ['b', { installed: false }], ['c', { installed: true, enabled: true }]] },
  // an installed bundle that is disabled is still `have`
  { template: temp([{ name: 'a' }, { name: 'b' }]), bundles: [['a', { installed: true, enabled: false }]] },
]

test('the plan copy matches the market on every branch of planInstall', (t) => {
  if (!planInstall) return t.skip('vyra-plugin-market is not installed beside this package')
  for (const platform of ['win32', 'linux', 'darwin']) {
    for (const { template, bundles } of ELABORATE) {
      const index = new Map(bundles)
      assert.deepEqual(tools.planInstall(template, index, platform), planInstall(template, index, platform), `planInstall ${template.members.map((m) => m.name).join(',')} on ${platform}`)
    }
  }
})

test('the plan copy matches the market on planSwitch', async (t) => {
  if (!planInstall) return t.skip('vyra-plugin-market is not installed beside this package')
  const { planSwitch } = await import('../../vyra-plugin-market/workbench/plan.mjs')
  assert.equal(typeof tools.planSwitch, 'function')
  const index = new Map([
    ['a', { installed: true, enabled: true }],
    ['b', { installed: true, enabled: false }],
    ['c', { installed: true, enabled: true, readOnlyReason: 'management-required' }],
    ['d', { installed: true, enabled: true }],
  ])
  const target = { members: [{ name: 'a' }, { name: 'b' }, { name: 'z', enabled: false }] }
  const current = { members: [{ name: 'a' }, { name: 'c' }, { name: 'd' }, { name: 'b' }] }
  assert.deepEqual(tools.planSwitch(target, current, index), planSwitch(target, current, index))
  assert.deepEqual(tools.planSwitch(target, undefined, index), planSwitch(target, undefined, index))
})

test('workbench_apply without confirm writes nothing and returns the plan', () => {
  const answer = tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }] })
  assert.equal(answer.applied, false)
  assert.equal(store.read('w1').members.length, 1)
})

test('workbench_apply with confirm writes, sets dirty and reports the diff', () => {
  const answer = tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }], confirm: true })
  assert.equal(answer.applied, true)
  assert.deepEqual(answer.diff, [{ op: 'add', name: 'dsh-vyra-file-manager' }])
  const after = store.read('w1')
  assert.equal(after.dirty, true)
  assert.deepEqual(after.members.map((m) => m.name), ['dsh-vyra-free-model', 'dsh-vyra-file-manager'])
  assert.equal(after.members[1].source, 'agent', 'the added member records who added it')
})

test('workbench_apply refuses an unknown workbench and the service itself', () => {
  assert.throws(() => tools.apply.execute({ id: 'ghost', changes: [], confirm: true }), /unknown workbench/)
  assert.throws(() => tools.apply.execute({ id: 'w1', changes: [{ op: 'disable', name: 'dsh-vyra-workbench' }], confirm: true }), /cannot change the workbench service/)
})

test('workbench_undo walks back the last apply', () => {
  tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }], confirm: true })
  const answer = tools.undo.execute({ id: 'w1' })
  assert.equal(answer.ok, true)
  assert.equal(store.read('w1').members.length, 1)
})

// `undo` is a stack walk, so it needs one step per change the apply made — not
// one per call. These two pin that: a `confirm: false` call leaves nothing to
// undo, and an apply that both edits the member list and renames the workbench
// takes two steps.
test('a refused confirm leaves the undo history untouched', () => {
  const before = store.history('w1').length
  tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }] })
  assert.equal(store.history('w1').length, before, 'no snapshot without confirm')
  tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }], confirm: true })
  const taken = store.history('w1').length
  assert.equal(taken, before + 2, 'one snapshot for the append and one for the store write')
  tools.undo.execute({ id: 'w1' })
  assert.equal(store.read('w1').members.length, 1, 'one undo reaches the state before the apply')
})

test('an apply that renames and edits members behaves as one change, and undo restores it', () => {
  const before = store.history('w1').length
  const answer = tools.apply.execute({
    id: 'w1',
    changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }, { op: 'rename', title: { zh: '改编' } }],
    confirm: true,
  })
  assert.equal(answer.applied, true)
  assert.deepEqual(answer.diff, [{ op: 'add', name: 'dsh-vyra-file-manager' }, { op: 'rename', title: { zh: '改编' } }])
  assert.equal(store.read('w1').title.zh, '改编')
  // One step for the member list, one for the rename, one for the store's own
  // write: three, so the walk has to undo twice to remove both things the
  // caller asked for. (The store's append is still one deeper — see the reorder
  // test below for what it costs.)
  assert.equal(store.history('w1').length, before + 3)
  const first = tools.undo.execute({ id: 'w1' })
  const second = tools.undo.execute({ id: 'w1' })
  assert.equal(first.ok && second.ok, true)
  const restored = store.read('w1')
  assert.equal(restored.title.zh, '我的')
  assert.deepEqual(restored.members.map((m) => m.name), ['dsh-vyra-free-model'])
})

test('a reorder is its own undo step, so one undo puts the order back', () => {
  tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'aaa-first' }], confirm: true })
  // `store.write` snapshots under `write` and `apply` adds one, so each apply
  // costs two; `undo` then walks back one at a time. One add and one reorder
  // therefore have to be followed by FOUR undos to reach the original document:
  // reorder, the store's append for the reorder, the add, the store's append
  // for the add.
  const afterAdd = store.history('w1').length
  assert.equal(afterAdd, 2)
  tools.apply.execute({ id: 'w1', changes: [{ op: 'reorder', name: 'aaa-first', index: 0 }], confirm: true })
  assert.equal(store.history('w1').length, afterAdd + 2, 'one snapshot for reordering, one for the store write')
  assert.deepEqual(store.read('w1').members.map((m) => m.name), ['aaa-first', 'dsh-vyra-free-model'])
  assert.equal(store.read('w1').title.zh, '我的', 'a reorder leaves the title alone')

  tools.undo.execute({ id: 'w1' })
  assert.deepEqual(store.read('w1').members.map((m) => m.name), ['dsh-vyra-free-model', 'aaa-first'], 'step 1: the order is back')
  tools.undo.execute({ id: 'w1' })
  assert.deepEqual(store.read('w1').members.map((m) => m.name), ['dsh-vyra-free-model', 'aaa-first'], "step 2: the store's own append for the reorder")
  tools.undo.execute({ id: 'w1' })
  assert.deepEqual(store.read('w1').members.map((m) => m.name), ['dsh-vyra-free-model'], 'step 3: the added member is gone')
  tools.undo.execute({ id: 'w1' })
  assert.deepEqual(store.read('w1').members.map((m) => m.name), ['dsh-vyra-free-model'])
  assert.equal(store.history('w1').length, 0, 'the walk ends at the document as it was first written')
})

test('an operation that changes nothing is not reported as a change', () => {
  const answer = tools.apply.execute({
    id: 'w1',
    changes: [{ op: 'enable', name: 'dsh-vyra-free-model' }, { op: 'rename', title: { zh: '我的' } }],
    confirm: true,
  })
  assert.deepEqual(answer.diff, [], 'already enabled and already titled that way')
})

test('sectionText is short, names the members, and is absent without an active workbench', () => {
  assert.equal(tools.sectionText(null, null), undefined)
  const text = tools.sectionText('w1', store.read('w1'))
  assert.ok(text.includes('我的'))
  assert.ok(text.includes('dsh-vyra-free-model'))
  assert.ok(text.length <= 400)
})

// The section goes into every model request, so its cap has to hold for the
// worst input the schema allows — not only for a one-member workbench. 40
// members, 200-character names and a 400-character capabilities sentence are
// all legal documents; the cut must still land inside 400 characters, whole.
test('sectionText stays under 400 characters for the largest legal workbench', () => {
  const big = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) })
  const members = Array.from({ length: 40 }, (_, index) => ({ name: `member-${index}`, title: { zh: '很长的成员标题'.repeat(4) } }))
  big.write({ schema: 'vyra.workbench/1', id: 'big', title: { zh: '超长的工作台名字'.repeat(6) }, members, capabilities: { zh: '能力说明。'.repeat(60) } })
  const bigTools = createTools({ store: big, templates: () => TEMPLATES, root: big.root })
  const text = bigTools.sectionText('big', big.read('big'))
  assert.ok(text.length <= 400, `length was ${text.length}`)
  assert.ok(text.length > 380, 'it uses the room it has rather than truncating early')
  assert.ok(text.endsWith('…'), 'the cut is visible, not a silently dropped tail')
})
