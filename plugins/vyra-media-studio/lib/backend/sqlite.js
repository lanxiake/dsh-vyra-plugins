/**
 * A SQLite storage backend for the host's storage hub.
 *
 * The hub's contract (`@deepseek-ai/dsh-storage/src/backend.ts`) is narrow: a
 * backend owns one medium and exposes a key-value facet whose `open` returns a
 * unit with six operations. Everything above this file deals in domain tables
 * and validated records; nothing above it knows SQLite exists.
 *
 * `node:sqlite` ships with the runtime the harness runs on (Node 24), so this
 * backend needs no native build step, no `better-sqlite3`, and no download.
 *
 * The medium is one database file holding two tables: `_unit` for the unit-wide
 * stamp and the global slot, and `records` for every record of every declared
 * table. WAL keeps a write from blocking a read, and every batch delete runs in
 * one transaction so a failure leaves the listed records in place.
 *
 * @module dsh-vyra-media-studio/backend/sqlite
 */

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** The key of the version stamp row inside `_unit`. */
const VERSION_KEY = 'version'

/** The table/global key that stores the global singleton. */
const GLOBAL_TABLE = '_global'

/** The key accepted by `records` for the global slot. */
const GLOBAL_KEY = 'global'

/**
 * An error carrying the `code` the hub's contract names.
 * @param {string} code - `closed`, `version-mismatch`, or `malformed-medium`.
 * @param {string} message - a message for logs, never for the browser.
 */
