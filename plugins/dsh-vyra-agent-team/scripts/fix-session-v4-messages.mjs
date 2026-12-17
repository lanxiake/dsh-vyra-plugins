/**
 * 一次性修复：给历史会话日志里「缺 id / 缺 source.kind / 纯字符串 content」的
 * 用户消息补齐成 DSH v4 认可的 UserMessage 形状
 * （`{ id, role:'user', content:[{type:'text',text}], source:{kind:'agent-team', form:'notice'} }`）。
 *
 * 背景：dsh-vyra-agent-team 旧版本把 `{ role:'user', content:'…' }` 直接交给
 * `agent.followup()`，写进会话日志后在下次加载时被 v4 校验拒绝：
 *   format v4 message requires a producer-owned source kind
 * 现在源头已修（deliverDuty / replyToLead），这里只治已经写坏的历史文件。
 *
 * 行为：
 * - 只改 `agent/inbox/spliced.inserted` 里不合格的消息；其余行按原文本逐字保留。
 * - 给每条坏消息补确定性 id（sha1(会话id + seq + index) 前 32 位），保证重复运行结果一致。
 * - 写盘前把新内容重新解压校验、并把原文件备份为 `<name>.zstd.bak-<时间戳>`；
 *   任何一步校验失败都不覆盖原文件。
 * - 一个 `.zstd` 文件里是**多个独立 zstd frame 串接**（每条写入一个 frame），
 *   Node 的 zlib 流只会解第一帧，所以这里自己按 zstd 帧头格式切帧、逐帧解压。
 * - `--dry-run` 只统计并打印将修复的消息数，不写盘。
 *
 * 用法：node scripts/fix-session-v4-messages.mjs [--dry-run] [--root <sessions 目录>]
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const rootIndex = args.indexOf('--root')
const root = rootIndex >= 0 ? args[rootIndex + 1] : join(homedir(), '.dsh', 'sessions')

const FILE = 'session.v4.jsonl.zstd'
const TIMESTAMP = new Date().toISOString().replace(/[:.]/gu, '-')
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** 合格 v4 消息：非空 id 字符串 + 生产者 source.kind（非空且不是 plugin）。 */
function isValidMessage(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  if (typeof value.id !== 'string' || value.id.length === 0) return false
  const source = value.source
  return source !== null && typeof source === 'object' && !Array.isArray(source)
    && typeof source.kind === 'string' && source.kind.length > 0 && source.kind !== 'plugin'
}

function deterministicId(sessionId, seq, index) {
  return createHash('sha1').update(`agent-team:${sessionId}:${seq}:${index}`).digest('hex').slice(0, 32)
}

/** 把一条坏消息补成完整的 UserMessage；返回 null 表示它已经合格。 */
function repairMessage(message, sessionId, seq, index) {
  if (isValidMessage(message)) return null
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return null
  const next = { ...message }
  if (typeof next.id !== 'string' || next.id.length === 0) next.id = deterministicId(sessionId, seq, index)
  if (typeof next.role !== 'string' || next.role.length === 0) next.role = 'user'
  if (typeof next.content === 'string') next.content = [{ type: 'text', text: next.content }]
  const source = next.source
  if (!(source !== null && typeof source === 'object' && typeof source.kind === 'string' && source.kind.length > 0 && source.kind !== 'plugin')) {
    next.source = { kind: 'agent-team', form: 'notice' }
  }
  return next
}

