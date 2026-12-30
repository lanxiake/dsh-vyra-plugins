// 商品图片本地缓存：首次下载、后续本地读取、签名校验、未授权目标与并发去重。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createImageCache, IMAGE_PATH } from '../lib/image-cache.js'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9])
const REMOTE = 'https://img.alicdn.com/bao/uploaded/i3/test-cover.jpg'
let seq = 0

function tempDir() {
  seq += 1
  return mkdtempSync(join(tmpdir(), `xy-imgcache-${seq}-`))
}

function fakeFetch(calls, { delay = 0, body = JPEG, type = 'image/jpeg', status = 200 } = {}) {
  return async (url) => {
    calls.push(url)
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get(name) {
          const key = String(name || '').toLowerCase()
          if (key === 'content-type') return type
          if (key === 'content-length') return String(body?.length || 0)
          return null
        },
      },
      async arrayBuffer() {
        return Buffer.from(body || '')
      },
    }
  }
}

/** 用最小的 req/res 模拟调用图片路由，返回状态、头与响应体。 */
async function request(cache, url, method = 'GET') {
  let status = 0
  let headers = {}
  let body = null
  let finish
  const finished = new Promise((resolve) => { finish = resolve })
  const res = {
    writeHead(code, h) { status = code; headers = h || {} },
    end(data) {
      if (data !== undefined) body = Buffer.isBuffer(data) ? data : Buffer.from(String(data))
      finish()
    },
  }
  await cache.handle({ method, url }, res)
  await finished
  return { status, headers, body }
}

test('远程图 URL 变成同源签名地址，拒绝非 http(s) 与内网目标', () => {
  const dir = tempDir()
  try {
    const cache = createImageCache({ dir, secret: 'unit-secret', fetchImpl: fakeFetch([]) })
    const src = cache.src(REMOTE)
    assert.match(src, new RegExp(`^${IMAGE_PATH.replace(/\//g, '\\/')}\\?u=[^&]+&s=[^&]+$`))
    assert.equal(cache.src(''), '')
    assert.equal(cache.src('file:///C:/secret.jpg'), '')
    assert.equal(cache.src('http://127.0.0.1/a.jpg'), '')
    assert.equal(cache.src('http://192.168.1.2/a.jpg'), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('首次请求下载并落盘，第二次只读本地文件', async () => {
  const dir = tempDir()
  try {
    const calls = []
    const cache = createImageCache({ dir, secret: 'unit-secret', fetchImpl: fakeFetch(calls, { delay: 10 }) })
    const src = cache.src(REMOTE)
    const first = await request(cache, src)
    assert.equal(first.status, 200)
    assert.equal(first.headers['content-type'], 'image/jpeg')
    assert.deepEqual(first.body, JPEG)
    assert.equal(calls.length, 1)

    const second = await request(cache, src)
    assert.equal(second.status, 200)
    assert.deepEqual(second.body, JPEG)
    assert.equal(calls.length, 1, '第二次不应再下载')
    assert.equal(cache.stats().downloads, 1)
    assert.ok(cache.stats().hits >= 1)
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.img')).length, 1)
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.type')).length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('重启后同一缓存目录仍能直接命中，不需要重新拉取', async () => {
  const dir = tempDir()
  try {
    const calls = []
    const first = createImageCache({ dir, secret: 'unit-secret', fetchImpl: fakeFetch(calls) })
    const src = first.src(REMOTE)
    assert.equal((await request(first, src)).status, 200)
    assert.equal(calls.length, 1)

    const afterRestart = createImageCache({
      dir,
      secret: 'unit-secret',
      fetchImpl: async () => { throw new Error('不应访问网络') },
    })
    const second = await request(afterRestart, afterRestart.src(REMOTE))
    assert.equal(second.status, 200)
    assert.deepEqual(second.body, JPEG)
    assert.equal(afterRestart.stats().downloads, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('HEAD 命中缓存时不返回正文', async () => {
  const dir = tempDir()
  try {
    const calls = []
    const cache = createImageCache({ dir, secret: 'unit-secret', fetchImpl: fakeFetch(calls) })
    const src = cache.src(REMOTE)
    assert.equal((await request(cache, src)).status, 200)
    const head = await request(cache, src, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.body, null)
    assert.equal(head.headers['content-length'], String(JPEG.length))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('伪造签名、非法方法、错误路径和远程失败都不会被缓存', async () => {
  const dir = tempDir()
  try {
    const calls = []
    const cache = createImageCache({ dir, secret: 'unit-secret', fetchImpl: fakeFetch(calls) })
    const src = cache.src(REMOTE)
    assert.equal((await request(cache, src.replace(/s=.*/, 's=tampered'))).status, 403)
    assert.equal((await request(cache, `${IMAGE_PATH}?u=abc&s=def`)).status, 403)
    assert.equal((await request(cache, '/api/xianyu-delivery/other')).status, 404)
    assert.equal((await request(cache, src, 'POST')).status, 405)
    assert.equal(calls.length, 0)
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.img')).length, 0)

    const failing = createImageCache({
      dir,
      secret: 'unit-secret',
      fetchImpl: fakeFetch([], { status: 404 }),
    })
    assert.equal((await request(failing, failing.src(REMOTE))).status, 404)
    assert.equal(failing.stats().failures, 1)
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.img')).length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('非图片响应（HTML 等）拒绝落盘', async () => {
  const dir = tempDir()
  try {
    const calls = []
    const cache = createImageCache({
      dir,
      secret: 'unit-secret',
      fetchImpl: fakeFetch(calls, { body: Buffer.from('<html>no</html>'), type: 'text/html' }),
    })
    const res = await request(cache, cache.src(REMOTE))
    assert.equal(res.status, 404)
    assert.equal(cache.stats().failures, 1)
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.img')).length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('同一张图并发请求只下载一次，warm 可预热', async () => {
  const dir = tempDir()
  try {
    const calls = []
    const cache = createImageCache({ dir, secret: 'unit-secret', fetchImpl: fakeFetch(calls, { delay: 30 }) })
    const src = cache.src(REMOTE)
    const [a, b] = await Promise.all([request(cache, src), request(cache, src)])
    assert.equal(a.status, 200)
    assert.equal(b.status, 200)
    assert.equal(calls.length, 1)
    assert.equal(cache.stats().downloads, 1)

    const other = 'https://img.alicdn.com/bao/uploaded/i4/warm.jpg'
    const warmed = await cache.warm([other, 'file:///bad'])
    assert.deepEqual(warmed, { ok: 1, failed: 1 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('面板商品封面和详情图片都改走同源缓存路由', () => {
  const index = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  const client = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  assert.match(index, /createImageCache/)
  assert.match(index, /path: '\/api\/xianyu-delivery\/image'/)
  assert.match(index, /if \(row\.kind === 'item' && row\.image\) row\.image = productImageSrc\(row\.image\)/)
  assert.match(index, /detail: detail[\s\S]{0,240}images: \(detail\.images \|\| \[\]\)\.map\(\(u\) => productImageSrc\(u\)\)/)
  assert.match(client, /src: r\.image/)
})
