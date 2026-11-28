// 把 `lib/sidecar.js` 抛出的 `SidecarError` 还原成侧车的错误信封。
//
// 为什么要在 Node 侧再还原一次：`app.py` 的失败出口都是
// `{ok:false, error_code, detail, stage, suggestion}`，但侧车协议把工具结果包成文本块，
// 走到 `sidecar.js` 时只剩一条 `SidecarError(message = 那段文本)`。不还原就等于把
// 页面唯一能用来决策的 `error_code` / `suggestion` / `stage` 全扔掉。
//
// **文本有两条来路，两条都得认**（这是第一版漏掉的那条）：
//   1. 工具**返回** `_fail(...)` 的 dict → `sidecar.py` 用 `json.dumps` 包成一段 JSON 文本，
//      所以 message 是纯 JSON 信封；
//   2. 工具**抛异常** → `sidecar.py:144,147` 走 `app.format_tool_error(e)`，产出
//      `ERROR: {类型名}: {detail}`（另见 `sidecar.py:111,114,168,196` 的 `ERROR: …` 字面量）。
//      这条才是大多数失败的真实形态，而且**不带** error_code。
//
// 这是**纯函数**：只读 `err.message`，不依赖侧车实例，所以 Task 5 的 `data.js`
// 可以直接 import 它，不必再写一遍。

/** 侧车错误信封的字段；只搬这几个，别的键不往外漏。 */
/**
 * 对外的信封字段。
 *
 * `suggestion_original` / `suggestion_generic` 是**附属说明**，不是新契约：写到路由响应里时
 * 由 `pickEnvelope` 顺手带上（`suggestion` 只有一个，两句原文都留着，免得「按场景挑一句」
 * 时把另一句丢掉——复审 I4）。`isErrorEnvelope` 仍只认前五个键，判断不受影响。
 *
 * `sessionId` 是 **DSH 会话 id**，不是侧车的字段：`agent.open` 在「会话建好了、第一条消息没
 * 投进去」时把它挂在异常上，页面靠它说「会话可能已经建好了」（复审 C5）。以前它在这里被
 * 丢掉，于是 `OpenReport` 那句提示**在真页面上永远不出现**，用户点「再试一次」又多一个空会话。
 * 只在有值时才带出去（`ISSUED_OPTIONAL_KEYS`）。
 */
export const ENVELOPE_KEYS = [
  'ok',
  'error_code',
  'detail',
  'suggestion',
  'stage',
  'suggestion_original',
  'suggestion_generic',
  'sessionId',
]

/** 可以「有才带」的字段：不是每个失败都有（没有会话的失败不该冒充「已经建好了」）。 */
const OPTIONAL_KEYS = new Set(['sessionId'])

/** 判断一个值是不是侧车的失败信封。 */
export function isErrorEnvelope(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && value.ok === false
}

/** 只取信封里的标准字段（`ok` 固定为 false）。 */
export function pickEnvelope(value) {
  const envelope = value && typeof value === 'object' ? value : {}
  const out = { ok: false }
  for (const key of ENVELOPE_KEYS) {
    if (key === 'ok') continue
    if (OPTIONAL_KEYS.has(key)) {
      // 空串 / 非字符串一律当成「没有」：页面判的就是 `typeof === 'string' && 非空`。
      if (typeof envelope[key] === 'string' && envelope[key]) out[key] = envelope[key]
      continue
    }
    if (envelope[key] !== undefined) out[key] = envelope[key]
  }
  return out
}

// ---------------------------------------------------------------------------
// `ERROR: <TypeName>: <detail>` 的还原
//
// 码表**移植自 vendor**（不发明），三处来源同一口径：
//   - `vendor/wechat/mcp_stdio.py:30` 的 `STAGE_BY_CODE`（规格要求的五个码，就是这张表）；
//   - `vendor/wechat/mcp_stdio.py:40` 的 `FIX_SUGGESTIONS`（同样的五条建议）；
//   - `vendor/wechat/app.py:204` 的 `_code_of()` 里可判定的中文片段。
// 类型名只认 `wechat_core.EnvError` / `UnknownTalker`——它们是 `mcp_stdio.py` 里
// 唯一被**按类型**分类的两个（其余类型一律 `internal_error`）。
// ---------------------------------------------------------------------------

/** 错误码 → 卡在哪一道（`mcp_stdio.py` 的 `STAGE_BY_CODE`）。 */
export const STAGE_BY_CODE = {
  env_not_ready: 'env',
  target_not_found: 'target',
  bad_args: 'args',
  not_archived: 'data',
  internal_error: 'internal',
}

