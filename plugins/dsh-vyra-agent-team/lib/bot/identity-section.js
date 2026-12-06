/**
 * 身份段（M1 / 设计 2026-12-02-bot-first-class §3.3 的装配部分）。
 *
 * ## 它做什么
 *
 * 在 `ctx.systemPrompt.section()` 上注册一个**每轮现算**的身份段：
 *
 * ```js
 * ctx.systemPrompt.section({
 *   name: IDENTITY_SECTION,
 *   order: IDENTITY_ORDER,
 *   interpolate: false,                 // 身份里有用户输入，交给插值会炸
 *   text: (context) => identityOf(context?.agent?.id),
 * })
 * ```
 *
 * ## 三条纪律
 *
 * 1. **拿不到就返回空串**，不编造身份。
 * 2. **绝不让装配抛错**：身份段算错不该把用户这一轮对话弄死（与 `assemble-hook` 同一纪律）。
 * 3. **`interpolate: false`**：`persona` / 任务标题是用户写的，可能含 `${...}`。
 *
 * ## 与 `materialize.js` 的静态 persona 段（评审 IH-7）
 *
 * 宿主**没有覆盖语义**，同名 section 注册两次会**追加**（本仓库
 * `test/probes/t3-section-probe.mjs:10-12` 明写：*"the Host concatenates sections in order
 * and has no override semantics"*）。
 *
 * 所以两者不能并存 —— `materialize` 那边的静态 persona 段必须**不再挂**，
 * 由本模块每轮算出的身份段统一负责"这个人是谁"。
 *
 * 注意：`materialize` 目前**还挂着**静态 persona 段。M1 期两条路并存（老名册路径仍需要它），
 * 到 M2 把派单彻底切到 `spawn` 之后同时**摘掉**它 —— 那时才会出现"人格两遍"的风险，
 * 所以这一步必须在 M2 里显式做，不能忘。
 *
 * @module dsh-vyra-agent-team/bot/identity-section
 */

import { identityFor, IDENTITY_ORDER, IDENTITY_SECTION } from './identity.js'

/** 任务在"占名额"意义上的活跃状态（与 `tasks.js` 一致）。 */
const ACTIVE_STATUSES = new Set(['claimed', 'in_progress'])

const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 造 `identityOf(sessionId)`：会话 → 身份文本。
 *
 * @param {object} deps
 * @param {() => object} deps.registry - 返回 Bot 注册表（`ownerOf`）
 * @param {() => object[]} deps.bots - 返回当前 Bot 列表
 * @param {() => object[]} deps.tasks - 返回当前任务列表
 * @param {(taskId: string) => object | undefined} [deps.taskById]
 * @returns {(sessionId: unknown) => string}
 */
export function createIdentityResolver({ registry, bots, tasks }) {
  return function identityOf(sessionId) {
    if (!filled(sessionId)) return ''
    const owner = registry().ownerOf(sessionId)
    if (owner === undefined) return ''

    const allBots = bots()
    const allTasks = tasks()
    const bot = allBots.find((item) => item.id === owner.botId)
    if (bot === undefined) return ''

    const task = owner.kind === 'task'
      ? allTasks.find((item) => item.id === owner.taskId)
      // 前台会话：把它的"主对话"任务交给身份段（有就说明这是主对话，没有就是普通前台会话）
      : allTasks.find((item) => item.kind === 'chat' && item.botId === owner.botId && ACTIVE_STATUSES.has(item.status))

    const busyTasks = allTasks
      .filter((item) => item.botId === owner.botId
        && ACTIVE_STATUSES.has(item.status)
        && item.id !== task?.id)
      /**
       * ★ 补两样（P2 / M2）：派活人的**名字**、最近一次更新的时间。
       *
       * `task.dispatchedBy` 是 agent id（`a_xxx`），模型看到 id 不知道是谁；这里换成名字
       * （名册里找不到时保留 id，**不编**）。`updatedAt` 原样带过去，由 `identityFor`
       * 决定怎么显示。
       */
      .map((item) => ({
        ...item,
        dispatchedBy: botNameOf(item.dispatchedBy) ?? item.dispatchedBy ?? null,
      }))

    return identityFor({ bot, task, busyTasks, isDefault: bot.isDefault === true })
  }

  /**
   * agent id → 显示名。用 Bot 列表按 id 对齐（`a_xxx` ↔ `b_xxx` 是同一号的两套前缀）。
   * 对不上就 `null` —— 调用方退回 id，不编一个名字。
   * @param {unknown} agentId
   * @returns {string | null}
   */
  function botNameOf(agentId) {
    if (!filled(agentId)) return null
    const all = bots()
    const candidates = agentId.startsWith('a_') ? [`b_${agentId.slice(2)}`, agentId] : [agentId, `b_${agentId}`]
    for (const id of candidates) {
      const hit = all.find((item) => item.id === id)
      if (hit !== undefined && filled(hit.name)) return hit.name
    }
    return null
  }
}

/**
 * 把身份段挂到宿主上。
 *
 * @param {object} ctx - 插件上下文（要 `ctx.systemPrompt.section` 与 `ctx.effect`）
 * @param {(sessionId: unknown) => string} identityOf
 * @param {(message: string) => void} warn
 * @returns {{ installed: boolean, reason?: string }}
 */
export function installIdentitySection(ctx, identityOf, warn) {
  const systemPrompt = ctx?.systemPrompt
  if (systemPrompt === null || typeof systemPrompt !== 'object' || typeof systemPrompt.section !== 'function') {
    warn('宿主没有 systemPrompt.section：身份段装不上（Bot 仍能干活，但模型不知道自己是谁）')
    return { installed: false, reason: 'no-service' }
  }

  const register = () => {
    const off = systemPrompt.section({
      name: IDENTITY_SECTION,
      order: IDENTITY_ORDER,
      // ★ 用户输入（persona / 任务标题）可能含 `${...}`，交给插值会炸
      interpolate: false,
      text: (context) => {
        try {
          return identityOf(context?.agent?.id)
        } catch (error) {
          // 身份算错不该让这一轮对话失败
          warn(`算身份时出错（这一轮当作没有身份段）：${String(error?.message ?? error)}`)
          return ''
        }
      },
    })
    return off
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      const off = register()
      return () => {
        if (typeof off === 'function') off()
      }
    }, 'agent-team: bot identity section')
    return { installed: true }
  }

  // 没有 `ctx.effect` 的宿主：直接注册，让宿主在卸载时回收
  register()
  return { installed: true }
}