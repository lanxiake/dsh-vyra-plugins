/**
 * `system-prompt/assemble` 钩子：给**已经认领团队**的普通会话补上 `team_*` 工具。
 *
 * ## 它在整个方案里的位置
 *
 * 主路径是 `team_lead` 的 execute —— 认领那一刻就把工具注册到 `exec.agent.ctx`（当场可见）。
 * 本模块是**兜底**，覆盖三条主路径走不到的情况：
 *
 * | 情况 | 主路径为什么没覆盖 |
 * |---|---|
 * | 宿主没把 `agent.ctx` 交给工具调用 | execute 里拿不到作用域 |
 * | 插件重载 / 宿主重装 | 原来注册的定义跟着旧作用域一起没了 |
 * | 会话是在**另一个** DSH 窗口认领的 | 本窗口从没为它执行过 `team_lead` |
 *
 * 钩子每轮都会跑到（`context.agent` 是公开契约：`dsh-agent/src/runtime-types.ts:18-25`），
 * 而且 `assemble()` **先**收集工具 provider、**再**跑 waterfall（`dsh-system-prompt/src/index.ts:645-688`），
 * 所以这里注册的定义**不会**进这一轮的工具表 —— 它从**下一轮**开始生效。这正是"兜底"该有的
 * 语义：不抢主路径的即时性，只保证"迟早会到"。
 *
 * ## 三条纪律
 *
 * 1. **只给认领过的会话装**（用户选了 A 显式认领）。没认领 → 一个 `team_*` 都不出现。
 * 2. **成员会话不动**。物化时已经按 member 角色装过 3 个工具，这里再"按 lead 装"会把
 *    `team_delegate` 漏给成员 —— 那是隔离的第一层被绕开。判据是 `locate().isLead`。
 * 3. **绝不打断装配**。任何异常（读名册失败、注册抛错、形状不对）都吞掉 + `warn`，
 *    然后照常 `next()`：一个工具装不上，不该让用户这一轮对话直接失败。
 *
 * @module dsh-vyra-agent-team/session/assemble-hook
 */
import { installToolsFor } from '../tools/index.js'

/** 会话 id 的取法（与 `lead.js` 的 `sessionIdOf` 同判据：只读两处，别的不猜）。 */
function sessionIdOf(agent) {
  const id = agent?.id ?? agent?.session?.id
  return typeof id === 'string' && id !== '' ? id : null
}

/**
 * 造一个 `system-prompt/assemble` 的监听器。
 *
 * 返回值签名照宿主：`(assembly, context, next) => Promise<assembly>`，**必须**调用 `next()`
 * 并把它交给的值交回去（waterfall 的语义）。
 *
 * @param {object} rt 装配层交来的运行时
 * @param {{ warn?: (message: string) => void }} [options] 告警落点（缺省走 `rt.warn`）
 * @returns {(assembly: object, context: object, next: () => Promise<object>) => Promise<object>}
 */
export function createAssembleHook(rt, options = {}) {
  const warn = options.warn ?? (typeof rt?.warn === 'function' ? rt.warn : () => undefined)

  return async function assembleHook(_assembly, context, next) {
    // `next` 一定会被调到 —— 哪怕下面全错。
    try {
      const agent = context?.agent
      const sessionId = sessionIdOf(agent)
      const agentCtx = agent?.ctx
      if (sessionId !== null && agentCtx !== null && typeof agentCtx === 'object') {
        await ensureTools(rt, agentCtx, sessionId, warn)
      }
    } catch (error) {
      warn(`system-prompt 钩子里给会话补工具失败（不影响这一轮装配）：${String(error?.message ?? error)}`)
    }
    return next()
  }
}

/**
 * 给一条会话**补**工具（已有就不动）。
 *
 * 判据是 `rt.locate(sessionId)` —— 与工具层同一个"我是谁"（`lead.js:282` 的 `locateCaller`）。
 * 这里只处理 `isLead === true` 的会话：成员会话由物化负责，本模块不碰。
 *
 * @param {object} rt
 * @param {object} agentCtx 会话的 agent 作用域 ctx
 * @param {string} sessionId
 * @param {(message: string) => void} warn
 * @returns {Promise<void>}
 */
async function ensureTools(rt, agentCtx, sessionId, warn) {
  if (typeof agentCtx.tools?.register !== 'function') return
  let where = null
  try {
    where = typeof rt?.locate === 'function' ? await rt.locate(sessionId) : null
  } catch (error) {
    warn(`查会话 ${sessionId} 属于哪支团队失败（这一轮不补工具）：${String(error?.message ?? error)}`)
    return
  }
  if (where === null || where?.isLead !== true) return
  try {
    const report = installToolsFor(agentCtx, 'lead', rt)
    // `installed:false` 是"作用域没有 register"，上面已经挡过了；其余告警照实说。
    if (report.installed !== true) {
      for (const line of report.warnings ?? []) warn(`补工具失败（${sessionId}）：${line}`)
    }
  } catch (error) {
    warn(`补工具抛错（${sessionId}）：${String(error?.message ?? error)}`)
  }
}
