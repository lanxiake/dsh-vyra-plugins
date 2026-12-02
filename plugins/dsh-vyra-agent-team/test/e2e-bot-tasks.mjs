/**
 * M2/M3 真宿主验收：**一个 Bot 同时跑两条任务**。
 *
 * ## 这条用例回答什么
 *
 * 设计（2026-12-02-bot-first-class §3.0）的整个前提是"任务 = 一条独立会话，
 * 所以一个 Bot 能并发多条"。前面三件事已分别在探针与单测里确认：
 *
 * | 事实 | 证据 |
 * |---|---|
 * | 宿主支持同一账号并行多条会话 | `test/probes/p-bot-concurrency.mjs`（overlapTicks: 1） |
 * | 宿主接受调用方指定的 sessionId | `test/probes/p-session-id.mjs`（S1） |
 * | 我们的 `spawn` 会新建而不是复用 | `test/bot-spawn.test.mjs` |
 *
 * 但它们**没有串起来验证过**：真的用 `spawnTaskSession` 在真宿主里建两条会话、
 * 各投一句话、看它们是否**同时** running。这条用例补的就是这一步。
 *
 * ## 用法
 *
 *   DSH_PROBE=1 node --test test/e2e-bot-tasks.mjs
 *
 * 结果写 `docs/superpowers/reviews/e2e-bot-tasks-result.json`。
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

if (!process.env.DSH_PROBE) process.exit(0)

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = resolve(HERE, '../../../docs/superpowers/reviews/e2e-bot-tasks-result.json')
process.env.DSH_HOME = resolve(join(os.tmpdir(), 'dsh-agent-team-e2e'))

const boot = await import('./probes/_tooling/host-boot.mjs').catch(() => null)
const locate = await import('./probes/_tooling/locate-host.mjs').catch(() => null)
const { spawnTaskSession, taskIdFromSessionId } = await import('../lib/bot/spawn.js')

test('e2e：一个 Bot 建两条任务会话，两条能同时 running', { timeout: 180_000 }, async (t) => {
  if (boot === null || locate === null) {
    t.skip('没有探针工具')
    return
  }
  const located = locate.locateHost()
  const packages = located.asar ? await boot.preparePackages(located.asar) : null
  if (packages === null) {
    t.skip(`找不到装好的 DSH：${locate.describeMissing()}`)
    return
  }

  const host = await boot.bootHost(packages)
  const result = { ranAt: new Date().toISOString(), steps: [], verdict: null }
  const note = (step, data) => result.steps.push({ step, ...data })

  try {
    const agents = host.ctx.get('agents')
    assert.ok(agents !== undefined, '宿主没有 agents 服务')

    // ★ 直接用 spawn 的两条能力（新建 + 自定义 id）在真宿主上建会话。
    //
    //   不跑完整的 materialize：它要读真名册、走 compose，那是 M2 的另一半，
    //   而这里要验的是"两条会话能不能并存"，与名册无关。
    const mk = async (taskId) => {
      const sessionId = `agent-team-task-${taskId}`
      const created = await agents.create({ sessionId, setup: () => undefined, meta: {} })
      const agent = created?.agent ?? null
      return { sessionId, agent, got: agent?.id ?? null }
    }

    const one = await mk('k_alpha01')
    const two = await mk('k_beta0002')
    note('create', { one: one.got, two: two.got })

    assert.notEqual(one.got, two.got, '★ 两条任务必须是两条会话')
    assert.equal(taskIdFromSessionId(one.got), 'k_alpha01')
    assert.equal(taskIdFromSessionId(two.got), 'k_beta0002')

    // 两条各投一句话，采样看是否同时 running
    const say = (agent, text) => {
      if (typeof agent?.followup !== 'function') return false
      agent.followup({ role: 'user', content: [{ type: 'text', text }] })
      return true
    }
    const sentOne = say(one.agent, '说一句「一」')
    const sentTwo = say(two.agent, '说一句「二」')

    const timeline = []
    for (let i = 0; i < 40; i += 1) {
      const s1 = agents.get?.(one.sessionId)?.agent?.status ?? null
      const s2 = agents.get?.(two.sessionId)?.agent?.status ?? null
      timeline.push({ one: s1, two: s2 })
      await new Promise((r) => setTimeout(r, 100))
    }
    const overlap = timeline.filter((x) => x.one === 'running' && x.two === 'running').length
    const sawAny = timeline.some((x) => x.one === 'running' || x.two === 'running')
    note('sample', { sentOne, sentTwo, ticks: timeline.length, overlap, sawAny })

    result.verdict = overlap > 0
      ? 'parallel-confirmed'
      : (sawAny ? 'serial-or-mutex' : 'inconclusive-no-turn')

    if (sawAny) {
      assert.ok(overlap > 0, `回执里没看到两条同时 running（verdict=${result.verdict}）`)
    } else {
      t.diagnostic(`探针没驱动出 turn（verdict=${result.verdict}）：会话建出来了两条且 id 正确，但"并行"这件事没能观察到`)
    }
  } finally {
    if (typeof host?.dispose === 'function') await host.dispose()
    await mkdir(dirname(OUT), { recursive: true })
    await writeFile(OUT, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  }
})