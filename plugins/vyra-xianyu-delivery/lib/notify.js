// 卖家通知：买家消息、新订单、AI 转人工、登录失效、虚拟发货异常，都推到已勾选的 dsh-im 出口。
//
// 出口来自 dsh-im 提供的 ctx.get('dshIm')；插件不自己起 IM 进程。
// 三条硬约束：
//   1. 正文不含收货地址/手机号等隐私字段；
//   2. 同一事件 10 分钟内只推一次，避免一单失败刷屏；
//   3. 发送失败也要落库（state=failed），面板顶部显示未送达计数，不能静默丢失。

// 新增（2026-12-10）：AI 拿不准时找卖家拍板；通道频繁掉线时停手报警。
export const DEFAULT_RULES = {
  buyer_awaiting: true,
  new_order: true,
  generate_failed: true,
  invalid_content: true,
  verify_failed: true,
  send_failed: true,
  card_exhausted: true,
  login_expired: true,
  // 每日汇总目前没有发送方，但保留 off 规则，避免旧配置/测试把未知事件当默认开启。
  daily_digest: false,
  test: true,
  ask_owner: true,
  channel_unstable: true,
  selfcheck_failed: true,
}

export const KIND_TEXT = {
  buyer_awaiting: '买家新消息待回复',
  new_order: '新订单待发货',
  ask_owner: 'AI 转人工（需卖家回复）',
  login_expired: '闲鱼登录失效',
  channel_unstable: '闲鱼通道频繁掉线',
  selfcheck_failed: 'AI 自检失败',
  generate_failed: '发货内容生成失败',
  invalid_content: '发货内容被拦截',
  verify_failed: '分享链接校验失败',
  send_failed: '内容已发出但发送失败',
  card_exhausted: '卡密/库存耗尽',
  test: '通知通道测试',
}

const COALESCE_MS = 10 * 60 * 1000

/**
 * 节流键：大部分事件按 kind 合并（一单失败不该刷屏），
 * 但「AI 求助」是按会话的——两个买家分别来问，不能只通知到其中一个人。
 */
export function notifyThrottleKey(kind, cid = '') {
  return (kind === 'ask_owner' || kind === 'buyer_awaiting') && cid ? `${kind}:${cid}` : String(kind)
}

const GUIDANCE = {
  buyer_awaiting: '处理：打开「闲鱼客服 → 聊天」直接回复买家。',
  ask_owner: '处理：打开「闲鱼客服 → 聊天 → 待处理」查看买家原话。',
  new_order: '处理：这是实物订单，请打开闲鱼 App 发货。',
  login_expired: '处理：打开「闲鱼客服」重新扫码登录。',
  channel_unstable: '处理：检查网络和手机端闲鱼登录状态。',
  selfcheck_failed: '处理：打开「闲鱼客服 → 客服」检查 AI 配置。',
}

function compose(kind, payload = {}) {
  const head = `【闲鱼】${KIND_TEXT[kind] || kind}`
  const lines = [head]
  if (payload.orderNo) lines.push(`订单：${payload.orderNo}`)
  if (payload.itemTitle) lines.push(`商品：${payload.itemTitle}`)
  if (payload.buyerNick) lines.push(`买家：${payload.buyerNick}`)
  if (payload.detail) lines.push(`原因：${String(payload.detail).slice(0, 300)}`)
  if (kind !== 'test' && kind !== 'daily_digest') {
    lines.push(GUIDANCE[kind] || '处理：打开「闲鱼客服」查看并处理。')
  }
  return lines.join('\n')
}

export function createNotifier({ store, getDshIm, logger = () => {}, rules = null, now = () => Date.now() } = {}) {
  const merged = { ...DEFAULT_RULES, ...(rules || {}) }
  const suppressed = new Map()

  function recentlySent(key) {
    const at = suppressed.get(key)
    if (at && now() - at < COALESCE_MS) return true
    // 会话级 / 订单级节流键不能退化成按 kind 的全局节流，否则重启后
    // 一个买家的求助会吞掉另一个买家。内存表在重启后为空，宁可重发一次。
    if (String(key).includes(':')) return false
    // 进程重启后内存表是空的，用库里的最后一条 sent 兜底。
    // ask_owner 的键是 ask_owner:<cid>，库里只有 kind，比不上会话就只能退化成按 kind。
    const last = store.lastSentAtOfKind?.(String(key).split(':')[0])
    if (!last) return false
    const ts = Date.parse(`${last.replace(' ', 'T')}+08:00`)
    return Number.isFinite(ts) && now() - ts < COALESCE_MS
  }

  async function emit(kind, payload = {}) {
    const text = compose(kind, payload)
    const key = payload.throttleKey || notifyThrottleKey(kind, String(payload.cid || ''))
    if (merged[kind] === false) {
      store.recordNotify({ kind, ref: payload.orderNo || '', text, state: 'suppressed' })
      return { state: 'suppressed', sent: 0, suppressed: true }
    }
    if (kind !== 'daily_digest' && recentlySent(key)) {
      store.recordNotify({ kind, ref: payload.orderNo || '', text, state: 'suppressed' })
      return { state: 'suppressed', sent: 0, suppressed: true }
    }

    const channels = (store.listChannels?.() || []).filter((c) => c.enabled === 1)
    if (!channels.length) {
      // 没配出口也必须留痕：面板要能看到「有 N 条没送出去」。
      store.recordNotify({ kind, ref: payload.orderNo || '', text, state: 'failed', error: 'no_channel' })
      suppressed.set(key, now())
      logger(`notify ${kind} skipped: no enabled channel`)
      return { state: 'failed', sent: 0, suppressed: false, error: 'no_channel' }
    }

    const api = typeof getDshIm === 'function' ? getDshIm() : null
    if (!api?.send) {
      store.recordNotify({ kind, ref: payload.orderNo || '', text, state: 'failed', error: 'dsh_im_unavailable' })
      suppressed.set(key, now())
      logger(`notify ${kind} skipped: dshIm unavailable`)
      return { state: 'failed', sent: 0, suppressed: false, error: 'dsh_im_unavailable' }
    }

    let sent = 0
    let lastError = ''
    for (const channel of channels) {
      try {
        await api.send(channel.bot_id, channel.target_id, text, { format: 'plain' })
        store.markChannelOk?.(channel.id)
        sent += 1
      } catch (err) {
        lastError = String(err?.message || err)
        store.markChannelError?.(channel.id, lastError)
        logger(`notify ${kind} -> ${channel.bot_id}/${channel.target_id} failed: ${lastError}`)
      }
    }

    const state = sent > 0 ? 'sent' : 'failed'
    store.recordNotify({ kind, ref: payload.orderNo || '', text, state, error: sent > 0 ? '' : lastError })
    suppressed.set(key, now())
    return { state, sent, suppressed: false, error: state === 'sent' ? '' : lastError }
  }

  return {
    emit,
    rules: merged,
    setRule(kind, enabled) {
      merged[kind] = Boolean(enabled)
    },
    /** 通知页「发送测试」用：不走节流。 */
    async test() {
      const before = suppressed.get('test')
      suppressed.delete('test')
      const out = await emit('test', { detail: '这是一条测试通知，收到即说明通道可用。' })
      if (before) suppressed.set('test', before)
      return out
    },
  }
}