/** 错误码 → 给用户看的可操作建议（`mcp_stdio.py` 的 `FIX_SUGGESTIONS`）。 */
export const FIX_SUGGESTIONS = {
  env_not_ready: '微信没就绪。请先打开微信并登录、点开一个会话，然后重试。',
  target_not_found: '请先用本服务的会话列表工具拿到确切名字，或直接传 wxid / 群号。',
  bad_args: '请检查参数名与取值；枚举类参数只接受 schema 里列出的那几个值。',
  not_archived: '这条消息不在归档里。撤回防护要先启动守护（`--daemon`）才会留存历史。',
  internal_error: '工具内部出错（多半是 bug）。请把 detail 原文反馈给开发者。',
}

/** 异常类型名 → 错误码（只认 mcp_stdio.py 按类型分类的那两个）。 */
const CODE_BY_TYPE = {
  EnvError: 'env_not_ready',
  UnknownTalker: 'target_not_found',
}

/**
 * 从 detail 文本里**只**认「环境未就绪」这一条 —— 移植 `app.py:_code_of()` 的第一条分支。
 *
 * 为什么只留这一条、**不**移植 `未找到` / `为空` 那几条通用分支：
 * 上游 `_code_of()` 是先查一堆**更具体**的分支（`菜单里未找到` → `menu_not_found`、
 * `未找到要引用的消息` → `quote_not_found`、`未找到微信 4.x 数据目录` → `env_not_ready`），
 * 才轮到通用分支。只搬通用那条会把「菜单里未找到」判成 `target_not_found`，页面于是照着
 * 「请先用会话列表工具拿到确切名字」去让用户核对会话名——而会话根本没问题。
 *
 * Live 页面走的路径上侧车只会抛 `EnvError` / `UnknownTalker`，两者按**类型名**已能判准；
 * 其余一切落到 `internal_error` 与通用建议，原文照旧留在 detail 里。
 */
function codeOfDetail(detail) {
  const d = String(detail ?? '')
  if (/环境前置检查|窗口前置检查|找不到微信主窗口/.test(d)) return 'env_not_ready'
  if (/数据目录/.test(d)) return 'env_not_ready' // app.py 的 ini/注册表/默认路径落空那几条，都指这条
  return null
}

/** 按 `ERROR: …` 的内部文本判码，并把码/阶段/建议补齐。 */
function envelopeForErrorText(inner) {
  // 形如 `EnvError: 详情…`。类型名允许以 Error 结尾（`EnvError` 本身就以 Error 结尾，
  // 别再要求「Error 之后紧跟冒号」，那条正则会把 `EnvError:` 读成类型 `Env`）。
  const match = /^([A-Za-z_][\w.]*):\s*([\s\S]*)$/.exec(inner)
  const typeName = match ? match[1] : ''
  const text = match ? match[2].trim() : inner.trim()
  const byType = Object.hasOwn(CODE_BY_TYPE, typeName) ? CODE_BY_TYPE[typeName] : null
  const code = byType ?? codeOfDetail(text) ?? 'internal_error'
  return {
    ok: false,
    error_code: code,
    detail: text || inner.trim(),
    stage: STAGE_BY_CODE[code],
    suggestion: FIX_SUGGESTIONS[code],
  }
}

/**
 * 把侧车的一段失败文本解析成信封；认不出就 `null`（由 `envelopeFromError` 兜底）。
 * 认的是纯 JSON 信封，以及 `ERROR: <TypeName>: <detail>` 两种形态。
 */
export function parseErrorText(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (isErrorEnvelope(parsed)) return parsed
    } catch {
      // 不是 JSON，继续看下面的 ERROR: 形态
    }
  }
  if (trimmed.startsWith('ERROR: ')) {
    // 只认 `ERROR: `（带空格）：源码里那几处字面量都是这个形态。
    return envelopeForErrorText(trimmed.slice('ERROR: '.length))
  }
  return null
}

/**
 * 工具层的码：这些是 `sidecar.py` / 工具**自己**的音讯，message 里不带任何信封。
 *
 * 子进程层的码（`not_running` / `exited` / `timeout` / `stopped` / `spawn_failed` /
 * `aborted` / `bad_initialize` / `start_failed` / `bad_response`）**不在这里**：它们要么原文
 * 就是一句人能读的话（进 `detail`，不该被当成码），要么是客户端自己的状态。
 */
