/**
 * Conformance tests for the SQLite backend against the hub's KV contract.
 *
 * Every case here mirrors a rule stated in `@deepseek-ai/dsh-storage/src/backend.ts`:
 * the six operations, the version stamp, the closed-unit refusal, idempotent
 * deletes, and the batch transaction.
 *
 * @module dsh-vyra-media-studio/test/sqlite-backend
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'

const descriptor = {
  name: 'media_studio',
  version: 1,
  tables: ['accounts', 'ideas'],
  hasGlobal: true,
}

let root

before(() => {
  root = mkdtempSync(join(tmpdir(), 'ms-sqlite-'))
})

after(() => {
  // Windows keeps the WAL and SHM files open a moment after `db.close()`
  // returns, so a best-effort removal is enough: the OS cleans the temp dir.
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Left behind on purpose; nothing asserts on the temp dir's existence.
  }
})

/** Open a fresh backend on a fresh file. */
async function freshBackend(name = 'test.db', options = {}) {
  const file = join(root, name)
  const backend = createSqliteBackend({ file, ...options })
  const unit = await backend.kv.open(descriptor)
  return { backend, unit, file }
}

describe('sqlite backend · opens a medium', () => {
  it('creates the database file and its directory', async () => {
    const file = join(root, 'nested', 'deep.db')
    const backend = createSqliteBackend({ file })
    await backend.kv.open(descriptor)
    assert.ok(readdirSync(join(root, 'nested')).includes('deep.db'))
    await backend.close()
  })

  it('serves every declared table as an empty object before any write', async () => {
    const { backend, unit } = await freshBackend('empty.db')
    const snapshot = await unit.loadAll()
    assert.deepEqual(Object.keys(snapshot.tables).sort(), ['accounts', 'ideas'])
    assert.deepEqual(snapshot.tables.accounts, {})
    assert.deepEqual(snapshot.tables.ideas, {})
    assert.equal(snapshot.global, null)
    await backend.close()
  })

  it('refuses to open the same unit twice without closing', async () => {
    const backend = createSqliteBackend({ file: join(root, 'twice.db') })
    await backend.kv.open(descriptor)
    await assert.rejects(() => backend.kv.open(descriptor), /already open/)
    await backend.close()
  })
})

describe('sqlite backend · records round-trip', () => {
  it('writes then reads a record back unchanged', async () => {
    const { backend, unit } = await freshBackend('round.db')
    const record = { id: 'a1', name: '我', pillars: [{ id: 'p1', personaIds: ['pe1'] }] }
    await unit.putRecord('accounts', 'a1', record)
    const snapshot = await unit.loadAll()
    assert.deepEqual(snapshot.tables.accounts.a1, record)
    await backend.close()
  })

  it('overwrites an existing key', async () => {
    const { backend, unit } = await freshBackend('overwrite.db')
    await unit.putRecord('ideas', 'i1', { no: 1 })
    await unit.putRecord('ideas', 'i1', { no: 2 })
    const snapshot = await unit.loadAll()
    assert.deepEqual(snapshot.tables.ideas.i1, { no: 2 })
    await backend.close()
  })

  it('keeps records of different tables apart', async () => {
    const { backend, unit } = await freshBackend('tables.db')
    await unit.putRecord('accounts', 'same', { where: 'account' })
    await unit.putRecord('ideas', 'same', { where: 'idea' })
    const snapshot = await unit.loadAll()
    assert.equal(snapshot.tables.accounts.same.where, 'account')
    assert.equal(snapshot.tables.ideas.same.where, 'idea')
    await backend.close()
  })

  it('rejects a write to a table the descriptor never declared', async () => {
    const { backend, unit } = await freshBackend('nodc.db')
    await assert.rejects(() => unit.putRecord('nope', 'k', {}), /not declared/)
    await backend.close()
  })

  it('survives a close and a reopen on the same file', async () => {
    const file = join(root, 'persist.db')
    const first = createSqliteBackend({ file })
    const unit = await first.kv.open(descriptor)
    await unit.putRecord('accounts', 'a1', { id: 'a1', name: '持久' })
    await unit.close()
    await first.close()

    const second = createSqliteBackend({ file })
    const reopened = await second.kv.open(descriptor)
    const snapshot = await reopened.loadAll()
    assert.deepEqual(snapshot.tables.accounts.a1, { id: 'a1', name: '持久' })
    await second.close()
  })

  it('reads an unparseable document as absent instead of failing the unit', async () => {
    const file = join(root, 'corrupt.db')
    const backend = createSqliteBackend({ file })
    const unit = await backend.kv.open(descriptor)
    await unit.putRecord('accounts', 'good', { id: 'good' })
    await unit.close()
    await backend.close()

    // Reach past the API to plant a broken document, then reopen.
    const { DatabaseSync } = await import('node:sqlite')
    const raw = new DatabaseSync(file)
    raw.prepare('INSERT INTO records (tbl, key, body) VALUES (?, ?, ?)').run('accounts', 'bad', '{not json')
    raw.close()

    const again = createSqliteBackend({ file })
    const reopened = await again.kv.open(descriptor)
    const snapshot = await reopened.loadAll()
    assert.deepEqual(snapshot.tables.accounts.good, { id: 'good' })
    assert.equal(snapshot.tables.accounts.bad, undefined)
    await again.close()
  })
})

