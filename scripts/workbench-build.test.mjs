// The build-time half of the workbench templates: one rule, one derivation.
//
// Three things are pinned here, all of them things a review found were *not*
// pinned before this file existed:
//
// 1. the service's copy (`plugins/dsh-vyra-workbench/lib/templates.data.json`)
//    equals the templates `node scripts/build-index.mjs` derives from the
//    package declarations — the drift the review found had already shipped;
// 2. `docs/index.json`'s `workbenches` equals the same derived array, so an
//    index edit that skips `build-index` fails here;
// 3. `normalizeMembers` — the one member shape the service, the build and the
//    market's inlined copy all use — folds every accepted input onto the same
//    output.
//
// It runs under a bare `node` with no dependency, which is why it lives in
// `scripts/` and imports `.mjs` modules only.

import { strict as assert } from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { deriveCapabilities, deriveEntries, readTemplates, templateDrift } from './workbench-build.mjs'
import * as generate from './workbench-generate.mjs'
import { checkWorkbenches, normalizeMembers, validateWorkbench } from './workbench-schema.mjs'

const root = resolve(import.meta.dirname, '..')
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))


const derived = readTemplates(root)

test('the templates derive with no problem', () => {
  assert.deepEqual(derived.problems, [])
  assert.equal(derived.templates.length, 5, 'five templates')
  assert.deepEqual(derived.templates.map((template) => template.id), ['starter', 'creator', 'shop', 'dev', 'office'])
})

test('the service copy is the derived templates, field for field', () => {
  // This is the guard the review asked for: `lib/templates.data.json` had empty
  // `nav` for two templates and no `icon` for any, and nothing compared it with
  // anything. A template edit that forgets `build-index` fails here.
  const copy = readJson('plugins/dsh-vyra-workbench/lib/templates.data.json')
  assert.deepEqual(copy, derived.templates, 'lib/templates.data.json is stale — run `node scripts/build-index.mjs`')
})

test('the service copy of the rule is what the generator writes today', () => {
  // A published package cannot carry a file from above its own directory, so the
  // one rule implementation is *rendered* into the package. This is the guard on
  // that copy: byte for byte, against the generator — the service's own
  // `test/templates.test.mjs` compares it with the same generator through its
  // own import path, so a hand edit to the generated file fails both suites.
  const { renderServiceRules } = generate
  const { rules, platforms } = renderServiceRules(root)
  assert.equal(
    readFileSync(join(root, 'plugins/dsh-vyra-workbench/lib/schema.rules.mjs'), 'utf8'),
    rules,
    'lib/schema.rules.mjs is stale — run `node scripts/build-index.mjs`',
  )
  assert.equal(
    readFileSync(join(root, 'plugins/dsh-vyra-workbench/lib/when-platforms.json'), 'utf8'),
    platforms,
    'lib/when-platforms.json is stale — run `node scripts/build-index.mjs`',
  )
})

test('the service package ships the generated copies inside its own directory', () => {
  const pkg = readJson('plugins/dsh-vyra-workbench/package.json')
  assert.ok(pkg.files.includes('lib'), 'files lists lib/, which is where the generated copies live')
  for (const entry of pkg.files) {
    assert.ok(!entry.startsWith('..'), `files must stay inside the package, found ${entry}`)
  }
  for (const name of ['lib/schema.rules.mjs', 'lib/when-platforms.json', 'lib/templates.data.json']) {
    assert.ok(existsSync(join(root, 'plugins/dsh-vyra-workbench', name)), `${name} is generated and shipped`)
  }
})

test('the published index carries the derived templates, field for field', () => {
  const index = readJson('docs/index.json')
  assert.deepEqual(templateDrift(index.workbenches, derived.templates), [])
  assert.deepEqual(index.workbenches, derived.templates, 'docs/index.json is stale — run `node scripts/build-index.mjs`')
})

test('templateDrift names both directions of drift', () => {
  const [first, ...rest] = derived.templates
  const stale = rest.map((template) => (template.id === 'shop' ? { ...template, nav: [] } : template))
  const problems = templateDrift(stale.concat(), derived.templates)
  assert.ok(problems.some((line) => line.includes('workbench shop')), problems.join('\n'))
  const missing = templateDrift([first], derived.templates)
  assert.ok(missing.some((line) => line.includes('the document lists 1')), missing.join('\n'))
  const extra = templateDrift([...derived.templates, { ...first, id: 'bonus' }], derived.templates)
  assert.ok(extra.some((line) => line.includes('workbench bonus: published but not derived')), extra.join('\n'))
})

test('a hand-written entry names a package the template lists', () => {
  // The shipped templates write their `nav` / `actions` by hand: the six packages
  // that declare `dsh.workbench` in their own `package.json` are the ones that
  // do, and the rest do not yet. What a template must never do is open a seat on
  // a package it does not list — that entry is one the installed workbench cannot
  // resolve, so the shelf would offer a door with nothing behind it.
  for (const template of derived.templates) {
    const members = new Set(template.members.map((member) => member.name))
    for (const kind of ['nav', 'actions']) {
      for (const entry of template[kind]) {
        assert.ok(
          typeof entry.workbench === 'string' && members.has(entry.workbench),
          `${template.id}: ${kind} ${entry.id} names ${entry.workbench}, which the template does not list`,
        )
      }
    }
  }
})

