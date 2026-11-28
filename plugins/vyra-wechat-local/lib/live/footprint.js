// `lib/live/footprint.js` —— 我的足迹页的**纯逻辑**。
//
// 这一页回答的是「我这段时间自己说了什么、发在哪、在群里被谁 @ 了」。它要的正文是**人话**，
// 而侧车给的 `message_content` 是原始形态：群里带发送人前缀、HTML 实体没解、可能整段是空的。
// 这些清洗全在这个文件里，一次做完、逐条钉住——页面只负责画。
//
// ## 纯模块
//
// 不读文件、不调侧车、不碰网络、不读配置、**不读进程时区**（与 `stats.js` / `time-range.js`
// 同一条纪律：日界只走 `Intl.DateTimeFormat` 的显式 `timeZone`）。
//
// ## 两条刻意保守的规则（各有它的死亡案例）
//
// 1. **前缀只剥认得出来的**（`stripSenderPrefix`）。群里正文是 `wxid_abc:\n你好` 或
//    `张三:\n你好`（`wechat_core._PREFIX_RE` 那两种形态）；可是「`note: buy milk`」里的
//    `note:` 也在同一个位置、同一个形状。**贪心剥**会把用户自己打的字吃掉，而且无声无息。
//    所以：有发送人清单（侧车给的 `senders`）时只剥清单里的名字 + id 形态；没有清单时只剥
//    id 形态（`wxid_…` / `…@chatroom`）。判不出来的**原样留着**——多显示一个前缀是丑，
//    少显示一句正文是错。
// 2. **不是 @ 的 `@` 不高亮**（`splitMentions`）。邮箱 `a@b.com` 里的 `@` 前面紧贴字母，
//    `@全体成员` / `@所有人` 是「叫全员」不是「叫我」，`价格 @ 100` 后面是空白或标点。
//    高亮这些会让整页的黄块失去意义——用户会去翻那些根本没叫他的消息。
//
// ## 切片契约
//
// `splitMentions(text)` 的片段**拼回去必须与原文逐字相同**：切分不做任何删改，只标记。
// 页面的高亮因此永远与用户看到的那句话一致。唯一的例外是调用方的 `max` 截断
// （见 `chunkLine` 的说明），截断发生在切分**之前**，而且会带一个明确的尾巴。
import { TIME_ZONE } from './stats.js'
import { PRESET_LABELS } from './time-range.js'

/** 空正文在页面上显示成什么（侧车给了空串、或群里只有前缀那一行）。 */
export const EMPTY_TEXT = '[空消息]'

/** 群里那条前缀行最多多长。真实 wxid 32 位左右、名字再长也到不了这个数。 */
export const SENDER_PREFIX_MAX = 40

/**
 * 「叫人」而不是「叫我」的两种写法。它们**不是** @ 高亮的对象，但页面上要说一句
 * 「这条 @ 了全员」——不然用户会以为没人理他。
 */
export const MENTION_ALL = ['全体成员', '所有人']

/**
 * `@` 后面跟的「名字」认哪些字符：中文、字母、数字、`_`（wxid 里很常见）、`-`。
 * **不带空格**：`@张三 你好` 在这里切成 `@张三` + ` 你好`，`@` 后面紧跟空格就是没有名字。
 */
const MENTION_RUN = /[\p{L}\p{N}_-]+/u

/**
 * 「紧贴在 @ 前面的这个字符」说明它其实是邮箱 / 提及语法的字面量：**字母数字**——
 * `a@b.com`、`zhang.san@corp.cn`、`wxid_abc@chatroom` 的 `@` 都紧贴在字母数字之后。
 *
 * 汉字**不在**这一档：「你好@我 在吗」是微信里最常见的群内回话写法，把它判成邮箱，
 * 整页的 @ 高亮就一个都不亮了。
 */
const EMAIL_LOCAL = /[A-Za-z0-9]/u

