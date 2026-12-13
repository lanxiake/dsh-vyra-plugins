/**
 * 活动面板的**纯逻辑**层（P1 / 设计 §10.1 的 `shell.overlay` 那一行）。
 *
 * ## 它解决什么
 *
 * 用户不在团队面板里的时候（正在跟别的会话聊天），也该看见"我的团队还在干活"。
 * `shell.overlay` 是宿主的**根作用域浮动层** —— 它不随路由重挂，所以能被任何页面看到。
 *
 * ## 为什么这一层要单独存在
 *
 * 设计 §10.1 记了必须抄的坑：**`shell.overlay` 挂在根作用域、不随路由重挂，必须按
 * owner session 门控**。这一句是整个 overlay 里唯一有陷阱的地方：
 *
 * - 不做门控 → 用户在 A 会话里看到 B 会话的团队在跑，而且点进去会跳走他的当前工作。
 * - 门控写错 → 该显示的团队不见了，用户以为团队停了。
 *
 * 所以门控判据、三形态切换、折叠规则全部放在这个**没有 DOM、没有 React** 的模块里，
 * `node --test` 直接驱动。渲染层（`overlay-view.js`）只按这里算出的结果画。
 *
 * ## 三种形态（设计 §10.1「折叠药丸 / 停靠 / 浮动」）
 *
 * | 形态 | 什么时候 | 长什么样 |
 * |---|---|---|
 * | `pill` | 用户收起 / 没有活动 | 一枚小药丸，写着"N 个在跑" |
 * | `docked` | 默认展开 | 右上角一块固定宽度的面板，不遮挡正文 |
 * | `floating` | 用户拖动过 | 可自由放置的窗口 |
 *
 * 形态是**用户的持久偏好**，不是数据的函数：数据从"没有活动"变成"有活动"时，
 * 若用户主动收起过，**不自动展开**（那是用户明确表达过的意图）。
 *
 * @module dsh-vyra-agent-team/client/overlay-model
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const strOf = (value) => (typeof value === 'string' ? value : '')
const listOf = (value) => (Array.isArray(value) ? value.filter(isRecord) : [])

/** 面板形态（设计 §10.1 的三种）。 */
export const OVERLAY_FORM = Object.freeze({
  PILL: 'pill',
  DOCKED: 'docked',
  FLOATING: 'floating',
})

/** 合法的形态集合（校验持久化偏好时用）。 */
export const OVERLAY_FORMS = Object.freeze([OVERLAY_FORM.PILL, OVERLAY_FORM.DOCKED, OVERLAY_FORM.FLOATING])

/**
 * 这个团队属于哪条会话。
 *
 * 判据与 `lib/session/claim.js` **同一条**：认领把当前会话 id 写进名册里那条 Lead 记录的
 * `sessionId`，所以"归属会话"就是 `agents[leadId].sessionId`。这里从快照读：
 * `team.leadId` + `members[]` 里那条 Lead 的 `sessionId`。
 *
 * **读不出来就回 `null`**（而不是猜一个）。`null` 的团队在门控里一律不显示 ——
 * 显示一个"不知道属于谁"的团队，比不显示更糟：用户会去点它，然后跳到一条不相干的会话。
 *
 * @param {unknown} snapshot - 一份团队快照（`lib/snapshot.js` 的形状）。
 * @returns {string | null}
 */
export function ownerSessionOf(snapshot) {
  if (!isRecord(snapshot)) return null
  const leadId = strOf(snapshot.team?.leadId)
  if (leadId === '') return null
  // ⚠️ 成员列表的字段名是 **`agents`**（`lib/snapshot.js` 的 `agents: members`）——
  //    不是 `members`。后者只出现在 `plan` 里。读错字段的后果是"归属永远是 null"，
  //    于是整块浮层永远不显示，而且不报任何错。
  const lead = listOf(snapshot.agents).find((agent) => agent.id === leadId)
  if (lead === undefined) return null
  const sessionId = strOf(lead.sessionId)
  return sessionId === '' ? null : sessionId
}

/**
 * 一个团队此刻值不值得在浮动层里出现。
 *
 * 三种情况都**不出现**：
 *
 * 1. **不属于当前会话**（门控 —— 设计 §10.1 那个必抄的坑）；
 * 2. **已归档**（用户把它挪进历史了，再飘在屏幕上等于没归档）；
 * 3. **一条活都没有**（那没什么可显示的；用户要的是"还在干活"这件事）。
 *
 * 第 3 条是**产品判断**，不是技术限制：一个空团队飘在屏幕上只会让人以为哪里坏了。
 *
 * @param {object} input
 * @param {unknown} input.snapshot
 * @param {string | null} input.currentSessionId - 用户此刻打开的会话。
 * @param {boolean} [input.archived]
 * @returns {{ visible: boolean, reason: string }}
 */
export function overlayVisible({ snapshot, currentSessionId, archived = false } = {}) {
  if (archived === true) return { visible: false, reason: 'archived' }
  const current = strOf(currentSessionId)
  if (current === '') return { visible: false, reason: 'no-current-session' }
  const owner = ownerSessionOf(snapshot)
  if (owner === null) return { visible: false, reason: 'unknown-owner' }
  // ★ 门控。字符串全等 —— 不做前缀/大小写之类的"聪明"匹配：会话 id 是身份。
  if (owner !== current) return { visible: false, reason: 'other-session' }
  if (activityOf(snapshot).running === 0) return { visible: false, reason: 'idle' }
  return { visible: true, reason: 'ok' }
}