export const TOOL_ERROR_CODES = new Set(['tool_error', 'internal_error', 'bad_args'])

/** 认得出、但原文不该进 `detail` 的客户端侧码（原文另给一句可读的说明）。 */
const CLIENT_CODE_DETAIL = {
  not_running: '微信侧车没在运行',
  stopped: '微信侧车已停止',
  exited: '微信侧车已退出',
  spawn_failed: '微信侧车启动失败',
  start_failed: '微信侧车启动失败',
  bad_initialize: '微信侧车没有返回工具清单',
  aborted: '这次请求被取消了',
}

/** `{ sessionId }` 或 `{}`：异常上挂着的会话 id，只认非空字符串（`.worktrees` 的 C5）。 */
function sessionOf(err) {
  return typeof err?.sessionId === 'string' && err.sessionId ? { sessionId: err.sessionId } : {}
}

/**
 * 从 `err.code` 直接还原信封：**码优先，message 次之**。
 *
 * 为什么要有这一步：`data.js` 的 `once()` 会在 message 前面补一句中文（「读取会话列表失败」
 * 这类上下文），补完的文本就不再以 `ERROR: ` 开头——只按 message 判的话，
 * `not_running` / `timeout` 这类**没有信封**的 `SidecarError` 会掉进 `internal_error` 兜底，
 * 页面于是把「侧车没在运行」显示成「工具内部出错（多半是 bug）」，用户被指去反馈一个
 * 根本不存在的 bug。**码本来就在 err 上**，没有理由再从文本里猜。
 *
 * - `tool_error` / `internal_error` / `bad_args` 是工具层的码：码本身没有信息量，交给 message 解析；
 * - `env_not_ready` / `target_not_found` / `not_archived` 这三个侧车码按码表补齐 stage 与建议；
 * - 其余可读的客户端码给一句固定的 detail，原文仍留在 `err.cause` / 调用方的日志里。
 *
 * ## 异常上**挂着**的 `error_code`（`media.js` 的 `failureOf`、`data.js` 的 `failureError`）
 *
 * 那种形态是「工具信封的码 + 异常自己的 `err.code`（通常是 `tool_error`）」。要是只按 `err.code`
 * 判，`env_not_ready` 会被 `tool_error` 盖掉、路由只能回 500。
 *
 * 但它**只该盖过 `tool_error`**——收窄的理由：
 *   - 已经认得出的客户端码（`not_running` 等）有自己的可读 detail，比一个顺带挂上来的
 *     `error_code` 更可信，不能被它顶掉；
 *   - 挂上来的码本身没有桥到你的人话（`tool_error` / `internal_error`）时，码不带来任何信息，
 *     这时候**丢掉它自带的 `suggestion`** 纯属损失。
 */