/**
 * 见文件头第 1 条。没有清单时可认的前缀：`wxid_…` 与 `<数字>@chatroom`。
 *
 * **小写比较**：iPhone 上打过字的 wxid 会变成 `Wxid_AbC…`，而前缀判定不该怕大小写。
 */
const ID_PREFIX = /^(?:wxid_[A-Za-z0-9_-]+|[A-Za-z0-9_-]+@chatroom)$/iu

/** `&nbsp;` 等空白实体在解之前就要换成空格：`trim()` 不认 U+00A0。 */
const RAW_SPACE_ENTITIES = /&(?:nbsp|#160|#x0*a0);/giu

/** 具名实体只认这几个（认不出的原样留着：删掉等于改写了用户的正文）。 */
const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
}

/** 一次只解一层：`&amp;lt;` 必须是 `&lt;`，二次解码会把「用户打的 `&lt;`」变成 `<`。 */
const ENTITY = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/gu

// `hourCycle: 'h23'`：午夜是 `00` 而不是 `24`（与 `stats.js` 的 `partsOf` 同一条）。
const PART_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
})

const MILLISECONDS_THRESHOLD = 1e12

/**
 * 报错里把任意值描成一句短的。**不能**用 `JSON.stringify(v) ?? String(v)`：
 * `JSON.stringify(NaN)` 是字符串 `"null"`，会把「传了 NaN」说成「传了 null」。
 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  if (typeof value === 'bigint') return `${value}n`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

// ---------------------------------------------------------------------------
// 正文清洗
// ---------------------------------------------------------------------------

/**
 * 解码一层 HTML 实体。
 *
 * 为什么不去 `node:util` 里找：这个文件要能在**浏览器**里跑（页面也要用它，构建不分宿主 /
 * 前端），Node 的 `escape`/`uni_escape` 都不在标准 Web 里。而完整的实体表有 2200 多条，
 * 拉进来会让产物大一圈——聊天里真出现的是这十几种（`WeChat` 的正文是 XML 片段，
 * `&amp;` `&lt;` `&gt;` `&quot;` `&#39;` `&nbsp;` 占绝大多数）。
 *
 * 认不出的**原样留着**（`&unknown;` 不变）：猜一个字符等于改写用户的话。
 * @param {string} text
 */
export function decodeEntities(text) {
  if (typeof text !== 'string' || !text.includes('&')) return typeof text === 'string' ? text : ''
  return text.replace(ENTITY, (whole, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X'
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10)
      // 越界 / 代理区 / NUL 都不解：它们是坏数据，解出来是控制字符或替换符。
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      if (code >= 0xd800 && code <= 0xdfff) return whole
      return String.fromCodePoint(code)
    }
    const hit = NAMED_ENTITIES[body.toLowerCase()]
    return hit === undefined ? whole : hit
  })
}

/**
 * 群聊正文的发送人前缀 `(发送人, 剩下的正文)`；没有前缀返回 `null`。
 *
 * 形态（`wechat_core._PREFIX_RE` 与实测样本）：
 *
 *   `wxid_abc:\n你好`        发送人 + 冒号 + **换行**
 *   `wxid_abc: 你好`         发送人 + 冒号 + 空格 + 正文（老库的纯文本形态）
 *   `张三:\n你好`            同上，但发送人是显示名
 *   `wxid_abc:`              只有前缀，后面什么都没有（空正文——也是前缀）
 *
 * 后面**直接接正文**（`note:buy`）不剥：微信写的从来不是那个形状，而人打的就是。
 * 判据见文件头第 1 条——`names` 是侧车 `senders` 解出来的发送人清单。
 *
 * **冒号后面那段空白要到行尾**才算「只有前缀」（`wxid_abc:   ` → 空正文）；跟了空格再接
 * 正文的（`wxid_abc: 你好`）只把那个空格当分隔符。否则「一条只有前缀的消息」会变成一行
 * 末尾带几个空格的空气泡。
 *
 * @param {string} text
 * @param {{ names?: Iterable<string> }} [options]
 * @returns {{ sender: string, body: string } | null}
 */