/** 一个 zstd 帧的字节长度：从起始偏移读帧头，跳过块，直到 Last_Block 置位。 */
function zstdFrameLength(raw, offset) {
  if (raw[offset] !== 0x28 || raw[offset + 1] !== 0xb5 || raw[offset + 2] !== 0x2f || raw[offset + 3] !== 0xfd) {
    throw new Error(`not a zstd frame at ${offset}`)
  }
  let pos = offset + 4
  const descriptor = raw[pos]
  pos += 1
  const fcsFlag = descriptor >> 6
  const singleSegment = (descriptor >> 5) & 1
  const checksumFlag = (descriptor >> 2) & 1
  const dictIdFlag = descriptor & 3
  if (!singleSegment) pos += 1 // Window_Descriptor
  pos += [0, 1, 2, 4][dictIdFlag]
  pos += fcsFlag === 0 ? (singleSegment ? 1 : 0) : [1, 2, 4, 8][fcsFlag - 1]
  for (;;) {
    if (pos + 3 > raw.length) throw new Error(`truncated block header at ${pos}`)
    const header = raw[pos] | (raw[pos + 1] << 8) | (raw[pos + 2] << 16)
    pos += 3
    const lastBlock = header & 1
    const blockType = (header >> 1) & 3
    const blockSize = header >> 3
    if (blockType === 3) throw new Error(`reserved block type at ${pos}`)
    if (blockType === 1) { // RLE：1 字节内容
      pos += 1
    } else {
      pos += blockSize
    }
    if (lastBlock) break
  }
  if (checksumFlag) pos += 4
  return pos - offset
}

/** 把整个文件按帧切开再逐帧解压，拼回完整文本。 */
function decompressFrames(raw) {
  const parts = []
  let offset = 0
  while (offset < raw.length) {
    const length = zstdFrameLength(raw, offset)
    const frame = raw.subarray(offset, offset + length)
    parts.push(zstdDecompressSync(frame))
    offset += length
  }
  return Buffer.concat(parts)
}

function findSessionFiles(dir, out = []) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) findSessionFiles(full, out)
    else if (entry.name === FILE) out.push(full)
  }
  return out
}

function repairFile(file) {
  const raw = readFileSync(file)
  const buffer = decompressFrames(raw)
  const text = buffer.toString('utf8')
  const lines = text.split('\n')
  let sessionId = ''
  let changed = 0
  const out = []
  for (const line of lines) {
    if (line === '') {
      out.push(line)
      continue
    }
    let event
    try {
      event = JSON.parse(line)
    } catch {
      out.push(line)
      continue
    }
    if (event?.type === 'session' && typeof event.id === 'string') sessionId = event.id
    if (event?.type === 'agent/inbox/spliced' && Array.isArray(event.data?.inserted)) {
      let touched = false
      const inserted = event.data.inserted.map((message, index) => {
        const repaired = repairMessage(message, sessionId, event.seq ?? '', index)
        if (repaired !== null) {
          touched = true
          changed += 1
          return repaired
        }
        return message
      })
      if (touched) {
        event.data = { ...event.data, inserted }
        out.push(JSON.stringify(event))
        continue
      }
    }
    out.push(line)
  }
  if (changed === 0) return { changed: 0 }
  const nextText = out.join('\n')
  if (nextText === text) return { changed: 0 }
  const nextBuffer = Buffer.from(nextText, 'utf8')
  const compressed = zstdCompressSync(nextBuffer)
  // 写盘前自检：新内容解压回来必须与 nextText 逐字相等。
  if (zstdDecompressSync(compressed).toString('utf8') !== nextText) {
    throw new Error(`roundtrip mismatch for ${file}`)
  }
  if (!dryRun) {
    writeFileSync(`${file}.bak-${TIMESTAMP}`, raw)
    writeFileSync(file, compressed)
  }
  return { changed }
}

function main() {
  if (!existsSync(root)) {
    console.error(`sessions root not found: ${root}`)
    process.exit(1)
  }
  const files = findSessionFiles(root)
  let fixedFiles = 0
  let fixedMessages = 0
  for (const file of files) {
    try {
      if (!statSync(file).isFile()) continue
      const { changed } = repairFile(file)
      if (changed > 0) {
        fixedFiles += 1
        fixedMessages += changed
        console.log(`${dryRun ? '[dry-run] ' : ''}${file}: ${changed} message(s) repaired`)
      }
    } catch (error) {
      // 帧解析失败的通常是运营期截断的旧文件（本来就打不开），跳过并提示，不算本次修复失败。
      console.error(`SKIP ${file}: ${String(error?.message ?? error)}`)
    }
  }
  console.log(`${dryRun ? '[dry-run] ' : ''}repaired ${fixedMessages} message(s) in ${fixedFiles} file(s) of ${files.length} scanned`)
}

main()
