/**
 * 物化（规格 §4.2 / §4.3）的行为测试：把团队里的一条 Agent 定义变成一个**活的 root Session**。
 *
 * 每条用例都通过产品导出面驱动（`materialize` / `personaHash` / `needsRematerialize`），
 * 真名册、真锁、真文件系统；只有宿主那一侧（`agents.create`）是替身 —— 那是唯一无法在
 * `node --test` 里真起的部分。
 *
 * 三条这一层最容易写错的东西各有专门用例：
 *
 * 1. **`setup` 可能在 await 之后才跑完**（`AgentSetup` 的契约允许返回 Promise，T-2 两种
 *    形态都实测过）。所以「setup 抛错 / 没填完」绝不能落盘一个 sessionId。
 * 2. **`tools.restrict` 只遮继承来的全局工具**，对 scope 里自注册的名字接受但遮不住
 *    （Task 9 用真实 `ToolsService` 实测）。所以 `capabilities ∩ denyTools` 必须在
 *    **建会话之前**处理掉 —— 不是交给 `restrict`，也不能静默 `ok`。
 * 3. **没有定义的声明工具会让成员"看起来又多了一个能力"**：`applyCapabilities` 的
 *    `failed` 必须让物化降级并**写进 `runtimeSetup.degraded`**，不许假装成功。
 *
 * 状态写回一律断言**磁盘**（重新 `readTeam`），因为「只改了内存」是这条链路上最容易
 * 漏掉的半成品。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { IDENTITY_SECTION } from '../lib/constants.js'
import { CAPABILITIES, FAIL_REASON, SKIP_REASON, toolsFor } from '../lib/members/capabilities.js'
import {
  DEGRADED,
  IDENTITY_ORDER,
  RESTART_NOTE,
  TOOL_SOURCE,
  denyConflictsDetail,
  materialize,
  needsRematerialize,
  personaHash,
} from '../lib/members/materialize.js'
import { acquire } from '../lib/state/lock.js'
import { teamPath } from '../lib/state/paths.js'
import { __addAgent, emptyTeam, readTeam, writeTeam } from '../lib/state/team.js'

/** 每个用例一个独立临时目录；全部跑完统一清理。 */
const dirs = []
async function tempRoot() {
  const dir = await mkdtemp(join(process.env.TEMP ?? process.env.TMP ?? '/tmp', 'dsh-vyra-agent-team-materialize-'))
  dirs.push(dir)
  return dir
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
})

/** 固定 id，让断言与随机 id 无关。 */
const TEAM = 't_00000001'
const LEAD = 'a_00000001'
const MEMBER = 'a_00000002'
const BOB = 'a_00000003'
const SESSION_1 = 's_session_0001'
const SESSION_2 = 's_session_0002'

/** 团队工作区（`workspacePathOf` 的答案，测试里固定成绝对路径）。 */
const WORKSPACE = join('C:', 'work', 'agent-team', TEAM)

/**
 * 团队里**全局**存在的工具名 —— 替身里 `restrict` 只接受这些（宿主 `restrictableNames`
 * 只由继承层填出来）。
 */
const GLOBAL_TOOLS = Object.freeze(['plugin_manager', 'todo_write', 'web_search'])

/** 一个可注册的完整定义（与宿主 `defineTool` 交给 `register` 的形状一致）。 */
const definitionFor = name => ({
  name,
  description: `fake ${name}`,
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object' }, render: () => [{ type: 'text', text: 'ok' }] },
  execute: async () => ({}),
})

/**
 * Agent ctx 的替身，规则照宿主源码（安装版 asar 的 `dsh-tools/src/index.ts`）：
 *
 * - `global` 是**继承层**的名字，`restrict` 只认它（`view().restrictableNames`）；
 * - 本 scope 注册的名字可见、会**遮蔽**同名全局，但 `restrict` 遮不住它们；
 * - `schemas()` 是合并后的可见集 —— 也就是判定「真的遮住了没有」时重读的那一份。
 *
 * `register` 会校验定义形状，与宿主 `register()` 的拒绝条件一致：没有 `output.render`
 * 的定义在真宿主上会被拒，替身也必须拒，否则「注册成功」的断言是假的。
 */