function coded(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

/**
 * Open a SQLite medium and return the backend shape the hub registers.
 *
 * The returned object is `{ kv: { open }, close }`. `close` is idempotent: the
 * hub may call it while domain writes are still draining.
 *
 * @param {object} options - medium options.
 * @param {string} options.file - absolute path of the database file; its
 *   directory is created when missing.
 * @param {boolean} [options.durable] - when true, flush each write to the OS
 *   (`synchronous = FULL`) instead of the WAL default. Tests and power-loss
 *   sensitive users set this; ordinary use keeps `NORMAL`.
 * @returns {{ kv: { open: (descriptor: object) => Promise<object> }, close: () => Promise<void> }}
 */
export function createSqliteBackend({ file, durable = false }) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)

  // WAL lets a reader (the domain's in-memory mirror, tests) see the last
  // committed state without waiting on a writer.
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`PRAGMA synchronous = ${durable ? 'FULL' : 'NORMAL'}`)
  db.exec(`
    CREATE TABLE IF NOT EXISTS _unit (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS records (
      tbl  TEXT NOT NULL,
      key  TEXT NOT NULL,
      body TEXT NOT NULL,
      PRIMARY KEY (tbl, key)
    );
    CREATE INDEX IF NOT EXISTS idx_records_tbl ON records (tbl);
  `)

  // `node:sqlite` leaves `exec` in autocommit mode, but a prepared INSERT that
  // no one commits would be rolled back when the handle closes. Every write
  // below therefore runs inside an explicit transaction, and the stamp is
  // committed before the unit is handed back.
  const writeStamp = db.prepare(
    'INSERT INTO _unit (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )

  let openUnitName = null
  let closed = false

  return {
    kv: {
      async open(descriptor) {
        if (closed) throw coded('closed', 'backend is closed')
        if (openUnitName === descriptor.name) {
          throw new Error(`unit ${descriptor.name} is already open`)
        }

        const readStamp = db.prepare('SELECT value FROM _unit WHERE key = ?')
        const readAll = db.prepare('SELECT tbl, key, body FROM records')
        const readOne = db.prepare('SELECT body FROM records WHERE tbl = ? AND key = ?')
        const writeOne = db.prepare(
          'INSERT INTO records (tbl, key, body) VALUES (?, ?, ?) ON CONFLICT(tbl, key) DO UPDATE SET body = excluded.body',
        )
        const removeOne = db.prepare('DELETE FROM records WHERE tbl = ? AND key = ?')

        // The stamp records which format version materialized this unit. A
        // stored version the owner cannot read yet is refused before any data
        // is touched, so a downgrade never reads newer records as older ones.
        // Moving forward restamps: the owner now owns this medium in the newer
        // format, and older declarations must not read it as if they were it.
        const stamp = readStamp.get(VERSION_KEY)
        if (stamp === undefined || Number(stamp.value) < descriptor.version) {
          db.exec('BEGIN')
          try {
            writeStamp.run(VERSION_KEY, String(descriptor.version))
            db.exec('COMMIT')
          } catch (error) {
            db.exec('ROLLBACK')
            throw error
          }
          // Read it back: a stamp that did not stick would let the next open
          // restamp over a format this process never actually wrote.
          const persisted = readStamp.get(VERSION_KEY)
          if (persisted === undefined || Number(persisted.value) !== descriptor.version) {
            throw coded('malformed-medium', `version stamp did not persist for ${descriptor.name}`)
          }
        } else if (Number(stamp.value) > descriptor.version
          && !(descriptor.compatibleVersions ?? []).includes(Number(stamp.value))) {
          throw coded('version-mismatch', `unit ${descriptor.name} holds version ${stamp.value}`)
        }
        // Equal versions, and an older stored version the owner declared
        // compatible, both read as-is without restamping.

        openUnitName = descriptor.name
        const tables = new Set(descriptor.tables)

        /** Refuse every call once this unit, or the whole medium, is closed. */
        const assertOpen = () => {
          if (closed) throw coded('closed', 'backend is closed')
          if (openUnitName !== descriptor.name) throw coded('closed', `unit ${descriptor.name} is closed`)
        }

        return {
          async loadAll() {
            assertOpen()
            const result = {}
            // Every declared table is present even when it holds no record: the
            // hub reads `tables[name]` without checking for the key first.
            for (const name of descriptor.tables) result[name] = {}
            for (const row of readAll.all()) {
              if (!tables.has(row.tbl)) continue
              try {
                result[row.tbl][row.key] = JSON.parse(row.body)
              } catch {
                // A record whose document no longer parses reads as absent: one
                // corrupt row must not lock the user out of everything else.
              }
            }
            const global = readOne.get(GLOBAL_TABLE, GLOBAL_KEY)
            let parsedGlobal = null
            if (global !== undefined) {
              try {
                parsedGlobal = JSON.parse(global.body)
              } catch {
                parsedGlobal = null
              }
            }
            return { tables: result, global: parsedGlobal }
          },

          async putRecord(table, key, value) {
            assertOpen()
            if (!tables.has(table)) throw new Error(`table ${table} was not declared`)
            db.exec('BEGIN')
            try {
              writeOne.run(table, key, JSON.stringify(value))
              db.exec('COMMIT')
            } catch (error) {
              db.exec('ROLLBACK')
              throw error
            }
          },

          async deleteRecord(table, key) {
            assertOpen()
            if (!tables.has(table)) throw new Error(`table ${table} was not declared`)
            db.exec('BEGIN')
            try {
              removeOne.run(table, key)
              db.exec('COMMIT')
            } catch (error) {
              db.exec('ROLLBACK')
              throw error
            }
          },

          async deleteRecords(table, keys) {
            assertOpen()
            if (!tables.has(table)) throw new Error(`table ${table} was not declared`)
            if (!Array.isArray(keys) || keys.length === 0) return
            // One transaction, as the contract requires of a medium that can
            // apply a batch in one operation.
            db.exec('BEGIN')
            try {
              for (const key of keys) removeOne.run(table, key)
              db.exec('COMMIT')
            } catch (error) {
              db.exec('ROLLBACK')
              throw error
            }
          },

          async setGlobal(value) {
            assertOpen()
            if (!descriptor.hasGlobal) throw new Error(`unit ${descriptor.name} declares no global slot`)
            db.exec('BEGIN')
            try {
              writeOne.run(GLOBAL_TABLE, GLOBAL_KEY, JSON.stringify(value))
              db.exec('COMMIT')
            } catch (error) {
              db.exec('ROLLBACK')
              throw error
            }
          },

          async close() {
            if (openUnitName === descriptor.name) openUnitName = null
          },
        }
      },
    },

    async close() {
      if (closed) return
      closed = true
      openUnitName = null
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      } catch {
        // A checkpoint failure must not mask the close: the data is already
        // committed, and leaving the -wal file behind is recoverable.
      }
      db.close()
    },
  }
}