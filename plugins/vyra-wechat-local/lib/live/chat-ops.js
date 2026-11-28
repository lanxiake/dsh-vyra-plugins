// `lib/live/chat-ops.js` —— 聊天页**发送 / 转写 / 跳日期**的纯函数。
//
// 为什么单独一层：`data.js` 只做「拼参数、调侧车、归一」，`rpc.js` 只做转接；
// 而这几条能力里有几条**规矩本身就是逻辑**，最容易在页面里被写成「顺手一个 if」：
//
//   1. **预览与真发必须分两次**：`buildSendArgs` 是唯一决定 `dry_run` 的地方。
//      页面哪怕把两个按钮写反了，也要经过这里才不会「一次点击就发出去」。
//   2. **语音转写的三种结局**要分开：拿到字 / 音频已不在本机 / 模型没就绪（该去下载）。
//      第三种**不是错误**——把它当错误显示，用户就被指去反馈一个不存在的 bug。
//   3. **跳日期**没有「之后」的光标（侧车只支持 `before_ts`），得先算出那一天的时刻，
//      再翻页找第一条落在那天及以后的消息。这个策略写在这里，可测、可讲清。
//
// 本文件**不 import 任何东西**（纯函数，node 与浏览器都直接跑）。
// 报错里一律带 `code`，`data.js` / `envelope.js` 按码还原成顶层信封。

/** 侧车 `wechat_voice_model` 的两种动作。 */
export const VOICE_MODEL_ACTIONS = ['status', 'download']

/** 侧车 `transcribe_voice` 的失败码 → 页面该做什么（见 `classifyTranscribe`）。 */
export const TRANSCRIBE_FAILURE = {
  /** 音频已被微信清掉：**永久缺失**，转不出来，也不该建议「重试」。 */
  voice_unavailable: 'gone',
  /** 模型或依赖没就绪：可以先下载模型再试，**不是**这条消息的问题。 */
  asr_unavailable: 'not_ready',
  /** 模型在、音频在，但解码/推理真出错了。 */
  asr_failed: 'failed',
}

/** Asia/Shanghai 的固定偏移（东八区，从 1992 年起没有夏令时）。 */
const SHANGHAI_OFFSET_SECONDS = 8 * 3600

const DAY_SECONDS = 86_400

/** 每页条数：与聊天页的 `PAGE_SIZE` 同一个口径，翻页时对齐不至于一页 40 一页 20。 */
export const JUMP_PAGE_SIZE = 40

/**
 * 跳日期最多走多少**轮**。每轮是一个窗口（不是一页），窗口天数翻倍：
 * 1 + 2 + 4 + … + 2^10 ≈ 2047 天 ≈ 5 年半，共 12 轮。再多就不值得让用户等了。
 */
export const JUMP_MAX_PAGES = 12

/**
 * 往回跳的第一档步长（天）。从 1 天开始：多数「跳到某一天」都是最近的日子，一步就中。
 */
export const JUMP_STEP_DAYS = 1

/** 报错里把任意值描成一句短的（`JSON.stringify(NaN)` 是字符串 `"null"`，不能直接用）。 */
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

/** 请求方的问题：`envelopeFromError` 取 `err.code` 得到 `bad_args`。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

/** 会话 id：不能是空白串（那会让侧车去做模糊解析，重名时可能解析到别人）。 */
function requireTalker(talker) {
  if (typeof talker !== 'string' || !talker.trim()) {
    throw badArgs(`缺少会话：收到 ${describe(talker)}`, '先从左边的会话列表里选一个会话。')
  }
  return talker
}

// ---------------------------------------------------------------------------
// 发送：预览与真发分成两步
// ---------------------------------------------------------------------------

/**
 * 拼 `send_text` 的参数。**`dry_run` 只由 `confirmed` 决定**。
 *
 * - `confirmed === false` → `dry_run: true`：侧车会把窗口摆好、校验目标会话，但**一个字都不发**；
 * - `confirmed === true` → `dry_run: false`：**真的以本人身份发出去，不可撤回**。
 *
 * 任何其它值（`undefined` / `'true'` / `1`）一律按「没确认」处理：真发的默认值必须是「不发」。
 * 这不是宽容，是方向——把 `'false'` 当真发会让用户看到一条以为是预览的确认。
 *
 * @param {{ talker: string, text: string }} input
 * @param {boolean} confirmed
 * @returns {{ talker: string, text: string, dry_run: boolean }}
 */