function fakeAgentCtx({ global = GLOBAL_TOOLS, session = {} } = {}) {
  const registered = []
  const restrictions = []
  const globalNames = new Set(global)
  const ownNames = new Set()
  const denied = new Set()
  const ctx = {
    session,
    systemPrompt: {
      sections: [],
      section(definition) {
        if (!Number.isFinite(definition?.order)) {
          throw new TypeError(`prompt section "${definition?.name}" order must be a finite number`)
        }
        if (this.sections.some(existing => existing.name === definition.name)) {
          throw new Error(`prompt section "${definition.name}" is already registered in this scope`)
        }
        this.sections.push(definition)
        return () => {}
      },
    },
    tools: {
      register(definition) {
        const name = definition?.name
        if (typeof name !== 'string' || name === '') throw new TypeError('register: a definition needs a name')
        if (definition.output === undefined || typeof definition.output.render !== 'function') {
          throw new TypeError(`tool "${name}" must declare output { schema, render }`)
        }
        if (ownNames.has(name)) throw new Error(`tool "${name}" is already registered in this scope`)
        ownNames.add(name)
        registered.push(name)
        return () => {}
      },
      schemas() {
        const visible = [...globalNames].filter(name => !denied.has(name))
        for (const name of ownNames) if (!visible.includes(name)) visible.push(name)
        return visible.map(name => ({ name }))
      },
      restrict(filter) {
        const named = [...filter?.allow ?? [], ...filter?.deny ?? []]
        const unknown = named.filter(name => !globalNames.has(name))
        if (unknown.length > 0) {
          throw new Error(`tools.restrict() names unknown global tool ${unknown.map(name => `"${name}"`).join(', ')}`)
        }
        restrictions.push(filter)
        for (const name of filter?.deny ?? []) denied.add(name)
        return () => {}
      },
    },
  }
  return { ctx, registered, restrictions, denied, globalNames, ownNames }
}

/**
 * `agents` 服务的替身。
 *
 * 每次 `create` 记一条 `calls` 项：`{ options, ctx, finished, sessionId }`。`setup` 什么时候
 * 跑完由 `setupMode` 决定 —— 用例靠 `finished` 对照「异步 setup 还没跑完就写回」。
 * `disposed` 是交还记录：失败路径上建出来的会话必须出现在这里（`dispose()` 被调到）。
 *
 * `onCreate(ctx)` 是**宿主侧**的钩子：会话建好、setup 之前，宿主与本插件其它模块都在这个
 * 时刻往该 scope 里放东西（例如另一个插件注册了同名工具）。它属于「这个宿主长什么样」，
 * 不是被测模块的接缝。
 */
function fakeAgents({ sessions = [SESSION_1, SESSION_2], setupMode = 'sync', failCreate = false, onCreate } = {}) {
  const calls = []
  const live = new Map()
  const disposed = []
  let next = 0
  return {
    calls,
    live,
    disposed,
    async call(options) {
      const call = { options, sessionId: undefined, ctx: undefined, finished: false }
      call.sessionId = sessions[next]
      if (call.sessionId === undefined) throw new Error('fake: ran out of session ids')
      next += 1
      calls.push(call)
      const made = fakeAgentCtx({ session: { id: call.sessionId } })
      call.ctx = made.ctx
      if (typeof onCreate === 'function') await onCreate(call.ctx)
      if (setupMode === 'async') {
        // 宿主先等一会儿再做别的事，然后才 await setup —— 顺序与 host 一致。
        await new Promise((resolve) => { setTimeout(resolve, 5) })
      } else if (setupMode !== 'sync') {
        throw new Error(`fake: unknown setupMode ${setupMode}`)
      }
      await options.setup?.(call.ctx, { id: call.sessionId })
      call.finished = true
      const handle = { agent: { id: call.sessionId }, dispose: async () => { disposed.push(call.sessionId) } }
      live.set(call.sessionId, handle.agent)
      return handle
    },
    async create(options) {
      if (failCreate) throw new Error('host refused: quota')
      return this.call(options)
    },
    /** 活体会话注册表（§4.5 的 `ctx.get('agents').get(sessionId)`）。 */
    get(sessionId) {
      return live.get(sessionId)
    },
    /** 让一条会话消失（宿主重启 / 被归档）。 */
    drop(sessionId) {
      live.delete(sessionId)
    },
  }
}

// ---------------------------------------------------------------------------
// rt 装配：真名册 + 真锁，只有 agents 是替身
// ---------------------------------------------------------------------------

/** 建一个「本进程持有写权」的数据根目录（走产品代码 `acquire`，不手工写锁文件）。 */
async function writableRoot() {
  const root = await tempRoot()
  await mkdir(join(root, 'teams'), { recursive: true })
  const result = await acquire(root, { jitter: 0 })
  assert.equal(result.readOnly, false, '测试前置条件：本进程应拿到写权')
  return root
}

