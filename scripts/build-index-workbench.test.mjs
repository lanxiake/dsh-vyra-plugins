import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { WORKBENCH_TEMPLATES } from './workbench-manifest.mjs'
import { buildIndexDocument } from './build-index.mjs'

const manifest = {
  title: { en: 'Veyra Plugins', zh: 'Veyra 插件市场' },
  plugins: [
    { name: 'dsh-vyra-free-model', title: { en: 'Free model', zh: '免费模型' }, description: { en: 'x', zh: 'y' }, versions: { '0.6.5': { publishTimestamp: 1, source: { type: 'npm' } } } },
    { name: 'dsh-vyra-file-manager', title: { en: 'Files', zh: '文件' }, description: { en: 'x', zh: 'y' }, versions: { '0.5.1': { publishTimestamp: 1, source: { type: 'npm' } } } },
    { name: 'dsh-vyra-plugin-market', title: { en: 'Market', zh: '市场' }, description: { en: 'x', zh: 'y' }, versions: { '0.7.7': { publishTimestamp: 1, source: { type: 'npm' } } } },
  ],
}

test('the starter template is projected and survives region retargeting', () => {
  const { domestic, overseas } = buildIndexDocument(manifest, WORKBENCH_TEMPLATES.filter((t) => t.id === 'starter'))
  assert.equal(domestic.format, 1)
  assert.equal(domestic.workbenches.length, 1)
  assert.equal(domestic.workbenches[0].id, 'starter')
  assert.deepEqual(domestic.workbenches, overseas.workbenches, 'templates carry no install source, so both regions match')
  assert.equal(domestic.plugins.length, 3, 'plugins are still projected as before')
})

test('a template naming a package the index does not carry fails the build loudly', () => {
  const orphan = { ...WORKBENCH_TEMPLATES[0], id: 'orphan', members: [{ name: 'dsh-not-in-index', required: true }] }
  assert.throws(() => buildIndexDocument(manifest, [orphan]), /workbench orphan: members\[0\]\.name "dsh-not-in-index" is not in this index/)
})

test('a template that fails validation fails the build with its path', () => {
  const broken = { ...WORKBENCH_TEMPLATES[0], id: 'Broken' }
  assert.throws(() => buildIndexDocument(manifest, [broken]), /workbench Broken: id: /)
})

test('no templates means the member is absent, not empty', () => {
  const { domestic } = buildIndexDocument(manifest, [])
  assert.equal('workbenches' in domestic, false)
})
