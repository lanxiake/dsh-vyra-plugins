// 会话昵称 / 末条预览的提取规则。
//
// 2026-11-30 事故：闲鱼把系统提示消息的文案塞进了 send_user_name / peer_nick，
// 结果列表里两个买家都显示成「快给ta一个评价吧～」，真实昵称（健达卖家、tbNick_f8cxm）
// 反而只在聊天记录里。
//
// 2026-12-03 事故：面板里一半会话叫「买家 1500」「买家 9」——拿不到昵称就只剩
// userId 兜底；同一批数据里还有把商品类目（「软件/网站开发」）当昵称的。
//
// 规则：
//   1. 昵称优先取「对方发的、contentType=1 的文本消息」上的 send_user_name，
//      没有再退到提示（14）和订单/评价卡片（26/25）——真名确实挂在那儿；
//   2. 动作文案、官方号名、商品类目/标题一律不算「真人昵称」，
//      其中动作文案和类目连显示都不该显示；
//   3. 前端显示用 chatLabel()：真名 → 系统会话的类型名 → 官方号名 → 「闲鱼买家」；
//   4. 预览取最后一条消息，按类型渲染成人能看懂的一行（预览允许「我已付款」这类状态文案）。

/**
 * 「动作文案」：系统把「发生了什么事」塞进了 send_user_name / peer_nick。
 * 这些东西既不能当昵称，也不能当会话名显示——它们不是名字。
 */
const ACTION_COPY_PATTERNS = [
  /^快给.+评价吧/, /^买家已拍下/, /^等待你发货/, /^你已发货/, /^你有一条新消息$/,
  /^购买成功$/, /^已发货$/, /^买家已确认收货/, /^收到优质好评/,
  /^AGENT回复了一条新消息$/, /^我已付款/, /^我完成了评价/, /^接软件开发$/,
  /^投资/, /^参与活动/, /^\[.*\]$/,
]

/**
 * 官方号自己的名字：闲鱼 App 里这些会话就叫「交易消息」「闲鱼无忧卖」。
 * 显示它们没问题，只是不能当成一个真人买家的名字。
 */
const SYSTEM_ACCOUNT_PATTERNS = [
  /^交易消息$/, /^通知消息$/, /^卖家小助手$/, /^闲鱼精选$/, /^互动消息$/, /^热门活动$/,
  /^系统消息$/, /^AI搜索$/, /^闲鱼无忧卖$/, /^鱼卖卖$/,
]

// 商品类目（不是人名）：闲鱼会把类目塞进会话扩展，之前直接当昵称显示，
// 结果同一个买家会话叫「软件/网站开发」，另一个叫「其他闲置」。
const CATEGORY_PATTERNS = [
  /^[\u4e00-\u9fa5A-Za-z]{2,8}\/[\u4e00-\u9fa5A-Za-z]{2,8}$/,
  /^(其他|其他闲置|数码|虚拟商品|电子资料|游戏|服装|家居|图书|美妆|母婴)$/,
]

/** 这些字符串不能当「真人昵称」：动作文案 / 官方号名 / 类目。 */
export function looksLikeSystemName(name) {
  const text = String(name || '').trim()
  if (!text) return true
  return (
    ACTION_COPY_PATTERNS.some((re) => re.test(text))
    || SYSTEM_ACCOUNT_PATTERNS.some((re) => re.test(text))
    || CATEGORY_PATTERNS.some((re) => re.test(text))
  )
}

/**
 * 「垃圾名字」——连显示都不该显示：系统动作文案、商品类目、商品标题、纯 ID。
 *
 * 注意和 `isPlausibleNick` 的区别：「闲鱼无忧卖」「AI搜索」这类**官方号自己的名字**
 * 不算垃圾（闲鱼 App 里也是这么显示的），只是不能当成一个真人买家的名字。
 */
export function isJunkNick(name, itemTitle = '') {
  const text = String(name || '').trim()
  if (!text) return true
  if (ACTION_COPY_PATTERNS.some((re) => re.test(text))) return true
  if (CATEGORY_PATTERNS.some((re) => re.test(text))) return true
  const title = String(itemTitle || '').trim()
  if (title && text === title) return true
  // 纯数字/纯 ID 不是昵称
  return /^[\d\s_-]+$/.test(text)
}

/**
 * 这个名字能不能当「对方昵称」显示。
 * @param {string} name 候选昵称
 * @param {string} [itemTitle] 会话关联的商品标题（平台有时把标题当昵称往下发）
 */
export function isPlausibleNick(name, itemTitle = '') {
  if (isJunkNick(name, itemTitle)) return false
  return !SYSTEM_ACCOUNT_PATTERNS.some((re) => re.test(String(name || '').trim()))
}

/**
 * 从会话消息里还原对方昵称。
 *
 * 2026-12-03 现场：面板里一半会话叫「买家 1500」「买家 9」——昵称取不到就只剩
 * userId 兜底。真实数据里昵称并没有丢，只是**挂在别的消息类型上**：
 * 订单卡片（26）会带买家真名（「飞跃彼得堡」），提示（14）带「菜市场生猛的柿子」。
 * 所以这里不再只看 contentType=1，而是按可信度分级挑。
 *
 * @param {Array} messages 历史消息（原始 worker 结构，时间正序）
 * @param {string} selfId 自己的 userId
 * @param {{ itemTitle?: string }} [opts]
 * @returns {string} 找到的昵称；找不到返回 ''
 */