/**
 * 一个团队 + 一个成员，落在磁盘上，返回驱动物化所需的 `rt`。
 *
 * `rt` 的形状（规格 §4.2 的调用方契约）：
 *   - `readTeam(teamId)` / `writeTeam(teamId, team)`：整份读写，与 `state/team.js` 同名同序；
 *   - `workspacePathOf(teamId)`：团队工作区目录；
 *   - `agents`：宿主 `ctx.agents` 那一侧的替身；
 *   - `resolveTool`：能力目录的定义提供方，**默认不给**（= 没有定义，能力工具进 failed
 *     并降级）。要用就显式传 `tools: true`，于是「没有提供方」是一个看得见的选择，
 *     而不是用例之间意外继承来的状态。
 */
async function setupTeam({ agent = {}, agents = fakeAgents(), tools = false } = {}) {
  const root = await writableRoot()
  const team = emptyTeam({ id: TEAM, name: '重构前端', leadId: LEAD, workspaceId: 'ws_x', createdAt: 1_733_011_200_000 })
  assert.equal(__addAgent(team, { id: LEAD, name: 'Lead', role: '队长', isLead: true, persona: '你是队长。' }).ok, true)
  const added = __addAgent(team, {
    id: MEMBER,
    name: 'Alice',
    role: '后端',
    persona: '你负责把 auth 模块拆出来，先读再改。',
    capabilities: ['files'],
    ...agent,
  })
  assert.equal(added.ok, true)
  await writeTeam(root, TEAM, team)

  const rt = {
    agents,
    readTeam: teamId => readTeam(root, teamId),
    writeTeam: (teamId, next) => writeTeam(root, teamId, next),
    workspacePathOf: teamId => (teamId === TEAM ? WORKSPACE : join('C:', 'work', 'agent-team', teamId)),
    ...(tools === true ? { resolveTool: name => definitionFor(name) } : {}),
  }
  return { root, rt }
}

/** 在磁盘上再加一个成员（并发用例用）。 */
async function addAgent(root, spec) {
  const team = await onDisk(root)
  const added = __addAgent(team, spec)
  assert.equal(added.ok, true, JSON.stringify(added))
  await writeTeam(root, TEAM, team)
}

/** 磁盘上的团队（每次断言都从这里读，不看内存里被改过的那份）。 */
const onDisk = root => readTeam(root, TEAM)

/** 在磁盘上改一处成员定义（模拟面板上的编辑：读-改-写）。 */
async function editAgent(root, patch) {
  const team = await onDisk(root)
  Object.assign(team.agents[MEMBER], patch)
  await writeTeam(root, TEAM, team)
  return team.agents[MEMBER]
}

/** 一个会话可见的工具名。 */
const visibleTools = ctx => ctx.tools.schemas().map(entry => entry.name)

/**
 * 把 `rt.writeTeam` 包一层：前 `passThrough` 次（= 探写 + 落盘的正常次数）放行，之后
 * 一律按 `error` 失败。用来精确模拟「会话建好之后、落盘之前写权没了」。
 */
function failWritesAfter(rt, passThrough, error) {
  let writes = 0
  const original = rt.writeTeam
  rt.writeTeam = async (teamId, team) => {
    writes += 1
    if (writes > passThrough) throw error
    return original(teamId, team)
  }
}

// ---------------------------------------------------------------------------
// personaHash / needsRematerialize：纯函数
// ---------------------------------------------------------------------------

test('personaHash 对规格 §4.3 的四项（persona / capabilities / denyTools / model）任一变化都变', () => {
  const base = {
    persona: '你是后端。',
    capabilities: ['files', 'web'],
    denyTools: ['plugin_manager'],
    model: { provider: 'deepseek', model: 'deepseek-chat' },
  }
  const h = personaHash(base)
  assert.match(h, /^[0-9a-f]{64}$/, '必须是 sha256 的十六进制')

  // 同一份定义两次调用必须相同（否则每次派活都会重建会话）。
  assert.equal(personaHash({ ...base }), h)
  // capabilities 的顺序/重复是声明噪音，不能触发重建（规格 §3.5 的顺序才是判据）。
  assert.equal(personaHash({ ...base, capabilities: ['web', 'files'] }), h)
  assert.equal(personaHash({ ...base, capabilities: ['files', 'web', 'files'] }), h)
  assert.equal(personaHash({ ...base, denyTools: ['plugin_manager', 'plugin_manager'] }), h)

  assert.notEqual(personaHash({ ...base, persona: '你是前端。' }), h)
  assert.notEqual(personaHash({ ...base, capabilities: ['files'] }), h)
  assert.notEqual(personaHash({ ...base, denyTools: [] }), h)
  assert.notEqual(personaHash({ ...base, denyTools: ['plugin_manager', 'web_search'] }), h)
  assert.notEqual(personaHash({ ...base, model: { provider: 'deepseek', model: 'deepseek-reasoner' } }), h)
  assert.notEqual(personaHash({ ...base, model: null }), h)
  // reasoningEffort 是 `agentOptions` 的一部分（§4.3 与 model 同一行），改了也必须重建。
  assert.notEqual(personaHash({ ...base, reasoningEffort: 'high' }), h)
  // 展示字段（name / role）立即生效，不该触发重建。
  assert.equal(personaHash({ ...base, name: 'Alice2', role: '前端' }), h)
  // 「两个不同 id 拼成同一个串」不能被当成同一份定义。
  assert.notEqual(
    personaHash({ ...base, capabilities: ['files', 'shell'] }),
    personaHash({ ...base, capabilities: ['filesshell'] }),
  )
  // 人格只差一个不可见字符也是另一份定义（不能 trim 掉就当成没变）。
  assert.notEqual(personaHash({ ...base, persona: '你是后端。 ' }), h)
})

