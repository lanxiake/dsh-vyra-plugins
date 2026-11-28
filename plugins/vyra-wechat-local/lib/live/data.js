// `lib/live/data.js` —— 微信 Live 的数据门面。
//
// 这一层只做三件事：**拼参数、调侧车、把消息归一**。三页统计（`stats.js`）与聊天页都吃它
// 归一后的形状，所以这里钉的是「侧车实际给什么」与「我们承诺什么」之间的那层转换：
//
//   - 侧车 `msg_dict` 的 `time` 是**渲染好的字符串**，`ts` 才是秒；
//   - `from_me` **只在侧车拿到 sender 时才出现**。缺席不等于「对方发的」——一条缺字段的
//     消息被当成对方说的，三页的「我发的 / 对方发的」就全错，所以认不出就抛，不猜；
//   - `type` 是**数字** local_type（`lt & 0xFFFFFFFF`），页面要的是 `text|image|…`；
//   - 侧车失败有两种形态：抛（`ERROR: <类型名>: …`），以及**返回**一个 JSON 失败信封
//     （`index.js` 的 `callJson` 就是这么接的）。两种在这里都翻成异常——返回 `[]` 就是
//     「失败伪装成空结果」。
import { SidecarError } from '../sidecar.js'
import { isErrorEnvelope } from './envelope.js'

/** 归档里消息的类型名（`stats.js` 的 `byType` 键）。 */
export const MESSAGE_TYPES = ['text', 'image', 'video', 'voice', 'file', 'link', 'system', 'other']

/**
 * 数字 local_type → 类型名。数字取**权威映射**，不凭印象：
 *
 *   1      → text    纯文本
 *   3      → image   图片（`wechat_core.describe_nontext` 的 `lt == 3`，`msg_dict` 的 `image_md5` 同判据）
 *   34     → voice   语音（`describe_nontext` 的 `lt == 34`）
 *   43     → video   视频（`describe_nontext` 的 `lt == 43`；`attach_video` 同判据）
 *   49     → link    公众号文章、文件、合并转发、引用、转账、红包…**整族都是 appmsg**
 *   10000  → system  撤回、入群、拍一拍…（`describe_nontext` 的 `lt == 10000`）
 *   10002  → system  系统提示（同上 `lt == 10002`）
 *   其余   → other   表情 47、位置 48、通话 50、名片 42、小程序…（`describe_nontext` 里都没归到前几族）
 *
 * **没有单独的一类对应 `file`**：文件消息是 `lt=49` + `<appmsg><type>6</type>`，而 `msg_dict`
 * 只交外层 `lt`，子类型不出门；要分出来得解析 XML，那是 Task 6 的事。类型名集合里留着 `file`
 * （`MESSAGE_TYPES` 来自 brief），但本版不会产出它。同理 `link` 是一族而不是「一条链接」。
 *
 * 上游 `_LINK_KINDS` 把 49 的子类型分成「链接/文件/聊天记录/小程序/视频号/引用/转账…」，
 * 这里**不搬那张表**：`type` 是给统计分桶与页面选渲染用的，子类型的差别留在 `text`（侧车已渲染的
 * `[图片 17KB]` / `[语音 3.2 秒]` 这类摘要）里给页面展示。
 *
 * @param {unknown} raw `msg_dict.type` 的值（侧车已做 `& 0xFFFFFFFF`）
 */
export function messageTypeOf(raw) {
  switch (typeof raw === 'number' && Number.isFinite(raw) ? raw : Number.NaN) {
    case 1:
      return 'text'
    case 3:
      return 'image'
    case 43:
      return 'video'
    case 34:
      return 'voice'
    case 49:
      return 'link'
    case 10000:
    case 10002:
      return 'system'
    default:
      return 'other'
  }
}

/** 群里拿不到说话人时侧车给的占位（`msg_dict` 的 `sender`）。 */
const UNKNOWN_SENDER = '(未知)'
/** 我发的消息在群里的显示名（`msg_dict` 把本人 wxid 映射成「我」）。 */
const ME_SENDER = '我'
const GROUP_SUFFIX = '@chatroom'

