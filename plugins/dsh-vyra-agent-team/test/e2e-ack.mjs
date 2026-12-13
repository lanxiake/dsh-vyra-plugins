/**
 * P2 入模确认验收（真宿主 / 真会话）：`acked_at` 真的被写上了。
 *
 *   DSH_PROBE=1 node --test --test-force-exit test/e2e-ack.mjs
 *
 * ## 它回答什么
 *
 * 投递层能证明的最强事实是 `delivered_at`：**宿主接受了这条消息**。但「模型真的读到了」
 * 只有会话日志里的 `user/message` 能证明 —— 两者之间有一个窗口（`followup` 返回之后，
 * driver 先 `kick()` 领走消息，然后才写日志）。进程死在窗口里，账上却写着"已投递"，
 * 重启对账就会误判成"不必重投"，那条活永远没人干。
 *
 * 这一份验收把整条链在真宿主里跑一遍：
 *
 *   会话日志 `user/message` → `source.idempotencyKey`
 *        → `work.delivery_key`（逐字相等）
 *        → 后缀 = `inbox.id` → `acked_at`
 *
 * 任何一环对不上，`acked_at` 就是空的，这里的断言会红。
 *
 * ## 隔离
 *
 * `DSH_HOME` 在 import 插件之前指向临时目录，绝不读写用户的 `~/.dsh`。
 */

import assert from 'node:assert/strict'
import os from 'node:os'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

const SANDBOX = mkdtempSync(join(os.tmpdir(), 'dsh-agent-team-ack-e2e-'))
const DATA_ROOT = join(SANDBOX, 'agent-team')
process.env.DSH_HOME = SANDBOX

const HERE = new URL('./', import.meta.url)
const lib = (name) => import(new URL(`../lib/${name}`, HERE).href)
const boot = await import('./probes/_tooling/host-boot.mjs')
const locate = await import('./probes/_tooling/locate-host.mjs')
const plugin = await import(new URL('../index.js', HERE).href)

const LOCATED = locate.locateHost()
const PACKAGES = LOCATED.asar ? await boot.preparePackages(LOCATED.asar) : null

const REQ = { method: 'POST', url: '/api/agent-team/op', headers: { 'content-type': 'application/json' } }
let keySeq = 0
const nextKey = () => `ack-${Date.now().toString(36)}-${++keySeq}`

async function op(frame, name, body) {
  const answer = await frame.rt.routes.handle(name, JSON.stringify(body), REQ)
  if (answer?.envelope !== undefined) return answer.envelope
  return { ok: true, value: JSON.parse(String(answer?.body ?? '{}')) }
}

/** 轮询到条件成立。 */
async function until(predicate, { ms = 45_000, label = 'condition' } = {}) {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value) return value
    if (Date.now() - started > ms) throw new Error(`等不到：${label}（${ms}ms）`)
    await new Promise((done) => setTimeout(done, 50))
  }
}

/**
 * 把「等不到」拆成可读的事实：会话在不在、日志里有什么、账本里有什么。
 * 没有它，失败信息只有"等不到"，得再跑一遍才能定位。
 */
let DIAG = null
async function diagnose(error) {
  const out = { reason: error.message }
  try {
    if (DIAG === null) return error
    const { rt, team, taskId } = DIAG
    const roster = await rt.readTeam(team.id).catch(() => null)
    const worker = Object.values(roster?.agents ?? {}).find((member) => member.name === 'Worker')
    out.workerSessionId = worker?.sessionId ?? null
    out.taskStatus = roster?.tasks?.[taskId]?.status ?? null
    out.taskSessionId = roster?.tasks?.[taskId]?.sessionId ?? null
    const sessionId = out.taskSessionId ?? out.workerSessionId
    const session = sessionId !== null ? DIAG.ctx.get('sessions')?.get?.(sessionId) : null
    out.sessionAlive = session !== undefined && session !== null
    if (session !== undefined && session !== null) {
      const events = session.snapshotEvents()
      out.eventTypes = [...new Set(events.map((event) => event.type))]
      out.userMessages = events
        .filter((event) => event.type === 'user/message')
        .map((event) => ({ kind: event.data?.source?.kind ?? null, key: event.data?.source?.idempotencyKey ?? null }))
    }
    const db = await DIAG.rt.db().catch(() => null)
    if (db !== null) {
      const works = await db.listOpenWorks(team.id).catch(() => [])
      out.works = works.map((work) => ({ id: work.id, status: work.status, to: work.to, deliveryKey: work.deliveryKey ?? null }))
    }
    console.error('[e2e-ack][diagnose]', JSON.stringify(out, null, 2))
  } catch (diagnoseError) {
    console.error('[e2e-ack][diagnose] 诊断本身失败', diagnoseError)
  }
  return new Error(`${out.reason} :: ${JSON.stringify(out)}`)
}

