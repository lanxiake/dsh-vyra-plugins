/**
 * vyra-cardshop-ad 商品目录共享缓存测试（node --test，无第三方依赖，不联网）
 *
 * 覆盖 lib/catalog-cache.js 的四级取数：包内目录 → 未过期缓存 → 下载 → 旧缓存兜底。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { ensureCatalog, readCatalogManifest } from '../lib/catalog-cache.js'

const DAY = 24 * 60 * 60 * 1000

/**
 * 在临时目录里造一套最小目录：manifest + 两个 gzip 分片。
 * @param {string} dir
 * @param {string} updatedAt
 * @returns {{ manifest: object, shards: Record<string, Buffer> }}
 */
function writeCatalog(dir, updatedAt = '2026-12-24') {
  const manifest = { v: 2, k: 'manifest', updatedAt, cats: [{ n: '视频', f: 'shards/01.json.gz' }, { n: '音乐', f: 'shards/02.json.gz' }] }
  const shards = {
    'shards/01.json.gz': gzipSync(JSON.stringify({ cat: '视频' })),
    'shards/02.json.gz': gzipSync(JSON.stringify({ cat: '音乐' })),
  }
  mkdirSync(join(dir, 'shards'), { recursive: true })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  for (const [file, bytes] of Object.entries(shards)) writeFileSync(join(dir, file), bytes)
  return { manifest, shards }
}

/**
 * 按 URL 后缀返回内容的假 fetch，并记录被请求的 URL。
 * @param {Record<string, Buffer | string>} files  相对路径 → 内容
 */
function fakeFetch(files) {
  const calls = []
  const impl = async (url) => {
    calls.push(url)
    const hit = Object.keys(files).find((file) => url.endsWith(`/${file}`))
    if (hit === undefined) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
    const body = Buffer.from(files[hit])
    return { ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) }
  }
  return { impl, calls }
}

/** 每个测试一个独立的临时根目录 */
function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'vyra-ad-cache-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, cacheDir: join(root, 'cache', 'catalog') }
}

test('包内目录：直接使用并刷新共享缓存', async (t) => {
  const { root, cacheDir } = sandbox(t)
  const bundled = join(root, 'bundled')
  writeCatalog(bundled)
  const result = await ensureCatalog({ bundledDirs: [join(root, 'missing'), bundled], cacheDir, fetchImpl: undefined })
  assert.deepEqual(result, { dir: bundled, source: 'bundled' })
  assert.equal(readCatalogManifest(cacheDir)?.updatedAt, '2026-12-24')
  assert.ok(existsSync(join(cacheDir, 'shards', '02.json.gz')))
})

test('包内目录比缓存旧时不覆盖缓存', async (t) => {
  const { root, cacheDir } = sandbox(t)
  writeCatalog(cacheDir, '2026-12-30')
  const bundled = join(root, 'bundled')
  writeCatalog(bundled, '2026-12-01')
  await ensureCatalog({ bundledDirs: [bundled], cacheDir, fetchImpl: undefined })
  assert.equal(readCatalogManifest(cacheDir)?.updatedAt, '2026-12-30')
})

test('缓存未过期：不联网', async (t) => {
  const { cacheDir } = sandbox(t)
  writeCatalog(cacheDir)
  const { impl, calls } = fakeFetch({})
  const result = await ensureCatalog({ cacheDir, fetchImpl: impl })
  assert.equal(result.source, 'cache')
  assert.equal(calls.length, 0)
})

test('没有缓存：从下载源取全套并写入缓存，失败的源会被跳过', async (t) => {
  const { root, cacheDir } = sandbox(t)
  const { manifest, shards } = writeCatalog(join(root, 'remote'))
  const { impl, calls } = fakeFetch({ 'manifest.json': JSON.stringify(manifest), ...shards })
  const result = await ensureCatalog({
    cacheDir,
    fetchImpl: async (url, init) => (url.startsWith('https://down.example') ? { ok: false, status: 502 } : impl(url, init)),
    sources: ['https://down.example/catalog', 'https://up.example/catalog'],
  })
  assert.deepEqual(result, { dir: cacheDir, source: 'download' })
  assert.deepEqual(readFileSync(join(cacheDir, 'shards', '01.json.gz')), shards['shards/01.json.gz'])
  assert.ok(calls.every((url) => url.startsWith('https://up.example/catalog/')))
})

test('分片不是 gzip（镜像返回错误页）时整套作废，不写半套缓存', async (t) => {
  const { root, cacheDir } = sandbox(t)
  const { manifest } = writeCatalog(join(root, 'remote'))
  const { impl } = fakeFetch({ 'manifest.json': JSON.stringify(manifest), 'shards/01.json.gz': '<html>', 'shards/02.json.gz': '<html>' })
  const result = await ensureCatalog({ cacheDir, fetchImpl: impl, sources: ['https://m.example/c'] })
  assert.equal(result.source, 'none')
  assert.equal(existsSync(cacheDir), false)
})

test('manifest 里的分片路径越界时拒收', async (t) => {
  const { cacheDir } = sandbox(t)
  const evil = { v: 2, cats: [{ n: 'x', f: '../../evil.json.gz' }] }
  const { impl, calls } = fakeFetch({ 'manifest.json': JSON.stringify(evil) })
  const result = await ensureCatalog({ cacheDir, fetchImpl: impl, sources: ['https://m.example/c'] })
  assert.equal(result.source, 'none')
  assert.equal(calls.length, 1)
})

test('缓存过期且下载失败：继续用旧缓存，并刷新时间避免反复超时', async (t) => {
  const { cacheDir } = sandbox(t)
  writeCatalog(cacheDir)
  const old = new Date(Date.now() - 30 * DAY)
  utimesSync(join(cacheDir, 'manifest.json'), old, old)
  const { impl } = fakeFetch({})
  const result = await ensureCatalog({ cacheDir, fetchImpl: impl, sources: ['https://m.example/c'] })
  assert.equal(result.source, 'stale-cache')
  assert.match(result.error, /HTTP 404/)
  const again = await ensureCatalog({ cacheDir, fetchImpl: impl, sources: ['https://m.example/c'] })
  assert.equal(again.source, 'cache')
})
