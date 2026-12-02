import { strict as assert } from 'node:assert'
import { beforeEach, test } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSectionText, createTools } from '../lib/tools.mjs'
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
  // REVIEW FIX: the field used to be called `installed`, which read as "this
  // template is installed" while it actually counted members already present in
  // a stored workbench. The name now says what it counts; the count is still 1
  // (dsh-vyra-free-model is in w1, dsh-vyra-file-manager is in nothing).
  assert.equal(answer.templates[0].membersInKnownWorkbenches, 1, 'one of its members is in a stored workbench')
  assert.equal(answer.templates[0].installed, undefined, 'no field whose name overstates what it counts')
  assert.deepEqual(answer.workbenches.map((w) => w.id), ['w1'])
  // The brief asserted `active: null`. The host's schema subset has no union
  // type, so `active` is an optional string that is OMITTED when nothing is
  // active (an optional property cannot hold `null`, and `null` there would be
  // a schema violation at registration). The intent — "nothing is active" — is
  // asserted on all three readings a caller could use.
  assert.equal(answer.active, undefined, 'no active workbench: the property is left out')
  assert.equal(Object.hasOwn(answer, 'active'), false)
  assert.deepEqual(answer.workbenches.filter((w) => w.active), [])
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
  {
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
  // absent *and* platform-conditional: on an unknown platform the row keeps
  // `install` but is deferred, so a copy that forgot either the field or the
  // list diverges on the `undefined` pass below
  { template: temp([{ name: 'a', when: { platforms: ['linux'] } }, { name: 'b' }]), bundles: [['a', { installed: false }]] },
]

// `{ skip }` rather than `t.skip()`: the runner then *reports* the skip, so a
// run without the market beside this package shows `skipped 2` instead of a
// suite that looks complete. `pnpm run test:workbench` refuses to run without it.
const marketSkip = planInstall === undefined ? 'vyra-plugin-market is not installed beside this package' : false

test('the plan copy matches the market on every branch of planInstall', { skip: marketSkip }, () => {
  // `undefined` is the unknown platform: the page had no boot payload, so the
  // deferral branch is the one a browser actually reaches.
  for (const platform of ['win32', 'linux', 'darwin', undefined]) {
    for (const { template, bundles } of ELABORATE) {
      const index = new Map(bundles)
      assert.deepEqual(tools.planInstall(template, index, platform), planInstall(template, index, platform), `planInstall ${template.members.map((m) => m.name).join(',')} on ${platform ?? '(unknown)'}`)
    }
  }
})

test('the plan copy matches the market on planSwitch', { skip: marketSkip }, async () => {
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

// ---------------------------------------------------------------- review fixes

// A surrogate pair is ONE character of a name but TWO of a JavaScript string.
// A `slice` at the 400th code unit can therefore end the section on half an
// emoji, which is not text: the section is cut on code points, and the cut
// helper every member title goes through honours the same limit, so a long
// title cannot split one either.
const EMOJI = '\u{1F600}'
const isLoneSurrogate = (text) => /\p{Cs}/u.test(text)

test('sectionText cuts on a code-point boundary, never through an emoji', () => {
  // Two things must hold at once: the cut never splits a surrogate pair, and
  // the section never exceeds 400 CODE POINTS — the unit the cap is counted in.
  // A 399-code-point slice of a string full of emoji is ~798 UTF-16 code units
  // long, so a fixture that checks `.length` alone would be meaningless.
  let splitting
  for (let filler = 200; filler < 400 && splitting === undefined; filler += 1) {
    const document = {
      schema: 'vyra.workbench/1',
      id: 'emoji',
      title: { zh: '表情' },
      members: [{ name: 'pkg-a' }],
      capabilities: { zh: `${'能'.repeat(filler)}${EMOJI.repeat(40)}` },
    }
    const uncut = buildSectionText('emoji', document, undefined) ?? ''
    // Find a document where the naive UTF-16 cut ends ON an emoji: the
    // character before its marker is a lone high surrogate. (Any document whose
    // 400th code unit lands inside the run will produce that.)
    const naive = `${uncut.slice(0, 399)}…`
    if (isLoneSurrogate(naive) && /[\uD800-\uDBFF]…$/u.test(naive)) splitting = { document }
  }
  assert.notEqual(splitting, undefined, 'no fixture was found where a UTF-16 cut would split an emoji')

  const store_ = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) })
  store_.write(splitting.document)
  const tools_ = createTools({ store: store_, templates: () => TEMPLATES, root: store_.root })
  const text = tools_.sectionText('emoji', store_.read('emoji'))
  assert.equal(isLoneSurrogate(text), false, 'no half surrogate survived the cut')
  const characters = Array.from(text)
  assert.ok(characters.length <= 400, `code points were ${characters.length}`)
  assert.ok(characters.length > 380, 'the room is used, not truncated early')
  // Cut on code points, so the marker follows a whole character, never half of one.
  assert.equal(characters.at(-1), '…')
  assert.notEqual(text.at(-2), String.fromCharCode(EMOJI.charCodeAt(0)), 'the character before the marker is not a bare high surrogate')

  // The same rule for a member title: 24 characters of emoji, plus the marker.
  const long = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) })
  long.write({ schema: 'vyra.workbench/1', id: 'w2', title: { zh: '表情二号' }, members: [{ name: 'pkg-b', title: { zh: EMOJI.repeat(40) } }] })
  const longTools = createTools({ store: long, templates: () => TEMPLATES, root: long.root })
  const titled = longTools.sectionText('w2', long.read('w2'))
  assert.ok(titled.includes(`${EMOJI.repeat(23)}…`), 'the member title was cut at 24 whole emoji and marked')
  assert.equal(isLoneSurrogate(titled), false)
})

