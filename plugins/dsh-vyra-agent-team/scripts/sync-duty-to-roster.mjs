/**
 * 一次性：把 Bot 上的 duty 同步进团队名册里的对应成员。
 *
 * 为什么需要它：`create-bot` 走 `bridgeBotToTeam` 时，如果名册里**已经有**这个成员
 * （按 id 命中），那条路径不会改写已有记录 —— 而本机的 闲鱼管家 是"先建 Bot 无 teamId、
 * 再补 teamId"两步走出来的，名册里那条是第一步用旧代码写的、`duty: null`。
 *
 * 用法：node scripts/sync-duty-to-roster.mjs <botId>
 */
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'

const DATA_ROOT = 'C:\\Users\\75791\\.dsh\\agent-team'
const [, , botId] = process.argv
if (!botId) {
  console.error('usage: node scripts/sync-duty-to-roster.mjs <botId>')
  process.exit(2)
}

const botPath = `${DATA_ROOT}\\bots\\${botId}.json`
const bot = JSON.parse(readFileSync(botPath, 'utf8'))
const duty = bot.duty ?? null
console.log(`bot ${bot.name} duty=${JSON.stringify(duty)}`)

const agentId = botId.replace(/^b_/u, 'a_')
const teams = Array.isArray(bot.teamIds) ? bot.teamIds : []
if (teams.length === 0) {
  console.error('bot has no teamIds; nothing to sync')
  process.exit(1)
}

for (const teamId of teams) {
  const teamPath = `${DATA_ROOT}\\teams\\${teamId}.json`
  const team = JSON.parse(readFileSync(teamPath, 'utf8'))
  const record = team?.agents?.[agentId]
  if (record === undefined) {
    console.error(`agent ${agentId} not in team ${teamId}`)
    continue
  }
  copyFileSync(teamPath, `${teamPath}.bak-duty-sync`)
  record.duty = duty
  writeFileSync(teamPath, JSON.stringify(team, null, 2), 'utf8')
  console.log(`synced duty into ${teamId} / ${agentId} (${record.name})`)
}
