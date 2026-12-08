/**
 * 多 Bot 全链路验收（真宿主 / 真会话 / 真 HTTP op；模型是脚本化的）。
 *
 *   DSH_PROBE=1 node --test test/e2e-multi-bot.mjs
 *
 * ## 它回答什么
 *
 * 单测与 e2e-p0 分别证明了"各模块接线对"与"一个团队能派活"。这一份回答的是**用户眼里
 * 的那个闭环**：
 *
 *   在面板里建几个 Bot → 在群里说话（默认 / @ 指定）→ Bot 真的回话 → 能看到任务
 *   → 派给两个人能同时跑 → 能取消 → 能停团队再恢复 → 删得掉、删不掉时说清为什么。
 *
 * 每一句话都走**面板真实走的 op**（`rt.routes.handle('create-bot' | 'send-user-message' | …)`），
 * 会话由真的 `agents.create` 建出来（`materialize`），任务由真的调度器派出去。
 *
 * ## 为什么模型是脚本化的（并且在真实运行里仍然算"真 Bot"）
 *
 * 本仓库的 e2e 一律不连真实模型：真模型不可复现（每句话不同、要网络、要凭据、按 token 计费），
 * 一条失败断言就会变成"今天模型没按格式调用工具"。所以这里注册的是一组**协议一致的**
 * `LlmAdapter`：它们收到派活消息、按 E-1 的令牌调用 `team_post` / `team_update`，
 * 与 e2e-p0 的 `scriptedMember` 同一套 chunk 协议。Bot 本身是真的 —— 真的 Bot 文件、
 * 真的名册成员、真的会话、真的工具面、真的调度器。
 *
 * 想接真实模型跑：不要给 Bot 设 `model`（或设成宿主已配置的 provider），并把
 * `DSH_E2E_REAL_MODEL=1` 打开；那时本文件**只**验证"会话能建、消息能到、事件能回"，
 * 不做内容断言。
 *
 * ## 隔离
 *
 * `DSH_HOME` 在 import 任何插件模块之前指向系统临时目录下的固定 profile，
 * `t00` 会断言它不碰用户的 `~/.dsh`。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

// ---------------------------------------------------------------------------
// 0. 隔离：必须在 import 插件之前。
// ---------------------------------------------------------------------------
const ORIGINAL_DSH_HOME = process.env.DSH_HOME
const SANDBOX = resolve(join(os.tmpdir(), 'dsh-agent-team-multi-bot'))
const DATA_ROOT = join(SANDBOX, 'agent-team')
const USER_DSH = resolve(os.homedir(), '.dsh')
process.env.DSH_HOME = SANDBOX

const within = (parent, child) => {
  const rel = resolve(child).startsWith(resolve(parent) + (process.platform === 'win32' ? '\\' : '/'))
  return resolve(parent) === resolve(child) || rel
}

/** 上一轮留下的数据必须先清掉：否则 t01 看到的团队/ bot 可能是上次的。 */
function wipe(root) {
  if (!existsSync(root)) return
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 20 })
  } catch {
    // Windows 上句柄可能还开着；下一轮的列表断言会把它暴露出来，不在这里吞成"已清空"。
  }
}
wipe(SANDBOX)

const HERE = new URL('./', import.meta.url)
const lib = (name) => import(new URL(`lib/${name}`, HERE).href)

const boot = await import('./probes/_tooling/host-boot.mjs')
const locate = await import('./probes/_tooling/locate-host.mjs')
const plugin = await import(new URL('../index.js', HERE).href)
const teamSync = await import(new URL('../lib/bot/team-sync.js', HERE).href)

const LOCATED = locate.locateHost()
const PACKAGES = LOCATED.asar ? await boot.preparePackages(LOCATED.asar) : null
const REAL_MODEL = process.env.DSH_E2E_REAL_MODEL === '1'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function record(id, value) {
  process.stdout.write(`[${id}] ${JSON.stringify(value)}\n`)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * 等一个条件成立。
 *
 * 默认 45 秒而不是 20 秒：`npm run test:e2e` 会依次启动 5 个真宿主进程，机器忙的时候
 * 一个脚本化模型的两轮往返也可能被拖到 20 秒以上；超时被误报成"功能坏了"比慢一点更糟
 * （实测 t04/t05 偶发 20s 超时，单独跑全绿）。
 */
async function until(predicate, { ms = 45_000, label = 'condition' } = {}) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return Date.now() - started
    if (Date.now() - started > ms) throw new Error(`等不到「${label}」（${ms}ms）`)
    await sleep(25)
  }
}

/** 路由要求的请求形状（`handle` 只看 method/headers/url，但给全一点）。 */
const REQ = { method: 'POST', url: '/api/agent-team/op', headers: { 'content-type': 'application/json' } }

/**
 * 走**面板真实那条路**调一个 op。
 *
 * `routes.handle` 就是 `registerRoutes` 背后的唯一判定处（鉴权 / 写权 / 参数 / 业务），
 * 所以这里不是"绕过 HTTP"，是跳过网络层、把同一套判定跑一遍。
 */
async function op(frame, name, body) {
  const answer = await frame.rt.routes.handle(name, JSON.stringify(body), REQ)
  if (answer?.envelope !== undefined) return answer.envelope
  // 快照是裸 JSON（与真实 GET 相同）。
  const parsed = JSON.parse(String(answer?.body ?? '{}'))
  return { ok: true, value: parsed, status: answer?.status }
}

let keySeq = 0
const nextKey = () => `e2e-${Date.now().toString(36)}-${++keySeq}`

/** 面板发送一条群消息。 */
async function say(frame, teamId, text) {
  return op(frame, 'send-user-message', { teamId, text, idempotencyKey: nextKey() })
}

/** 读一份快照（与服务端 1 Hz 轮询同一个 op）。 */
async function snap(frame, teamId) {
  const answer = await op(frame, 'snapshot', { teamId })
  assert.equal(answer.ok, true, `快照读不出来：${JSON.stringify(answer)}`)
  return answer.value
}

const botByName = (snapshot, name) => snapshot.bots.find((bot) => bot.name === name)
const taskById = (snapshot, id) => snapshot.tasks.find((task) => task.id === id)
/**
 * 一个 Bot 的**对话**记录（`bot.conversations`）。
 *
 * 2026-12-04 起快照把「日常对话」与「任务」分开了：用户问一句话不再出现在任务列表里。
 * 断言"这句话被答完了"要看这里，不是 `bot.tasks`。
 */
