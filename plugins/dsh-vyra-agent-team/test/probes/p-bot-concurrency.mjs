/**
 * 探针 P-BOT-CONCURRENCY —— 「同一个 Bot 能不能同时跑多条会话」
 *
 * ## 为什么要有这个探针
 *
 * 设计稿假设"任务 = 一条新会话，所以一个 Bot 能跑多条"。架构评审（B-1）指出这个假设
 * **没有被验证过**：现有 `materialize(rt, teamId, agentId)` 的键里没有任务这一维，
 * 它按 `agentId` 复用会话；而 `mayWake` 对 `running` 答 false，第二条任务根本走不到闸门。
 *
 * 这个探针在**真宿主**上回答四个问题，结论决定设计走哪条路：
 *
 *   Q1  同一个 botId 连续调两次 `agents.create`，拿到的是两条独立会话吗？
 *   Q2  两条会话能不能**同时**是 running？（还是一运行，另一条就排队）
 *   Q3  往第二条会话 `followup`，它是被投进自己的队列，还是并进第一条的？
 *   Q4  `agent/status` 事件是按会话发的，还是按 Bot 发的？
 *
 * ## 用法
 *
 *   DSH_PROBE=1 node test/probes/p-bot-concurrency.mjs
 *
 * 不带 `DSH_PROBE=1` 直接退出 0（与其它 e2e 同一纪律）。
 * 结果写到 `docs/superpowers/reviews/p-bot-concurrency-result.json`，供设计文档引用。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.DSH_PROBE) process.exit(0)

const HERE = dirname(fileURLToPath(import.meta.url))
// HERE = <repo>/plugins/dsh-vyra-agent-team/test/probes
// 上溯 5 层到仓库根：probes → test → dsh-vyra-agent-team → plugins → <repo>
const OUT = resolve(HERE, '../../../../../docs/superpowers/reviews/p-bot-concurrency-result.json')

process.env.DSH_HOME = resolve(join(os.tmpdir(), 'dsh-agent-team-e2e'))

const boot = await import('./_tooling/host-boot.mjs').catch(() => null)
const locate = await import('./_tooling/locate-host.mjs').catch(() => null)

const result = {
  ranAt: new Date().toISOString(),
  answers: {},
  notes: [],
  verdict: null,
}

function record(key, value, note) {
  result.answers[key] = value
  if (note) result.notes.push(note)
}

async function main() {
  if (boot === null || locate === null) {
    result.verdict = 'skipped: 没有探针工具'
    return
  }
  const located = locate.locateHost()
  const packages = located.asar ? await boot.preparePackages(located.asar) : null
  if (packages === null) {
    result.verdict = `skipped: 找不到装好的 DSH（${locate.describeMissing()}）`
    return
  }
  const host = await boot.bootHost(packages)
  try {
    const agents = host.ctx.get('agents')
    if (agents === undefined || typeof agents.create !== 'function') {
      result.verdict = 'skipped: 宿主没有 agents.create'
      return
    }

    // ── Q1：同一 Bot 连续建两条会话 ────────────────────────────────────────
    // 宿主的 `agents.create` 回 `{ agent, dispose }`（探针实测），不是 `{ handle }`。
    const mkSession = async (title) => {
      const created = await agents.create({ setup: () => undefined, meta: { title } })
      const agent = created?.agent ?? created?.handle?.agent ?? null
      const id = agent?.id ?? agent?.session?.id ?? null
      return { id, agent, created }
    }

    const one = await mkSession('bot-identity-probe-1')
    const two = await mkSession('bot-identity-probe-2')
    record('Q1_two_separate_sessions', Boolean(one.id && two.id && one.id !== two.id), {
      one: one.id,
      two: two.id,
    })
    if (!one.id || !two.id) {
      result.verdict = 'inconclusive: 建会话失败，拿不到 id'
      return
    }

    // ── Q2：两条能不能同时 running ────────────────────────────────────────
    //
    // 第一版只等 1.2 秒就读状态，读到 idle —— 那可能是"turn 已结束"也可能是"还没开始"。
    // 这里改成**轮询 + 记录全过程**，区分三种结局：
    //   ① 两条都出现过 running，且时间**重叠** → 真并发
    //   ② 一条 running 时另一条始终 idle → 串行/互斥
    //   ③ 谁都没 running 过 → 探针没驱动成功，不能下结论
    const entryOf = (sessionId) => {
      const entry = agents.get?.(sessionId)
      const agent = entry?.agent ?? entry
      const status = agent?.status ?? entry?.status ?? null
      return { entry, agent, status }
    }

    const timeline = []
    const sample = () => {
      const { status: s1 } = entryOf(one.id)
      const { status: s2 } = entryOf(two.id)
      timeline.push({ at: Date.now(), one: s1, two: s2 })
    }

    const say = (sessionId, text) => {
      const { agent } = entryOf(sessionId)
      const target = agent ?? null
      if (typeof target?.followup !== 'function') return 'no-followup'
      target.followup({ role: 'user', content: [{ type: 'text', text }] })
      return 'sent'
    }

    const startedOne = say(one.id, '说一句「一」')
    const startedTwo = say(two.id, '说一句「二」')
    for (let i = 0; i < 40; i += 1) {
      sample()
      await new Promise((r) => setTimeout(r, 100))
    }

    const runningOne = timeline.filter((t) => t.one === 'running').length
    const runningTwo = timeline.filter((t) => t.two === 'running').length
    const overlap = timeline.filter((t) => t.one === 'running' && t.two === 'running').length
    const sawAny = runningOne + runningTwo > 0

    record('Q2_both_running', overlap > 0, {
      started: { one: startedOne, two: startedTwo },
      samples: timeline.length,
      runningTicks: { one: runningOne, two: runningTwo },
      overlapTicks: overlap,
      first: timeline.slice(0, 3),
      last: timeline.slice(-2),
    })
    record('Q2_conclusion', !sawAny ? 'inconclusive-no-turn' : (overlap > 0 ? 'parallel' : 'serial-or-mutex'), {
      sawAny,
    })

    const a1 = entryOf(one.id).agent
    const a2 = entryOf(two.id).agent
    record('Q3_distinct_agents', a1 !== a2 && a1?.id !== a2?.id, {
      agentOne: a1?.id ?? null,
      agentTwo: a2?.id ?? null,
    })

    // ── Q4：agent/status 事件按会话还是按 Bot ─────────────────────────────
    // 现有实现用 sessionId 做键（index.js 的 onAgentStatus），这里只确认事件里带的是会话 id。
    const seen = []
    const off = host.ctx.on('agent/status', (payload) => {
      seen.push(payload?.agent?.id ?? payload?.sessionId ?? payload?.id ?? null)
    })
    await say(one.id, '再说一句「三」')
    await new Promise((r) => setTimeout(r, 1200))
    off?.()
    record('Q4_status_events_keyed_by_session', seen.length > 0 && seen.every((id) => typeof id === 'string' && id !== ''), {
      sample: seen.slice(0, 6),
    })

    result.verdict = result.answers.Q1_two_separate_sessions && result.answers.Q2_both_running
      ? 'supported: 同一账号可并行多条会话'
      : 'constrained: 不能简单并行，需要按任务维度重建会话'
  } catch (error) {
    result.verdict = `error: ${String(error?.message ?? error)}`
  } finally {
    if (typeof host?.dispose === 'function') await host.dispose()
  }
}

await main()
await mkdir(dirname(OUT), { recursive: true })
await writeFile(OUT, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
console.log(JSON.stringify(result, null, 2))