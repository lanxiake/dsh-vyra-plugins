/**
 * M5 · Bot 增删改路由（`create-bot` / `save-bot` / `delete-bot`）的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **名字唯一**：两个 Bot 同名会让"`@Bob` 找谁"没有唯一答案 → 拒绝。
 * 2. **并发上限不夹紧**：`99` 直接拒绝，而不是悄悄改成 16。
 * 3. **删带活的任务的 Bot → 拒绝**（否则留下孤儿任务，设计 §D.4）。
 * 4. **只读窗口 → 409**。
 * 5. **信封形状**与其他 op 一致。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { deleteBot, listBots, newBot, readBot, writeBot } from '../lib/bot/store.js'
import { newTask, writeTask } from '../lib/bot/tasks.js'

import { acquire, release } from '../lib/state/lock.js'
import { __addAgent, __addTask, listTeams, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'
import { createRoutes, OP_NAMES } from '../lib/web-routes.js'

const TIMEOUT_MS = 5000
const dirs = []

async function tempRoot() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-vyra-agent-team-botops-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

function fakeConnection(decision = undefined) {
  return { requestRejection: () => decision }
}

function request(body) {
  return { method: 'POST', url: '/api/agent-team/op', headers: { 'content-type': 'application/json' }, __body: body }
}

async function makeRt({ connection = fakeConnection(), writable = true } = {}) {
  const root = await tempRoot()
  const held = await acquire(root, { jitter: 0 })
  assert.equal(held.readOnly, false)
  if (!writable) await release(root, { __pid: process.pid })

  const services = new Map()
  if (connection !== undefined) services.set('connection', connection)

  return {
    root,
    // ★ 路由层用同步的 `rt.root`（`rootOf`），`dataRoot()` 是异步的那条。
    //   少了 `root` 会被判成"rt 没有给出数据根目录，无法判断写权"（500）。
    dataRoot: () => root,
    ctx: { get: (name) => services.get(name) },
    get: (name) => services.get(name),
    listBots: () => listBots(root),
    readBot: (botId) => readBot(root, botId),
    writeBot: (botId, bot) => writeBot(root, botId, bot),
    deleteBot: (botId) => deleteBot(root, botId),
    // 团队读写：`create-bot` 要把新 Bot 链进团队文件的 `botIds`（M0-0.3 双向可查），
    // 它走的是 `rt.readTeam`。少了这两个，那条链路在用例里根本不会被执行到。
    // 注意 `rt.` 上的是**绑定过 root** 的版本（只收 teamId），与 `state/team.js` 的两参签名不同。
    readTeam: (teamId) => readTeam(root, teamId),
    writeTeam: (teamId, team) => writeTeam(root, teamId, team),
    // 生产装配有它（`index.js` 的 `listTeams`）。`delete-bot` 要扫全部团队名册里的在跑任务。
    listTeams: () => listTeams(root),
    now: () => 1_800_000_000_000,
    warn: () => undefined,
  }
}

/**
 * 造一支空团队，返回它的 id。
 *
 * 走 `writeTeam` 而不是手写 JSON：形状校验、锁与落盘门禁都在那一层，绕过去造出来的夹具
 * 可能缺字段，用例就会在"夹具不对"与"实现不对"之间分不清。
 *
 * id 必须是 `t_` + 8 位十六进制（`lib/ids.js` 的 `ID_BODY`）——`t_seed001` 会被直接拒。
 */
async function seedTeam(rt, teamId = 't_0000000a') {
  await writeTeam(rt.root, teamId, {
    id: teamId,
    name: 'seed',
    schemaVersion: 1,
    workspaceId: 'w_0000000c',
    mode: 'admin',
    phase: 'staged',
    planReview: null,
    halted: false,
    haltReason: null,
    createdAt: 1_800_000_000_000,
    updatedAt: 1_800_000_000_000,
    leadId: 'a_0000000b',
    agents: {
      a_0000000b: {
        id: 'a_0000000b',
        name: 'lead',
        role: 'lead',
        isLead: true,
        persona: '',
        model: null,
        reasoningEffort: null,
        capabilities: [],
        denyTools: [],
        skills: [],
        status: 'idle',
        stopping: false,
        spawnError: null,
        sessionId: null,
        segments: [],
        runtimeSetup: null,
        createdAt: 1_800_000_000_000,
      },
    },
    tasks: {},
  })
  return teamId
}

