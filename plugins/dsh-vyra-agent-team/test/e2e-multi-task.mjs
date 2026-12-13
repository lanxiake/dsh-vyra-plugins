/**
 * P2 并发验收（真宿主 / 真会话 / 真 HTTP op；模型是脚本化的）。
 *
 *   DSH_PROBE=1 node --test test/e2e-multi-task.mjs
 *
 * ## 它回答什么（用户 2026-12-05 的原话）
 *
 * > 那一个 BOT 已有在做三个任务时，我询问这个 BOT 任务进度如何，并且让他中止第三个任务。
 *
 * 三件事都要在**真宿主**里跑通：
 *
 *   1. 一个 Bot **同时**跑 3 条任务，3 条会话互不相同；
 *   2. 问它"手上有什么活" → 它的身份段里能列出那 3 条（带派活人）；
 *   3. 让它取消第 3 条 → 只有第 3 条变 `cancelled`，前两条仍在跑。
 *
 * ## 与 `e2e-multi-bot.mjs` 的关系
 *
 * 那一份验收"多个 Bot 并行"（每 Bot 一条活）。这一份验收"**一个 Bot** 并行多条" ——
 * 那是 P2 / M1 放开的名额，改造前不可能成立（第 2 条会被 `ownedOpenTask` 判 `busy`）。
 *
 * ## 隔离
 *
 * `DSH_HOME` 在 import 插件之前指向临时目录，绝不读写用户的 `~/.dsh`。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import { mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

/**
 * ★ 每次跑用**一个新的**沙箱目录（P2 / M6）。
 *
 * 以前是固定 `dsh-agent-team-p2`，靠启动前 `rmSync` 清。但 Windows 上账本句柄可能还没
 * 释放，删不掉时旧数据会留到下一轮 —— 表现是"时绿时红"（实测 3 次跑挂 1 次）。
 * 用 `mkdtemp` 之后，每轮都是一个空目录，与前一轮完全无关。
 */
const SANDBOX = mkdtempSync(join(os.tmpdir(), 'dsh-agent-team-p2-'))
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
const nextKey = () => `p2-${Date.now().toString(36)}-${++keySeq}`

async function op(frame, name, body) {
  const answer = await frame.rt.routes.handle(name, JSON.stringify(body), REQ)
  if (answer?.envelope !== undefined) return answer.envelope
  return { ok: true, value: JSON.parse(String(answer?.body ?? '{}')) }
}

/** 轮询到条件成立。 */
async function until(predicate, { ms = 45_000, label = 'condition' } = {}) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return Date.now() - started
    if (Date.now() - started > ms) throw new Error(`等不到「${label}」（${ms}ms）`)
    await new Promise((done) => setTimeout(done, 50))
  }
}

/**
 * 一个"按协议回话"的模型：收到派活就 `team_update` 完成，收到取消就沉默。
 *
 * 它**不**主动 `team_post`（那条由 `team_update` 的 summary 补发，见 `settleAndReply`），
 * 这样测的就是"任务状态"这条主线，不掺群消息。
 */