test('needsRematerialize：runtimeSetup 缺失或 hash 不一致都要重建；一致则复用', () => {
  const agent = { persona: '你是后端。', capabilities: ['files'], denyTools: [], model: null }
  assert.equal(needsRematerialize(agent), true, 'runtimeSetup 为 null 必须重建')
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: {} }), true, '没有 personaHash 必须重建')
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { personaHash: 'stale' } }), true)
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { personaHash: personaHash(agent) } }), false)
  // name / role 是纯展示字段（§4.3），不参与复用判据。
  assert.equal(needsRematerialize({ ...agent, name: 'Bob', runtimeSetup: { personaHash: personaHash(agent) } }), false)
})

// ---------------------------------------------------------------------------
// 首次物化
// ---------------------------------------------------------------------------

test('首次物化：agents.create 收到 §4.2 的形状，setup 挂上 agent-team:identity（order 10100）', async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.sessionId, SESSION_1)
  assert.equal(result.reused, false)
  assert.deepEqual(result.degraded, [], 'files 能力的五个工具都有定义，不该降级')

  assert.equal(agents.calls.length, 1)
  const [call] = agents.calls
  assert.deepEqual(call.options.meta, { cwd: WORKSPACE }, '会话必须落在团队工作区')
  assert.equal(typeof call.options.setup, 'function', '人格只能通过 setup 挂上去（§4.2）')

  const sections = call.ctx.systemPrompt.sections
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, IDENTITY_SECTION)
  assert.equal(sections[0].order, 10100)
  assert.equal(IDENTITY_SECTION, 'agent-team:identity')
  assert.equal(sections[0].text(), '你负责把 auth 模块拆出来，先读再改。', 'text 是函数，读到的必须是人话')
})

test('首次物化：sessionId 与 runtimeSetup.personaHash 真的写到了磁盘（不是只改内存）', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))

  const disk = await onDisk(root)
  const agent = disk.agents[MEMBER]
  assert.equal(agent.sessionId, SESSION_1)
  assert.equal(agent.runtimeSetup.personaHash, personaHash(agent))
  assert.deepEqual(agent.runtimeSetup.capabilityIds, ['files'])
  assert.equal(agent.runtimeSetup.identitySection, IDENTITY_SECTION)
  assert.equal(agent.runtimeSetup.sessionId, SESSION_1)
  assert.equal(Object.hasOwn(agent.runtimeSetup, 'degraded'), false, '没有降级就不该写这个键')
  // 名册里别的字段一个都不能被动到。
  assert.equal(disk.agents[LEAD].sessionId, null)
  assert.equal(disk.agents[LEAD].runtimeSetup, null)
  assert.equal(disk.agents[MEMBER].persona, '你负责把 auth 模块拆出来，先读再改。')
  assert.deepEqual(disk.agents[MEMBER].capabilities, ['files'])
})

test('同一 agent 二次物化：复用 —— create 不再被调用，也不重写名册', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })

  const first = await materialize(rt, TEAM, MEMBER)
  assert.equal(first.ok, true)
  const before = await readFile(teamPath(root, TEAM), 'utf8')

  const second = await materialize(rt, TEAM, MEMBER)
  assert.deepEqual(
    { ok: second.ok, sessionId: second.sessionId, reused: second.reused },
    { ok: true, sessionId: SESSION_1, reused: true },
  )
  assert.notEqual(second.handle, undefined, '复用也要交出 handle（§4.5 的内存 Map 用它）')
  assert.equal(agents.calls.length, 1, '复用时绝不能新建会话')
  assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before, '复用不该改写名册')
})