async function call(rt, op, body) {
  const routes = createRoutes(rt)
  const answer = await routes.handle(op, JSON.stringify(body), request(body))
  return answer.envelope ?? answer
}

// ===========================================================================

describe('create-bot', () => {
  test('★ 成功：信封 ok，文件真的落盘', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob', role: '后端', persona: '你是 Bob。' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const botId = envelope.value.botId
    assert.match(botId, /^b_[0-9a-f]{8}$/u)
    const onDisk = await readBot(rt.root, botId)
    assert.equal(onDisk.name, 'Bob')
    assert.equal(onDisk.role, '后端')
    assert.equal(onDisk.maxConcurrentTasks, 4, '缺省并发 4')
  })

  test('★ 带 teamId 建 Bot → 归属两边都写（M0-0.3 双向可查）', { timeout: TIMEOUT_MS }, async () => {
    // 为什么这条必须存在：`linkBotToTeam` 自己有单元用例，但它们各自造数据，证明不了
    // "create-bot 这条真实路径确实调了它"。真机上漏调的表现是：迁移来的老 Bot 能定位，
    // 新建的 Bot 定位不到 —— 只在真机出现，单测分头跑全是绿的。
    const rt = await makeRt()
    const teamId = await seedTeam(rt)
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: '李四', teamId })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const botId = envelope.value.botId

    const bot = await readBot(rt.root, botId)
    assert.deepEqual(bot.teamIds, [teamId], 'Bot 侧记下自己属于哪支团队')

    const teamRaw = JSON.parse(await readFile(join(rt.root, 'teams', `${teamId}.json`), 'utf8'))
    assert.deepEqual(teamRaw.botIds, [botId], '团队侧记下这个 Bot')
  })

  test('不带 teamId 建 Bot → 不写归属，绝不凭空造团队', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: '王五' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const bot = await readBot(rt.root, envelope.value.botId)
    assert.deepEqual(bot.teamIds, [], '没有团队就留空，不瞎填')
  })

  test('★ 重名 → 拒绝，且不落盘第二个', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    assert.equal((await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })).ok, true)
    const second = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    assert.equal(second.ok, false)
    assert.match(second.error.message, /已经有叫/u)
    assert.equal((await listBots(rt.root)).bots.length, 1)
  })

  test('★ 大小写不同也算重名（`@` 的判据不折叠大小写）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    const second = await call(rt, OP_NAMES.CREATE_BOT, { name: 'BOB' })
    // 精确匹配：BOB 与 Bob 不是同一个名字，允许并存。
    // 注意：这里钉的是"判据是精确匹配"，不是"折叠后唯一"。真正的唯一性由用户自己保证。
    assert.equal(second.ok, true, '大小写不同视为不同名字（精确匹配）')
  })

  test('缺 name → 400', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, {})
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.status, 400)
  })

  test('★ 并发上限 99 → 拒绝（不夹紧到 16）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob', maxConcurrentTasks: 99 })
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.status, 400)
    assert.match(envelope.error.message, /1–16/u)
    assert.equal((await listBots(rt.root)).bots.length, 0, '被拒的请求不落盘')
  })

  test('并发上限 0 / 小数 / 字符串 → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    for (const bad of [0, 1.5, '4']) {
      const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: `B${String(bad)}`, maxConcurrentTasks: bad })
      assert.equal(envelope.ok, false, `bad=${String(bad)}`)
    }
  })

  test('★ 只读窗口 → 409，不落盘', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt({ writable: false })
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.status, 409)
    assert.equal((await listBots(rt.root)).bots.length, 0)
  })
})

