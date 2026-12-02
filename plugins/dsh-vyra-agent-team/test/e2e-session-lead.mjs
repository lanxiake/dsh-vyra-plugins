/**
 * t08 —— 「普通会话 = 团队 Lead」的真宿主端到端。
 *
 * ## 这条用例回答的问题
 *
 * 用户上一轮的疑问是"能不能用普通会话建团队、派活"。本文件在**真宿主**（装好的 asar +
 * 只有 agent 核的 Host）里走完整条路：
 *
 * 1. 一个**普通会话**（没有经过 `agents.create`）调 `team_lead` 认领团队；
 * 2. 认领之后 `rt.locate` 认得出它是 Lead（名册里那条 Lead 记录的 `sessionId` 指向它）；
 * 3. 工具**当场**落在它自己的 `agent.ctx` 上（不用等下一轮）；
 * 4. 钩子兜底：另造一条"工具面被清空"的会话，跑一次 `system-prompt/assemble` 之后也有工具；
 * 5. 没认领的会话一个 `team_*` 都没有；
 * 6. 不跨团队：同一条会话认领第二支被拒；
 * 7. `team_halt` 缺 `confirm` 被拒，且名册不变。
 *
 * ## 用法
 *
 *   DSH_PROBE=1 node --test test/e2e-session-lead.mjs
 *
 * 不带 `DSH_PROBE=1` 直接退出 0（与 `e2e-p0.mjs` / `e2e-crud.mjs` 同一纪律：
 * `node --test test/*.test.mjs` 不该拉起一个真宿主）。
 *
 * ## 隔离
 *
 * `DSH_HOME` 指向系统临时目录下的 `dsh-agent-team-e2e`（**与另外两个 e2e 同一个根**，
 * 各自的子目录），绝不读写用户的 `~/.dsh`。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

const ORIGINAL_DSH_HOME = process.env.DSH_HOME
const E2E_ROOT = resolve(join(os.tmpdir(), 'dsh-agent-team-e2e'))
process.env.DSH_HOME = E2E_ROOT

const PLUGIN = new URL('../', import.meta.url)
const plugin = await import(new URL('index.js', PLUGIN).href)
const boot = await import('./probes/_tooling/host-boot.mjs').catch(() => null)
const locate = await import('./probes/_tooling/locate-host.mjs').catch(() => null)

const ALLOW_ALL = { requestRejection: () => undefined }

/** 把 op 的返回统一成"被接受的 value，或抛出带 code 的错"。 */
function accepted(answer) {
  const envelope = answer?.envelope ?? answer
  if (envelope?.ok === true) return envelope.value
  const error = envelope?.error ?? { code: 'unknown', message: JSON.stringify(answer) }
  throw Object.assign(new Error(`${error.code}: ${error.message}`), { code: error.code })
}

/** 一条"普通会话"的 agent 作用域 ctx（宿主 `Agent.ctx` 的最小形状 + 记账）。 */
function fakeAgentScope(sessionId) {
  const own = new Map()
  const ctx = {
    ctx: {},
    tools: {
      register(def) {
        own.set(def.name, def)
        return () => { own.delete(def.name) }
      },
      schemas() { return [...own.keys()].map((name) => ({ name })) },
      view: () => ({ visible: new Map([...own]), restrictableNames: new Set() }),
    },
    systemPrompt: { section: () => undefined },
  }
  return { id: sessionId, session: { id: sessionId }, ctx, __own: own }
}

/** 在真装配的 `rt` 上执行一个 Lead 工具。 */
async function callTool(rt, name, args, agent) {
  const { leadTools } = await import(new URL('lib/tools/lead.js', PLUGIN).href)
  const def = leadTools(rt).find((entry) => entry.name === name)
  assert.ok(def !== undefined, `没有 ${name} 定义`)
  return def.execute(args, { agent })
}

