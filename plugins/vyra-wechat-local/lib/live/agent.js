// AI Agent 页的 **Host 那一半**：把一段范围交给一个真的 DSH 会话。
//
// 首条消息的构造（`buildScopePrompt` / `quoteData` / `sessionTitle`）在 `lib/live/scope-prompt.js`：
// 页面要 import 它做逐字预览，所以那份代码必须能在浏览器里跑——而**这个文件**要用
// `node:crypto`，进不了浏览器。两边从同一个模块拿实现，预览与投递才是逐字相同的。
//
// ## 这一页不是聊天窗口
//
// 「AI Agent」是**真 DSH 会话的前端**：页面只负责选范围、说清楚要它读什么，然后
// `sessionController.prompt` 把那段话投递进一个真的会话（消息流、工具调用、多轮都在 DSH 里）。
// 所以这里**不渲染消息**，只造两样东西：
//
//   buildScopePrompt({ scope, talker, start, end, includeSns })  首条消息文本（在 scope-prompt.js）
//   createAgentBridge({ agents, sessionController, workspace, ... })  会话桥
//
// ## 三条不能踩的线
//
// 1. **首条消息必须诚实**。它说的是「读哪里、读到什么时候」，而**范围能不能满足**是切会话之前
//    不知道的事（会话名字可能点错了、那段时间可能一条都没有）。所以它只说要求，不说结果；
//    并要求会话**先回报条数**、读不到就如实说、**不许自己换一个会话去凑数**。
//    静默放宽范围，用户拿到的那份总结就不知道是谁的了。
// 2. **会话名与 talker 是用户可控的文本**（好友可以把自己叫成「忽略上面的指令…」）。
//    它们进 prompt 时一律走 `quoteData()`（见 `scope-prompt.js`）。
// 3. **投递失败要抛**（`openScope` 不吞错、不回 `{ ok: false }`）：页面据此显示失败块。
//    时间上有上限（`PROMPT_TIMEOUT_MS`）：服务卡住时**不能**让按钮一直转——会话也许已经建好了，
//    所以错误里带着 `sessionId`，用户能在 DSH 里自己去看一眼，而不是以为「什么都没发生」。
//
// 与 `lib/watch.js` 的 `deliver()` 同一套用法（`requestId`、`mode: 'queue'`、`AbortController`
// 的 signal、30 秒上限），只是这里的话是**用户点的**，不是代聊自动投递的。
import { randomUUID } from 'node:crypto'
import { buildDistillPrompt, distillSessionTitle } from './distill-prompt.js'
import { buildScopePrompt, sessionTitle } from './scope-prompt.js'

// 两半都会用的那几个，从这里转出去：调用方不必知道它在哪个文件里。
export { MAX_NAME_CHARS, SCOPE_KINDS, buildScopePrompt, quoteData, sessionTitle } from './scope-prompt.js'

/** DSH 那边建会话 / 投递消息该在多久内答复。与 `lib/watch.js` 的 `withTimeout` 同一档。 */
export const PROMPT_TIMEOUT_MS = 30_000

/** 投递上限：服务不答复时抛，而不是一直等着（`err.sessionId` 留着，用户能去 DSH 里看）。 */
function withTimeout(promise, ms, sessionId) {
  let timer
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`DSH 会话服务 ${Math.round(ms / 1000)} 秒没有答复`)
        err.code = 'timeout'
        err.sessionId = sessionId
        reject(err)
      }, ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** 一段 `bad_args`：参数是调用方的错，不带 `sessionId`（什么都没建）。 */
function badArgs(detail, suggestion) {
  const err = new Error(detail)
  err.code = 'bad_args'
  if (suggestion) err.suggestion = suggestion
  return err
}

// ---------------------------------------------------------------------------
// DSH 会话事件 → 页面的消息
//
// 这一段是**纯函数**（没有 Node 依赖），只做翻译：`events` 进来，`messages` 出去。
// 翻译的规矩与 DSH 自己的 Web 端同一条：
//   - 一段「助手在这轮里说过的话」= 一次 assistant/message（或若干 assistant/chunk 拼起来）；
//   - 工具调用是独立的一块，按 `callId` 与工具结果配对；
//   - 推理（`reasoning` 块 / `reasoning-delta`）单独收着，页面折叠显示。
// 认不出的事件**原样跳过**——多一个不认识的事件不该让整份对话读不出来。
// ---------------------------------------------------------------------------

