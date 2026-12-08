/**
 * 取真实团队成员的审查结果。
 *
 * 用法：node scripts/team-review-read.mjs [--port 64642] [ID...]
 */
const args = process.argv.slice(2)
const portIndex = args.indexOf('--port')
const port = portIndex >= 0 ? args[portIndex + 1] : '64642'
const ids = args.filter((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--port')
const TEAM = 't_f1db549e'

const snapshot = await (await fetch(`http://127.0.0.1:${port}/api/agent-team/snapshot/${TEAM}`)).json()
const tasks = snapshot.tasks ?? []
const want = ids.length > 0 ? ids : tasks.filter((task) => task.description?.includes('审查')).map((task) => task.id)

for (const id of want) {
  const task = tasks.find((entry) => entry.id === id)
  if (task === undefined) {
    console.log(`\n${id}: 不存在`)
    continue
  }
  console.log(`\n${'='.repeat(70)}`)
  console.log(`${id}  [${task.status}]  ${task.subject}`)
  const who = (snapshot.agents ?? []).find((agent) => agent.id === task.assignee)
  console.log(`负责人：${who?.name ?? task.assignee}`)
  if (task.result !== undefined && task.result !== null) {
    const text = typeof task.result === 'string' ? task.result : JSON.stringify(task.result, null, 2)
    console.log(`\n--- 结论 ---\n${text.slice(0, 4000)}`)
  }
  if (task.failure !== undefined && task.failure !== null) {
    console.log(`\n--- 失败 ---\n${JSON.stringify(task.failure).slice(0, 800)}`)
  }
  if (Array.isArray(task.evidence) && task.evidence.length > 0) {
    console.log(`\n--- 证据（${task.evidence.length} 条）---`)
    for (const item of task.evidence.slice(-6)) {
      const note = typeof item === 'string' ? item : (item.note ?? item.text ?? JSON.stringify(item))
      console.log(`  · ${String(note).slice(0, 900)}`)
    }
  }
}