test('会话已经不在了：定义没变也重建（不能拿一个死 sessionId 去投递），且不发 note', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  const first = await materialize(rt, TEAM, MEMBER)
  assert.equal(first.ok, true)
  let notes = 0
  first.handle.agent.followup = () => { notes += 1 }

  // 宿主重启：活体注册表空了。
  agents.drop(SESSION_1)
  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.sessionId, SESSION_2)
  assert.equal(second.reused, false)
  assert.equal(agents.calls.length, 2)
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_2)
  // 死会话不是「旧会话」：发不出去，就不该尝试。
  assert.equal(notes, 0)
})

// ---------------------------------------------------------------------------
// 定义变了 → 重建
// ---------------------------------------------------------------------------

test('改 persona：needsRematerialize 为真，物化新建会话、旧会话收到一条说明，名册指向新会话', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, tools: true })

  const first = await materialize(rt, TEAM, MEMBER)
  assert.equal(first.ok, true)
  // 旧会话的 followup 记录（规格 §5.1：note 也走 followup）。
  const notes = []
  first.handle.agent.followup = message => { notes.push(message) }

  const edited = await editAgent(root, { persona: '你现在负责前端。' })
  assert.equal(needsRematerialize(edited), true)

  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.reused, false)
  assert.equal(second.sessionId, SESSION_2)
  assert.notEqual(second.sessionId, first.sessionId)
  assert.equal(agents.calls.length, 2, '定义变了必须新建会话（§4.3）')
  assert.equal(agents.calls[1].ctx.systemPrompt.sections[0].text(), '你现在负责前端。', '新会话拿到的必须是人话')

  const disk = await onDisk(root)
  assert.equal(disk.agents[MEMBER].sessionId, SESSION_2)
  assert.equal(disk.agents[MEMBER].runtimeSetup.personaHash, personaHash(disk.agents[MEMBER]))

  // 旧会话收到**恰好一条** note，正文说清楚是「按新定义重启」。
  assert.equal(notes.length, 1, '旧会话必须收到恰好一条说明')
  const text = String(notes[0]?.content?.[0]?.text ?? '')
  assert.equal(text, RESTART_NOTE(SESSION_1, SESSION_2))
  assert.match(text, /重启/, '说明必须能读，不能是错误码')
  assert.match(text, new RegExp(SESSION_2), '说明要指出新会话在哪儿')
  assert.equal(notes[0].source.kind, 'agent-team', '消息要有自己的来源标记（不冒充用户发言）')
})

test('只改 denyTools 也触发重建，且新会话上那名字真的被遮住', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  assert.ok(visibleTools(agents.calls[0].ctx).includes('plugin_manager'), '前置条件：第一版能看到它')

  await editAgent(root, { denyTools: ['plugin_manager'] })

  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.reused, false)
  assert.equal(agents.calls.length, 2)
  assert.equal(visibleTools(agents.calls[1].ctx).includes('plugin_manager'), false, '新会话上 plugin_manager 必须被真的遮住')
})

// ---------------------------------------------------------------------------
// Review Focus #1：没有身份的 Agent 不许存在
// ---------------------------------------------------------------------------

test('Review Focus #1：persona 是空串 / 只有空白 / 不是字符串 → { ok:false, reason:"empty-persona" }，且不建房', async () => {
  for (const persona of ['', '   ', '\n\t \r\n', 42, null, undefined]) {
    const agents = fakeAgents()
    const { rt, root } = await setupTeam({ agents, agent: { persona } })

    const result = await materialize(rt, TEAM, MEMBER)
    assert.equal(result.ok, false, `persona=${JSON.stringify(persona)} 必须被拒绝`)
    assert.equal(result.reason, 'empty-persona')
    assert.equal(agents.calls.length, 0, '被拒绝的物化绝不能建会话')
    assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null, '也不能留下半成品状态')
  }
})

// ---------------------------------------------------------------------------
// 异步 setup（T-2：契约允许返回 Promise）
// ---------------------------------------------------------------------------

test('异步 setup：等到 setup 真的跑完才写回（慢 setup 期间磁盘上仍是 null）', async () => {
  const agents = fakeAgents({ setupMode: 'async' })
  const { rt, root } = await setupTeam({ agents })

  let settled = false
  const running = materialize(rt, TEAM, MEMBER).then((value) => { settled = true; return value })

  // 让出若干轮事件循环：此刻最迟已经到了「create 已 resolve、setup 还在等」。无论走到
  // 哪一步，**磁盘上都不能先有 sessionId** —— 这是这条用例的不变式。
  for (let tick = 0; tick < 3; tick += 1) await new Promise((resolve) => { setImmediate(resolve) })
  assert.equal(settled, false, 'create 没 resolve 之前 materialize 不许返回')
  assert.ok(agents.calls.length <= 1, `此刻最多建了一条会话，实际 ${agents.calls.length}`)
  if (agents.calls.length === 1) assert.equal(agents.calls[0].finished, false, '前置条件：setup 此刻还没跑完')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null, 'setup 没跑完就不许写回 sessionId')

  const result = await running
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(agents.calls.length, 1)
  assert.equal(agents.calls[0].finished, true)
  const disk = await onDisk(root)
  assert.equal(disk.agents[MEMBER].sessionId, SESSION_1)
  assert.equal(disk.agents[MEMBER].runtimeSetup.personaHash, personaHash(disk.agents[MEMBER]))
})

