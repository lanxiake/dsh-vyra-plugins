/**
 * 物化（规格 §4.2 / §4.3）的行为测试：把团队里的一条 Agent 定义变成一个**活的 root Session**。
 *
 * 每条用例都通过产品导出面驱动（`materialize` / `personaHash` / `needsRematerialize` /
 * `agentOptionsOf` / …），真名册、真锁、真文件系统；只有宿主那一侧（`agents.create`）是
 * 替身 —— 那是唯一无法在 `node --test` 里真起的部分。
 *
 * 这一轮（fix round 1）新增的用例对应审查的九条 Important，各自在用例名里点了编号。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { IDENTITY_SECTION } from '../lib/constants.js'
import { CAPABILITIES, FAIL_REASON, SKIP_REASON, toolsFor } from '../lib/members/capabilities.js'
import {
  DEGRADED,
  IDENTITY_ORDER,
  MATERIALIZE_FAILURE,
  NOTE_SOURCE,
  RESTART_NOTE,
  TOOL_SOURCE,
  agentOptionsOf,
  canonicalCapabilityIds,
  denyConflictsDetail,
  hasIdentityContent,
  ignoredDenyNames,
  materialize,
  needsRematerialize,
  noteMessage,
  personaHash,
} from '../lib/members/materialize.js'
import { acquire } from '../lib/state/lock.js'
import { teamPath } from '../lib/state/paths.js'
import { __addAgent, emptyTeam, mutateTeam, readTeam, writeTeam } from '../lib/state/team.js'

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

/** 团队里**全局**存在的工具名 —— 替身里 `restrict` 只接受这些。 */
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
 * `restrict` 只认继承层名字、本 scope 注册会遮蔽同名全局、`register` 校验 `output.render`。
 */
function fakeAgentCtx({ global = GLOBAL_TOOLS, session = {} } = {}) {
  const registered = []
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
        for (const name of filter?.deny ?? []) denied.add(name)
        return () => {}
      },
    },
  }
  return { ctx, registered, denied, globalNames, ownNames }
}

/**
 * `agents` 服务的替身。
 *
 * - `calls`：每次 create 一条 `{ options, ctx, finished, sessionId }`；
 * - `disposed`：被交还的 sessionId（失败路径必须在这里出现）；
 * - `followups`：所有被投出去的消息 `{ sessionId, message }`；
 * - `onCreate(ctx)`：宿主侧钩子（会话建好、setup 之前），用来模拟"别的模块先在 scope 里放了东西"；
 * - `onSetup(ctx)`：setup **之后**、create resolve 之前的表情（模拟"宿主在 setup 后失败"）。
 */
function fakeAgents({ sessions = [SESSION_1, SESSION_2], setupMode = 'sync', failCreate = false, onCreate, onSetup } = {}) {
  const calls = []
  const resumes = []
  const live = new Map()
  const disposed = []
  const followups = []
  let next = 0
  const makeAgent = (sessionId) => ({
    id: sessionId,
    followup: (message) => { followups.push({ sessionId, message }) },
  })
  return {
    calls,
    live,
    disposed,
    followups,
    async call(options) {
      const call = { options, sessionId: undefined, ctx: undefined, finished: false }
      call.sessionId = sessions[next]
      if (call.sessionId === undefined) throw new Error('fake: ran out of session ids')
      next += 1
      calls.push(call)
      const made = fakeAgentCtx({ session: { id: call.sessionId } })
      call.ctx = made.ctx
      if (typeof onCreate === 'function') await onCreate(call.ctx)
      if (setupMode === 'async') await new Promise((resolve) => { setTimeout(resolve, 5) })
      await options.setup?.(call.ctx, { id: call.sessionId })
      call.finished = true
      if (typeof onSetup === 'function') await onSetup(call.ctx, call.sessionId)
      const agent = makeAgent(call.sessionId)
      const handle = { agent, dispose: async () => { disposed.push(call.sessionId); live.delete(call.sessionId) } }
      // `live` 里放**同一个**对象：`agents.get` 与 create 返回的是同一个实例（§4.5）。
      live.set(call.sessionId, agent)
      return handle
    },
    async create(options) {
      if (failCreate) throw new Error('host refused: quota')
      return this.call(options)
    },
    /**
     * 模拟宿主 `agents.resume({ resumeSessionId, agentOptions, setup })`：
     * 复用那条**已有会话**（不再消耗新 id），并记录一次 resume。
     */
    async resume(options) {
      const call = { options, sessionId: options.resumeSessionId, ctx: undefined, finished: false }
      calls.push(call)
      resumes.push(options.resumeSessionId)
      const made = fakeAgentCtx({ session: { id: call.sessionId } })
      call.ctx = made.ctx
      if (typeof onCreate === 'function') await onCreate(call.ctx)
      await options.setup?.(call.ctx, { id: call.sessionId })
      call.finished = true
      if (typeof onSetup === 'function') await onSetup(call.ctx, call.sessionId)
      const agent = makeAgent(call.sessionId)
      const handle = { agent, dispose: async () => { disposed.push(call.sessionId); live.delete(call.sessionId) } }
      live.set(call.sessionId, agent)
      return handle
    },
    resumes,
    get(sessionId) {
      return live.get(sessionId)
    },
    drop(sessionId) {
      live.delete(sessionId)
    },
  }
}

// ---------------------------------------------------------------------------
// rt 装配：真名册 + 真锁，只有 agents 是替身
// ---------------------------------------------------------------------------

/** 建一个「本进程持有写权」的数据根目录（走产品代码 `acquire`）。 */
async function writableRoot() {
  const root = await tempRoot()
  await mkdir(join(root, 'teams'), { recursive: true })
  const result = await acquire(root, { jitter: 0 })
  assert.equal(result.readOnly, false, '测试前置条件：本进程应拿到写权')
  return root
}

/**
 * 把一个成员落在磁盘上，返回驱动物化所需的 `rt`。
 *
 * `rt.mutateTeam` 指向**真实**的 `state/team.js` `mutateTeam`（真正的 `withTeamLock`），
 * 除非用例显式关掉（`transactional: false`）来测降级。
 */
async function setupTeam({ agent = {}, agents = fakeAgents(), tools = false, transactional = true } = {}) {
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
    ...(transactional ? { mutateTeam: (teamId, fn) => mutateTeam(root, teamId, fn) } : {}),
    workspacePathOf: teamId => (teamId === TEAM ? WORKSPACE : join('C:', 'work', 'agent-team', teamId)),
    ...(tools === true ? { resolveTool: name => definitionFor(name) } : {}),
  }
  return { root, rt }
}

/** 在磁盘上再加一个成员。 */
async function addAgent(root, spec) {
  const team = await onDisk(root)
  const added = __addAgent(team, spec)
  assert.equal(added.ok, true, JSON.stringify(added))
  await writeTeam(root, TEAM, team)
}

/** 磁盘上的团队（每次断言都从这里读）。 */
const onDisk = root => readTeam(root, TEAM)

