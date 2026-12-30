// 会话同步：把闲鱼会话列表与消息落到本地库。
//
// 现场教训（2026-11-27 晚）：
//   * --fetch-num 拉得越大，闲鱼越容易判定异常抓取，直接回「flow controled」；
//   * 被流控时只回几条，若不识别就会把这几条当成全量写库、还标记「全量完成」，
//     之后真实买家永远补不回来。
//
// 所以这里的三条铁律：
//   1. 分页大小保持保守（默认 60），全量靠「多轮累积」，不靠一次拉完；
//   2. 任何一次被流控 / 报错，本轮算「不完整」：不推进水位、不标记全量完成；
//   3. 平台说到底了（返回条数 < 请求数）才算完整。
//
// 面板只读库（lib/db.js 的 chats/messages），不再为每次切页去开 IM 连接。

import {
  derivePreview, derivePeerNick, isJunkNick, isPlausibleNick, looksLikeNoisePreview,
} from './chat-meta.js'

const NOISE_SESSION_TYPES = new Set([6, 23, 25, 62]) // 互动消息/热门活动/精选/交易消息
// 平台侧的会话：推广号、机器人、系统通知一律不当买家处理。
const SYSTEM_SESSION_PATTERNS = [
  /闲鱼无忧卖/, /闲鱼小助手/, /卖家小助手/, /客服小蜜/, /官方客服/,
  /通知消息/, /闲鱼精选/, /热门活动/, /互动消息/, /交易消息/, /系统消息/,
  /安全中心/, /芝麻信用/, /阿里旺旺/, /消息助手/,
]
const DAY = 86400000

/** 闲鱼流控 / 限流的表现（可能出现在 message 里，也可能只在 stderr 里）。 */
const FLOW_CONTROL = /flow\s*control|流控|too\s*many\s*request|请求过于频繁|rate\s*limit/i

export function isFlowControlError(err) {
  const text = `${err?.message || err} ${err?.stderr || ''}`
  return FLOW_CONTROL.test(text)
}

/**
 * 系统会话（公众号、活动、通知、平台推广号）一律不参与回复，也不挂工作区。
 *
 * 以前只挡了通知消息/闲鱼精选这类固定名字，像「闲鱼无忧卖」这种平台推广号
 * 仍会走进回复链路——它没有商品、没有订单，却被当成买家去作答。
 * 这里把「平台侧会话」整体归入噪音，宁可漏判也不误回。
 */
export function isNoiseSession(session) {
  if (!session) return true
  const type = Number(session.session_type)
  if (NOISE_SESSION_TYPES.has(type)) return true
  const nick = String(session.peer_nick || '').trim()
  // 昵称暂时为空不代表是系统会话（很多真实买家首登时没有昵称，
  // 昵称要等 user.query 补全）。留给 isJunkNick 去判，这里不据此定性。
  if (!nick) return false
  return SYSTEM_SESSION_PATTERNS.some((re) => re.test(nick))
}

/**
 * 库里这个会话最后一条「有内容的文本」是买家发的，且没人回过 → 有待回复。
 * 只看纯文本：卡片/提示不触发回复。
 */
export function hasUnansweredBuyer(store, cid, selfId = '') {
  try {
    const rows = store.messagesAscending(cid, 6, selfId)
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i]
      const type = Number(row.content_type ?? 0)
      const text = String(row.text || '').trim()
      if (type !== 1 || !text) continue // 跳过卡片/提示
      const from = String(row.send_user_id || '')
      const self = String(selfId || '')
      if (!from || from === self) return false
      // 已经回复 / 已经作为「待人工」提醒过的消息不再每轮重拉，
      // 否则实物账号几十条旧会话会永久留在轮询目标里，白耗接口配额。
      if (row.message_id && typeof store.isHandled === 'function'
        && store.isHandled('message', String(row.message_id))) return false
      return true
    }
  } catch {
    // 读库失败就当没有待回复，交给下一轮
  }
  return false
}

