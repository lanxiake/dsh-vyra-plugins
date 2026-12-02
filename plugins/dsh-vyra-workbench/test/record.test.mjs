import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { writeRecord, checkRecords, recordDir } from '../lib/record.mjs'

const wb = { schema: 'vyra.workbench/1', id: 'w1', title: { zh: '我的' }, members: [{ name: 'a' }, { name: 'b' }] }

test('a record bundle carries identity, members and no rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  const { dir, created } = writeRecord(root, wb)
  assert.equal(created, true)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-vyra-workbench-w1-local')
  assert.equal(pkg.private, true)
  assert.equal(pkg.dsh.bundle.listedByDefault, false)
  assert.deepEqual(pkg.dsh.workbench.members, ['a', 'b'])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')), [])
  assert.equal(dir, recordDir(root, 'w1'))
})

test('rewriting is idempotent and reports no change', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  writeRecord(root, wb)
  const again = writeRecord(root, wb)
  assert.equal(again.created, false)
  assert.equal(again.changed, false)
})

test('a renamed workbench or changed member list is rewritten', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  writeRecord(root, wb)
  const changed = writeRecord(root, { ...wb, title: { zh: '改名' } })
  assert.equal(changed.changed, true)
  assert.equal(JSON.parse(readFileSync(join(changed.dir, 'package.json'), 'utf8')).dsh.workbench.title.zh, '改名')
})

test('checkRecords reports a missing record and a stale one', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  writeRecord(root, wb)
  writeRecord(root, { ...wb, id: 'w2', members: [{ name: 'a' }] })
  assert.deepEqual(
    checkRecords(root, [wb, { ...wb, id: 'w3' }, { ...wb, id: 'w2', members: [{ name: 'z' }] }]),
    { missing: ['w3'], stale: ['w2'], unreadable: [] },
  )
})

test('an unreadable record package is reported, not thrown', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  const { dir } = writeRecord(root, wb)
  rmSync(join(dir, 'package.json'))
  assert.deepEqual(checkRecords(root, [wb]), { missing: [], stale: [], unreadable: ['w1'] })
})

test('an id that would escape the packages directory is refused', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  assert.throws(() => writeRecord(root, { ...wb, id: '../evil' }), /escapes|invalid/i)
})

// The host's `pluginManager.listBundles()` recognises a package by its
// `dsh.bundle` fields, so the record has to look like a bundle from the
// outside: a patch it names and that really exists, and no code entry points —
// it plugs in no module and carries no rows of its own (spec §5.4).
test('the record package is shaped like a bundle and carries no code', () => {
  const root = mkdtempSync(join(tmpdir(), 'wb-'))
  const { dir } = writeRecord(root, wb)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const patch = join(dir, pkg.dsh.bundle.patch)
  assert.equal(existsSync(patch), true, `patch ${pkg.dsh.bundle.patch} exists next to package.json`)
  assert.equal(dirname(patch), dir, 'the patch path stays inside the record package')
  assert.equal(readFileSync(patch, 'utf8').trim(), '[]')
  assert.equal(pkg.main, undefined)
  assert.equal(pkg.exports, undefined)
})