/**
 * 这个团队此刻的活动读数。
 *
 * "在跑"的判据与调度器一致：名下有 `in_progress` 任务、或活体 `activity === 'working'`。
 * 两者取**或**，因为任一方都可能有一瞬间的滞后：任务刚派下去时活体还没转 working，
 * 活体转 idle 时任务可能还没结算完。用户看到的是"还在动"，宁可多显示一秒。
 *
 * @param {unknown} snapshot
 * @returns {{ running: number, queued: number, failed: number, total: number, members: Array<object> }}
 */
export function activityOf(snapshot) {
  if (!isRecord(snapshot)) return { running: 0, queued: 0, failed: 0, total: 0, members: [] }
  const tasks = listOf(snapshot.tasks)
  const agents = listOf(snapshot.agents).filter((agent) => agent.status !== 'removed')
  let running = 0
  for (const agent of agents) {
    const agentTasks = tasks.filter((task) => task.assignee === agent.id)
    const busy = agentTasks.some((task) => task.status === 'in_progress') || agent.activity === 'working'
    if (busy) running += 1
  }
  return {
    running,
    queued: tasks.filter((task) => task.status === 'pending').length,
    failed: tasks.filter((task) => task.status === 'failed').length,
    total: tasks.length,
    // 浮层只画"有动静的那几个人"：一个 12 人的团队没必要全列出来。
    members: agents
      .map((agent) => ({
        id: strOf(agent.id),
        name: strOf(agent.name),
        badge: strOf(agent.badge),
        activity: strOf(agent.activity),
        currentTask: strOf(agent.currentTask),
        busy: tasks.filter((task) => task.assignee === agent.id).some((task) => task.status === 'in_progress')
          || agent.activity === 'working',
      }))
      .filter((agent) => agent.busy)
      .slice(0, 6),
  }
}

/**
 * 规范化一份持久化的形态偏好。
 *
 * 认不出的值一律回落到 `docked`（默认展开）—— **不是** `pill`：一个坏掉的偏好值不该让
 * 功能看起来"没做"，用户打开就该看到它在工作。
 *
 * @param {unknown} value
 * @returns {string} {@link OVERLAY_FORMS} 之一
 */
export function normalizeForm(value) {
  return OVERLAY_FORMS.includes(value) ? value : OVERLAY_FORM.DOCKED
}

/**
 * 此刻该画成哪种形态。
 *
 * 三条规则，按顺序：
 *
 * 1. 用户**手动收起过** → `pill`。这是明确意图，有活动也不自动展开（见模块注释）。
 * 2. 用户**拖动过** → `floating`（拖动本身就是"我要它在这儿"）。
 * 3. 其余 → 用户选的形态；没选过就 `docked`。
 *
 * @param {object} input
 * @param {boolean} [input.collapsed] - 用户点过"收起"。
 * @param {boolean} [input.moved] - 用户拖动过位置。
 * @param {unknown} [input.prefForm]
 * @returns {string}
 */
export function resolveForm({ collapsed = false, moved = false, prefForm } = {}) {
  if (collapsed === true) return OVERLAY_FORM.PILL
  if (moved === true) return OVERLAY_FORM.FLOATING
  return normalizeForm(prefForm)
}

/**
 * 把"快照 + 当前会话 + 用户偏好"合成渲染层要的那份 model。
 *
 * 渲染层（`overlay-view.js`）不该自己去读快照、也不该自己判门控 —— 那些决定都在这里。
 * 于是渲染层只剩"照着画"，而所有可能错的东西都能在 `node --test` 里钉住。
 *
 * @param {object} input
 * @param {unknown} input.snapshot
 * @param {string | null} input.currentSessionId
 * @param {boolean} [input.archived]
 * @param {boolean} [input.collapsed]
 * @param {boolean} [input.moved]
 * @param {unknown} [input.prefForm]
 * @param {{ x: number, y: number } | null} [input.position]
 * @param {(key: string, vars?: object) => string} [input.t]
 * @returns {object} 渲染层直接消费的 model（含 `visible`）。
 */
export function overlayModel({
  snapshot,
  currentSessionId,
  archived = false,
  collapsed = false,
  moved = false,
  prefForm,
  position = null,
  t,
} = {}) {
  const gate = overlayVisible({ snapshot, currentSessionId, archived })
  const activity = activityOf(snapshot)
  const pill = pillSummary(snapshot, { t })
  return {
    visible: gate.visible,
    reason: gate.reason,
    form: resolveForm({ collapsed, moved, prefForm }),
    teamName: strOf(snapshot?.team?.name),
    rows: activity.members,
    running: activity.running,
    queued: activity.queued,
    failed: activity.failed,
    total: activity.total,
    pill,
    // 浮动形态的位置：只有两个都是有限数才算（半截坐标会让面板飞到屏幕外）。
    position: isRecord(position) && Number.isFinite(position.x) && Number.isFinite(position.y)
      ? { x: position.x, y: position.y }
      : null,
  }
}

/**
 * 药丸上那行字要用的数字与文案键。
 *
 * 药丸必须**一眼可读**：只有一个数字 + 一个短词，不塞句子。用户看它 0.5 秒就要知道
 * "还在动 / 停了"。
 *
 * @param {unknown} snapshot
 * @param {object} [options]
 * @param {(key: string, vars?: object) => string} [options.t]
 * @returns {{ text: string, running: number, failed: number, tone: string }}
 */
export function pillSummary(snapshot, { t } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const activity = activityOf(snapshot)
  // 有失败时优先说失败：那是用户唯一可能需要动手的信号。
  if (activity.failed > 0) {
    return { text: translate('overlay.pill.failed', { n: activity.failed }), running: activity.running, failed: activity.failed, tone: 'error' }
  }
  if (activity.running > 0) {
    return { text: translate('overlay.pill.running', { n: activity.running }), running: activity.running, failed: 0, tone: 'active' }
  }
  return { text: translate('overlay.pill.idle'), running: 0, failed: 0, tone: 'idle' }
}
