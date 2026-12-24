import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { crc32, readZip, writeZip, ZipError } from '../src/host/zip.ts'

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
  assert.equal(crc32(Buffer.alloc(0)), 0)
})

test('writeZip → readZip round-trips text and binary entries', () => {
  const entries = [
    { name: 'pack.json', data: Buffer.from(JSON.stringify({ hello: '主题' }), 'utf8') },
    { name: 'wallpapers/light.webp', data: randomBytes(4096) },
    { name: 'LICENSE', data: Buffer.from('MIT') },
  ]
  const buf = writeZip(entries)
  const back = readZip(buf)
  assert.equal(back.length, 3)
  for (const e of entries) {
    const got = back.find(x => x.name === e.name)
    assert.ok(got, e.name)
    assert.ok(Buffer.compare(got.data, e.data) === 0, e.name)
  }
})

test('writer is deterministic: identical input → identical bytes', () => {
  const make = () => writeZip([{ name: 'a.txt', data: Buffer.from('same') }, { name: 'b/c.json', data: Buffer.from('{}') }])
  assert.ok(Buffer.compare(make(), make()) === 0)
})

test('rejects unsafe names on write and read', () => {
  for (const name of ['../evil.txt', '/etc/passwd', 'a/../../b', 'C:/x.txt', 'win\\path.txt', '', 'a//b']) {
    assert.throws(() => writeZip([{ name, data: Buffer.from('x') }]), ZipError, name)
  }
})

test('rejects duplicate entries and too many entries', () => {
  assert.throws(() => writeZip([{ name: 'a.txt', data: Buffer.from('1') }, { name: 'a.txt', data: Buffer.from('2') }]), ZipError)
  const many = Array.from({ length: 65 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.from('x') }))
  assert.throws(() => writeZip(many), ZipError)
})

test('rejects non-zip input and truncated archives', () => {
  assert.throws(() => readZip(Buffer.from('not a zip at all, definitely not')), ZipError)
  const buf = writeZip([{ name: 'a.txt', data: Buffer.from('hello world '.repeat(50)) }])
  assert.throws(() => readZip(buf.subarray(0, Math.floor(buf.length / 2))), ZipError)
})

test('enforces size limits while reading (zip-bomb guard)', () => {
  const buf = writeZip([{ name: 'big.txt', data: Buffer.alloc(16 * 1024, 65) }])
  assert.throws(() => readZip(buf, { maxEntryBytes: 1024 }), ZipError)
  assert.throws(() => readZip(buf, { maxTotalBytes: 1024 }), ZipError)
  assert.equal(readZip(buf).length, 1)
})

test('tampering with entry data is detected (size mismatch)', () => {
  const data = Buffer.from('A'.repeat(1000))
  const buf = writeZip([{ name: 'a.txt', data }])
  // flip a byte inside the compressed stream → inflate fails, or size check fails
  const corrupted = Buffer.from(buf)
  corrupted[40] = corrupted[40] ^ 0xff
  assert.throws(() => readZip(corrupted), ZipError)
})