/** 在磁盘上改一处成员定义（模拟面板编辑：走真实的 `mutateTeam`）。 */
async function editAgent(root, patch) {
  await mutateTeam(root, TEAM, (team) => {
    Object.assign(team.agents[MEMBER], patch)
  })
  return (await onDisk(root)).agents[MEMBER]
}

/** 一个会话可见的工具名。 */
const visibleTools = ctx => ctx.tools.schemas().map(entry => entry.name)

/**
 * 把落盘前 `passThrough` 次写入放行，之后一律按 `error` 失败。
 * 探写在 `mutateTeam` 下算第一次，落盘算第二次 —— 所以 `1` 就是"会话建好之后写权没了"。
 */
function failWritesAfter(rt, passThrough, error) {
  let writes = 0
  const original = rt.mutateTeam
  rt.mutateTeam = async (teamId, fn) => {
    writes += 1
    if (writes > passThrough) throw error
    return original(teamId, fn)
  }
}

// ---------------------------------------------------------------------------
// 纯函数：hash / 复用判据 / agentOptions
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

  assert.equal(personaHash({ ...base }), h)
  assert.equal(personaHash({ ...base, capabilities: ['web', 'files'] }), h)
  assert.equal(personaHash({ ...base, capabilities: ['files', 'web', 'files'] }), h)
  assert.equal(personaHash({ ...base, denyTools: ['plugin_manager', 'plugin_manager'] }), h)

  assert.notEqual(personaHash({ ...base, persona: '你是前端。' }), h)
  assert.notEqual(personaHash({ ...base, capabilities: ['files'] }), h)
  assert.notEqual(personaHash({ ...base, denyTools: [] }), h)
  assert.notEqual(personaHash({ ...base, model: { provider: 'deepseek', model: 'deepseek-reasoner' } }), h)
  assert.notEqual(personaHash({ ...base, model: null }), h)
  assert.equal(personaHash({ ...base, name: 'Alice2', role: '前端' }), h, '展示字段不参与')
  assert.notEqual(
    personaHash({ ...base, capabilities: ['files', 'shell'] }),
    personaHash({ ...base, capabilities: ['filesshell'] }),
  )
  assert.notEqual(personaHash({ ...base, persona: '你是后端。 ' }), h, '人格只差一个空格也是另一份定义')
})

test('I-1 personaHash 覆盖宿主的全部 agentOptions（provider/model/reasoningEffort/maxTokens）', () => {
  const base = { persona: '你是后端。', capabilities: ['files'], denyTools: [], model: { provider: 'p', model: 'm' } }
  const h = personaHash(base)
  // 这四个都是宿主会采纳的运行时配置，改了必须重建。
  assert.notEqual(personaHash({ ...base, model: { provider: 'q', model: 'm' } }), h)
  assert.notEqual(personaHash({ ...base, reasoningEffort: 'high' }), h)
  assert.notEqual(personaHash({ ...base, maxTokens: 1000 }), h)
  // 规格 §3.2 只写了 `model: {provider, model}`；用户把这两个写进 model 里同样要生效 ——
  // 而且要与顶层写法算出**同一个** hash（它们是同一个宿主选项的两种写法）。
  assert.equal(personaHash({ ...base, model: { provider: 'p', model: 'm', reasoningEffort: 'high' } }),
    personaHash({ ...base, model: { provider: 'p', model: 'm' }, reasoningEffort: 'high' }))
  assert.equal(personaHash({ ...base, model: { provider: 'p', model: 'm', maxTokens: 1000 } }),
    personaHash({ ...base, model: { provider: 'p', model: 'm' }, maxTokens: 1000 }))
  // 空串 / null 与"没设"等价（宿主要么不认，要么当缺省）。
  assert.equal(personaHash({ ...base, reasoningEffort: '' }), h)
  assert.equal(personaHash({ ...base, reasoningEffort: null }), h)
})

test('I-1 agentOptionsOf 只交出宿主认得的四个键，其它丢弃并报告（不假装生效）', () => {
  assert.deepEqual(agentOptionsOf({ model: { provider: 'p', model: 'm' } }), {
    options: { provider: 'p', model: 'm' },
    dropped: [],
  })
  // model 里塞了宿主不认识的键：丢弃并报告，绝不展开成 agentOptions。
  const noisy = agentOptionsOf({ model: { provider: 'p', model: 'm', temperature: 0.7, reasoningEffort: 'low' } })
  assert.deepEqual(noisy.options, { provider: 'p', model: 'm', reasoningEffort: 'low' })
  assert.deepEqual(noisy.dropped, ['model.temperature'])
  // 顶层的 maxTokens 生效；形状不对（0 / 负数 / 小数 / 字符串）当没给并报告。
  assert.deepEqual(agentOptionsOf({ model: { provider: 'p', model: 'm' }, maxTokens: 2048 }).options,
    { provider: 'p', model: 'm', maxTokens: 2048 })
  for (const bad of [0, -1, 1.5, '2048', Number.NaN]) {
    const result = agentOptionsOf({ model: {}, maxTokens: bad })
    assert.equal(result.options.maxTokens, undefined, `maxTokens=${String(bad)} 不该交给宿主`)
    assert.deepEqual(result.dropped, ['maxTokens'])
  }
  // model 不是对象：当没有模型配置，不炸。
  assert.deepEqual(agentOptionsOf({ model: null }).options, {})
  assert.deepEqual(agentOptionsOf({}).options, {})
})

test('N-4 needsRematerialize 与 personaHash 用**同一个**规范化：顺序不同但集合相同 → 不重建', () => {
  const agent = { persona: '你是后端。', capabilities: ['files', 'web'], denyTools: [] }
  const hash = personaHash(agent)
  // 名册里记的顺序与声明顺序不同：同一份定义，不该重建。
  // （早先 `capabilityIds` 用声明原序比较、hash 用排序后的，这一条会让**每次派活都重建会话**。）
  for (const recorded of [['files', 'web'], ['web', 'files']]) {
    const withSetup = { ...agent, runtimeSetup: { personaHash: hash, capabilityIds: recorded } }
    assert.equal(needsRematerialize(withSetup), false, `capabilityIds=${JSON.stringify(recorded)} 不该触发重建`)
  }
  // 集合真的不同 → 必须重建。
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { personaHash: hash, capabilityIds: ['files'] } }), true)
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { personaHash: hash, capabilityIds: ['files', 'shell'] } }), true)
})

test('N-4 规范化是唯一真相源：canonicalCapabilityIds 与 personaHash 对顺序/重复的处理一致', () => {
  // hash 对顺序与重复都不敏感……
  assert.equal(personaHash({ persona: 'p', capabilities: ['web', 'files'] }), personaHash({ persona: 'p', capabilities: ['files', 'web', 'files'] }))
  // ……而规范化函数给出的正是那个"与顺序无关"的形式。
  assert.deepEqual(canonicalCapabilityIds(['web', 'files', 'web']), ['files', 'web'])
  assert.deepEqual(canonicalCapabilityIds(undefined), [])
  assert.deepEqual(canonicalCapabilityIds(['a', '', 42]), ['a'])
})

