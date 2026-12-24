/**
 * Minimal ZIP reader/writer (no dependencies, node built-ins only).
 *
 * Only what theme packs need: stored (0) and deflate (8) entries, no ZIP64,
 * no encryption, no multi-disk. Every limit is enforced while reading so a
 * hostile `.vyratheme` cannot exhaust memory or escape the pack directory.
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  data: Buffer
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipError'
  }
}

export const ZIP_LIMITS = {
  maxEntries: 64,
  maxEntryBytes: 20 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,
  maxNameLength: 160,
} as const

const EOCD_SIG = 0x06054b50
const CENTRAL_SIG = 0x02014b50
const LOCAL_SIG = 0x04034b50

/** A path that is safe to materialise under a pack directory. */
export function isSafeZipName(name: string): boolean {
  if (name.length === 0 || name.length > ZIP_LIMITS.maxNameLength) return false
  if (name.startsWith('/') || name.includes('\\') || name.includes('\0')) return false
  if (/^[A-Za-z]:/.test(name)) return false
  const segments = name.split('/')
  if (segments.some(s => s === '' || s === '.' || s === '..')) return false
  return true
}

function findEocd(buf: Buffer): number {
  const min = Math.max(0, buf.length - 0xffff - 22)
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

export function readZip(buf: Buffer, limits: Partial<typeof ZIP_LIMITS> = {}): ZipEntry[] {
  const lim = { ...ZIP_LIMITS, ...limits }
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new ZipError('not a zip file (too small)')
  const eocd = findEocd(buf)
  if (eocd < 0) throw new ZipError('not a zip file (no end-of-central-directory record)')

  const disk = buf.readUInt16LE(eocd + 4)
  const cdDisk = buf.readUInt16LE(eocd + 6)
  if (disk !== 0 || cdDisk !== 0) throw new ZipError('multi-disk archives are not supported')
  const total = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('ZIP64 archives are not supported')
  if (total > lim.maxEntries) throw new ZipError(`too many entries (${total} > ${lim.maxEntries})`)
  if (cdOffset + cdSize > buf.length) throw new ZipError('central directory out of bounds')

  const entries: ZipEntry[] = []
  const seen = new Set<string>()
  let totalBytes = 0
  let p = cdOffset
  for (let i = 0; i < total; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL_SIG) throw new ZipError('corrupt central directory')
    const method = buf.readUInt16LE(p + 10)
    const compressedSize = buf.readUInt32LE(p + 20)
    const uncompressedSize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    p += 46 + nameLen + extraLen + commentLen

    if (!isSafeZipName(name)) throw new ZipError(`unsafe entry name: ${JSON.stringify(name.slice(0, 60))}`)
    if (seen.has(name)) throw new ZipError(`duplicate entry: ${name}`)
    seen.add(name)
    if (method !== 0 && method !== 8) throw new ZipError(`unsupported compression method ${method} for ${name}`)
    if (uncompressedSize > lim.maxEntryBytes) throw new ZipError(`entry too large: ${name}`)
    totalBytes += uncompressedSize
    if (totalBytes > lim.maxTotalBytes) throw new ZipError('archive expands beyond the total size limit')
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) throw new ZipError(`bad local header for ${name}`)
    const lNameLen = buf.readUInt16LE(localOffset + 26)
    const lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    if (dataStart + compressedSize > buf.length) throw new ZipError(`entry data out of bounds: ${name}`)
    const raw = buf.subarray(dataStart, dataStart + compressedSize)
    let data: Buffer
    if (method === 0) {
      data = Buffer.from(raw)
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: lim.maxEntryBytes })
      } catch {
        throw new ZipError(`failed to inflate ${name}`)
      }
    }
    if (data.length !== uncompressedSize) throw new ZipError(`size mismatch for ${name}`)
    entries.push({ name, data })
  }
  return entries
}

// ── writer ────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Deterministic zip (fixed timestamps) so identical input → identical sha256. */
export function writeZip(entries: ZipEntry[]): Buffer {
  if (entries.length > ZIP_LIMITS.maxEntries) throw new ZipError('too many entries')
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  const seen = new Set<string>()
  for (const entry of entries) {
    if (!isSafeZipName(entry.name)) throw new ZipError(`unsafe entry name: ${entry.name}`)
    if (seen.has(entry.name)) throw new ZipError(`duplicate entry: ${entry.name}`)
    seen.add(entry.name)
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data)
    const compressed = deflateRawSync(entry.data, { level: 9 })
    const useDeflate = compressed.length < entry.data.length
    const body = useDeflate ? compressed : entry.data
    const method = useDeflate ? 8 : 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL_SIG, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10) // time 00:00
    local.writeUInt16LE(0x0021, 12) // date 1980-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(CENTRAL_SIG, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x0021, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(entry.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)

    offset += local.length + name.length + body.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD_SIG, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}