test('setup 抛错 → { ok:false, reason:"create-failed" }，不写回，名册里不留半成品', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  // 让 setup 抛：capabilities 里放一个目录外的 id，`applyCapabilities` 会抛
  // `unknown-capability` —— 这是产品代码真的会抛的一条路径（不是替身造出来的）。
  await editAgent(root, { capabilities: ['files', 'no-such-capability'] })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'create-failed', '建会话那条链路上抛的错都归 create-failed')
  assert.match(String(result.detail), /no-such-capability/)
  assert.match(String(result.detail), /宿主/, '会话已经建出来这件事要说出来，不能假装什么都没建')
  assert.equal(agents.calls.length, 1, '会话确实建过（然后 setup 才失败）')

  const disk = await onDisk(root)
  assert.equal(disk.agents[MEMBER].sessionId, null, '失败的物化不能留下半成品状态')
  assert.equal(disk.agents[MEMBER].runtimeSetup, null)
  // 这条路径上宿主自己回滚、不交出 handle，所以本模块**没有**可交还的东西 ——
  // 不调用一次 `dispose` 才是诚实的（拿到了才交还，见下面两条用例）。
  assert.deepEqual(agents.disposed, [])
})

// ---------------------------------------------------------------------------
// 能力 ∩ denyTools：在建会话之前处理掉
// ---------------------------------------------------------------------------

test('能力 / deny 冲突：capabilities:["files"] + denyTools:["read"] → 拒绝，不建会话，不静默 ok', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { capabilities: ['files'], denyTools: ['read'] } })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false, '冲突不能静默成功')
  assert.equal(result.reason, 'denied-declared-tools')
  assert.deepEqual(result.conflicts, ['read'])
  assert.equal(result.detail, denyConflictsDetail(['read']))
  assert.equal(agents.calls.length, 0, '必须**在建会话之前**判定 —— 建完再拒绝会留下一个工具面不对的会话')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null)
})

test('能力 / deny 冲突：按目录顺序报出全部冲突名；无关的 deny 不算冲突', async () => {
  // files 的五个工具全被 deny：五个都要报出来，顺序取目录顺序。
  const all = toolsFor('files')
  const busy = fakeAgents()
  const first = await setupTeam({ agents: busy, agent: { capabilities: ['files'], denyTools: [...all].reverse() } })
  const result = await materialize(first.rt, TEAM, MEMBER)
  assert.equal(result.reason, 'denied-declared-tools')
  assert.deepEqual(result.conflicts, all)
  assert.equal(busy.calls.length, 0)

  // 无关的 deny（不在任何声明能力里）不影响准备阶段：放行，交给 restrict 那一层。
  const clean = fakeAgents()
  const second = await setupTeam({ agents: clean, agent: { capabilities: ['files'], denyTools: ['plugin_manager'] } })
  const ok = await materialize(second.rt, TEAM, MEMBER)
  assert.notEqual(ok.reason, 'denied-declared-tools')
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.equal(visibleTools(clean.calls[0].ctx).includes('plugin_manager'), false)
})

// ---------------------------------------------------------------------------
// 能力降级：没有定义就诚实地降级，并留下可观测的痕迹
// ---------------------------------------------------------------------------

test('没有定义提供方：能力工具全进 failed → 物化降级但可观测（runtimeSetup.degraded + failedTools）', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, '降级是可用的物化，不是失败')
  assert.deepEqual(result.degraded, [DEGRADED.CAPABILITY_TOOLS], JSON.stringify(result))
  assert.deepEqual(result.unknownTools, [])

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.degraded, [DEGRADED.CAPABILITY_TOOLS], '降级必须落盘，否则下次派活看不出工具面是空的')
  assert.deepEqual([...new Set(setup.failedTools.map(entry => entry.reason))], [FAIL_REASON.NO_DEFINITION])
  assert.deepEqual(setup.failedTools.map(entry => entry.name), [...toolsFor('files')])
  assert.deepEqual(setup.registeredTools, [])
  assert.equal(setup.toolSource, TOOL_SOURCE.NONE)
  // 人格照样挂上了：降级的是工具面，不是身份。
  assert.equal(agents.calls[0].ctx.systemPrompt.sections[0].name, IDENTITY_SECTION)
})