export function buildSendArgs(input, confirmed) {
  const talker = requireTalker(input?.talker)
  const raw = input?.text
  if (typeof raw !== 'string') {
    throw badArgs(`消息内容必须是字符串：收到 ${describe(raw)}`, '在输入框里写字再发。')
  }
  // 纯空白消息里没有任何字可发——侧车也会以 `bad_args` 回「text 为空」。
  // 在这里拦下，报错能说清是「输入框是空的」，而不是侧车那句泛泛的 `text 为空`。
  if (!raw.trim()) {
    throw badArgs('消息内容是空的', '在输入框里写字再预览。')
  }
  return { talker, text: raw, dry_run: confirmed !== true }
}

/**
 * 侧车 `send_text` 的返回值 → 页面用的结果。
 *
 * 真正决定「发没发出去」的是侧车回来的 `ok`，**不是**我们发出去时那个 `dry_run`：
 * 预览时侧车可能回 `ok:false`（目标对不上、微信没运行），真发时也可能 `ok:false`。
 * 所以这里只做**选择**，不替侧车宣布成功：
 *
 * - `ok === false` → `{ ok: false, error: { code, detail, suggestion, stage } }`；
 * - `ok` 为其它任何值（`true`，或侧车没给这个字段）→ **当失败**处理。侧车所有以
 *   `_fail(...)` 结束的路径都会带 `ok:false`；拿不到明确的 `ok:true` 却报「已发送」，
 *   就是「失败伪装成成功」——比报错更糟，因为用户会以为对方收到了。
 *
 * @param {unknown} answer `send_text` 的 data
 * @param {boolean} confirmed 这一次是不是真发（只用于生成给人看的那句话）
 */
export function sendOutcome(answer, confirmed) {
  const real = confirmed === true
  const data = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : null
  if (!data || data.ok !== true) {
    const code = data && typeof data.error_code === 'string' && data.error_code
      ? data.error_code
      : 'tool_error'
    // `send_unconfirmed` = 回车按了、库里没看到：**可能已经发出去了**。
    // 这句必须在 `detail` 里说给用户听，否则他会以为没发、再发一遍。
    const fallback = code === 'send_not_confirmed'
      ? '回车已按，但微信库里没看到这条消息——**它可能已经发出去了**，先别重发。'
      : real ? '侧车没有明确回复「已发送」' : '侧车没有明确接受这次预览'
    const detail = data && typeof data.detail === 'string' && data.detail.trim() ? data.detail : fallback
    return {
      ok: false,
      confirmed: real,
      error: {
        code,
        detail,
        ...(data && typeof data.suggestion === 'string' && data.suggestion ? { suggestion: data.suggestion } : {}),
        ...(data && typeof data.stage === 'string' && data.stage ? { stage: data.stage } : {}),
      },
    }
  }
  const attempts = Number.isSafeInteger(data.attempts) && data.attempts > 1 ? data.attempts : 1
  return {
    ok: true,
    confirmed: real,
    // `via`：`hook` = 走后台发送端点，`uia` = 窗口投递（会抢前台）。只是给用户看一眼来源。
    via: typeof data.via === 'string' && data.via ? data.via : '',
    attempts,
    // 侧车自己回填的 `dry_run`，**只有明确的 `true` 才算「这次没发」**。
    // 预览的调用方（`data.js` 的 `sendPreview`）用 `sidecarConfirmedPreview` 判定；
    // 真发的调用方用它给用户看一句准确的话。缺失/怪值一律是 `false`（按「可能发了」处理）。
    dryRun: data.dry_run === true,
    visibleInClient: data.visible_in_client === true,
    detail: typeof data.detail === 'string' ? data.detail : '',
    name: typeof data.name === 'string' && data.name ? data.name : '',
    targetAccount: typeof data.target_account === 'string' ? data.target_account : '',
  }
}

/** 预览的回执里，侧车**明确**说过「这次是 dry_run」。缺字段 / `false` / `'true'` 都不算。 */
export function sidecarConfirmedPreview(answer) {
  const data = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}
  return data.dry_run === true
}

// ---------------------------------------------------------------------------
// 检索：参数怎么拼
// ---------------------------------------------------------------------------

/** 检索的缺省与上限（与侧车 `tool_search` 的 `limit or 50` 同口径）。 */
export const SEARCH_DEFAULT_LIMIT = 50
export const SEARCH_MAX_LIMIT = 200

/** 关键词归一：首尾空白去掉。**内部空白保留**——侧车是子串匹配，`"在 吗"` 就该按它去搜。 */
export function normalizeKeyword(query) {
  return typeof query === 'string' ? query.trim() : ''
}

