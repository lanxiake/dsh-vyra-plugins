import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCache } from '../../lib/live/cache.js'

test('schemaVersion 不匹配时读回 null', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-cache-'))
  const cache = createCache(root)
  cache.write('wxid_a', 'index', { sessions: 3 }, 1)
  assert.deepEqual(cache.read('wxid_a', 'index', 1), { sessions: 3 })
  assert.equal(cache.read('wxid_a', 'index', 2), null)
  rmSync(root, { recursive: true, force: true })
})

test('按账号隔离，互不可见', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-cache-'))
  const cache = createCache(root)
  cache.write('wxid_a', 'index', { n: 'a' }, 1)
  assert.equal(cache.read('wxid_b', 'index', 1), null)
  rmSync(root, { recursive: true, force: true })
})

test('账号名里的路径分隔符被中和，不逃出缓存根', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-cache-'))
  const cache = createCache(root)
  cache.write('../../evil', 'index', { n: 1 }, 1)
  assert.ok(cache.dirFor('../../evil').startsWith(root))
  rmSync(root, { recursive: true, force: true })
})
