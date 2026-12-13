/**
 * The store: the one place that reads and writes domain records.
 *
 * It owns a {@link KvUnit}-shaped object (the SQLite backend's unit), keeps an
 * in-memory mirror so reads stay synchronous, and validates every record
 * against {@link TABLES} before it reaches the medium. Routing, tools, and the
 * UI all go through here; none of them touches a `putRecord` directly.
 *
 * Writes are serialised through one promise chain: the KV contract says the
 * caller owns write ordering, and two concurrent `put` calls on one unit would
 * otherwise interleave.
 *
 * @module dsh-vyra-media-studio/lib/store
 */

import { DOMAIN_NAME, DOMAIN_VERSION, TABLES, newId, now } from './domain.js'
import { describeIssues, validate } from './schema.js'

/** The store's own description of what it can open. */
export const descriptor = {
  name: DOMAIN_NAME,
  version: DOMAIN_VERSION,
  tables: Object.keys(TABLES),
  hasGlobal: true,
  layout: 'per-record',
}

/**
 * Open a store over one storage unit.
 *
 * @param {object} unit - the opened unit (`loadAll`, `putRecord`, `deleteRecord`,
 *   `deleteRecords`, `setGlobal`, `close`).
 * @param {() => void} [onChange] - called after every committed write, so a UI
 *   or an agent can refresh without polling.
 * @returns {Promise<object>} the store handle.
 */
export async function openStore(unit, onChange) {
  /** @type {Record<string, Record<string, unknown>>} */
  const data = {}
  for (const table of descriptor.tables) data[table] = {}

  const initial = await unit.loadAll()
  for (const table of descriptor.tables) {
    for (const [key, value] of Object.entries(initial.tables[table] ?? {})) {
      const issues = validate(TABLES[table], value)
      // A record the current schemas reject is skipped rather than read as
      // garbage: one bad row must not keep the user out of their workspace.
      if (issues.length === 0) data[table][key] = value
    }
  }

  let global = initial.global ?? null

  /** One promise chain over every write, so two writes never interleave. */
  let chain = Promise.resolve()
  const serialise = (task) => {
    const next = chain.then(task, task)
    chain = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  const notify = () => {
    try {
      onChange?.()
    } catch {
      // A listener failure must never fail the write that triggered it.
    }
  }

  /** All rows of one table, in insertion order. */
  const rows = (table) => Object.values(data[table] ?? {})

  /**
   * Validate and persist one record, updating the mirror on success.
   * @param {string} table - a declared table name.
   * @param {object} value - the record; defaults are filled while validating.
   */
  function put(table, value) {
    const issues = validate(TABLES[table], value)
    if (issues.length > 0) {
      const error = new Error(`invalid ${table} record — ${describeIssues(issues)}`)
      error.code = 'invalid-record'
      error.issues = issues
      throw error
    }
    return serialise(async () => {
      await unit.putRecord(table, value.id, value)
      data[table][value.id] = value
      notify()
      return value
    })
  }

  /** Remove one record; a missing id is not an error. */
  function remove(table, id) {
    return serialise(async () => {
      await unit.deleteRecord(table, id)
      delete data[table][id]
      notify()
    })
  }

  /** Read one record without copying: callers treat the result as read-only. */
  function get(table, id) {
    return data[table][id]
  }

  /** Persist the global slot (the active account and last-viewed page). */
  function putGlobal(value) {
    return serialise(async () => {
      await unit.setGlobal(value)
      global = value
      notify()
      return value
    })
  }

  return {
    descriptor,
    rows,
    get,
    put,
    remove,
    putGlobal,
    getGlobal: () => global,
    /** Every record of one table, keyed by id. */
    table: (table) => ({ ...data[table] }),
    /** Close the medium's unit; the backend still owns the file. */
    close: () => unit.close(),
    /** A fresh identifier, so callers need not import the domain. */
    newId,
    /** The one timestamp format. */
    now,
  }
}