/**
 * 拼 `search_messages` 的参数。
 *
 * 三条规矩：
 *   - `talker` **没给就不出现**：给个空串等于「不限会话」，但侧车收到 `talker: ''` 会走
 *     「不限会话」分支——两者结果一样，差别只在日志里看不出到底限定没限定。所以干脆不传。
 *   - `offset` 缺省 0，`limit` 缺省 50（与侧车一致），**显式带上**：侧车认得这两个键，
 *     带上之后「这一页是第几条到第几条」在请求里一眼可见。
 *   - 空关键词是**合法**的（侧车：留空 = 匹配范围内全部消息），但页面上「什么都没输就搜」
 *     通常不是用户本意，那一条由页面决定（见 `search.js` 的 `isSearchable`），这里不偷偷改成 '*'。
 *
 * @param {{ talker?: string, since?: number, until?: number, limit?: number, offset?: number }} [options]
 * @returns {{ keyword: string, offset: number, limit: number, talker?: string, since?: number, until?: number }}
 */
export function buildSearchArgs(query, options = {}) {
  const opts = options ?? {}
  const out = { keyword: normalizeKeyword(query), offset: 0, limit: SEARCH_DEFAULT_LIMIT }
  if (opts.talker !== undefined && opts.talker !== null && opts.talker !== '') {
    out.talker = requireTalker(opts.talker)
  }
  for (const key of ['since', 'until']) {
    const value = opts[key]
    if (value === undefined || value === null) continue
    if (!Number.isInteger(value) || value < 0) {
      throw badArgs(`${key} 必须是非负整数：${describe(value)}`, '时间窗用 unix 秒；不传就是不限。')
    }
    if (value > 0) out[key] = value
  }
  const limit = opts.limit
  if (limit !== undefined && limit !== null) {
    if (!Number.isInteger(limit) || limit <= 0 || limit > SEARCH_MAX_LIMIT) {
      throw badArgs(
        `limit 必须是 1 到 ${SEARCH_MAX_LIMIT} 之间的整数：${describe(limit)}`,
        `不传就是 ${SEARCH_DEFAULT_LIMIT} 条。`,
      )
    }
    out.limit = limit
  }
  const offset = opts.offset
  if (offset !== undefined && offset !== null) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw badArgs(`offset 必须是非负整数：${describe(offset)}`, '翻下一页时传上一页的条数。')
    }
    out.offset = offset
  }
  return out
}

// ---------------------------------------------------------------------------
// 语音转写：三种结局分开
// ---------------------------------------------------------------------------

/**
 * 一句人话里的「音频已经不在本机了」。**所有**显示这条消息的地方都从这里取，
 * 免得两处各写一句、其中一句说成「出错了」。
 */
export const VOICE_GONE_TEXT = '这段语音的音频已经不在本机了（微信清理过，找回不来）'

/**
 * 把一次转写的结局分类。**纯函数**：页面据此决定「显示文字 / 显示永久缺失 / 去下载模型 / 报错」。
 *
 * @param {{ ok?: true, text?: string } | { ok: false, error_code?: string, detail?: string, suggestion?: string }} answer
 * @param {{ modelReady?: boolean, downloading?: boolean }} [context]
 *   `modelReady: false` 时，连 `asr_unavailable` 都不必先问——页面可以直接开始下载。
 * @returns {{ kind: 'text', text: string }
 *   | { kind: 'empty' }
 *   | { kind: 'gone', detail: string }
 *   | { kind: 'not_ready', detail: string, suggestion: string, downloading: boolean }
 *   | { kind: 'failed', code: string, detail: string, suggestion: string }}
 */
export function classifyTranscribe(answer, context = {}) {
  const value = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}
  if (value.ok === true) {
    const text = typeof value.text === 'string' ? value.text.trim() : ''
    // 模型没听出字（静音、纯噪声）：这不是错误，但也不能显示成一个空气泡。
    return text ? { kind: 'text', text } : { kind: 'empty' }
  }
  const code = typeof value.error_code === 'string' && value.error_code ? value.error_code : 'tool_error'
  const detail = typeof value.detail === 'string' ? value.detail.trim() : ''
  const suggestion = typeof value.suggestion === 'string' ? value.suggestion.trim() : ''
  const kind = Object.hasOwn(TRANSCRIBE_FAILURE, code) ? TRANSCRIBE_FAILURE[code] : 'failed'
  if (kind === 'gone') return { kind, detail: detail || VOICE_GONE_TEXT }
  if (kind === 'not_ready') {
    return {
      kind,
      detail: detail || '本地语音转写模型还没就绪',
      suggestion,
      // 「已经在下载」与「还没开始」在页面上是两种状态：前者要轮询，后者要按钮。
      downloading: context.downloading === true,
    }
  }
  return { kind: 'failed', code, detail: detail || '语音转写失败', suggestion }
}