test('needsRematerialize：runtimeSetup 缺失 / hash 不一致 / capabilityIds 不一致（I-5）都要重建', () => {
  const agent = { persona: '你是后端。', capabilities: ['files'], denyTools: [], model: null }
  const hash = personaHash(agent)
  assert.equal(needsRematerialize(agent), true, 'runtimeSetup 为 null')
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: {} }), true)
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { personaHash: 'stale', capabilityIds: ['files'] } }), true)

  const good = { personaHash: hash, capabilityIds: ['files'] }
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: good }), false)
  // 规格 §4.3 明写的第二条：capabilityIds 不一致就不复用。
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { ...good, capabilityIds: [] } }), true)
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { ...good, capabilityIds: ['web'] } }), true)
  assert.equal(needsRematerialize({ ...agent, runtimeSetup: { ...good, capabilityIds: undefined } }), true)
  // 顺序**不是**判据（N-4：与 hash 用同一个规范化）：集合相同就不重建。
  assert.equal(needsRematerialize({
    ...agent,
    capabilities: ['files', 'web'],
    runtimeSetup: { personaHash: personaHash({ ...agent, capabilities: ['files', 'web'] }), capabilityIds: ['web', 'files'] },
  }), false)
})

test('M-2 hasIdentityContent：零宽字符不算身份，emoji 算', () => {
  for (const value of ['', '   ', '\n\t \r\n', '\u3000', '\u200b', '\u200d', '\ufeff', 42, null, undefined]) {
    assert.equal(hasIdentityContent(value), false, `${JSON.stringify(value)} 不该算有身份`)
  }
  for (const value of ['你是后端。', 'a', '1', '😀', '🤖', 'x\u200b']) {
    assert.equal(hasIdentityContent(value), true, `${JSON.stringify(value)} 应该算有身份`)
  }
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
  assert.equal(result.verified, true, '有 agents.get 且会话由我们建出 → 已确认')
  assert.deepEqual(result.degraded, [], 'files 的五个工具都有定义，不该降级')

  const [call] = agents.calls
  assert.deepEqual(call.options.meta, { cwd: WORKSPACE }, '会话必须落在团队工作区')
  assert.equal(typeof call.options.setup, 'function', '人格只能通过 setup 挂上去（§4.2）')

  const sections = call.ctx.systemPrompt.sections
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, IDENTITY_SECTION)
  assert.equal(sections[0].order, 10100)
  assert.equal(IDENTITY_SECTION, 'agent-team:identity')
  // 静态人格段 = persona + 回答通道说明（没这句话，模型不知道自己说的话用户看不见）。
  const identityText = sections[0].text()
  assert.ok(identityText.startsWith('你负责把 auth 模块拆出来，先读再改。'), identityText)
  assert.match(identityText, /team_post/u)
})

test('首次物化：sessionId 与 runtimeSetup 真的写到了磁盘（不是只改内存）', async () => {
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
  assert.equal(disk.agents[MEMBER].persona, '你负责把 auth 模块拆出来，先读再改。')
})

test('I-1 物化把 agentOptions 显式交给宿主，并把**实际传出去的那份**记进 runtimeSetup', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({
    agents,
    // `lib/state/team.js` 的 newAgent 只保留它认识的字段（`maxTokens` 不在其中），所以这里
    // 用规格 §3.2 的自然写法（`model: { provider, model }`）+ 顶层 `reasoningEffort`，并把
    // `maxTokens` 放进 `model`（`agentOptionsOf` 两种位置都认）。
    agent: { model: { provider: 'deepseek', model: 'deepseek-chat', temperature: 0.3, maxTokens: 4096 }, reasoningEffort: 'high' },
  })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))

  const sent = agents.calls[0].options.agentOptions
  assert.deepEqual(sent, { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high', maxTokens: 4096 },
    '宿主只认这四个键，一个都不许多、一个都不许少')
  assert.equal(Object.hasOwn(sent, 'temperature'), false, '宿主读不到的键不能被塞进去假装生效')

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.agentOptions, sent, '面板要能对照"我以为的"与"宿主拿到的"')
  assert.equal(result.degraded.includes(DEGRADED.DROPPED_FIELDS), true, '丢弃必须以降级的形式说出来')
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

test('I-8 没有 agents.get 时：复用仍然成立，但结果显式标 verified:false 并降级', async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)

  // 宿主没有活体注册表（旧版本 / 替身）：拿不到证据。
  const noRegistry = { ...rt, agents: { create: agents.create.bind(agents) } }
  const again = await materialize(noRegistry, TEAM, MEMBER)
  assert.equal(again.ok, true, '没有反证时按名册信任（否则每次都重建）')
  assert.equal(again.reused, true)
  assert.equal(again.verified, false, '必须承认"没被确认"，不能报一个普通的成功')
  assert.equal(again.degraded.includes(DEGRADED.NO_LIVE_REGISTRY), true)
  assert.match(again.warnings.join('\n'), /无法确认/)
})

test('会话已经不在了（重启）：先 resume 那条旧会话，而不是新建一条', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  const first = await materialize(rt, TEAM, MEMBER)
  assert.equal(first.ok, true)

  agents.drop(SESSION_1) // 宿主重启：活体注册表空了，但盘上的会话日志还在。

  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.sessionId, SESSION_1, '★ 必须恢复名册里那条旧会话，不能换新 id')
  assert.equal(second.reused, true, 'resume 成功 = 沿用旧会话（等价于复用）')
  assert.deepEqual(agents.resumes, [SESSION_1], '先试 resume')
  assert.equal(agents.calls.length, 2, '只 resume 了一次，没有新建')
  assert.equal(agents.calls[1].options.resumeSessionId, SESSION_1)
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_1)
  assert.deepEqual(agents.followups, [], '旧会话被恢复成活体，没有"换地方"的说明')
})

test('resume 明确说会话不存在：回落到新建一条', async () => {
  const agents = fakeAgents()
  const missing = Object.assign(Object.create(agents), {
    async resume() {
      const error = new Error('session "s_old" not found')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    },
  })
  const { rt, root } = await setupTeam({ agents: missing })
  const first = await materialize(rt, TEAM, MEMBER)
  assert.equal(first.ok, true)

  agents.drop(SESSION_1)
  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.sessionId, SESSION_2, '会话确实没了 → 才新建')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_2)
})

// ---------------------------------------------------------------------------
// 定义变了 → 重建
// ---------------------------------------------------------------------------

test('改 persona：新建会话、旧会话收到恰好一条说明，名册指向新会话', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, tools: true })

  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  const edited = await editAgent(root, { persona: '你现在负责前端。' })
  assert.equal(needsRematerialize(edited), true)

  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.reused, false)
  assert.equal(second.sessionId, SESSION_2)
  assert.equal(agents.calls.length, 2, '定义变了必须新建会话（§4.3）')
  assert.ok(agents.calls[1].ctx.systemPrompt.sections[0].text().startsWith('你现在负责前端。'))

  assert.equal(agents.followups.length, 1, '旧会话必须收到恰好一条说明')
  const [note] = agents.followups
  assert.equal(note.sessionId, SESSION_1)
  assert.equal(note.message.content[0].text, RESTART_NOTE(SESSION_2))
  assert.deepEqual(note.message.source, NOTE_SOURCE)
})