function scriptedWorker(host, { label }) {
  const { LlmAdapter } = host.modules['dsh-llm']
  const provider = `p2-${label}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`
  const requests = []
  class Scripted extends LlmAdapter {
    async prepareCall(providerId, model) {
      return { model: { provider: providerId, id: model, name: model }, stream: (options) => this.run(options) }
    }

    async *run(options) {
      requests.push(options)
      const messages = Array.isArray(options?.messages) ? options.messages : []
      const text = messages.map((message) => (message?.content ?? []).map((block) => block.text ?? '').join('')).join('\n')
      const task = /(k_[0-9a-f]{8})/u.exec(text)?.[1] ?? null
      const attempt = /(att_[0-9a-f]{8})/u.exec(text)?.[1] ?? null
      const already = messages.some((message) => message?.role === 'tool')
      if (task !== null && attempt !== null && !already) {
        const args = { task_id: task, attempt_id: attempt, status: 'in_progress' }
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

const created = []

test('P2 并发：一个 Bot 同时跑 3 条任务 / 问进度 / 取消第 3 条', { timeout: 180_000 }, async (t) => {
  if (PACKAGES === null) {
    t.skip('找不到装好的 DSH：' + locate.describeMissing())
    return
  }
  const host = await boot.bootHost(PACKAGES)
  const teamSync = await lib('bot/team-sync.js')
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
  created.push(host)
  try {
    // ① 建团队（启动链会自己建种子团队；这里再建一个独立团队，避免和种子撞名字）。
    await until(async () => (await rt.listTeams().catch(() => ({ teams: [] }))).teams.length > 0, { label: '启动链建团队' })
    await rt.acquire()
    const team = (await rt.listTeams()).teams[0]
    assert.ok(team !== undefined, '装配之后必须有一支团队')

    // ② 建一个 Bot，上限 4。
    const made = await op({ rt }, 'create-bot', { teamId: team.id, name: 'Worker', role: '干活' })
    assert.equal(made.ok, true, JSON.stringify(made))
    const botId = made.value.botId
    const saved = await op({ rt }, 'save-bot', { teamId: team.id, botId, maxConcurrentTasks: 4 })
    assert.equal(saved.ok, true, JSON.stringify(saved))

    const model = scriptedWorker(host, { label: 'worker' })
    const bot = await rt.readBot(botId)
    const next = { ...bot, model: { provider: model.provider, model: model.model } }
    await rt.writeBot(botId, next)
    const bridged = await teamSync.bridgeBotToTeam(rt, team.id, next)
    assert.equal(bridged.ok, true, JSON.stringify(bridged))

    const agentId = botId.startsWith('b_') ? `a_${botId.slice(2)}` : botId

    // ③ 连派 3 条任务（走真实的 team_delegate：工具层 → 调度器）。
    // 种子团队的 Lead 还没物化：先用真实路径建出它的会话（与成员物化同一条链）。
    const { materialize } = await lib('members/materialize.js')
    const leadBefore = await rt.readTeam(team.id)
    const leadMat = await materialize(rt, team.id, leadBefore.leadId)
    assert.equal(leadMat.ok, true, `Lead 物化失败：${leadMat.reason ?? ''} ${leadMat.detail ?? ''}`)
    const leadSession = leadMat.sessionId

    const { leadTools } = await lib('tools/lead.js')
    const delegate = leadTools(rt).find((def) => def.name === 'team_delegate')

    const taskIds = []
    for (let i = 1; i <= 3; i += 1) {
      const answer = await delegate.execute({ to: 'Worker', goal: `任务 ${i}` }, { agent: { id: leadSession } })
      assert.equal(answer.ok, true, `第 ${i} 条派活失败：${JSON.stringify(answer)}`)
      taskIds.push(answer.taskId)
    }

    // ④ 三条都进 in_progress（真的并行），且三条会话互不相同。
    await until(async () => {
      const snap = await op({ rt }, 'snapshot', { teamId: team.id })
      return taskIds.every((id) => snap.value.tasks.find((task) => task.id === id)?.status === 'in_progress')
    }, { label: '三条任务同时 in_progress' }).catch(async (error) => {
      const snap = await op({ rt }, 'snapshot', { teamId: team.id })
      const rows = taskIds.map((id) => {
        const task = snap.value.tasks.find((item) => item.id === id)
        return `${id}:${task?.status ?? '?'}`
      })
      throw new Error(`${error.message} :: ${JSON.stringify(rows)} works=${JSON.stringify((await (await rt.db()).listOpenWorks(team.id)).map((w) => [w.id, w.status, w.to]))}`)
    })

    const snap = await op({ rt }, 'snapshot', { teamId: team.id })
    const mine = taskIds.map((id) => snap.value.tasks.find((task) => task.id === id))
    const sessions = mine.map((task) => task.sessionId)
    assert.equal(new Set(sessions).size, 3, `★ 三条任务三条会话：${JSON.stringify(sessions)}`)
    const botRow = snap.value.bots.find((row) => row.id === botId)
    assert.equal(botRow.activeTasks, 3, '★ 面板读数是服务端给的 3')

    // ⑤ 问进度：身份段能列出这三条（含派活人）。
    const { createIdentityResolver } = await lib('bot/identity-section.js')
    const { createRegistry } = await lib('bot/registry.js')
    const registry = createRegistry()
    const { listBots } = await lib('bot/store.js')
    const { listTasks } = await lib('bot/tasks.js')
    const bots = (await listBots(DATA_ROOT)).bots
    // ★ 名册里的任务**也要**进注册表：群聊/工具派出来的任务只写 `teams/<id>.json`，
    //   不在 `tasks/` 目录里（`index.js` 的 `rosterTasks` 就是干这件事的）。
    const roster = await rt.readTeam(team.id)
    const rosterTasks = Object.values(roster.tasks ?? {}).map((task) => ({
      ...task,
      teamId: team.id,
      botId: task.assignee?.startsWith('a_') ? `b_${task.assignee.slice(2)}` : task.assignee,
    }))
    const tasks = [...(await listTasks(DATA_ROOT)).tasks, ...rosterTasks]
    registry.index({ teams: [roster], bots, tasks })
    const resolver = createIdentityResolver({
      registry: () => registry,
      bots: () => bots,
      tasks: () => tasks,
    })
    const identity = resolver(leadSession === '' ? null : sessions[0])
    assert.match(identity, /Other work you have in flight/u, `★ 身份段要列出其它任务：${identity.slice(0, 400)}`)

    // ⑥ 让这个 Bot 取消第 3 条。
    const { memberTools } = await lib('tools/member.js')
    const cancel = memberTools(rt).find((def) => def.name === 'team_cancel')
    assert.ok(cancel !== undefined, 'team_cancel 必须注册')
    const cancelled = await cancel.execute({ task_id: taskIds[2], reason: '用户要求停第 3 条' }, { agent: { id: sessions[2] } })
    assert.equal(cancelled.ok, true, JSON.stringify(cancelled))
    assert.equal(cancelled.status, 'cancelled')

    // ⑦ 只有第 3 条变 cancelled，前两条仍在跑。
    const after = await op({ rt }, 'snapshot', { teamId: team.id })
    const states = taskIds.map((id) => after.value.tasks.find((task) => task.id === id)?.status)
    assert.equal(states[2], 'cancelled', '★ 第 3 条被取消')
    assert.deepEqual(states.slice(0, 2), ['in_progress', 'in_progress'], '★ 前两条不受影响')

    void agentId
  } finally {
    for (const mounted of created.splice(0)) {
      try {
        await mounted.dispose?.()
      } catch {
        // 已卸载
      }
    }
  }
})
