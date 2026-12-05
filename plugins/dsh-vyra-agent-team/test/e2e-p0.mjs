/**
 * P0 end-to-end acceptance — one file, **real Host, real `apply()`, isolated temp profile**.
 *
 *   DSH_PROBE=1 node --test test/e2e-p0.mjs
 *
 * Without `DSH_PROBE=1` it exits 0 immediately, so `node --test test/*.test.mjs` never boots a
 * Host (same guard as `test/probes/`).
 *
 * ## What this file is for (Task 25)
 *
 * Every other test drives one module: `scheduler.test.mjs` gives the scheduler a fake `rt`,
 * `index.test.mjs` boots `apply()` but stops at the event pump, `tools-*.test.mjs` calls tool
 * definitions with a fake `agentCtx`. That combination passed **955 tests** while three wiring
 * defects made P0 unusable on a real host (D1 `rt.tools.install` never reached
 * `installToolsFor`; D2 `rt.agents` was the raw registry, so `materialize` answered `no-host`;
 * D3 is discussed in `task-25-report.md`). So: mount and wiring code gets a test that enters the
 * way the loader does and goes all the way to a real tool call.
 *
 * ## Scope: the wiring, not the model's behaviour
 *
 * A "member" here is a **scripted fake model** (`scriptedMember`): it receives the dispatch
 * message and feeds back exactly what the message gave it. That is deliberate — this file proves
 * the assembly and the protocol are connected, not that a real model follows the protocol.
 *
 * ## Isolation (never reads or writes the user's `~/.dsh`)
 *
 * `DSH_HOME` is pointed at **one fixed** directory under the system temp dir
 * (`dsh-agent-team-e2e`, see {@link E2E_ROOT}) before any plugin module is imported, and the
 * plugin's `dataRoot` lives inside it. `t00-isolation` asserts it.
 *
 * ## Why the profile is reused instead of created per run (Task 26 A-3)
 *
 * The first version made a fresh `mkdtemp` profile per run and **promised** to delete it. It could
 * not: measured on this Host, `host.dispose()` does not run the plugin's `ctx.effect` disposer,
 * and a `DatabaseSync` handle that stays open makes its directory undeletable on Windows. Every
 * run therefore left a `dsh-e2e-p0-*` behind (31 directories / 20 MB had accumulated).
 *
 * The promise was asking the test to do something the Host does not allow, so the contract
 * changed to what **can** be proven:
 *
 *   1. the profile is a **fixed** directory — the leak is bounded to one directory, no matter how
 *      many times this file runs;
 *   2. its **contents** are emptied before the run (whatever cannot be removed is recorded and
 *      reused), so no roster or ledger from the previous run is visible — `t06` proves it by
 *      checking that the previous run's team id does not exist in this one;
 *   3. the fallback chain is **proven to run**, by counters (`__ledgerFallbackStats`), not
 *      inferred from a directory disappearing.
 *
 * Do **not** "fix" this with more retries: retries against a handle the process still holds were
 * measured and fail every time.
 *
 * ## A-1's real vocabulary (measured on `ba3bdb4`)
 *
 * §11.2 A-1 asks for `dispatch` / `settle` / `reply` rows in `events.jsonl`. `settle` and `reply`
 * have **no writer anywhere in `lib/**`** (`renderReply` exists and is tested, but nothing calls
 * it — P1 scaffolding). A-1 is therefore checked against what P0 produces:
 *
 *   dispatch -> `kind: 'dispatch'` + task `in_progress` + the work delivered;
 *   settle   -> `kind: 'task-update'` + task `status: 'completed'`;
 *   wake     -> the Lead session receives the result (the real "brought back" signal).
 *
 * `t02-*` prints the whole vocabulary so the equivalence is measured, not remembered.
 *
 * ## Statuses (measured on `e392bd5`, Windows, real Host)
 *
 *   t00 isolation                      green
 *   t01 real session calls team_post    green  (D1 regression)
 *   t02 A-1 dispatch -> settle -> wake  RED    — task reaches `completed`, the Lead never gets the
 *                                               result: nothing settles the work or replies (see
 *                                               README §已知限制 and task-25-report §A-1)
 *   t03 A-2 two members in parallel     green  (distinct sessions, distinct tasks, one running
 *                                               work each; per-member `activity` observed idle)
 *   t04 A-3 snapshot, ETag, restart     green  (`activity` sampled: never saw `working`; the
 *                                               honest read is `unknown`/`idle` for a one-step turn)
 *   t05 dispatch carries the token      green  (E-1, fixed in e392bd5)
 *   t06 cleanup                         green  (temp profile never escapes; deletion best-effort)
 *
 * A red t02 is an honest defect report, not a test bug: see `task-25-report.md` §A-1.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync, unlinkSync } from 'node:fs'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

// ---------------------------------------------------------------------------
// 0. Isolation — before anything that could read $DSH_HOME is imported.
// ---------------------------------------------------------------------------
const ORIGINAL_DSH_HOME = process.env.DSH_HOME
/** 固定复用的临时 profile（Task 26 A-3）：泄漏上界 1 个目录，与跑多少次无关。 */
const E2E_ROOT = resolve(join(os.tmpdir(), 'dsh-agent-team-e2e'))
const SANDBOX = E2E_ROOT

/**
 * 开跑前清空**内容**（目录本身留着）：能删的删，删不掉的记下来照常使用。
 *
 * "删不掉"不该让整轮跑不起来 —— 宿主在进程存活期间可能还握着上一轮的句柄（见文件头）。
 * 但"上一轮的数据看得见"会让 t06 的第 2 条断言失去意义，所以这里**先读**上一轮的团队 id
 * 记下来（`PREVIOUS_RUN_TEAM`），再清；t06 用它证明新一轮里没有它。
 */