function envelopeFromCode(err) {
  const code = typeof err?.code === 'string' ? err.code : ''
  const carried = typeof err?.error_code === 'string' && err.error_code ? err.error_code : ''
  const suggestion = typeof err?.suggestion === 'string' && err.suggestion.trim() ? err.suggestion.trim() : ''
  // `sessionId` 走**同一条**归属规则：这个异常一路还原下去都带着它（复审 C5）。
  // 只在真有值时才加——下面几个分支各拼一份新对象，逐处补容易漏（`prompt_failed` / `timeout`
  // 都走过这一路，两处都漏过一次）。
  const errSession = sessionOf(err)

  // ① 挂着的码是「有信息量的具体码」、而 `err.code` 只是工具层的笼统码：以挂着的为准。
  //    另外两个情形也走这一条（都发生在「码不在码表里」时）：
  //
  //    - `code === carried` 且异常**带着自己的 suggestion**：那是「桥 / 包装层把一个失败信封
  //      还原成异常」的形状（`rpc.js` 的 `agent.open`：`{ ok:false, error_code, suggestion }`
  //      → 一个带 `code` + `error_code` + `suggestion` 的异常）。不收这一条的话，`session_failed`
  //      这类新码会掉到 `return null`，**建议就丢了**（终审 C2）；
  //    - `code === carried` 且码**不在码表里**：码本身有信息（`image_missing` / `export_empty`），
  //      与 `tool_error` 那种「码不带来任何信息」的情形不是一回事。
  //
  //    反例（必须**不**走这一条）：媒体失败是 `err.code = 'env_not_ready'` + `error_code` 同值 +
  //    侧车原话的 suggestion——那要走 ③ 的「媒体场景」分支（码表的建议 + `suggestion_original`）。
  //    收宽了会把它拽到 ①，侧车原话就丢了（`media.test.js` 的「失败的状态码」钉着它）。
  const specific = carried && !TOOL_ERROR_CODES.has(carried)
  // 「码表里有这个码」= 它有自己的 stage 或自己的可读 detail；那种码有自己的说法，不能被一个
  // 同值的 `error_code` 顶掉（见上面反例）。
  const mapped = Object.hasOwn(STAGE_BY_CODE, carried) || Object.hasOwn(CLIENT_CODE_DETAIL, carried)
  const takesCarried = specific && (!code || code === 'tool_error'
    || (code === carried && (suggestion !== '' || !mapped)))
  if (takesCarried) {
    const stage = typeof err.stage === 'string' && err.stage ? err.stage : STAGE_BY_CODE[carried]
    const detail = String(err.message ?? carried).trim() || carried
    return {
      ok: false,
      ...errSession,
      error_code: carried,
      detail,
      ...(stage ? { stage } : {}),
      ...errSession,
      // 建议文案在这里**不挑**：把异常自带的那句塞进 `suggestion`，由 `envelopeFromError`
      // 按场景决定最终对外的 `suggestion`（媒体场景换成码表那句，原话挪到 `suggestion_original`）。
      ...(suggestion ? { suggestion } : FIX_SUGGESTIONS[carried] ? { suggestion: FIX_SUGGESTIONS[carried] } : {}),
      // 「原话」= 异常自带的那一句，与上面的 `suggestion` **分别**记下来：媒体那一半要拿它判
      // 「侧车原话 vs 侧车的码表句」——`failureOf` 给 `SidecarError` 的 `code` 就是信封的码，
      // 于是 `suggestion` 与它同值，只看 `suggestion` 分不出来源。
      ...(suggestion ? { suggestion_original: suggestion } : {}),
      // 码表句另存一份、并记下「本出口已挑好结论」（`picked`）；`envelopeFromError` 据此
      // 不再按 `stage` 重挑一遍。
      ...(FIX_SUGGESTIONS[carried] ? { suggestion_generic: FIX_SUGGESTIONS[carried] } : {}),
      picked: true,
    }
  }

  if (!code || TOOL_ERROR_CODES.has(code)) {
    // ② 挂着的码自己也没桥到人话：码不带来信息，**但它的 suggestion 不能丢**。
    if (carried && TOOL_ERROR_CODES.has(carried) && suggestion) {
      return {
        ok: false,
        error_code: code && code !== 'bad_args' ? code : carried,
        detail: String(err.message ?? carried).trim() || carried,
        ...errSession,
        suggestion,
      }
    }
    // `bad_args` 是**本仓库自己**抛的「请求方给的东西不对」（`rpc.js` / `time-range.js` 的
    // `badArgs`）：那一句 suggestion 是**能照做的下一步**（「自定义范围最多 400 天：…分成几段看」），
    // 比任何码表句都具体。以前这里一律丢掉，页面上只剩「这两个日期用不了：…」却不说怎么办
    // （终审 C6 一带就是这样发现它的：超长范围的理由说得清，办法却被吞了）。
    // 侧车的 `bad_args`（码表里的工具层码）不借此开口——那句话不是给用户看的。
    if (code === 'bad_args' && suggestion) {
      return {
        ok: false,
        error_code: 'bad_args',
        detail: String(err.message ?? 'bad_args').trim() || 'bad_args',
        ...errSession,
        suggestion,
      }
    }
    return null
  }
  const stage = STAGE_BY_CODE[code]
  if (stage) {
    return {
      ok: false,
      error_code: code,
      detail: String(err.message ?? code).trim() || code,
      ...errSession,
      stage,
      suggestion: suggestion || FIX_SUGGESTIONS[code],
    }
  }
  if (Object.hasOwn(CLIENT_CODE_DETAIL, code)) {
    // ③ 认得出的客户端码：用它的可读 detail，**不让挂着的码顶掉**。
    return {
      ok: false,
      error_code: code,
      detail: CLIENT_CODE_DETAIL[code],
      ...(suggestion ? { suggestion } : {}),
    }
  }
  return null
}

