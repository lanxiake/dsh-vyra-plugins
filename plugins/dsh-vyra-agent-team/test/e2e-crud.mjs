/**
 * t07 — 面板上"新建 / 修改 / 删除 / 使用"这条路，走的是**真的 op**、真的 store。
 *
 * ## 为什么另起一个文件
 *
 * `e2e-p0.mjs` 证明的是"装配与协议连上了"（派活 → 成员会话 → 进展）。本文件只问一件事：
 * 面板按钮点下去要发的那些 op（`save-agent` / `delete-agent` / `create-task` /
 * `cancel-task`），在真宿主装配里**是不是真的改到了名册**，以及改完之后连任快照里看不看得到。
 * 那正是用户在界面上做的事，而单元用例里的 rt 是手搓的假货。
 *
 * ## 用法
 *
 *   DSH_PROBE=1 node --test test/e2e-crud.mjs
 *
 * 不带 `DSH_PROBE=1` 直接退出 0：`node --test test/*.test.mjs` 不该拉起一个真宿主。
 *
 * ## 隔离
 *
 * `DSH_HOME` 指向系统临时目录下的 `dsh-agent-team-e2e-crud`，**在任何插件模块 import 之前**
 * 设好（做法与 `e2e-p0.mjs` 相同）。绝不读写用户的 `~/.dsh`。
 *
 * ## 鉴权
 *
 * 路由在**没有** `connection` 服务时 fail-closed 回 503（`web-routes.js` 模块注释第 ① 步）。
 * 本文件给的是 `requestRejection: () => undefined`（放行）—— 那是宿主 `Connection` 的正常答复，
 * 不是把鉴权拆掉：用例只证明**进了栅栏之后**的增删改是对的，栅栏本身由
 * `web-routes.test.mjs` 单独钉。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

const ORIGINAL_DSH_HOME = process.env.DSH_HOME
/**
 * 隔离用的临时 profile —— **必须是 `e2e-p0.mjs` 那一个**，不能另起一个。
 *
 * `e2e-p0.mjs` 的 t06 断言的正是"系统临时目录里只许有**一个** agent-team e2e profile"。
 * 头一版这里用了 `dsh-agent-team-e2e-crud`，于是 t06 一红（2026-12-02 实测：它把两个目录都
 * 列了出来）。共用同一个目录、各用各的子目录（`t07/`）才是对的 —— 泄漏上界仍旧是 1 个目录。
 */
const E2E_ROOT = resolve(join(os.tmpdir(), 'dsh-agent-team-e2e'))
process.env.DSH_HOME = E2E_ROOT

const PLUGIN = new URL('../', import.meta.url)
const plugin = await import(new URL('index.js', PLUGIN).href)
// 真宿主靠 `e2e-p0.mjs` 用的那套探针工具启动（装好的 asar + 一个只有 agent 核的 Host）。
// 找不到就**跳过**而不是失败：没装 DSH 的机器上跑测试不该因为缺宿主而红。
const boot = await import('./probes/_tooling/host-boot.mjs').catch(() => null)
const locate = await import('./probes/_tooling/locate-host.mjs').catch(() => null)

const lib = (name) => import(new URL(`lib/${name}`, PLUGIN).href)

/** 放行一切请求的 `connection`（见文件头"鉴权"）。 */
const ALLOW_ALL = { requestRejection: () => undefined }

/** 把 op 的返回（信封 / HTTP 回答）统一成"被接受的 value，或抛出带 code 的错"。 */
function accepted(answer) {
  // 快照那一条直接回 HTTP 回答；其余回 `{ envelope }`。
  const envelope = answer?.envelope ?? answer
  if (envelope?.ok === true) return envelope.value
  const error = envelope?.error ?? { code: 'unknown', message: JSON.stringify(answer) }
  throw Object.assign(new Error(`${error.code}: ${error.message}`), { code: error.code, field: error.field })
}