function emptyProfile(root) {
  const removed = []
  const kept = []
  if (!existsSync(root)) return { removed, kept }
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(path)
        try {
          rmdirSync(path)
          removed.push(path.slice(root.length + 1))
        } catch {
          kept.push(path.slice(root.length + 1))
        }
        continue
      }
      try {
        unlinkSync(path)
        removed.push(path.slice(root.length + 1))
      } catch {
        kept.push(path.slice(root.length + 1))
      }
    }
  }
  walk(root)
  return { removed, kept }
}

/**
 * 上一轮留在 profile 里的团队 id（清空之前读）。
 *
 * 只认 `teams/t_*.json` 这一种命名（`team.js` 的落盘形状）；读坏了就是 `[]` —— 那意味着
 * "上一轮没留下可辨认的名册"，t06 的第 2 条断言照样成立。
 */
function previousTeamIds(root) {
  const dir = join(root, 'teams')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(name => /^t_[0-9a-f]+.json$/.test(name))
    .map(name => name.replace(/.json$/, ''))
}

mkdirSync(E2E_ROOT, { recursive: true })
const PREVIOUS_RUN_TEAMS = previousTeamIds(E2E_ROOT)
/**
 * 兜底链计数在**任何挂载之前**的基线（t06 用 `after.closed - before.closed` 证明它真的跑过）。
 *
 * `plugin` 在下面才 import，所以这里**惰性**取：第一次真正被读的那一刻（t06 里，此时装配早
 * 已完成）才去问计数器。不能等到 t06 才开始记：t06 自己的 `rt.dispose()` 也会 +1。
 */
const WIPED = emptyProfile(E2E_ROOT)
process.env.DSH_HOME = SANDBOX

/** True when `child` is `parent` or sits below it. */
function within(parent, child) {
  const from = resolve(parent).toLowerCase().replace(/[\\/]+$/, '')
  const to = resolve(child).toLowerCase()
  return to === from || to.startsWith(`${from}\\`) || to.startsWith(`${from}/`)
}

const USER_DSH = join(os.homedir(), '.dsh')
/** t06 已经把 profile 的内容清空了（退出钩子不必再来一次）。 */
let profileEmptied = false
process.on('exit', () => {
  if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = ORIGINAL_DSH_HOME
  if (!profileEmptied) {
    // Best effort, and only the CONTENTS: the fixed profile directory stays (Task 26 A-3). On
    // Windows a Host that was never disposed keeps file handles open, so files under it may
    // survive until the process is gone — they are inert temp data inside ONE known directory,
    // and the next run empties them again before using the profile.
    try {
      emptyProfile(SANDBOX)
    } catch {
      // the exit hook is not the place to fail
    }
  }
})

const PLUGIN = new URL('../', import.meta.url)
const lib = name => import(new URL(`lib/${name}`, PLUGIN).href)

/** `[id] {...}` lines, the same reporter style as `test/probes/harness.mjs`. */
function record(id, value) {
  process.stdout.write(`[${id}] ${JSON.stringify(value)}\n`)
}

const LEAD_ONLY = ['team_list', 'team_delegate', 'team_halt']
const MEMBER_TOOLS = ['team_update', 'team_post', 'team_ask']

// ---------------------------------------------------------------------------
// Host fixtures.
// ---------------------------------------------------------------------------
const boot = await import('./probes/_tooling/host-boot.mjs')
const locate = await import('./probes/_tooling/locate-host.mjs')

const LOCATED = locate.locateHost()
const PACKAGES = LOCATED.asar ? await boot.preparePackages(LOCATED.asar) : null
const plugin = await import(new URL('index.js', PLUGIN).href)

/**
 * 兜底链计数在**任何挂载之前**的基线（Task 26 A-3 契约 ③ 要用）。
 *
 * 位置很重要：必须在 `plugin` 已 import、**而任何 `apply` 都还没跑**的这一刻取。抽到别处
 * （比如放进 helper 惰性取）就会在装配之后才读数 —— 那时 t06 自己的 `rt.dispose()` 已经
 * 把计数推上去了，"兜底链跑过没有"就永远为真，等于没断言。
 */
const FALLBACK_BEFORE = plugin.__ledgerFallbackStats?.() ?? { install: 0, called: 0, closed: 0 }

/**
 * Boot the installed Host and mount the plugin through its real entry point.
 *
 * The context is the Host's own `Context` behind a small proxy: `ctx.get(name)` / `ctx.on` /
 * `ctx.effect` / `ctx.logger` all come from it, so `agent/status` reaches the plugin exactly as
 * it does in the app. `services` lets a test add what this minimal Host does not mount —
 * `connection` (the auth fence) and `webServer` are the app's, not the probe's.
 */
async function mount(name, dataDir, services = {}) {
  const host = await boot.bootHost(PACKAGES)
  const { ctx } = host
  const sandbox = dataDir ?? join(SANDBOX, name)
  const rt = plugin.apply(makePluginCtx(ctx, services), { dataRoot: sandbox })
  await new Promise(done => setTimeout(done, 100))
  return { host, ctx, rt, sandbox }
}

/**
 * The Cordis-shaped plugin context over a live Host `Context`.
 *
 * `ctx.get` is proxied through `services` first: this probe Host mounts only the agent core, so
 * services the app provides (`connection` = the auth fence, `webServer`) are supplied per test.
 */
function makePluginCtx(ctx, services = {}) {
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'get') return service => (service in services ? services[service] : target.get(service))
      if (prop === 'sessions') return target.get('sessions')
      const value = target[prop]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * The auth fence the routes require (fail-closed without it). `requestRejection` answers
 * `undefined` for admission; the real one is the app's `Connection` service.
 */
const ALLOW_ALL = { requestRejection: () => undefined }