test('C-1 说明的措辞只说本模块做到的事：不承诺 stopping 已写、也不承诺"已停止"', async () => {
  const text = RESTART_NOTE('s_new')
  assert.match(text, /s_new/, '必须指出新会话')
  assert.match(text, /名册/, '能兑现的只有"名册已指向新会话"这一条')
  // 本模块**没有**写 stopping、也没有把旧会话从可派单集合里摘掉（那是 Task 14 的职责），
  // 所以措辞里不许出现这两件事的完成态。
  assert.doesNotMatch(text, /已停止|stopping|已置停/, '不能声称一个本模块没做的动作')
})

test('C-1 宿主在第 3 次重建时拒绝建会话：旧会话**没有**收到"已重启"的说明', async () => {
  // 重启后应先 resume 那条旧会话（不当成"死会话→新建"）。这条用例要测的是
  // "建会话失败"分支：所以 fakeAgents 不给 resume，让它走 create 路径，
  // 且只有两个 session id 可用 —— 第三次重建时无 id 可给。
  const agents = fakeAgents({ sessions: [SESSION_1, SESSION_2] })
  delete agents.resume
  const { rt, root } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  agents.drop(SESSION_1)
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true) // 重建到 SESSION_2
  const notesBefore = agents.followups.length

  // 定义又改了，但宿主已经没有会话 id 可用（= 建会话失败）。
  await editAgent(root, { persona: '第三次。' })
  const third = await materialize(rt, TEAM, MEMBER)
  assert.equal(third.ok, false, JSON.stringify(third))
  assert.equal(third.reason, MATERIALIZE_FAILURE.CREATE_FAILED)
  assert.equal(agents.followups.length, notesBefore, '新会话没建成，就一个字都不能对旧会话说')
  // 名册仍然指向 SESSION_2（失败不留半成品）。
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_2)
})

test('C-1 setup 在会话建好之后抛错：不写回、不发说明，detail 说出"拿不到 handle"', async () => {
  const agents = fakeAgents({ onSetup: () => { throw new Error('host aborted during setup') } })
  const { rt, root } = await setupTeam({ agents })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, MATERIALIZE_FAILURE.CREATE_FAILED)
  assert.match(String(result.detail), /拿不到 handle/, '必须承认本模块无法交还这条会话')
  assert.deepEqual(agents.followups, [], '什么都没建成，别对任何会话说"已重启"')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null)
  assert.deepEqual(agents.disposed, [], '宿主自己回滚；本模块没拿到 handle，不能假称交还过')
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
  assert.equal(visibleTools(agents.calls[1].ctx).includes('plugin_manager'), false)
})

test('I-5 只改 runtimeSetup.capabilityIds（手改名册）也会触发重建', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  const tampered = await onDisk(root)
  tampered.agents[MEMBER].runtimeSetup.capabilityIds = ['web']
  await writeTeam(root, TEAM, tampered)
  assert.equal(needsRematerialize((await onDisk(root)).agents[MEMBER]), true)

  const second = await materialize(rt, TEAM, MEMBER)
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.reused, false)
  assert.equal(agents.calls.length, 2)
})

// ---------------------------------------------------------------------------
// Review Focus #1：没有身份的 Agent 不许存在
// ---------------------------------------------------------------------------

test('Review Focus #1：空 / 空白 / 零宽字符 / 非字符串 persona → empty-persona，且不建房', async () => {
  for (const persona of ['', '   ', '\n\t \r\n', '\u3000', '\u200b', '\u200d', 42, null, undefined]) {
    const agents = fakeAgents()
    const { rt, root } = await setupTeam({ agents, agent: { persona } })

    const result = await materialize(rt, TEAM, MEMBER)
    assert.equal(result.ok, false, `persona=${JSON.stringify(persona)} 必须被拒绝`)
    assert.equal(result.reason, MATERIALIZE_FAILURE.EMPTY_PERSONA)
    assert.equal(agents.calls.length, 0, '被拒绝的物化绝不能建会话')
    assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null)
  }
  // emoji 是身份，必须放行。
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents, agent: { persona: '🤖' } })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
})

// ---------------------------------------------------------------------------
// 异步 setup（T-2）
// ---------------------------------------------------------------------------

test('异步 setup：等到 setup 真的跑完才写回（慢 setup 期间磁盘上仍是 null）', async () => {
  const agents = fakeAgents({ setupMode: 'async' })
  const { rt, root } = await setupTeam({ agents })

  let settled = false
  const running = materialize(rt, TEAM, MEMBER).then((value) => { settled = true; return value })

  for (let tick = 0; tick < 3; tick += 1) await new Promise((resolve) => { setImmediate(resolve) })
  assert.equal(settled, false, 'create 没 resolve 之前 materialize 不许返回')
  assert.ok(agents.calls.length <= 1)
  if (agents.calls.length === 1) assert.equal(agents.calls[0].finished, false, '前置条件：setup 此刻还没跑完')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null, 'setup 没跑完就不许写回 sessionId')

  const result = await running
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(agents.calls[0].finished, true)
  const disk = await onDisk(root)
  assert.equal(disk.agents[MEMBER].sessionId, SESSION_1)
  assert.equal(disk.agents[MEMBER].runtimeSetup.personaHash, personaHash(disk.agents[MEMBER]))
})

// ---------------------------------------------------------------------------
// 能力
// ---------------------------------------------------------------------------

test('能力 / deny 冲突：capabilities:["files"] + denyTools:["read"] → 拒绝，不建会话，不静默 ok', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { capabilities: ['files'], denyTools: ['read'] } })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false, '冲突不能静默成功')
  assert.equal(result.reason, MATERIALIZE_FAILURE.DENIED_DECLARED_TOOLS)
  assert.deepEqual(result.conflicts, ['read'])
  assert.equal(result.detail, denyConflictsDetail(['read']))
  assert.equal(agents.calls.length, 0, '必须**在建会话之前**判定')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, null)
})

test('能力 / deny 冲突：按目录顺序报出全部冲突名；无关的 deny 不算冲突', async () => {
  const all = toolsFor('files')
  const busy = fakeAgents()
  const first = await setupTeam({ agents: busy, agent: { capabilities: ['files'], denyTools: [...all].reverse() } })
  const result = await materialize(first.rt, TEAM, MEMBER)
  assert.equal(result.reason, MATERIALIZE_FAILURE.DENIED_DECLARED_TOOLS)
  assert.deepEqual(result.conflicts, all)
  assert.equal(busy.calls.length, 0)

  const clean = fakeAgents()
  const second = await setupTeam({ agents: clean, agent: { capabilities: ['files'], denyTools: ['plugin_manager'] } })
  const ok = await materialize(second.rt, TEAM, MEMBER)
  assert.notEqual(ok.reason, MATERIALIZE_FAILURE.DENIED_DECLARED_TOOLS)
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.equal(visibleTools(clean.calls[0].ctx).includes('plugin_manager'), false)
})