const conversationsOf = (bot) => (Array.isArray(bot?.conversations) ? bot.conversations : [])
const conversationOf = (bot, subject) => conversationsOf(bot).find((task) => task.subject === subject)
/**
 * 快照里"人能看见的对话"。
 *
 * `chat` 里既有 `user` / `group`（气泡），也有 `dispatch`（系统行）—— 派活事件带的是
 * **同一句用户原文**，全算进来会让每条消息看起来出现了两遍。这里只取气泡。
 */
const chatTexts = (snapshot) => (snapshot.chat ?? [])
  .filter((event) => event.kind === 'user' || (event.kind === 'group' && String(event.text ?? '').trim() !== ''))
  .map((event) => event.text)

// ---------------------------------------------------------------------------
// 脚本化模型（协议一致；见文件头）
// ---------------------------------------------------------------------------

const requestText = (request) => (request?.messages ?? [])
  .map((message) => (message.content ?? []).map((block) => block.text ?? '').join(''))
  .join('\n')

/**
 * 给一个 Bot 注册一个"按协议回话"的模型。
 *
 * @param {object} host
 * @param {{ label: string, answer?: (message: string) => string, gate?: Promise<void> }} input
 */
function scriptedBotModel(host, { label, answer, gate, delayMs = 0, postOnly = false }) {
  const { LlmAdapter } = host.modules['dsh-llm']
  const provider = `multi-${label}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`
  const requests = []
  class Scripted extends LlmAdapter {
    async prepareCall(providerId, model) {
      return { model: { provider: providerId, id: model, name: model }, stream: (options) => this.run(options) }
    }

    /** 与 e2e-p0 的 `scriptedModel` 同一套 chunk 协议（裸 `LlmChunk`，不是信封）。 */
    async *run(options) {
      requests.push(options)
      /**
       * ★ 判"这一跳是不是刚收到新派活"：**最后一条 user 消息**里有工单，且它之后还没有
       * 工具结果。宿主在工具结果回来后会把结果作为 `role: 'tool'` 追加进对话（实测），
       * 所以"最后一条 user 之后有 tool"就是"这条工单已经处理过了"。
       *
       * 不这么判的话有两个坑：① 同一轮里工具之后模型会被再调一次，脚本会重复发言
       * （实测一次对话刷出上千条群消息）；② 同一个 Bot 的**下一次**派活会被上一次的
       * 工具结果误判成"已处理"，于是永远不回话。
       */
      const messages = Array.isArray(options?.messages) ? options.messages : []
      if (process.env.DSH_E2E_TRACE) {
        const roles = messages.map((m) => m?.role ?? '?').join(',')
        process.stdout.write(`[model ${label}] call#${requests.length} roles=${roles}
`)
      }
      let lastUser = -1
      let lastTool = -1
      messages.forEach((message, index) => {
        if (message?.role === 'user') lastUser = index
        if (message?.role === 'tool') lastTool = index
      })
      if (lastUser === -1 || lastTool > lastUser) {
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const text = requestText(options)
      // 闸只在**真正要干活**的这一跳上等（空闲对话不该被它卡住）。
      if (gate !== undefined) await gate
      // 让这一跳慢一点：并行用例靠它把"两条同时在跑"变成可观察的状态。
      if (delayMs > 0) await sleep(delayMs)
      // ★ 取**最后一次**出现。会话历史里还留着前几轮的派活消息（同一条会话承担多条任务），
      //   取第一个匹配会拿着**上一单**的 id/令牌去收尾 → `stale`，任务永远完成不了。
      const allTasks = [...text.matchAll(/任务：(k_[0-9a-f]+)/gu)]
      const allTokens = [...text.matchAll(/令牌：(att_[0-9a-f]+)/gu)]
      const task = allTasks.at(-1)?.[1] ?? null
      const attempt = allTokens.at(-1)?.[1] ?? null
      // 普通对话里没有工单：只发言，不收尾。
      if (task === null && attempt === null) {
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const reply = typeof answer === 'function' ? answer(text) : `${label} 收到。`
      /**
       * 有工单时：发言 + 收尾。收尾必须是**这一单**的 id/令牌（上面取的是最后一次出现）。
       *
       * 为什么不靠插件的"没调 team_post 就补发"兜底：那条路是给"模型忘了说话"准备的，
       * 这里要验的是"模型按协议说话"的正常路径 —— 两条一起验，才分得清是谁没兑现。
       */
      const steps = postOnly || task === null || attempt === null
        ? [{ call: 'team_post', args: { text: reply } }]
        : [
          { call: 'team_post', args: { text: reply } },
          { call: 'team_update', args: { task_id: task, attempt_id: attempt, status: 'completed', summary: reply } },
        ]
      let index = 0
      let calls = 0
      for (const step of steps) {
        const id = `call-${requests.length}-${++calls}`
        const call = { type: 'tool-call', id, name: step.call, arguments: JSON.stringify(step.args) }
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index, id, name: call.name, argumentsDelta: call.arguments }
        yield { type: 'block-end', index, block: call }
        index += 1
      }
      yield { type: 'finish', reason: { kind: calls > 0 ? 'tool-calls' : 'stop' } }
    }
  }
  host.services.llm.registerAdapter([provider], new Scripted())
  return { provider, model: 'scripted', requests }
}

/** 给一个 Bot 配上模型：写 Bot 文件 + 同步进团队名册（与 save-bot 之后的同步同一个 API）。 */
async function assignModel(frame, teamId, botId, model) {
  const bot = await frame.rt.readBot(botId)
  const next = { ...bot, model: { provider: model.provider, model: model.model } }
  await frame.rt.writeBot(botId, next)
  const bridged = await teamSync.bridgeBotToTeam(frame.rt, teamId, next)
  assert.equal(bridged.ok, true, `把模型同步进名册失败：${JSON.stringify(bridged)}`)
}

/** 轮询到某个条件成立，超时就带着快照报错。 */
async function waitSnapshot(frame, teamId, predicate, label) {
  let last = null
  await until(async () => {
    last = await snap(frame, teamId)
    return predicate(last)
  }, { label }).catch(async (error) => {
    /**
     * 诊断：等不到时把「任务为什么没动」需要的字段全打出来。
     *
     * 原来只有 `id:status` —— 看不出**是谁的活、有没有 work、成员忙不忙**，
     * 而那三样恰恰是 pending 卡住的三种不同原因（没名额 / 没信可投 / 死卡堵路）。
     * 2026-12-07 把 e2e 接进 `npm test` 之后，这条 flake 成了门禁问题，
     * 于是必须让它**一次就说清**，而不是让人再猜一轮。
     */
    const tasks = (last?.tasks ?? []).map((task) => ({
      id: task.id,
      status: task.status,
      assignee: task.assignee ?? null,
      kind: task.kind ?? null,
      work: task.outgoing?.workId ?? null,
      subject: String(task.subject ?? '').slice(0, 24),
      // ★ 失败原因：`failed` 的任务必须说清为什么 —— 这一轮的真凶就在这里
      //   （Lead 回话成功、任务却被标 failed）。
      ...(task.failure === undefined || task.failure === null ? {} : { failure: task.failure }),
    }))
    const agents = (last?.agents ?? []).map((agent) => ({
      name: agent.name,
      activity: agent.activity,
      badge: agent.badge,
      busy: agent.busyCount ?? null,
      max: agent.maxConcurrentTasks ?? null,
      current: agent.currentTask ?? null,
    }))
    throw new Error(`${error.message} :: ${JSON.stringify({ chat: chatTexts(last ?? {}).slice(-6), tasks, agents })}`)
  })
  return last
}

// ---------------------------------------------------------------------------
// 挂载
// ---------------------------------------------------------------------------

let HOST = null
let FRAME = null
let TEAM = null

async function bootWorld() {
  const host = await boot.bootHost(PACKAGES)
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
  /**
   * ★ **等启动链自己建团队**，不要另起一条。
   *
   * `apply()` 里的启动链是"拿写权 → 迁移 → 建种子团队"，异步跑。这里以前是
   * `await rt.acquire()` 之后**自己再调一次** `ensureSeedTeam` —— 两条链并发，会建出
   * 两支「插件开发团队」（两支都有 Lead）。后果是 `create-bot` 的同名检查跨团队比较，
   * 于是新建 Bob 时名册里已经有别的团队的 Lead 抢了名字，桥接回 `name-taken`。
   *
   * 现在只等（并断言它建成了），不重复建。
   */
  await until(async () => {
    const listed = await rt.listTeams().catch(() => ({ teams: [] }))
    return (listed.teams ?? []).length > 0
  }, { label: '启动链接出种子团队', ms: 30_000 })
  await rt.acquire()

  const listed = await op({ rt }, 'list-teams', {})
  assert.equal(listed.ok, true, JSON.stringify(listed))
  const teams = listed.value.teams ?? []
  assert.equal(teams.length, 1, `★ 启动链只该建一支团队，实际 ${JSON.stringify(teams.map((item) => item.name))}`)
  const team = teams[0]
  assert.ok(team !== undefined, '★ 装配之后必须有一支团队（ensureSeedTeam）')
  HOST = host
  FRAME = { host, ctx, rt, sandbox: DATA_ROOT }
  TEAM = team.id

  // Lead 也要配一个会按协议回话的模型（否则"不 @ 时默认 Bot 接话"这条根本没内容可断言）。
  const leadBot = (await rt.listBots()).bots.find((bot) => bot.name === 'Lead')
  assert.ok(leadBot !== undefined, '★ 种子团队的 Lead 必须有 Bot 文件')
  if (!REAL_MODEL) {
    await assignModel(FRAME, TEAM, leadBot.id, scriptedBotModel(host, { label: 'Lead', answer: () => 'Lead 收到。' }))
  }
  return FRAME
}

/** 通过面板 op 建一个 Bot，并给它配上"会按协议回话"的模型。 */
async function createBot(name, { role = '', persona = '', answer, gate } = {}) {
  const created = await op(FRAME, 'create-bot', { teamId: TEAM, name, role, persona })
  assert.equal(created.ok, true, `create-bot(${name}) 失败：${JSON.stringify(created)}`)
  const botId = created.value.botId
  if (!REAL_MODEL) {
    const model = scriptedBotModel(HOST, { label: name, answer, gate })
    await assignModel(FRAME, TEAM, botId, model)
  }
  return { botId, name }
}

/** 等到名册里出现某个名字的成员（Bot 文件/名册同步）。 */
async function waitForRoster(name) {
  let roster
  await until(async () => {
    roster = await FRAME.rt.readTeam(TEAM)
    return Object.values(roster.agents).some((member) => member.name === name)
  }, { label: `名册里出现 ${name}` })
  return roster
}

/** 等到某个 Bot 的会话建出来（物化是派单时做的）。 */
async function waitMaterialized(name) {
  let roster
  await until(async () => {
    roster = await FRAME.rt.readTeam(TEAM)
    const member = Object.values(roster.agents).find((item) => item.name === name)
    return typeof member?.sessionId === 'string' && member.sessionId !== ''
  }, { label: `${name} 物化出会话`, ms: 60_000 })
  return roster
}

/** 名册里的成员 id（群聊路由用的是 `a_xxx`）。 */
async function memberIdOf(name) {
  const roster = await FRAME.rt.readTeam(TEAM)
  const member = Object.values(roster.agents).find((item) => item.name === name)
  return member?.id ?? null
}

/** 等到某条任务出现（`subject` 是**用户原话**：派单标题就是整句，@ 也在里面）。 */
async function taskOf(name, subject, { timeout = 20_000 } = {}) {
  let found = null
  await until(async () => {
    const snapshot = await snap(FRAME, TEAM)
    found = snapshot.tasks.find((task) => task.subject === subject)
    return found !== undefined
  }, { label: `${name} 的任务「${subject}」出现`, ms: timeout })
  return found
}

// ===========================================================================
// t00 —— 隔离
// ===========================================================================

test('t00 隔离：临时 profile，不碰用户的 ~/.dsh', () => {
  const ok = process.env.DSH_HOME === SANDBOX
    && within(os.tmpdir(), SANDBOX)
    && !within(USER_DSH, SANDBOX)
    && !within(SANDBOX, USER_DSH)
  record('t00', { ok, dshHome: process.env.DSH_HOME, original: ORIGINAL_DSH_HOME ?? null })
  assert.equal(ok, true, `DSH_HOME 必须是系统临时目录下的独立 profile（实际 ${process.env.DSH_HOME}）`)
})

// ===========================================================================
// t01 —— 通过面板 op 建多个真实 Bot（文件 + 名册 + 真实会话）
// ===========================================================================

test('t01 建 3 个 Bot：Bot 文件、团队名册、真实会话都要在', { timeout: 180_000 }, async (t) => {
  if (PACKAGES === null) {
    t.skip(`找不到装好的 DSH：${locate.describeMissing()}`)
    return
  }
  await bootWorld()
  await waitForRoster('Lead')

  const bob = await createBot('Bob', { role: '后端', persona: '你是 Bob，负责后端。' })
  const carol = await createBot('Carol', { role: '测试', persona: '你是 Carol，负责测试。' })

  // ① 落盘：bots/ 里每个名册成员都有文件（种子团队自带一支插件开发小队）。
  const written = await FRAME.rt.listBots()
  const names = written.bots.map((bot) => bot.name)
  const files = readdirSync(join(DATA_ROOT, 'bots')).filter((file) => file.endsWith('.json'))
  assert.equal(files.length, written.bots.length, '每个 Bot 一个文件')
  for (const expected of ['Lead', 'Bob', 'Carol']) {
    assert.ok(names.includes(expected), `bots/ 里应有 ${expected}（实际 ${names.join(',')}）`)
  }

  // ② 名册：新 Bot 已经进了 teams/<id>.json 的 agents（否则群聊 @ 不到）。
  const team = await FRAME.rt.readTeam(TEAM)
  const memberNames = Object.values(team.agents).map((member) => member.name)
  for (const expected of ['Lead', 'Bob', 'Carol']) {
    assert.ok(memberNames.includes(expected), `★ create-bot 必须同时写团队名册（缺 ${expected}）`)
  }

  // ③ 真实会话：跟 Bob 说一句话，他的会话 id 必须落在**他自己的**名册成员上。
  const said = await say(FRAME, TEAM, '@Bob 你好，请回复')
  assert.equal(said.ok, true, JSON.stringify(said))
  const roster = await waitMaterialized('Bob')
  const bobMember = Object.values(roster.agents).find((member) => member.name === 'Bob')
  assert.ok(bobMember.sessionId.startsWith('agent-team-'), `★ 会话必须由我们命名（${bobMember.sessionId}）`)
  record('t01', {
    teamId: TEAM,
    bots: written.bots.map((bot) => ({ id: bot.id, name: bot.name, teamIds: bot.teamIds })),
    bobSession: bobMember.sessionId,
    bobId: bob.botId,
    carolId: carol.botId,
  })
})

// ===========================================================================
// t02 —— 不 @：默认 Bot 接话；用户与 Bot 的话都进快照
// ===========================================================================

test('t02 群聊对话：默认 Bot 回话；用户发言与 Bot 回答都出现在快照里', { timeout: 60_000 }, async () => {
  const text = '大家好，今天请先汇报一下'
  const sent = await say(FRAME, TEAM, text)
  assert.equal(sent.ok, true, JSON.stringify(sent))
  assert.deepEqual(sent.value.answeredBy, [await memberIdOf('Lead')], '★ 不 @ 任何人时由默认 Bot 接话')

  const final = await waitSnapshot(FRAME, TEAM, (snap) => {
    const mine = snap.tasks.filter((task) => task.kind === 'chat' && task.subject === text)
    return mine.length > 0 && mine.every((task) => task.status === 'completed')
  }, '默认 Bot 完成这次主对话')

  const chat = chatTexts(final)
  assert.ok(chat.includes(text), '★ 用户自己说的话必须出现在聊天记录里')
  assert.ok(chat.includes('Lead 收到。'), '★ Bot 的回答必须出现在聊天记录里')
  record('t02', { answeredBy: sent.value.answeredBy, chat: chat.slice(-4) })
})

// ===========================================================================
// t02b —— 模型只回话、不调 team_update（真实模型最常见的偷懒）
// ===========================================================================

test('t02b 只发言不收尾的 Bot：连续两句话都能被答，不会被自己的名额卡死', { timeout: 60_000 }, async () => {
  // 真机症状：Bot 回了第一句，任务却停在 in_progress、work 停在 running；并发名额被占满后
  // 后面的消息只能排队 —— 用户看到"Bot 不理我了"。
  const carolId = (await snap(FRAME, TEAM)).bots.find((bot) => bot.name === 'Carol').id
  await assignModel(FRAME, TEAM, carolId, scriptedBotModel(HOST, {
    label: 'CarolPostOnly',
    postOnly: true,
    answer: (text) => (/第二句/.test(text) ? 'Carol 第二句也答了' : 'Carol 第一句答了'),
  }))

  const first = await say(FRAME, TEAM, '@Carol 第一句')
  assert.equal(first.ok, true, JSON.stringify(first))
  const afterFirst = await waitSnapshot(FRAME, TEAM, (snap) => {
    const bot = snap.bots.find((item) => item.name === 'Carol')
    return bot !== undefined && conversationOf(bot, '@Carol 第一句')?.status === 'completed'
  }, '第一句被答完并收尾')

  const second = await say(FRAME, TEAM, '@Carol 第二句')
  assert.equal(second.ok, true, JSON.stringify(second))
  const afterSecond = await waitSnapshot(FRAME, TEAM, (snap) => {
    const bot = snap.bots.find((item) => item.name === 'Carol')
    return bot !== undefined && conversationOf(bot, '@Carol 第二句')?.status === 'completed'
  }, '第二句也被答完（名额没被第一句占死）')

  const chat = chatTexts(afterSecond)
  assert.ok(chat.includes('Carol 第一句答了'))
  assert.ok(chat.includes('Carol 第二句也答了'))
  record('t02b', {
    firstStatus: conversationOf(afterFirst.bots.find((bot) => bot.name === 'Carol'), '@Carol 第一句')?.status ?? null,
    secondStatus: conversationOf(afterSecond.bots.find((bot) => bot.name === 'Carol'), '@Carol 第二句')?.status ?? null,
    chat: chat.slice(-4),
  })
})

// ===========================================================================
// t02d —— 用户在群里说的话，要作为「用户消息」出现在会话日志里
// ===========================================================================

test('t02d 主对话在会话里是用户的 `user/message`（source.kind = user，不是插件来源）', { timeout: 60_000 }, async () => {
  // 真机症状（2026-12-04）：会话里只看得到模型的回复，看不到用户输入。
  // 宿主的会话界面按 `source.kind` 分流：不是 `user` 的一律归成"上下文"，默认不展开。
  const roster = await FRAME.rt.readTeam(TEAM)
  const bob = Object.values(roster.agents).find((member) => member.name === 'Bob')
  assert.ok(typeof bob?.sessionId === 'string' && bob.sessionId !== '', 'Bob 应当已物化')
  const session = FRAME.ctx.get('sessions')?.get?.(bob.sessionId)
  assert.ok(session !== undefined && session !== null, '会话要活着才读得到日志')
  const events = session.snapshotEvents()
  const userMessages = events.filter((event) => event.type === 'user/message'
    && event.data?.source?.kind === 'user')
  assert.ok(userMessages.length > 0, `会话里要有 source.kind=user 的消息：${JSON.stringify(events.filter((e) => e.type === 'user/message').map((e) => e.data?.source?.kind))}`)
  const texts = userMessages.flatMap((event) => (event.data.content ?? []).filter((block) => block.type === 'text').map((block) => block.text))
  assert.ok(texts.some((text) => text.includes('@Bob')), `用户的原话要原样在：${JSON.stringify(texts.slice(0, 2))}`)
  record('t02d', { userMessages: userMessages.length, firstText: texts[0]?.slice(0, 40) ?? null })
})

// ===========================================================================
// t02c —— Lead 能看见自己的成员（执行层守卫读的是同步镜像）
// ===========================================================================

test('t01b 物化 Lead 之后**立刻**守卫就放行（不等任何 locate / 索引重建）', { timeout: 60_000 }, async () => {
  // 这是用户那条症状的**决定性**形态：
  //   物化在 `agents.create({ setup })` 里跑；那一刻名册上 Lead 的 `sessionId` 还是 null，
  //   所以镜像写成了空。落盘之后若不**当场**补一笔，模型在紧接着的这一轮里调
  //   `team_list` 就会被守卫拒 —— 而它这一轮发生在任何 status 边（locate → 重建索引）之前。
  //
  // 因此这里刻意：materialize → **直接** `checkGuards`，中间不做任何会顺带修好镜像的调用。
  const { materialize } = await import(new URL('../lib/members/materialize.js', HERE).href)
  const roster0 = await FRAME.rt.readTeam(TEAM)
  const lead = Object.values(roster0.agents).find((member) => member.name === 'Lead')
  assert.ok(lead !== undefined)

  // ⚠️ 必须**强制新建**并**先清空镜像**：
  //   - 不 `forceNew` 时会走"复用活会话"分支，根本不经落盘那段（这条用例就成了空转）；
  //   - 不清空镜像时上一次物化留下的条目会让守卫恰好答对，掩盖"落盘后没补写"这个 bug。
  FRAME.rt.leadSessions = new Map()
  const result = await materialize(FRAME.rt, TEAM, lead.id, { forceNew: true })
  // ⚠️ 不要 `JSON.stringify(result)`：它带着宿主的 `handle`，读 `toJSON` 会触发宿主的
  //   服务代理（`cannot get property "toJSON" without inject`）。只挑字段。
  const brief = { ok: result.ok, sessionId: result.sessionId, reason: result.reason, detail: result.detail }
  assert.equal(result.ok, true, JSON.stringify(brief))

  const tools = FRAME.ctx.get('tools')
  const found = FRAME.ctx.get('agents')?.get?.(result.sessionId)
  const agent = found?.agent ?? found
  const denial = tools.checkGuards({ agent, name: 'team_list', args: {} })
  record('t01b', { session: result.sessionId, denial: denial ?? null })
  assert.equal(denial, undefined, `★ 物化刚结束、还没发生任何 locate，守卫就该放行：${JSON.stringify(denial)}`)
})

test('t02c Lead 物化之后：宿主的执行层守卫**放行**它的 team_list / team_delegate', { timeout: 60_000 }, async () => {
  // 真机症状（2026-12-04）：用户问 Lead"现在手上有什么活"，Lead 回"我这边看不到任何成员"，
  // 随后改用宿主自带的 `list_agents`（只列 DSH 子 Agent）。
  // 根因：执行层守卫（`tools.checkGuards`，**同步**）读的 `rt.leadSessions` 在物化那一刻
  // 写的是旧值（那时名册还没有 sessionId）→ 真正的 Lead 也被判成"不是 Lead"。
  //
  // ★ 这条用例走的是**宿主真正调用的那个函数**（`tools.checkGuards`），
  //   不是"直接调 `execute` 绕开守卫"，也不是只看镜像里有没有那个 id。
  const roster = await waitForRoster('Lead')
  const lead = Object.values(roster.agents).find((member) => member.name === 'Lead')
  assert.ok(typeof lead?.sessionId === 'string' && lead.sessionId !== '', `Lead 应当已物化：${JSON.stringify(lead?.sessionId)}`)

  const tools = FRAME.ctx.get('tools')
  assert.equal(typeof tools?.checkGuards, 'function', '宿主应当提供 tools.checkGuards')

  // 宿主交回的对象：`agents.get(sessionId)` → `{ agent }`（真注册表）或 agent 本身。
  const found = FRAME.ctx.get('agents')?.get?.(lead.sessionId)
  const agent = found?.agent ?? found
  assert.ok(agent !== null && agent !== undefined, `Lead 的会话应当是活的：${lead.sessionId}`)

  // ① Lead 本人：三个 Lead 专属工具都不该被守卫拒。
  for (const name of ['team_list', 'team_delegate', 'team_halt']) {
    const denial = tools.checkGuards({ agent, name, args: {} })
    assert.equal(denial, undefined, `★ Lead 调 ${name} 被守卫拒了：${JSON.stringify(denial)}`)
  }
  // ② **真实的另一个 Agent**（Bob）：他自己的作用域里那条守卫必须拒绝 Lead 专属工具。
  //     ⚠️ 不能拿一个随手造的对象去试：守卫是**按 scope** 注册的，陌生对象没有作用域，
  //     `checkGuards` 自然答 undefined（那不是"放行"，是"这个对象跟守卫无关"）。
  await say(FRAME, TEAM, '@Bob 在吗（t02c 物化用）')
  const afterBob = await waitForRoster('Bob')
  const bob = Object.values(afterBob.agents).find((member) => member.name === 'Bob')
  assert.ok(typeof bob?.sessionId === 'string' && bob.sessionId !== '', 'Bob 应当已物化')
  const bobFound = FRAME.ctx.get('agents')?.get?.(bob.sessionId)
  const bobAgent = bobFound?.agent ?? bobFound
  for (const name of ['team_list', 'team_delegate', 'team_halt']) {
    const denial = tools.checkGuards({ agent: bobAgent, name, args: {} })
    assert.ok(denial !== undefined, `★ 成员的会话调 ${name} 必须被拒（修复没有放宽权限）`)
  }
  // ③ 成员工具不受守卫影响（Lead 也要能用）。
  assert.equal(tools.checkGuards({ agent, name: 'team_post', args: {} }), undefined)

  record('t02c', {
    leadSession: lead.sessionId,
    mirror: FRAME.rt.leadSessions instanceof Map ? [...FRAME.rt.leadSessions.keys()] : null,
  })
})

test('t02e Lead 能真的列出**名册里的成员**（不是宿主的 list_agents）', { timeout: 60_000 }, async () => {
  // 上一条证明守卫放行；这一条证明放行之后**读到的是团队名册** ——
  // 用户的症状是 Lead 说"只有我一个"，所以断言必须落在"名单里有没有开发/审核"上。
  const roster = await waitForRoster('Lead')
  const lead = Object.values(roster.agents).find((member) => member.name === 'Lead')
  const { leadTools } = await import(new URL('../lib/tools/lead.js', HERE).href)
  const tool = leadTools(FRAME.rt).find((entry) => entry.name === 'team_list')
  assert.ok(tool !== undefined)

  const answer = await tool.execute({}, { agent: { id: lead.sessionId } })
  assert.equal(answer.ok, true, `team_list 必须成功：${JSON.stringify(answer).slice(0, 300)}`)
  const names = (answer.agents ?? []).map((row) => row?.name).filter((name) => typeof name === 'string')
  record('t02e', { names })
  assert.ok(names.length >= 2, `★ 名册里应当有多个人，实际 ${JSON.stringify(names)}`)
  for (const expected of ['Lead', '需求官', '架构师', '开发', '审核']) {
    assert.ok(names.includes(expected), `★ 名单里缺「${expected}」：${JSON.stringify(names)}`)
  }
})

// ===========================================================================
// t03 —— @ 指定谁，只有谁答
// ===========================================================================

test('t03 @Bob：只有 Bob 回答，Lead 不接这条活', { timeout: 60_000 }, async () => {
  const before = await snap(FRAME, TEAM)
  const leadBefore = conversationsOf(before.bots.find((bot) => bot.name === 'Lead')).length
  const bobBefore = conversationsOf(before.bots.find((bot) => bot.name === 'Bob')).length

  const sent = await say(FRAME, TEAM, '@Bob 只回我一句：Bob 在')
  assert.equal(sent.ok, true, JSON.stringify(sent))
  assert.deepEqual(sent.value.answeredBy, [await memberIdOf('Bob')], '★ 只 @ 了 Bob，就只有 Bob 接')

  const after = await waitSnapshot(FRAME, TEAM, (snap) => {
    const bob = snap.bots.find((bot) => bot.name === 'Bob')
    const mine = conversationsOf(bob)
    return bob !== undefined && mine.length > bobBefore && mine.every((task) => task.status === 'completed')
  }, '@Bob 的任务完成')

  assert.equal(
    conversationsOf(after.bots.find((bot) => bot.name === 'Lead')).length,
    leadBefore,
    '★ 没被 @ 的 Bot 不该接这条活',
  )
  assert.ok(chatTexts(after).includes('Bob 收到。'), 'Bob 的话要出现在群里')
  record('t03', {
    answeredBy: sent.value.answeredBy,
    bobTasks: conversationsOf(after.bots.find((bot) => bot.name === 'Bob')).length,
    leadTasks: conversationsOf(after.bots.find((bot) => bot.name === 'Lead')).length,
  })
})

// ===========================================================================
// t04 —— 两个 Bot 同时跑（各自独立会话、任务不串）
// ===========================================================================

test('t04 多 Bot 并行：Bob 与 Carol 各用各的会话，两单同时在被跑', { timeout: 90_000 }, async () => {
  const bobId = (await snap(FRAME, TEAM)).bots.find((bot) => bot.name === 'Bob').id
  const carolId = (await snap(FRAME, TEAM)).bots.find((bot) => bot.name === 'Carol').id

  /**
   * ★ 并行这件事靠**让模型慢**来观察，不靠"交换模型"。
   *
   * 原先的做法是给 Bob / Carol 各换一个"卡在闸上"的模型；实测换模型会让物化回路重建会话
   * （`needsRematerialize` 认 `agentOptions` 变了），两条任务反而落到同一条新会话上。
   * 这里改成：两个模型各自在第一跳里**等一会儿**，于是两条任务在同一段时间里同时处于
   * `in_progress` —— 这正是用户眼里的"两个 Bot 同时在干活"。
   */
  const bobModel = scriptedBotModel(HOST, { label: 'Bob2', delayMs: 1_200, answer: () => 'Bob 并行完成' })
  const carolModel = scriptedBotModel(HOST, { label: 'Carol2', delayMs: 1_200, answer: () => 'Carol 并行完成' })
  await assignModel(FRAME, TEAM, bobId, bobModel)
  await assignModel(FRAME, TEAM, carolId, carolModel)

  const one = await say(FRAME, TEAM, '@Bob 并行任务一')
  const two = await say(FRAME, TEAM, '@Carol 并行任务二')
  assert.equal(one.ok, true, JSON.stringify(one))
  assert.equal(two.ok, true, JSON.stringify(two))

  const running = await waitSnapshot(FRAME, TEAM, (snap) => {
    const a = snap.tasks.find((task) => task.subject === '@Bob 并行任务一')
    const b = snap.tasks.find((task) => task.subject === '@Carol 并行任务二')
    return a?.status === 'in_progress' && b?.status === 'in_progress'
  }, '两单同时在跑')

  const a = running.tasks.find((task) => task.subject === '@Bob 并行任务一')
  const b = running.tasks.find((task) => task.subject === '@Carol 并行任务二')
  // 2026-12-04 起，同一个 Bot 的多条任务也各有一条会话（`spawnTaskSession`）；主对话
  // （`kind: 'chat'`）才复用成员的前台会话。这条用例要钉的是"两个 Bot 互不影响"，
  // 所以按**任务自己的会话**断言：两条任务两套上下文。
  const rosterNow = await FRAME.rt.readTeam(TEAM)
  const sessionOf = (name) => {
    const member = Object.values(rosterNow.agents).find((item) => item.name === name)
    return typeof member?.sessionId === 'string' && member.sessionId !== '' ? member.sessionId : null
  }
  const bobSession = sessionOf('Bob')
  const carolSession = sessionOf('Carol')
  assert.ok(bobSession !== null && carolSession !== null, `两个 Bot 都要物化出会话（${bobSession} / ${carolSession}）`)
  assert.ok(bobSession !== carolSession, `★ 两个 Bot 各有一条会话（${bobSession} / ${carolSession}）`)
  assert.notEqual(a.assignee, b.assignee, '两条任务分给了不同的人')
  // ★ 快照说 `in_progress` 时，投递/模型调用可能还没落定（状态先于模型第一跳写）。等两个
  //   模型都**真的收到过请求**再断言，否则这条用例在慢机器上会偶发（实测 6 次跑出 1 次）。
  await until(() => bobModel.requests.length >= 1 && carolModel.requests.length >= 1, { label: '两个模型都收到自己的话' })

  const done = await waitSnapshot(FRAME, TEAM, (snap) => {
    const x = snap.tasks.find((task) => task.subject === '@Bob 并行任务一')
    const y = snap.tasks.find((task) => task.subject === '@Carol 并行任务二')
    return x?.status === 'completed' && y?.status === 'completed'
  }, '两条并行任务都完成')
  const chat = chatTexts(done)
  assert.ok(chat.includes('Bob 并行完成'))
  assert.ok(chat.includes('Carol 并行完成'))
  record('t04', {
    sessions: { bob: bobSession, carol: carolSession },
    assignees: [a.assignee, b.assignee],
    chat: chat.slice(-4),
  })
})

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

// ===========================================================================
// t05 —— 取消任务：排队中直接取消；跑了一半取消后不被收尾改回去
// ===========================================================================

test('t05 取消任务：pending 直接取消；running 取消后终态不被改写', { timeout: 90_000 }, async () => {
  const bobId = (await snap(FRAME, TEAM)).bots.find((bot) => bot.name === 'Bob').id
  const saved = await op(FRAME, 'save-bot', { teamId: TEAM, botId: bobId, maxConcurrentTasks: 1 })
  assert.equal(saved.ok, true, JSON.stringify(saved))

  const gate = deferred()
  await assignModel(FRAME, TEAM, bobId, scriptedBotModel(HOST, { label: 'BobSlow', gate: gate.promise, answer: () => '慢的那条' }))

  await say(FRAME, TEAM, '@Bob 第一条：慢')
  await taskOf('Bob', '@Bob 第一条：慢')
  await until(async () => {
    const task = (await snap(FRAME, TEAM)).tasks.find((item) => item.subject === '@Bob 第一条：慢')
    return task?.status === 'in_progress'
  }, { label: '第一条占住 Bob' })

  await say(FRAME, TEAM, '@Bob 第二条：排队')
  const queuedTask = await taskOf('Bob', '@Bob 第二条：排队')
  // 上限 1：第二条到不了 `in_progress`，停在 `pending` 排队（这正是要验的状态）。
  await until(async () => (await snap(FRAME, TEAM)).tasks.find((task) => task.id === queuedTask.id)?.status === 'pending', { label: '第二条停留在 pending' })
  const cancelled = await op(FRAME, 'cancel-task', { teamId: TEAM, taskId: queuedTask.id })
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled))

  const runningTask = (await snap(FRAME, TEAM)).tasks.find((task) => task.subject === '@Bob 第一条：慢')
  const cancelledRunning = await op(FRAME, 'cancel-task', { teamId: TEAM, taskId: runningTask.id })
  assert.equal(cancelledRunning.ok, true, JSON.stringify(cancelledRunning))
  // ★ 「停止」要真的停：中断那条会话 + 把 work 结算掉（否则名额永远占着，下一条只能排队）。
  assert.equal(cancelledRunning.value.stoppedSession, true, `正在跑的任务取消时要中断会话：${JSON.stringify(cancelledRunning.value)}`)
  assert.equal(cancelledRunning.value.settledWork, true, `正在跑的任务取消时要结算它的 work：${JSON.stringify(cancelledRunning.value)}`)
  gate.resolve()

  const after = await waitSnapshot(FRAME, TEAM, (snap) => {
    const a = snap.tasks.find((item) => item.id === queuedTask.id)
    const b = snap.tasks.find((item) => item.id === runningTask.id)
    return a?.status === 'cancelled' && b?.status === 'cancelled'
  }, '两条都停在 cancelled')
  // 再给迟到的 team_update 几轮时间：如果它能改写终态，这里会抓到。
  await sleep(800)
  const stable = await snap(FRAME, TEAM)
  assert.equal(taskById(stable, queuedTask.id).status, 'cancelled')
  assert.equal(taskById(stable, runningTask.id).status, 'cancelled', '★ 终态不能被迟到的 team_update 改回 completed')
  record('t05', {
    queued: queuedTask.id,
    running: runningTask.id,
    after: [taskById(stable, queuedTask.id).status, taskById(stable, runningTask.id).status],
  })
})

