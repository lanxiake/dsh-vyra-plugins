/**
 * Agent 状态的监听与归一化。
 *
 * ## 这一层解决什么问题
 *
 * 陪伴系统需要知道「DSH 现在在干什么」：
 *   · 有任务在跑 → 她去工作区，播 typing
 *   · 任务完成了 → 她转头看你
 *   · 报错了 → 她皱眉
 *
 * 但 DSH 的真实 API 我们**没法在预览环境验证**。所以这里做三件事：
 *
 *   ① **多路探测**：把可能的几种 API 形态都试一遍
 *   ② **归一化**：不管原始形态是什么，UI 只认一种
 *   ③ **轮询兜底**：没有事件订阅就降级成定时轮询
 *
 * ## 归一化后的状态
 *
 *   'idle'    什么都没在跑
 *   'working' 有任务在跑
 *   'error'   最近有一个失败
 *   'done'    刚刚完成（这是个瞬时事件，不是持续状态）
 *
 * ## 为什么 'done' 和 'error' 是事件而不是状态
 *
 * 「正在运行」是状态——它持续一段时间。
 * 「刚完成」是事件——它发生一次就该被消费掉，否则她会一直开心。
 *
 * 所以监听器把它们分成两路：
 *   `onStatus`  持续状态变化（idle / working）
 *   `onEvent`   一次性事件（done / error）
 */

/** 轮询间隔。没有事件订阅时用。 */
const POLL_MS = 1500

/**
 * 创建一个 agent 状态监听器。
 *
 * @param opts.host     宿主适配层
 * @param opts.onStatus (status) => void  持续状态变化
 * @param opts.onEvent  (type) => void    一次性事件
 * @param opts.clock    可注入时钟
 */
export function createAgentWatcher({ host, onStatus = () => {}, onEvent = () => {}, clock = Date.now } = {}) {
  /** 上一次的归一化状态。用来判断「变了没有」。 */
  let lastStatus = null
  /** 上次看到的统计快照，用来算增量（判断完成 / 报错）。 */
  let lastSnapshot = null
  let timer = null
  let disposed = false

  /**
   * 把各种可能的原始形态归一化。
   *
   * 猜的 API 形态（按可能性排序）：
   *   ① `subagentCatalog` 是个对象，有 `.running` / `.items`
   *   ② 是个数组，每项有 `status` 字段
   *   ③ 有 `list()` 方法返回上面两种
   *
   * @returns { running, total, failed, ids }
   */
  function normalize(raw) {
    if (!raw) return { running: 0, total: 0, failed: 0, ids: [] }

    let list = raw
    if (Array.isArray(raw?.items)) list = raw.items
    else if (raw?.list && typeof raw.list === 'function') {
      try { list = raw.list() } catch { list = [] }
    }
    if (!Array.isArray(list)) {
      // 不是数组也不是 { items } —— 可能是带计数的对象
      const running = Number(raw?.running ?? raw?.active ?? 0)
      const total = Number(raw?.total ?? raw?.count ?? 0)
      const failed = Number(raw?.failed ?? raw?.errors ?? 0)
      return {
        running: Number.isFinite(running) ? running : 0,
        total: Number.isFinite(total) ? total : 0,
        failed: Number.isFinite(failed) ? failed : 0,
        ids: [],
      }
    }

    // 是数组：按每项的 status 数
    const ids = []
    let running = 0
    let failed = 0
    for (const item of list) {
      if (!item) continue
      const s = String(item.status ?? item.state ?? '').toLowerCase()
      const id = item.id ?? item.name
      if (id) ids.push(String(id))
      if (s === 'running' || s === 'active' || s === 'working' || s === 'busy') running += 1
      else if (s === 'failed' || s === 'error') failed += 1
    }
    return { running, total: list.length, failed, ids }
  }

  /**
   * 一次轮询。
   *
   * 两条判断：
   *   · running 从 0 → >0：开始干活
   *   · running 从 >0 → 0：干完了（发 done 事件）
   *   · failed 增加：发 error 事件
   */
  async function tick() {
    if (disposed) return null
    // host 可能为 null（预览环境 / 测试替身）——
    // 没有宿主就没有 agent 状态，安静地什么都不做
    if (!host || typeof host.listSubagents !== 'function') return null

    const res = await host.listSubagents?.()
    if (!res?.ok) return null   // 拿不到就当没变化，不误判成「完成了」

    const now = normalize(res.value)
    const prev = lastSnapshot

    let status = now.running > 0 ? 'working' : 'idle'

    // 状态变化
    if (status !== lastStatus) {
      lastStatus = status
      onStatus(status)
    }

    // 一次性事件：只在「有上一帧可比」时判断，避免首帧误报
    if (prev) {
      // 报错优先于完成——同一帧里两者都有时，报错更该被看见
      if (now.failed > prev.failed) onEvent('error')
      else if (prev.running > 0 && now.running === 0) onEvent('done')
    }

    lastSnapshot = now
    return now
  }

  return {
    /** 开始轮询。 */
    start() {
      if (timer || disposed) return
      // 先立即跑一次，别等 1.5 秒才有反应
      tick()
      timer = setInterval(tick, POLL_MS)
    },

    stop() {
      if (timer) { clearInterval(timer); timer = null }
    },

    /** 暴露给测试和手动驱动。 */
    tick,

    /** 当前归一化快照（调试用）。 */
    snapshot: () => lastSnapshot,
    status: () => lastStatus,

    dispose() {
      disposed = true
      this.stop()
    },
  }
}