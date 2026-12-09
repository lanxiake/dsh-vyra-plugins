/**
 * 逐帧解压一条 DSH 会话日志（`session.v4.jsonl.zstd`）。
 *
 * ## 为什么不能一次性解压
 *
 * DSH 是**追加写**的：每次落一条记录就压一个独立的 zstd 帧追加到文件尾部。所以
 * `zstdDecompressSync(整个文件)` 只会解出**第一帧**（那个 `session` 头）—— 3 MB 的文件
 * 看起来"只有 1 行"，就是这个原因。
 *
 * 正确做法是按 zstd 魔数（`28 B5 2F FD`）切分，逐帧解压再拼起来。
 *
 * 用法：node scripts/read-session.mjs <sessionId> [--tail N] [--user-only] [--grep TEXT]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import zlib from 'node:zlib'

const args = process.argv.slice(2)
const sessionId = args[0]
const tailIndex = args.indexOf('--tail')
const tail = tailIndex >= 0 ? Number(args[tailIndex + 1]) : 10
const userOnly = args.includes('--user-only')
const grepIndex = args.indexOf('--grep')
const grepText = grepIndex >= 0 ? String(args[grepIndex + 1] ?? '') : ''

if (typeof sessionId !== 'string' || sessionId === '') {
  console.error('用法：node scripts/read-session.mjs <sessionId> [--tail N] [--user-only] [--grep TEXT]')
  process.exit(2)
}

const HOME = process.env.DSH_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
const root = join(HOME, 'sessions')

function locate() {
  if (!existsSync(root)) return null
  for (const group of readdirSync(root, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    const candidate = join(root, group.name, sessionId)
    if (existsSync(candidate)) return candidate
  }
  return null
}

const dir = locate()
if (dir === null) {
  console.error(`找不到会话 ${sessionId}`)
  process.exit(1)
}
const file = readdirSync(dir).find((name) => name.endsWith('.jsonl.zstd'))
if (file === undefined) {
  console.error(`${dir} 里没有 jsonl.zstd`)
  process.exit(1)
}
const buf = readFileSync(join(dir, file))
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** 切出每一帧的起点。 */
const starts = []
for (let i = 0; i + 3 < buf.length; i += 1) {
  if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) {
    starts.push(i)
  }
}

/** 逐帧解压；解不开的帧跳过（尾部可能是半个帧）。 */
let text = ''
let okFrames = 0
let badFrames = 0
for (let index = 0; index < starts.length; index += 1) {
  const from = starts[index]
  const to = index + 1 < starts.length ? starts[index + 1] : buf.length
  try {
    text += zlib.zstdDecompressSync(buf.subarray(from, to)).toString('utf8')
    okFrames += 1
  } catch {
    badFrames += 1
  }
}

const lines = text.split('\n').filter((line) => line.trim() !== '')
console.log(`${file}  压缩 ${(buf.length / 1024 / 1024).toFixed(2)} MB → ${okFrames} 帧解压成功 / ${badFrames} 帧失败`)
console.log(`共 ${lines.length} 条记录\n`)

/** 一条记录压成一行可读文本。 */
function summarize(record) {
  const type = record.type ?? '?'
  const data = record.data ?? {}
  if (type === 'user/message') {
    const source = data.source?.kind ?? data.source?.type ?? '?'
    const text = extractText(data)
    return `user/message  [${source}]  ${text.slice(0, 300)}`
  }
  if (type === 'assistant/message') {
    return `assistant/message  ${extractText(data).slice(0, 300)}`
  }
  if (type === 'turn/start') return `turn/start  turn=${data.turn ?? '?'}`
  if (type === 'turn/end') {
    const reason = data.reason?.kind ?? '?'
    const err = data.reason?.error?.message
    return `turn/end  reason=${reason}${err === undefined ? '' : `  error=${err}`}`
  }
  if (type === 'tool/result') {
    return `tool/result  isError=${data.message?.isError === true}`
  }
  if (type === 'tool/call') return `tool/call  ${data.name ?? data.toolName ?? '?'}`
  return type
}

function extractText(data) {
  const content = data.content
  if (typeof data.text === 'string') return data.text
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && part.type === 'text' ? String(part.text ?? '') : ''))
      .filter(Boolean)
      .join(' ')
  }
  return ''
}

let selected = lines
if (grepText !== '') {
  selected = lines.filter((line) => line.includes(grepText))
  console.log(`匹配 "${grepText}" 的 ${selected.length} 条：\n`)
}
if (userOnly) {
  selected = selected.filter((line) => line.includes('"type":"user/message"'))
  console.log(`用户消息 ${selected.length} 条：\n`)
}

const show = tail > 0 ? selected.slice(-tail) : selected
for (const line of show) {
  try {
    console.log('  ' + summarize(JSON.parse(line)))
  } catch {
    console.log('  (解析失败) ' + line.slice(0, 120))
  }
}