/**
 * catch 路径的统一入口。
 *
 * 1. 抛出来的本身就是信封 → `pickEnvelope`；
 * 2. `err.code` 是**明确的**码（见 `envelopeFromCode`）→ 按码还原，不再看 message；
 * 3. `err.message` 能解析（JSON 信封 / `ERROR:` 文本）→ 带上还原出的码与建议；
 * 4. 其它 `SidecarError`（`timeout` 等）→ 用它自带的 `code`；
 * 5. 兜底 `internal_error` / `stage: 'internal'` —— **原文一律留在 detail 里，绝不丢**。
 */
export function envelopeFromError(err) {
  // `sessionId` 只在真有值时才带出去：空串会让页面把「没建成的失败」判成「会话可能已经建好」。
  const errSession = sessionOf(err)
  if (err && typeof err === 'object') {
    if (isErrorEnvelope(err)) {
      const picked = pickEnvelope(err)
      if (picked.error_code) return picked
    }
    const fromCode = envelopeFromCode(err)
    if (fromCode) {
      /**
       * 建议文案的取舍：**媒体场景用码表那句**，其余场景侧车原话优先。
       *
       * 为什么分场景：侧车对媒体给的原话是「运行 wechat-mcp.exe --image-key」——一句让用户去
       * 敲命令的话，比码表的「打开微信并登录、点开一个会话」更窄，也更不像「下一步该做什么」；
       * 而页面对 `env_not_ready + stage:media` 另有 §6.1 文案（「先在微信里点开一张图」），
       * 码表句只作兜底。反过来，非媒体场景侧车原话通常比通用句具体，两条都留着。
       * 唯一不变的是：**两者都不丢**——没被选中的那句存进 `suggestion_original` /
       * `suggestion_generic`，再经 `pickEnvelope` 收成对外契约允许的键。
       *
       * 注意 `envelopeFromCode` 三个出口的 `suggestion` **已经是挑好的结论**：工具的
       * `tool_error` 出口用的是码表句，`SidecarError` 出口用的是异常自己那句。这里再按
       * `stage` 挑一遍，等于拿码表句盖掉它自己的结论——「失败的状态码」那条
       * （409 + `stage:'media'` + 侧车原话）以前就是这么红的。所以判据是**两句是否不同**：
       * 相同时什么都不用挪。
       */
      const original = typeof err.suggestion === 'string' && err.suggestion.trim() ? err.suggestion.trim() : ''
      const codeTable = FIX_SUGGESTIONS[fromCode.error_code] ?? ''
      const out = pickEnvelope(fromCode)
      if (original && codeTable && original !== codeTable) {
        // 媒体场景：**先看 `err.stage`**（`media.js` 的 `failureOf` 设的是侧车的 stage）；
        // `envelopeFromCode` 的 `stage` 只在异常没带 stage 时才从码表补，顶替不了它。
        if (fromCode.stage === 'media' || err.stage === 'media') {
          // 媒体：对外的 `suggestion` 用码表那句（更像「下一步做什么」），侧车原话挪到 `_original`。
          out.suggestion = codeTable
          if (original !== out.suggestion) out.suggestion_original = original
        } else {
          // 非媒体：侧车原话通常比通用句具体，优先它；码表句留作备选。
          out.suggestion = original
          out.suggestion_generic = codeTable
        }
      } else if (original && !codeTable) {
        // 码表里没有这一条：异常那几句都没被挑过（`envelopeFromCode` 原样交出来），对用户
        // 就说它；码表句不存在，也就没有第二句可留。
        out.suggestion = original
      }
      return out
    }
    const text = typeof err.message === 'string' ? err.message : ''
    const parsed = parseErrorText(text)
    // 解析出来的信封已带好码/阶段/建议（纯 JSON 信封自带这几项，`ERROR:` 形态由码表补齐）。
    // 异常上挂着的 `sessionId` 仍然要带出去：那是**这次调用**的会话，与文本里写了什么无关。
    if (parsed) return { ...pickEnvelope(parsed), ...errSession }
    if (text.trim()) {
      const code = typeof err.code === 'string' && err.code ? err.code : 'internal_error'
      return { ok: false, error_code: code, detail: text.trim(), ...errSession }
    }
  }
  const code = err?.code && typeof err.code === 'string' ? err.code : 'internal_error'
  // `prompt_failed` / `session_failed` 这两个码没有进码表，走到这里；它们的 `sessionId`
  // 恰恰是最要紧的（会话建好了、消息没投进去）——复审 C5。
  return {
    ok: false,
    error_code: code,
    detail: String(err?.message ?? err ?? '未知错误'),
    ...(typeof err?.sessionId === 'string' && err.sessionId ? { sessionId: err.sessionId } : {}),
  }
}