export function stripSenderPrefix(text, options = {}) {
  if (typeof text !== 'string' || !text) return null
  const colon = text.indexOf(':')
  // 冒号必须在第一行，且不能长过一条前缀。
  if (colon <= 0 || colon > SENDER_PREFIX_MAX) return null
  const sender = text.slice(0, colon)
  // 发送人里不会有冒号、换行、空白（wxid 与显示名都不会——显示名可以有空格，但微信写前缀时
  // 用的是 id 形态；宁可漏剥一次，也不把一句带空格的话当成前缀）。
  if (/[\s:]/.test(sender)) return null
  const rest = text.slice(colon + 1)
  const known = nameSet(options?.names)
  if (!ID_PREFIX.test(sender) && !known.has(sender)) return null
  // 三种分隔：`冒号 + 什么都没有`（空正文）/ `冒号 + 空白直到行尾`（空正文）/
  // `冒号 + 换行或空格 + 正文`。
  // ⚠️ 空正文那个是**空串**，不是零长匹配：正则 exec 在空串上返回 null，硬取 `sep[0]` 会当场
  // TypeError（这个坑真的踩到了，渲染冒烟也抓不到）。所以先单独判空串。
  if (!rest) return { sender, body: '' }
  const sep = /^(?:[ \t]*\n|[ \t]+)/u.exec(rest)
  if (sep) return { sender, body: rest.slice(sep[0].length) }
  // 冒号后面只剩空白（`wxid_abc:   `）＝空正文；冒号后面直接接字（`note:buy`）不是前缀。
  return /^[ \t]+$/u.test(rest) ? { sender, body: '' } : null
}

/**
 * 原始正文 → 页面上那一行字。
 *
 * 顺序是**刻意**的：先解 `&nbsp;` 这类空白实体 → 剥前缀（`trim()` 不认 U+00A0，先 trim 会让
 * 「`张三:` + `&nbsp;` + 正文」看起来像「只有前缀」）→ 解剩下的实体 → 压换行 → 去两端空白 →
 * 空则占位。
 *
 * @param {unknown} raw 侧车 `text`（或任何可疑的串）
 * @param {{ names?: Iterable<string> }} [options] 已知发送人（侧车 `senders` 解出来的）
 * @returns {string} 永远是**非空**的一句：这个函数的契约就是「页面上不会出现一个空气泡」
 */
export function normalizeContent(raw, options = {}) {
  if (typeof raw !== 'string' || !raw) return EMPTY_TEXT
  const spaced = raw.replace(RAW_SPACE_ENTITIES, ' ')
  const prefix = stripSenderPrefix(spaced, options)
  const body = prefix ? prefix.body : spaced
  const text = decodeEntities(body)
    // 换行压成空格：一屏是一行一块，真按原样换行会把行高撑成几屏。
    .replace(/\r\n?/g, '\n')
    .replace(/\n+/g, ' ')
    .trim()
  return text || EMPTY_TEXT
}

// ---------------------------------------------------------------------------
// @ 高亮
// ---------------------------------------------------------------------------

/** `names` 归一成 `Set`（接受数组 / 其它可迭代 / undefined）。 */
function nameSet(names) {
  if (names instanceof Set) return names
  if (Array.isArray(names)) return new Set(names)
  return names ? new Set([...names]) : new Set()
}

/**
 * 这一段 `@` 是不是在叫人：后面跟着一段名字，且这串「名字」不是 `@全体成员` / `@所有人`。
 *
 * 判据（每条都来自一个真实的误高亮）：
 *   1. **前面紧贴字母数字**的不是 @：`a@b.com`、`zhang.san@corp.cn`。中文例外——
 *      「你好@我」是微信里最常见的「群里回一句就带上 @」，`@` 前面就是个汉字；
 *   2. `@` 后面**必须紧跟**名字字符：`价格 @ 100`、`用力@`、`见 @ ` 都不是；
 *   3. 名字那一段以**汉字或字母**开头：`@100 元` 是价签不是人（数字开头的一律不算）；
 *   4. `@全体成员` / `@所有人` 是叫全员，不是叫我。
 *
 * @param {string} text 整段正文
 * @param {number} at `@` 的下标
 * @returns {number} `@` 之后那段名字的长度（0 = 不是 @）
 */