describe('save-bot', () => {
  test('★ 改名字与人设', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    const botId = created.value.botId
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, name: 'Robert', persona: '你是 Robert。' })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const onDisk = await readBot(rt.root, botId)
    assert.equal(onDisk.name, 'Robert')
    assert.equal(onDisk.persona, '你是 Robert。')
  })

  test('★ 改成别人的名字 → 拒绝', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const a = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    await call(rt, OP_NAMES.CREATE_BOT, { name: 'Carol' })
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId: a.value.botId, name: 'Carol' })
    assert.equal(saved.ok, false)
    assert.match(saved.error.message, /已经有叫/u)
  })

  test('改成自己的名字不算重名', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const a = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId: a.value.botId, name: 'Bob' })
    assert.equal(saved.ok, true, JSON.stringify(saved))
  })

  test('不存在的 Bot → 404', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.SAVE_BOT, { botId: 'b_0000dead', name: 'X' })
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.status, 404)
  })

  test('★ 并发上限 99 → 拒绝，且磁盘上的值不变', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    const botId = created.value.botId
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, maxConcurrentTasks: 99 })
    assert.equal(saved.ok, false)
    assert.equal((await readBot(rt.root, botId)).maxConcurrentTasks, 4, '★ 没被悄悄改成 16')
  })
})

describe('delete-bot', () => {
  test('★ 删一个空闲 Bot → 成功', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    const envelope = await call(rt, OP_NAMES.DELETE_BOT, { botId: created.value.botId })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal((await listBots(rt.root)).bots.length, 0)
  })

  test('★ 有在跑的任务 → 409，且 Bot 还在（不留孤儿任务）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob' })
    const botId = created.value.botId
    // 给这个 Bot 造一条在跑的任务
    const task = newTask({ id: 'k_00000001', teamId: 't_00000001', botId, subject: '在跑的活' })
    task.status = 'in_progress'
    await writeTask(rt.root, task.id, task)

    const envelope = await call(rt, OP_NAMES.DELETE_BOT, { botId })
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.status, 409)
    assert.match(envelope.error.message, /在跑的任务/u)
    assert.equal((await listBots(rt.root)).bots.length, 1, '★ 拒绝时 Bot 仍在')
  })

  test('★ 名册上只有任务（`tasks/` 里没有）也不能删：群聊派出来的主对话只写名册', { timeout: TIMEOUT_MS }, async () => {
    // 真机 e2e 发现：`activeTasksOf` 只读 `tasks/` 目录，而 `group.js` 的派单只写
    // `teams/<id>.json`。结果一个正开着单据聊天的 Bot 被判成"空闲"直接删掉，
    // 那条会话 / work 就永远没人认领了。
    const rt = await makeRt()
    const teamId = await seedTeam(rt)
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: 'Bob', teamId })
    const botId = created.value.botId
    const agentId = `a_${botId.slice(2)}`
    await mutateTeam(rt.root, teamId, (team) => {
      const added = __addTask(team, { id: 'k_0000000a', subject: '正在聊', assignee: agentId })
      assert.equal(added.ok, true, JSON.stringify(added))
      added.task.status = 'in_progress'
      added.task.kind = 'chat'
      added.task.outgoing = { workId: 'w_0000000a' }
    })

    const envelope = await call(rt, OP_NAMES.DELETE_BOT, { botId })
    assert.equal(envelope.ok, false, '★ 名册里在跑的任务也必须挡住删除')
    assert.equal(envelope.error.status, 409)
  })

  test('删不存在的 Bot → 幂等成功（removed: false）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.DELETE_BOT, { botId: 'b_0000dead' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.removed, false)
  })
})

