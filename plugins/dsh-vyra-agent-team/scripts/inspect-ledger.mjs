/**
 * 只读诊断：一条任务 / 一条 work 在账本里到底处于什么状态。
 *
 * 用在"任务卡在 in_progress、会话却没跑过一轮"这种现场：需要同时看
 * ① 任务的 `outgoing.workId`、② work 的 `status / delivery_key`、③ 它的信箱每一封的
 * `delivered_at / acked_at`。
 *
 * 三者的组合能区分三种完全不同的故障：
 * - 信箱里还有没投的信 → 投递没发生（`no-claim` / 投递失败）
 * - 信都投了、`acked_at` 空 → 宿主接受了但模型没读到（§3.1 记过的那种）
 * - 信都投了、`acked_at` 有值 → 模型读到了却没跑完（宿主/模型侧）
 *
 * 用法：node scripts/inspect-ledger.mjs <teamId> <taskId>
 */
import { join } from 'node:path'
import { openDb } from '../lib/state/db.js'

const [teamId, taskId] = process.argv.slice(2)
if (typeof teamId !== 'string' || typeof taskId !== 'string') {
  console.error('用法：node scripts/inspect-ledger.mjs <teamId> <taskId>')
  process.exit(2)
}

const HOME = process.env.DSH_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.dsh')
const root = join(HOME, 'agent-team')

const { readTeam } = await import('../lib/state/team.js')
const team = await readTeam(root, teamId)
const task = team?.tasks?.[taskId]
if (task === undefined) {
  console.error(`名册里没有任务 ${taskId}`)
  process.exit(1)
}
console.log('任务', taskId, JSON.stringify({
  status: task.status,
  kind: task.kind ?? null,
  assignee: task.assignee,
  attempt: task.attempt,
  attemptId: task.attemptId,
  sessionId: task.sessionId ?? null,
  outgoing: task.outgoing ?? null,
  updatedAt: new Date(task.updatedAt).toISOString(),
  failure: task.failure ?? null,
}, null, 2))

const workId = task.outgoing?.workId
if (typeof workId !== 'string') {
  console.log('\n这条任务没有 work（`outgoing.workId` 缺失）—— 调度器不会派它。')
  process.exit(0)
}

const db = await openDb(root)
try {
  const work = await db.getWork(workId)
  console.log('\nwork', workId, JSON.stringify(work, null, 2))
  const inbox = typeof db.__inboxRows === 'function' ? db.__inboxRows(workId) : []
  console.log(`\n信箱 ${inbox.length} 封：`)
  for (const row of inbox) {
    console.log(' ', JSON.stringify({
      id: row.id,
      kind: row.kind,
      deliveredAt: row.deliveredAt ?? null,
      ackedAt: row.ackedAt ?? null,
      createdAt: row.createdAt ?? null,
    }))
  }
  // 该团队所有开放 work，方便看"是不是别人抢走了名额 / 有一条幽灵 running"。
  const open = typeof db.listOpenWorks === 'function' ? await db.listOpenWorks(teamId) : []
  console.log(`\n该团队开放 work ${open.length} 条：`)
  for (const row of open) {
    console.log(' ', row.id, row.status, `to=${row.to}`, `from=${row.from}`)
  }
} finally {
  db.close()
}
