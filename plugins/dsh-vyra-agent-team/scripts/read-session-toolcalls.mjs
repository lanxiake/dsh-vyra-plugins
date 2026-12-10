// 读 zstd 多帧会话日志，抽出 team_update 的 tool/call 参数。
// 用法：node scripts/read-session-toolcalls.mjs <sessionDir> [toolNamePrefix]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const [, , sessionDir, prefix = 'team_update'] = process.argv
if (!sessionDir) {
  console.error('usage: node scripts/read-session-toolcalls.mjs <sessionDir> [prefix]')
  process.exit(2)
}

const file = join(sessionDir, 'session.v4.jsonl.zstd')
const raw = readFileSync(file)

// 多帧 zstd：每帧以 28 B5 2F FD 开头。逐帧解压再拼。
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const starts = []
for (let i = 0; i + 4 <= raw.length; i += 1) {
  if (raw[i] === MAGIC[0] && raw[i + 1] === MAGIC[1] && raw[i + 2] === MAGIC[2] && raw[i + 3] === MAGIC[3]) {
    starts.push(i)
  }
}

let text = ''
for (let i = 0; i < starts.length; i += 1) {
  const from = starts[i]
  const to = i + 1 < starts.length ? starts[i + 1] : raw.length
  try {
    text += zstdDecompressSync(raw.subarray(from, to)).toString('utf8')
  } catch {
    // 单帧坏了不影响其余帧
  }
}

const lines = text.split('\n').filter((line) => line.trim() !== '')
let shown = 0
for (const line of lines) {
  let row
  try {
    row = JSON.parse(line)
  } catch {
    continue
  }
  if (row?.type !== 'tool/call') continue
  const name = String(row?.name ?? row?.toolName ?? '')
  if (!name.includes(prefix)) continue
  shown += 1
  const input = row?.input ?? row?.arguments ?? row?.args ?? null
  console.log(`--- call #${shown} name=${name}`)
  console.log(typeof input === 'string' ? input : JSON.stringify(input))
  if (shown >= 20) break
}
console.log(`total matched: ${shown}`)
