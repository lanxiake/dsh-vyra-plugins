/**
 * 探针 P-SESSION-ID —— 「能不能自己指定会话 id，并据此反查任务」
 *
 * ## 为什么要有它
 *
 * 实现评审（IB-2）指出：`CreateAgentOptions.meta` 的白名单里**没有 bot/task 这一维**
 * （`dsh-agent/src/index.ts:80-87`），所以"任务会话第一轮"无法知道自己是哪条任务 ——
 * 除非**调用方自己指定 sessionId**。
 *
 * 而 `CreateAgentOptions.sessionId` 的契约写的是：
 *
 * > "The caller supplies the single live `sessionId` shared by the agent registry
 * >  and session log (e.g. an ACP-generated id)" —— `index.ts:60-68`
 *
 * 也就是说**调用方本来就该自己给 id**。但现有 `materialize.js` 从不传它，而是从 handle 里取，
 * 于是宿主自己 mint 一个随机 id。这个探针验证：**传了会用吗**。
 *
 * ## 四个问题
 *
 *   S1 传自定义 sessionId → 拿回的 agent.id 就是它吗？
 *   S2 那个会话能被 `agents.get(sessionId)` 查到吗？
 *   S3 重复传同一个 id → 拒绝（说明 id 唯一性被强制）？
 *   S4 用 `prefix-taskId` 的命名 → 能从 id 反推出任务吗（用于 registry 兜底）？
 *
 * ## 用法
 *
 *   DSH_PROBE=1 node test/probes/p-session-id.mjs
 *
 * 结果写到 `docs/superpowers/reviews/p-session-id-result.json`。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.DSH_PROBE) process.exit(0)

const HERE = dirname(fileURLToPath(import.meta.url))
// HERE = <repo>/plugins/dsh-vyra-agent-team/test/probes
// 上溯 5 层到仓库根：probes → test → dsh-vyra-agent-team → plugins → <repo>
const OUT = resolve(HERE, '../../../../../docs/superpowers/reviews/p-session-id-result.json')

process.env.DSH_HOME = resolve(join(os.tmpdir(), 'dsh-agent-team-e2e'))

const boot = await import('./_tooling/host-boot.mjs').catch(() => null)
const locate = await import('./_tooling/locate-host.mjs').catch(() => null)

const result = { ranAt: new Date().toISOString(), answers: {}, notes: [], verdict: null }

function record(key, value, note) {
  result.answers[key] = value
  if (note !== undefined) result.notes.push(note)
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

    // ★ 自定义 id：带上任务前缀，模拟 spawn 的命名
    const wanted = 'agent-team-task-k_dead01'
    let created = null
    let threw = null
    try {
      created = await agents.create({ sessionId: wanted, setup: () => undefined, meta: {} })
    } catch (error) {
      threw = String(error?.message ?? error)
    }

    const agent = created?.agent ?? null
    const gotId = agent?.id ?? agent?.session?.id ?? null

    // S1：传了会用吗
    record('S1_custom_session_id_honoured', gotId === wanted, {
      wanted,
      got: gotId,
      threw,
      createdKeys: created === null ? null : Object.keys(created),
    })

    // S2：能被查到吗
    const found = gotId === null ? null : agents.get?.(gotId)
    record('S2_gettable_by_custom_id', found !== undefined && found !== null, {
      foundType: found === null ? null : typeof found,
    })

    // S3：重复 id 会被拒吗
    let dupThrew = null
    try {
      await agents.create({ sessionId: wanted, setup: () => undefined, meta: {} })
    } catch (error) {
      dupThrew = String(error?.code ?? error?.message ?? error)
    }
    record('S3_duplicate_id_rejected', dupThrew !== null, { dupThrew })

    // S4：id 里能不能带出任务号（用于 registry 兜底）
    const m = /^agent-team-task-([A-Za-z0-9_]+)$/u.exec(gotId ?? '')
    record('S4_task_id_recoverable_from_session_id', m !== null, { recovered: m?.[1] ?? null })

    // 额外：如果没有传 sessionId，宿主会 mint 什么形状的 id
    const auto = await agents.create({ setup: () => undefined, meta: {} })
    const autoId = (auto?.agent?.id ?? auto?.agent?.session?.id) ?? null
    record('S5_auto_id_shape', autoId !== null, { autoId })

    result.verdict = result.answers.S1_custom_session_id_honoured
      ? 'supported: 调用方可自己指定会话 id（身份可从 id 反查）'
      : 'constrained: 宿主自己 mint id，需另找身份通道'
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