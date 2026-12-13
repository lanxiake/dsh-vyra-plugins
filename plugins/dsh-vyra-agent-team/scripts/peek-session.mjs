/**
 * 看一条会话日志的**结尾**（zstd 压缩的 `session.v4.jsonl.zstd`）。
 *
 * 用途：诊断"任务卡在 in_progress、会话不再写新事件"这类问题 —— 需要知道**最后发生的是
 * 什么**（是模型没回、是工具卡住、还是宿主根本没再推进）。
 *
 * 用法：node scripts/peek-session.mjs <sessionId> [--tail 12]
 */
import { createReadStream, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import zlib from 'node:zlib'

const args = process.argv.slice(2)
const sessionId = args[0]
const tailIndex = args.indexOf('--tail')
const tail = tailIndex >= 0 ? Number(args[tailIndex + 1]) : 12
if (typeof sessionId !== 'string' || sessionId === '') {
  console.error('用法：node scripts/peek-session.mjs <sessionId> [--tail N]')
  process.exit(2)
}

const HOME = process.env.DSH_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
const root = join(HOME, 'sessions')

/** 在 sessions/ 下按目录名找这条会话（工作区分组，所以要多一层）。 */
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
  console.error(`找不到会话 ${sessionId}（在 ${root} 下按目录名找）`)
  process.exit(1)
}
const file = readdirSync(dir).find((name) => name.endsWith('.jsonl.zstd') || name.endsWith('.jsonl'))
if (file === undefined) {
  console.error(`${dir} 里没有 jsonl 日志`)
  process.exit(1)
}

const path = join(dir, file)
const raw = await new Promise((resolve, reject) => {
  const chunks = []
  createReadStream(path)
    .pipe(zlib.createZstdDecompress())
    .on('data', (chunk) => chunks.push(chunk))
    .on('end', () => resolve(Buffer.concat(chunks)))
    .on('error', reject)
})

const lines = raw.toString('utf8').split('\n').filter((line) => line.trim() !== '')
console.log(`${path}\n共 ${lines.length} 行，最后 ${tail} 行：\n`)
for (const line of lines.slice(-tail)) {
  let record
  try {
    record = JSON.parse(line)
  } catch {
    console.log(`  (非 JSON) ${line.slice(0, 200)}`)
    continue
  }
  const type = record.type ?? '?'
  const seq = record.seq ?? ''
  let detail = ''
  if (type === 'turn/end') {
    detail = `reason=${record.data?.reason?.kind ?? '?'}${record.data?.reason?.error?.message === undefined ? '' : ` msg=${String(record.data.reason.error.message).slice(0, 160)}`}`
    if (typeof record.data?.reason?.error?.stack === 'string') {
      detail += `\n      stack: ${String(record.data.reason.error.stack).split('\n').slice(0, 4).join('\n      ')}`
    }
  } else if (type === 'turn/start') {
    detail = `turn=${record.data?.turn ?? '?'}`
  } else if (type === 'assistant/message') {
    const text = JSON.stringify(record.data ?? '').slice(0, 150)
    detail = text
  } else if (type === 'user/message') {
    detail = `source=${record.data?.source?.kind ?? '?'}`
  } else if (type === 'tool/result') {
    detail = `isError=${record.data?.message?.isError === true}`
  } else {
    detail = JSON.stringify(record.data ?? '').slice(0, 120)
  }
  console.log(`  [${seq}] ${type}  ${detail}`)
}
