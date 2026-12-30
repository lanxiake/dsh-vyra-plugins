// 「AI 拿不准」这件事怎么落进店铺工作流。
//
// 三个出口，跟 classifyBeforeAi / send_buyer_reply 的 mode 对齐：
//   silent     —— 这轮不回（不通知、不建工单）
//   ask_owner  —— 私信卖家 + 建待人工工单（可先给买家一句安抚）
//   blocked    —— 规则/价格闸门拦下的，同样要卖家知道
//
// 为什么单独一个模块：通知节流现在按 kind 全局压 10 分钟，一个买家接一个
// 买家地问，第二个人的求助会被吞掉。这里的节流键是 kind:cid。
//
// 纯逻辑 + 注入的依赖（notifier / store / im），不直接依赖 HTTP。

import { notifyThrottleKey } from './notify.js'

/** 安抚买家的话术。不走 AI，避免它自己发挥。 */
export const HOLDING_REPLY = '我确认一下再答复你，稍等'

/**
 * @param {object} args
 * @param {() => string} args.account 当前账号
 * @param {{ recordNotify?: Function, addPendingTask?: Function, lastSentAtOfKind?: Function }} args.store
 * @param {(kind: string, payload: object) => Promise<any>} args.notify
 * @param {(msg: { cid: string, toid?: string, itemId?: string, text: string }) => Promise<any>} [args.im]
 * @param {number} args.coalesceMs 同一会话的最短通知间隔
 * @param {() => number} args.now
 * @param {Function} [args.logger]
 */
export function createOwnerAsk({
  account = () => '',
  store,
  notify,
  im = null,
  coalesceMs = 10 * 60 * 1000,
  now = () => Date.now(),
  logger = () => {},
} = {}) {
  // 内存里记「上次给卖家发这条会话的求助是什么时候」，重启后继续靠 store 里最近一条兜底。
  const lastByChat = new Map()

  function recentlyAsked(cid) {
    const at = lastByChat.get(cid)
    if (at && now() - at < coalesceMs) return true
    return false
  }

  /**
   * 卖家求助一个买家会话。
   *
   * @param {{ cid: string, itemId?: string, buyerNick?: string, question?: string, reason?: string, holdingReply?: boolean }} input
   * @returns {Promise<{ asked: boolean, throttled: boolean, holdingReplySent: boolean }>}
   */
  async function ask({ cid, itemId = '', buyerNick = '', question = '', reason = '', holdingReply = false }) {
    const key = String(cid || '')
    if (!key) return { asked: false, throttled: false, holdingReplySent: false }

    // 工单永远建：同一条会话同一时间只保留一条 open 的求助，避免刷屏。
    try {
      store.addPendingTask?.({
        kind: 'ask_owner',
        orderNo: '',
        itemId: String(itemId || ''),
        cid: String(key),
        buyerNick: String(buyerNick || ''),
        buyerText: String(question || '').slice(0, 500),
        detail: `${reason}${question ? ` ｜ 买家原话：${String(question).slice(0, 200)}` : ''}`,
        accountId: account(),
      })
    } catch (err) {
      logger(`ask_owner pending task failed: ${err?.message || err}`)
    }

    const throttled = recentlyAsked(key)
    let asked = false
    if (!throttled) {
      lastByChat.set(key, now())
      try {
        await notify('ask_owner', {
          cid: key,
          itemTitle: String(itemId || ''),
          buyerNick: String(buyerNick || ''),
          detail: `${reason}${question ? ` ｜ 买家原话：${String(question).slice(0, 200)}` : ''}`,
          throttleKey: notifyThrottleKey('ask_owner', key),
        })
        asked = true
      } catch (err) {
        logger(`ask_owner notify failed: ${err?.message || err}`)
      }
    }

    let holdingReplySent = false
    if (holdingReply && im) {
      try {
        await im.sendRich({
          cid: key,
          toid: '',
          itemId: String(itemId || ''),
          text: HOLDING_REPLY,
        })
        holdingReplySent = true
      } catch (err) {
        logger(`holding reply failed: ${err?.message || err}`)
      }
    }

    return { asked, throttled, holdingReplySent }
  }

  return { ask, recentlyAsked }
}