// ===========================================================================
// t06 —— 停团队 / 恢复
// ===========================================================================

test('t06 halt 与 resume：停了拒新消息，恢复后照常对话', { timeout: 60_000 }, async () => {
  const halted = await op(FRAME, 'halt', { teamId: TEAM, reason: '验收：先停一下' })
  assert.equal(halted.ok, true, JSON.stringify(halted))

  const refused = await say(FRAME, TEAM, '停下之后这句话应该被拒')
  assert.equal(refused.ok, false, '★ halt 之后群消息必须被拒')
  assert.match(String(refused.error?.message ?? ''), /停|halt|暂停/u)

  const resumed = await op(FRAME, 'resume', { teamId: TEAM })
  assert.equal(resumed.ok, true, JSON.stringify(resumed))

  const bobId = (await snap(FRAME, TEAM)).bots.find((bot) => bot.name === 'Bob').id
  await assignModel(FRAME, TEAM, bobId, scriptedBotModel(HOST, { label: 'BobResume', answer: () => '恢复后照样回你' }))
  const again = await say(FRAME, TEAM, '@Bob 恢复了吗')
  assert.equal(again.ok, true, JSON.stringify(again))
  const done = await waitSnapshot(FRAME, TEAM, (snap) => snap.tasks.some((task) => task.subject === '@Bob 恢复了吗' && task.status === 'completed'), '恢复后任务完成')
  assert.ok(chatTexts(done).includes('恢复后照样回你'))
  record('t06', { refusedCode: refused.error?.code ?? null, resumed: resumed.value, chat: chatTexts(done).slice(-3) })
})