/**
 * 一个「按协议回话」的模型：收到派活就调 `team_update` 把任务标完成。
 *
 * 这一条很关键：只有模型**真的被唤醒并跑了一轮**，会话日志里才会有我们那条
 * `user/message`，`acked_at` 才可能写上。脚本模型让我们不依赖真 LLM 凭据。
 */
function scriptedWorker(host, { label }) {
  const { LlmAdapter } = host.modules['dsh-llm']
  const provider = `ack-${label}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`
  const requests = []
  class Scripted extends LlmAdapter {
    async prepareCall(providerId, model) {
      return { model: { provider: providerId, id: model, name: model }, stream: (options) => this.run(options) }
    }

    async *run(options) {
      requests.push(options)
      const messages = Array.isArray(options?.messages) ? options.messages : []
      const text = messages
        .map((message) => (message?.content ?? []).map((block) => block.text ?? '').join(''))
        .join('\n')
      const task = /(k_[0-9a-f]{8})/u.exec(text)?.[1] ?? null
      const attempt = /(att_[0-9a-f]{8})/u.exec(text)?.[1] ?? null
      const already = messages.some((message) => message?.role === 'tool')
      if (task !== null && attempt !== null && !already) {
        const args = { task_id: task, attempt_id: attempt, status: 'completed', summary: '做完了' }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: `u-${requests.length}`, name: 'team_update', argumentsDelta: JSON.stringify(args) }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `u-${requests.length}`, name: 'team_update', arguments: JSON.stringify(args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      yield { type: 'text-delta', index: 0, text: '收到。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  host.services.llm.registerAdapter([provider], new Scripted())
  return { provider, model: 'scripted', requests }
}

test('入模确认：派出去的消息进了会话日志 ⇒ 账本写上 acked_at', { timeout: 180_000 }, async (t) => {
  if (PACKAGES === null) {
    t.skip(`找不到装好的 DSH：${locate.describeMissing()}`)
    return
  }

  const host = await boot.bootHost(PACKAGES)
  try {
    const teamSync = await lib('bot/team-sync.js')
    const { materialize } = await lib('members/materialize.js')
    const { leadTools } = await lib('tools/lead.js')

    const ctx = host.ctx
    const services = { connection: { requestRejection: () => undefined } }
    const pluginCtx = new Proxy(ctx, {
      get(target, prop) {
        if (prop === 'get') return (name) => (name in services ? services[name] : target.get(name))
        if (prop === 'sessions') return target.get('sessions')
        const value = target[prop]
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const rt = plugin.apply(pluginCtx, { dataRoot: DATA_ROOT })

    await until(async () => (await rt.listTeams().catch(() => ({ teams: [] }))).teams.length > 0, { label: '启动链建团队' })
    await rt.acquire()
    const team = (await rt.listTeams()).teams[0]
    assert.ok(team !== undefined, '装配之后必须有一支团队')

    // ① 建一个 Bot，接脚本模型。
    const made = await op({ rt }, 'create-bot', { teamId: team.id, name: 'Worker', role: '干活' })
    assert.equal(made.ok, true, JSON.stringify(made))
    const botId = made.value.botId

    const model = scriptedWorker(host, { label: 'worker' })
    const bot = await rt.readBot(botId)
    const next = { ...bot, model: { provider: model.provider, model: model.model } }
    await rt.writeBot(botId, next)
    const bridged = await teamSync.bridgeBotToTeam(rt, team.id, next)
    assert.equal(bridged.ok, true, JSON.stringify(bridged))

    // ② 物化 Lead，用真实的 team_delegate 派一条活。
    const leadBefore = await rt.readTeam(team.id)
    const leadMat = await materialize(rt, team.id, leadBefore.leadId)
    assert.equal(leadMat.ok, true, `Lead 物化失败：${leadMat.reason ?? ''} ${leadMat.detail ?? ''}`)
    const leadSession = leadMat.sessionId

    const delegate = leadTools(rt).find((def) => def.name === 'team_delegate')
    const answer = await delegate.execute({ to: 'Worker', goal: '入模确认用例' }, { agent: { id: leadSession } })
    assert.equal(answer.ok, true, JSON.stringify(answer))
    const taskId = answer.taskId
    DIAG = { rt, team, taskId, ctx }

    // ③ 会话日志里必须真的出现带我们账键的 user/message。
    const db = await rt.db()
    assert.ok(db !== null, '账本应当开着')

    const keyed = await until(async () => {
      const roster = await rt.readTeam(team.id)
      /**
       * ★ P2 之后，**派活的落点是任务会话**（`agent-team-task-<taskId>`），不是名册上
       * 那个前台 `sessionId`。第一版读的前台会话，日志永远是空的 —— 而任务明明已经
       * `completed`。这两条路必须分开读。
       */
      const task = roster?.tasks?.[taskId]
      const sessionId = typeof task?.sessionId === 'string' && task.sessionId !== ''
        ? task.sessionId
        : null
      if (sessionId === null) return null
      const session = ctx.get('sessions')?.get?.(sessionId)
      if (session === undefined || session === null) return null
      const events = session.snapshotEvents()
      const keys = events
        .filter((event) => event.type === 'user/message')
        .map((event) => event.data?.source?.idempotencyKey)
        .filter((key) => typeof key === 'string' && key !== '')
      return keys.length > 0 ? keys : null
    }, { label: '任务会话日志里出现带账键的 user/message' }).catch(async (error) => {
      throw await diagnose(error)
    })

    // ④ 每个键都要能反查到 work —— 这正是入模确认走的那条路。
    const hits = await until(async () => {
      const found = []
      for (const key of new Set(keyed)) {
        const work = await db.workByDeliveryKey(key)
        if (work === null) continue
        found.push({ key, workId: work.id })
      }
      return found.length > 0 ? found : null
    }, { label: '账键能反查到 work' })

    // ⑤ acked_at 真的写上了，且晚于 delivered_at。
    const acked = await until(async () => {
      const rows = []
      for (const hit of hits) {
        for (const row of db.__inboxRows(hit.workId)) {
          if (row.ackedAt === null) continue
          rows.push({ workId: hit.workId, row })
        }
      }
      return rows.length > 0 ? rows : null
    }, { label: '账本里出现 acked_at' })

    for (const item of acked) {
      assert.notEqual(item.row.deliveredAt, null, `work ${item.workId} 的第 ${item.row.id} 行：acked_at 不该早于 delivered_at`)
      assert.ok(item.row.ackedAt >= item.row.deliveredAt, 'acked_at 时间戳不该小于 delivered_at')
    }

    // ⑥ 这一条活最终被结算（脚本模型按协议调了 team_update）。
    const snap = await op({ rt }, 'snapshot', { teamId: team.id })
    const row = snap.value.tasks.find((task) => task.id === taskId)
    assert.ok(row !== undefined, '任务要出现在快照里')
    assert.ok(['completed', 'in_progress'].includes(row.status), `任务状态：${row.status}`)

    console.log('[e2e-ack]', JSON.stringify({
      keyedMessages: new Set(keyed).size,
      worksFound: hits.length,
      ackedRows: acked.length,
      taskStatus: row.status,
    }))
  } finally {
    await host.dispose().catch(() => undefined)
  }
})
