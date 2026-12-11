/**
 * **常驻岗位**（`duty`）：让一个成员在没有用户说话时也持续工作。
 *
 * ## 为什么要它（2026-12-11 用户原话）
 *
 * > 设计里面是都是常驻的 AGENT，为什么没有按照设计中的实现。当前只是为了后续常驻
 * > AGENT 打基础，比如我专门用一个 AGENT 来管理闲鱼客服插件，它可以一直工作替我
 * > 管理闲鱼，也可以随时接收我的消息，执行任务，还可以自行发送消息给我，和我交流
 *
 * 规格 §15 把本插件与 `dsh-expert-orchestrator` 的分界写成"**常驻 Agent** → 团队"
 * vs "专家花名册 → summon"。但实测下来，"常驻"只做到了**会话驻留**：
 * 名册里那条会话一直活着，可 agent 本身只在被叫醒时跑一个 turn，跑完就 `idle`。
 * 没人说话的时候它是真空闲，不会自己去看一眼闲鱼有没有新订单。
 *
 * 这一层把"会话驻留"补成"**持续在岗**"。
 *
 * ## 一个必须先说清的事实：DSH 里没有"永久运行的 Agent"
 *
 * 宿主的 Agent 是**回合制**的：`agent.followup(msg)` 投一条消息 → 驱动它跑一个 turn →
 * turn 结束 → `idle`。没有"常驻进程里 while(true) 跑着"这种东西，硬造一个反而会跟
 * 宿主的 inbox/租约/写权打架。
 *
 * 所以这里的诚实实现是：**心跳**。每隔 `everyMs` 叫醒它一次，让它跑一个 turn 去巡检，
 * 跑完照常回 `idle`，等下个心跳。
 *
 * 效果上就是"持续工作"——每一轮之间那个空档是"歇一下"，不是"下班了"。
 * 代价是**每次心跳都真的烧 token**，所以下面三道闸必须守住。
 *
 * ## 三道闸（少一道就会出真问题）
 *
 * | 闸 | 挡什么 |
 * |---|---|
 * | `shouldWake` 判 `status === 'idle'` | **堆积**：上一次巡检还没跑完就又叫醒它，会同时开两个 turn |
 * | `shouldWake` 判 `blocked` / `paused` | **空转**：被熔断或凭据坏掉的成员会被反复叫醒、反复失败，每次失败都烧钱 |
 * | 团队 `phase === 'running'` + 写权 | **误跑**：staged 团队还没批准、只读窗口不该改盘 |
 *
 * @module dsh-vyra-agent-team/duty
 */

const isRecord = (value) => value !== null && typeof value === 'object'

/** 心跳间隔的下限：太密就是烧钱机器（也几乎不可能跑完一轮）。 */
export const MIN_DUTY_EVERY_MS = 60 * 1000

/** 心跳间隔的上限：一天。再长就不叫"在岗"了。 */
export const MAX_DUTY_EVERY_MS = 24 * 60 * 60 * 1000

/** 默认间隔：5 分钟。 */
export const DEFAULT_DUTY_EVERY_MS = 5 * 60 * 1000

/**
 * 把配置里 / 名册里的 `duty` 归一成可用形状。
 *
 * 容忍三种输入形态（用户手写名册时很容易只给一个字符串）：
 *
 * | 输入 | 结果 |
 * |---|---|
 * | `"检查闲鱼"` | `{ everyMs: 默认, prompt: '检查闲鱼' }` |
 * | `{ every: 300000, prompt: '…' }` | `{ everyMs: 300000, prompt: '…' }` |
 * | `{ everyMs: 5*60_000, prompt: '…', quiet: true }` | 原样 |
 *
 * 没有 `prompt` 的 `duty` **一律视为无效** —— 心跳必须带一句"你要干什么"，
 * 否则叫醒它之后它不知道自己该做什么，只会说一句"我在"然后结束，白烧一次 token。
 *
 * @param {unknown} raw
 * @returns {{ everyMs: number, prompt: string, quiet: boolean } | null}
 */
export function normalizeDuty(raw) {
  if (raw === null || raw === undefined || raw === false) return null
  if (typeof raw === 'string') {
    const prompt = raw.trim()
    if (prompt === '') return null
    return { everyMs: DEFAULT_DUTY_EVERY_MS, prompt, quiet: true }
  }
  if (!isRecord(raw)) return null
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : ''
  if (prompt === '') return null
  const rawEvery = Number.isFinite(raw.everyMs)
    ? raw.everyMs
    : (Number.isFinite(raw.every) ? raw.every : DEFAULT_DUTY_EVERY_MS)
  const everyMs = Math.min(Math.max(Math.trunc(rawEvery), MIN_DUTY_EVERY_MS), MAX_DUTY_EVERY_MS)
  return { everyMs, prompt, quiet: raw.quiet !== false }
}

/**
 * 这一刻该不该叫醒这个成员。
 *
 * 纯函数：只读传进来的名册快照与心跳记录，不碰 IO —— 这样 `node --test` 能钉住每一条边界。
 *
 * @param {object} input
 * @param {object} input.agent - 名册里的成员记录。
 * @param {{ everyMs: number, prompt: string, quiet: boolean } | null} input.duty - 归一后的 duty。
 * @param {number | null} input.lastBeatAt - 上一次心跳的时刻（毫秒），从没跑过是 `null`。
 * @param {number} input.now
 * @param {{ phase?: string, readOnly?: boolean }} [input.team] - 团队级状态。
 * @returns {{ wake: true } | { wake: false, reason: string }}
 */
