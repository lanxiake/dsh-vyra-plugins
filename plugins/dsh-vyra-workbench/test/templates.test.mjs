// The service's template copy must be the index's templates, field for field.
//
// `lib/templates.data.json` is written by `node scripts/build-index.mjs` from the
// same array `docs/index.json` publishes, and this test is the service's own
// guard on it: it must not need the repository's scripts to notice that a
// template edit stopped reaching the service. (The build-time side has its own
// guard — `scripts/workbench-build.mjs`'s `templateDrift`, called from
// `verify:index` — so a drift fails in both places.)
//
// The two documents are compared as *derived today* rather than as byte-equal,
// because a copy that is stale in one field is exactly the bug this catches:
// `shop` and `office` lost their `nav` once and nothing noticed for two review
// rounds.

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadTemplates } from '../lib/context.mjs'

const here = dirname(fileURLToPath(import.meta.url))
/** The plugin folder; its parent is `plugins/`, whose parent is the repository root. */
const pluginRoot = resolve(here, '..')
const repoRoot = resolve(pluginRoot, '..', '..')

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

test('the bundled copy of the templates holds every template of the index', () => {
  const index = readJson(resolve(repoRoot, 'docs/index.json'))
  const copy = readJson(resolve(pluginRoot, 'lib/templates.data.json'))
  assert.ok(Array.isArray(index.workbenches), 'docs/index.json carries a workbenches array')
  assert.deepEqual(
    copy,
    index.workbenches,
    'lib/templates.data.json must equal docs/index.json workbenches — rebuild with `node scripts/build-index.mjs`',
  )
})

test('every template the service serves carries the entries and members the index publishes', () => {
  const index = readJson(resolve(repoRoot, 'docs/index.json'))
  const templates = loadTemplates()
  assert.equal(templates.length, index.workbenches.length, 'no template is dropped')
  for (const [position, template] of templates.entries()) {
    const published = index.workbenches[position]
    assert.equal(template.id, published.id, `template ${position} keeps its order`)
    // The two fields that drifted before: a template with no `nav` installs a
    // workbench with no entry at all when the service, rather than the market,
    // is the one that applies it.
    assert.deepEqual(template.nav, published.nav, `${template.id}: nav matches the index`)
    assert.deepEqual(template.actions, published.actions, `${template.id}: actions match the index`)
    assert.deepEqual(
      template.members.map((member) => member.name),
      published.members.map((member) => member.name),
      `${template.id}: members match the index, in order`,
    )
  }
})

test('each member of each template is a package the index lists', () => {
  const index = readJson(resolve(repoRoot, 'docs/index.json'))
  const listed = new Set(index.plugins.map((entry) => entry.name))
  for (const template of loadTemplates()) {
    for (const member of template.members) {
      assert.ok(listed.has(member.name), `${template.id}: ${member.name} is in the index`)
    }
  }
})

test('a template with a blank member title is refused rather than hidden', () => {
  // The template shape is enforced at build time; this guards the service's
  // own reading of it, which happens once at mount. A member without a name is
  // the one thing that would make `planInstall` row for row unreadable.
  for (const template of loadTemplates()) {
    for (const [position, member] of template.members.entries()) {
      assert.equal(typeof member.name, 'string')
      assert.notEqual(member.name, '', `${template.id}: members[${position}] has a name`)
    }
  }
})

test('the copy of the rule in lib/ is what the generator writes today', async () => {
  // The package cannot carry `scripts/workbench-schema.mjs` (a published package
  // cannot include a file above its own directory), so the build renders the one
  // implementation into `lib/schema.rules.mjs`. This is the service's own guard
  // on that copy: it imports the generator from the repository root and compares
  // its output with the file on disk, byte for byte. In an installed package the
  // repository (and so the generator) does not exist; the copy is then simply
  // the shipped file, and the build-side guard in
  // `scripts/workbench-build.test.mjs` is the one that ran.
  let generate
  try {
    generate = await import(new URL('../../../scripts/workbench-generate.mjs', import.meta.url))
  } catch {
    console.log('repository scripts not present beside the package; the generated copy was checked at build time')
    return
  }
  const { rules: expectedRules, platforms } = generate.renderServiceRules(repoRoot)
  assert.equal(
    readFileSync(resolve(pluginRoot, 'lib/schema.rules.mjs'), 'utf8'),
    expectedRules,
    'lib/schema.rules.mjs is stale — run `node scripts/build-index.mjs`',
  )
  assert.equal(
    readFileSync(resolve(pluginRoot, 'lib/when-platforms.json'), 'utf8'),
    platforms,
    'lib/when-platforms.json is stale — run `node scripts/build-index.mjs`',
  )
})

test('the platform list the service validates against is the one it ships', async () => {
  const { WHEN_PLATFORMS } = await import('../lib/schema.mjs')
  const shipped = JSON.parse(readFileSync(resolve(pluginRoot, 'lib/when-platforms.json'), 'utf8'))
  assert.deepEqual(WHEN_PLATFORMS, shipped)
})