/**
 * 报错里把任意值描成一句短的（`JSON.stringify(NaN)` 是字符串 `"null"`，不能直接用）。
 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** 请求方的问题（缺参数、取值不认识）：`envelopeFromError` 会取 `err.code` 得到 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/** 每个请求都必须指名账号——见文件头「账号」。 */
function requireAccount(account) {
  if (typeof account !== 'string' || !account.trim()) {
    throw badArgs(
      `缺少账号：收到 ${describe(account)}`,
      '先选一个微信账号（多开时每个请求都要带 account），再重试。',
    )
  }
  return account
}

/**
 * 失败信封 → 异常。带上侧车的 `error_code` / `suggestion` / `stage`，
 * 这样 `envelopeFromError` 能原样还原出顶层信封，页面按码决策而不是读中文。
 */
function failureError(envelope, what) {
  const detail = typeof envelope.detail === 'string' && envelope.detail.trim()
    ? envelope.detail
    : `${what}失败（${envelope.error_code || '未知原因'}）`
  const err = new SidecarError(detail, { code: 'tool_error' })
  err.error_code = envelope.error_code || 'internal_error'
  if (envelope.suggestion !== undefined) err.suggestion = envelope.suggestion
  if (envelope.stage !== undefined) err.stage = envelope.stage
  return err
}

/**
 * 把 content blocks 拼成文本再 `JSON.parse`，**解析失败即抛**。
 *
 * 与 `index.js` 的 `callJson` 同构，区别只有一处：那里认不出 JSON 就回 `{ raw }`，
 * 而「不是 JSON」在这里一定是错误——侧车所有工具都回 `json.dumps(...)`，认不出说明
 * 拿到的是 `ERROR: …` 或半截输出。
 */
async function callJson(sidecar, tool, args) {
  const blocks = await sidecar.rawCall(tool, args)
  const text = (Array.isArray(blocks) ? blocks : [])
    .filter((block) => block && block.type === 'text')
    .map((block) => String(block.text ?? ''))
    .join('\n')
  if (!text.trim()) {
    throw new SidecarError(`侧车对 ${tool} 返回了空结果（没有文本块）`, { code: 'bad_response' })
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new SidecarError(`侧车对 ${tool} 返回的不是 JSON：${text.slice(0, 200)}`, { code: 'bad_response' })
  }
  // 工具**返回**失败信封（`_fail(...)`）时不抛，`callJson` 只把它 JSON.parse 回来。
  // 不在这里翻成异常的话，调用方会拿到 `{ok:false}` 当数据，再往下一步就变成空列表。
  if (isErrorEnvelope(parsed)) throw failureError(parsed, `${tool} `)
  return parsed
}

/**
 * 侧车在每个工具结果里挂的 `version_warning`（「这版微信没验过」）是元信息、不是数据：
 * 必须显式丢掉，否则会混进我们承诺的返回值形状。
 *
 * **数组原样返回**：`{ ...array }` 会把 `[...]` 摊成 `{0: …, 1: …}`，
 * 而 `list_sessions` 的返回值正是一个数组——摊平之后 `Array.isArray` 就假了。
 */
function withoutWarning(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { data: value, warning: null }
  }
  const { version_warning: warning = null, ...data } = value
  return { data, warning }
}

/**
 * 一条消息的 unix 秒。只接受 number（秒），且 `[0, 1e12)`：
 * 字符串、毫秒时间戳、负数都**当场炸**——`Number(null)` 是 0（1970-01-01），
 * 宽容一把就是把坏数据悄悄算进某一年的桶里（与 `stats.js` 同一条口径）。
 */
function seconds(ts, localId) {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0 || ts >= 1e12) {
    throw new TypeError(
      `消息时间戳必须是有限的 unix 秒（>= 0 且 < 1e12），local_id=${describe(localId)} 收到 ${describe(ts)}`,
    )
  }
  return ts
}