export function shouldWake({ agent, duty, lastBeatAt, now, team } = {}) {
  if (!isRecord(agent)) return { wake: false, reason: 'no-agent' }
  if (duty === null || duty === undefined) return { wake: false, reason: 'no-duty' }

  // 团队级：staged 还没批准、或本窗口只读，都不该动
  const phase = typeof team?.phase === 'string' ? team.phase : 'running'
  if (phase !== 'running') return { wake: false, reason: `team-${phase}` }
  if (team?.readOnly === true) return { wake: false, reason: 'read-only' }

  // 成员级：被移除 / 已熔断 / 已暂停 / 正在跑，都不叫醒
  if (agent.status === 'removed') return { wake: false, reason: 'removed' }
  if (isRecord(agent.blocked)) return { wake: false, reason: 'blocked' }
  if (isRecord(agent.paused)) return { wake: false, reason: 'paused' }
  if (agent.stopping === true) return { wake: false, reason: 'stopping' }
  // ★ 这一条是防堆积的关键：它还在跑上一轮巡检时，再叫会并发开两个 turn
  if (agent.status !== 'idle') return { wake: false, reason: `busy-${String(agent.status)}` }

  const last = Number.isFinite(lastBeatAt) ? lastBeatAt : null
  if (last !== null && now - last < duty.everyMs) return { wake: false, reason: 'not-due' }

  return { wake: true }
}

/**
 * 心跳要投给成员的那条消息正文。
 *
 * ## 为什么要把"没事就别说话"写进去
 *
 * 心跳每次都会收到一条消息，而模型的默认行为是**收到消息就回一句**。没有这句约束，
 * 每 5 分钟就会往群里多一条"我在，一切正常" —— 用户要的是"有事才找我"。
 *
 * 同理，`quiet` 打开时明确禁止它只是报平安。`quiet: false` 用于"我就是想让它定期汇报"。
 *
 * @param {{ everyMs: number, prompt: string, quiet: boolean }} duty
 * @param {{ teamName?: string }} [options]
 * @returns {string}
 */
export function dutyMessage(duty, options = {}) {
  const minutes = Math.max(1, Math.round(duty.everyMs / 60000))
  const team = typeof options.teamName === 'string' && options.teamName !== '' ? options.teamName : '团队'
  const lines = [
    `【常驻巡检】「${team}」的定时心跳（每 ${minutes} 分钟一次）。这一轮不是你被用户点名，是岗位例行。`,
    '',
    `本轮要做的事：${duty.prompt}`,
    '',
  ]
  if (duty.quiet) {
    lines.push(
      '**没有任何需要处理的事就不要说话**：不要发"一切正常"、不要报平安、不要调用 team_post。',
      '直接把这一轮结束掉即可 —— 沉默也是合格的完成。',
      '真有事时，先处理，再用 team_post 把结论说清楚（用户会在群里看到）。',
    )
  } else {
    lines.push(
      '处理完之后用 team_post 汇报本轮结果；即便没有异常也报一句简短状态。',
    )
  }
  lines.push(
    '',
    '需要让用户在他的聊天软件里收到时，用 dsh_im_send_message（botId / targetId 从 dsh_im_delivery_targets 取）。',
    '只用于真正需要人在外部软件里知道的事；不要为了"证明自己在跑"而发消息。',
  )
  return lines.join('\n')
}

/**
 * 从名册里挑出这一拍该叫醒的成员。
 *
 * @param {object} input
 * @param {object} input.team - 名册。
 * @param {number} input.now
 * @param {Map<string, number> | Record<string, number>} input.lastBeat - 上一拍时刻。
 * @param {boolean} [input.readOnly] - 本窗口是否只读。
 * @returns {Array<{ agentId: string, name: string, duty: object }>}
 */
export function dueMembers({ team, now, lastBeat, readOnly = false } = {}) {
  const agents = isRecord(team?.agents) ? team.agents : {}
  // `Map` 与普通对象都收：`beatDuties` 传 `Map`（要按 agentId 就地更新），
  // 而测试与"从盘上读回来的 lastBeat"是普通对象。只收一种会让另一边的
  // "刚跑过"记录被当成没跑过 —— 于是一个本该 `not-due` 的成员被判成到期，
  // 每拍都叫醒它（用例 `dueMembers 只挑出到期的岗位` 就是这么红的）。
  const beats = lastBeat instanceof Map ? lastBeat : new Map(Object.entries(isRecord(lastBeat) ? lastBeat : {}))
  const out = []
  for (const [agentId, agent] of Object.entries(agents)) {
    if (!isRecord(agent)) continue
    const duty = normalizeDuty(agent.duty)
    if (duty === null) continue
    const verdict = shouldWake({
      agent,
      duty,
      lastBeatAt: beats.get(agentId) ?? null,
      now,
      team: { phase: team?.phase, readOnly },
    })
    if (verdict.wake === true) out.push({ agentId, name: String(agent.name ?? agentId), duty })
  }
  return out
}