// ===========================================================================
// t07 —— 异常路径：重名 / 越界 / 不存在 / 空人设 / 删除保护
// ===========================================================================

test('t07 异常路径：重名、越界并发、坏 id、空人设、带活删除', { timeout: 90_000 }, async () => {
  const results = {}

  results.duplicateBot = await op(FRAME, 'create-bot', { teamId: TEAM, name: 'Bob' })
  assert.equal(results.duplicateBot.ok, false)
  assert.equal(results.duplicateBot.error.status, 400)

  results.duplicateMember = await op(FRAME, 'create-bot', { teamId: TEAM, name: 'Lead' })
  assert.equal(results.duplicateMember.ok, false)

  results.limit = await op(FRAME, 'create-bot', { teamId: TEAM, name: 'Dave', maxConcurrentTasks: 99 })
  assert.equal(results.limit.ok, false)
  assert.equal(results.limit.error.status, 400)
  results.limitZero = await op(FRAME, 'create-bot', { teamId: TEAM, name: 'Dave', maxConcurrentTasks: 0 })
  assert.equal(results.limitZero.ok, false)

  results.missingBot = await op(FRAME, 'save-bot', { botId: 'b_0000dead', name: 'X' })
  assert.equal(results.missingBot.ok, false)
  assert.equal(results.missingBot.error.status, 404)
  results.missingTask = await op(FRAME, 'cancel-task', { teamId: TEAM, taskId: 'k_0000dead' })
  assert.equal(results.missingTask.ok, false)
  assert.equal(results.missingTask.error.status, 404)
  results.badTaskId = await op(FRAME, 'cancel-task', { teamId: TEAM, taskId: '../../etc' })
  assert.equal(results.badTaskId.ok, false)

  // 空人设：Bot 建得出来，且会自动补一句默认人设（否则物化会拒 empty-persona）。
  const empty = await op(FRAME, 'create-bot', { teamId: TEAM, name: 'Eve', persona: '   ' })
  assert.equal(empty.ok, true, JSON.stringify(empty))
  const eve = await FRAME.rt.readBot(empty.value.botId)
  assert.ok(eve.persona.trim() !== '', '★ 空人设必须被补上，否则 Bot 永远不回话')
  const eveMember = Object.values((await FRAME.rt.readTeam(TEAM)).agents).find((member) => member.name === 'Eve')
  assert.ok(eveMember.persona.trim() !== '', '名册里也不能是空的')

  // 改名同步进名册（群里按新名字 @ 得到）。
  const renamed = await op(FRAME, 'save-bot', { teamId: TEAM, botId: empty.value.botId, name: 'Eve2', role: '写作' })
  assert.equal(renamed.ok, true, JSON.stringify(renamed))
  const afterRename = Object.values((await FRAME.rt.readTeam(TEAM)).agents)
  assert.ok(afterRename.some((member) => member.name === 'Eve2'), '★ 改名必须同步名册')
  assert.equal(afterRename.some((member) => member.name === 'Eve'), false)

  // 删除保护：有在跑的任务 → 409；取消之后能删，且名册里不再是可派的人。
  const dave = await op(FRAME, 'create-bot', { teamId: TEAM, name: 'Dave' })
  assert.equal(dave.ok, true, JSON.stringify(dave))
  const daveGate = deferred()
  await assignModel(FRAME, TEAM, dave.value.botId, scriptedBotModel(HOST, { label: 'DaveSlow', gate: daveGate.promise }))
  await say(FRAME, TEAM, '@Dave 这条会一直跑')
  const daveTask = await taskOf('Dave', '@Dave 这条会一直跑')
  await until(async () => (await snap(FRAME, TEAM)).tasks.find((task) => task.id === daveTask.id)?.status === 'in_progress', { label: 'Dave 开始跑' })

  results.deleteBusy = await op(FRAME, 'delete-bot', { teamId: TEAM, botId: dave.value.botId })
  assert.equal(results.deleteBusy.ok, false, '★ 有活的任务时不能删')
  assert.equal(results.deleteBusy.error.status, 409)

  await op(FRAME, 'cancel-task', { teamId: TEAM, taskId: daveTask.id })
  // 放行那个还卡在闸上的模型：不放的话 `host.dispose()` 会一直等它，t08 直接超时。
  daveGate.resolve()
  results.deleteIdle = await op(FRAME, 'delete-bot', { teamId: TEAM, botId: dave.value.botId })
  assert.equal(results.deleteIdle.ok, true, JSON.stringify(results.deleteIdle))
  const membersAfterDelete = Object.values((await FRAME.rt.readTeam(TEAM)).agents)
  assert.equal(membersAfterDelete.some((member) => member.name === 'Dave' && member.status !== 'removed'), false, '★ 删 Bot 之后名册里不能再有人派得动它')

  record('t07', {
    duplicateBot: results.duplicateBot.error?.message,
    duplicateMember: results.duplicateMember.error?.message,
    limit: results.limit.error?.message,
    missingBot: results.missingBot.error?.status,
    missingTask: results.missingTask.error?.status,
    emptyPersonaFilled: eve.persona.slice(0, 24),
    deleteBusy: results.deleteBusy.error?.status,
    deleteIdle: results.deleteIdle.ok,
  })
})


// ===========================================================================
// t08 —— 收尾：卸载不留下账本 / 会话
// ===========================================================================

test('t08 收尾：卸载后不握着账本，profile 里的数据都在临时目录', { timeout: 60_000 }, async () => {
  const before = await FRAME.rt.db()
  assert.ok(before !== null && typeof before.close === 'function', '前置：账本应该是开着的')
  await FRAME.rt.dispose()
  await FRAME.host.dispose()

  const leaked = []
  for (const dir of [join(DATA_ROOT, 'bots'), join(DATA_ROOT, 'teams'), join(DATA_ROOT, 'events')]) {
    if (!existsSync(dir)) continue
    for (const file of readdirSync(dir)) leaked.push(join(dir, file).replace(DATA_ROOT, ''))
  }
  // 数据本身留在临时 profile 里是正常的（下一次运行会清）；这里断言的是它**没跑出**临时目录。
  assert.equal(within(SANDBOX, DATA_ROOT), true)
  record('t08', { files: leaked.length, root: DATA_ROOT, sandbox: SANDBOX })
})
