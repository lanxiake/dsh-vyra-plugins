// 测试脚本：注入一个**非** tool-loop 的 blocked（模拟凭据/模型类故障）。
// 用法：node scripts/inject-block.mjs <roster.json> <agentId> --turn-failure
// 用途：验证自愈**只**解 tool-loop-breaker，不碰 NEEDS_USER 那类。
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'

const [, , rosterPath, agentId, ...flags] = process.argv
if (!rosterPath || !agentId) {
  console.error('usage: node scripts/inject-block.mjs <roster.json> <agentId> [--turn-failure]')
  process.exit(2)
}

const turnFailure = flags.includes('--turn-failure')
const raw = readFileSync(rosterPath, 'utf8')
const team = JSON.parse(raw)
const agent = team?.agents?.[agentId]
if (!agent) {
  console.error(`agent ${agentId} not found`)
  process.exit(1)
}

copyFileSync(rosterPath, `${rosterPath}.bak-inject`)
agent.blocked = turnFailure
  ? {
      reason: 'missing-api-key',
      message: '（测试注入）这一轮报错退出：没有可用的 API key',
      at: Date.now(),
      by: 'turn-failure',
    }
  : {
      reason: 'tool-loop',
      message: '（测试注入）连续 3 次完全相同参数调用 team_update',
      at: Date.now(),
      by: 'tool-loop-breaker',
    }
writeFileSync(rosterPath, JSON.stringify(team, null, 2), 'utf8')
console.log(`injected blocked by=${agent.blocked.by} reason=${agent.blocked.reason} on ${agentId}`)