/**
 * 这条消息是谁发的——**必须是明确的 `true` / `false`**。
 *
 * 侧车只在能解析出 sender 时才写 `from_me`（`msg_dict`：`if sender is not None`），
 * 而「字段缺席」与「对方发的」在布尔上长得一样。把它默认成 `false`，三页统计的
 * 我 / 对方拆分就会悄悄全反（一条我发的消息被记到对方头上），**而且没有任何报错**。
 * 所以两种来路只认确定的：显式的 `from_me`，或 `sender === '我'`；两样都没有就抛。
 */
function senderOf(raw) {
  if (typeof raw.from_me === 'boolean') return { fromMe: raw.from_me, sender: raw.sender }
  if (typeof raw.sender === 'string') {
    if (raw.sender === ME_SENDER) return { fromMe: true, sender: raw.sender }
    if (raw.sender && raw.sender !== UNKNOWN_SENDER) return { fromMe: false, sender: raw.sender }
  }
  throw new Error(
    `无法判断这条消息是谁发的（from_me 缺席，sender=${describe(raw.sender)}），`
    + `拒绝猜成「对方的」（talker=${describe(raw.talker)} local_id=${describe(raw.local_id)}）`,
  )
}

/**
 * 侧车的展示名 → 归一后的 `sender`。
 *
 * 群里 `sender` 就是说话人的名字（说话人排行靠它），但两样东西**不是人**：
 * `「我」`（本人）与 `「(未知)」`（侧车拿不到 speaker 时的占位）。原样传下去的话，
 * 联系人排行里会出现一个叫「(未知)」的人。我发的保留「我」（页面要显示，且统计只按 fromMe 归属）；
 * 单聊里对方就是会话本身，`sender` 一律置空（`stats.js` 的单聊归属本来就用 `talker`）。
 */
function senderName(talker, sender, fromMe) {
  const text = typeof sender === 'string' ? sender.trim() : ''
  if (!text || text === UNKNOWN_SENDER) return ''
  if (!talker.endsWith(GROUP_SUFFIX)) return fromMe ? ME_SENDER : ''
  return text
}

/** 可选的字符串字段：缺就给 `null`（页面据此显示占位）。 */
function optionalText(value) {
  return typeof value === 'string' && value ? value : null
}

/**
 * 侧车 `msg_dict`（+ 外层 `talker`）→ `stats.js` 认的消息形状。
 *
 * 多带几个页面要用的只读字段（`text` / `truncated` / `textLen` / `imageMd5` …）：
 * 统计只读它认识的那几个键，多出来的不会影响任何数字。
 */
export function normalizeMessage(raw, fallbackTalker) {
  if (!raw || typeof raw !== 'object') {
    throw new TypeError(`消息不是对象：${describe(raw)}`)
  }
  const talker = typeof raw.talker === 'string' && raw.talker ? raw.talker : fallbackTalker
  if (typeof talker !== 'string' || !talker) {
    throw new TypeError(`消息缺少 talker：${describe(raw)}`)
  }
  if (typeof raw.local_id !== 'number' || !Number.isInteger(raw.local_id)) {
    throw new TypeError(`消息缺少 local_id：talker=${talker} 收到 ${describe(raw.local_id)}`)
  }
  const { fromMe } = senderOf(raw)

  // 长消息：侧车把 `text` 截到 400 字、`text_len` 声称全文多长、`text_more` 后面最多再 3600 字。
  // 拿前 400 字当全文，正是「看不到就编」的同一个坑，所以这里把能给的后半截接上，
  // 并把「手上这段有多长」与「侧车声称全文多长」分开交出去，让页面自己决定怎么提示。
  const text = typeof raw.text === 'string' ? raw.text : ''
  const fullLength = Number.isSafeInteger(raw.text_len) && raw.text_len > text.length ? raw.text_len : 0
  const more = fullLength && typeof raw.text_more === 'string' ? raw.text_more : ''

  return {
    talker,
    localId: raw.local_id,
    time: seconds(raw.ts, raw.local_id),
    fromMe,
    type: messageTypeOf(raw.type),
    sender: senderName(talker, raw.sender, fromMe),
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    // —— 以下只给页面用，统计不读 ——
    // `text` 是**手上能拿到的全部正文**：前段 + `text_more`（如果侧车给了）。
    text: text + more,
    // `truncated` = 侧车确实截了**且**补了后段（`text_len` 比前段长 + 有 `text_more`）。
    // 只截不给后段的情况这边没法验证（见 `fullLength`），所以不声称残缺：
    // 页面宁可不说，也不能对用户的消息说错话。
    truncated: fullLength > 0 && more.length > 0,
    // `textLen` = 这段正文的**实际长度**（不是侧车原话里的 `text_len`：那个对 u32 超长消息会
    // 回绕，可能比前段还小）。
    textLen: (text + more).length,
    // 侧车声称的**全文**长度（只在比前段大时才可信，否则 `null`）。
    // 页面用 `fullLength - textLen` 说「还有多少字没读到」；没有它就不提——不猜。
    fullLength: fullLength || null,
    imageMd5: optionalText(raw.image_md5),
    imageName: optionalText(raw.image_name),
    videoMd5: optionalText(raw.video_md5),
    videoLen: Number.isSafeInteger(raw.video_len) && raw.video_len > 0 ? raw.video_len : 0,
    atMe: raw.at_me === true,
    agentSent: raw.agent_sent === true,
  }
}

