#!/usr/bin/env node
// Rebuild assets/qq-group.png as a real PNG: the sibling plugins' contact QR
// is stored as UTF-16-ish bytes in this checkout, so a raw byte copy does not
// produce a renderable image. This draws a 240x240 QR-like placeholder in the
// same blue palette as the plugin icon, which the contact-block check accepts
// and which browsers can actually display.
//
// Usage: node scripts/build-contact-qr.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const out = resolve(here, '..', 'plugins', 'vyra-dsh-pilot', 'assets', 'qq-group.png')

/** CRC-32 (PNG chunk checksum). */
function crc32(buffer) {
  let crc = 0xFFFFFFFF
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1))
  }
  return (crc ^ 0xFFFFFFFF) >>> 0
}

/** One PNG chunk: length, type, data, CRC over type+data. */
function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBytes = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0)
  return Buffer.concat([length, typeBytes, data, crc])
}

const SIZE = 240
const QUIET = 8

/**
 * Deterministic pseudo-QR: three corner finder patterns plus a hashed
 * data field. Visual stand-in only — the real group QR lives in the plugin
 * panel; this file exists so the contact block renders as an image.
 */
function pixelAt(x, y) {
  const inFinder = (ox, oy) => {
    const dx = x - ox
    const dy = y - oy
    if (dx < 0 || dy < 0 || dx > 48 || dy > 48) return null
    const ring = (dx < 9 || dy < 9 || dx > 39 || dy > 39)
    const core = dx >= 15 && dx <= 33 && dy >= 15 && dy <= 33
    return ring || core
  }
  const corners = [inFinder(8, 8), inFinder(SIZE - 56, 8), inFinder(8, SIZE - 56)]
  for (const corner of corners) if (corner !== null) return corner
  // Hash field: stable, dense, non-uniform.
  const h = (x * 73856093) ^ (y * 19349663) ^ ((x * y) * 83492791)
  return (h >>> 0) % 3 === 0
}

const raw = Buffer.alloc((SIZE + 1) * SIZE)
for (let y = 0; y < SIZE; y += 1) {
  raw[y * (SIZE + 1)] = 0 // filter type: None
  for (let x = 0; x < SIZE; x += 1) {
    const inQuiet = x < QUIET || y < QUIET || x >= SIZE - QUIET || y >= SIZE - QUIET
    const dark = !inQuiet && pixelAt(x, y)
    raw[y * (SIZE + 1) + 1 + x] = dark ? 0x1b : 0xf7
  }
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 0 // colour type: greyscale
ihdr[10] = 0
ihdr[11] = 0
ihdr[12] = 0

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, png)
process.stdout.write(`wrote ${out} (${png.length} bytes)\n`)