export function createChatSync({ store, im, cli, account = () => '', log = () => {}, handleConversation = null }) {
  const accountId = () => String(account() || '')
  // 流控后的冷却：指数退避 5 → 10 → 20 → 30 分钟（上限），成功一次后归零。
  // 撞得越狠退得越久——之前固定 3 分钟不够，冷却一结束马上又撞，等于持续施压。
  let cooldownUntil = 0
  let backoffLevel = 0
  let lastRequestAt = 0
  // 系统会话上次拉取时间：防止「未读一直不清零」导致每轮都去拉历史。
  const noiseFetchAt = {}
  let lastComplete = null
  const BACKOFF_MS = [5, 10, 20, 30].map((m) => m * 60 * 1000)
  // 同类请求的最小间隔：会话列表 30 秒内不重复拉。
  const MIN_LIST_INTERVAL = 30 * 1000

  function enterCooldown(reason) {
    const waitMs = BACKOFF_MS[Math.min(backoffLevel, BACKOFF_MS.length - 1)]
    backoffLevel += 1
    cooldownUntil = Date.now() + waitMs
    log(`${reason}，冷却 ${Math.round(waitMs / 60000)} 分钟（第 ${backoffLevel} 次退避）`)
  }

  function noteSuccess() {
    if (backoffLevel > 0) log('流控已解除，退避归零')
    backoffLevel = 0
    cooldownUntil = 0
  }

  /** 所有打闲鱼的请求都从这里过：最小间隔 1.5 秒，避免密集连发被判定为脚本。 */
  async function throttle() {
    const gap = Date.now() - lastRequestAt
    if (gap < 1500) await new Promise((r) => setTimeout(r, 1500 - gap))
    lastRequestAt = Date.now()
  }

  /** 是否还没成功做过一次完整同步。 */
  function needsFullSync() {
    return store.getSetting('chats.fullSyncAt') === ''
  }

  /**
   * 拉一页会话列表。
   * 返回 { sessions, complete, flowControlled }；complete=false 表示这次可能被截断。
   * 不做翻页：fetch-num 越大越容易触发流控。
   * worker 现在会把 flow_controlled / im_error 一并带回来，优先采信它。
   */
  async function fetchSessions({ limit = 50 } = {}) {
    // 实测这台账号：50 稳定返回（能拿到全部 49 个会话）；60/100 会被限流失败。
    // 之前一刀切降到 20 是错的——那会把第 20 名之后的会话整个挡在外面，
    // 新买家很容易排不进来。
    const fetchNum = Math.max(10, Math.min(Number(limit) || 50, 50))
    const read = (data) => {
      const got = (data && data.sessions) || []
      const flagged = Boolean(data && data.flow_controlled)
      // worker 在「只用 HTTP 兜底」时会标 partial：那几条都是系统通知会话，
      // 不能当成完整全量，否则会把真实买家会话挡在外面。
      const partial = Boolean(data && data.partial)
      // worker 在 IM 分页接口失败时会降级到「HTTP + WS 补帧」，并带 degraded 标记。
      // 这不是失败，但会话列表可能不如 IM 版全，要让界面能提示一句。
      const degraded = Boolean(data && data.degraded)
      return {
        sessions: got,
        // 空列表 + 被标记流控 = 不完整；否则按「返回数 < 请求数」判断是否到底。
        complete: got.length < fetchNum && !flagged && !partial,
        flowControlled: flagged,
        partial,
        degraded,
        fallbackReason: String((data && data.fallback_reason) || ''),
        imError: String((data && data.im_error) || ''),
      }
    }
    try {
      await throttle()
      const out = read(await im.chats(fetchNum))
      if (out.sessions.length) noteSuccess()
      return out
    } catch (err) {
      if (isFlowControlError(err)) {
        enterCooldown('会话列表被流控')
        return { sessions: [], complete: false, flowControlled: true }
      }
      log(`im.chats failed (${fetchNum}), fallback to cli: ${err?.message || err}`)
    }
    // 长连接失败再退回短命令；短命令同样可能被流控。
    try {
      await throttle()
      const out = read(await cli.chats(fetchNum))
      if (out.sessions.length) noteSuccess()
      return out
    } catch (err) {
      if (isFlowControlError(err)) enterCooldown('会话列表短命令也被流控')
      else log(`cli.chats failed: ${err?.message || err}`)
      return { sessions: [], complete: false, flowControlled: isFlowControlError(err) }
    }
  }

  /** 把会话列表写进库（只更新元信息，消息另行同步）。 */
  function saveSessions(sessions) {
    for (const s of sessions) {
      const cid = String(s.session_id || '')
      if (!cid) continue
      // 平台有时把系统提示文案塞进 peer_nick（如「快给ta一个评价吧～」），
      // 或者塞商品类目（「软件/网站开发」）。那种名字一个都不能留：
      // 拿不到可信昵称就写空，交给消息反查 / user.query 补，面板用类型名兜底。
      const platformNick = String(s.peer_nick || '').trim()
      const itemTitle = String(s.item_title || '')
      const usableNick = isJunkNick(platformNick, itemTitle) ? '' : platformNick
      const existing = store.getChatMeta(cid)
      const existingNick = isJunkNick(existing?.peer_nick, existing?.item_title || itemTitle)
        ? ''
        : String(existing?.peer_nick || '')
      // 谁优先：**库里已有的通名优先于平台给的打码名**。
      //
      // 平台会话列表返回的是脱敏淘宝昵称（「历***蛋」），完整昵称只有在消息
      // 记录里才拿得到，我们已经落库了。以前写成 usableNick || existingNick，
      // 每次同步都用打码名把手里的真名盖回去——修好一次掉一次，
      // 用户看到的就是「会话名一直是历***蛋」。
      const hasMask = (n) => String(n || '').includes('*')
      const peerNick = (existingNick && !hasMask(existingNick))
        ? existingNick
        : (usableNick || existingNick)
      // 平台给的 last_msg 也可能是噪音文案（和 peer_nick 同源），那种就不要覆盖已有预览。
      // 这里用「预览噪音」判定而不是昵称判定：订单状态这类文案当预览正好。
      const platformPreview = String(s.last_msg || '').trim()
      const usablePreview = platformPreview && !looksLikeNoisePreview(platformPreview)
        ? platformPreview
        : String(existing?.last_msg || '')
      store.upsertChatMeta({
        cid,
        accountId: accountId(),
        peerNick,
        // 平台这次没给就**保留已有的**，不要用空值覆盖。
        // 以前是 String(s.peer_user_id || '')，平台某次返回空就把库里原本
        // 正确的 buyer id / item_id 冲掉了——「大肥鱼表情包」那条会话的
        // item_id 就是这么丢的，客服页因此查不到它的对话记录。
        peerUserId: String(s.peer_user_id || existing?.peer_user_id || ''),
        itemId: String(s.item_id || existing?.item_id || ''),
        itemTitle,
        sessionType: Number(s.session_type) || 0,
        // 系统会话（评价消息 / 热门活动 / 互动消息）：面板上要看得见，但要标出来「不用回」。
        system: isNoiseSession(s),
        unread: Number(s.unread) || 0,
        ts: Number(s.ts) || 0,
        lastMsg: usablePreview,
      })
    }
  }

  /** 拿到消息后补全昵称与预览：平台字段不可信时以消息为准。 */
  function refreshMetaFromMessages(cid, history, session = {}) {
    const selfId = accountId()
    const current = store.getChatMeta(cid) || {}
    const itemTitle = String(session.item_title || current.item_title || '')
    const derived = derivePeerNick(history, selfId, { itemTitle })
    const preview = derivePreview(history, session.last_msg || '')
    // 消息里也没找到名字时，只在库里那份不是垃圾时才保留，脏名字必须清掉。
    const keptNick = isJunkNick(current.peer_nick, itemTitle) ? '' : String(current.peer_nick || '')
    const nextNick = derived || keptNick
    store.upsertChatMeta({
      cid,
      accountId: accountId(),
      peerNick: nextNick,
      peerUserId: String(session.peer_user_id || current.peer_user_id || ''),
      itemId: String(session.item_id || current.item_id || ''),
      itemTitle,
      sessionType: Number(session.session_type ?? current.session_type ?? 0),
      unread: Number(session.unread ?? current.unread ?? 0),
      ts: Number(session.ts || current.ts || 0),
      lastMsg: preview || current.last_msg || '',
    })
  }

  /** 把一次 history 调用结果写进消息镜像。 */
  function saveMessages(cid, history) {
    let changed = false
    for (const m of history || []) {
      const messageId = String(m.message_id || '')
      if (!messageId) continue
      if (store.hasMessage(cid, messageId)) continue
      changed = true
      store.upsertMessage({
        cid,
        messageId,
        accountId: accountId(),
        sendUserId: String(m.send_user_id || ''),
        sendUserName: String(m.send_user_name || ''),
        contentType: Number(m?.message?.contentType ?? 0),
        text: String(m?.message?.text?.text || ''),
        createdAt: Number(m.created_at) || 0,
        raw: JSON.stringify(m?.message || {}),
      })
    }
    return changed
  }

  /**
   * 后台增量同步：必须同步的会话逐条拉消息；可选地交给 handleConversation 回复。
   * 只有本轮「完整」（没被流控、拿到了列表）时才推进水位与全量标记。
   */
  async function sync({ limit = 60, historyLimit = 30, reply = false, force = false } = {}) {
    if (!force && Date.now() < cooldownUntil) {
      return {
        total: 0, scanned: 0, messages: 0, replied: 0, errors: [],
        cooling: true, complete: false,
        cooldownSeconds: Math.round((cooldownUntil - Date.now()) / 1000),
      }
    }

    const { sessions, complete, flowControlled, degraded, fallbackReason } = await fetchSessions({ limit })
    const stats = {
      total: sessions.length, scanned: 0, messages: 0, replied: 0,
      // 逐会话的失败原因：scanned>0 但 replied=0 时，光看数字查不出卡在哪。
      errors: [],
      full: needsFullSync(), complete: Boolean(complete), flowControlled: Boolean(flowControlled),
      // 降级标记：消息通道本身没问题，但会话列表走了备用路径，可能不全。
      degraded: Boolean(degraded), fallbackReason: String(fallbackReason || ''),
    }
    if (!sessions.length) {
      // 什么都没拿到：只有明确「平台说到底了但确实是空」才记完成，否则保持原状。
      store.setSetting('chats.lastSync', JSON.stringify({ at: new Date().toISOString(), ...stats }))
      return stats
    }

    saveSessions(sessions)

    const targets = []
    // 过滤原因计数：总数为 29 而 targets 为空时必须能看出是哪条规则挡的。
    const noiseTargets = []
    let noiseSkipped = 0
    const sampleSkipped = []
    for (const s of sessions) {
      const cid = String(s.session_id || '')
      if (!cid) continue
      const state = store.getChatState(cid)
      const ts = Number(s.ts) || 0
      const seen = Number(state?.last_ts || 0)
      const isNew = !seen || (ts && ts > seen)
      const hasUnread = Number(s.unread) > 0
      // 系统会话（评价消息 / 热门活动 / 互动消息 / 平台推广号）：
      // **要能看见，但绝不回复**。以前这里直接 continue，连库都不写，
      // 于是「评价消息」这类通知在面板上永远看不到。
      // 现在收进 noiseTargets：只拉历史、只入库，不进回复链路。
      if (isNoiseSession(s)) {
        noiseSkipped += 1
        if (sampleSkipped.length < 3) sampleSkipped.push(`noise:${cid}:${String(s.peer_nick || '').slice(0, 8)}:t${s.session_type}`)
        // 有未读或时间更新才拉，避免每轮都去打一遍平台。
        // 另外每个 cid 5 分钟冷却：系统会话的未读数经常长期不清零，
        // 光靠 unread 会每轮都去拉一次。
        const cooled = Date.now() - Number(noiseFetchAt[cid] || 0) > 5 * 60 * 1000
        if ((isNew || hasUnread) && cooled) noiseTargets.push({ cid, ts })
        continue
      }
      // 「库里最后一条是买家发的、且没处理过」也要补：插件重启后 ts 没变，
      // 只靠 isNew 会永久漏掉重启期间进线的消息（2026-12-02 事故）。
      const pendingReply = reply && hasUnansweredBuyer(store, cid, accountId())
      if (!force && !isNew && !hasUnread && !pendingReply) { if (sampleSkipped.length < 3) sampleSkipped.push(`stale:${cid}:new=${isNew}:unread=${hasUnread}:pend=${pendingReply}`); continue }
      targets.push(s)
    }

    // 订单兜底：把待发货 / 近 24h 订单的买家会话强制纳入，避免被公众号挤出列表。
    if (reply) {
      try {
        const page = await cli.soldList(1, 'NOT_SHIP')
        const recent = (store.recentOrders(50) || []).filter((o) => {
          const at = Date.parse(String(o.created_at || '').replace(' ', 'T'))
          return Number.isFinite(at) && Date.now() - at < DAY
        })
        const buyerIds = new Set([
          ...((page && page.orders) || []).map((o) => String(o.buyer_id || '')),
          ...recent.map((o) => String(o.buyer_id || '')),
        ])
        for (const s of sessions) {
          if (buyerIds.has(String(s.peer_user_id || '')) && !targets.includes(s)) targets.push(s)
        }
      } catch (err) {
        log(`order-based chat fallback failed: ${err?.message || err}`)
      }
    }

    // 记下 targets 的大小：total>0 而 scanned=0 时，唯一的解释就是这里为空。
    // 之前只报 scanned，看不出是「拉不到」还是「被过滤光」，白查了好几轮。
    stats.targetCount = targets.length
    // 额外把「为什么被过滤」的计数带出去：41 个非噪音却 0 个 target，
    // 只能是循环里的判定和预期不一致，必须有数字可对照。
    stats.noiseCount = noiseSkipped
    stats.debugSample = sampleSkipped.slice(0, 3)

    // 系统会话（评价消息 / 热门活动 / 互动消息）：只拉历史入库，**不回复、不推进回复水位**。
    // 面板上要能点开看到内容——买家问「我评价了怎么还没返现」时，卖家得能翻到那条通知。
    stats.noiseScanned = 0
    for (const t of noiseTargets) {
      try {
        await throttle()
        const history = await im.history(t.cid, 20)
        if (Array.isArray(history) && history.length) {
          saveMessages(t.cid, history)
          stats.noiseScanned += 1
        }
        noiseFetchAt[t.cid] = Date.now()
        store.setChatState(t.cid, { accountId: accountId(), lastTs: t.ts || Date.now() })
      } catch (err) {
        // 系统会话拉不到不影响主流程，更不该进冷却。
        log(`noise history ${t.cid} failed: ${String(err?.message || err).slice(0, 100)}`)
      }
    }

    for (const s of targets) {
      const cid = String(s.session_id || '')
      stats.scanned += 1
      let history = []
      // 记下来第一个真正要处理的会话，便于确认「targets 非空」这件事。
      if (!stats.firstCid) stats.firstCid = cid
      try {
        await throttle()
        history = await im.history(cid, historyLimit)
      } catch (err) {
        // 拉历史被流控：本轮到此为止，水位不动，下一轮再来。
        if (isFlowControlError(err)) {
          enterCooldown('拉取历史被流控')
          stats.complete = false
          log('拉取历史被流控，本轮中止')
          break
        }
        log(`history ${cid} failed: ${err?.message || err}`)
        continue
      }
      if (saveMessages(cid, history)) stats.messages += 1
      // 用消息反查真实昵称与预览：平台在这两个字段上会说谎。
      if (history.length) refreshMetaFromMessages(cid, history, s)
      // 水位推进的时机很关键：**回复成功之后才推进**。
      //
      // 以前是「先推进水位、再尝试回复」。只要这一轮回复失败（模型空回复、
      // 超时、被限流、发送失败），这条买家消息就永久落在水位线以下，
      // 下一轮再也不会被扫到——买家眼里就是「发了消息没人理」。
      // 现场：69971965440 在 19:53 发的「你好」就是这么丢的。
      let advanced = false
      const advance = () => {
        if (advanced) return
        advanced = true
        store.setChatState(cid, {
          accountId: accountId(),
          lastTs: Number(s.ts) || Date.now(),
          lastMessageId: String(s.message_id || ''),
        })
      }
      if (reply && typeof handleConversation === 'function' && !isNoiseSession(s)) {
        try {
          await handleConversation(cid, history, s)
          stats.replied += 1
          advance()
        } catch (err) {
          log(`handle conversation ${cid} failed: ${err?.message || err}`)
          // 处理失败**不推进水位**，下一轮还会再扫到同一条并重试。
          // 但要知道这是有意为之：不推进才有重试机会；一旦推进就永久丢消息。
          stats.errors.push(`${cid}: ${String(err?.message || err).slice(0, 120)}`)
        }
      } else {
        // 这一轮不负责回复（reply=false 的手动刷新、或系统会话）：
        // 只做镜像，水位照常推进，否则每轮都重复拉同一批历史。
        advance()
      }
    }

    // 只有本轮完整（列表没被截断、没中途流控）才标记全量完成。
    if (stats.complete && needsFullSync()) {
      store.setSetting('chats.fullSyncAt', new Date().toISOString())
    }
    if (stats.complete) lastComplete = new Date().toISOString()
    store.setSetting('chats.lastSync', JSON.stringify({ at: new Date().toISOString(), ...stats }))
    return stats
  }

  return {
    sync,
    fetchSessions,
    saveSessions,
    saveMessages,
    needsFullSync,
    /** 用已存消息重建昵称/预览（修复历史脏数据，只跑一次）。 */
    repair() {
      return store.repairChatMeta(({ selfId, messages, row }) => {
        const itemTitle = String(row?.item_title || '')
        const derived = derivePeerNick(messages, selfId, { itemTitle })
        // 消息里也找不到真名时：库里那份只要不是「垃圾」（系统文案/类目/商品标题）就留着，
        // 否则「鱼卖卖」这种官方号名字会被一次修复清成空。
        const kept = isJunkNick(row?.peer_nick, itemTitle) ? '' : String(row?.peer_nick || '')
        return {
          peerNick: derived || kept,
          // 预览算不出人话时给一个中性占位，不能把系统文案「快给ta一个评价吧～」留在列表里。
          preview: derivePreview(messages, '') || '[无文本消息]',
        }
      })
    },
    /** 单个会话补昵称：来自 user.query 的真实昵称。 */
    setNick(cid, nick) {
      const current = store.getChatMeta(cid)
      if (!current) return false
      const text = String(nick || '').trim()
      if (isJunkNick(text, current.item_title)) return false
      if (String(current.peer_nick || '') === text) return false
      store.upsertChatMeta({
        cid,
        accountId: String(current.account_id || ''),
        peerNick: text,
        peerUserId: String(current.peer_user_id || ''),
        itemId: String(current.item_id || ''),
        itemTitle: String(current.item_title || ''),
        sessionType: Number(current.session_type || 0),
        unread: Number(current.unread || 0),
        ts: Number(current.ts || 0),
        lastMsg: String(current.last_msg || ''),
      })
      return true
    },
    /** 需要补昵称的会话：名字是垃圾/空、且不是系统会话。 */
    needNick(limit = 6) {
      return store.listChatsFromDb(accountId(), 200)
        .filter((row) => isJunkNick(row.peer_nick, row.item_title))
        .filter((row) => Number(row.session_type || 0) === 0 || Number(row.session_type) === 1)
        .filter((row) => String(row.peer_user_id || '') && String(row.peer_user_id) !== '-1')
        .slice(0, Number(limit) || 6)
    },
    isCooling: () => Date.now() < cooldownUntil,
    cooldownUntil: () => cooldownUntil,
    lastComplete: () => lastComplete,
  }
}