test('t08 普通会话认领团队：认领 → 现场装工具 → 钩子兜底 → 不跨团队 → 二次确认', { timeout: 120_000 }, async (t) => {
  if (boot === null || locate === null) {
    t.skip('没有探针工具（test/probes/_tooling），跳过真宿主用例')
    return
  }
  const located = locate.locateHost()
  const packages = located.asar ? await boot.preparePackages(located.asar) : null
  if (packages === null) {
    t.skip(`找不到装好的 DSH：${locate.describeMissing()}`)
    return
  }
  const host = await boot.bootHost(packages)
  let rt = null
  try {
    const sandbox = join(E2E_ROOT, 't08')
    rt = plugin.apply(makeCtx(host.ctx, { connection: ALLOW_ALL }), { dataRoot: sandbox })
    await new Promise((done) => setTimeout(done, 150))
    assert.ok(rt?.routes, '装配后拿得到 routes')

    // ① 建两支团队（面板同一条 op）。
    const teamA = accepted(await rt.routes.handle('create-team', { name: '前端重构' }, { method: 'POST' }))
    const teamB = accepted(await rt.routes.handle('create-team', { name: '后端迁移' }, { method: 'POST' }))

    // ② 一个普通会话：认领之前调 team_list，必须被拒（一个团队工具都没有）。
    const ordinary = fakeAgentScope('session-e2e-ordinary-01')
    const before = await callTool(rt, 'team_list', {}, ordinary)
    assert.equal(before.ok, false, '没认领之前不该有团队身份')
    assert.equal(before.code, 'unknown-session')

    // ③ 认领 A：名册里那条 Lead 的 sessionId 指向这条会话，工具当场落到它自己的 ctx 上。
    const claimed = await callTool(rt, 'team_lead', { teamId: teamA.teamId }, ordinary)
    assert.equal(claimed.ok, true, JSON.stringify(claimed))
    assert.equal(claimed.teamId, teamA.teamId)
    assert.equal(claimed.toolsInstalled, true, JSON.stringify(claimed))
    assert.deepEqual(
      await rt.locate('session-e2e-ordinary-01'),
      { teamId: teamA.teamId, agentId: teamA.leadId, isLead: true },
      '认领之后 locate 必须答得出"我是这支团队的 Lead"',
    )
    assert.ok(ordinary.__own.has('team_delegate'), '当场装上了 team_delegate')
    assert.ok(ordinary.__own.has('team_list'), '当场装上了 team_list')

    // ④ 认领之后 team_list 真的能读到名册。
    const listed = await callTool(rt, 'team_list', {}, ordinary)
    assert.equal(listed.ok, true, JSON.stringify(listed))
    assert.equal(listed.team.id, teamA.teamId)

    // ⑤ 不跨团队：同一条会话认领 B 被拒，两支团队的名册都不动。
    const cross = await callTool(rt, 'team_lead', { teamId: teamB.teamId }, ordinary)
    assert.equal(cross.ok, false)
    assert.equal(cross.code, 'session-busy')
    assert.deepEqual(await rt.locate('session-e2e-ordinary-01'), { teamId: teamA.teamId, agentId: teamA.leadId, isLead: true })
    const teamBFresh = await rt.readTeam(teamB.teamId)
    assert.equal(teamBFresh.agents[teamB.leadId].sessionId, null, '被拒的认领不该写到另一支团队上')

    // ⑥ 钩子兜底：一条"工具面被清空"的认领会话，跑一次系统提示词装配之后工具就回来了。
    const { createAssembleHook } = await import(new URL('lib/session/assemble-hook.js', PLUGIN).href)
    const hook = createAssembleHook(rt)
    const hollow = fakeAgentScope('session-e2e-ordinary-01')
    let nextCalls = 0
    await hook({ sections: [], contexts: [], variables: {} }, { agent: hollow }, async () => {
      nextCalls += 1
      return { sections: [], contexts: [], variables: {} }
    })
    assert.equal(nextCalls, 1, '钩子必须调用 next()')
    assert.ok(hollow.__own.has('team_delegate'), '钩子把工具补回来了')
    assert.ok(hollow.__own.has('team_lead'), '钩子补的是完整 Lead 工具面')

    // ⑦ 钩子只给认领过的会话：一条没认领的会话跑完装配仍然是空的。
    const stranger = fakeAgentScope('session-e2e-stranger-02')
    await hook({ sections: [], contexts: [], variables: {} }, { agent: stranger }, async () => ({ sections: [], contexts: [], variables: {} }))
    assert.equal(stranger.__own.size, 0, '没认领的会话不该长出任何 team_*')

    // ⑧ 二次确认：team_halt 不带 confirm 被拒，且名册一个字节都没变。
    const snapshotBefore = await rt.readTeam(teamA.teamId)
    const refused = await callTool(rt, 'team_halt', { reason: '收工' }, ordinary)
    assert.equal(refused.ok, false)
    assert.equal(refused.code, 'needs-confirm')
    const afterRefusal = await rt.readTeam(teamA.teamId)
    assert.equal(afterRefusal.halted, snapshotBefore.halted, '被拒的 halt 不该改名册')

    // ⑨ 带 confirm 才真的停。
    const halted = await callTool(rt, 'team_halt', { reason: '收工', confirm: true }, ordinary)
    assert.equal(halted.ok, true, JSON.stringify(halted))
    assert.equal((await rt.readTeam(teamA.teamId)).halted, true)

    // ⑩ 解绑：之后 locate 答不出来，team_list 也回到 unknown-session。
    const released = await callTool(rt, 'team_lead', { release: true }, ordinary)
    assert.equal(released.ok, true, JSON.stringify(released))
    assert.equal(await rt.locate('session-e2e-ordinary-01'), null)
    assert.equal((await callTool(rt, 'team_list', {}, ordinary)).code, 'unknown-session')
  } finally {
    if (rt !== null && typeof rt.dispose === 'function') rt.dispose()
    if (typeof host?.dispose === 'function') await host.dispose()
    if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = ORIGINAL_DSH_HOME
  }
})

/** 插件上下文：真宿主的 `ctx` + 我们补上的 services（与 `e2e-crud.mjs` 同义）。 */
function makeCtx(ctx, services = {}) {
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'get') return (name) => (Object.hasOwn(services, name) ? services[name] : target.get(name))
      if (Object.hasOwn(services, prop)) return services[prop]
      const value = target[prop]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