test('deriveEntries keeps a hand-written entry, drops duplicates, and orders members first-wins', () => {
  const declarations = (name) => ({
    a: { nav: [{ id: 'a.home' }, { id: 'shared' }], actions: [{ id: 'a.go' }] },
    b: { nav: [{ id: 'b.home' }, { id: 'shared' }] },
  })[name]
  const filled = deriveEntries(
    { members: [{ name: 'a' }, { name: 'b' }], nav: [{ id: 'mine' }] },
    declarations,
  )
  assert.deepEqual(filled.nav.map((entry) => entry.id), ['mine', 'a.home', 'shared', 'b.home'])
  assert.deepEqual(filled.actions.map((entry) => entry.id), ['a.go'])
})

test('deriveCapabilities keeps a written one and otherwise merges the members first-wins', () => {
  const declarations = {
    a: { capabilities: { zh: '甲', en: 'A' } },
    b: { capabilities: { zh: '乙' } },
  }
  assert.deepEqual(deriveCapabilities({ members: [{ name: 'a' }, { name: 'b' }] }, (name) => declarations[name]), { zh: '甲', en: 'A' })
  assert.deepEqual(
    deriveCapabilities({ members: [{ name: 'a' }], capabilities: { zh: '手写' } }, (name) => declarations[name]),
    { zh: '手写' },
  )
})

test('normalizeMembers folds every accepted shape onto one', () => {
  const object = { name: 'a', required: true, enabled: false, role: 'domain', title: { zh: '甲' }, when: { platforms: ['win32'] } }
  const expected = {
    name: 'a', title: { zh: '甲' }, required: true, enabled: false, role: 'domain', when: { platforms: ['win32'] },
  }
  // A bare name — the shape a record bundle's `dsh.workbench.members` uses.
  assert.deepEqual(normalizeMembers(['a']), [{ name: 'a', required: false, enabled: true, role: 'member' }])
  // An object, with every optional field kept.
  assert.deepEqual(normalizeMembers([object]), [expected])
  // The market's edit path wraps the array once more; it must read the same.
  assert.deepEqual(normalizeMembers([[object]]), [expected])
  // Unreadable entries are dropped, not guessed at.
  assert.deepEqual(normalizeMembers(['', 7, null, { name: '' }, { name: 5 }]), [])
  // A `title` the input did not carry stays absent — the shape never invents one.
  assert.equal('title' in normalizeMembers([{ name: 'a' }])[0], false)
  // `when` is copied, not aliased: a caller mutating the input must not change it.
  const input = { name: 'a', when: { platforms: ['win32'] } }
  const [copy] = normalizeMembers([input])
  input.when.platforms.push('linux')
  assert.deepEqual(copy.when.platforms, ['win32'])
})

test('checkWorkbenches reports a dangling member, a duplicate id and a bad template', () => {
  const good = derived.templates[0]
  const problems = checkWorkbenches(
    {
      workbenches: [
        good,
        good,
        { ...good, id: 'other', members: [{ name: 'not-a-plugin-anywhere' }] },
        { ...good, id: 'Bad Id' },
      ],
    },
    new Set(['dsh-vyra-free-model', 'dsh-vyra-file-manager', 'dsh-vyra-plugin-market']),
  )
  assert.ok(problems.some((line) => line.includes('duplicate id')), problems.join('\n'))
  assert.ok(problems.some((line) => line.includes('not in this index')), problems.join('\n'))
  assert.ok(problems.some((line) => line.startsWith('workbench Bad Id:')), problems.join('\n'))
})

test('the build refuses a template that names a package the index does not list', () => {
  // `buildIndexDocument` re-runs this rule against the real package list, so a
  // template whose member was renamed fails the build with the same wording.
  const problems = checkWorkbenches(
    { workbenches: [{ ...derived.templates[0], members: [{ name: 'dsh-vyra-renamed-away' }] }] },
    new Set(['dsh-vyra-free-model']),
  )
  assert.deepEqual(problems, ['workbench starter: members[0].name "dsh-vyra-renamed-away" is not in this index'])
})

test('validateWorkbench keeps the fields the index republishes and normalizes members', () => {
  const checked = validateWorkbench(derived.templates[0])
  assert.equal(checked.ok, true)
  for (const member of checked.value.members) {
    assert.equal(typeof member.role, 'string')
    assert.equal(typeof member.required, 'boolean')
    assert.equal(typeof member.enabled, 'boolean')
  }
  // A template key this version does not know is dropped, so the index never
  // republishes a field nobody validated.
  const { icon, ...withoutIcon } = checked.value
  assert.equal(icon, undefined)
  assert.equal(validateWorkbench({ ...withoutIcon, id: 'x' }).ok, false, 'the id rule still applies')
})

test('the index orders versions newest first, multi-digit segments included', async () => {
  // The published list used to show `0.11.1` above `0.11.10`: `localeCompare`
  // with `numeric: true` only compares two numeric *strings* digit by digit,
  // so it answers "greater" for '0.11.9' against '0.11.10'. Versions are now
  // compared segment by segment, which is what a reader expects.
  const { compareVersions } = await import('./build-index.mjs')
  const sorted = ['0.9.4', '0.11.10', '0.11.9', '0.1.31-vyra.1', '0.1.30'].sort(compareVersions)
  assert.deepEqual(sorted, ['0.11.10', '0.11.9', '0.9.4', '0.1.31-vyra.1', '0.1.30'])
  assert.ok(compareVersions('1.0.0', '0.99.99') < 0, 'a major bump leads')
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0)
})