export function derivePeerNick(messages = [], selfId = '', opts = {}) {
  const itemTitle = String(opts?.itemTitle || '')
  const rows = [...(messages || [])].reverse() // 新→旧，优先最近的
  const score = (type) => {
    if (type === 1) return 3 // 纯文本最可信
    if (type === 14) return 2 // 提示类：昵称字段通常是真人名
    if (type === 26 || type === 25) return 1 // 订单/评价卡片：偶尔带真名
    return 0
  }
  let best = ''
  let bestScore = 0
  for (const m of rows) {
    const uid = String(m?.send_user_id || '')
    if (!uid || uid === String(selfId || '')) continue
    const type = Number(m?.message?.contentType ?? -1)
    const s = score(type)
    if (!s || s <= bestScore) continue
    const name = String(m?.send_user_name || '').trim()
    if (!isPlausibleNick(name, itemTitle)) continue
    best = name
    bestScore = s
    if (s === 3) break
  }
  return best
}

/** 非单聊会话（互动消息/活动/精选/交易…）的中文名，拿不到昵称时用它。 */
const SESSION_TYPE_LABEL = {
  3: '通知消息',
  6: '互动消息',
  23: '热门活动',
  25: '评价消息',
  62: '交易消息',
}

/**
 * 会话列表里显示什么名字。
 *
 * 优先级：可信昵称 → 系统会话的类型名 → 官方号自己的名字 → 「闲鱼买家」。
 * 绝不再回落到「买家 <userId 后四位>」：现场看到「买家 1500」「买家 9」「买家 69」，
 * 用户根本认不出是谁（那几个还都是系统会话，连人都不是）。
 *
 * @param {{ peer_nick?: string, peer_user_id?: string, session_type?: number, item_title?: string }} row
 */
export function chatLabel(row = {}) {
  const nick = String(row.peer_nick || '').trim()
  const itemTitle = String(row.item_title || '')
  if (isPlausibleNick(nick, itemTitle)) return nick
  const type = Number(row.session_type ?? 0)
  if (type !== 0 && type !== 1) return SESSION_TYPE_LABEL[type] || '系统通知'
  // 「闲鱼无忧卖」「AI搜索」这类是官方号自己的名字：显示出来比「闲鱼买家」有用。
  // 但系统动作文案、商品类目这类垃圾名字一个都不显示。
  if (nick && !isJunkNick(nick, itemTitle)) return nick
  return '闲鱼买家'
}

/** 系统卡片的中文说明，用于列表预览，避免出现「暂不支持的消息类型」。 */
const TYPE_LABEL = {
  14: '[提示]',
  25: '[交易提醒]',
  26: '[订单卡片]',
  7: '[图片]',
  2: '[语音]',
  3: '[视频]',
  4: '[文件]',
  5: '[表情]',
}

/**
 * 不能当「最后一条消息」展示的噪音文案。
 *
 * 注意比昵称判定宽松得多：昵称要求一段文字**长得像人名**，而预览只要
 * 「有信息量」就行——「我已付款，等待你发货」是个好预览，但绝不能当昵称。
 * 之前两件事共用一套规则，结果订单卡片的标题被一起过滤掉了。
 */
const NOISE_PREVIEW_PATTERNS = [
  /^快给.+评价吧/, /^你有一条新消息$/, /^AGENT回复了一条新消息$/, /^通知消息$/,
  /^交易消息$/, /^卖家小助手$/, /^闲鱼精选$/, /^互动消息$/, /^热门活动$/, /^系统消息$/,
  /^\[.*\]$/,
]

export function looksLikeNoisePreview(text) {
  const value = String(text || '').trim()
  if (!value) return true
  return NOISE_PREVIEW_PATTERNS.some((re) => re.test(value))
}

/**
 * 会话列表的末条预览。
 * @param {Array} messages 历史消息（可选：有就从消息里取，比 platform 的 last_msg 可靠）
 * @param {string} fallback 平台返回的 last_msg
 */
export function derivePreview(messages = [], fallback = '') {
  const list = messages || []
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i]
    const type = Number(m?.message?.contentType ?? 0)
    const text = String(m?.message?.text?.text || '').replace(/\s+/g, ' ').trim()
    // 系统提示文案（评价邀请之类）不当作聊天预览，它会把整列都刷成同一句话。
    // 注意：这类文案有时挂在 contentType=25 的 text 里，而不只是 send_user_name。
    if (text && !looksLikeNoisePreview(text)) return text.slice(0, 60)
    // 卡片类消息：优先取卡片标题，比「[订单卡片]」更有信息量。
    const cardTitle = m?.message?.dxCard?.item?.main?.exContent?.title
    if (cardTitle && !looksLikeNoisePreview(cardTitle)) return String(cardTitle).slice(0, 60)
    if (TYPE_LABEL[type]) return TYPE_LABEL[type]
  }
  return String(fallback || '').slice(0, 60)
}
