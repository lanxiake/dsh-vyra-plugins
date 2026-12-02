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