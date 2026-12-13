/**
 * 入模确认（P2）：把「消息**进了模型的上下文**」这件事记进账本。
 *
 * ## 为什么这一层必须存在
 *
 * 投递层（`lib/delivery.js`）能证明的最强事实是 **`delivered_at`：宿主接受了这条消息**。
 * 它自己在模块注释里写得很清楚：
 *
 * > "`deliver` 成功的上限是「宿主接受了这次投递」，不是「模型看见了这条消息」"
 *
 * 两者之间还有一个窗口：`followup()` 返回之后，driver 先 `kick()` 把消息领走，然后才写
 * `user/message` 并进下一轮。真机实测过这个窗口 —— 进程在窗口里被杀，账上写着"已投递"，
 * 会话日志里却没有那条消息。重启后按 `delivered_at` 对账就会**误判为"已经送达，不必重投"**，
 * 于是那条活永远等不到人来干。
 *
 * `acked_at` 补的就是这一段：只有拿到 `user/message` 并且把它的 `source.idempotencyKey`
 * 与 `work.delivery_key` 对上，才写 `acked_at`。**三个时间戳各代表一件事**：
 *
 * | 列 | 含义 | 谁写 |
 * |---|---|---|
 * | `claimed_at` | 某人正拿着租约准备投 | `delivery.deliver` |
 * | `delivered_at` | 宿主接受了（进了 next-turn） | `delivery.deliver` |
 * | `acked_at` | **消息真的出现在会话日志里**（模型下一轮就会读到） | 本模块 |
 *
 * ## 认领方式：只认键，不认 id
 *
 * 宿主对我们的消息没有任何去重能力（见 `delivery.js` 模块注释第 4 条）：同一条消息投两次，
 * 会话日志里就是两条。所以**不能按消息 id 认领** —— 每次投递都是新 uuid。
 * 唯一稳定的认领物是 `source.idempotencyKey`，而它就是我们自己写的 `<key>#<inboxId>`。
 *
 * 于是路径是：
 *
 * ```
 * user/message → source.idempotencyKey
 *              → work.delivery_key（逐字相等）
 *              → 后缀 #<inboxId>
 *              → inbox.id
 *              → ackInbox(inboxId)
 * ```
 *
 * 任何一步对不上就**什么都不做**（不是我们的消息、或者投递账上根本没有这一行）。
 * 静默跳过是对的：宿主日志里还有大量别人写的 `user/message`。
 *
 * ## 幂等
 *
 * 宿主每次 `session/event` 推的是完整快照（`surfaceManager.log` 是整条 log），同一条
 * `user/message` 会出现几十遍。所以按会话记「已处理到哪个 seq」，与
 * `index.js` 的 `seenTurnSeq` 同一套做法。即便重复处理也只是把 `acked_at` 再写成
 * 同一个"现在"，不改变任何判定。
 *
 * @module dsh-vyra-agent-team/ack
 */

const filled = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * 从一条 `session/event` 事件里取出**新增的** `user/message` 条目。
 *
 * 两种载荷都要认（与 `turn-failure.js` 逐条对齐的同一个理由：宿主现行发的是
 * `(session, event)` 两个位置参数，`event` 只含**一条**事件；旧/替身发的是整快照）：
 *
 * | 形状 | 来自 |
 * |---|---|
 * | `{ type: 'user/message', data: { message } }` | 宿主现行，单条 |
 * | `{ surfaceManager: { log: [...] } }` | 旧路径 / 替身，整快照 |
 *
 * @param {unknown} payload - 可能是单条事件，也可能是整快照。
 * @param {Map<string, number>} seen - `sessionId → 已处理的最大 seq`。
 * @param {string} sessionId
 * @returns {Array<{ key: string, seq: number | null }>}
 */
export function userMessagesOf(payload, seen, sessionId) {
  const single = isRecord(payload) && payload.type === 'user/message'
  const log = single
    ? [payload]
    : (payload?.surfaceManager?.log ?? payload?.log)
  if (!Array.isArray(log)) return []

  const lastSeq = seen.get(sessionId) ?? -1
  let maxSeq = lastSeq
  const out = []
  for (const entry of log) {
    if (!isRecord(entry) || entry.type !== 'user/message') continue
    const seq = Number.isInteger(entry.seq) ? entry.seq : null
    if (seq !== null && seq <= lastSeq) continue
    if (seq !== null) maxSeq = Math.max(maxSeq, seq)
    const key = keyOfUserMessage(entry)
    if (key === null) continue
    out.push({ key, seq })
  }
  if (maxSeq !== lastSeq) seen.set(sessionId, maxSeq)
  return out
}

/**
 * 从一条 `user/message` 里取我们自己的账键。
 *
 * 宿主把 `Message` 放在 `data.message`（现行）或 `data`（有的版本直接把消息摊平）；
 * `source` 再往下一层。三种形状都试一遍，取不到就 `null` —— **不猜**。
 *
 * @param {unknown} entry
 * @returns {string | null}
 */