/**
 * `wechat_voice_model` 的返回值 → 页面用的模型状态。
 *
 * 侧车两种动作回的形状**不完全一样**（见 `vendor/wechat/vyra_voice.py`）：
 *   - `status` → `{ ok, deps, model_dir, hint, download: {running, done, error} }`
 *   - `download` → 模型在：`{ ok: true, model_dir, hint, download }`；
 *     开始下载 / 已在下载：`{ ok: false, status: 'downloading', download }`
 *
 * `ok: true` 是**唯一**的「可以转写了」的凭据：`ok:false` + `status:'downloading'` 不是失败，
 * 是「再等等」。下载线程报的错只出现在 `download.error` 里（它是个后台线程，抛不出来）。
 *
 * @param {unknown} answer
 * @returns {{ ready: boolean, downloading: boolean, error: string, hint: string, modelDir: string,
 *   deps: Record<string, boolean> | null, done: boolean }}
 */
export function voiceModelState(answer) {
  const value = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {}
  const download = value.download && typeof value.download === 'object' ? value.download : {}
  const error = typeof download.error === 'string' ? download.error.trim() : ''
  const ready = value.ok === true
  return {
    ready,
    // 后台线程正在跑（`running` 是权威；`done` 只说明这个线程跑完了，模型可能仍然不齐）。
    downloading: !ready && (download.running === true || value.status === 'downloading'),
    error,
    hint: typeof value.hint === 'string' ? value.hint.trim() : '',
    modelDir: typeof value.model_dir === 'string' ? value.model_dir : '',
    deps: value.deps && typeof value.deps === 'object' && !Array.isArray(value.deps) ? value.deps : null,
    done: download.done === true,
  }
}

/**
 * 下一步该调 `wechat_voice_model` 的哪个动作。
 *
 * - 已就绪 → `null`（直接去转写）；
 * - 正在下载 → `'status'`（轮询，别再点一次 download：侧车会回 `downloading`，白跑）；
 * - 下载失败过 → `'download'`（让用户再点一次「重试下载」，由页面决定什么时候点）；
 * - 其它（没模型 / 依赖缺） → `'download'`。
 *
 * 依赖缺（`deps.ok === false`）时下载模型**没有用**：缺的是 pip 包，不是权重。
 * 那种情况返回 `'blocked'`，页面如实说「缺依赖」，别让用户看着进度条空等 82 MB。
 */
export function nextVoiceModelAction(state) {
  const model = state && typeof state === 'object' ? state : {}
  if (model.ready === true) return null
  if (model.deps && model.deps.ok === false) return 'blocked'
  if (model.downloading === true) return 'status'
  return 'download'
}

/** 依赖清单里缺了哪几个（给「缺依赖」那句话用）。 */
export function missingDeps(state) {
  const deps = state && typeof state === 'object' ? state.deps : null
  if (!deps) return []
  return Object.keys(deps).filter((name) => name !== 'ok' && deps[name] !== true).sort()
}

// ---------------------------------------------------------------------------
// 跳日期：没有「之后」的光标，怎么找那一天
// ---------------------------------------------------------------------------

/**
 * `'YYYY-MM-DD'` → 那一天 00:00:00 在 Asia/Shanghai 的 unix 秒。
 *
 * 为什么不用 `new Date('2026-01-15')`：那是**按 UTC 解析**的，在东八区会落到本地 08:00，
 * 「跳日期」于是从 8 点开始，用户当天早上 7 点的消息就永远跳不到。东八区没有夏令时，
 * `Date.UTC(...) - 8h` 就是准确值，也不会随运行环境时区漂移。
 *
 * 日期与 `stats.js` 的 `dayKey` 同一套口径（都是 Asia/Shanghai 的日历日）。
 */
export function dayStartSeconds(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? '').trim())
  if (!match) {
    throw badArgs(`日期必须是 YYYY-MM-DD：收到 ${describe(day)}`, '从日期选择器里挑一天。')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  const ms = Date.UTC(year, month - 1, date)
  const check = new Date(ms)
  // 2 月 30 日这种「格式对、日子不存在」的值会被 Date 顺延到 3 月 2 日——静默换成另一天，
  // 比报错更糟：用户以为跳到了 2 月 30 日。
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) {
    throw badArgs(`这一天不存在：${day}`, '从日期选择器里挑一天。')
  }
  return Math.floor(ms / 1000) - SHANGHAI_OFFSET_SECONDS
}