/** Parse a route response body: the snapshot op answers raw JSON, the others an envelope. */
function jsonBody(response) {
  try {
    return JSON.parse(String(response.body ?? ''))
  } catch {
    return null
  }
}

let providerSeq = 0
const providerId = label => `e2e-${label}-${++providerSeq}`

/**
 * Seed a team the way the panel's `create-team` does: roster through the real store, the Lead's
 * session through the real `agents.create`.
 */
async function seedTeam(mounted, options = {}) {
  const { ctx, sandbox } = mounted
  const team = await lib('state/team.js')
  const lock = await lib('state/lock.js')
  const { newTeamId, newAgentId } = await lib('ids.js')

  await lock.acquire(sandbox, { jitter: 0, __pid: process.pid })
  const teamId = newTeamId()
  const leadId = newAgentId()
  const roster = team.emptyTeam({ id: teamId, name: options.name ?? 'e2e', leadId, workspaceId: 'ws_e2e', createdAt: Date.now() })
  roster.phase = 'running'
  const added = team.__addAgent(roster, { id: leadId, name: 'Lead', isLead: true, persona: '你是这个团队的 Lead。', capabilities: [] })
  if (added.ok !== true) throw new Error(`__addAgent(Lead) 拒绝：${JSON.stringify(added)}`)
  const handle = await ctx.get('agents').create({ meta: { cwd: sandbox }, agentOptions: {} })
  roster.agents[leadId].sessionId = handle.agent.id
  mounted.handles.push(handle)
  await team.writeTeam(sandbox, teamId, roster)
  return { teamId, leadId, leadSession: handle.agent.id }
}

/** Add a member through the real store; returns its id. */
async function addMember(mounted, teamId, { name, model }) {
  const team = await lib('state/team.js')
  const { newAgentId } = await lib('ids.js')
  const id = newAgentId()
  await team.mutateTeam(mounted.sandbox, teamId, (roster) => {
    const added = team.__addAgent(roster, { id, name, persona: `你是 ${name}。`, capabilities: [], model: model ?? null })
    if (added.ok !== true) throw new Error(`__addAgent 拒绝：${JSON.stringify(added)}`)
  })
  return id
}

/** Create a task + its work (what `team_delegate` does, minus the model). */
async function queueTask(mounted, teamId, { from, to, subject }) {
  const team = await lib('state/team.js')
  const { newTaskId } = await lib('ids.js')
  const db = await mounted.rt.db()
  const taskId = newTaskId()
  await team.mutateTeam(mounted.sandbox, teamId, async (roster) => {
    const added = team.__addTask(roster, { id: taskId, subject, assignee: to })
    if (added.ok !== true) throw new Error(`__addTask 拒绝：${JSON.stringify(added)}`)
    const workId = await db.createWork({
      teamId, kind: 'delegation', from, to, priority: 0,
      payload: { text: subject, taskId, by: from, origin: 'delegate' },
    })
    roster.tasks[taskId].outgoing = { workId }
  })
  return taskId
}

/** Poll until `predicate()` is true; returns elapsed ms, or throws with the diagnosis. */
async function until(predicate, { ms = 8000, label = 'condition', onTimeout } = {}) {
  const started = Date.now()
  while (Date.now() - started < ms) {
    if (await predicate()) return Date.now() - started
    await new Promise(done => setTimeout(done, 25))
  }
  const extra = onTimeout === undefined ? undefined : await onTimeout()
  throw new Error(`等不到「${label}」（${ms}ms）${extra === undefined ? '' : ` :: ${JSON.stringify(extra)}`}`)
}

/**
 * A scripted model standing in for a member (or a Lead).
 *
 * Chunk protocol — the adapter yields a **bare `LlmChunk`**, never a `{ type: 'chunk', chunk }`
 * envelope: `agent-loop`'s `AssistantStreamAttempt.push(chunk)` hands the value straight to
 * `AssistantStreamAccumulator.push({ time, chunk })`, and a stray envelope fails with
 * `unreachable variant in AssistantStreamAccumulator.push` (measured while writing this file).
 * `prepareCall(provider, model, signal)` returns `{ model, stream(options) }` — the request
 * (`messages`, `tools`) arrives as `options` of `stream`.
 */
function scriptedModel(host, provider, script) {
  const { LlmAdapter } = host.modules['dsh-llm']
  const requests = []
  const offered = []
  const errors = []
  class Scripted extends LlmAdapter {
    async prepareCall(providerId_, model) {
      return {
        model: { provider: providerId_, id: model, name: model },
        stream: options => this.run(options),
      }
    }

    async *run(options) {
      requests.push(options)
      offered.push((options?.tools ?? []).map(tool => tool?.name).filter(Boolean).sort())
      try {
        const steps = script({ request: options, turn: requests.length }) ?? [{ text: '完成了。' }]
        let index = 0
        let calls = 0
        for (const step of steps) {
          if (step.text !== undefined) {
            yield { type: 'text-delta', index, text: step.text }
            index += 1
            continue
          }
          const id = step.id ?? `call-${requests.length}-${++calls}`
          const call = { type: 'tool-call', id, name: step.call, arguments: JSON.stringify(step.args ?? {}) }
          yield { type: 'block-start', index, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index, id, name: call.name, argumentsDelta: call.arguments }
          yield { type: 'block-end', index, block: call }
          index += 1
        }
        yield { type: 'finish', reason: { kind: calls > 0 ? 'tool-calls' : 'stop' } }
      } catch (error) {
        errors.push(`${error?.message ?? error}`)
        throw error
      }
    }
  }
  host.services.llm.registerAdapter([provider], new Scripted())
  return { provider, requests, offered, errors }
}

