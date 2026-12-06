/**
 * 停掉一条正在跑的任务（P2 / M3 从 `web-routes.js` 抽出来）。
 *
 * ## 为什么抽成独立模块
 *
 * 同一件事有两个入口：
 * - 面板的「停止」按钮 → `web-routes.js` 的 `cancel-task` op；
 * - 模型/Lead 的 `team_cancel` 工具 → `lib/tools/member.js`。
 *
 * 以前它只是 `web-routes.js` 的私有函数。工具层要用就得抄第二份 —— 两份实现迟早分叉
 * （一份改了"会话不存在也算停成功"，另一份没改，用户就会看到"有时停不掉"）。
 * 所以搬到这里，两边都 import。
 *
 * ## 两件事都必须做
 *
 * 只把名册状态换成 `cancelled` 是不够的：
 * - 会话里的那一轮还在跑，模型照样会继续说话、继续调工具；
 * - work 还挂在 `running`，会一直占着这个 Bot 的并发名额（下一条消息只能排队）。
 *
 * 两件都 best-effort：停不下 / 收不掉只记日志，取消本身仍然成功
 * （名册已经是终态，对账与守卫都会拒绝后续的 `team_update`）。
 *
 * @module dsh-vyra-agent-team/session/stop
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 停掉一条正在跑的任务：中断那条会话的当前轮次，并把它的 work 结算成 `stopped`。
 *
 * @param {object} rt
 * @param {{ sessionId?: string | null, workId?: string | null, agentId?: string | null } | null} live
 * @param {{ summary?: string }} [options] `summary` 写进 work 的结算说明（默认"用户取消了这条任务"）。
 * @returns {Promise<{ session: boolean, work: boolean }>}
 */
export async function stopLiveTask(rt, live, options = {}) {
  const result = { session: false, work: false }
  if (live === null || live === undefined) return result
  const summary = typeof options?.summary === 'string' && options.summary.trim() !== ''
    ? options.summary.trim()
    : '用户取消了这条任务'

  // ① 中断会话。宿主 `agent.cancel(cause)` 清空 next-turn / next-step 并 abort 当前轮。
  if (typeof live.sessionId === 'string' && live.sessionId !== '') {
    try {
      const registry = typeof rt?.get === 'function' ? rt.get('agents') : undefined
      const found = typeof registry?.get === 'function' ? registry.get(live.sessionId) : undefined
      const agent = found?.agent ?? found
      if (agent !== null && agent !== undefined && typeof agent.cancel === 'function') {
        agent.cancel({ kind: 'user' })
        result.session = true
      }
    } catch (error) {
      if (typeof rt.warn === 'function') rt.warn(`agent-team: 停会话 ${live.sessionId} 失败（任务已取消，但那一轮可能还在跑）：${String(error?.message ?? error)}`)
    }
  }

  // ② 结算 work。不结算的话它会永远 `running`，那个 Bot 的名额就再也放不出来。
  if (typeof live.workId === 'string' && live.workId !== '') {
    try {
      const db = typeof rt.db === 'function' ? await rt.db() : rt.db
      if (db !== null && db !== undefined && typeof db.settleWork === 'function') {
        const current = typeof db.getWork === 'function' ? await db.getWork(live.workId) : null
        const terminal = current !== null && isRecord(current)
          && ['done', 'failed', 'stopped'].includes(current.status)
        if (!terminal) {
          await db.settleWork(live.workId, { status: 'stopped', summary })
          result.work = true
        }
      }
    } catch (error) {
      if (typeof rt.warn === 'function') rt.warn(`agent-team: 结算 work ${live.workId} 失败（它会一直占着名额，等对账）：${String(error?.message ?? error)}`)
    }
  }
  return result
}