test('I-2 capabilities: [] 不拒绝，但绝不能静默成功：degraded 里有 no-capabilities 并落盘', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { capabilities: [] } })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, '空能力是合法需求（新建成员还没配），不是错误')
  assert.equal(result.degraded.includes(DEGRADED.NO_CAPABILITIES), true, JSON.stringify(result))
  assert.match(result.warnings.join('\n'), /一个能力工具都没有/)

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.ok((setup.degraded ?? []).includes(DEGRADED.NO_CAPABILITIES), '必须落盘，否则面板看不出它是空壳')
})

test('I-6 denyTools 里写了目录里不存在的名字：degraded + 可见原因（不再四面全空）', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { denyTools: ['plugin_managr'] } })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true)
  assert.equal(result.degraded.includes(DEGRADED.IGNORED_DENY), true, JSON.stringify(result))
  assert.match(result.warnings.join('\n'), /plugin_managr/)
  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.ok((setup.degraded ?? []).includes(DEGRADED.IGNORED_DENY))
  // 它不会被当成"被遮住了"。
  assert.deepEqual(setup.deny.unknown.includes('plugin_managr') || setup.deny.denied.includes('plugin_managr'), false)
})

test('I-6 ignoredDenyNames：本平台不存在的工具名（win32 上写 bash）也进 ignored', () => {
  assert.deepEqual(ignoredDenyNames({ denyTools: ['bash'] }, 'win32'), ['bash'])
  assert.deepEqual(ignoredDenyNames({ denyTools: ['bash'] }, 'linux'), [])
  assert.deepEqual(ignoredDenyNames({ denyTools: ['pwsh'] }, 'linux'), ['pwsh'])
  // 目录里的工具（不论是否声明）都算"可能出现"，不算打错字。
  assert.deepEqual(ignoredDenyNames({ capabilities: [], denyTools: ['read'] }, 'win32'), [])
  assert.deepEqual(ignoredDenyNames({ denyTools: [] }, 'win32'), [])
})

// ---------------------------------------------------------------------------
// 能力降级：没有定义就诚实地降级
// ---------------------------------------------------------------------------

test('没有定义提供方：能力工具全进 failed → 降级但可观测（runtimeSetup.degraded + failedTools）', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, '降级是可用的物化，不是失败')
  assert.equal(result.degraded.includes(DEGRADED.CAPABILITY_TOOLS), true, JSON.stringify(result))

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.ok(setup.degraded.includes(DEGRADED.CAPABILITY_TOOLS))
  assert.deepEqual([...new Set(setup.failedTools.map(entry => entry.reason))], [FAIL_REASON.NO_DEFINITION])
  assert.deepEqual(setup.failedTools.map(entry => entry.name), [...toolsFor('files')])
  assert.deepEqual(setup.registeredTools, [])
  assert.equal(setup.toolSource, TOOL_SOURCE.NONE)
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

test('定义提供方是个容器（rt.tools 的 Map）：already-registered 记进 skipped', async () => {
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
// deny 的落点：restrict 那一层的结果必须如实记录，且 ok:false 要被接住
// ---------------------------------------------------------------------------

test('denyTools 是纯全局名：真的被遮住，runtimeSetup 记下 denied', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { denyTools: ['plugin_manager'] }, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(visibleTools(agents.calls[0].ctx).includes('plugin_manager'), false)

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.deny.denied, ['plugin_manager'])
  assert.deepEqual(setup.deny.unknown, [])
  // `plugin_manager` 不在能力目录里（它是宿主的全局工具），所以准备阶段会把它报成
  // "目录外、本插件无法预先确认"；会话建完之后 `restrict` 给出了确定答案（已遮住）。
  // 两个事实都该在：前者是建会话前的判断，后者是建会话后的实测。
  assert.ok((setup.degraded ?? []).includes(DEGRADED.IGNORED_DENY))
  assert.deepEqual(result.unknownTools, [], '被遮住的不是 unknown')
})

test('denyTools 指到一个本 scope 自己注册的名字：记 unknown、降级，并给出一条告警（I-9）', async () => {
  const agents = fakeAgents({ onCreate: ctx => { ctx.tools.register(definitionFor('todo_write')) } })
  const { rt, root } = await setupTeam({ agents, agent: { denyTools: ['todo_write'] }, tools: true })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, 'deny 没遮住不是"不能物化"，但绝不能当成普通成功')
  assert.equal(result.degraded.includes(DEGRADED.UNKNOWN_TOOLS), true, JSON.stringify(result))
  assert.deepEqual(result.unknownTools, ['todo_write'])
  assert.match(result.warnings.join('\n'), /todo_write/, 'Task 9 契约：ok:false 要记进 runtimeSetup **并告警**')

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.deepEqual(setup.deny.unknown, ['todo_write'])
  assert.deepEqual(setup.deny.denied, [])
})

test('I-9 rt.warn 没接上时告警降级到 console.warn（不在真机上凭空消失）', async () => {
  const agents = fakeAgents({ onCreate: ctx => { ctx.tools.register(definitionFor('todo_write')) } })
  const { rt } = await setupTeam({ agents, agent: { denyTools: ['todo_write'] }, tools: true })
  const calls = []
  const original = console.warn
  console.warn = (...args) => { calls.push(args.join(' ')) }
  try {
    const result = await materialize(rt, TEAM, MEMBER)
    assert.equal(result.ok, true)
    assert.equal(result.warnings.some(line => /deny/.test(line)), true, '结果里必须带警告')
  } finally {
    console.warn = original
  }
})

// ---------------------------------------------------------------------------
// 写权与事务
// ---------------------------------------------------------------------------

test('只读窗口（名册写不回去）→ read-only，且一条会话都不建', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  const before = await readFile(teamPath(base.root, TEAM), 'utf8')
  const rt = {
    ...base.rt,
    mutateTeam: async () => { throw Object.assign(new Error('本窗口没有写权，拒绝写团队'), { code: 'read-only' }) },
  }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, MATERIALIZE_FAILURE.READ_ONLY)
  assert.equal(agents.calls.length, 0, '写不回去的物化不能先建会话')
  assert.equal(await readFile(teamPath(base.root, TEAM), 'utf8'), before)
})

test('会话建好之后写权被抢：会话交还，名册不动，报 read-only', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  const before = await readFile(teamPath(base.root, TEAM), 'utf8')
  failWritesAfter(base.rt, 1, Object.assign(new Error('本窗口没有写权，拒绝写团队'), { code: 'read-only' }))

  const result = await materialize(base.rt, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, MATERIALIZE_FAILURE.READ_ONLY)
  assert.deepEqual(agents.disposed, [SESSION_1], '写不回去时，刚建出来的会话必须交还')
  assert.equal(await readFile(teamPath(base.root, TEAM), 'utf8'), before)
})