/** `'YYYY-MM-DD'` 的**次日** 00:00（Asia/Shanghai）。到处用的都是严格小于，所以要这一端。 */
export function dayEndSeconds(day) {
  return dayStartSeconds(day) + DAY_SECONDS
}

/**
 * 给出了某一天的 `before_ts`：**次日 0 点**。
 *
 * 侧车 `read_history` 只支持 `before_ts`（严格小于，`create_time < ?`），一次给一页。
 * 所以「跳到某天」= 用「那一天之后」当窗口往回取一页，页首就是那天（或之后）最早的几条。
 * 严格小于次日 0 点 ⇒ 落在那天最后一秒（23:59:59）的消息也在窗口里。
 */
export function jumpWindow(day) {
  const start = dayStartSeconds(day)
  const before = start + DAY_SECONDS
  return { day, start, before }
}

/**
 * 下一次要取的窗口：从 `before` 往回拉 `stepDays` 天，但**不早于目标那天 0 点**。
 *
 * 为什么是「按天往回跳」而不是「拿 `cursor` 一页一页爬」：`cursor` 只退回「这一页最老的
 * 那条消息」，一个消息很密的会话跳三年前要爬几百页，用户只看到转圈。按天往回拉窗口，
 * 请求数是对数级的（1、2、4、8… 天）：距离 1 天 1 次、1 个月约 5 次、3 年约 11 次。
 * 「窗口第一次把目标那天圈进来」的那一轮就能命中——页首一定落在窗口内，
 * `firstAtOrAfter` 要找的是那天 0 点之后的第一条。
 *
 * 下限夹到 `start + 1` 是必须的：窗口一旦越过那天 0 点，取回来的页首会比目标还早，
 * `firstAtOrAfter` 就只会返回 `null`，循环永远命不中。`+ 1` 是因为 `before_ts` 是
 * **严格小于**：`before = start + 1` 时，正好落在那天 0 点整的那条也能取回来。
 *
 * @param {{ before: number, start: number, stepDays: number }} input
 * @returns {number} 新的 `before_ts`
 */
export function nextJumpWindow({ before, start, stepDays }) {
  const step = Number.isFinite(stepDays) && stepDays >= 1 ? Math.floor(stepDays) : JUMP_STEP_DAYS
  const pulled = before - step * DAY_SECONDS
  const floor = start + 1
  return Math.max(pulled, floor, 1)
}

/**
 * 在**时间正序**的一页里找第一条 `time >= at` 的消息。
 *
 * 页首那条早于目标时，说明这一页整个落在目标之前——`null`（页面该用 `cursor` 再往前翻）。
 * 同秒多条时取 `localId` 小的那条（与 `wechat_core._seq_of` 的同秒排序同口径），
 * 这样「跳到某天」在重复点上稳定，不会两次点出两条不同的消息。
 *
 * @param {Array<{ time: number, localId: number }>} messages
 * @param {number} at unix 秒
 * @returns {{ time: number, localId: number } | null}
 */
export function firstAtOrAfter(messages, at) {
  if (!Array.isArray(messages)) return null
  let best = null
  for (const message of messages) {
    // `Number.isFinite` 而不是 `typeof === 'number'`：`NaN` 是 number，但**它与任何数比较都是
    // `false`**——`NaN < at` 为假会让它混过「早于目标」这一关，`time === time` 也永远不成立，
    // 于是它会被当成「第一条」返回，页面拿着一条没有时间的消息去滚。这里直接把它当「永不命中」。
    // （`data.js` 已经拦掉非有限时间戳，所以这条今天走不到；但辅助函数的契约必须自己站得住。）
    if (!Number.isFinite(message?.time) || message.time < at) continue
    if (!best
      || message.time < best.time
      || (message.time === best.time && message.localId < best.localId)) {
      best = message
    }
  }
  return best
}

/**
 * 一条消息在消息流里的键。**页面渲染与跳转/高亮都用它**，两处必须同一个写法，
 * 否则「滚到那条」会滚到一个不存在的键上（页面不报错，只是没反应）。
 */
export function messageKeyOf(message) {
  return `m${message?.localId}-${message?.time}`
}

/** 跳到目标消息时给的那一圈高亮持续多久（毫秒）。 */
export const HIGHLIGHT_MS = 2400

/** 组件卸载前要清掉的定时器（`clearTimeout(id)`），没有就什么都不做。 */
export function cancelTimer(id) {
  if (id !== null && id !== undefined && typeof clearTimeout === 'function') clearTimeout(id)
}
