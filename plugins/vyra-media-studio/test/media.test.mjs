/**
 * The two shapes that make the results wall usable: acting on several leads at
 * once, and serving a downloaded file so the reader can play it.
 *
 * Both have a failure mode that looks like success — a batch that reports five
 * deletes and leaves three rows, a path check that lets `..` through — so each
 * refusal below is a test rather than a comment.
 */

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { fileWithin, parseRange, contentTypeOf } from '../lib/media.js'

/** A root path without touching disk, for the pure path checks. */
const tmppath = (name) => resolve(tmpdir(), name)

test('fileWithin · a plain name lands inside the root', () => {
  const root = tmppath('downloads')
  assert.equal(fileWithin(root, '/clip.mp4'), join(root, 'clip.mp4'))
})

test('fileWithin · an encoded slash is decoded once, then checked', () => {
  const root = tmppath('downloads')
  // `%2E%2E` decodes to `..`, which must not climb out.
  assert.equal(fileWithin(root, '/%2E%2E%2Fsecret.txt'), undefined)
})

test('fileWithin · a sibling folder sharing the prefix is refused', () => {
  const root = tmppath('downloads')
  assert.equal(fileWithin(root, '/../downloads-other/x.mp4'), undefined)
})

test('fileWithin · the root itself is not a file', () => {
  const root = tmppath('downloads')
  assert.equal(fileWithin(root, '/'), undefined)
  assert.equal(fileWithin(root, ''), undefined)
})

test('fileWithin · a null byte is refused', () => {
  const root = tmppath('downloads')
  assert.equal(fileWithin(root, '/a%00.mp4'), undefined)
})

test('fileWithin · a Chinese filename survives decoding', () => {
  const root = tmppath('downloads')
  const name = '%E5%86%99%E7%9C%9F.mp4'
  assert.equal(fileWithin(root, `/${name}`), join(root, '写真.mp4'))
})

test('parseRange · a normal range', () => {
  assert.deepEqual(parseRange('bytes=100-199', 1000), { start: 100, end: 199 })
})

test('parseRange · an open-ended range runs to the end', () => {
  assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 })
})

test('parseRange · a suffix range counts back from the end', () => {
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 })
})

test('parseRange · a range past the end is refused, not clamped to empty', () => {
  assert.equal(parseRange('bytes=2000-2100', 1000), undefined)
})

test('parseRange · nonsense answers the whole file', () => {
  assert.equal(parseRange(undefined, 1000), undefined)
  assert.equal(parseRange('items=0-1', 1000), undefined)
  assert.equal(parseRange('bytes=-', 1000), undefined)
  assert.equal(parseRange('bytes=500-100', 1000), undefined)
})

test('parseRange · an end past the size is trimmed', () => {
  assert.deepEqual(parseRange('bytes=0-99999', 1000), { start: 0, end: 999 })
})

test('contentTypeOf · the reader can play what it asks for', () => {
  assert.equal(contentTypeOf('a.mp4'), 'video/mp4')
  assert.equal(contentTypeOf('A.MP4'), 'video/mp4')
  assert.equal(contentTypeOf('a.md'), 'text/plain; charset=utf-8')
  assert.equal(contentTypeOf('a.unknownext'), 'application/octet-stream')
})

/**
 * The handler end to end over a real folder and a fake request.
 *
 * The interesting claim is the pair: a whole file answers 200 with a length, a
 * ranged request answers 206 with the right slice, and a path outside the root
 * answers 404 rather than the file.
 */
test('handler · serves a file, a slice, and refuses to escape', async () => {
  const { createMediaHandler } = await import('../lib/media.js')
  const { Writable } = await import('node:stream')
  const root = await mkdtemp(join(tmpdir(), 'ms-media-'))
  try {
    const body = 'x'.repeat(1000)
    await writeFile(join(root, 'clip.txt'), body)
    const handle = createMediaHandler({ root: () => root, bindHost: () => '127.0.0.1:1' })

    // A response is a writable stream the handler pipes into, so the fake has to
    // be one — a bare object with `end` is not enough for a real `pipe`.
    const call = (path, headers = {}, method = 'GET') => new Promise((resolveCall) => {
      const chunks = []
      const out = {
        status: 0,
        heads: {},
        writeHead(status, heads) { this.status = status; this.heads = heads ?? {} },
        end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); finish() },
        destroy() { finish() },
        write(chunk) { chunks.push(Buffer.from(chunk)); return true },
        on() { return this },
        once() { return this },
      }
      const sink = new Writable({
        write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done() },
        final(done) { finish(); done() },
      })
      sink.writeHead = out.writeHead.bind(out)
      Object.defineProperty(sink, 'status', { get: () => out.status })
      Object.defineProperty(sink, 'heads', { get: () => out.heads })
      let settled = false
      function finish() {
        if (settled) return
        settled = true
        resolveCall({
          status: out.status,
          headers: out.heads,
          body: Buffer.concat(chunks).toString(),
        })
      }
      const req = { method, url: `/api/media-studio-files${path}`, headers }
      Promise.resolve(handle(req, sink)).catch(() => finish())
      setTimeout(finish, 150)
    })

    const whole = await call('/clip.txt')
    assert.equal(whole.status, 200)
    assert.equal(whole.headers['content-length'], '1000')
    assert.equal(whole.headers['accept-ranges'], 'bytes')
    assert.equal(whole.body.length, 1000)

    const slice = await call('/clip.txt', { range: 'bytes=0-9' })
    assert.equal(slice.status, 206)
    assert.equal(slice.headers['content-range'], 'bytes 0-9/1000')
    assert.equal(slice.body.length, 10)

    const escape = await call('/../secret.txt')
    assert.equal(escape.status, 404)

    const missing = await call('/nope.txt')
    assert.equal(missing.status, 404)

    // A write is refused before the path is even looked at: the fence answers
    // first, which is the order the API uses as well.
    const refused = await call('/clip.txt', {}, 'POST')
    assert.equal(refused.status, 403)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