function mentionLength(text, at) {
  if (text[at] !== '@') return 0
  // ② 紧贴 @ 之后的位置就是名字：中间隔一个空格就不是「@某人」。
  const run = MENTION_RUN.exec(text.slice(at + 1))
  if (!run) return 0
  const name = run[0]
  // ③ 名字要以汉字或字母开头（`100`、`_abc` 都不是群里叫人的写法）。
  if (!/^[\p{L}]/u.test(name)) return 0
  // ① 邮箱：`@` 紧贴在**字母数字**后面（`abc@x.com`）。汉字不算——「你好@我」是真 @。
  const before = at > 0 ? text[at - 1] : ''
  if (before && /[A-Za-z0-9]/u.test(before)) return 0
  // ④ 叫全员。
  if (MENTION_ALL.includes(name)) return 0
  return name.length
}

/**
 * 正文 → `[{ text, isMention }]`，供页面逐段画（`isMention` 的那几段上高亮色）。
 *
 * **拼回去与原文逐字相同**（见文件头的「切片契约」）：不是 @ 的字元一律进 `isMention: false`
 * 的片段，哪怕看起来像、哪怕相邻。
 *
 * `names` 这一版**不参与判定**（`@` 后面的名字是不是真有其人，页面上认不出来也无妨：
 * 微信自己就是按「@ + 名字」写的），但它收在这里是为了将来能收紧规则时不必改调用方。
 * 参数**不用解构**：调用方传 `undefined` 时 `splitMentions(text)` 与 `splitMentions(text, {})`
 * 都得能用（测试与页面两种都出现过）。
 *
 * @param {string} text
 * @param {{ names?: Iterable<string> }} [options]
 * @returns {Array<{ text: string, isMention: boolean }>}
 */
export function splitMentions(text, options = {}) {
  void nameSet(options?.names) // 见上：留一个稳定的参数位
  if (typeof text !== 'string' || !text) return []
  const parts = []
  let cursor = 0
  let i = text.indexOf('@')
  while (i !== -1) {
    const length = mentionLength(text, i)
    if (length > 0) {
      if (i > cursor) parts.push({ text: text.slice(cursor, i), isMention: false })
      parts.push({ text: text.slice(i, i + 1 + length), isMention: true })
      cursor = i + 1 + length
      i = text.indexOf('@', cursor)
    } else {
      i = text.indexOf('@', i + 1)
    }
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), isMention: false })
  return parts
}

/** 这一行里有几个 @（`isMention` 的片段数）。 */
export function mentionCount(parts) {
  return (Array.isArray(parts) ? parts : []).filter((part) => part && part.isMention === true).length
}

/** 这条消息是不是 @ 了全员（`@全体成员` / `@所有人`）：不是「叫我」，但页面上要说一句。 */
export function isMentionAll(text) {
  if (typeof text !== 'string' || !text.includes('@')) return false
  return MENTION_ALL.some((word) => {
    let at = text.indexOf(`@${word}`)
    while (at !== -1) {
      const before = at > 0 ? text[at - 1] : ''
      // 邮箱形态（`a@全体成员` 不会出现，但规则同一条，别留一个特例）。
      if (!before || !EMAIL_LOCAL.test(before)) return true
      at = text.indexOf(`@${word}`, at + 1)
    }
    return false
  })
}

// ---------------------------------------------------------------------------
// 一天归属（Asia/Shanghai，与进程时区无关）
// ---------------------------------------------------------------------------

/** 校验 unix 秒：只认 `[0, 1e12)` 的 number（与 `stats.js` 的 `toSeconds` 同一条）。 */
function toSeconds(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) {
    throw new TypeError(`时间戳必须是有限的 unix 秒（number），收到 ${describe(ts)}`)
  }
  if (ts >= MILLISECONDS_THRESHOLD) {
    throw new TypeError(`时间戳疑似是毫秒（${ts}）：这里要求 unix 秒，请除以 1000`)
  }
  if (ts < 0) throw new TypeError(`时间戳不能是负数：${ts}`)
  return ts
}