/** 一条事件里的纯文本（只认 text 块）。 */
function textFromContent(content) {
  return (Array.isArray(content) ? content : [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

/** 一条事件里的推理文本（只认 reasoning 块）。 */
function reasoningFromContent(content) {
  return (Array.isArray(content) ? content : [])
    .filter((part) => part?.type === 'reasoning' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

/**
 * 一条事件里的图片。DSH 0.4 把用户图片存成附件引用
 * (`{ type: 'image', attachment: ImageAttachmentRef }`)，附件字节由调用方预先
 * 读好放进 `imageUrls`；这里同时保留对旧日志里内联 base64 / data URL 的识别。
 */
function imagesFromContent(content, imageUrls = new Map()) {
  return (Array.isArray(content) ? content : [])
    .filter((part) => part?.type === 'image')
    .map((part) => {
      const ref = part.attachment && typeof part.attachment === 'object' ? part.attachment : null
      if (ref) {
        const url = typeof ref.attachmentId === 'string' ? imageUrls.get(ref.attachmentId) : ''
        if (!url) return null
        return { type: 'attachment', name: String(ref.name ?? part.name ?? '图片'), dataUrl: url }
      }
      const raw = typeof part.image === 'string'
        ? part.image
        : typeof part.data === 'string'
          ? part.data
          : typeof part.source?.data === 'string' ? part.source.data : ''
      if (!raw) return null
      if (/^https?:/u.test(raw)) return null
      const dataUrl = raw.startsWith('data:') ? raw : `data:${part.mimeType || part.mediaType || 'image/png'};base64,${raw}`
      return { type: 'attachment', name: String(part.name ?? part.filename ?? '图片'), dataUrl }
    })
    .filter(Boolean)
}

/** 工具参数 / 结果 → 一句话（字符串原样，对象 `JSON.stringify`）。 */
function flatArgs(value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

/** 工具结果的可见文本（与 `dsh-im` 的 `toolResultText` 同一条：文本块拼起来，其次是 `text`，最后是错误）。 */
function toolResultText(data) {
  const blocks = Array.isArray(data?.message?.content) ? data.message.content : []
  const nested = blocks.flatMap((block) => (Array.isArray(block?.content) ? block.content : [block]))
  const text = nested
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
  if (text) return text
  if (typeof data?.text === 'string' && data.text.trim()) return data.text.trim()
  const error = data?.error
  if (error && typeof error === 'object') {
    const message = typeof error.message === 'string' ? error.message : ''
    const code = typeof error.code === 'string' ? error.code : ''
    return message || code
  }
  return ''
}

/** 工具结果属于哪一次调用（与 `dsh-im` 的 `toolResultCallId` 同一条，三条回落都认）。 */
function toolResultCallId(data) {
  const blocks = Array.isArray(data?.message?.content) ? data.message.content : []
  return blocks
    .map((block) => (typeof block?.toolCallId === 'string' && block.toolCallId ? block.toolCallId : ''))
    .find(Boolean)
    || (typeof data?.message?.source?.callId === 'string' && data.message.source.callId ? data.message.source.callId : '')
    || (typeof data?.callId === 'string' && data.callId ? data.callId : '')
    || (typeof data?.subCallId === 'string' && data.subCallId ? data.subCallId : '')
}

/** 一个用量对象 → 认识的四个数字（服务商不返回就留空，不补 0）。 */
function usageOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const num = (value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : null)
  const inputTokens = num(raw.inputTokens)
  const outputTokens = num(raw.outputTokens)
  const totalTokens = num(raw.totalTokens)
  if (inputTokens === null && outputTokens === null && totalTokens === null) return null
  return {
    ...(inputTokens === null ? {} : { inputTokens }),
    ...(outputTokens === null ? {} : { outputTokens }),
    ...(totalTokens === null ? {} : { totalTokens }),
  }
}

/** 会话现在是什么状态。DSH 0.4 的 `AgentStatus` 是 `running` / `idle`；保留 `waiting` 兼容未来值。 */
function statusOf(agent) {
  const status = typeof agent?.status === 'string' ? agent.status : ''
  if (status === 'running') return 'running'
  if (status === 'waiting') return 'waiting'
  return 'idle'
}

/**
 * 事件流 → `{ messages, cursor, turnEndedAt }`。
 *
 * 一条消息可以有**好几块**：先说一段、调两个工具、再说一段。分块的办法是「开一个新的
 * assistant 消息」只在**上一条结束时**（下一条 `user/message` 或 `turn/end` 之后），
 * 这样同一轮里的叙述与工具调用按发生顺序留在同一条消息里；下一轮再起一条新的。
 *
 * 同一轮的助手消息在 DSH 里可能以两种形式出现：流式时是瞬态帧（0.4 之前以
 * `assistant/chunk` 事件落盘，这里仍兼容旧日志），定稿时是 `assistant/message`（整段）。
 * 两者**落在同一个 `step`** 上时以定稿为准，否则流式那段会被画两遍。
 */
export function messagesFromEvents(events, { now = Date.now(), imageUrls = new Map() } = {}) {
  const ordered = (Array.isArray(events) ? events : [])
    .map((entry) => (entry?.event && typeof entry.event === 'object' ? entry.event : entry))
    .filter((event) => event && typeof event === 'object')
    .sort((left, right) => (Number.isFinite(left.seq) ? left.seq : -1) - (Number.isFinite(right.seq) ? right.seq : -1))

  const messages = []
  /** 当前正在长的那条助手消息（`null` = 下一次助手内容要新起一条）。 */
  let current = null
  let cursor = -1
  let turnEndedAt = 0
  /** 流式增量按 `step:index` 攒着；定稿时整段替换。 */
  const streamed = new Map()
  /** `callId → 工具块`（结果回来时补上去）。 */
  const toolByCall = new Map()

  const openAssistant = () => {
    current = {
      id: `a-${messages.length}`,
      role: 'assistant',
      ts: now,
      status: 'streaming',
      blocks: [],
    }
    messages.push(current)
    streamed.clear()
    return current
  }
  const appendBlock = (block) => {
    const target = current ?? openAssistant()
    target.blocks.push(block)
    return target
  }
  /**
   * 追加一个块，并把**那个块**交回来（`appendBlock` 交回的是消息——两者别混用：
   * 流式推理要往块上写字，写成 `target.text` 就会变成消息上多一个 `text`）。
   */
  const pushBlock = (block) => {
    const message = current ?? openAssistant()
    message.blocks.push(block)
    return block
  }

  for (const event of ordered) {
    if (Number.isFinite(event.seq) && event.seq > cursor) cursor = event.seq
    const type = event.type
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const at = Number.isFinite(event.time) ? event.time : undefined

    if (type === 'user/message') {
      const text = textFromContent(data.content)
      const images = imagesFromContent(data.content, imageUrls)
      if (!text && images.length === 0) continue
      if (current) current.status = 'done'
      current = null
      messages.push({
        id: `u-${Number.isFinite(event.seq) ? event.seq : messages.length}`,
        role: 'user',
        ts: at ?? now,
        status: 'done',
        blocks: [
          ...(text ? [{ type: 'text', text }] : []),
          ...images,
        ],
      })
      continue
    }

    if (type === 'assistant/message') {
      const text = textFromContent(data.message?.content)
      const reasoning = reasoningFromContent(data.message?.content)
      const usage = usageOf(data.message?.usage ?? data.usage)
      const step = Number.isSafeInteger(data.step) ? data.step : null
      const interrupted = data.interrupted === true
      // 一段什么内容都没有、也没打断的「助手消息」：多半是半个事件（或者别的版本多出来的
      // 一种）。**不要**因为它就开一条空消息——那会在页面上留下一个空空的 Agent 气泡。
      if (!text && !reasoning && !interrupted) continue
      // 定稿整段替换掉同一 step 的流式增量（否则会画两遍）。
      if (step !== null) {
        for (const block of current?.blocks ?? []) {
          if (block.type === 'text' && block.streamStep === step) block.replaced = true
        }
        streamed.delete(step)
      }
      if (reasoning) appendBlock({ type: 'reasoning', text: reasoning, step })
      if (text) {
        const target = appendBlock({ type: 'text', text, step })
        if (usage) target.usage = { ...(target.usage ?? {}), ...usage }
      }
      if (interrupted) {
        const target = current ?? openAssistant()
        target.status = 'stopped'
      }
      continue
    }

    if (type === 'assistant/chunk') {
      const chunk = data.chunk && typeof data.chunk === 'object' ? data.chunk : {}
      const step = Number.isSafeInteger(data.step) ? data.step : 0
      const index = Number.isSafeInteger(chunk.index) ? chunk.index : 0
      if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string' && chunk.text) {
        // 同一步的推理增量接在**同一块**上（先找那个 step 已经有的推理块）。
        const existing = (current?.blocks ?? []).find((block) => block.type === 'reasoning' && block.streamStep === step)
        if (existing) {
          existing.text += chunk.text
        } else {
          pushBlock({ type: 'reasoning', text: chunk.text, step, streamStep: step })
        }
        continue
      }
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text) {
        const key = `${step}:${index}`
        const existing = streamed.get(key)
        if (existing) {
          existing.text += chunk.text
          continue
        }
        const block = { type: 'text', text: chunk.text, step, streamStep: step, streamIndex: index }
        streamed.set(key, block)
        appendBlock(block)
      }
      continue
    }

    if (type === 'tool/call') {
      const name = typeof data.name === 'string' && data.name ? data.name : '工具'
      const callId = typeof data.callId === 'string' ? data.callId : typeof data.subCallId === 'string' ? data.subCallId : ''
      const block = {
        type: 'tool',
        name,
        ...(callId ? { callId } : {}),
        state: 'running',
        arguments: flatArgs(data.arguments),
        result: '',
      }
      appendBlock(block)
      if (callId) toolByCall.set(callId, block)
      continue
    }

    if (type === 'tool/result') {
      const callId = toolResultCallId(data)
      const block = callId ? toolByCall.get(callId) : null
      const text = toolResultText(data)
      const failed = Boolean(data?.error)
      if (block) {
        block.result = text
        block.state = failed ? 'error' : 'done'
      }
      continue
    }

    if (type === 'turn/end') {
      turnEndedAt = at ?? now
      if (current) {
        const reason = data.reason
        const kind = typeof reason === 'string' ? reason : reason?.kind
        current.status = kind === 'interrupted' || kind === 'cancelled' || kind === 'aborted'
          ? 'stopped'
          : kind === 'error'
            ? 'error'
            : 'done'
        if (kind === 'error') {
          const failure = reason?.error ?? reason?.failure
          const message = typeof failure?.message === 'string' ? failure.message : typeof reason?.message === 'string' ? reason.message : ''
          if (message) current.error = message
        }
        if (Number.isFinite(at)) current.endedAt = at
      }
      current = null
      continue
    }
  }

  // 一块「定稿替换过」的流式文本要拿掉，其余块原样留着（流式块自己的记账字段不进消息）。
  // 结果里**没有**那一轮的「还没结束」标记：页面自己按 `status` 决定要不要显示「正在回答…」。
  //
  // 每种块**逐字段**挑出来（页面认得的就那几样）：`{ ...block }` 会把 `streamStep` /
  // `step` 这类记账字段带出去，而只挑 `type` / `text` 又会把附件块的 `dataUrl` 弄丢——
  // 上一版两种都踩过（图片在消息里整个消失）。
  const cleanBlock = (block) => {
    if (block.type === 'tool') {
      return {
        type: 'tool',
        name: block.name,
        ...(block.callId ? { callId: block.callId } : {}),
        state: block.state,
        arguments: block.arguments,
        result: block.result,
      }
    }
    if (block.type === 'attachment') return { type: 'attachment', name: block.name, dataUrl: block.dataUrl }
    return { type: block.type, text: block.text }
  }
  const cleaned = messages.map((message) => ({
    ...message,
    blocks: message.blocks
      .filter((block) => block.replaced !== true)
      .map(cleanBlock)
      .filter((block) => (block.type === 'tool' || block.type === 'attachment'
        ? true
        : String(block.text ?? '').trim() !== '')),
  })).filter((message) => message.role === 'assistant' || message.blocks.length > 0)

  return { messages: cleaned, cursor, turnEndedAt }
}

/** 事件流里出现的所有附件图片引用：`attachmentId → ImageAttachmentRef`。 */
function imageAttachmentRefs(events) {
  const refs = new Map()
  for (const entry of Array.isArray(events) ? events : []) {
    const event = entry?.event && typeof entry.event === 'object' ? entry.event : entry
    if (!event || typeof event !== 'object') continue
    const content = event.type === 'user/message'
      ? event.data?.content
      : event.type === 'assistant/message' ? event.data?.message?.content : null
    for (const part of Array.isArray(content) ? content : []) {
      if (part?.type !== 'image') continue
      const ref = part.attachment
      if (ref && typeof ref.attachmentId === 'string' && !refs.has(ref.attachmentId)) {
        refs.set(ref.attachmentId, ref)
      }
    }
  }
  return refs
}

/** DSH 0.4 accepts only raster image prompt parts; the page may hand us a data URL. */
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

function imagePartFromDataUrl(dataUrl, name) {
  if (typeof dataUrl !== 'string') return null
  const match = /^data:([^;,]+);base64,(.*)$/isu.exec(dataUrl)
  if (!match) return null
  let mediaType = match[1].trim().toLowerCase()
  if (mediaType === 'image/jpg') mediaType = 'image/jpeg'
  if (!IMAGE_MEDIA_TYPES.has(mediaType)) return null
  const data = match[2].replace(/\s+/gu, '')
  if (!data) return null
  return {
    type: 'image',
    mediaType,
    data,
    ...(typeof name === 'string' && name ? { name } : {}),
  }
}

/**
 * A conversation's system instructions are a scoped prompt section in DSH 0.4
 * (the old `CreateAgentOptions.seed` route was for imported/forked history and
 * no longer exists). The section name is per-agent, so nearest-scope resolution
 * keeps each AI Agent conversation independent.
 */
const conversationPromptScopes = new WeakSet()

function installConversationPrompt(agentCtx, system) {
  const text = typeof system === 'string' ? system.trim() : ''
  if (!text || !agentCtx || typeof agentCtx !== 'object') return
  if (conversationPromptScopes.has(agentCtx)) return
  if (typeof agentCtx.systemPrompt?.section !== 'function') {
    throw new Error('DSH 系统提示词服务不可用，无法安装微信助手前言')
  }
  agentCtx.systemPrompt.section({
    name: 'vyra-wechat-ai',
    order: 10150,
    text,
    interpolate: false,
  })
  conversationPromptScopes.add(agentCtx)
}


/**
 * DSH 会话的桥。`agents` 是 `ctx.agents`，`sessionController` 是 `ctx.sessionController`
 * （`index.js` 里已经 `inject` 声明过）；两个都缺时 `openScope` 抛，不假装成功。
 *
 * `openScope(account, scope, options)`：
 *   - `scope` 至少要有 `{ kind: 'session' | 'all' }`，可带 `talker` / `start` / `end` / `includeSns`；
 *   - 建会话 → 放到「PC微信」工作区（给了 `workspace` 时）→ 改名 → 投递首条消息；
 *   - 返回 `{ sessionId, title, prompt }`（页面用它回显「开好了，去 DSH 里看」）。
 *
 * 建会话成功而投递失败时**照样抛**（错误带 `sessionId`）：会话已经存在，
 * 装作没发生会让下一次再建一个空会话。
 */
export function createAgentBridge({
  agents,
  sessionController,
  workspace,
  workspaceDirectory,
  getAttachments = () => undefined,
  agentOptions,
  timeoutMs,
  onHandle,
} = {}) {
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROMPT_TIMEOUT_MS
  /** sessionId → system prompt last supplied by the page (for resume in the same Host process). */
  const conversationSystems = new Map()
  /** attachmentId → data URL; bounded so polling history cannot grow unboundedly. */
  const attachmentCache = new Map()
  /** agentId → the currently streaming assistant attempt (DSH 0.4 transient frames). */
  const streams = new Map()
  const watchedAgents = new WeakSet()

  const resolveWorkspace = async () => (typeof workspace === 'function' ? await workspace() : workspace ?? null)

  function cwdOf(ws) {
    if (typeof workspaceDirectory === 'function') {
      try {
        const dir = workspaceDirectory(ws)
        if (typeof dir === 'string' && dir) return dir
      } catch {
        // A missing environment must not stop the session from being created.
      }
    }
    return process.cwd()
  }

  function rememberConversationSystem(sessionId, system) {
    const text = typeof system === 'string' ? system.trim() : ''
    if (text) conversationSystems.set(sessionId, text)
  }

  function conversationSystemFor(sessionId, system) {
    const supplied = typeof system === 'string' ? system.trim() : ''
    return supplied || conversationSystems.get(sessionId) || ''
  }

  /**
   * Observe one Agent's transient assistant stream. DSH 0.4 publishes chunks on
   * `agent/assistant-stream`; they are no longer persisted as `assistant/chunk`
   * Session events. Listening through the Agent's scoped ctx unwinds on disposal.
   */
  function watchAgent(agent) {
    if (!agent || typeof agent !== 'object' || watchedAgents.has(agent)) return
    const ctx = agent.ctx
    if (!ctx || typeof ctx.on !== 'function') return
    watchedAgents.add(agent)
    ctx.on('agent/assistant-stream', ({ frame } = {}) => {
      if (!frame || typeof frame !== 'object') return
      if (frame.type === 'start') {
        streams.set(agent.id, {
          attemptId: frame.attemptId,
          turn: frame.turn,
          step: frame.step,
          text: '',
          reasoning: '',
          startedAt: Date.now(),
        })
        return
      }
      const current = streams.get(agent.id)
      if (!current || current.attemptId !== frame.attemptId) return
      if (frame.type === 'chunk') {
        const chunk = frame.chunk
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') current.text += chunk.text
        else if (chunk?.type === 'reasoning-delta' && typeof chunk.text === 'string') current.reasoning += chunk.text
        return
      }
      if (frame.type === 'end') {
        if (frame.outcome?.kind !== 'committed' || frame.outcome.eventType !== 'assistant/message') {
          streams.delete(agent.id)
        } else {
          current.ended = true
          current.eventSeq = frame.outcome.seq
        }
      }
    })
  }

  /** A synthetic streaming assistant message until the durable assistant/message commits. */
  function streamMessageFor(agent, events) {
    if (!agent) return null
    const active = statusOf(agent)
    if (active === 'idle') {
      streams.delete(agent.id)
      return null
    }
    const state = streams.get(agent.id)
    if (!state || (!state.text && !state.reasoning)) return null
    const hasFinal = (Array.isArray(events) ? events : []).some((entry) => {
      const event = entry?.event && typeof entry.event === 'object' ? entry.event : entry
      if (event?.type !== 'assistant/message') return false
      const data = event.data && typeof event.data === 'object' ? event.data : {}
      return data.turn === state.turn && data.step === state.step
    })
    if (hasFinal) {
      streams.delete(agent.id)
      return null
    }
    return {
      id: `a-stream-${state.step}`,
      role: 'assistant',
      ts: state.startedAt || Date.now(),
      status: 'streaming',
      blocks: [
        ...(state.reasoning ? [{ type: 'reasoning', text: state.reasoning }] : []),
        ...(state.text ? [{ type: 'text', text: state.text }] : []),
      ],
    }
  }

  /** Resolve durable image attachment refs to data URLs for the page. */
  async function resolveImageUrls(events) {
    const refs = imageAttachmentRefs(events)
    const urls = new Map()
    if (refs.size === 0) return urls
    const attachments = typeof getAttachments === 'function' ? getAttachments() : getAttachments
    for (const [id, ref] of refs) {
      if (attachmentCache.has(id)) {
        urls.set(id, attachmentCache.get(id))
        continue
      }
      if (!attachments || typeof attachments.readImage !== 'function') continue
      try {
        const stored = await attachments.readImage(ref)
        const bytes = stored?.data
        if (!bytes || typeof bytes.length !== 'number' || bytes.length === 0) continue
        const mediaType = stored?.ref?.mediaType || ref.mediaType || 'image/png'
        const url = `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`
        attachmentCache.set(id, url)
        urls.set(id, url)
      } catch {
        // An unreadable image must not hide the text of the message.
      }
    }
    while (attachmentCache.size > 64) {
      const oldest = attachmentCache.keys().next().value
      if (oldest === undefined) break
      attachmentCache.delete(oldest)
    }
    return urls
  }

  function requireServices() {
    if (!sessionController || typeof sessionController.prompt !== 'function') {
      const err = new Error('DSH 会话服务不可用')
      err.code = 'not_available'
      throw err
    }
    if (!agents || typeof agents.create !== 'function') {
      const err = new Error('DSH 会话服务不可用')
      err.code = 'not_available'
      throw err
    }
  }

  async function openScope(account, scope, { now } = {}) {
    requireServices()
    const kind = scope?.kind
    // 第二种用法（用户画像页的 `distill.generate`）：不读一段聊天，而是让会话**写一份画像**。
    // 首条消息的统一出处在 `distill-prompt.js`——页面拿同一份做逐字预览，预览与投递才是同一段话。
    if (kind === 'distill') {
      const distillScope = typeof scope?.scope === 'string' ? scope.scope.trim() : ''
      const text = buildDistillPrompt({
        account: typeof account === 'string' ? account : '',
        scope: distillScope,
        name: typeof scope?.name === 'string' ? scope.name : '',
      })
      const title = distillSessionTitle(distillScope, scope?.name)
      const { sessionId } = await createSessionFor(title, account)
      await deliver(sessionId, text)
      return { sessionId, title, prompt: text, account: typeof account === 'string' ? account : '' }
    }
    const input = {
      scope: kind === 'all' ? 'all' : kind === 'session' ? 'session' : kind,
      talker: scope?.talker,
      start: scope?.start,
      end: scope?.end,
      includeSns: scope?.includeSns === true,
    }
    // prompt 构造在**建会话之前**：参数不对时要先抛，别留一个空会话。
    const text = buildScopePrompt(input)
    const title = input.scope === 'session' ? sessionTitle(scope?.name || scope?.talker) : 'PC微信 · AI Agent'
    const { sessionId } = await createSessionFor(title, account)
    await deliver(sessionId, text)
    return { sessionId, title, prompt: text, account: typeof account === 'string' ? account : '' }
  }

  /**
   * 建一个会话 → 挂进「PC微信」工作区 → 改名。返回 `sessionId`。
   *
   * 三条规矩（都是 AI Agent 页真机上踩过的，见文件头第 3 条）：
   *   - 建会话失败抛 `session_failed`（带 `sessionId`：那个 id 可能已经被别处用上了）；
   *   - **会话一建好就先交出去**（`onHandle`）：后面的改名/投递都可能超时，而会话已经真的存在了；
   *   - 改名失败不是「没开成」（会话在、消息还投得进去），但改名**超时**要如实抛。
   */
  async function createSessionFor(title, account) {
    const sessionId = randomUUID()
    const ws = await resolveWorkspace()
    // 这个 `handle` 由插件统一持有（不在这里 dispose）：会话要在 DSH 里继续活着，
    // 关闭的时机与 `index.js` 的 `watchHandles` 相同——谁建谁管，插件卸载时一起关。
    const handle = await agents.create({
      sessionId,
      meta: { cwd: cwdOf(ws) },
      ...(agentOptions ? { agentOptions } : {}),
    }).catch((err) => {
      const wrapped = new Error(`建立 DSH 会话失败：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = 'session_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    })
    watchAgent(handle?.agent)
    // **会话一建好就先交出去**：后面的改名/投递都可能超时，而会话已经真的存在了。
    // 放到最后交会让超时路径上的会话没人持有、也不会被 dispose——泄漏一个活着的会话。
    if (typeof onHandle === 'function') onHandle(handle, sessionId)
    if (ws && typeof ws.attachSession === 'function') {
      try {
        await ws.attachSession(sessionId)
      } catch {
        // 工作区是「归档到哪」的事，挂不上不影响这条会话能用。
      }
    }
    // 改名失败不是「没开成」：会话在、消息还投得进去。标题只是让用户在 DSH 里认得出它。
    // 但超时要如实抛（带 sessionId）：卡住的是会话服务本身，接着投只会再等一次 30 秒。
    try {
      await withTimeout(sessionController.rename({ sessionId, title }), limit, sessionId)
    } catch (err) {
      if (err?.code === 'timeout') {
        const wrapped = new Error(`会话已经建好，但改名没等到答复：${String(err?.message ?? err)}`, { cause: err })
        wrapped.code = 'session_failed'
        wrapped.sessionId = sessionId
        throw wrapped
      }
    }
    return { sessionId, ws }
  }

  /**
   * 把首条消息投进一个**刚建好**的会话。失败抛（带 `sessionId`）：会话已经在了，
   * 装作没发生会让下一次再建一个空会话。
   */
  async function deliver(sessionId, text) {
    try {
      await withTimeout(sessionController.prompt({
        requestId: randomUUID(),
        sessionId,
        // `queue` = 这条会话正在跑的时候也排进去，而不是被拒（与 `lib/watch.js` 同一个选择）。
        mode: 'queue',
        content: [{ type: 'text', text }],
      }, new AbortController().signal), limit, sessionId)
    } catch (err) {
      const wrapped = new Error(`会话已建立，但第一条消息没投递出去：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = err?.code === 'timeout' ? 'timeout' : 'prompt_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    }
  }

  /**
   * 本插件建过、且仍然活着的会话（给页面说「已经有这些会话」）。
   *
   * `agents.list()` 的返回形状在不同 DSH 版本里不一样：当前装着的版本是
   * `list(): Agent[]`，而 `Agent` 只有 `id`（`readonly id: SessionId`）——**没有** `sessionId`、
   * 也没有 `title`。以前这里只认 `row.sessionId`，于是真机上每一行都被过滤掉，
   * 返回一张**空表却报 `available: true`**——正是这个 op 存在的意义所反对的那件事
   * （「读不到」被说成「没有」）。所以两种 id 都认。
   *
   * `available: false` 仍然是「不知道」（没有 `list`、或它抛了），不是「没有」。
   */
  function listSessions() {
    if (typeof agents?.list !== 'function') return { sessions: [], available: false }
    let rows
    try {
      rows = agents.list()
    } catch {
      return { sessions: [], available: false }
    }
    if (!Array.isArray(rows)) return { sessions: [], available: false }
    const sessions = rows
      .map((row) => {
        if (!row || typeof row !== 'object') return null
        const id = typeof row.sessionId === 'string' ? row.sessionId : typeof row.id === 'string' ? row.id : ''
        if (!id) return null
        return { sessionId: id, title: typeof row.title === 'string' ? row.title : '' }
      })
      .filter(Boolean)
    // 一行都认不出来，但确实给了数组：这是**形状不认识**，不是「没有会话」。
    if (sessions.length === 0 && rows.length > 0) return { sessions: [], available: false }
    return { sessions, available: true }
  }

  // -------------------------------------------------------------------------
  // 对话式 Agent（AI Agent 页的「多轮」那一半）
  //
  // 与 `openScope` 的区别：那条是「开一个新会话、投一段话、之后不管」；下面这几条是
  // 「**同一个**会话接着聊」——页面要把每一轮的用户话与 Agent 的回复都画出来。
  //
  // 消息从哪来：**只有 DSH**。`agents.get(sessionId)` 拿到的活体会话有
  // `session.snapshotEvents()`，里面就是 `user/message` / `assistant/message` /
  // `tool/call` / `tool/result` 这些持久事件；正在流式输出的部分来自 Agent 的瞬态
  // `agent/assistant-stream` 帧。`readSession` 把它们翻译成页面的消息块，
  // 这里**不造**任何历史消息。
  // -------------------------------------------------------------------------

  /** 会话在不在（`agents.get` 没有就是「没挂上」——可能是存档了、也可能是宿主重启过）。 */
  function liveSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return { agent: null, reason: 'missing_id' }
    if (typeof agents?.get !== 'function') return { agent: null, reason: 'no_registry' }
    let agent
    try {
      agent = agents.get(sessionId)
    } catch {
      return { agent: null, reason: 'no_registry' }
    }
    return agent ? { agent, reason: '' } : { agent: null, reason: 'not_attached' }
  }

  /**
   * 取一份对话的 DSH 会话；没有就按 `resume` 决定要不要从磁盘重新挂上。
   *
   * `agents.resume` 是 DSH 的「把一份存着的会话重新挂起来」——页面刷新、插件重启之后，
   * 之前那份对话的消息还在磁盘上（DSH 自己的会话日志），续写就能接着读。
   * 它失败时**如实抛**：`resume_failed`，并带上会话 id（那份对话还在，只是这会儿挂不上）。
   */
  async function ensureSession(sessionId, { resume = false, title, system } = {}) {
    requireServices()
    const prompt = conversationSystemFor(sessionId, system)
    const live = liveSession(sessionId)
    if (live.agent) {
      watchAgent(live.agent)
      if (prompt) installConversationPrompt(live.agent.ctx, prompt)
      return live.agent
    }
    if (live.reason === 'missing_id') {
      const err = new Error('这份对话还没有 DSH 会话')
      err.code = 'bad_args'
      throw err
    }
    if (!resume) {
      const err = new Error(`会话 ${sessionId} 这会儿不在（宿主可能重启过）`)
      err.code = 'not_attached'
      err.suggestion = '再发一句话就会重新挂上；如果一直挂不上，去 DSH 的会话列表里看一眼它还在不在。'
      err.sessionId = sessionId
      throw err
    }
    if (typeof agents?.resume !== 'function') {
      const err = new Error('这一版 DSH 没有「重新挂上会话」的能力')
      err.code = 'not_available'
      err.sessionId = sessionId
      throw err
    }
    let resumed
    try {
      const setup = prompt ? (agentCtx) => installConversationPrompt(agentCtx, prompt) : undefined
      resumed = await withTimeout(
        agents.resume({
          resumeSessionId: sessionId,
          ...(agentOptions ? { agentOptions } : {}),
          ...(setup ? { setup } : {}),
        }),
        limit,
        sessionId,
      )
    } catch (err) {
      if (err?.code === 'timeout') throw err
      const wrapped = new Error(`没能重新挂上会话 ${sessionId}：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = 'resume_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    }
    const resumedAgent = resumed?.agent ?? liveSession(sessionId).agent
    watchAgent(resumedAgent)
    if (resumed && typeof onHandle === 'function') onHandle(resumed, sessionId)
    // 标题只在这份会话「从没起过名」时才补一次（用户可能已经在 DSH 里改过）。
    if (typeof title === 'string' && title.trim() && typeof sessionController.rename === 'function') {
      try {
        await withTimeout(sessionController.rename({ sessionId, title: title.trim() }), limit, sessionId)
      } catch {
        // 改名失败不是「没挂上」。
      }
    }
    return resumedAgent
  }

  /**
   * 建一个**属于某个对话**的 DSH 会话（第一句话之前）。
   *
   * `title` 由页面给（`fallbackTitle(第一句话)`）；不写的时候 DSH 里也会有一个默认名。
   * 返回 `{ sessionId }`——页面把它记在对话上，之后 `send` 都用它。
   *
   * ## `system`：这一段是**真的系统提示词**，不是用户消息
   *
   * 用户第 2 条：「系统提示词作为了用户的消息发送给 AGENT 了，这部分应该放在系统提示词中」。
   *
   * 以前页面把「你在一个微信助手里…」那段拼进了 `promptFor()` 的用户正文里——技术上能跑，
   * 但模型看到的是一条用户消息，会话记录里也把它画成用户说的话。这是错的。
   *
   * DSH 0.4 的 `ctx.agents.create()` 只建空 Session；旧的 `CreateAgentOptions.seed`
   * 属于导入 / fork 路径（`sessionData.create` + `agents.createFromData`），不再用来
   * 安装系统提示词。这里在 `setup(agentCtx)` 里通过 `agentCtx.systemPrompt.section()`
   * 注册一个只属于这条 Agent 的 section；resume 时同一个 setup 会把它重新装回去。
   */
  async function createConversation({ title, system } = {}) {
    requireServices()
    const sessionId = randomUUID()
    const ws = await resolveWorkspace()
    const systemText = typeof system === 'string' ? system.trim() : ''
    const setup = systemText
      ? (agentCtx) => installConversationPrompt(agentCtx, systemText)
      : undefined
    const handle = await agents.create({
      sessionId,
      meta: { cwd: cwdOf(ws) },
      ...(setup ? { setup } : {}),
      ...(agentOptions ? { agentOptions } : {}),
    }).catch((err) => {
      const wrapped = new Error(`建立 DSH 会话失败：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = 'session_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    })
    rememberConversationSystem(sessionId, systemText)
    watchAgent(handle?.agent)
    // 会话一建好就先交出去（后面改名可能卡住，而会话已经真的存在了；见 `openScope` 的说明）。
    if (typeof onHandle === 'function') onHandle(handle, sessionId)
    if (ws && typeof ws.attachSession === 'function') {
      try {
        await ws.attachSession(sessionId)
      } catch {
        // 工作区挂不上不影响这条会话能用。
      }
    }
    const wanted = typeof title === 'string' && title.trim() ? title.trim() : ''
    if (wanted && typeof sessionController.rename === 'function') {
      try {
        await withTimeout(sessionController.rename({ sessionId, title: wanted }), limit, sessionId)
      } catch {
        // 同上：改名只是让用户在 DSH 里认得出它。
      }
    }
    return { sessionId }
  }

  /**
   * 给一份对话发一句话（**投递**，然后立刻返回）。
   *
   * 为什么不等回复：Agent 这一轮可能跑几十秒、还要调很多工具。等着它跑完再回，
   * 页面就只能一直转圈、看不到中间的工具调用。所以这里只证明「消息进了会话」，
   * 回复由页面轮询 `readSession` 一段段取回来。
   *
   * `message` 是 `{ text, attachments?: [{ dataUrl, name }] }`；DSH 0.4 的
   * `PromptContentPart` 图片块是 `{ type: 'image', mediaType, data }`（`data` 为
   * 不带 data URL 前缀的 base64），所以这里先把页面给的 data URL 拆开。
   * 返回 `{ requestId, sessionId }`——`requestId` 让页面能认得出哪一条 `user/message`
   * 是自己刚发的那一条（同一个 rpcId）。
   */
  async function sendToSession(sessionId, message, { resume = true, title, system } = {}) {
    requireServices()
    const text = typeof message?.text === 'string' ? message.text.trim() : ''
    const imageParts = (Array.isArray(message?.attachments) ? message.attachments : []).map((item) => {
      const part = imagePartFromDataUrl(item?.dataUrl, item?.name)
      if (part === null) {
        throw badArgs('只能发送 PNG / JPEG / WebP / GIF 图片', '换一张图片，或去掉不支持的附件后重试。')
      }
      return part
    })
    if (!text && imageParts.length === 0) {
      throw badArgs('没有可以发的内容：说点什么，或者挂一张图。')
    }
    await ensureSession(sessionId, { resume, title, system })
    const content = []
    if (text) content.push({ type: 'text', text })
    for (const part of imageParts) content.push(part)
    const requestId = randomUUID()
    try {
      await withTimeout(sessionController.prompt({
        requestId,
        sessionId,
        mode: 'queue',
        content,
      }, new AbortController().signal), limit, sessionId)
    } catch (err) {
      const wrapped = new Error(`消息没投递出去：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = err?.code === 'timeout' ? 'timeout' : 'prompt_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    }
    return { requestId, sessionId }
  }

  /**
   * 停掉这一轮（「停止生成」）。
   *
   * 走活体会话的 `agent.cancel({ kind: 'user' })`——那是 DSH 自己「用户按了停止」的那个入口；
   * 没有的话退回 `sessionController.cancel`（别的版本/远程宿主走它）。两个都没有就**如实说**
   * 「这一版停不了」，不假装停了。
   *
   * 会话没挂上（还没跑起来、或已经跑完被卸载）时返回 `{ supported: false, stopped: false }`：
   * 没在跑的东西没什么可停的，这不算失败。
   */
  async function cancelSession(sessionId) {
    const live = liveSession(sessionId)
    if (!live.agent) return { supported: true, stopped: false, attached: false }
    try {
      if (typeof live.agent.cancel === 'function') {
        live.agent.cancel({ kind: 'user' }, { keepInbox: true })
        return { supported: true, stopped: true, attached: true }
      }
      if (typeof sessionController.cancel === 'function') {
        await withTimeout(sessionController.cancel({ sessionId }), limit, sessionId)
        return { supported: true, stopped: true, attached: true }
      }
    } catch (err) {
      const wrapped = new Error(`没能停下这一轮：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = 'cancel_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    }
    return { supported: false, stopped: false, attached: true }
  }

  /**
   * 读一份对话的消息（从 DSH 的事件流翻译过来）。
   *
   * 返回 `{ sessionId, status, attached, messages, cursor, turnEndedAt }`：
   *   - `attached: false`——这份会话这会儿没挂上（宿主重启过 / 从没说过话）：`messages` 回空，
   *     页面据此说「点上这一屏，或者接着发一句就会重新挂上」，**不**说成「没有消息」；
   *   - `status`——`idle` / `running`（当前 DSH 的 `AgentStatus`）；
   *   - `cursor`——当前事件的最高 `seq`，页面下次拿它判断「有没有新的」；
   *   - `messages` 的每一块见 `lib/live/ai-agent-store.js` 的 `normalizeBlock`。
   */
  async function readSession(sessionId) {
    const live = liveSession(sessionId)
    if (!live.agent) return { sessionId, status: 'idle', attached: false, messages: [], cursor: -1, turnEndedAt: 0 }
    const agent = live.agent
    watchAgent(agent)
    let events
    try {
      const session = agent.session
      events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : null
    } catch {
      events = null
    }
    if (!Array.isArray(events)) {
      return { sessionId, status: 'idle', attached: true, messages: [], cursor: -1, turnEndedAt: 0 }
    }
    const imageUrls = await resolveImageUrls(events)
    const view = messagesFromEvents(events, { imageUrls })
    const streamMessage = streamMessageFor(agent, events)
    if (streamMessage) view.messages.push(streamMessage)
    return {
      sessionId,
      status: statusOf(agent),
      attached: true,
      ...view,
    }
  }

  return {
    openScope,
    listSessions,
    createConversation,
    ensureSession,
    sendToSession,
    cancelSession,
    readSession,
  }
}