test('落盘抛别的错（磁盘满了）→ write-failed，会话同样交还', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  failWritesAfter(base.rt, 1, Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))

  const result = await materialize(base.rt, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, MATERIALIZE_FAILURE.WRITE_FAILED)
  assert.match(String(result.detail), /ENOSPC/)
  assert.deepEqual(agents.disposed, [SESSION_1])
  assert.equal((await onDisk(base.root)).agents[MEMBER].sessionId, null)
})

test('I-3 没有 mutateTeam 时降级为 writeTeam，并记 no-transaction（不假装事务成立）', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, transactional: false })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.degraded.includes(DEGRADED.NO_TRANSACTION), true, JSON.stringify(result))
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_1)
})

test('I-3 落盘走的是 mutateTeam（与调度器共用 withTeamLock），不是整份 writeTeam', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  const used = []
  rt: {
    const wrapped = {
      ...base.rt,
      mutateTeam: (teamId, fn) => { used.push('mutate'); return base.rt.mutateTeam(teamId, fn) },
      writeTeam: () => { used.push('write'); throw new Error('物化不该直接 writeTeam') },
    }
    const result = await materialize(wrapped, TEAM, MEMBER)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(used, ['mutate', 'mutate'], '一次探写 + 一次落盘，都是 mutateTeam')
  }
})

// ---------------------------------------------------------------------------
// 并发与跨模块写者（I-3 真正要守的东西）
// ---------------------------------------------------------------------------

test('同一成员并发两次物化：只建一个会话，两次都指向它', async () => {
  const agents = fakeAgents({ setupMode: 'async' })
  const { rt, root } = await setupTeam({ agents })

  const [left, right] = await Promise.all([materialize(rt, TEAM, MEMBER), materialize(rt, TEAM, MEMBER)])
  assert.equal(left.ok, true, JSON.stringify(left))
  assert.equal(right.ok, true, JSON.stringify(right))
  assert.equal(left.sessionId, right.sessionId, '并发物化必须收敛到同一条会话')
  assert.equal(agents.calls.length, 1, '不能因为并发建出两条会话')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_1)
  assert.deepEqual([left.reused, right.reused].sort(), [false, true])
})

test('I-3 在 create 的 await 期间，另一个模块改名册：不能被这次物化覆盖', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  // 模拟调度器：在物化的 create 还在 await 时，用**真** mutateTeam 改另一个成员。
  let injected = false
  const original = agents.call.bind(agents)
  agents.create = async (options) => {
    const pending = original(options)
    if (!injected) {
      injected = true
      await mutateTeam(root, TEAM, (team) => { team.agents[LEAD].role = '被调度器改过的角色' })
    }
    return pending
  }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  const disk = await onDisk(root)
  assert.equal(disk.agents[LEAD].role, '被调度器改过的角色', '别的模块的改动不能被整份覆盖回去')
  assert.equal(disk.agents[MEMBER].sessionId, SESSION_1, '我们的结果仍然落盘')
})

test('两个成员并发物化：各建各的会话，互不串号', async () => {
  const agents = fakeAgents({ sessions: [SESSION_1, SESSION_2], setupMode: 'async' })
  const { rt, root } = await setupTeam({ agents })
  await addAgent(root, { id: BOB, name: 'Bob', persona: '你是前端。' })

  const [alice, bob] = await Promise.all([materialize(rt, TEAM, MEMBER), materialize(rt, TEAM, BOB)])
  assert.equal(alice.ok, true, JSON.stringify(alice))
  assert.equal(bob.ok, true, JSON.stringify(bob))
  assert.notEqual(alice.sessionId, bob.sessionId)
  const disk = await onDisk(root)
  assert.equal(disk.agents[MEMBER].sessionId, alice.sessionId)
  assert.equal(disk.agents[BOB].sessionId, bob.sessionId)
})

test('M-4 在 create 的 await 期间本成员定义被改：落盘的 hash 必须与落盘的定义一致', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  const original = agents.call.bind(agents)
  agents.create = async (options) => {
    const handle = await original(options)
    // 用户在几百毫秒里改了人格。
    await mutateTeam(root, TEAM, (team) => { team.agents[MEMBER].persona = '用户中途改的人格' })
    return handle
  }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  const disk = (await onDisk(root)).agents[MEMBER]
  assert.equal(disk.persona, '用户中途改的人格')
  assert.equal(disk.runtimeSetup.personaHash, personaHash(disk), 'hash 必须按**落盘那一刻**的记录算')
  // N-5：`raced` 必须有**真的出口** —— 结果对象上带一个，名册里记一个。
  assert.equal(result.raced, true, '结果对象必须把"按旧定义建"这件事交回给调用方')
  assert.equal(disk.runtimeSetup.raced, true, '名册里也要记，面板才看得见')
  // hash 与落盘的定义一致 → 不会为了它再建一条会话（否则"编辑一次 = 两条会话"）。
  assert.equal(needsRematerialize(disk), false)
})

test('N-8 denyTools 里写能力 id（["files"]）不能被报成"名字不存在"，并给出"改 capabilities"的指引', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents, agent: { capabilities: ['files'], denyTools: ['files'] } })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  const joined = result.warnings.join('\n')
  // 用户写对了一半（想屏蔽这项能力），只是地方不对：不能报"名字不存在"。
  assert.doesNotMatch(joined, /不在能力目录里/, '绝不能把用户写的能力 id 报成错字')
  assert.match(joined, /请从 capabilities 里删掉它/, '要给出正确写法')
  assert.equal(result.degraded.includes(DEGRADED.IGNORED_DENY), true, '按 id 写不会生效，必须可见')

  const setup = (await onDisk(root)).agents[MEMBER].runtimeSetup
  assert.ok((setup.degraded ?? []).includes(DEGRADED.IGNORED_DENY))
})

test('N-6 成员在物化期间被删除 → agent-removed（不是 write-failed），会话交还', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  const original = agents.call.bind(agents)
  agents.create = async (options) => {
    const handle = await original(options)
    await mutateTeam(root, TEAM, (team) => { delete team.agents[MEMBER] })
    return handle
  }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, MATERIALIZE_FAILURE.AGENT_REMOVED)
  assert.deepEqual(agents.disposed, [SESSION_1], '成员没了，这条会话就没人认领，必须交还')
})

test('N-7 canWrite 自身抛错 → live-unknown（不是 write-failed）', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  const rt = { ...base.rt, canWrite: async () => { throw new Error('lock file unreadable') } }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, MATERIALIZE_FAILURE.LIVE_UNKNOWN, '没问成 ≠ 写不进去')
  assert.match(String(result.detail), /lock file unreadable/)
  assert.equal(agents.calls.length, 0)
})

