/**
 * 把一条会话里**真正的用户输入**列出来（滤掉 runtime-context / time-context 噪音）。
 *
 * 用法：node scripts/session-user-turns.mjs <sessionId> [--last N]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import zlib from 'node:zlib'

const args = process.argv.slice(2)
const sessionId = args[0]
const lastIndex = args.indexOf('--last')
const last = lastIndex >= 0 ? Number(args[lastIndex + 1]) : 20

const HOME = process.env.DSH_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
const root = join(HOME, 'sessions')

let dir = null
for (const group of readdirSync(root, { withFileTypes: true })) {
  if (!group.isDirectory()) continue
  const candidate = join(root, group.name, sessionId)
  if (existsSync(candidate)) dir = candidate
}
if (dir === null) {
  console.error('找不到会话')
  process.exit(1)
}
const file = readdirSync(dir).find((name) => name.endsWith('.jsonl.zstd'))
const buf = readFileSync(join(dir, file))
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const starts = []
for (let i = 0; i + 3 < buf.length; i += 1) {
  if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) starts.push(i)
}
let text = ''
for (let index = 0; index < starts.length; index += 1) {
  const from = starts[index]
  const to = index + 1 < starts.length ? starts[index + 1] : buf.length
  try {
    text += zlib.zstdDecompressSync(buf.subarray(from, to)).toString('utf8')
  } catch {
    // 尾部半帧，忽略
  }
}

const records = text.split('\n').filter((line) => line.trim() !== '').map((line) => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}).filter(Boolean)

/** 取正文。 */
const bodyOf = (data) => {
  if (typeof data.text === 'string') return data.text
  const content = data.content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (part && part.type === 'text' ? String(part.text ?? '') : ''))
    .filter(Boolean)
    .join('\n')
}

/** 用户亲手打的（滤掉宿主注入的三种）。 */
const real = []
for (const record of records) {
  if (record.type !== 'user/message') continue
  const data = record.data ?? {}
  const kind = data.source?.kind ?? data.source?.type ?? ''
  if (kind !== 'user') continue
  const body = bodyOf(data)
  if (body.startsWith('<system-reminder>')) continue
  if (body.startsWith('Time sampled while')) continue
  if (body.trim() === '') continue
  real.push({ body, seq: record.seq })
}

console.log(`真实用户输入 ${real.length} 条（显示最后 ${Math.min(last, real.length)} 条）：\n`)
for (const entry of real.slice(-last)) {
  const oneLine = entry.body.replace(/\s+/gu, ' ').trim()
  console.log(`  [seq ${entry.seq}] ${oneLine.slice(0, 400)}`)
  console.log('')
}
