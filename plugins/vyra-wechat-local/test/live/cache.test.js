import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  // 中和之后仍是一个独立的账号目录，写进去能原样读回（不会被写进根目录里）。
  assert.deepEqual(cache.read('../../evil', 'index', 1), { n: 1 })
  assert.notEqual(cache.dirFor('../../evil'), root)
  rmSync(root, { recursive: true, force: true })
})

test('空账号、. 与 .. 一律拒绝，绝不落到缓存根', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-cache-'))
  const cache = createCache(root)
  // 这三个是唯一会 join 回缓存根本身的值；其它字符（含全空白）都被中和成独立目录，不算逃逸。
  for (const account of ['', '.', '..']) {
    assert.throws(() => cache.dirFor(account), /账号/, `dirFor(${JSON.stringify(account)}) 应当抛错`)
    assert.throws(() => cache.clear(account), /账号/, `clear(${JSON.stringify(account)}) 不得清掉整棵树`)
  }
  // 根目录本身没被 clear 掉（前一个用例已经写过东西也不会被误删）。
  cache.write('wxid_a', 'index', { n: 1 }, 1)
  assert.throws(() => cache.clear(''), /账号/)
  assert.deepEqual(cache.read('wxid_a', 'index', 1), { n: 1 })
  rmSync(root, { recursive: true, force: true })
})

test('文件写坏了读回 null，并且顺手删掉', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-cache-'))
  const cache = createCache(root)
  const file = cache.write('wxid_a', 'index', { n: 1 }, 1)
  writeFileSync(file, '{半截 json')
  assert.equal(cache.read('wxid_a', 'index', 1), null)
  assert.equal(existsSync(file), false)
  rmSync(root, { recursive: true, force: true })
})