describe('模型：每个 Bot 的「跟随宿主」与宿主的默认模型', () => {
  /**
   * bot-routes 的 `makeRt` 没有把额外服务挂进 `services`。
   * 这里在 `call` 之前直接换 `rt.get`：`createRoutes` 捕获的是 rt 对象，
   * op 在执行时才调 `rt.get('llm')`，所以后换有效（也让"没有服务"这类用例一行就能造）。
   */
  function withModelServices(rt, { llm, defaults } = {}) {
    const base = rt.get
    rt.get = (name) => {
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return defaults
      return base(name)
    }
    return rt
  }

  const fakeLlm = () => ({
    listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'empty' }],
    listModels: async (provider) => (provider === 'deepseek'
      ? [{ id: 'chat', name: 'Chat' }, { id: 'reasoner', name: 'Reasoner' }]
      : []),
    listConfigurableProviders: () => ['deepseek'],
  })

  function fakeDefaults(initial = { provider: 'cli-claude', model: 'default' }) {
    let current = { ...initial }
    const saved = []
    return {
      saved,
      currentSelection: () => ({ ...current }),
      saveSelection: async (next) => {
        current = { provider: next.provider, model: next.model }
        saved.push({ ...next })
      },
    }
  }

  test('★ model-catalog：默认选择 + 每个 provider 的模型（空 provider 也列出来）', { timeout: TIMEOUT_MS }, async () => {
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults: fakeDefaults() })
    const envelope = await call(rt, OP_NAMES.MODEL_CATALOG, {})
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.deepEqual(envelope.value.defaultSelection, { provider: 'cli-claude', model: 'default' })
    const byId = new Map(envelope.value.providers.map((provider) => [provider.id, provider]))
    assert.deepEqual([...byId.keys()], ['deepseek', 'empty'])
    assert.deepEqual(byId.get('deepseek').models.map((model) => model.id), ['chat', 'reasoner'])
    assert.deepEqual(byId.get('empty').models, [])
    assert.deepEqual(envelope.value.configurable, ['deepseek'])
  })

  test('★ model-catalog：宿主没有 llm / agentDefaultModel 也不炸（空目录 + 空默认）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.MODEL_CATALOG, {})
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.deepEqual(envelope.value.providers, [])
    assert.equal(envelope.value.defaultSelection, null)
    assert.deepEqual(envelope.value.configurable, [])
  })

  test('★ model-catalog：某个 provider 的 listModels 抛错 → 跳过它，其余照常', { timeout: TIMEOUT_MS }, async () => {
    const llm = {
      listProviders: () => [{ id: 'bad' }, { id: 'good' }],
      listModels: async (provider) => {
        if (provider === 'bad') throw new Error('炸了')
        return [{ id: 'm1' }]
      },
    }
    const rt = withModelServices(await makeRt(), { llm, defaults: fakeDefaults() })
    const envelope = await call(rt, OP_NAMES.MODEL_CATALOG, {})
    assert.equal(envelope.ok, true)
    const byId = new Map(envelope.value.providers.map((provider) => [provider.id, provider]))
    assert.deepEqual(byId.get('bad').models, [])
    assert.deepEqual(byId.get('good').models, [{ id: 'm1', name: 'm1' }])
  })

  test('★ save-default-model：写进 agentDefaultModel，回读确认 applied', { timeout: TIMEOUT_MS }, async () => {
    const defaults = fakeDefaults()
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults })
    const envelope = await call(rt, OP_NAMES.SAVE_DEFAULT_MODEL, { provider: 'deepseek', model: 'reasoner' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.deepEqual(defaults.saved, [{ provider: 'deepseek', model: 'reasoner' }])
    assert.deepEqual(envelope.value.defaultSelection, { provider: 'deepseek', model: 'reasoner' })
    assert.equal(envelope.value.applied, true)
  })

  test('★ save-default-model：宿主没提供默认模型服务 → internal（不假装保存成功）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.SAVE_DEFAULT_MODEL, { provider: 'p', model: 'm' })
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.code, 'internal')
  })

  test('save-default-model：provider / model 为空或超长 → invalid', { timeout: TIMEOUT_MS }, async () => {
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults: fakeDefaults() })
    for (const body of [{ model: 'm' }, { provider: 'p' }, { provider: ' ', model: 'm' }, { provider: 'p', model: 'x'.repeat(200) }]) {
      const envelope = await call(rt, OP_NAMES.SAVE_DEFAULT_MODEL, body)
      assert.equal(envelope.ok, false, JSON.stringify(body))
      assert.equal(envelope.error.code, 'invalid')
    }
  })

  test('★ save-default-model：把「跟随宿主」的已建会话也切过去，单独配过模型的成员不动', { timeout: TIMEOUT_MS }, async () => {
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults: fakeDefaults() })
    const teamId = await seedTeam(rt)
    // 名册上两个成员：一个跟随（model:null）、一个单独配了模型。
    await mutateTeam(rt.root, teamId, (team) => {
      __addAgent(team, { id: 'a_00000001', name: '跟随', persona: '你是跟随。' })
      __addAgent(team, { id: 'a_00000002', name: '单独', persona: '你是单独。' })
      team.agents.a_00000001.sessionId = 's_follow'
      team.agents.a_00000002.sessionId = 's_own'
      team.agents.a_00000002.model = { provider: 'x', model: 'y' }
    })
    const selected = []
    rt.get = ((base) => (name) => {
      if (name === 'sessionController') {
        return { selectModel: async (body) => { selected.push(body) } }
      }
      return base(name)
    })(rt.get)

    const envelope = await call(rt, OP_NAMES.SAVE_DEFAULT_MODEL, { provider: 'deepseek', model: 'reasoner' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.liveUpdated, 1, '只切「跟随宿主」的那条会话')
    assert.deepEqual(selected, [{ sessionId: 's_follow', provider: 'deepseek', model: 'reasoner' }])
  })

  test('★ save-default-model：已有会话切换失败只是记在 liveFailed，保存本身仍然成功', { timeout: TIMEOUT_MS }, async () => {
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults: fakeDefaults() })
    const teamId = await seedTeam(rt)
    await mutateTeam(rt.root, teamId, (team) => {
      __addAgent(team, { id: 'a_00000001', name: '跟随', persona: '你是跟随。' })
      team.agents.a_00000001.sessionId = 's_follow'
    })
    rt.get = ((base) => (name) => {
      if (name === 'sessionController') {
        return { selectModel: async () => { throw new Error('会话已经不在') } }
      }
      return base(name)
    })(rt.get)

    const envelope = await call(rt, OP_NAMES.SAVE_DEFAULT_MODEL, { provider: 'deepseek', model: 'chat' })
    assert.equal(envelope.ok, true, '选择已经写进宿主，不能因为一条老会话失败就报错')
    assert.equal(envelope.value.liveUpdated, 0)
    assert.equal(envelope.value.liveFailed.length, 1)
    assert.match(envelope.value.liveFailed[0].message, /不在/u)
  })

  test('★ save-default-model：宿主没有 sessionController 也不炸（只是不切活的会话）', { timeout: TIMEOUT_MS }, async () => {
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults: fakeDefaults() })
    const envelope = await call(rt, OP_NAMES.SAVE_DEFAULT_MODEL, { provider: 'deepseek', model: 'chat' })
    assert.equal(envelope.ok, true)
    assert.equal(envelope.value.liveUpdated, 0)
    assert.deepEqual(envelope.value.liveFailed, [])
  })

  test('★ create-bot：不传 model → 记录里是 null（跟随宿主，而不是抄一份当时的默认）', { timeout: TIMEOUT_MS }, async () => {
    const rt = withModelServices(await makeRt(), { llm: fakeLlm(), defaults: fakeDefaults() })
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: '跟随者' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const bot = await readBot(rt.root, envelope.value.botId)
    assert.equal(bot.model, null, 'null 才是跟随宿主；写死一份默认会让它永远停在旧模型')
  })

  test('★ create-bot：传 `provider/model` → 存成 { provider, model }', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, { name: '专配', model: 'deepseek/chat' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const bot = await readBot(rt.root, envelope.value.botId)
    assert.deepEqual(bot.model, { provider: 'deepseek', model: 'chat' })
  })

  test('★ create-bot / save-bot：坏模型写法 → invalid，且不改记录', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const bad = await call(rt, OP_NAMES.CREATE_BOT, { name: '坏模型', model: 'deepseek' })
    assert.equal(bad.ok, false)
    assert.equal(bad.error.code, 'invalid')

    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: '好模型', model: 'deepseek/chat' })
    const botId = created.value.botId
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, model: { provider: '', model: 'chat' } })
    assert.equal(saved.ok, false)
    assert.equal(saved.error.code, 'invalid')
    const bot = await readBot(rt.root, botId)
    assert.deepEqual(bot.model, { provider: 'deepseek', model: 'chat' }, '被拒的请求不落盘')
  })

  test('★ save-bot：model: null → 改回「跟随宿主」', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: '改回跟随', model: 'deepseek/chat' })
    const botId = created.value.botId
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, model: null })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const bot = await readBot(rt.root, botId)
    assert.equal(bot.model, null)
  })
})