test('t07 面板的增删改：save-agent / delete-agent / create-task / cancel-task 真的改到名册', { timeout: 120_000 }, async (t) => {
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
    const sandbox = join(E2E_ROOT, 't07')
    rt = plugin.apply(makeCtx(host.ctx, { connection: ALLOW_ALL }), { dataRoot: sandbox })
    await new Promise((done) => setTimeout(done, 100))
    assert.ok(rt?.routes, '装配后拿得到 routes')

    const call = (op, body) => rt.routes.handle(op, body, { method: 'POST' })

    // ① 建团队（面板「新建团队」走的同一条 op）。
    const created = accepted(await call('create-team', { name: 'CRUD 灯' }))
    const teamId = created.teamId
    assert.equal(typeof teamId, 'string')

    // ② 新建成员 —— 面板的「＋ 添加成员」。
    const first = accepted(await call('save-agent', { teamId, name: '阿远', role: '后端', persona: '你负责后端。', capabilities: ['files'] }))
    assert.equal(first.created, true)
    let snapshot = await readSnapshot(rt, teamId)
    assert.ok(snapshot.agents.some((agent) => agent.id === first.agentId), '新成员出现在快照里')

    // ③ 修改成员 —— 面板的「编辑」。改名字、改能力，两样都要落。
    const patched = accepted(await call('save-agent', { teamId, agentId: first.agentId, name: '阿远 2', capabilities: [] }))
    assert.equal(patched.created, false)
    assert.deepEqual(patched.changed.sort(), ['capabilities', 'name'], '只有请求里出现的字段被写')
    snapshot = await readSnapshot(rt, teamId)
    const edited = snapshot.agents.find((agent) => agent.id === first.agentId)
    assert.equal(edited.name, '阿远 2')
    assert.deepEqual(edited.capabilities ?? [], [])

    // ④ 新建任务并指派 —— 面板的「＋ 新建任务」。
    const task = accepted(await call('create-task', { teamId, subject: '把接口写完', assignee: first.agentId }))
    snapshot = await readSnapshot(rt, teamId)
    const made = snapshot.tasks.find((item) => item.id === task.taskId)
    assert.ok(made, '新任务出现在快照里')
    assert.equal(made.assignee ?? first.agentId, first.agentId)

    // ⑤ 取消任务 —— 面板任务行上的「取消」。
    accepted(await call('cancel-task', { teamId, taskId: task.taskId }))
    snapshot = await readSnapshot(rt, teamId)
    const cancelled = snapshot.tasks.find((item) => item.id === task.taskId)
    assert.equal(cancelled.badge ?? cancelled.state, 'cancelled', '任务被置成终态')

    // ⑥ 移除成员 —— 面板的「移除」。
    accepted(await call('delete-agent', { teamId, agentId: first.agentId }))
    snapshot = await readSnapshot(rt, teamId)
    const gone = snapshot.agents.find((agent) => agent.id === first.agentId)
    assert.ok(gone === undefined || gone.status === 'removed' || gone.badge === 'removed', '成员已离队')

    // ⑦ 拒绝路径也是契约：重名、空名字、删 Lead、删不存在的任务。
    const second = accepted(await call('save-agent', { teamId, name: '另一个', capabilities: [] }))
    await assert.rejects(
      () => call('save-agent', { teamId, name: '另一个', capabilities: [] }).then(accepted),
      (error) => error.code === 'invalid' && error.field === 'name',
      '重名被拒，并指出是 name 字段',
    )
    await assert.rejects(
      () => call('save-agent', { teamId, name: '   ', capabilities: [] }).then(accepted),
      (error) => error.code === 'invalid' && error.field === 'name',
      '空名字被拒',
    )
    await assert.rejects(
      () => call('save-agent', { teamId, name: 'X', capabilities: ['不存在的能力'] }).then(accepted),
      (error) => error.code === 'invalid' && error.field === 'capabilities',
      '未知能力被拒，并指出 capabilities',
    )
    const lead = snapshot.agents.find((agent) => agent.isLead === true)
    if (lead !== undefined) {
      await assert.rejects(
        () => call('delete-agent', { teamId, agentId: lead.id }).then(accepted),
        (error) => error.code === 'conflict' || error.code === 'invalid',
        'Lead 不能被移除',
      )
    }
    await assert.rejects(
      () => call('cancel-task', { teamId, taskId: 'k_00000000' }).then(accepted),
      (error) => error.code === 'not-found' || error.code === 'invalid',
      '取消一个不存在的任务被拒',
    )
    assert.ok(second.agentId, '拒绝之后名册仍然可用')
  } finally {
    if (rt !== null && typeof rt.dispose === 'function') rt.dispose()
    if (typeof host?.dispose === 'function') await host.dispose()
    if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = ORIGINAL_DSH_HOME
  }
})

/** 读一份快照（面板轮询同一条路由）。成功是 200 + **裸快照 JSON**（不是信封，见 web-routes.js）。 */
async function readSnapshot(rt, teamId) {
  const answer = await rt.routes.handle('snapshot', { teamId }, { method: 'GET' })
  const body = typeof answer?.body === 'string' ? JSON.parse(answer.body) : answer?.envelope
  if (body?.ok === true) return body.value
  if (body?.team !== undefined) return body
  throw new Error(`快照读不出来：${JSON.stringify(answer).slice(0, 300)}`)
}

/**
 * 插件上下文：真宿主的 `ctx` + 我们补上的 services。
 *
 * `makeCtx` 与 `e2e-p0.mjs` 的同名函数同义（那边没导出，这里抄一份最小的）。保留 `get()`
 * 原样转发，这样插件拿到的还是**宿主自己的**服务实例，而不是这里的替身。
 */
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
