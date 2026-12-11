// 给指定的 Bot 配置/更新常驻岗位（duty）。
// 用法：node scripts/set-duty.mjs <botFileOrName> <prompt> [everyMs]
import { readFileSync, writeFileSync, readdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'

const BOTS_ROOT = process.env.DSH_BOTS_ROOT ?? 'C:\\Users\\75791\\.dsh\\agent-team\\bots'

const [, , target, prompt, everyArg] = process.argv
if (!target || !prompt) {
  console.error('usage: node scripts/set-duty.mjs <botNameOrId> <prompt> [everyMs]')
  process.exit(2)
}

const files = readdirSync(BOTS_ROOT).filter((f) => f.endsWith('.json'))
let hit = null
for (const file of files) {
  const full = join(BOTS_ROOT, file)
  let bot
  try {
    bot = JSON.parse(readFileSync(full, 'utf8'))
  } catch {
    continue
  }
  if (bot?.name === target || bot?.id === target) {
    hit = { file: full, bot }
    break
  }
}

if (hit === null) {
  console.error(`no bot matched ${JSON.stringify(target)} under ${BOTS_ROOT}`)
  console.error('available:', files.map((f) => {
    try { return JSON.parse(readFileSync(join(BOTS_ROOT, f), 'utf8')).name } catch { return `(bad:${f})` }
  }).join(', '))
  process.exit(1)
}

const everyMs = everyArg ? Number.parseInt(everyArg, 10) : 5 * 60 * 1000
copyFileSync(hit.file, `${hit.file}.bak-duty`)
hit.bot.duty = { everyMs, prompt, quiet: true }
writeFileSync(hit.file, JSON.stringify(hit.bot, null, 2), 'utf8')
console.log(`duty set on ${hit.bot.name} (${hit.bot.id}) every=${everyMs}ms`)
console.log(`  prompt: ${prompt}`)