test('N-7 canWrite 给了答案时，探写不再真的写盘（只剩落盘那一次 mutateTeam）', async () => {
  const agents = fakeAgents()
  const base = await setupTeam({ agents })
  let asked = 0
  let mutateCalls = 0
  const inner = base.rt.mutateTeam
  const rt = {
    ...base.rt,
    canWrite: async () => { asked += 1; return true },
    mutateTeam: (teamId, fn) => { mutateCalls += 1; return inner(teamId, fn) },
  }

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(asked, 1, '问了一次 canWrite')
  assert.equal(mutateCalls, 1, '只剩落盘那一次 mutateTeam（探写没有写盘）')
})

test('N-2 agents.get 抛错 → live-unknown（不是"会话已经不在"，也不静默重建）', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)

  const flaky = {
    ...rt,
    agents: { create: agents.create.bind(agents), get: () => { throw new Error('registry unavailable') } },
  }
  const result = await materialize(flaky, TEAM, MEMBER)
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.reason, MATERIALIZE_FAILURE.LIVE_UNKNOWN)
  assert.match(String(result.detail), /registry unavailable/)
  assert.equal(agents.calls.length, 1, '查不到 ≠ 不在：不能因此重建一条会话')
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_1, '名册也不该被动')
})

// ---------------------------------------------------------------------------
// 失败分支：判别式结果，不抛异常
// ---------------------------------------------------------------------------

test('agents.create 抛错 → create-failed，名册一个字节都没变', async () => {
  const agents = fakeAgents({ failCreate: true })
  const { rt, root } = await setupTeam({ agents })
  const before = await readFile(teamPath(root, TEAM), 'utf8')

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, false)
  assert.equal(result.reason, MATERIALIZE_FAILURE.CREATE_FAILED)
  assert.match(String(result.detail), /quota/)
  assert.equal(await readFile(teamPath(root, TEAM), 'utf8'), before, '失败的物化不许改名册')
})

test('团队不存在 / 名册里没有这个人 → 判别式失败，不抛异常', async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents })

  const missingTeam = await materialize(rt, 't_000000ff', MEMBER)
  assert.equal(missingTeam.ok, false)
  assert.equal(missingTeam.reason, MATERIALIZE_FAILURE.TEAM_NOT_FOUND)

  const missingAgent = await materialize(rt, TEAM, 'a_000000ff')
  assert.equal(missingAgent.ok, false)
  assert.equal(missingAgent.reason, MATERIALIZE_FAILURE.AGENT_NOT_FOUND)
  assert.equal(agents.calls.length, 0)
})

test('rt 缺少必备能力 → no-host，而不是 TypeError', async () => {
  const { rt } = await setupTeam()
  const noHost = await materialize({ ...rt, agents: {} }, TEAM, MEMBER)
  assert.equal(noHost.reason, MATERIALIZE_FAILURE.NO_HOST)
  assert.match(String(noHost.detail), /create/)

  const noWriter = await materialize({ ...rt, mutateTeam: undefined, writeTeam: undefined }, TEAM, MEMBER)
  assert.equal(noWriter.reason, MATERIALIZE_FAILURE.NO_HOST)
  assert.match(String(noWriter.detail), /mutateTeam/)

  // 只有 writeTeam（没有事务）：仍然能跑，但要标降级。
  const okOnly = await materialize({ ...rt, mutateTeam: undefined }, TEAM, MEMBER)
  assert.equal(okOnly.ok, true, JSON.stringify(okOnly))
  assert.equal(okOnly.degraded.includes(DEGRADED.NO_TRANSACTION), true)
})

// ---------------------------------------------------------------------------
// 说明消息的形状（I-7）
// ---------------------------------------------------------------------------

test('I-7 说明消息与 createUserMessage 同形：带唯一 id、role:user、已登记的 source', () => {
  const first = noteMessage('正文')
  const second = noteMessage('正文')
  assert.match(first.id, /^[0-9a-f-]{36}$/, 'inbox 按 message.id 去重，必须有一个真 id')
  assert.notEqual(first.id, second.id, '同一个旧会话被两轮重建时应当收到两条（不能互相顶掉）')
  assert.equal(first.role, 'user')
  assert.deepEqual(first.content, [{ type: 'text', text: '正文' }])
  assert.deepEqual(first.source, NOTE_SOURCE)
  assert.equal(typeof NOTE_SOURCE.kind, 'string')
})

test('I-7 每一轮重建都发一条说明（多个旧会话各收到各的）', async () => {
  const agents = fakeAgents({ sessions: [SESSION_1, SESSION_2, 's_session_0003'] })
  const { rt, root } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  await editAgent(root, { persona: '第二版' })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  await editAgent(root, { persona: '第三版' })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)

  assert.deepEqual(agents.followups.map(entry => entry.sessionId), [SESSION_1, SESSION_2])
  assert.equal(new Set(agents.followups.map(entry => entry.message.id)).size, 2, '两条说明的 id 不能相同')
})

test('说明发不出去：结果里记 note-undelivered，但物化本身仍然成功', async () => {
  const agents = fakeAgents()
  const { rt, root } = await setupTeam({ agents })
  assert.equal((await materialize(rt, TEAM, MEMBER)).ok, true)
  // 旧会话的 followup 坏了（宿主拒绝）。
  agents.live.get(SESSION_1).followup = () => { throw new Error('inbox refused') }
  await editAgent(root, { persona: '第二版' })

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, '新会话已经建好并落盘，说明发不出去不该让整次物化失败')
  assert.equal(result.degraded.includes(DEGRADED.NOTE_UNDELIVERED), true, JSON.stringify(result))
  assert.match(result.warnings.join('\n'), /inbox refused/)
  assert.equal((await onDisk(root)).agents[MEMBER].sessionId, SESSION_2)
})

// ---------------------------------------------------------------------------
// 目录本身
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

// ---------------------------------------------------------------------------
// Bot 没配模型 → 回落到宿主默认模型（真机："发了消息没有任何回复"的根因）
// ---------------------------------------------------------------------------

const TIMEOUT_MS = 5000