/** unix 秒 → 上海墙上时间的 `{ year, month, day, hour }`。 */
function partsOf(ts) {
  const map = Object.create(null)
  for (const part of PART_FORMATTER.formatToParts(new Date(toSeconds(ts) * 1000))) {
    map[part.type] = part.value
  }
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day), hour: Number(map.hour) }
}

/** unix 秒 → `'YYYY-MM-DD'`（Asia/Shanghai）。 */
export function dayOf(ts) {
  const parts = partsOf(ts)
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

/**
 * 某个瞬间所在的**上海日历日** 00:00:00 那一秒。
 *
 * 与 `time-range.js` 的 `dayStartSeconds` 同一个算法（`Date.UTC` 减固定偏移，
 * **不用** `setHours(0,0,0,0)`：那个按进程时区取整，在 UTC 的 CI 上会把「今天」算成
 * 上海前一天 08:00）。这里独立实现一份，是为了让足迹页的「按天分组」不依赖一个为
 * 时间范围控件写的模块——两份实现由同一组用例（含三种 TZ）钉住同一个结论。
 */
export function dayStartSeconds(ts) {
  const seconds = toSeconds(ts)
  const parts = partsOf(seconds)
  return Date.UTC(parts.year, parts.month - 1, parts.day) / 1000 - offsetSeconds()
}

/** Asia/Shanghai 的固定偏移（秒）。东八区 1991 年后没有夏令时；取一次而不是硬编码 8 小时。 */
function offsetSeconds() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    timeZoneName: 'longOffset',
  }).formatToParts(new Date(0))
  const text = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(text)
  if (!match) return 8 * 3600 // 理论上到不了；真到了就按本插件唯一的时区算（与 time-range.js 同一条）
  const sign = match[1] === '-' ? -1 : 1
  return sign * (Number(match[2]) * 3600 + Number(match[3]) * 60)
}

/**
 * 一条（我自己发的）消息 → 页面的一行。
 *
 * 输入是 `data.js` 归一口径的消息（`{ talker, name, time, type, text, fromMe }`），
 * 外加侧车 `senders` 解出来的发送人清单（用来认群前缀）。
 *
 * @param {object} message
 * @param {{ names?: Iterable<string> }} [options]
 * @returns {{ talker: string, name: string, time: number, type: string, day: string, hour: number,
 *   text: string, mentions: number, atAll: boolean, parts: Array<{text: string, isMention: boolean}> }}
 */
export function footprintFromMessage(message, options = {}) {
  const raw = typeof message?.text === 'string' ? message.text : ''
  const text = normalizeContent(raw, options)
  const parts = splitMentions(text)
  const talker = typeof message?.talker === 'string' ? message.talker : ''
  const name = typeof message?.name === 'string' && message.name.trim() ? message.name.trim() : talker
  const parts0 = partsOf(message?.time)
  return {
    talker,
    name,
    time: toSeconds(message?.time),
    type: typeof message?.type === 'string' && message.type ? message.type : 'other',
    day: dayOf(message?.time),
    hour: parts0.hour,
    text,
    // `[空消息]` 是占位、不是内容：它当然没有 @。
    mentions: text === EMPTY_TEXT ? 0 : mentionCount(parts),
    atAll: text === EMPTY_TEXT ? false : isMentionAll(text),
    parts,
  }
}

// ---------------------------------------------------------------------------
// 页面上那几句话（纯函数，组件里不拼文案）
// ---------------------------------------------------------------------------

/** 条数的中文写法。总数是 `null`（这次没扫全）时**不许**报一个数。 */
export function totalNote({ total, totalExact, counted } = {}) {
  if (typeof total === 'number' && totalExact === true) {
    if (total === 0) return '这段时间你一条也没发。'
    return `这段时间你一共发了 ${total} 条。`
  }
  const scanned = Number.isSafeInteger(counted) && counted > 0 ? counted : 0
  return scanned > 0
    ? `这次扫到了 ${scanned} 条，但没扫全，所以不给总数。`
    : '这次没扫全，所以不给总数。'
}

