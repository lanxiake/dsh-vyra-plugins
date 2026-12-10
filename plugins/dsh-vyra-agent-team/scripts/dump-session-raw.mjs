// 打印会话日志里 tool/call 行的原始结构（只读诊断）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const [, , sessionDir, limit = '6'] = process.argv
const file = join(sessionDir, 'session.v4.jsonl.zstd')
const raw = readFileSync(file)
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const starts = []
for (let i = 0; i + 4 <= raw.length; i += 1) {
  if (raw[i] === MAGIC[0] && raw[i + 1] === MAGIC[1] && raw[i + 2] === MAGIC[2] && raw[i + 3] === MAGIC[3]) starts.push(i)
}
let text = ''
for (let i = 0; i < starts.length; i += 1) {
  const from = starts[i]
  const to = i + 1 < starts.length ? starts[i + 1] : raw.length
  try { text += zstdDecompressSync(raw.subarray(from, to)).toString('utf8') } catch { /* skip */ }
}
const lines = text.split('\n').filter((line) => line.trim() !== '')
console.log('total lines:', lines.length)
const types = new Map()
for (const line of lines) {
  try {
    const row = JSON.parse(line)
    const t = String(row?.type ?? '?')
    types.set(t, (types.get(t) ?? 0) + 1)
  } catch { /* skip */ }
}
console.log('types:', [...types.entries()].map(([k, v]) => `${k}=${v}`).join(' '))
let shown = 0
for (const line of lines) {
  let row
  try { row = JSON.parse(line) } catch { continue }
  if (String(row?.type) !== 'tool/call' && String(row?.type) !== 'tool/call/begin') continue
  shown += 1
  const brief = JSON.stringify(row)
  console.log(`--- ${shown}: ${brief.slice(0, 900)}`)
  if (shown >= Number(limit)) break
}
