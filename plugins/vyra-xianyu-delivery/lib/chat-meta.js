// 会话昵称 / 末条预览的提取规则。
//
// 2026-11-30 事故：闲鱼把系统提示消息的文案塞进了 send_user_name / peer_nick，
// 结果列表里两个买家都显示成「快给ta一个评价吧～」，真实昵称（健达卖家、tbNick_f8cxm）
// 反而只在聊天记录里。
//
// 规则：
//   1. 昵称只认「对方发的、contentType=1 的文本消息」上的 send_user_name；
//   2. 系统文案白名单化的判定，宁可不用也不误用；
//   3. 预览取最后一条消息，按类型渲染成人能看懂的一行。

/** 明显的系统文案：不能拿来当昵称。 */
const SYSTEM_NAME_PATTERNS = [
  /^快给.+评价吧/, /^买家已拍下/, /^等待你发货/, /^你已发货/, /^交易消息$/, /^通知消息$/,
  /^卖家小助手$/, /^闲鱼精选$/, /^互动消息$/, /^热门活动$/, /^系统消息$/, /^\[.*\]$/,
]

export function looksLikeSystemName(name) {
  const text = String(name || '').trim()
  if (!text) return true
  return SYSTEM_NAME_PATTERNS.some((re) => re.test(text))
}

/**
 * 从会话消息里还原对方昵称。
 * @param {Array} messages 历史消息（原始 worker 结构）
 * @param {string} selfId 自己的 userId
 * @returns {string} 找到的昵称；找不到返回 ''
 */
export function derivePeerNick(messages = [], selfId = '') {
  const rows = [...(messages || [])].reverse() // 新→旧，优先最近的
  // 第一轮：只信纯文本消息，最可靠。
  for (const m of rows) {
    const uid = String(m?.send_user_id || '')
    if (!uid || uid === String(selfId || '')) continue
    if (Number(m?.message?.contentType ?? -1) !== 1) continue
    const name = String(m?.send_user_name || '').trim()
    if (name && !looksLikeSystemName(name)) return name
  }
  // 第二轮：纯系统卡片会话没有文本消息，退而从提示类（14）里找真实昵称。
  // 26/25 是订单/交易卡片，那里的 send_user_name 一定是系统文案，跳过。
  for (const m of rows) {
    const uid = String(m?.send_user_id || '')
    if (!uid || uid === String(selfId || '')) continue
    const type = Number(m?.message?.contentType ?? -1)
    if (type !== 14 && type !== 0) continue
    const name = String(m?.send_user_name || '').trim()
    if (name && !looksLikeSystemName(name)) return name
  }
  return ''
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
    if (text && !looksLikeSystemName(text)) return text.slice(0, 60)
    // 卡片类消息：优先取卡片标题，比「[订单卡片]」更有信息量。
    const cardTitle = m?.message?.dxCard?.item?.main?.exContent?.title
    if (cardTitle && !looksLikeSystemName(cardTitle)) return String(cardTitle).slice(0, 60)
    if (TYPE_LABEL[type]) return TYPE_LABEL[type]
  }
  return String(fallback || '').slice(0, 60)
}