/**
 * 会话列表的一行（`list_sessions` 的数组元素）。未读数一律是数字，页面不会算出 NaN。
 *
 * `name` **可能就是一个 wxid**：侧车拿不到备注/昵称时给空串，这里回落成 `talker`。
 * 回落成 talker 而不是「未命名」，是因为 talker 至少是唯一且真实存在的标识；
 * 页面若想区分「真有名字」与「只有 id」，比对 `name === talker` 即可（`chat` 页就是这么做的）。
 */
function normalizeSession(entry) {
  const talker = typeof entry?.talker === 'string' ? entry.talker : ''
  if (!talker) throw new TypeError(`会话缺少 talker：${describe(entry)}`)
  return {
    talker,
    name: typeof entry.name === 'string' && entry.name ? entry.name : talker,
    last: typeof entry.last === 'string' ? entry.last : '',
    unread: Number.isFinite(entry.unread) && entry.unread > 0 ? Math.floor(entry.unread) : 0,
    ts: Number.isFinite(entry.ts) && entry.ts > 0 ? entry.ts : 0,
  }
}

/** 侧车 `tool_sessions` 的返回值：可能裸数组，也可能包在 `{ sessions: [...] }` 里。 */
function sessionList(raw, what) {
  if (Array.isArray(raw)) return raw.map((entry) => normalizeSession(entry))
  if (raw && typeof raw === 'object' && Array.isArray(raw.sessions)) {
    return raw.sessions.map((entry) => normalizeSession(entry))
  }
  throw new TypeError(`${what}里没有会话数组：收到 ${describe(raw)}`)
}

/** 分页参数：`undefined` 表示「用侧车缺省」；给了就必须是正整数。 */
function optionalPositive(name, value) {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || value <= 0) {
    throw badArgs(`${name} 必须是正整数：${describe(value)}`, '不传就用缺省值。')
  }
  return value
}

/** 非负整数参数（时间窗、偏移）：`undefined` / `0` 都表示「不设」这一档。 */
function optionalCount(name, value) {
  if (value === undefined) return 0
  if (!Number.isInteger(value) || value < 0) {
    throw badArgs(`${name} 必须是非负整数：${describe(value)}`, '不传就用缺省值。')
  }
  return value
}

/**
 * @param {object} options
 * @param {{ rawCall: (tool: string, args?: object) => Promise<unknown> }} options.sidecar
 * @param {object} [options.cache] 按账号的磁盘缓存（本任务不缓存消息体，留给 Task 6）
 * @param {(line: string) => void} [options.log]
 */