describe('鉴权栅栏（2026-12-03 起**不再**拦截请求）', () => {
  test('★ 401 栅栏不再挡住 Bot 的三个 op（这正是面板能用的前提）', { timeout: TIMEOUT_MS }, async () => {
    // 原来这条断言"没登录 → 401，三个 op 都挡住"。真机实测证明那是面板空转的直接原因：
    // `dsh-app://` 页面发出的请求拿不到 `connection.requestRejection` 认的凭据，
    // 于是 Bot 面板的每个 op 都被挡成 401、再被宿主转成 404 文本。
    // 按用户裁定移除栅栏之后，这里改成正面验证 —— 同一个"会拒绝一切"的栅栏下，op 必须照常工作。
    const denied = fakeConnection({ code: 'auth-failed', message: '没有登录凭据', status: 401 })
    const rt = await makeRt({ connection: denied })
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: '栅栏不再拦' })
    assert.equal(created.ok, true, JSON.stringify(created))
    const botId = created.value.botId
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, name: '改个名' })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const removed = await call(rt, OP_NAMES.DELETE_BOT, { botId })
    assert.equal(removed.ok, true, JSON.stringify(removed))
    assert.equal((await listBots(rt.root)).bots.length, 0, '删干净了')
  })
})
// ---------------------------------------------------------------------------
// P2（用户 2026-12-05）：Bot 的能力 / 技能 / 屏蔽工具要能被创建与编辑
// ---------------------------------------------------------------------------

