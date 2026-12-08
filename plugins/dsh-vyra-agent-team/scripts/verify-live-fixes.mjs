/**
 * 真机回归：验证本轮两处修复在**运行中的窗口**里都生效。
 *
 * 1. `create-task` 会建 work（否则任务永远 pending）；
 * 2. 死卡（无 work）不再堵住同一成员的活卡（`pickTask` 跳过）。
 *
 * 用法：node scripts/verify-live-fixes.mjs [--port 59703]
 */
const args = process.argv.slice(2)
const portIndex = args.indexOf('--port')
const port = portIndex >= 0 ? args[portIndex + 1] : '59703'
const TEAM = 't_f1db549e'
const base = `http://127.0.0.1:${port}/api/agent-team/`

async function call(op, body) {
  const response = await fetch(base + op, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.json().catch(() => ({}))
}

const listed = await call('list-teams', {})
if (listed.ok !== true) {
  console.log('list-teams 失败：', JSON.stringify(listed).slice(0, 200))
  process.exit(1)
}
console.log(`窗口 :${port}  writable=${listed.value?.writable}`)

const snap = await (await fetch(`${base}snapshot/${TEAM}`)).json()
const agents = snap.agents ?? []
const tasks = snap.tasks ?? []
console.log(`团队 ${snap.team?.name}  成员 ${agents.length} 人  任务 ${tasks.length} 条`)

// ---- 现状：哪些是死卡 ----
const pending = tasks.filter((task) => task.status === 'pending')
const dead = pending.filter((task) => !task.outgoing?.workId)
const live = pending.filter((task) => task.outgoing?.workId)
console.log(`\npending：${pending.length}（其中死卡 ${dead.length}、活卡 ${live.length}）`)
for (const task of dead) console.log(`  死卡 ${task.id}  → ${task.subject?.slice(0, 24)}`)
for (const task of live) console.log(`  活卡 ${task.id}  → ${task.subject?.slice(0, 24)}  work=${task.outgoing.workId}`)

// ---- ① 建一条新任务，确认拿到 workId ----
const target = agents.find((agent) => agent.name === '审核' && agent.status !== 'removed')
  ?? agents.find((agent) => agent.status !== 'removed' && agent.isLead !== true)
console.log(`\n① create-task 给「${target?.name}」建一条探针任务…`)
const created = await call('create-task', {
  teamId: TEAM,
  subject: '探针：验证 create-task 建 work（可忽略）',
  description: '这是自动验证脚本建的探针任务，只用来确认 work 建出来了。',
  assignee: target?.id,
})
if (created.ok !== true) {
  console.log(`  ✖ 建任务失败：${JSON.stringify(created.error).slice(0, 160)}`)
  process.exit(1)
}
const probeId = created.value.taskId
const probeWork = created.value.workId
console.log(`  ✔ ${probeId}  workId=${probeWork ?? '(null!)'}`)
if (typeof probeWork !== 'string' || probeWork === '') {
  console.log('  ✖ ① 失败：create-task 没有建 work')
  process.exit(1)
}
console.log('  ✔ ① 通过：work 建出来了')

// ---- ② 等它被领走，证明死卡没堵路 ----
console.log('\n② 等 25 秒，看这条活卡能不能在被死卡挡着的情况下被领走…')
const before = await (await fetch(`${base}snapshot/${TEAM}`)).json()
for (let round = 1; round <= 5; round += 1) {
  await new Promise((resolve) => setTimeout(resolve, 5000))
  const now = await (await fetch(`${base}snapshot/${TEAM}`)).json()
  const probe = (now.tasks ?? []).find((task) => task.id === probeId)
  const working = (now.agents ?? []).filter((agent) => agent.activity === 'working').map((agent) => agent.name)
  console.log(`  ${round * 5}s  ${probeId}=${probe?.status}  在跑=${working.join(',') || '无'}`)
  if (probe?.status !== 'pending') break
}

const finalSnap = await (await fetch(`${base}snapshot/${TEAM}`)).json()
const probe = (finalSnap.tasks ?? []).find((task) => task.id === probeId)
const deadStillPending = (finalSnap.tasks ?? []).filter((task) => dead.some((item) => item.id === task.id) && task.status === 'pending')
console.log(`\n结论：`)
console.log(`  探针任务最终状态：${probe?.status}`)
console.log(`  死卡仍 pending（应该保持原样）：${deadStillPending.length} 条`)
if (probe?.status === 'pending') {
  console.log('  ✖ ② 失败：活卡仍未被领 —— 死卡可能还在堵路')
  process.exit(1)
}
console.log('  ✔ ② 通过：死卡没有堵住活卡')