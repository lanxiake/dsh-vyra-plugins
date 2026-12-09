/**
 * Slice 8: the recycle bin, the export, and the daily summary.
 *
 * Three things the studio owes a user who has invested months in it:
 *
 * - **a way back.** Deleting moves a row to the bin with what it was, so an
 *   accident costs a click rather than a piece of the account's history;
 * - **an exit.** Everything can be written to one JSON file and read back, so
 *   the data is not held hostage by the plugin;
 * - **a morning.** The "today" view answers "what should I do now" from the
 *   same rules the rest of the studio enforces.
 *
 * @module dsh-vyra-media-studio/lib/housekeeping
 */

import { now } from './domain.js'
import { DOMAIN_NAME, DOMAIN_VERSION, TABLES } from './domain.js'

/** The tables a trash entry may carry, and how to put each back. */
const RESTORABLE = new Set(['discovery', 'teardown', 'material', 'idea', 'draft', 'publish'])

/** The table each trash kind restores into. */
const TABLE_OF = {
  discovery: 'discoveries',
  teardown: 'teardowns',
  material: 'materials',
  idea: 'ideas',
  draft: 'drafts',
  publish: 'publishes',
}

/**
 * Build the housekeeping operations over one store.
 * @param {object} store
 */
export function createHousekeepingService(store) {
  const fail = (errors, extra) => ({ ok: false, errors: Array.isArray(errors) ? errors : [errors], ...extra })

  // ---------------------------------------------------------------- the bin

  /** Every trashed row of one account, newest first. */
  function listTrash(accountId) {
    const rows = store.rows('trash').filter((row) => row.accountId === accountId)
    rows.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    return { ok: true, items: rows }
  }

  /**
   * Move one row to the bin.
   *
   * The row is copied rather than referenced: restoring must survive later
   * edits to whatever replaced it.
   */
  async function toTrash(accountId, kind, record) {
    if (!RESTORABLE.has(kind)) return fail(`不能回收这种类型：${kind}`)
    if (!record) return fail('要回收的记录不存在')
    const entry = {
      id: store.newId(),
      accountId,
      kind,
      item: structuredClone(record),
      at: now(),
    }
    await store.put('trash', entry)
    await store.remove(TABLE_OF[kind], record.id)
    return { ok: true, item: entry }
  }

  /**
   * Put a trashed row back.
   *
   * A row whose id has been used again is refused rather than overwriting the
   * newer record: the bin exists to prevent loss, not to cause it.
   */
  async function restore(accountId, trashId) {
    const entry = store.get('trash', trashId)
    if (!entry || entry.accountId !== accountId) return fail('回收站里没有这一条')
    const table = TABLE_OF[entry.kind]
    if (!table) return fail(`不能恢复这种类型：${entry.kind}`)
    if (store.get(table, entry.item.id)) {
      return fail('同 id 的记录已经存在（可能是后来重建的），请先处理它')
    }
    const issues = []
    try {
      await store.put(table, entry.item)
    } catch (error) {
      issues.push(error.message)
    }
    if (issues.length > 0) return fail(issues)
    await store.remove('trash', trashId)
    return { ok: true, item: entry.item }
  }

  /**
   * Move one row to the bin, naming it by kind and id.
   *
   * The lookup lives here rather than in the route so a caller never has to
   * know which table a kind came from.
   */
  async function bin(accountId, kind, id) {
    const table = TABLE_OF[kind]
    if (!table) return fail(`不能回收这种类型：${kind}`)
    const record = store.get(table, id)
    if (!record || record.accountId !== accountId) return fail('要回收的记录不存在')
    return toTrash(accountId, kind, record)
  }

  /** Remove one bin entry for good. */
  async function purge(accountId, trashId) {
    const entry = store.get('trash', trashId)
    if (!entry || entry.accountId !== accountId) return fail('回收站里没有这一条')
    await store.remove('trash', trashId)
    return { ok: true }
  }

  /** Empty the bin. */
  async function emptyTrash(accountId) {
    const rows = store.rows('trash').filter((row) => row.accountId === accountId)
    for (const row of rows) await store.remove('trash', row.id)
    return { ok: true, removed: rows.length }
  }

  // ----------------------------------------------------------------- export

  /**
   * Export everything this plugin holds, in one document.
   *
   * The document is the format `import` reads, and its header names the domain
   * and version so a future import can refuse what it cannot read.
   */
  function exportAll() {
    const tables = {}
    for (const name of Object.keys(TABLES)) tables[name] = store.table(name)
    return {
      ok: true,
      document: {
        format: DOMAIN_NAME,
        version: DOMAIN_VERSION,
        exportedAt: now(),
        tables,
      },
    }
  }

  /**
   * Replace everything with an exported document.
   *
   * Refuses a document from a different format or a newer version: reading it
   * as if it were ours is how a migration loses half the data silently.
   */
  async function importAll(document) {
    if (!document || document.format !== DOMAIN_NAME) {
      return fail('这不是内容决策导出的文件')
    }
    if (Number(document.version) > DOMAIN_VERSION) {
      return fail(`这份文件来自更新的版本（${document.version}），当前版本读不了`)
    }
    const tables = document.tables ?? {}
    const counts = {}
    for (const name of Object.keys(TABLES)) {
      const incoming = tables[name] ?? {}
      const current = store.rows(name)
      for (const row of current) await store.remove(name, row.id)
      let written = 0
      for (const row of Object.values(incoming)) {
        try {
          await store.put(name, row)
          written += 1
        } catch {
          // A row this version cannot represent is skipped, not fatal.
        }
      }
      counts[name] = written
    }
    store.putGlobal({ activeAccountId: store.rows('accounts')[0]?.id ?? null })
    return { ok: true, counts }
  }

  // ------------------------------------------------------------------ today

  /**
   * What to do now.
   *
   * Built from the same rows every other page reads, so the summary cannot
   * disagree with them: the topic to write is the highest-priority one waiting,
   * the piece to publish is the next scheduled one, and the readings owed are
   * the publishes that ran past a day without a 24-hour number.
   */
  function today(accountId) {
    const account = store.get('accounts', accountId)
    if (!account) return fail('账号不存在')

    const ideas = store.rows('ideas').filter((row) => row.accountId === accountId)
    const drafts = store.rows('drafts').filter((row) => row.accountId === accountId)
    const publishes = store.rows('publishes').filter((row) => row.accountId === accountId)
    const discoveries = store.rows('discoveries').filter((row) => row.accountId === accountId)
    const teardowns = store.rows('teardowns').filter((row) => row.accountId === accountId)

    const todoIdeas = ideas.filter((row) => row.status === 'todo').sort((a, b) => b.priority - a.priority || b.no - a.no)
    const ready = drafts.filter((row) => row.status === 'ready')
    const scheduled = publishes.filter((row) => row.scheduledAt && !row.publishedAt)
    const owedReadings = publishes.filter((row) => row.publishedAt && !row.day24)

    const lastPublish = publishes
      .filter((row) => row.publishedAt)
      .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))[0]
    const daysSince = lastPublish
      ? Math.floor((Date.now() - new Date(lastPublish.publishedAt).getTime()) / 86_400_000)
      : null

    const facts = account.facts ?? []
    return {
      ok: true,
      account: { id: account.id, name: account.name, positioning: account.positioning },
      steps: {
        discover: discoveries.filter((row) => row.status === 'new').length,
        teardown: teardowns.filter((row) => !row.completedAt).length,
        research: store.rows('research').filter((row) => row.accountId === accountId && row.status === 'open').length,
        idea: todoIdeas.length,
        draft: drafts.filter((row) => ['idea', 'outline', 'draft'].includes(row.status)).length,
        // A package that is ready but has no day chosen is the one thing most
        // likely to rot: it looks done on every other page.
        package: store.rows('packages').filter((row) => row.accountId === accountId
          && (row.status === 'draft' || row.status === 'ready')).length,
        publish: ready.length + scheduled.length,
        attribution: owedReadings.length,
      },
      write: todoIdeas[0] ?? null,
      ready: ready[0] ?? null,
      owedReadings: owedReadings.slice(0, 5),
      // A week without publishing is the failure mode this product exists to
      // catch, so the summary says it plainly rather than waiting to be asked.
      staleDays: daysSince,
      stale: daysSince === null ? ideas.length > 0 : daysSince >= 7,
      facts: facts.slice(0, 3),
    }
  }

  return { listTrash, toTrash, bin, restore, purge, emptyTrash, exportAll, importAll, today }
}