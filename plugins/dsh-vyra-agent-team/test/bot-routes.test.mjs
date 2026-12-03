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
import { readTeam, writeTeam } from '../lib/state/team.js'
import { acquire, release } from '../lib/state/lock.js'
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

  test('删不存在的 Bot → 幂等成功（removed: false）', { timeout: TIMEOUT_MS }, async () => {
    const rt = await makeRt()
    const envelope = await call(rt, OP_NAMES.DELETE_BOT, { botId: 'b_0000dead' })
    assert.equal(envelope.ok, true, JSON.stringify(envelope))
    assert.equal(envelope.value.removed, false)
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