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
import { rm, stat as statFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  VOICE_GONE_TEXT,
  VOICE_MODEL_ACTIONS,
  buildSearchArgs,
  buildSendArgs,
  classifyTranscribe,
  sendOutcome,
  sidecarConfirmedPreview,
  voiceModelState,
} from './chat-ops.js'
import { isErrorEnvelope } from './envelope.js'
import { contactsFromCache, contactsView } from './contacts.js'
import { CACHE_EXTS, cacheKeyOf, insideMediaRoot, insideMediaRootReal, mediaRoot, talkerDir } from './media.js'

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

/**
 * 通讯录缓存的文件名（`<缓存根>/<账号>/contacts.json`）。
 *
 * 通讯录是**读起来最贵的一次**：侧车要开 contact.db、逐行分类、再给这一页的每个群数人头。
 * 所以按账号落一份，页面打开先给缓存、后台再刷新。结构版本走 `cache.js` 的
 * `CACHE_SCHEMA_VERSION`：`contactsView` 的输出形状变了，就加那里的版本号。
 */
const CONTACTS_CACHE_NAME = 'contacts'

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
 *
 * `allowEnvelope`：**唯一**的例外，只给 `wechat_voice_model` 用。那个工具把「模型没就绪」
 * 与「正在下载」都写成 `ok:false`（见 `vendor/wechat/vyra_voice.py`）——它是**状态**不是失败。
 * 其余所有工具**必须**保持「失败信封即抛」，否则页面会拿到 `{ok:false}` 当数据。
 * 例外开在参数上、不是开在全局，就是为了让「谁开了例外」在调用点一眼可见。
 */