/** Concatenated text of every message the model was given, in order. */
const requestText = request => (request?.messages ?? [])
  .map(message => (message.content ?? []).map(block => block.text ?? '').join(''))
  .join('\n')

/** A member that replays whatever the dispatch message handed it (E-1): token, task, work. */
function replayingMember(seen) {
  return ({ request }) => {
    const text = requestText(request)
    const attempt = /(att_[0-9a-f]+)/.exec(text)?.[1] ?? null
    const task = /(k_[0-9a-f]+)/.exec(text)?.[1] ?? null
    seen.push({ attempt, task })
    return [{
      call: 'team_update',
      args: { task_id: task, attempt_id: attempt, status: 'completed', summary: '做完了。' },
      id: 'update-1',
    }]
  }
}

const mounted = []
async function mountTracked(name) {
  const value = await mount(name)
  value.handles = []
  // 本文件自己开过的账本（`rt.db()` 交回来的是**同一个**对象，但我们要在收尾时显式关它 ——
  // 一个 `DatabaseSync` 句柄不会因为别人关了同名文件就消失）。
  value.extraDbs = []
  mounted.push(value)
  return value
}

/** 关掉一个挂载点自己的账本（插件那一份与测试那一份都要关），返回被关掉的那一个。 */
async function closeQuietly(rt) {
  try {
    if (typeof rt?.dispose === 'function') await rt.dispose()
    const db = await rt?.db?.()
    if (db !== null && db !== undefined && typeof db.close === 'function') {
      db.close()
      return db
    }
    return null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// t00 — isolation is a test, not a comment.
// ---------------------------------------------------------------------------
test('t00 隔离：用一个临时 profile，绝不碰 ~/.dsh', () => {
  const ok = process.env.DSH_HOME === SANDBOX
    && within(os.tmpdir(), SANDBOX)
    && !within(USER_DSH, SANDBOX)
    && !within(SANDBOX, USER_DSH)
  record('t00-isolation', {
    ok,
    dshHome: process.env.DSH_HOME,
    underSystemTemp: within(os.tmpdir(), SANDBOX),
    seesUserDsh: within(USER_DSH, SANDBOX) || within(SANDBOX, USER_DSH),
    originalDshHome: ORIGINAL_DSH_HOME ?? null,
  })
  assert.equal(ok, true, `隔离失败：DSH_HOME=${process.env.DSH_HOME} 必须是本次新建、在系统临时目录、与用户 .dsh 无关的目录`)
})

// ---------------------------------------------------------------------------
// t01 — a real member session can call the member tools (D1 regression).
// ---------------------------------------------------------------------------
test('t01 真会话一轮里调通 team_post（D1 回归）', { timeout: 180_000 }, async () => {
  if (PACKAGES === null) return record('t01', { skipped: true, reason: locate.describeMissing() })
  const frame = await mountTracked('t01')
  const { host, rt, sandbox } = frame
  const team = await lib('state/team.js')
  const { readEventsDetailed } = await lib('state/events.js')

  const seeded = await seedTeam(frame, { name: '群发言' })
  const alice = await addMember(frame, seeded.teamId, { name: 'Alice' })
  const model = scriptedModel(host, providerId('post'), ({ turn }) => (turn === 1
    ? [{ call: 'team_post', args: { text: '大家好，我是 Alice。' } }]
    : [{ text: '已经在群里打过招呼。' }]))
  await team.mutateTeam(sandbox, seeded.teamId, (roster) => {
    roster.agents[alice].model = { provider: model.provider, model: 'scripted' }
  })
  await queueTask(frame, seeded.teamId, { from: seeded.leadId, to: alice, subject: '在群里打个招呼' })

  const dispatched = await rt.scheduler.dispatchTo(seeded.teamId, alice, { byAgentId: seeded.leadId })


  const took = await until(async () => {
    const { events } = await readEventsDetailed(sandbox, seeded.teamId)
    return events.some(event => event.kind === 'group')
  }, { label: 'kind:group', ms: 20_000, onTimeout: () => ({ errors: model.errors, turns: model.requests.length }) })

  const { events } = await readEventsDetailed(sandbox, seeded.teamId)
  const post = events.find(event => event.kind === 'group')
  const offered = model.offered[0] ?? []
  const value = {
    dispatched: dispatched.reason,
    offeredToModel: offered,
    memberToolsetComplete: MEMBER_TOOLS.every(name => offered.includes(name)),
    leadOnlyLeaked: offered.filter(name => LEAD_ONLY.includes(name)),
    groupAuthorIsAlice: post?.by === alice,
    modelTurns: model.requests.length,
    tookMs: took,
  }
  record('t01', { ok: value.memberToolsetComplete && value.groupAuthorIsAlice === true, ...value })

  assert.equal(value.dispatched, 'delivered', '前置：派活必须投出去')
  assert.equal(value.memberToolsetComplete, true, `成员会话的工具面必须齐全（实际 ${JSON.stringify(offered)}）`)
  assert.deepEqual(value.leadOnlyLeaked, [], '成员会话不许看得见 Lead 专属工具（隔离第一层）')
  assert.equal(value.groupAuthorIsAlice, true, '群历史里这条发言的作者必须是 Alice')
  await host.dispose()
})

// ---------------------------------------------------------------------------
// t02 — A-1: dispatch -> settle -> the result comes back to the Lead.
// ---------------------------------------------------------------------------
test('t02 A-1 派活 -> 完成 -> 结果回到 Lead（等价判据）', { timeout: 180_000 }, async () => {
  if (PACKAGES === null) return record('t02', { skipped: true, reason: locate.describeMissing() })
  const frame = await mountTracked('t02')
  const { host, rt, sandbox } = frame
  const team = await lib('state/team.js')
  const { readEventsDetailed } = await lib('state/events.js')

  const seeded = await seedTeam(frame, { name: 'A-1 闭环' })
  const bob = await addMember(frame, seeded.teamId, { name: 'Bob' })
  const seen = []
  const model = scriptedModel(host, providerId('a1'), replayingMember(seen))
  await team.mutateTeam(sandbox, seeded.teamId, (roster) => {
    roster.agents[bob].model = { provider: model.provider, model: 'scripted' }
  })

  // Dispatch the way the product does: `team_delegate` runs under the Lead's session. This matters
  // for A-1 — the terminal-status path settles the work named by `task.outgoing.workId`, and that
  // pointer is written by `team_delegate` itself (`lead.js:586`). A hand-made work with no
  // `outgoing` pointer is not the product's shape.
  const { leadTools } = await lib('tools/lead.js')
  const delegate = leadTools(rt).find(definition => definition.name === 'team_delegate')
  const delegated = await delegate.execute({ to: 'Bob', goal: '把接口改完' }, { agent: { id: seeded.leadSession } })
  const taskId = delegated?.taskId ?? null
  const dispatched = { reason: delegated?.ok === true ? 'delegated' : `refused:${delegated?.code ?? 'unknown'}` }

  let taskStatus = null
  let timedOut = null
  try {
    await until(async () => {
      const roster = await team.readTeam(sandbox, seeded.teamId)
      taskStatus = roster.tasks[taskId]?.status ?? null
      return taskStatus === 'completed'
    }, { ms: 20_000, label: '任务 completed' })
  } catch (error) {
    timedOut = String(error.message).slice(0, 240)
  }

  const roster = await team.readTeam(sandbox, seeded.teamId)
  const { events } = await readEventsDetailed(sandbox, seeded.teamId)
  const kinds = [...new Set(events.map(event => event.kind))].sort()
  // ★ 读 Lead 会话里的消息要读 **`session.log`**：真宿主交给我们的 Agent 上没有 `messages`
  //   属性（它的键是 `loopCtx` / `session` / `inbox` / `frozenMessages` …），消息在
  //   `agent.session.log` 里。第一版这里读 `leadLive?.messages` 永远是 `undefined`，
  //   于是 `leadSawResult` 恒为 `false` —— 那是**判据读错了位置**，不是产品没回递
  //   （fix round 6）。
  // ⚠️ `until()` 回的是**等待毫秒数**，不是谓词的值。所以谓词只断言"收到了"，读出来另取一次。
  const leadSawResult = await until(async () => {
    const live = frame.ctx.get('agents').get(seeded.leadSession)
    const log = Array.isArray(live?.session?.log) ? live.session.log : []
    return log.some(entry => String(JSON.stringify(entry)).includes('做完了'))
  }, { ms: 10_000, label: 'Lead 会话收到结果' }).then(() => true, () => false)
  const workId = roster.tasks[taskId]?.outgoing?.workId ?? null
  const t02Db = await rt.db()
  frame.extraDbs.push(t02Db)
  const work = workId === null ? null : await t02Db.getWork(workId)
  const value = {
    delegated: delegated?.ok ?? false,
    memberSawAttempt: seen[0]?.attempt ?? null,
    memberSawTask: seen[0]?.task ?? null,
    taskStatus,
    workStatus: work?.status ?? null,
    leadSawResult,
    vocabulary: kinds,
    settleWritten: kinds.includes('settle'),
    replyWritten: kinds.includes('reply'),
    timedOut,
  }
  record('t02', {
    ok: value.taskStatus === 'completed' && value.workStatus === 'done' && value.leadSawResult === true,
    ...value,
  })

  assert.equal(value.delegated, true, `前置：team_delegate 必须成功（实际 ${JSON.stringify(delegated)}）`)
  assert.equal(value.timedOut, null, `A-1 闭环走不通：任务停在 ${taskStatus}`)
  assert.equal(value.taskStatus, 'completed')
  assert.equal(value.workStatus, 'done', '任务到终态时它那条 work 必须被结算成 done')
  assert.equal(value.leadSawResult, true, '成员的结果必须回到 Lead')
  assert.equal(value.settleWritten, false, 'P0 不写 settle（等价判据：task completed + task-update + work done）')
  await host.dispose()
})

// ---------------------------------------------------------------------------
// t03 — A-2: two members work in parallel.
//
// Scope note: "two members hold work at the same time" is a **scheduler/snapshot** fact, so it is
// checked against the delivered dispatch (task `in_progress` + a `running` work per member) and
// the snapshot's live `activity`. It does NOT wait for the members' turns to finish — that is
// A-1's round trip, which is blocked (see t02): once a member completes its task, nothing settles
// its work, so the next dispatch to a *third* member still goes out but the per-member `activity`
// goes back to idle and stays there.
// ---------------------------------------------------------------------------
test('t03 A-2 两个成员并行：各自拿到独立的活，任务不重复派', { timeout: 180_000 }, async () => {
  if (PACKAGES === null) return record('t03', { skipped: true, reason: locate.describeMissing() })
  const frame = await mountTracked('t03')
  const { host, rt, sandbox } = frame
  const team = await lib('state/team.js')
  const { snapshot } = await lib('snapshot.js')

  const seeded = await seedTeam(frame, { name: 'A-2 并行' })
  const members = []
  for (const name of ['Ann', 'Ben']) {
    const id = await addMember(frame, seeded.teamId, { name })
    const model = scriptedModel(host, providerId('a2'), () => null)
    await team.mutateTeam(sandbox, seeded.teamId, (roster) => {
      roster.agents[id].model = { provider: model.provider, model: 'scripted' }
    })
    members.push({ id, name, model })
  }
  const tasks = {}
  for (const member of members) {
    tasks[member.id] = await queueTask(frame, seeded.teamId, { from: seeded.leadId, to: member.id, subject: `给 ${member.name} 的活` })
  }

  // Two dispatches that overlap in time: each materialize is async (hundreds of ms).
  const both = await Promise.all(members.map(member =>
    rt.scheduler.dispatchTo(seeded.teamId, member.id, { byAgentId: seeded.leadId })))

  const db = await rt.db()
  frame.extraDbs.push(db)
  const openWorks = await db.listOpenWorks(seeded.teamId)
  const roster = await team.readTeam(sandbox, seeded.teamId)
  const snap = await snapshot(rt, seeded.teamId)
  // ★ 真机判据：快照必须带 limits（设计 §5.3）。前端拿不到它就只能吃自己的硬编码兜底，
  //   于是"把默认值改一处"变成"改两处，而且界面上看不出改错了"。
  assert.deepEqual(snap.limits?.maxConcurrentPerBot, { default: 4, min: 1, max: 16 }, '真宿主快照要带并发上限')
  const perMember = members.map((member) => {
    const agent = snap.agents.find(entry => entry.id === member.id)
    return {
      name: member.name,
      taskStatus: roster.tasks[tasks[member.id]]?.status,
      taskAttempt: roster.tasks[tasks[member.id]]?.attemptId ?? null,
      sessionId: agent?.sessionId ?? null,
      currentTask: agent?.currentTask ?? null,
      activity: agent?.activity ?? null,
      runningWorks: openWorks.filter(work => work.to === member.id && work.status === 'running').length,
    }
  })
  const value = {
    dispatched: both.map(entry => entry.reason),
    perMember,
    distinctSessions: new Set(perMember.map(entry => entry.sessionId).filter(Boolean)).size,
    distinctTasks: new Set(perMember.map(entry => entry.currentTask).filter(Boolean)).size,
    tasksInProgress: perMember.every(entry => entry.taskStatus === 'in_progress'),
    duplicateRunning: perMember.some(entry => entry.runningWorks > 1),
  }
  record('t03', {
    ok: value.distinctSessions === 2 && value.distinctTasks === 2 && value.tasksInProgress && !value.duplicateRunning,
    ...value,
  })

  assert.deepEqual(value.dispatched, ['delivered', 'delivered'], '前置：两条派活都要投出去')
  assert.equal(value.distinctSessions, 2, '两个成员各自有自己的会话（并行物化）')
  assert.equal(value.distinctTasks, 2, '两个成员的 currentTask 必须不同（各干各的）')
  assert.equal(value.tasksInProgress, true, '两条任务都必须在 in_progress（同时拿到活）')
  assert.equal(value.duplicateRunning, false, '账本里不许有重复的 running work')
  await host.dispose()
})

// ---------------------------------------------------------------------------
// t04 — A-3: the panel snapshot follows the truth, and survives a restart.
// ---------------------------------------------------------------------------
test('t04 A-3 面板快照跟着真实状态走；重启后仍一致', { timeout: 180_000 }, async () => {
  if (PACKAGES === null) return record('t04', { skipped: true, reason: locate.describeMissing() })
  // The routes are fail-closed without a `connection` (503 by design), so this test supplies the
  // fence the app provides. It is the ONLY stand-in in this test; the rest is real.
  const host = await boot.bootHost(PACKAGES)
  const { ctx } = host
  const sandbox = join(SANDBOX, 't04')
  const rt = plugin.apply(makePluginCtx(ctx, { connection: ALLOW_ALL }), { dataRoot: sandbox })
  await new Promise(done => setTimeout(done, 100))
  const frame = { host, ctx, rt, sandbox, handles: [] }
  mounted.push(frame)
  const team = await lib('state/team.js')
  const { snapshot } = await lib('snapshot.js')
  // opSnapshot returns an HTTP answer ({ status, headers, body }) directly, so it is awaited
  // as-is; respond() is only needed for the envelope answers the other ops return.
  // See the route contract in lib/web-routes.js (respond() and opSnapshot()).

  const get = req => rt.routes.handle('snapshot', { teamId: seeded.teamId }, req)

  const seeded = await seedTeam(frame, { name: 'A-3 灯' })
  const bob = await addMember(frame, seeded.teamId, { name: 'Bob' })
  const model = scriptedModel(host, providerId('a3'), ({ turn }) => (turn === 1 ? [{ text: '先想一下。' }] : null))
  await team.mutateTeam(sandbox, seeded.teamId, (roster) => {
    roster.agents[bob].model = { provider: model.provider, model: 'scripted' }
  })
  const taskId = await queueTask(frame, seeded.teamId, { from: seeded.leadId, to: bob, subject: 'A-3 的活' })

  // 1) The route answers with a quoted ETag and 304s on `If-None-Match`.
  const first = await get({ method: 'GET' })
  const etag = first.headers?.etag ?? null
  const repeat = await get({ method: 'GET', headers: { 'if-none-match': etag } })
  const snapBefore = jsonBody(first)

  // 2) A dispatch must change what the panel sees within 1s — the poll interval the panel uses.
  const started = Date.now()
  const dispatched = await rt.scheduler.dispatchTo(seeded.teamId, bob, { byAgentId: seeded.leadId })
  const after = await get({ method: 'GET' })
  const took = Date.now() - started
  const snapAfter = jsonBody(after)
  const bobAfter = snapAfter?.agents?.find(agent => agent.id === bob) ?? null

  // 3) The live layer, sampled right after the dispatch. A turn can be very short (this file's
  //    fake model finishes in one step), so this is a best-effort sample of the `working` read;
  //    what A-3 really needs — "the live value comes from the registry, not the roster file" — is
  //    shown by step 4 (`unknown` once the registry no longer has the session).
  let sawLiveWorking = false
  let liveSamples = 0
  for (let i = 0; i < 40; i += 1) {
    const snap = await snapshot(rt, seeded.teamId)
    liveSamples += 1
    if (snap.agents.find(agent => agent.id === bob)?.activity === 'working') sawLiveWorking = true
    await new Promise(done => setTimeout(done, 25))
  }

  // 4) A restart: the old Host goes away and a fresh one mounts the SAME data directory. Delivered
  //    facts must persist; the live layer legitimately drops to `unknown`, because the old session
  //    does not exist in the new process.
  await team.mutateTeam(sandbox, seeded.teamId, (roster) => {
    roster.tasks[taskId].status = 'completed'
    roster.tasks[taskId].attemptId = null
  })
  const settledBefore = await snapshot(rt, seeded.teamId)
  await host.dispose()
  const restartedHost = await boot.bootHost(PACKAGES)
  const restartedRt = plugin.apply(makePluginCtx(restartedHost.ctx, { connection: ALLOW_ALL }), { dataRoot: sandbox })
  await new Promise(done => setTimeout(done, 100))
  try {
    const settledAfter = await snapshot(restartedRt, seeded.teamId)
    const taskBefore = settledBefore.tasks.find(task => task.id === taskId)
    const taskAfter = settledAfter.tasks.find(task => task.id === taskId)
    const bobBefore = settledBefore.agents.find(agent => agent.id === bob)
    const bobAfterRestart = settledAfter.agents.find(agent => agent.id === bob)

    const value = {
      etagQuoted: typeof etag === 'string' && /^"[0-9a-f]{64}"$/.test(etag),
      notModified: repeat.status === 304,
      snapshotIsRawJson: snapBefore?.schemaVersion === 1 && Array.isArray(snapBefore?.agents),
      dispatchTookMs: took,
      dispatchVisibleInOnePoll: took <= 1000,
      activityBefore: snapBefore?.agents?.find(agent => agent.id === bob)?.activity ?? null,
      activityAfterDispatch: bobAfter?.activity ?? null,
      afterCurrentTask: bobAfter?.currentTask ?? null,
      liveSamples,
      sawLiveWorking,
      taskBeforeRestart: { status: taskBefore?.status, state: taskBefore?.state },
      taskAfterRestart: { status: taskAfter?.status, state: taskAfter?.state },
      badgeBeforeRestart: bobBefore?.badge ?? null,
      badgeAfterRestart: bobAfterRestart?.badge ?? null,
      activityAfterRestart: bobAfterRestart?.activity ?? null,
      dispatched: dispatched.reason,
    }
    record('t04', {
      ok: value.etagQuoted && value.notModified && value.snapshotIsRawJson && value.dispatchVisibleInOnePoll
        && value.taskAfterRestart.state === 'completed' && value.badgeAfterRestart === 'delivered'
        && value.activityAfterRestart === 'unknown',
      ...value,
    })

    assert.equal(value.etagQuoted, true, 'ETag 必须是带引号的 64 位 hex（RFC 9110 entity-tag）')
    assert.equal(value.notModified, true, 'If-None-Match 命中必须回 304')
    assert.equal(value.snapshotIsRawJson, true, '快照 op 回的必须是裸快照 JSON（客户端直接 JSON.parse）')
    assert.equal(value.dispatched, 'delivered', '前置：派活要投出去')
    assert.equal(value.dispatchVisibleInOnePoll, true, `派活后第一次取快照就该看见变化（实际 ${took}ms）`)
    assert.equal(value.afterCurrentTask, taskId, '派活之后快照里 currentTask 必须是这一条')
    assert.equal(value.taskAfterRestart.state, 'completed', '重启后任务状态仍然是已交付')
    assert.equal(value.badgeAfterRestart, 'delivered', '重启后成员徽标仍然是已交付')
    assert.equal(value.activityAfterRestart, 'unknown', '重启后活体层是 unknown（新进程里没有那条会话）——这是诚实值')
  } finally {
    await restartedHost.dispose()
    // t04 自己挂了**第二条**插件实例（同一个数据目录、另一条连接）：收尾时一起关。
    await closeQuietly(restartedRt)
  }
})

// ---------------------------------------------------------------------------
// t05 — E-1: the dispatch message must carry the attempt token. This one may be RED.
// ---------------------------------------------------------------------------
test('t05 派活消息必须把 attempt 令牌交给成员（E-1）', { timeout: 180_000 }, async () => {
  if (PACKAGES === null) return record('t05', { skipped: true, reason: locate.describeMissing() })
  const frame = await mountTracked('t05')
  const { host, rt, sandbox } = frame
  const team = await lib('state/team.js')

  const seeded = await seedTeam(frame, { name: 'E-1 令牌' })
  const carol = await addMember(frame, seeded.teamId, { name: 'Carol' })
  const model = scriptedModel(host, providerId('e1'), () => null)
  await team.mutateTeam(sandbox, seeded.teamId, (roster) => {
    roster.agents[carol].model = { provider: model.provider, model: 'scripted' }
  })
  const taskId = await queueTask(frame, seeded.teamId, { from: seeded.leadId, to: carol, subject: '看一眼' })
  const dispatched = await rt.scheduler.dispatchTo(seeded.teamId, carol, { byAgentId: seeded.leadId })
  await until(() => model.requests.length > 0, { label: '成员收到第一轮请求', ms: 15_000 })

  const roster = await team.readTeam(sandbox, seeded.teamId)
  const minted = roster.tasks[taskId].attemptId ?? null
  const delivered = requestText(model.requests[0])
  const value = {
    dispatched: dispatched.reason,
    mintedToken: minted,
    tokenInMessage: minted !== null && delivered.includes(minted),
    taskIdInMessage: delivered.includes(taskId),
    workRefInMessage: /#w_[0-9a-f]+/.test(delivered),
    messageTail: delivered.slice(-260),
  }
  record('t05', { ok: value.tokenInMessage, ...value })

  assert.equal(value.dispatched, 'delivered', '前置：派活得投出去')
  assert.notEqual(value.mintedToken, null, '前置：派活必须生成一代令牌')
  assert.equal(value.tokenInMessage, true,
    `E-1 缺陷：派活消息里没有这一代的 attempt 令牌（${value.mintedToken}），成员拿不到 team_update 的 CAS 凭据；`
    + '按裁定不许去名册读。消息原文见 messageTail。')
  await host.dispose()
})

// ---------------------------------------------------------------------------
// t06 — the temp profile contract the Host actually allows (Task 26 A-3).
//
// Three things are asserted, and all three are observable:
//   1. the profile is ONE fixed directory — running this file again does not add another one;
//   2. it starts empty of the previous run — the team ids found before the run are gone;
//   3. the fallback chain ran — counted, not inferred from a directory disappearing.
//
// What is deliberately NOT asserted: "the directory is gone after the run". The Host does not
// run the plugin's disposer on `host.dispose()` (measured), and an open `DatabaseSync` keeps its
// files undeletable on Windows for as long as the process lives. Asserting deletion would be
// asking the test to do something the Host forbids. Do not add retries: measured, they never win.
// ---------------------------------------------------------------------------
test('t06 收尾：固定的临时 profile 复用、开跑前清空、兜底链被调用过', async () => {
  // Release what each mount still holds, then close the ledgers through the plugin's own
  // `rt.dispose()` (the same function the `ctx.effect` disposer runs) and the test's own
  // connections. This is what makes "the fallback chain ran" a measured fact below.
  let disposedMounts = 0
  for (const frame of mounted) {
    try {
      await frame.host.dispose()
    } catch {
      // already gone
    }
    if (typeof frame.rt?.dispose === 'function') {
      try {
        await frame.rt.dispose()
        disposedMounts += 1
      } catch {
        // counted by `stillOpen` below
      }
    }
    for (const db of frame.extraDbs ?? []) {
      try {
        db.close()
      } catch {
        // already closed
      }
    }
  }
  const stillOpen = plugin.__openLedgers?.() ?? []

  // 1) One fixed directory: the system temp dir holds exactly this one agent-team e2e profile.
  const profiles = readdirSync(os.tmpdir(), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^dsh-agent-team-e2e/.test(entry.name))
    .map(entry => resolve(os.tmpdir(), entry.name))

  // 2) The previous run's teams are gone: the wipe at start removed their roster files, and the
  //    ones that could not be removed are still absent from this run's roster (nothing re-read
  //    them). Both directions are reported.
  const teamsNow = new Set(existsSync(join(SANDBOX, 'teams')) ? readdirSync(join(SANDBOX, 'teams')) : [])
  const previousSeen = PREVIOUS_RUN_TEAMS.filter(teamId => teamsNow.has(`${teamId}.json`))

  // 3) The fallback chain ran: every `rt.dispose()` above went through the counted close, so
  //    `closed` must have moved. (The `exit` hook cannot be awaited from inside the process —
  //    `install: 1` proves it is armed, and it calls the very same `flushOpenLedgers`.)
  const after = plugin.__ledgerFallbackStats?.() ?? { install: 0, called: 0, closed: 0 }
  const before = FALLBACK_BEFORE
  let removedNow = true
  try {
    profileEmptied = true
    emptyProfile(SANDBOX)
  } catch {
    removedNow = false
  }
  const value = {
    profile: SANDBOX,
    profilesFound: profiles.length,
    reusedFixedProfile: resolve(profiles[0] ?? '') === SANDBOX,
    previousTeams: PREVIOUS_RUN_TEAMS.length,
    previousTeamsStillPresent: previousSeen,
    wipe: { removed: WIPED.removed.length, kept: WIPED.kept.length, keptSample: WIPED.kept.slice(0, 5) },
    disposedMounts,
    mountedCount: mounted.length,
    stillOpenLedgers: stillOpen,
    fallback: { install: after.install, called: after.called, closed: after.closed, deltaClosed: after.closed - before.closed },
    emptiedNow: removedNow,
  }
  record('t06-cleanup', {
    ok: value.reusedFixedProfile && value.previousTeamsStillPresent.length === 0
      && value.stillOpenLedgers.length === 0 && value.disposedMounts === value.mountedCount
      && value.fallback.install >= 1 && value.fallback.deltaClosed >= 1,
    ...value,
  })

  // 1. Exactly one profile directory, and it is the one this run used.
  assert.deepEqual(profiles, [SANDBOX], `★ 系统临时目录里只许有一个 agent-team e2e profile（实际 ${JSON.stringify(profiles)}）`)
  // 2. Nothing from the previous run is visible in this one.
  assert.deepEqual(previousSeen, [], `★ 上一轮的名册不许在本次运行里出现（${JSON.stringify(previousSeen)}）`)
  // 3. The fallback chain ran, and nothing was left holding a ledger.
  assert.equal(value.disposedMounts, value.mountedCount, '★ 每个挂载点都要被 rt.dispose() 卸载过')
  assert.deepEqual(stillOpen, [], `★ 插件卸载之后不许再握着账本句柄（还开着：${JSON.stringify(stillOpen)}）`)
  assert.ok(value.fallback.install >= 1, '★ exit 兜底钩子必须已经装上（装不上 = 退出时没人关账本）')
  assert.ok(value.fallback.deltaClosed >= 1, `★ 兜底链必须真的被调用过并关掉账本（${JSON.stringify(value.fallback)}）`)
  assert.equal(value.emptiedNow, true, '★ profile 的内容必须清得掉（目录本身留着）')
})