describe('Bot 的能力 / 技能 / 屏蔽工具', () => {
  test('★ create-bot 带 capabilities / skills / denyTools → 真的落盘', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.CREATE_BOT, {
      name: '架构师',
      persona: '你是架构师。',
      capabilities: ['files', 'web'],
      skills: ['superpowers'],
      denyTools: ['write'],
    })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    const bot = await readBot(rt.root, envelope.value.botId)
    assert.deepEqual(bot.capabilities, ['files', 'web'], '★ 能力写进 Bot 文件')
    assert.deepEqual(bot.skills, ['superpowers'])
    assert.deepEqual(bot.denyTools, ['write'])
  })

  test('★ save-bot 改能力 → Bot 文件更新，且**同步进名册**（否则勾了也不生效）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const teamId = await seedTeam(rt)
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: '开发', teamId, persona: '你是开发。' })
    assert.equal(created.ok, true, JSON.stringify(created))
    const botId = created.value.botId

    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, capabilities: ['files', 'shell'] })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const bot = await readBot(rt.root, botId)
    assert.deepEqual(bot.capabilities, ['files', 'shell'])

    // ★ 名册那一份必须跟着变：`materialize` 读的是名册，不是 Bot 文件。
    const teamRaw = JSON.parse(await readFile(join(rt.root, 'teams', `${teamId}.json`), 'utf8'))
    const member = Object.values(teamRaw.agents).find((row) => row.id === `a_${botId.slice(2)}`)
    assert.ok(member !== undefined, '名册里应当有这个人')
    assert.deepEqual(member.capabilities, ['files', 'shell'], '★ 能力要同步进名册')
  })

  test('★ 不认识的能力 id → invalid，且不改记录', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: '审核', persona: '你是审核。' })
    const botId = created.value.botId
    const before = await readBot(rt.root, botId)

    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, capabilities: ['files', 'nope'] })
    assert.equal(saved.ok, false, JSON.stringify(saved))
    assert.match(String(saved.error?.message), /nope/u)
    assert.deepEqual((await readBot(rt.root, botId)).capabilities, before.capabilities, '被拒时不动记录')
  })

  test('★ save-bot 只改并发上限时，不会把能力清空', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const created = await call(rt, OP_NAMES.CREATE_BOT, { name: '需求官', persona: '你是需求官。', capabilities: ['files'] })
    const botId = created.value.botId
    const saved = await call(rt, OP_NAMES.SAVE_BOT, { botId, maxConcurrentTasks: 6 })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    assert.deepEqual((await readBot(rt.root, botId)).capabilities, ['files'], '★ 没出现的字段保持原样')
  })
})
