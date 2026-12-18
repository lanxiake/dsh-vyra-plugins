/**
 * 测试用的临时数据库。
 *
 * 每次调用都开一个全新的 SQLite 文件，`seed` 里的行会在打开 store 之前直接写进
 * 存储单元，用来模拟旧版本留下的数据。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSqliteBackend } from '../../lib/backend/sqlite.js'
import { descriptor, openStore } from '../../lib/store.js'

/**
 * 打开一个全新的 store。
 * @param {Record<string, object[]>} [seed] - 按表名预置的原始行。
 * @returns {Promise<{ store: object, close: () => Promise<void> }>}
 */
export async function freshStore(seed = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ms-lite-'))
  const backend = createSqliteBackend({ file: join(root, 'studio.db') })
  const unit = await backend.kv.open(descriptor)
  for (const [table, rows] of Object.entries(seed)) {
    for (const row of rows) await unit.putRecord(table, row.id, row)
  }
  const store = await openStore(unit)
  return {
    store,
    close: async () => {
      await backend.close()
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      } catch {
        // Windows 可能还占着 WAL 文件，留给系统清理。
      }
    },
  }
}