test('注入了 resolveTool：能力工具真的注册进该会话的 scope，runtimeSetup 记下实况', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.degraded, [])

  const visible = visibleTools(agents.calls[0].ctx)
  for (const name of toolsFor('files')) assert.ok(visible.includes(name), `${name} 应该在该会话的 scope 里`)

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.registeredTools, [...toolsFor('files')])
  assert.equal(setup.toolSource, TOOL_SOURCE.INJECTED)
  assert.deepEqual(setup.failedTools, [])
})

test('定义提供方是个容器（rt.tools 的 Map）：与 resolveTool 走同一条路，且 already-registered 记进 skipped', async () => {
  const agents = fakeAgents({ onCreate: ctx => { ctx.tools.register(definitionFor('read')) } })
  const { rt, root } = await setupTeam({ agents })
  rt.tools = new Map(toolsFor('files').map(name => [name, definitionFor(name)]))

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.degraded, [], '别人已经注册过的工具不算能力缺失')

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.registeredTools, toolsFor('files').filter(name => name !== 'read'))
  assert.deepEqual(setup.skippedTools, [{ name: 'read', reason: SKIP_REASON.ALREADY_REGISTERED }])
})

// ---------------------------------------------------------------------------
// deny 的落点：restrict 那一层的结果必须如实记录
// ---------------------------------------------------------------------------

test('denyTools 是纯全局名：真的被遮住，runtimeSetup 记下 denied，不降级', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { denyTools: ['plugin_manager'] }, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.degraded, [], JSON.stringify(result))
  assert.equal(visibleTools(agents.calls[0].ctx).includes('plugin_manager'), false)

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.deny.denied, ['plugin_manager'])
  assert.deepEqual(setup.deny.unknown, [])
})

test('denyTools 指到一个本 scope 自己注册的名字：runtimeSetup 记 unknown 并降级（Task 9 契约的消费者测试）', async () => {
  // 宿主侧：本会话建好时，`todo_write` 已经被另一处注册进这个 scope（在 setup 之前）。
  const agents = fakeAgents({ onCreate: ctx => { ctx.tools.register(definitionFor('todo_write')) } })
  const { rt, root } = await setupTeam({ agents, agent: { denyTools: ['todo_write'] }, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, 'deny 没遮住不是「不能物化」，但绝不能当成成功')
  assert.deepEqual(result.degraded, [DEGRADED.UNKNOWN_TOOLS], JSON.stringify(result))
  assert.deepEqual(result.unknownTools, ['todo_write'])
  assert.equal(visibleTools(agents.calls[0].ctx).includes('todo_write'), true, '前置条件：它确实还在')

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.degraded, [DEGRADED.UNKNOWN_TOOLS])
  assert.deepEqual(setup.deny.unknown, ['todo_write'])
  assert.deepEqual(setup.deny.denied, [])
})

// ---------------------------------------------------------------------------
// 失败分支：判别式结果，不抛异常
// ---------------------------------------------------------------------------

test('agents.create 抛错 → { ok:false, reason:"create-failed" }，名册一个字节都没变', async () => {
  const agents = fakeAgents({ failCreate: true })
  const { rt, root } = await setupTeam({ agents })
  const before = await readFile(teamPath(root, TEAM), 'utf8')

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'create-failed')
  assert.match(String(result.detail), /quota/)
  assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before, '失败的物化不许改名册')
})

test('团队不存在 / 名册里没有这个人 → 判别式失败，不抛异常', async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents })

  const missingTeam = await materialize(rt, 't_000000ff', MEMBER)
  assert.equal(missingTeam.ok, false)
  assert.equal(missingTeam.reason, 'team-not-found')

  const missingAgent = await materialize(rt, TEAM, 'a_000000ff')
  assert.equal(missingAgent.ok, false)
  assert.equal(missingAgent.reason, 'agent-not-found')
  assert.equal(agents.calls.length, 0)
})

test('rt 缺少必备能力（没有 agents.create）→ { ok:false, reason:"no-host" }，而不是 TypeError', async () => {
  const { rt } = await setupTeam()
  const result = await materialize({ ...rt, agents: {} }, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'no-host')
  assert.match(String(result.detail), /create/)
})

