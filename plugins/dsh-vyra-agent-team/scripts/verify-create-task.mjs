/**
 * 用**真实账本 + 真实名册**验证 `create-task` 现在会建 work。
 *
 * 不碰用户正在用的数据根（那个窗口持有写权）：在临时目录里复制一份名册，
 * 用真的 `openDb` 起账本，跑真路由。
 *
 * 用法：node scripts/verify-create-task.mjs
 */
import { mkdtemp, cp, mkdir, readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { openDb } from '../lib/state/db.js'
import { createRoutes, OP_NAMES } from '../lib/web-routes.js'

const real = join(homedir(), '.dsh', 'agent-team')
// ⚠️ 必须建在**系统临时目录**：写权锁（`state.lock`）按数据根判定，
//    建在真实数据根旁边会被那个正在运行的窗口挡住（读起来像是 bug，其实是保护）。
const root = await mkdtemp(join(tmpdir(), 'at-verify-'))
await mkdir(join(root, 'teams'), { recursive: true })
// 复制真实名册（只读地拿来用）。
await cp(join(real, 'teams'), join(root, 'teams'), { recursive: true })
const teamId = 't_f1db549e'
const team = JSON.parse(await readFile(join(root, 'teams', `${teamId}.json`), 'utf8'))
const member = Object.values(team.agents).find((agent) => agent.name === '架构师')

const db = await openDb(root)
// ★ 必须**真的持有写权锁**：`writeTeam` 自己会读 `state.lock` 校验，
//    光把 `rt.isHeld` 换成恒 true 挡不住它（我第一次就是这么被骗的：
//    路由那一道过去了，写盘那一道又挡住）。
const { acquire } = await import('../lib/state/lock.js')
const held = await acquire(root)
// `acquire()` 回 `{ readOnly: false }` 表示**拿到了**（不是 `{ok:true}`）。
if (held?.readOnly !== false) {
  console.log('拿不到写权锁：', JSON.stringify(held).slice(0, 200))
  process.exit(1)
}
console.log('已持有写权锁（临时目录，与用户窗口无关）')
const rt = {
  root,
  db: () => db,
  now: () => Date.now(),
  readTeam: async (id) => JSON.parse(await readFile(join(root, 'teams', `${id}.json`), 'utf8')),
  mutateTeam: async (id, fn) => {
    const { mutateTeam } = await import('../lib/state/team.js')
    return mutateTeam(root, id, fn)
  },
  listTeams: async () => {
    const { listTeams } = await import('../lib/state/team.js')
    return listTeams(root)
  },
  /**
   * 写权：`writable()` 的判据是 `held === true` → 可写（读 `web-routes.js` 那一段）。
   * 注意它的名字有点反直觉：`isHeld()` 回答的是"**本窗口**持有写权吗"，
   * 不是"被别人持有吗"。我第一版传 `true` 然后看报错以为反了，改 `false` 才发现对。
   */
  isHeld: async () => true,
  get: () => undefined,
}

const routes = createRoutes(rt)
const answer = await routes.handle(OP_NAMES.CREATE_TASK, JSON.stringify({
  teamId,
  subject: '验证：create-task 会建 work',
  description: '这条任务是探针，验证 work 真的建出来了',
  assignee: member.id,
}), { method: 'POST', headers: {}, url: '/api/agent-team/create-task' })

const envelope = answer?.envelope ?? answer
console.log('ok:', envelope.ok)
if (envelope.ok !== true) {
  console.log('error:', JSON.stringify(envelope.error).slice(0, 300))
  process.exit(1)
}
const { taskId, workId } = envelope.value
console.log('taskId:', taskId)
console.log('workId:', workId)

const after = JSON.parse(await readFile(join(root, 'teams', `${teamId}.json`), 'utf8'))
console.log('名册 outgoing:', JSON.stringify(after.tasks[taskId]?.outgoing))

const work = workId === null ? null : await db.getWork(workId)
console.log('账本 work:', work === null ? '（无）' : `${work.status} to=${work.to} kind=${work.kind}`)
const pending = workId === null ? [] : db.__inboxRows(workId)
console.log('待投递的信:', pending.length, pending.map((row) => row.kind).join(','))

// 结论
const pass = typeof workId === 'string' && workId !== ''
  && after.tasks[taskId]?.outgoing?.workId === workId
  && work?.status === 'queued'
  && pending.length > 0
console.log(pass ? '\n✔ 通过：work 建好了，调度器会认它' : '\n✖ 失败：work 没建出来或不可领')
db.close()
process.exit(pass ? 0 : 1)