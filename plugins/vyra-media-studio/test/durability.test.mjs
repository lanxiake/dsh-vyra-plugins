/**
 * Durability tests: a write must be readable by a *separate* SQLite handle
 * without the writer ever being closed cleanly.
 *
 * The failure this guards against is real: `node:sqlite` statements that are
 * never committed are rolled back when the connection goes away, and a process
 * that is killed — which is what happens when the host crashes or is replaced
 * during an update — never gets to close cleanly.
 *
 * @module dsh-vyra-media-studio/test/durability
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'

const descriptor = { name: 'media_studio', version: 1, tables: ['accounts'], hasGlobal: true }

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-durable-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

/** Read the file through a connection the writer never touched. */
function readExternally(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const unit = db.prepare('SELECT key, value FROM _unit').all()
    const records = db.prepare('SELECT tbl, key, body FROM records').all()
    return { unit, records }
  } finally {
    db.close()
  }
}

describe('durability · a write is on disk before the call resolves', () => {
  it('persists the version stamp without a clean close', async () => {
    const file = join(root, 'stamp.db')
    const backend = createSqliteBackend({ file })
    await backend.kv.open(descriptor)

    // No `close` anywhere: read the file as another process would.
    const { unit } = readExternally(file)
    // `node:sqlite` hands back null-prototype rows, so compare the fields.
    assert.equal(unit.length, 1)
    assert.equal(unit[0].key, 'version')
    assert.equal(unit[0].value, '1')
    await backend.close()
  })

  it('persists a record without a clean close', async () => {
    const file = join(root, 'record.db')
    const backend = createSqliteBackend({ file })
    const unit = await backend.kv.open(descriptor)
    await unit.putRecord('accounts', 'a1', { id: 'a1', name: '落盘' })

    const { records } = readExternally(file)
    assert.equal(records.length, 1)
    assert.deepEqual(JSON.parse(records[0].body), { id: 'a1', name: '落盘' })
    await backend.close()
  })

  it('persists the global slot without a clean close', async () => {
    const file = join(root, 'global.db')
    const backend = createSqliteBackend({ file })
    const unit = await backend.kv.open(descriptor)
    await unit.setGlobal({ activeAccountId: 'a1' })

    const { records } = readExternally(file)
    const global = records.find((row) => row.tbl === '_global' && row.key === 'global')
    assert.ok(global, 'global row missing')
    assert.deepEqual(JSON.parse(global.body), { activeAccountId: 'a1' })
    await backend.close()
  })

  it('removes a record on disk immediately', async () => {
    const file = join(root, 'remove.db')
    const backend = createSqliteBackend({ file })
    const unit = await backend.kv.open(descriptor)
    await unit.putRecord('accounts', 'a1', { id: 'a1' })
    await unit.deleteRecord('accounts', 'a1')

    assert.equal(readExternally(file).records.length, 0)
    await backend.close()
  })
})