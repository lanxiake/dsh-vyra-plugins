import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { validateWorkbench } from './workbench-schema.mjs'
import { WORKBENCH_TEMPLATES } from './workbench-manifest.mjs'

const base = {
  schema: 'vyra.workbench/1',
  id: 'creator',
  title: { zh: '自媒体创作', en: 'Creator' },
  description: { zh: '一句话记灵感' },
  members: [{ name: 'dsh-vyra-media-desk', required: true }],
}

test('a well-formed template passes and keeps its members', () => {
  const result = validateWorkbench(base)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.members.map((m) => m.name), ['dsh-vyra-media-desk'])
})

test('rejects a bad schema marker, a bad id, and an empty member list', () => {
  for (const broken of [
    { ...base, schema: 'vyra.workbench/2' },
    { ...base, id: 'Bad_ID' },
    { ...base, id: 'x' },
    { ...base, members: [] },
  ]) {
    const result = validateWorkbench(broken)
    assert.equal(result.ok, false, JSON.stringify(broken))
    assert.ok(result.errors.length > 0)
  }
})

test('rejects an unknown platform instead of trusting it', () => {
  const result = validateWorkbench({
    ...base,
    members: [{ name: 'dsh-remotion', when: { platforms: ['win32', 'mips'] } }],
  })
  assert.deepEqual(result.errors, ['members[0].when.platforms: unknown platform "mips"'])
})

test('normalizes member defaults and rejects duplicate member names', () => {
  const ok = validateWorkbench({ ...base, members: [{ name: 'a' }, { name: 'b', enabled: false }] })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.value.members, [
    { name: 'a', required: false, enabled: true, role: 'member' },
    { name: 'b', required: false, enabled: false, role: 'member' },
  ])
  const dup = validateWorkbench({ ...base, members: [{ name: 'a' }, { name: 'a' }] })
  assert.deepEqual(dup.errors, ['members[1].name: duplicate member "a"'])
})

test('caps the free-text fields and the member count', () => {
  const long = validateWorkbench({
    ...base,
    members: Array.from({ length: 41 }, (_, i) => ({ name: `p${i}` })),
  })
  assert.ok(long.errors.some((e) => e.startsWith('members: exceeds 40 members')))
  const caps = validateWorkbench({ ...base, capabilities: { zh: 'x'.repeat(401) } })
  assert.ok(caps.errors.includes('capabilities.zh: exceeds 400 characters'))
})

test('every shipped template validates and ids are unique', () => {
  const ids = new Set()
  for (const template of WORKBENCH_TEMPLATES) {
    const result = validateWorkbench(template)
    assert.equal(result.ok, true, `${template.id}: ${result.errors?.join('; ')}`)
    assert.equal(ids.has(template.id), false, `duplicate id ${template.id}`)
    ids.add(template.id)
  }
})

test('a validated template validates again unchanged', () => {
  const first = validateWorkbench({ ...base, members: [{ name: 'a' }, { name: 'b', role: 'domain' }] })
  assert.equal(first.ok, true)
  const second = validateWorkbench(first.value)
  assert.equal(second.ok, true, JSON.stringify(second.errors))
  assert.deepEqual(second.value, first.value, 'normalization is idempotent')
})

test('a non-array list field is reported, never thrown on', () => {
  // `nav`, `actions` and `members` arrive from untrusted JSON (an import, a
  // hand-edited index), so every shape must come back as `{ ok: false }` — a
  // thrown TypeError would surface in the importer as a server error.
  for (const [field, error] of [
    ['nav', 'nav: must be an array'],
    ['actions', 'actions: must be an array'],
    ['members', 'members: must be an array'],
  ]) {
    for (const broken of [{ [field]: 'oops' }, { [field]: 42 }, { [field]: { 0: 'oops' } }]) {
      let result
      assert.doesNotThrow(() => { result = validateWorkbench({ ...base, ...broken }) }, `${field}: ${JSON.stringify(broken[field])}`)
      assert.equal(result.ok, false, `${field}: ${JSON.stringify(broken[field])}`)
      assert.ok(result.errors.includes(error), `${field}: ${JSON.stringify(result.errors)}`)
    }
  }
  // Top-level shapes that are not objects at all are refused the same way.
  for (const broken of [undefined, null, 'oops', 42, []]) {
    assert.doesNotThrow(() => validateWorkbench(broken))
    assert.equal(validateWorkbench(broken).ok, false)
  }
})

test('updatedAt must be a string timestamp', () => {
  const result = validateWorkbench({ ...base, updatedAt: 12345 })
  assert.equal(result.ok, false)
  assert.ok(result.errors.includes('updatedAt: must be an ISO 8601 timestamp'), JSON.stringify(result.errors))
  const kept = validateWorkbench({ ...base, updatedAt: '2026-12-02T00:00:00Z' })
  assert.equal(kept.ok, true)
  assert.equal(kept.value.updatedAt, '2026-12-02T00:00:00Z')
})

test('an unknown role error names every accepted value', () => {
  const result = validateWorkbench({ ...base, members: [{ name: 'a', role: 'bogus' }] })
  assert.deepEqual(result.errors, [
    'members[0].role: unknown role "bogus" (workbench | domain | tool | member)',
  ])
})