export function createData({ sidecar, cache, log } = {}) {
  if (!sidecar || typeof sidecar.rawCall !== 'function') {
    throw new TypeError('createData 需要 sidecar（含 rawCall）')
  }
  const say = typeof log === 'function' ? log : () => {}
  /** 在途请求：`op + account + 参数` → Promise。失败不进表（见 `once`）。 */
  const inflight = new Map()

  /**
   * 完全相同的在途请求共用一个 Promise；结束（含失败）即清键，下一次重新打侧车。
   *
   * 用 `then(settle, settle)` 而**不是** `finally`：`finally` 会把 rejection 再穿一遍，
   * 这里只关心清键，成功与失败都清。也**不要**再补一个 `.catch(() => {})`——
   * 每个调用方都在 `await` 这个 Promise，它会自己接住失败；再兜一层反而把
   * 「谁接住了失败」藏起来。
   */
  function once(op, account, args, run) {
    const key = `${op}\u0000${account}\u0000${JSON.stringify(args)}`
    const running = inflight.get(key)
    if (running) return { pending: running, owner: false }
    const pending = Promise.resolve().then(run)
    inflight.set(key, pending)
    const settle = () => {
      if (inflight.get(key) === pending) inflight.delete(key)
    }
    pending.then(settle, settle)
    return { pending, owner: true }
  }

  /**
   * 调一次侧车并解包：带账号、丢弃 `version_warning`、失败抛出。
   *
   * 返回值里的 `owner` 标明这次是不是**自己**打的侧车（`false` = 与另一个在途请求共用结果）。
   * 目前所有 op 的**归一都与调用方参数无关**（会话行的 `talker` 由侧车自己带回来），所以没有
   * 调用方用到它；留着是为了将来要按调用方参数加工时有话可依。
   */
  async function call(op, account, tool, args, context) {
    const { pending, owner } = once(op, account, args, async () => {
      try {
        const { data, warning } = withoutWarning(
          await callJson(sidecar, tool, { ...args, account }),
        )
        if (warning) say(`${op}: 侧车告警：${String(warning)}`)
        return data
      } catch (err) {
        // 侧车错误原样上抛，只补一句「是哪一步」——否则页面只看到一句 `ERROR: EnvError: …`，
        // 不知道是哪次调用。**码不动**：`envelopeFromError` 现在按 `err.code` 优先还原，
        // 改 message 不会把 `not_running` / `timeout` 这类码弄丢。
        if (err instanceof SidecarError) {
          err.message = `${err.message}（${context}）`
          throw err
        }
        // 不是侧车的错：多半是**我们**解析出的形状不对（比如某条消息没有 ts），
        // 也要说清是哪一步，别让页面去猜。
        throw new Error(`${context}失败：${String(err?.message ?? err)}`, { cause: err })
      }
    })
    return { data: await pending, owner }
  }

  /**
   * 会话列表（`list_sessions`）。
   * @param {string} account
   * @returns {Promise<Array<{talker: string, name: string, last: string, unread: number, ts: number}>>}
   */
  async function sessions(account) {
    const who = requireAccount(account)
    const { data } = await call('sessions.list', who, 'list_sessions', {}, '读取会话列表')
    return sessionList(data, '会话列表')
  }

  /**
   * 一页历史（时间正序）。
   *
   * 翻更早的一页传上一页的 `cursor`（= 本页最老一条的 ts）。侧车会把页补到**边界那一秒**的
   * 整秒，所以一页可能比 `limit` 多几条——这是故意的（不丢同秒消息），别按条数去截。
   *
   * @param {string} account
   * @param {string} talker 会话 id（wxid / 群号 / filehelper）。页面拿的是 `list_sessions` 的
   *   `talker`，不用显示名：那会让侧车再做一次模糊解析，重名时可能解析到别人。
   * @param {{ beforeTs?: number, limit?: number }} [options]
   * @returns {Promise<{talker: string, name: string, count: number,
   *   messages: Array<object>, cursor: number|null, hasMore: boolean}>}
   */
  async function history(account, talker, { beforeTs, limit } = {}) {
    const who = requireAccount(account)
    if (typeof talker !== 'string' || !talker) {
      throw badArgs(`缺少会话：收到 ${describe(talker)}`, '先从左边的会话列表里选一个会话。')
    }
    const args = { talker }
    const before = optionalCount('beforeTs', beforeTs)
    const size = optionalPositive('limit', limit)
    if (before > 0) args.before_ts = before
    if (size !== undefined) args.limit = size

    const { data: raw } = await call('history.read', who, 'read_history', args, `读取「${talker}」的历史`)
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.messages)) {
      throw new TypeError(`历史不是 { messages: [] }：${describe(raw)}`)
    }
    const messages = raw.messages.map((message) => normalizeMessage(message, talker))
    return {
      talker: typeof raw.talker === 'string' && raw.talker ? raw.talker : talker,
      name: typeof raw.name === 'string' && raw.name ? raw.name : talker,
      // `count` 用**归一后的条数**：侧车那个数与 `messages.length` 恒等，但归一后是我们说了算。
      count: messages.length,
      messages,
      // 空会话时侧车不给 `cursor` / `has_more`：没有更早一页，`cursor` 就是 `null`。
      cursor: Number.isFinite(raw.cursor) ? raw.cursor : null,
      hasMore: raw.has_more === true,
    }
  }

  /**
   * 检索（`search_messages`）。`query` 留空 = 匹配范围内全部消息。
   *
   * `truncated` 是**如实上报**的：「被扫描上限截断」与「这段真没有」在 0 命中时长得一样，
   * 页面必须能把两者分开说。
   *
   * @param {string} account
   * @param {string} query
   * @param {{ talker?: string, since?: number, until?: number, limit?: number, offset?: number }} [opts]
   * @returns {Promise<{keyword: string, count: number, offset: number, limit: number,
   *   scannedPerTalker: number|null, truncated: boolean, messages: Array<object>}>}
   */
  async function search(account, query, opts = {}) {
    const who = requireAccount(account)
    if (typeof query !== 'string') {
      throw badArgs(`关键词必须是字符串：${describe(query)}`, '留空表示匹配范围内全部消息。')
    }
    const { talker, since, until, limit, offset } = opts ?? {}
    if (talker !== undefined && talker !== '' && typeof talker !== 'string') {
      throw badArgs(`talker 必须是会话 id：${describe(talker)}`, '不限定会话就别传 talker。')
    }
    const args = { keyword: query, limit: optionalPositive('limit', limit) ?? 50, offset: optionalCount('offset', offset) }
    if (talker) args.talker = talker
    const from = optionalCount('since', since)
    const to = optionalCount('until', until)
    if (from > 0) args.since = from
    if (to > 0) args.until = to

    const { data: raw } = await call('search', who, 'search_messages', args, '检索消息')
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.messages)) {
      throw new TypeError(`检索结果不是 { messages: [] }：${describe(raw)}`)
    }
    return {
      keyword: typeof raw.keyword === 'string' ? raw.keyword : query,
      count: Number.isFinite(raw.count) ? raw.count : raw.messages.length,
      offset: Number.isFinite(raw.offset) ? raw.offset : args.offset,
      limit: Number.isFinite(raw.limit) ? raw.limit : args.limit,
      scannedPerTalker: Number.isFinite(raw.scanned_per_talker) ? raw.scanned_per_talker : null,
      truncated: raw.truncated === true,
      // 不限会话时 `talker` 由每条消息自己带；`read_history` 那种外层 `talker` 这里没有。
      messages: raw.messages.map((message) => normalizeMessage(message, talker || message?.talker)),
    }
  }

  /**
   * 未读会话（`list_unread`）。返回与会话列表同一个行形状（`ts` 为 0：侧车不给）。
   *
   * 侧车读不了 `session.db` 时**不抛**，而是回 `{count: 0, sessions: [], error: …}`——
   * 那是「失败伪装成空结果」的教科书形态，这里必须翻成异常。
   *
   * @param {string} account
   * @returns {Promise<Array<{talker: string, name: string, last: string, unread: number, ts: number}>>}
   */
  async function unread(account) {
    const who = requireAccount(account)
    const { data: raw } = await call('unread.list', who, 'list_unread', {}, '读取未读会话')
    if (raw && typeof raw === 'object' && typeof raw.error === 'string' && raw.error) {
      throw new SidecarError(`未读会话读取失败：${raw.error}`, { code: 'tool_error' })
    }
    return sessionList(raw, '未读会话')
  }

  return { sessions, history, search, unread, cache: cache ?? null }
}
