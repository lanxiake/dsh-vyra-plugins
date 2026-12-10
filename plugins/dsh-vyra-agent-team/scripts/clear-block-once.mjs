// 一次性维护脚本：清掉审核成员身上的 tool-loop-breaker 标记。
// 场景：0.2.5 上面板派活路径不会自愈（已在新提交里修复，但运行中的宿主还是旧代码）。
// 用法：node scripts/clear-block-once.mjs <roster.json> <agentId>
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'

const [, , rosterPath, agentId] = process.argv
if (!rosterPath || !agentId) {
  console.error('usage: node scripts/clear-block-once.mjs <roster.json> <agentId>')
  process.exit(2)
}

const raw = readFileSync(rosterPath, 'utf8')
const team = JSON.parse(raw)
const agent = team?.agents?.[agentId]
if (!agent) {
  console.error(`agent ${agentId} not found`)
  process.exit(1)
}

const blocked = agent.blocked
if (blocked === null || blocked === undefined) {
  console.log('no blocked flag; nothing to do')
  process.exit(0)
}
if (blocked.by !== 'tool-loop-breaker') {
  console.error(`refusing: blocked.by=${JSON.stringify(blocked.by)} is not tool-loop-breaker`)
  process.exit(3)
}

copyFileSync(rosterPath, `${rosterPath}.bak-clear-block`)
delete agent.blocked
writeFileSync(rosterPath, JSON.stringify(team, null, 2), 'utf8')
console.log(`cleared tool-loop-breaker on ${agentId} (was at ${blocked.at})`)