test('workbench_apply refuses the service under any spelling', () => {
  for (const name of ['dsh-vyra-workbench', ' DSH-VYRA-WORKBENCH ', '@x/dsh-vyra-workbench', 'DSH-Vyra-Workbench', ' @scope/dsh-vyra-workbench\t']) {
    assert.throws(() => tools.apply.execute({ id: 'w1', changes: [{ op: 'disable', name }], confirm: true }), /cannot change the workbench service/, name)
    assert.throws(() => tools.preview.execute({ id: 'w1', changes: [{ op: 'disable', name }] }), /cannot change the workbench service/, name)
  }
  // A different package that merely mentions the name is still allowed.
  assert.doesNotThrow(() => {
    tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-workbench-extras' }] })
  })
})

test('a plan-only apply reports the same changes in plan and diff', () => {
  // `reorder` to where the member already is, then a real `add`: a no-op that
  // must appear in neither half, and a change that must appear in both.
  tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'pkg-b' }], confirm: true })
  const answer = tools.apply.execute({
    id: 'w1',
    changes: [{ op: 'reorder', name: 'pkg-b', index: 1 }, { op: 'disable', name: 'pkg-b' }],
  })
  assert.equal(answer.applied, false)
  assert.deepEqual(answer.diff, [{ op: 'disable', name: 'pkg-b' }])
  assert.deepEqual(answer.plan.changes, answer.diff, 'plan.changes and diff are the same set, the same rule')
  assert.deepEqual(answer.plan.changes, [{ op: 'disable', name: 'pkg-b' }])
})

test('a record bundle that cannot be written is reported, not swallowed', () => {
  // A file where the record's directory should be makes `writeRecord` fail.
  const blocked = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-')) })
  blocked.write({ schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, members: [{ name: 'dsh-vyra-free-model' }] })
  const dir = join(blocked.root, 'packages', 'dsh-vyra-workbench-w1-local')
  mkdirSync(join(blocked.root, 'packages'), { recursive: true })
  writeFileSync(dir, 'not a directory')
  const blockedTools = createTools({ store: blocked, templates: () => TEMPLATES, root: blocked.root })
  const answer = blockedTools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'pkg-c' }], confirm: true })
  assert.equal(answer.applied, true, 'the definition is what the call promised; the bundle is derived')
  assert.equal(answer.record.written, false)
  assert.match(answer.record.error, /EEXIST|ENOTDIR|exist/i)
  assert.equal(blocked.read('w1').members.length, 2, 'and the workbench itself was written')
})

test('a normal apply reports the record bundle it wrote', () => {
  const answer = tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'pkg-d' }], confirm: true })
  assert.equal(answer.record.written, true)
  assert.equal(existsSync(join(store.root, 'packages', 'dsh-vyra-workbench-w1-local', 'package.json')), true)
})

