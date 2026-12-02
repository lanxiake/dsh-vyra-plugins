import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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

// `undo` walks back through the snapshots that exist when it runs, and does not
// add one of its own. A second `undo` therefore reaches the state before the
// first, instead of bouncing between the two newest states forever.
test('a second undo walks one step further back instead of oscillating', () => {
  store.write({ ...wb, title: { zh: 'v1' } })
  store.write({ ...wb, title: { zh: 'v2' } })
  store.write({ ...wb, title: { zh: 'v3' } })
  assert.equal(store.read('w1').title.zh, 'v3')

  assert.equal(store.undo('w1').ok, true)
  assert.equal(store.read('w1').title.zh, 'v2')

  assert.equal(store.undo('w1').ok, true)
  assert.equal(store.read('w1').title.zh, 'v1')

  // The feature is a walk back, not an undo/redo pair: nothing re-applies v2.
  // Taking the rest of the history back to v1 empties the stack, which is what
  // "there is nothing further back" looks like.
  assert.deepEqual(store.history('w1'), [])
})

test('history keeps at most 20 snapshots, dropping the oldest', () => {
  store.write(wb)
  for (let i = 0; i < 25; i += 1) store.snapshot('w1', `s${i}`)
  assert.equal(readdirSync(join(store.root, 'history', 'w1')).length, 20)
})

test('state keeps one active workbench and records the actor', () => {
  store.write(wb)
  store.setState({ active: 'w1', actor: 'agent' })
  assert.equal(store.state().active, 'w1')
  assert.equal(store.state().history.at(-1).action, 'activate')
})

test('state refuses an active id that names no stored workbench', () => {
  store.write(wb)
  const refused = store.setState({ active: 'ghost', actor: 'agent' })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /ghost/)
  assert.equal(store.state().active, null, 'a refused activation changes nothing')
  assert.deepEqual(store.state().history, [], 'and records nothing')
  // `null` is the "no workbench is active" value and is always accepted.
  assert.equal(store.setState({ active: null, actor: 'user' }).ok, true)
  assert.equal(store.state().active, null)
  assert.equal(store.setState({ active: 'w1', actor: 'user' }).ok, true)
  assert.equal(store.state().active, 'w1')
})

// Names a credential is actually stored under. Only the suffixes the brief
// fixes are matched by name, so a key ending in `Key` is caught by its suffix
// rule rather than by a spelled-out list of secrets.
test('credential-shaped keys are stripped and reported, including _key names', () => {
  const result = validateUserWorkbench({
    ...wb,
    secretKey: 'a',
    privateKey: 'b',
    signingKey: 'c',
    members: [{ name: 'a', apiKey: 'sk-1' }],
    capabilities: { zh: '能做 A。' },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.stripped.sort(), ['members[0].apiKey', 'privateKey', 'secretKey', 'signingKey'])
  for (const key of ['secretKey', 'privateKey', 'signingKey']) {
    assert.equal(Object.keys(result.value).includes(key), false, `${key} must not be stored`)
  }
})

// The counterpart of the rule above: the innocent keys a workbench carries must
// survive it. `capabilities`, `members`, `nav`, `actions`, `origin`, `lastEdit`,
// `title`, `id`, `dirty`, `createdAt`, `updatedAt`, `schema` and `description`
// all price a document that must come back unchanged.
test('innocent keys are not mistaken for credentials', () => {
  const innocent = {
    schema: 'vyra.workbench/1',
    id: 'w4',
    title: { zh: '台' },
    description: { zh: '说明' },
    origin: { kind: 'blank' },
    dirty: false,
    members: [{ name: 'a' }],
    nav: [{ id: 'a.home' }],
    actions: [{ id: 'a.go', command: 'a.go' }],
    capabilities: { zh: '能做 A。' },
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    lastEdit: { by: 'user' },
  }
  const result = validateUserWorkbench(innocent)
  assert.equal(result.ok, true)
  assert.deepEqual(result.stripped, [])
  assert.deepEqual(Object.keys(result.value).sort(), Object.keys(innocent).sort())
})

// A member carries where it came from (spec §6.2 GC rule 1: `source = template |
// user`), and Task 9's import path writes it. Validating a member with one must
// not throw: an import is exactly where an unexpected field shows up.
test('a member carrying a provenance source validates and keeps it', () => {
  const result = validateUserWorkbench({ ...wb, members: [{ name: 'a', source: 'agent' }, { name: 'b', source: 'template' }] })
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.members.map((m) => [m.name, m.source]), [['a', 'agent'], ['b', 'template']])
  assert.equal(store.write({ ...wb, members: [{ name: 'a', source: 'agent' }] }).ok, true)
  assert.deepEqual(store.read('w1').members, [{ name: 'a', required: false, enabled: true, role: 'member', source: 'agent' }])
})