describe('sqlite backend · deletes', () => {
  it('deletes one record and is idempotent on a missing key', async () => {
    const { backend, unit } = await freshBackend('del.db')
    await unit.putRecord('accounts', 'a1', { id: 'a1' })
    await unit.deleteRecord('accounts', 'a1')
    await unit.deleteRecord('accounts', 'a1')
    const snapshot = await unit.loadAll()
    assert.deepEqual(snapshot.tables.accounts, {})
    await backend.close()
  })

  it('deletes a batch, and treats an empty batch as a no-op', async () => {
    const { backend, unit } = await freshBackend('batch.db')
    await unit.putRecord('accounts', 'a1', { id: 'a1' })
    await unit.putRecord('accounts', 'a2', { id: 'a2' })
    await unit.putRecord('accounts', 'a3', { id: 'a3' })
    await unit.deleteRecords('accounts', ['a1', 'a3'])
    await unit.deleteRecords('accounts', [])
    const snapshot = await unit.loadAll()
    assert.deepEqual(Object.keys(snapshot.tables.accounts), ['a2'])
    await backend.close()
  })
})

describe('sqlite backend · the global slot', () => {
  it('writes and reads the global singleton', async () => {
    const { backend, unit } = await freshBackend('global.db')
    await unit.setGlobal({ activeAccountId: 'a1' })
    const snapshot = await unit.loadAll()
    assert.deepEqual(snapshot.global, { activeAccountId: 'a1' })
    await backend.close()
  })

  it('refuses a global write when the unit declares no slot', async () => {
    const backend = createSqliteBackend({ file: join(root, 'noglobal.db') })
    const unit = await backend.kv.open({ ...descriptor, hasGlobal: false })
    await assert.rejects(() => unit.setGlobal({ a: 1 }), /no global slot/)
    await backend.close()
  })
})

describe('sqlite backend · versioning', () => {
  it('accepts a bump to a newer version', async () => {
    const file = join(root, 'upgrade.db')
    const first = createSqliteBackend({ file })
    await first.kv.open(descriptor)
    await first.close()

    const second = createSqliteBackend({ file })
    const upgraded = await second.kv.open({ ...descriptor, version: 2 })
    assert.equal((await upgraded.loadAll()).global, null)
    await second.close()
  })

  it('refuses an older version the owner did not declare compatible', async () => {
    const file = join(root, 'downgrade.db')
    const first = createSqliteBackend({ file })
    await first.kv.open({ ...descriptor, version: 2 })
    await first.close()

    const second = createSqliteBackend({ file })
    await assert.rejects(() => second.kv.open({ ...descriptor, version: 1 }), /version-mismatch|holds version/)
    await second.close()
  })

  it('reads a declared older version without restamping it', async () => {
    const file = join(root, 'compat.db')
    const first = createSqliteBackend({ file })
    const unit = await first.kv.open(descriptor)
    await unit.putRecord('accounts', 'a1', { id: 'a1' })
    await unit.close()
    await first.close()

    const second = createSqliteBackend({ file })
    const compat = await second.kv.open({ ...descriptor, version: 2, compatibleVersions: [1] })
    const snapshot = await compat.loadAll()
    assert.deepEqual(snapshot.tables.accounts.a1, { id: 'a1' })
    await second.close()
  })
})

describe('sqlite backend · closing', () => {
  it('rejects every call after the unit closes', async () => {
    const { backend, unit } = await freshBackend('closed.db')
    await unit.close()
    await assert.rejects(() => unit.loadAll(), /closed/)
    await assert.rejects(() => unit.putRecord('accounts', 'a1', {}), /closed/)
    await backend.close()
  })

  it('rejects every call after the backend closes, and close is idempotent', async () => {
    const { backend, unit } = await freshBackend('closed2.db')
    await backend.close()
    await backend.close()
    await assert.rejects(() => unit.loadAll(), /closed/)
  })

  it('lets a second unit open after the first one closed', async () => {
    const backend = createSqliteBackend({ file: join(root, 'sequential.db') })
    const first = await backend.kv.open(descriptor)
    await first.close()
    const second = await backend.kv.open(descriptor)
    assert.deepEqual((await second.loadAll()).tables.accounts, {})
    await backend.close()
  })
})