test('workbench_list counts members already in a stored workbench, and says so', () => {
  const answer = tools.list.execute({})
  const starter = answer.templates.find((entry) => entry.id === 'starter')
  assert.equal(starter.installed, undefined, 'no field whose name overstates what it counts')
  assert.equal(starter.members, 2)
  assert.equal(starter.membersInKnownWorkbenches, 1, 'dsh-vyra-free-model is in w1; dsh-vyra-file-manager is in none')
  assert.equal(starter.membersUnaccounted, 1)
})

test('every tool declares an output schema the host accepts, and it covers the real return value', () => {
  // The subset `ctx.tools.register` enforces (`assertSupportedJsonSchema` in the
  // host's dsh-tools): type/oneOf/properties/required/additionalProperties/items/
  // enum/const + annotations. `type` must be ONE string — "type arrays are not
  // supported" — and `format`/`minimum` are not keywords at all.
  const CONSTRAINT = new Set(['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const'])
  const ANNOTATION = new Set(['description', 'title', 'default', 'examples'])
  const TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']
  const check = (node, path, seen = new Set()) => {
    assert.equal(typeof node, 'object')
    assert.equal(seen.has(node), false, `${path} is circular`)
    seen.add(node)
    for (const key of Object.keys(node)) {
      assert.ok(CONSTRAINT.has(key) || ANNOTATION.has(key), `${path}.${key} is not a supported keyword`)
    }
    if (node.type !== undefined) assert.ok(TYPES.includes(node.type), `${path}.type must be one string, was ${JSON.stringify(node.type)}`)
    for (const [key, child] of Object.entries(node.properties ?? {})) check(child, `${path}.properties.${key}`, seen)
    if (node.items !== undefined) check(node.items, `${path}.items`, seen)
    seen.delete(node)
  }

  // A validator for the enforced subset, plus the runtime rule that matters
  // here: an optional property may be ABSENT, but if present it must be valid —
  // `undefined` is "absent" to the host (`!Object.hasOwn(v, k) || v[k] === undefined`).
  const validate = (schema, value, path) => {
    if (schema.oneOf !== undefined) {
      const matches = schema.oneOf.filter((branch) => validate(branch, value, path).length === 0)
      return matches.length === 1 ? [] : [`${path} must match exactly one oneOf branch`]
    }
    if (schema.type === 'object') {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${path} must be an object`]
      const out = []
      for (const key of schema.required ?? []) if (!Object.hasOwn(value, key) || value[key] === undefined) out.push(`${path}.${key} is required`)
      for (const [key, child] of Object.entries(schema.properties ?? {})) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) continue
        out.push(...validate(child, value[key], `${path}.${key}`))
      }
      return out
    }
    if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((entry, index) => (schema.items === undefined ? [] : validate(schema.items, entry, `${path}[${index}]`))) : [`${path} must be an array`]
    if (schema.type === 'string') return typeof value === 'string' ? [] : [`${path} must be a string`]
    if (schema.type === 'boolean') return typeof value === 'boolean' ? [] : [`${path} must be a boolean`]
    if (schema.type === 'integer') return Number.isInteger(value) ? [] : [`${path} must be an integer`]
    if (schema.type === 'null') return value === null ? [] : [`${path} must be null`]
    return []
  }

  const answers = {
    list: tools.list.execute({}),
    get: tools.get.execute({ id: 'w1' }),
    // Both halves of `preview`, and both halves of `apply`.
    previewTemplate: tools.preview.execute({ template: 'starter', bundles: [] }),
    previewChanges: tools.preview.execute({ id: 'w1', changes: [{ op: 'add', name: 'pkg-e' }] }),
    applyPlanOnly: tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'pkg-e' }] }),
    apply: tools.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'pkg-e' }], confirm: true }),
    undo: tools.undo.execute({ id: 'w1' }),
  }
  for (const name of ['list', 'get', 'preview', 'apply', 'undo']) {
    check(tools[name].output.schema, `${name}.output.schema`)
    check(tools[name].parameters, `${name}.parameters`)
  }
  // `type: ['string','null']` must be gone: `active` is optional, and when the
  // property is present it is a string.
  assert.equal(tools.list.output.schema.properties.active.type, 'string')
  assert.equal(tools.list.output.schema.required.includes('active'), false)

  // Every answer the tools actually produce validates, including the branches
  // only one call reaches (a template plan, a change plan, a plan-only apply).
  assert.deepEqual(validate(tools.list.output.schema, answers.list, 'list'), [])
  assert.deepEqual(validate(tools.get.output.schema, answers.get, 'get'), [])
  assert.deepEqual(validate(tools.preview.output.schema, answers.previewTemplate, 'preview template'), [])
  assert.deepEqual(validate(tools.preview.output.schema, answers.previewChanges, 'preview changes'), [])
  assert.deepEqual(validate(tools.apply.output.schema, answers.applyPlanOnly, 'apply plan only'), [])
  assert.deepEqual(validate(tools.apply.output.schema, answers.apply, 'apply'), [])
  assert.deepEqual(validate(tools.undo.output.schema, answers.undo, 'undo'), [])
  // The `active` property when it IS set must still validate.
  store.setState({ active: 'w1' })
  assert.deepEqual(validate(tools.list.output.schema, tools.list.execute({}), 'list active'), [])
})

// --- a plan is only as good as the catalogue it was read against (A3) ---------

test('preview with no catalogue answers unknown instead of inventing installs', () => {
  // The review's finding: the service planned against its own template copy, so
  // a member the market shows as installed could read "install" here. With no
  // bundle list there is no catalogue, and every row says so.
  const plan = tools.preview.execute({ template: 'starter' })
  assert.equal(plan.catalogue, 'unknown')
  assert.deepEqual(plan.rows.map((row) => row.state), ['unknown', 'unknown'])
  assert.deepEqual(plan.rows.map((row) => row.name), ['dsh-vyra-free-model', 'dsh-vyra-file-manager'])
  // Nothing is deferred and nothing is blocked: those are decisions the
  // platform and the index make, and neither was consulted.
  assert.deepEqual(plan.deferred, [])
  assert.deepEqual(plan.blocked, [])
})

test('preview with a catalogue answers exactly the market plan', { skip: marketSkip }, () => {
  const bundles = [['dsh-vyra-free-model', { installed: true, enabled: true }]]
  const plan = tools.preview.execute({ template: 'starter', bundles })
  assert.equal(plan.catalogue, 'arguments')
  const expected = planInstall(TEMPLATES[0], new Map(bundles), process.platform)
  assert.deepEqual(plan.rows, expected.rows, 'the same input gives the same rows')
})

test('a change plan with no catalogue says unknown rather than claiming an order', () => {
  const plan = tools.preview.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-vyra-file-manager' }] })
  assert.equal(plan.catalogue, 'unknown')
  assert.deepEqual(plan.rows, [{ name: 'dsh-vyra-file-manager', state: 'unknown' }])
  // The document side is still exact: the diff is a fact about the file.
  assert.deepEqual(plan.diff, [{ op: 'add', name: 'dsh-vyra-file-manager' }])
})

// --- one member shape across every writer (A2) --------------------------------

test('add keeps the template member title, role and platform rule', () => {
  const templates = [{
    schema: 'vyra.workbench/1',
    id: 'creator',
    members: [{ name: 'dsh-remotion', title: { zh: '视频' }, role: 'tool', when: { platforms: ['win32'] } }],
  }]
  const local = createStore({ root: mkdtempSync(join(tmpdir(), 'wb-a2-')) })
  local.write({ schema: 'vyra.workbench/1', id: 'w1', title: { zh: 'x' }, members: [{ name: 'dsh-vyra-free-model' }] })
  const scoped = createTools({ store: local, templates: () => templates, root: local.root })
  const answer = scoped.apply.execute({ id: 'w1', changes: [{ op: 'add', name: 'dsh-remotion' }], confirm: true })
  const added = answer.workbench.members.find((member) => member.name === 'dsh-remotion')
  assert.deepEqual(added.title, { zh: '视频' })
  assert.equal(added.role, 'tool')
  assert.deepEqual(added.when, { platforms: ['win32'] })
  assert.equal(added.source, 'agent')
})

test('a member the market wrote as a bare name is normalized by the service', () => {
  // The record bundle carries `dsh.workbench.members` as names; a document that
  // came through that path must still be a full member list once stored.
  const written = store.write({ schema: 'vyra.workbench/1', id: 'w2', members: ['dsh-ffmpeg'] })
  assert.equal(written.ok, true, JSON.stringify(written.errors ?? null))
  assert.deepEqual(written.workbench.members[0], { name: 'dsh-ffmpeg', required: false, enabled: true, role: 'member' })
})