// Decision: an unknown provenance is a problem, not a value to guess at. The
// GC rule in spec §6.2 uninstalls only members recorded as `template` or `user`,
// so a member whose source this version cannot read is refused with a message
// naming the allowed values — guessing `user` could uninstall a plugin the
// template brought in.
test('an unknown member source is refused with the allowed values', () => {
  const result = validateUserWorkbench({ ...wb, members: [{ name: 'a', source: 'somewhere' }] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, ['members[0].source: unknown source "somewhere" (template | user | agent | import)'])
  // A non-string source is "unknown", not "not a string": the rule the service
  // and the build share reads both through `MEMBER_SOURCES`, and `normalizeMembers`
  // drops either. Wording differs, refusal does not.
  const notText = validateUserWorkbench({ ...wb, members: [{ name: 'a', source: 7 }] })
  assert.equal(notText.ok, false)
  assert.deepEqual(notText.errors, ['members[0].source: unknown source 7 (template | user | agent | import)'])
})

// A4: every editor value the market page can write must be one the service
// accepts — and the page's values are read out of its bundle, not copied here, so
// a new spelling added to the page without the service fails this test.
{
  const marketClient = readFileSync(new URL('../../vyra-plugin-market/client.js', import.meta.url), 'utf8')
  const marketEditors = [...new Set([...marketClient.matchAll(/lastEdit:\s*\{\s*by:\s*'([^']+)'/gu)].map((match) => match[1]))]
  const written = marketEditors
  test('every lastEdit.by the market page writes validates and is stored as written', () => {
    assert.ok(written.length > 0, 'the page writes at least one editor')
    for (const by of written) {
      const document = { ...wb, dirty: true, lastEdit: { by, at: '2026-12-01T00:00:00.000Z' } }
      const checked = validateUserWorkbench(document)
      assert.equal(checked.ok, true, `lastEdit.by ${by}: ${(checked.errors ?? []).join('; ')}`)
      assert.equal(checked.value.lastEdit.by, by, `lastEdit.by ${by} is stored as written`)
    }
  })
  test('the retired "template" spelling is accepted and folded onto template-sync', () => {
    const checked = validateUserWorkbench({ ...wb, lastEdit: { by: 'template' } })
    assert.equal(checked.ok, true, (checked.errors ?? []).join('; '))
    assert.equal(checked.value.lastEdit.by, 'template-sync', 'an old market build writes a document the store can still read')
  })
  test('an unknown editor is still refused', () => {
    const checked = validateUserWorkbench({ ...wb, lastEdit: { by: 'robot' } })
    assert.equal(checked.ok, false)
    assert.deepEqual(checked.errors, ['lastEdit.by: unknown editor "robot" (user | agent | template-sync | template)'])
  })
  test('undo restores a document the store can write again', () => {
    // The snapshot undo restores is the *previous* document; if a write leaves one
    // behind this version cannot read, the undo after it refuses. This walks the
    // whole round trip the market performs: template install, page edit, undo.
    const storeRoot = mkdtempSync(join(tmpdir(), 'wb-a4-'))
    const local = createStore({ root: storeRoot })
    const installed = local.write({ ...wb, dirty: false, lastEdit: { by: 'template-sync', at: '2026-12-01T00:00:00.000Z' } })
    assert.equal(installed.ok, true)
    const edited = local.write({ ...local.read(wb.id), title: { zh: '改过' }, dirty: true, lastEdit: { by: 'user', at: '2026-12-01T01:00:00.000Z' } })
    assert.equal(edited.ok, true, (edited.errors ?? []).join('; '))
    const undone = local.undo(wb.id)
    assert.equal(undone.ok, true, (undone.errors ?? []).join('; '))
    assert.equal(local.read(wb.id).title.zh, wb.title.zh)
    assert.equal(local.write(local.read(wb.id)).ok, true, 'the restored document is writable again')
  })
}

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

// One unreadable file is a problem with that file, not with the directory:
// `list()` still answers for every other workbench and `unreadable()` says which
// file could not be read, so the market can show "this one is broken" instead of
// an empty page.
test('one unreadable file does not take the whole list down', () => {
  assert.equal(store.write(wb).ok, true)
  assert.equal(store.write({ ...wb, id: 'w2' }).ok, true)
  writeFileSync(join(store.root, 'workbenches', 'w2.json'), '{ not json', 'utf8')

  assert.deepEqual(store.list().map((w) => w.id), ['w1'])
  const unreadable = store.unreadable()
  assert.equal(unreadable.length, 1)
  assert.match(unreadable[0].file, /w2\.json$/u)
  assert.ok(unreadable[0].message.length > 0)
})