/**
 * 「什么都没有」时的四种说法。**不完整**时不能说「你一条也没发」——那是在替一次失败的
 * 扫描下结论（设计文档 §8：失败不许伪装成空结果）。
 *
 * @param {{ total?: number|null, totalExact?: boolean, talkers?: number, skipped?: number,
 *   counted?: number }} view
 */
export function emptyNote(view = {}) {
  const skipped = Number.isSafeInteger(view.skipped) && view.skipped > 0 ? view.skipped : 0
  const complete = typeof view.total === 'number' && view.totalExact === true
  if (!complete) {
    return (Number.isSafeInteger(view.counted) && view.counted > 0)
      ? `这次扫到了 ${view.counted} 条，但没扫全。`
      : '这次没扫全，所以看不到完整的足迹。'
  }
  if (view.total > 0) {
    // 有消息、但一条都没进「我发的」：那是侧车判不出谁发的，不是用户沉默。
    return '这段时间有消息，但没有一条认得出是你发的。'
  }
  if (skipped > 0) {
    return `这段时间没有你发的消息（另有 ${skipped} 条正文读不懂，不计入）。`
  }
  return '这段时间你一个字都没发。'
}

/** 「最多的一天」那一句：`11月28日发了 12 条，在小王、项目群`。 */
export function dayNote({ day, count, byTalker } = {}) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return ''
  const where = (Array.isArray(byTalker) ? byTalker : [])
    .filter((row) => row && typeof row.label === 'string' && row.label)
    .slice(0, 3)
    .map((row) => row.label)
  const tail = where.length > 0 ? `，在${where.join('、')}` : ''
  return `最多的一天是 ${day}：${Number.isSafeInteger(count) ? count : 0} 条${tail}。`
}

/**
 * 时间范围那一行：`近 7 天 · 11月22日 – 11月28日`。
 *
 * `presetLabel` 可以是 preset 名（`'7d'`，直接用 `time-range.js` 的 `PRESET_LABELS`），
 * 也可以是调用方已经翻译好的一句话——**两个都认**：页面里用的是后者（页面要按自己的文案
 * 表显示），测试与将来的调用方传前者也不用再翻译一遍。
 */
export function rangeLine(presetLabel, range = {}) {
  const raw = typeof presetLabel === 'string' ? presetLabel : ''
  const name = PRESET_LABELS[raw] ?? raw
  const format = (day) => {
    const [year, month, date] = String(day).split('-')
    return `${year}年${Number(month)}月${Number(date)}日`
  }
  const startDay = typeof range?.startDay === 'string' ? range.startDay : ''
  const endDay = typeof range?.endDay === 'string' ? range.endDay : ''
  if (!startDay || !endDay) return name
  if (startDay === endDay) return `${name} · ${format(startDay)}`
  const crossYear = startDay.slice(0, 4) !== endDay.slice(0, 4)
  const short = (day) => {
    const [, month, date] = String(day).split('-')
    return `${Number(month)}月${Number(date)}日`
  }
  const span = crossYear ? `${format(startDay)} – ${format(endDay)}` : `${short(startDay)} – ${short(endDay)}`
  return `${name} · ${span}`
}

/**
 * 一条消息按长度切块（页面自己的护栏：一次只画最近的一条时，超长消息不该把整屏撑成无限高）。
 *
 * 切分发生在 `splitMentions` **之前**，所以高亮的片段永远不会被切成两半。
 * @param {string} text
 * @param {number} [max]
 * @returns {string[]}
 */
export function chunkLine(text, max = 400) {
  if (typeof text !== 'string' || !text) return []
  const size = Number.isSafeInteger(max) && max > 0 ? max : 400
  if (text.length <= size) return [text]
  const out = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size))
  return out
}