export function keyOfUserMessage(entry) {
  if (!isRecord(entry)) return null
  const candidates = [entry?.data?.message, entry?.data, entry?.message]
  for (const message of candidates) {
    if (!isRecord(message)) continue
    const source = isRecord(message.source) ? message.source : null
    if (source === null) continue
    const key = source.idempotencyKey
    if (filled(key)) return key
  }
  return null
}

/**
 * 把 `<调用方 key>#<inboxId>` 拆开。
 *
 * **从右往左找最后一个 `#`**：调用方的 key 本身可能含 `#`（组播键就是这么拼的），
 * 从左找会把 inboxId 认成 key 的尾巴。后缀不是纯数字就当这条不是我们投的。
 *
 * @param {string} key
 * @returns {{ base: string, inboxId: number } | null}
 */
export function splitDeliveryKey(key) {
  if (!filled(key)) return null
  const cut = key.lastIndexOf('#')
  if (cut <= 0) return null
  const suffix = key.slice(cut + 1)
  if (!/^\d+$/u.test(suffix)) return null
  const inboxId = Number(suffix)
  if (!Number.isSafeInteger(inboxId) || inboxId <= 0) return null
  return { base: key.slice(0, cut), inboxId }
}

/**
 * 认一条消息、写 `acked_at`。对不上就回 `null`（静默跳过，不是错误）。
 *
 * @param {object} input
 * @param {object | null} input.db - 账本（`rt.db()` 的结果；`null` = 降级，直接跳过）。
 * @param {string} input.key - `source.idempotencyKey`。
 * @returns {Promise<{ workId: string, inboxId: number } | null>}
 */
export async function ackDelivery({ db, key }) {
  if (db === null || db === undefined) return null
  if (typeof db.workByDeliveryKey !== 'function' || typeof db.ackInbox !== 'function') return null
  const split = splitDeliveryKey(key)
  if (split === null) return null

  let work
  try {
    work = await db.workByDeliveryKey(key)
  } catch {
    // 账本读故障不该让事件泵停下来：不写 acked_at 的后果只是「下次对账多疑一次」。
    return null
  }
  if (work === null || typeof work.id !== 'string' || work.id === '') return null

  // 后缀必须真的是**这条 work 的** inbox 行，否则键对上了行没对上（换库、手改账）。
  if (typeof db.inboxRow === 'function') {
    let row = null
    try {
      row = await db.inboxRow(split.inboxId)
    } catch {
      return null
    }
    if (row === null || row.workId !== work.id) return null
    if (row.ackedAt !== null && row.ackedAt !== undefined) return { workId: work.id, inboxId: split.inboxId, alreadyAcked: true }
  }

  try {
    await db.ackInbox(split.inboxId)
  } catch {
    return null
  }
  return { workId: work.id, inboxId: split.inboxId }
}

/**
 * 造一个处理函数：吃 `session/event` 的原始参数，把新增的 `user/message` 逐条确认。
 *
 * 与 `index.js` 的 `onSessionEvent` 同形（`(session, event)` 两个位置参数，或一个整快照），
 * 所以两处订阅可以并排放。
 *
 * @param {object} deps
 * @param {() => Promise<object | null>} deps.db - 取账本（`rt.db`）。
 * @param {(sessionId: unknown, payload: unknown) => string | null} deps.sessionIdOf
 * @param {(entry: object) => void} [deps.onAcked] - 记日志用（可选）。
 * @returns {(session: unknown, event: unknown) => void}
 */
export function createAckHandler({ db, sessionIdOf, onAcked }) {
  /** 每个会话处理到哪个 `seq`（与 `index.js` 的 `seenTurnSeq` 同一个理由）。 */
  const seen = new Map()
  /** 正在处理的会话：同一轮的两次推送不该并发写同一行。 */
  const busy = new Set()

  return function onSessionEvent(session, event) {
    const payload = event === undefined ? session : event
    const sessionId = sessionIdOf(session) ?? sessionIdOf(event) ?? sessionIdOf(payload)
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (busy.has(sessionId)) return

    const messages = userMessagesOf(payload, seen, sessionId)
    if (messages.length === 0) return

    busy.add(sessionId)
    void (async () => {
      try {
        const ledger = await db()
        if (ledger === null) return
        for (const message of messages) {
          const acked = await ackDelivery({ db: ledger, key: message.key })
          if (acked === null) continue
          if (typeof onAcked === 'function') {
            try {
              onAcked({ ...acked, sessionId, seq: message.seq })
            } catch {
              // 记账失败不影响已经写进去的 acked_at。
            }
          }
        }
      } catch {
        // 与 `index.js` 的收尾同一条纪律：一条边出事不该让泵停摆。
      } finally {
        busy.delete(sessionId)
      }
    })()
  }
}