test('只读窗口（名册写不进去）→ { ok:false, reason:"read-only" }，且一条会话都不建', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  const { root } = base
  const before = await readFile(teamPath(root, TEAM), 'utf8')
  // 名册写入一律 read-only（另一个 DSH 窗口持有写权）。读面仍然正常。
  const rt = {
    ...base.rt,
    writeTeam: async () => { throw Object.assign(new Error('本窗口没有写权，拒绝写团队'), { code: 'read-only' }) },
  }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, 'read-only')
  assert.equal(agents.calls.length, 0, '写不回去的物化不能先建会话')
  assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before)
})

test('会话建好之后写权被抢：会话交还，名册不动，报 read-only（失败时不留半个状态）', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  const { root } = base
  const before = await readFile(teamPath(root, TEAM), 'utf8')
  // 探写放行（第 1 次），落盘那一次（第 2 次）被拒。
  failWritesAfter(base.rt, 1, Object.assign(new Error('本窗口没有写权，拒绝写团队'), { code: 'read-only' }))

  const result = await materialize(base.rt, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, 'read-only', '读不到写权就是 read-only，不是"写坏了"')
  assert.deepEqual(agents.disposed, [SESSION_1], '写不回去时，刚建出来的会话必须交还')
  assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before, '本窗口的名册一个字节都没动')
})

test('写回抛别的错（磁盘满了之类）→ { ok:false, reason:"write-failed" }，会话同样交还', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  failWritesAfter(base.rt, 1, Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))

  const result = await materialize(base.rt, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'write-failed')
  assert.match(String(result.detail), /ENOSPC/)
  assert.deepEqual(agents.disposed, [SESSION_1])
  assert.equal((await onDisk(base.root)).agents[MEMBER].sessionId, null)
})

// ---------------------------------------------------------------------------
// 并发
// ---------------------------------------------------------------------------

test('同一成员并发两次物化：只建一个会话，两次都指向它', async () => {
  const agents = fakeAgents({ setupMode: 'async' })
  const { rt, root } = await setupTeam({ agents })

  const [left, right] = await Promise.all([
    materialize(rt, TEAM, MEMBER),
    materialize(rt, TEAM, MEMBER),
  ])
  assert.equal(left.ok, true, JSON.stringify(left))
  assert.equal(right.ok, true, JSON.stringify(right))
  assert.equal(left.sessionId, right.sessionId, '并发物化必须收敛到同一条会话')
  assert.equal(agents.calls.length, 1, '不能因为并发建出两条会话（其中一条会变成无人拥有的孤儿）')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_1)
  assert.deepEqual([left.reused, right.reused].sort(), [false, true], '一次是新建，一次是复用')
})

test('两个成员并发物化：各建各的会话，互不串号，也不会把对方刚写下的 sessionId 冲掉', async () => {
  const agents = fakeAgents({ sessions: [SESSION_1, SESSION_2], setupMode: 'async' })
  const { rt, root } = await setupTeam({ agents })
  await addAgent(root, { id: BOB, name: 'Bob', persona: '你是前端。' })

  // 建立申请时让出事件循环：两次读-改-写若重叠，后写的那次会带着另一条成员的旧快照，
  // 把对方刚写下的 sessionId 抹回去。
  let writes = 0
  const original = rt.writeTeam
  rt.writeTeam = async (teamId, team) => {
    writes += 1
    await new Promise((resolve) => { setTimeout(resolve, 1) })
    return original(teamId, team)
  }

  const [alice, bob] = await Promise.all([materialize(rt, TEAM, MEMBER), materialize(rt, TEAM, BOB)])
  assert.equal(alice.ok, true, JSON.stringify(alice))
  assert.equal(bob.ok, true, JSON.stringify(bob))
  assert.notEqual(alice.sessionId, bob.sessionId)
  assert.equal(agents.calls.length, 2)
  assert.ok(writes >= 4, `建立申请至少写 4 次（两次探写 + 两次落盘），实际 ${writes}`)

  const disk = await onDisk(root)
  assert.equal(disk.agents[MEMBER].sessionId, alice.sessionId, 'Alice 的 sessionId 不能被 Bob 那次申请冲掉')
  assert.equal(disk.agents[BOB].sessionId, bob.sessionId)
})

// ---------------------------------------------------------------------------
// 目录本身：常量与目录表
// ---------------------------------------------------------------------------

test('目录常量与物化约定一致：IDENTITY_ORDER 是 10100，能力 id 唯一且每个都给工具', () => {
  assert.equal(IDENTITY_ORDER, 10100)
  const ids = CAPABILITIES.map(capability => capability.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const capability of CAPABILITIES) {
    assert.equal(typeof capability.id, 'string')
    assert.ok(capability.tools.length > 0, `${capability.id} 必须至少给一个工具`)
  }
})