async function callJson(sidecar, tool, args, { allowEnvelope = false } = {}) {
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
  // 工具**返回**失败信封（`_fail(...)`）时必须在翻转成异常，调用方否则会拿到 `{ok:false}`
  // 当数据，再往下一步就变成空列表。例外见 `allowEnvelope`。
  if (!allowEnvelope && isErrorEnvelope(parsed)) throw failureError(parsed, `${tool} `)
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
    // 说话人的**真实 wxid**（侧车 `msg_dict` 的 `sender_id`）。页面拿它取头像——
    // 展示名查不到头像（`avatar?talker=钟钟钟欧尼` 只会 404），wxid 才行。
    // 单聊不填（对方就是 `talker`，页面直接用会话自己的头像）。
    senderId: fromMe ? '' : String(raw.sender_id ?? '').trim(),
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
 * 媒体索引能认的两种 `kind`（不传 = 两种都要）。**这是页面能看到的唯一一份**，
 * `data.js` 与侧车 `vyra_live._parse_kinds` 同一口径。刻意不搬 `media.js` 的
 * `MEDIA_KINDS`：那个是媒体**路由**的白名单，两处一起改才是对的，但它们的含义不同
 * （那边是「请求哪一种字节」，这边是「列出哪一类」）。
 */
const MEDIA_INDEX_KINDS = ['image', 'video']

/** 删缓存时要试的后缀：与 `media.js` 的 `CACHE_EXTS` **是同一个数组**（那里导出）。 */
const MEDIA_CACHE_EXTS = CACHE_EXTS

/** 侧车 `scanned` 里的计数：只认非负整数，其余（缺席 / 坏值）一律 0。 */
function countOf(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

/**
 * 转写 / 发送这两条路上**已经判定过的**失败 → 异常，码原样挂上去。
 *
 * 为什么不用 `failureError`：那个是给侧车**原封不动**的失败信封用的（`data` 里 `ok:false`），
 * 而这里是我们已经把结局分好类了（「音频不在本机」/「模型没就绪」/「发送没确认」），
 * 码与建议都已知。`envelopeFromError` 优先认挂上来的 `error_code`（见 `envelope.js` 的
 * `envelopeFromCode`），所以页面拿到的仍是侧车那个真实的码。
 */
function sidecarFailure(detail, { code, suggestion, stage } = {}) {
  const err = new SidecarError(detail, { code: code || 'tool_error' })
  err.error_code = code || 'internal_error'
  if (suggestion) err.suggestion = suggestion
  if (stage) err.stage = stage
  return err
}

/**
 * `transcribe_voice` 的参数。`local_id` 必须是非负整数、`ts` 必须是合法的 unix 秒：
 * 一条语音的 `local_id` **跨时间分片会撞号**，少了 `ts` 就可能转写到另一条上去。
 */
function voiceArgs(input) {
  const talker = requireTalkerArg(input?.talker)
  const localId = input?.localId
  if (!Number.isInteger(localId) || localId < 0) {
    throw badArgs(`缺少消息 localId：收到 ${describe(localId)}`, '从消息流里点那条语音的「转文字」。')
  }
  let ts
  try {
    ts = seconds(input?.ts, localId)
  } catch (err) {
    // `seconds()` 抛的是裸 `TypeError`（没有 `code`），门面会把它兜成 `internal_error`——
    // 那是「插件坏了」的说法，而这里明明是**调用方传错了**。改判 `bad_args`，用户才看到
    // 「参数不对」和一句怎么改，而不是被指去反馈一个不存在的 bug。
    throw badArgs(err.message, '从消息流里点那条语音的「转文字」；消息自带 ts，别自己拼。')
  }
  return { talker, local_id: localId, ts }
}

/** 与 `history` 的那句同义：`data.js` 的 `requireAccount` 管账号，这个管会话。 */
function requireTalkerArg(talker) {
  if (typeof talker !== 'string' || !talker) {
    throw badArgs(`缺少会话：收到 ${describe(talker)}`, '先从左边的会话列表里选一个会话。')
  }
  return talker
}

/**
 * @param {object} options
 * @param {{ rawCall: (tool: string, args?: object) => Promise<unknown> }} options.sidecar
 * @param {object} [options.cache] 按账号的磁盘缓存（本任务不缓存消息体，留给 Task 6）
 * @param {string} [options.mediaDir] 媒体缓存根（**只给测试**）：缺省每次现拼
 *   `<live-cache>/<账号>/media`；给一个固定根之后所有账号共用它（测试里是一个临时目录）。
 *   与 `createMedia({ cache: { root } })` 的注入点是**同一个含义**（都是媒体根，不再往里
 *   拼 `media` 那一层），所以「用 A 落盘、用 B 删除」的端到端用例才证得了生产路径。
 * @param {(line: string) => void} [options.log]
 */
export function createData({ sidecar, cache, mediaDir, log } = {}) {
  if (!sidecar || typeof sidecar.rawCall !== 'function') {
    throw new TypeError('createData 需要 sidecar（含 rawCall）')
  }
  const say = typeof log === 'function' ? log : () => {}
  /** 测试给的媒体缓存根（见 `mediaDir`）；生产里是 `null`，每删一次现拼。 */
  const fixedMediaDir = typeof mediaDir === 'string' && mediaDir ? mediaDir : null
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
  async function call(op, account, tool, args, context, { allowEnvelope = false } = {}) {
    const { pending, owner } = once(op, account, args, async () => {
      try {
        const { data, warning } = withoutWarning(
          await callJson(sidecar, tool, { ...args, account }, { allowEnvelope }),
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
   * 参数拼装交给 `chat-ops.js` 的 `buildSearchArgs`（纯函数、可测）：`talker` 没给就不出现、
   * `offset` / `limit` 有缺省。这样聊天页的「会话内 / 全部会话」两种检索走的是同一份规则。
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
    const shaped = buildSearchArgs(query, opts ?? {})
    // `talker` 单独取出来还原：`call()` 已经统一补 `account`，这里只把会话放回去。
    const { talker, ...args } = shaped
    if (talker) args.talker = talker

    const { data: raw } = await call('search', who, 'search_messages', args, '检索消息')
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.messages)) {
      throw new TypeError(`检索结果不是 { messages: [] }：${describe(raw)}`)
    }
    return {
      keyword: typeof raw.keyword === 'string' ? raw.keyword : args.keyword,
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
   * 转写一条语音（`transcribe_voice`）→ `{ text, empty }`。
   *
   * 失败的码**原样上抛、一个不吞**（`voice_unavailable` / `asr_unavailable` / `asr_failed`）：
   *   - `voice_unavailable`：音频已经被微信清掉，**永久缺失**。页面按码显示
   *     「这段语音的音频已经不在本机了」，不是一句「出错了」；
   *   - `asr_unavailable`：模型/依赖没就绪。也抛（码保留），页面拿码去走「下载模型」；
   *   - `asr_failed` 等：照实抛。
   *
   * 为什么「模型没听出字」回 `{ text: '', empty: true }` 而不是抛：那不是失败，是这条语音
   * 里确实没听出可用的字（静音、纯噪声）。但它也**不是**一条内容——`empty` 让页面能说
   * 「没听出字」，而不是显示一个空气泡。
   *
   * @param {string} account
   * @param {{ talker: string, localId: number, ts?: number }} input
   * @returns {Promise<{text: string, empty: boolean}>}
   */
  async function transcribe(account, input) {
    const who = requireAccount(account)
    const args = voiceArgs(input)
    let raw
    try {
      ({ data: raw } = await call('transcribe.voice', who, 'transcribe_voice', args, '转写语音'))
    } catch (err) {
      // `callJson` 已经把失败信封翻成了带真实 `error_code` 的异常——**原样上抛**。
      // 不要再包一层：码要留给页面（`voice_unavailable` 与 `asr_unavailable` 的处置完全不同）。
      throw err
    }
    const outcome = classifyTranscribe(raw)
    if (outcome.kind === 'text') return { text: outcome.text, empty: false }
    if (outcome.kind === 'empty') return { text: '', empty: true }
    // 侧车回了 `ok:true` 但被判成失败（理论上不会发生）：从这里补一个真异常，
    // 别让一条「没有文字」的回复悄悄变成页面上的一行空白。
    if (outcome.kind === 'gone') throw sidecarFailure(VOICE_GONE_TEXT, { code: 'voice_unavailable' })
    if (outcome.kind === 'not_ready') {
      throw sidecarFailure(outcome.detail, { code: 'asr_unavailable', suggestion: outcome.suggestion })
    }
    throw sidecarFailure(outcome.detail, { code: outcome.code, suggestion: outcome.suggestion })
  }

  /**
   * 语音模型状态 / 下载（`wechat_voice_model`）→ 侧车原样载荷（丢掉 `version_warning`），
   * 外加一份页面直接可用的 `display`（`chat-ops.js` 的 `voiceModelState` 口径）。
   *
   * `download` 在侧车是**后台线程**，立刻返回；页面轮询 `status` 看 `download.running` /
   * `done` / `error`（下载线程的错误只出现在 `download.error` 里，抛不出来）。
   *
   * **为什么不抛**：`wechat_voice_model` 回 `{ok:false}` 的两种情况
   * （`status: 'downloading'`、以及「模型没就绪」本身）都是**状态**，不是失败——
   * 把它们抛成异常，页面就只能显示「出错了」，而真相是「正在下载 / 还没下载」。
   * 真正的失败（侧车起不来、回了 `bad_args`）仍然由 `callJson` / `call` 抛出来。
   *
   * @param {string} account
   * @param {{ action?: 'status' | 'download' }} [input]
   */
  async function voiceModel(account, input = {}) {
    const who = requireAccount(account)
    const action = input?.action ?? 'status'
    if (!VOICE_MODEL_ACTIONS.includes(action)) {
      throw badArgs(
        `action 只能是 ${VOICE_MODEL_ACTIONS.join(' / ')}：${describe(action)}`,
        '查状态用 status，开始下载用 download。',
      )
    }
    const { data } = await call(
      `voice.model.${action}`,
      who,
      'wechat_voice_model',
      { action },
      '查询语音模型',
      { allowEnvelope: true },
    )
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new TypeError(`语音模型状态不是对象：${describe(data)}`)
    }
    return { ...data, display: voiceModelState(data) }
  }

  /**
   * 发送的**第一步**：预览。`dry_run: true` —— 侧车会摆好窗口、校验目标会话，
   * 但**一个字都不发**。
   *
   * **失败照样抛**（与整个门面同一条规矩）：`ok:false` 的预览会由 `callJson` 变成带码的异常，
   * 页面把它显示在确认按钮旁边——「这次发不出去，原因是这样」。刻意**不**把失败包成
   * `{ ok: false }` 数据：那正是设计文档 §8 禁止的「失败伪装成结果」，而且会让页面多写一条
   * 「有的失败抛、有的失败回数据」的分支。
   *
   * **回执必须真的是一次预览**（见 `assertPreviewed`）：光有 `ok:true` 不够。侧车 `tool_send`
   * 无论预览还是真发都会回 `ok:true`，唯一的区别是回执里的 `dry_run`。要是某次调用
   * 实际发出去、回执却是 `dry_run:false`，页面会照着「预览（还没发出去）」把它画出来——
   * 那正是两步设计要防的那种骗人。所以这里要求回执里**明确写着** `dry_run: true`，
   * 拿不到就当失败抛（`bad_response`），页面绝不显示一个没被确认过的「预览」。
   *
   * @param {string} account
   * @param {{ talker: string, text: string }} input
   * @returns {Promise<{ok: true, confirmed: false, result: object, outcome: object}>}
   */
  async function sendPreview(account, input) {
    const who = requireAccount(account)
    const args = buildSendArgs(input, false)
    // **不要再 spread account**：`call()` 已经统一补上，重复一次键值相同，但请求参数里出现
    // 两个来源的 account 是将来出错的伏笔。
    const { data } = await call('send.preview', who, 'send_text', args, '预览发送')
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new TypeError(`发送预览不是对象：${describe(data)}`)
    }
    const outcome = sendOutcome(data, false)
    // 预览拿不到明确的 `ok:true`：侧车没给 `ok`，或给了个怪值。这不是「预览通过」。
    if (!outcome.ok) {
      throw sidecarFailure(outcome.error.detail, {
        code: outcome.error.code,
        suggestion: outcome.error.suggestion,
        stage: outcome.error.stage,
      })
    }
    assertPreviewed(data)
    return { ok: true, confirmed: false, result: data, outcome }
  }

  /**
   * 回执里的 `dry_run` 必须是 `true`——**只有**它能把「这次没发」与「这次发了」分开。
   *
   * 侧车 `tool_send` 的回包里有这个字段（`vendor/wechat/app.py`：`out["dry_run"] = dry`），
   * 所以我们按「没给就是没确认」处理：缺失、`false`、`'true'` 这种字符串，一律拒绝。
   * 这不是苛刻，是方向——**把一次真发当成预览报给用户，比报错糟得多**。
   */
  function assertPreviewed(data) {
    if (sidecarConfirmedPreview(data)) return
    const got = describe(data.dry_run)
    const err = sidecarFailure(
      `侧车没有确认这次是预览（回执里的 dry_run 是 ${got}，不是 true）：` +
        '这条消息可能已经发出去了——请先去微信里确认，再决定要不要重发。',
      { code: 'bad_response', suggestion: '别重发：先去微信里看一眼对方有没有收到，再点「预览」重新来一次。' },
    )
    err.result = data
    throw err
  }

  /**
   * 发送的**第二步**：真发。`dry_run: false` —— **以本人身份发出去，不可撤回**，
   * 而且那几秒会抢前台（侧车自带「用户空闲才发」的闸；等不到回 `user_busy`，一个字都没发）。
   *
   * 侧车说没发出去（`user_busy` / `target_unconfirmed` / `send_not_confirmed` …）时**抛**，
   * 码与建议原样带上来。`send_not_confirmed`（回车按了、库里没看到）**可能已经发出去了**：
   * 侧车的原话与结构化结果一并挂在异常上（`err.result` / `err.outcome`），页面据此说
   * 「先别重发」——只给一句报错不够。
   *
   * @param {string} account
   * @param {{ talker: string, text: string }} input
   * @returns {Promise<{ok: true, confirmed: true, result: object, outcome: object}>}
   */
  async function sendConfirm(account, input) {
    const who = requireAccount(account)
    const args = buildSendArgs(input, true)
    let data
    try {
      ({ data } = await call('send.confirm', who, 'send_text', args, '发送消息'))
    } catch (err) {
      // 侧车**返回**了 `ok:false` 时，`callJson` 已经把它翻成带真实 `error_code` 的异常——
      // 那条路比走后文的 `sendOutcome` 更早，所以结论要在这里补上去。
      //
      // `send_not_confirmed`（回车按了、库里没看到）**可能已经发出去了**：把它与侧车原话
      // 一并挂到异常上，页面才能说「先别重发」。只给一句报错不够。
      if (err && typeof err === 'object') {
        err.result = { ok: false, error_code: err.error_code, detail: err.message, dry_run: false }
        if (err.error_code === 'send_not_confirmed') {
          err.outcome = { ok: false, confirmed: true, error: { code: err.error_code, detail: err.message } }
        }
      }
      throw err
    }
    const outcome = sendOutcome(data, true)
    if (!outcome.ok) {
      // 走到这里说明侧车「没有明确的 ok:true」（缺字段或怪值）——同样不能说「已发送」。
      const err = sidecarFailure(outcome.error.detail, {
        code: outcome.error.code,
        suggestion: outcome.error.suggestion,
        stage: outcome.error.stage,
      })
      err.outcome = outcome
      err.result = data
      throw err
    }
    return { ok: true, confirmed: true, result: data, outcome }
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

  /**
   * 媒体索引（`live_media_index`）——资源浏览页的数据源：**本机真的有的**图片与视频，
   * 时间倒序。
   *
   * 参数照侧车的口径传：`kind`（`image` / `video` / 不给 = 两种）、`since` / `until`
   * （Unix 秒，**闭区间**，页面用 `time-range.js` 算）、`limit` / `offset`、`talker`。
   *
   * 这里**不归一**每一条的形状（那条链子 `{talker, localId, time, kind, md5, file, size, name}`
   * 直接来自 `vendor/wechat/vyra_live.py` 的 `_resolve_media`，是页面要的那一份），
   * 只做三件页面必须相信的事：
   *
   *   1. **`total` 可能是 `null`**（窗口外的会话没算进来 / 有表读失败）。这里既**不补成 0**、
   *      也**不补成一个估算值**——页面按 `total === null || truncated` 说「还有更多」，
   *      一个假的数字会让那句提示永远不出现；
   *   2. `scanned.skipped` 是「扫到了消息、但本机没有这份文件」——它就是用户最常见的误会
   *      （「我明明发过这张图」）的答案，原样带出去；
   *   3. 形状不认识（没有 `items` 数组）→ 抛。`ok:true` 却没有列表不是「0 张媒体」。
   *
   * @param {string} account
   * @param {{ kind?: 'image'|'video', since?: number, until?: number,
   *   limit?: number, offset?: number, talker?: string }} [input]
   * @returns {Promise<{items: Array<object>, total: number|null, totalExact: boolean,
   *   offset: number, limit: number, truncated: boolean, truncatedTalkers: string[],
   *   rescan: boolean, scanned: object}>}
   */
  async function mediaIndex(account, input = {}) {
    const who = requireAccount(account)
    const source = input && typeof input === 'object' ? input : {}
    const args = {}
    if (source.kind !== undefined && source.kind !== null && source.kind !== '') {
      if (!MEDIA_INDEX_KINDS.includes(source.kind)) {
        throw badArgs(
          `kind 只能是 ${MEDIA_INDEX_KINDS.join(' / ')}（或不传 = 两种都要）：${describe(source.kind)}`,
          '页面上的「图片 / 视频 / 全部」三档里选一个。',
        )
      }
      args.kind = source.kind
    }
    // 时间窗是 Unix 秒、**闭区间**；0 与缺省同义（侧车那边 `_int_arg` 也是这么认的）。
    for (const [name, value] of [['since', source.since], ['until', source.until]]) {
      if (value === undefined || value === null) continue
      if (!Number.isSafeInteger(value) || value < 0) {
        throw badArgs(`${name} 必须是整数 Unix 秒：${describe(value)}`, '用 lib/live/time-range.js 算出来的 start / end。')
      }
      if (value > 0) args[name] = value
    }
    const limit = optionalPositive('limit', source.limit)
    if (limit !== undefined) args.limit = limit
    const offset = optionalCount('offset', source.offset)
    if (offset > 0) args.offset = offset
    if (typeof source.talker === 'string' && source.talker) args.talker = source.talker

    // 在途去重带上全部参数：两个不同的时间范围**不能**共用一次扫描的结果。
    const { data: raw } = await call('media.index', who, 'live_media_index', args, '读取媒体索引')
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
      throw new TypeError(`媒体索引不是 { items: [] }：${describe(raw)}`)
    }
    const truncatedTalkers = Array.isArray(raw.truncatedTalkers)
      ? raw.truncatedTalkers.filter((talker) => typeof talker === 'string' && talker)
      : []
    // `total` 只有**确实完整**时才是数字。侧车已经按这个口径给，这里再按 `totalExact` /
    // `truncated` 复核一次：任何一个「不全」的信号在，就不许漏出一个数字。
    const exact = raw.totalExact === true && raw.truncated !== true && truncatedTalkers.length === 0
    const total = exact && Number.isSafeInteger(raw.total) && raw.total >= 0 ? raw.total : null
    const scanned = raw.scanned && typeof raw.scanned === 'object' ? raw.scanned : {}
    return {
      items: raw.items.filter((item) => item && typeof item === 'object'),
      total,
      totalExact: exact,
      offset: Number.isSafeInteger(raw.offset) ? raw.offset : offset,
      limit: Number.isSafeInteger(raw.limit) ? raw.limit : (limit ?? 0),
      truncated: raw.truncated === true || truncatedTalkers.length > 0,
      truncatedTalkers,
      rescan: raw.rescan === true,
      scanned: {
        tables_total: countOf(scanned.tables_total),
        tables_queried: countOf(scanned.tables_queried),
        tables_failed: countOf(scanned.tables_failed),
        rows: countOf(scanned.rows),
        images: countOf(scanned.images),
        videos: countOf(scanned.videos),
        skipped: countOf(scanned.skipped),
        unreadable: countOf(scanned.unreadable),
      },
    }
  }

  /**
   * 删掉一条媒体的**本机缓存**（资源浏览页的「删除缓存」）。
   *
   * **这个 op 永远不接受一条路径。** 参数只有 `talker` + `localId` + `ts`（+ 可选的 `kind`），
   * 文件位置由 `media.js` 的 `mediaRoot()` / `talkerDir()` / `cacheKeyOf()` **自己拼**——与
   * 取图时拼的是同一套规则（`<live-cache>/<账号>/media/<talker>-<哈希>/<key>.<ext>`），
   * 拼完再核对仍在媒体缓存根里面。请求里塞 `../`、盘符、绝对路径都只会被中和成文件名的一部分。
   *
   * **`kind` 要跟着来**（复审 C3）：缓存键里有 `kind`，视频那份叫 `…-video.*`。硬写 `image`
   * 会让「删视频的缓存」永远找不到文件，于是页面把「没删掉」报成「已删掉」。缺省仍然是
   * `image`（视频本来就不进解密缓存，老调用方不受影响）。
   *
   * 为什么要删的是「我们自己的缓存」而不是微信的原图：`media.js` 里那份是从微信的 `.dat`
   * 解密出来的副产物，删了下次看会重新解密；微信的原图**一个字节都不动**。
   *
   * **没删到不算成功也不算出错**：文件本来就不在（从没看过、或已经被清掉）时回
   * `{ removed: false }`，页面据实说「本来就没有本地缓存」。磁盘真的删不掉（占用 / 没权限）
   * 才抛 `cache_delete_failed`。
   *
   * @param {string} account
   * @param {{ talker: string, localId: number|string, ts?: number|string, kind?: 'image'|'video' }} input
   * @returns {Promise<{removed: boolean, bytes: number, file: string|null}>}
   *   `file` 是**文件名**（不带目录）：出问题时用户能拿它去缓存目录里对，且不暴露绝对路径。
   */
  async function deleteMedia(account, input) {
    const who = requireAccount(account)
    const talker = requireTalkerArg(input?.talker)
    const localId = Number(input?.localId)
    if (!Number.isSafeInteger(localId) || localId <= 0) {
      throw badArgs(
        `localId 必须是正整数：${describe(input?.localId)}`,
        '从资源浏览页的条目上点「删除缓存」；localId 来自媒体索引，别自己拼。',
      )
    }
    const rawTs = input?.ts === undefined || input?.ts === null || input?.ts === '' ? 0 : Number(input.ts)
    if (!Number.isFinite(rawTs) || rawTs < 0 || rawTs >= 1e12) {
      throw badArgs(`ts 必须是有限的 Unix 秒：${describe(input?.ts)}`, '把媒体索引那条的 time 原样传来。')
    }
    // `undefined` / 缺省 = `image`（老调用方与非视频条目）；给了就必须是两种之一，**不猜**。
    const rawKind = input?.kind === undefined || input?.kind === null || input?.kind === '' ? 'image' : input.kind
    if (!MEDIA_INDEX_KINDS.includes(rawKind)) {
      throw badArgs(
        `kind 只能是 ${MEDIA_INDEX_KINDS.join(' / ')}（或不传 = image）：${describe(input?.kind)}`,
        '把媒体索引那条的 kind 原样传来。',
      )
    }
    // 与取图同一个缓存键：`safeName(talker)-safeName(localId)-safeName(ts)-safeName(kind)`。
    // `localId` 已经确认是正整数、`ts` 是取整的秒，所以 safeName 对它们不改变任何字符。
    const request = { talker, localId, ts: Math.floor(rawTs), kind: rawKind }
    const root = fixedMediaDir ?? mediaRoot(who)
    const key = cacheKeyOf(request)
    // 目录**只能**来自 `media.js` 的 `talkerDir`：两处各写一遍 join，正是「写在一处、删在另一处」
    // 那类漂移的温床（复审 C1 / C5）。
    const dir = talkerDir(root, talker)
    if (!insideMediaRoot(root, dir)) {
      throw badArgs(
        `会话名拼出来的目录不在媒体缓存里，拒绝操作：${describe(talker)}`,
        '刷新会话列表后重新点开这条消息。',
      )
    }
    for (const ext of MEDIA_CACHE_EXTS) {
      const file = join(dir, `${key}.${ext}`)
      // 第二道：拼完再核对一次（与 `media.js` 的 `imageFileFor` 同一条纪律）。
      if (!insideMediaRoot(root, file)) continue
      let stat
      try {
        stat = await statFile(file)
      } catch {
        continue
      }
      if (!stat.isFile()) continue
      // 第三道，**按磁盘上的真路径**（复审 C4）：字符串上它还在根里，但如果 `<talker>/` 这一层
      // 被换成了指向别处的目录联接 / 符号链接，`rm()` 会把根外面的文件删掉。
      if (!(await insideMediaRootReal(root, file))) {
        say(`media.delete: ${file} 的真路径不在媒体缓存里，拒绝删除`)
        continue
      }
      try {
        await rm(file, { force: false })
      } catch (err) {
        // 删不掉**不能**装作删掉了：页面上那条会立刻回来，而且用户会以为已经清过。
        say(`media.delete: 删除失败 ${file}：${String(err?.message ?? err)}`)
        throw sidecarFailure(
          `缓存文件删不掉（${err?.code ?? '未知原因'}）`,
          {
            code: 'cache_delete_failed',
            suggestion: '文件可能正被播放器占用：关掉预览后重试；或稍后再试一次。',
            stage: 'media',
          },
        )
      }
      return { removed: true, bytes: Number.isFinite(stat.size) ? stat.size : 0, file: basename(file) }
    }
    return { removed: false, bytes: 0, file: null }
  }

  /**
   * 抓一次**图片 AES 密钥**（用户第 2 条：朋友圈 / 聊天的图片显示「未缓存」）。
   *
   * ## 为什么需要这个动作
   *
   * 微信的聊天图片是 AES 加密的，密钥在**微信进程内存**里、账号级、不在磁盘上。
   * 没抓到密钥时，媒体路由回 `409 env_not_ready`，页面上就是「未缓存」——
   * 真机实测就是这个（`~/.lumii/wechat-cache/image_key.json` 不存在）。
   *
   * 侧车早就有一条命令做这件事（`wechat-mcp.exe --image-key`，见 `vendor/wechat/app.py`
   * 的 `cmd_image_key`），但它**只在命令行里**。用户没有理由为了看一张图去敲命令，
   * 所以这里把它包成一个 op，由页面上那个「抓图片密钥」按钮调。
   *
   * ## 抓不到时的说法
   *
   * 抓密钥要读微信进程内存：微信没运行、或者刚启动还没加载过图片模块，都会扫不到。
   * 这两种都**如实说**，并给出下一步（先登录微信、点开一张图，再来一次），
   * 而不是让用户对着一个 409 猜。
   *
   * @returns {Promise<{cached: boolean, account: string, detail?: string}>}
   */
  async function imageKey(account) {
    const who = requireAccount(account)
    const { data } = await call('media.imageKey', who, 'live_image_key', {}, '抓取图片密钥')
    const cached = data?.cached === true
    // `reason` 让页面能分开说三种失败（微信没开 / 没在看图 / 扫描器坏了），
    // 而不是笼统一句「没扫到」。侧车没给就留空，页面会退回通用说法。
    const reason = typeof data?.reason === 'string' ? data.reason : ''
    return {
      cached,
      account: who,
      reason,
      // 侧车给一句它自己的解释（「没扫到」「微信没运行」…），原样带出来。
      detail: typeof data?.detail === 'string' ? data.detail : '',
    }
  }

  /**
   * 通讯录（`live_contacts`）→ `{ contacts, counts, total, offset, limit, self, savedAt? }`。
   *
   * 形状就是 `contacts.js` 的 `contactsView` 认的那一份（`lib/live/contacts.js` 文件头写了
   * 六条规矩：五类之外归 `friend`、`counts` 五键补齐、群人数未知不当 0…）。这里只负责：
   *
   *   1. **一次全量**：不带 `type`/`query`/`limit`，筛选、搜索、字母索引都在页面这一侧做。
   *      为什么不分页取：筛选条要的是**全库**条数，而侧车分页时 `counts` 是全库、`contacts`
   *      是这一页，两个数对不上会让「好友 812」下面的列表只有 40 行——比慢更让人不信。
   *      通讯录的体量（本机 3349 行 contact 表，五类里约两千条）一次取回是 KB 级 JSON。
   *   2. **落一份缓存**（`cache.js`，按账号）：下次打开先给缓存，`refresh` 再打侧车。
   *      侧车没起来时 `refresh: false` 仍然能浏览上次的通讯录——`savedAt` 让页面能说
   *      「这是 X 分钟前的」，而不是把缓存当实时。
   *
   * 失败**一律抛**（`env_not_ready` / `db_error` / `tool_error` …码原样带上来），
   * 页面走 `FailureReport`，绝不显示成「没有联系人」。
   *
   * @param {string} account
   * @param {{ refresh?: boolean }} [options] `refresh: false` = 只读缓存（没有缓存就照常打侧车）
   * @returns {Promise<{contacts: Array<object>, counts: Record<string, number>, total: number,
   *   offset: number, limit: number, self: object|null, savedAt: number}>}
   */
  async function contacts(account, { refresh = true } = {}) {
    const who = requireAccount(account)
    if (refresh === false && cache) {
      const stored = cache.read(who, CONTACTS_CACHE_NAME)
      const cached = contactsFromCache(stored)
      if (cached) {
        // `savedAt` 刻意不在 `contactsView` 的输出里（那是「当前这一次」的载荷），
        // 从缓存文件的 `value` 上单独取回来：页面要据此说「这是 X 分钟前的」。
        const savedAt = Number.isFinite(stored?.savedAt) ? stored.savedAt : null
        return { ...cached, savedAt }
      }
    }
    const { data: raw } = await call('contacts.list', who, 'live_contacts', {}, '读取通讯录')
    // 侧车回了 `ok:true` 却没有 `contacts` 数组：这是我们认不出的形状，不是「0 个联系人」。
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.contacts)) {
      throw new TypeError(`通讯录不是 { contacts: [] }：${describe(raw)}`)
    }
    let view
    try {
      view = contactsView(raw)
    } catch (err) {
      // 形状问题也要说清是哪一步（与 `call()` 里那条同一理由）。
      throw new Error(`读取通讯录失败：${String(err?.message ?? err)}`, { cause: err })
    }
    const savedAt = Date.now()
    if (cache) {
      try {
        cache.write(who, CONTACTS_CACHE_NAME, { ...view, savedAt })
      } catch (err) {
        // 缓存写不进去不影响这次读取：数据已经在手上，下一次重新打侧车就是了。
        say(`contacts.list: 缓存写入失败：${String(err?.message ?? err)}`)
      }
    }
    return { ...view, savedAt }
  }

  /**
   * 朋友圈时间线（`live_sns_timeline`）——朋友圈页的数据源。
   *
   * 侧车（`vendor/wechat/vyra_sns.py`，移植自 WeFlow `engine/sns.py`）已经按「好友 →
   * 时间范围 → 关键词」筛过、按时间倒序排过、**过滤之后**切过页，并且只给这一页的帖子
   * 挂了赞/评论。这里**不重排、不再筛**（两处各筛一遍，就会出现「页面显示的条数与
   * `total` 对不上」），只做三件页面必须相信的事：
   *
   *   1. **`skipped` 是数，必须原样带出去**：库里有这行但 XML 解析不了，页面要说
   *      「N 条无法解析」。把它吞掉，等于把「读不懂」伪装成「没有」。
   *   2. **`ok:true` 却没有 `posts` 数组 → 抛**：那不是「0 条朋友圈」。
   *   3. `hasMore` 只认侧车给的；没有就按 `offset + 这一页条数 < total` 算——页面靠它决定
   *      要不要画「加载更多」。
   *
   * 媒体项**原样透传**（`{url, thumb, md5, kind, cached}`）：`cached` 是侧车
   * `judge_media()` 说的「本机有没有这份文件」，页面那边 `lib/live/sns.js` 的
   * `normalizeMedia` 只认显式的 `true`（这一版一条都不会是）。
   *
   * @param {string} account
   * @param {{ usernames?: string[], keyword?: string, since?: number, until?: number,
   *   limit?: number, offset?: number }} [input]
   * @returns {Promise<{posts: Array<object>, total: number, offset: number, limit: number,
   *   hasMore: boolean, skipped: number}>}
   */
  async function snsTimeline(account, input = {}) {
    const who = requireAccount(account)
    const source = input && typeof input === 'object' ? input : {}
    const args = {}
    if (Array.isArray(source.usernames)) {
      const picked = source.usernames
        .filter((name) => typeof name === 'string' && name.trim())
        .map((name) => name.trim())
      if (picked.length) args.usernames = picked
    }
    if (typeof source.keyword === 'string' && source.keyword.trim()) args.keyword = source.keyword.trim()
    for (const [name, value] of [['since', source.since], ['until', source.until]]) {
      if (value === undefined || value === null) continue
      if (!Number.isSafeInteger(value) || value < 0) {
        throw badArgs(`${name} 必须是整数 Unix 秒：${describe(value)}`, '用 lib/live/time-range.js 算出来的 start / end。')
      }
      if (value > 0) args[name] = value
    }
    const limit = optionalPositive('limit', source.limit)
    if (limit !== undefined) args.limit = limit
    const offset = optionalCount('offset', source.offset)
    if (offset > 0) args.offset = offset

    // 在途去重带上全部参数：两套筛选**不能**共用一次查询的结果（同一条 op 名）。
    const { data: raw } = await call('sns.timeline', who, 'live_sns_timeline', args, '读取朋友圈')
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.posts)) {
      throw new TypeError(`朋友圈时间线不是 { posts: [] }：${describe(raw)}`)
    }
    const posts = raw.posts.filter((post) => post && typeof post === 'object')
    const total = Number.isSafeInteger(raw.total) && raw.total >= 0 ? raw.total : posts.length
    const at = Number.isSafeInteger(raw.offset) && raw.offset >= 0 ? raw.offset : offset
    return {
      posts,
      total,
      offset: at,
      limit: Number.isSafeInteger(raw.limit) ? raw.limit : (limit ?? 0),
      hasMore: typeof raw.hasMore === 'boolean' ? raw.hasMore : at + posts.length < total,
      // 解析不了的条数：**0 也是答案**（这次全都读懂了），所以用 `countOf` 把坏值兜成 0。
      skipped: countOf(raw.skipped),
    }
  }

  /**
   * 发过朋友圈的人（`live_sns_usernames`）——好友筛选条的候选。
   *
   * 失败照常抛（与整个门面同一条规矩）：筛选条读不出来时说「读不到」，不是画一排空胶囊。
   *
   * @param {string} account
   * @returns {Promise<Array<{username: string, name: string, posts: number}>>}
   */
  async function snsUsernames(account) {
    const who = requireAccount(account)
    const { data: raw } = await call('sns.usernames', who, 'live_sns_usernames', {}, '读取朋友圈发布者')
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.usernames)) {
      throw new TypeError(`朋友圈发布者不是 { usernames: [] }：${describe(raw)}`)
    }
    return raw.usernames.filter((row) => row && typeof row === 'object')
  }

  /**
   * 导出规模预览（`preview_export`）—— 导出页在真正开始之前量的那一遍。
   *
   * `talker` 不给、只给 `keyword` 时，侧车是按**全库**预览的（`preview_many`），
   * 那可能很慢；所以导出页只走「一个会话」这条路，全库那条留在这儿、不猜。
   * 返回侧车的原话（`messages` / `bytes` / `truncated` …），失败**抛**。
   *
   * @param {string} account
   * @param {{ talker: string, keyword?: string, since?: number, until?: number, limit?: number }} input
   */
  async function exportPreview(account, { talker, keyword, since, until, limit } = {}) {
    const who = requireAccount(account)
    if (typeof talker !== 'string' || !talker.trim()) {
      throw badArgs('预览哪一次导出必须指明会话（talker）', '在导出页勾选一个会话再看规模。')
    }
    const args = { account: who, talker }
    if (typeof keyword === 'string' && keyword.trim()) args.keyword = keyword.trim()
    if (Number.isSafeInteger(since) && since > 0) args.since = since
    if (Number.isSafeInteger(until) && until > 0) args.until = until
    if (Number.isSafeInteger(limit) && limit > 0) args.limit = limit
    const { data: raw } = await call('export.preview', who, 'preview_export', args, '预览导出规模')
    if (!raw || typeof raw !== 'object') {
      throw new TypeError(`导出预览不是对象：${describe(raw)}`)
    }
    return raw
  }

  return {
    sessions,
    history,
    search,
    unread,
    contacts,
    mediaIndex,
    deleteMedia,
    imageKey,
    snsTimeline,
    snsUsernames,
    exportPreview,
    transcribe,
    voiceModel,
    sendPreview,
    sendConfirm,
    cache: cache ?? null,
  }
}