describe('★ 默认模型回落', () => {
  /** 宿主的默认模型服务替身（形状与 `dsh-agent-default-model` 一致）。 */
  const defaultModelService = { currentSelection: () => ({ provider: 'cli-claude', model: 'default', reasoningEffort: 'high' }) }

  test('Bot model 为 null 且宿主有默认模型 → agentOptions 带上它', { timeout: TIMEOUT_MS }, async () => {
    const agents = fakeAgents()
    const { rt, root } = await setupTeam({ agents })
    // 名册里把模型清空（模拟"面板新建的 Bot 没配模型"）。
    await editAgent(root, { model: null })
    const withDefault = {
      ...rt,
      get: (name) => (name === 'agentDefaultModel' ? defaultModelService : (name === 'agents' ? agents : undefined)),
    }

    const result = await materialize(withDefault, TEAM, MEMBER)
    assert.equal(result.ok, true, JSON.stringify(result))

    const sent = agents.calls[0].options.agentOptions
    assert.equal(sent.provider, 'cli-claude', '★ 没配模型时必须用宿主的默认 provider')
    assert.equal(sent.model, 'default')
    assert.equal(sent.reasoningEffort, 'high', '默认模型带 effort 时一起带上')
    assert.ok(
      (result.warnings ?? []).some((line) => line.includes('默认模型')),
      '★ 回落这件事要写进 warnings（用户得知道模型不是自己配的）',
    )

    const disk = await onDisk(root)
    assert.deepEqual(disk.agents[MEMBER].runtimeSetup.agentOptions, sent, 'runtimeSetup 记的是**实际传出去**的那份')
    assert.equal(disk.agents[MEMBER].runtimeSetup.defaultModel?.provider, 'cli-claude', '标出来这是回落的')
  })

  test('Bot 自己配了模型 → 不回落，也不带 defaultModel 标记', { timeout: TIMEOUT_MS }, async () => {
    const agents = fakeAgents()
    const { rt, root } = await setupTeam({ agents, agent: { model: { provider: 'deepseek', model: 'chat' } } })
    const withDefault = {
      ...rt,
      get: (name) => (name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'other', model: 'x' }) } : (name === 'agents' ? agents : undefined)),
    }
    const result = await materialize(withDefault, TEAM, MEMBER)
    assert.equal(result.ok, true, JSON.stringify(result))
    const sent = agents.calls[0].options.agentOptions
    assert.equal(sent.provider, 'deepseek', '用的是 Bot 自己的 provider')
    const disk = await onDisk(root)
    assert.equal(disk.agents[MEMBER].runtimeSetup.defaultModel, undefined, '不是回落来的，不打标记')
  })

  test('宿主没有默认模型服务 → 不编一个，照常建会话', { timeout: TIMEOUT_MS }, async () => {
    const agents = fakeAgents()
    const { rt, root } = await setupTeam({ agents })
    await editAgent(root, { model: null })
    const result = await materialize(rt, TEAM, MEMBER)
    assert.equal(result.ok, true, '★ 服务缺失不等于物化失败（让宿主的报错原样露出来）')
    assert.deepEqual(agents.calls[0].options.agentOptions ?? {}, {}, '不塞任何假 provider')
  })
})

// ---------------------------------------------------------------------------
// 2026-12-04：Lead 会话镜像必须**落盘之后**再写（否则 Lead 的 team_list 被守卫拒）
// ---------------------------------------------------------------------------

test('★ 物化 Lead：落盘后把**新会话 id**写进 rt.leadSessions（真机曾是空的 → Lead 说"看不到成员"）', { timeout: TIMEOUT_MS }, async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents, tools: true })
  const result = await materialize(rt, TEAM, LEAD)
  assert.equal(result.ok, true, JSON.stringify(result))

  assert.ok(rt.leadSessions !== undefined && rt.leadSessions !== null, 'rt.leadSessions 必须被建出来')
  const has = rt.leadSessions instanceof Map
    ? rt.leadSessions.has(result.sessionId)
    : rt.leadSessions instanceof Set
      ? rt.leadSessions.has(result.sessionId)
      : rt.leadSessions(result.sessionId) === true
  assert.equal(has, true, `镜像里应当有 Lead 的新会话 ${result.sessionId}：${JSON.stringify([...rt.leadSessions ?? []])}`)
  // 名册里的那条也要指向它（镜像不是凭空多一个 id）。
  const roster = await rt.readTeam(TEAM)
  assert.equal(roster.agents[LEAD].sessionId, result.sessionId)
})

test('★ 物化成员**不**动 Lead 镜像（只有 Lead 的会话能调 Lead 工具）', { timeout: TIMEOUT_MS }, async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents, tools: true })
  await materialize(rt, TEAM, LEAD)
  const leadId = rt.leadSessions instanceof Map ? [...rt.leadSessions.keys()][0] : [...(rt.leadSessions ?? [])][0]
  const member = await materialize(rt, TEAM, MEMBER)
  assert.equal(member.ok, true, JSON.stringify(member))
  const hasMember = rt.leadSessions instanceof Map
    ? rt.leadSessions.has(member.sessionId)
    : rt.leadSessions instanceof Set
      ? rt.leadSessions.has(member.sessionId)
      : rt.leadSessions(member.sessionId) === true
  assert.equal(hasMember, false, '成员的会话不能进 Lead 镜像')
  const stillLead = rt.leadSessions instanceof Map
    ? rt.leadSessions.has(leadId)
    : rt.leadSessions instanceof Set
      ? rt.leadSessions.has(leadId)
      : rt.leadSessions(leadId) === true
  assert.equal(stillLead, true, 'Lead 的会话仍然在镜像里')
})

// ---------------------------------------------------------------------------
// agent preset：真机的 read/write 挂在预设作用域里，物化时必须挂上（2026-12-05）
// ---------------------------------------------------------------------------

test('★ setup 里会挂宿主默认 agent preset（read/write 只存在于预设作用域）', async () => {
  const agents = fakeAgents()
  const mounted = []
  const { root, rt } = await setupTeam({ agents })
  rt.get = (name) => (name === 'agentPresets'
    ? { defaultId: 'standard', mount: async (agentCtx, id) => { mounted.push({ agentCtx, id }); return { id } } }
    : undefined)

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(mounted.length, 1, '★ 每个会话都要挂一次预设')
  assert.equal(mounted[0].id, 'standard', '没指定时用 registry 的 defaultId')
  assert.equal(typeof mounted[0].agentCtx, 'object', '挂到 setup 收到的那个作用域上')
  // 结论落盘：排查"能力工具为什么没装上"第一眼看它。
  assert.deepEqual((await onDisk(root)).agents[MEMBER].runtimeSetup.preset, { mounted: true, id: 'standard' })
})

test('★ options.preset 优先于 registry.defaultId', async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents })
  const seen = []
  rt.get = (name) => (name === 'agentPresets'
    ? { defaultId: 'standard', mount: async (_ctx, id) => { seen.push(id); return { id } } }
    : undefined)

  const result = await materialize(rt, TEAM, MEMBER, { preset: 'programming' })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(seen, ['programming'])
})

test('★ 没有预设服务时物化照常成功（不因缺 registry 就失败）', async () => {
  const agents = fakeAgents()
  const { rt } = await setupTeam({ agents })
  rt.get = () => undefined
  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, JSON.stringify(result))
})

test('★ 预设挂载抛错：物化不失败，原因记进 runtimeSetup.preset 并告警', async () => {
  const agents = fakeAgents()
  const { root, rt } = await setupTeam({ agents })
  rt.get = (name) => (name === 'agentPresets'
    ? { defaultId: 'standard', mount: async () => { throw new Error('preset boom') } }
    : undefined)
  const warns = []
  rt.warn = (message) => warns.push(String(message))

  const result = await materialize(rt, TEAM, MEMBER)
  assert.equal(result.ok, true, '挂不上预设不等于会话建不出来')
  const preset = (await onDisk(root)).agents[MEMBER].runtimeSetup.preset
  assert.equal(preset.mounted, false)
  assert.match(String(preset.reason), /preset boom/)
  assert.match(warns.join(' '), /预设/)
})
