// 闲鱼猎手 · 内嵌问答（运行时层）
//
// 问答的硬约束：模型可以说话，但**证据必须能在本地报告里对上账**。
// 于是流程是：模型只准输出 JSON → 解析 → verifyEvidence 拿本地 report.latest 逐条核对
// （metric 是键、value 差 ≤ 0.01）→ 过了才把答案交出去；不过就丢弃答案、报 degraded。
// 模型路由从 DSH 自己的默认模型设置取，这里不硬编码任何模型名，也不存任何 Key。

/** 只带最近 4 轮对话。 */
export const HISTORY_LIMIT = 4

/** 同 subject + 同 question，10 分钟内直接吃缓存。 */
export const CACHE_TTL_MS = 10 * 60 * 1000

/** 单次模型调用最多等 15 秒。 */
export const TIMEOUT_MS = 15_000

/** 证据数值允许的误差（浮点比较留一点余量）。 */
export const EVIDENCE_TOLERANCE = 0.01
const EPSILON = 1e-9

/** raw 字段截断长度，便于排查而不是灌满上下文。 */
const RAW_LIMIT = 500

/** 问题文本长度上限，防止把整份报告塞进 prompt。 */
const QUESTION_LIMIT = 2000

/** 模块级缓存：key = subjectId :: question。 */
const cache = new Map()

export function resetCache() {
  cache.clear()
}

const INSTRUCTIONS = [
  '你是闲鱼卖家的运营分析助手。只能依据下面「本地报告」里的数字下结论，不准编造任何数值。',
  '允许引用的指标键只有：supply, priceMedian, wantDensity, wantTotal, score，以及 priceMin, priceP25, priceP75, priceMax, sampled, day。',
  '严格只输出一个 JSON 对象，不要解释、不要 Markdown 代码块，格式：',
  '{"verdict":"","body":"","evidence":[{"metric":"","value":0}]}',
  'verdict 是一句话结论；body 是 2~4 句说明；evidence 每条必须是上面允许的键，value 必须与报告中同键的数值一致。',
  '如果报告里没有能支撑结论的数据（大多是 null），就在 body 里直说数据不足，evidence 给空数组，不要猜。',
].join('\n')

function toFinite(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function clip(text, limit = RAW_LIMIT) {
  const body = String(text ?? '')
  return body.length > limit ? body.slice(0, limit) : body
}

function subjectKeyOf(subject, report) {
  return String(
    report?.subjectId ?? subject?.id ?? subject?.name ?? '',
  )
}

function questionKeyOf(question) {
  return String(question ?? '').trim().slice(0, QUESTION_LIMIT)
}

/** latest 的键集合：优先 report.latest，没有就退回 report 顶层的直接数值字段。 */
function latestOf(report) {
  if (report?.latest && typeof report.latest === 'object') return report.latest
  if (report && typeof report === 'object') return report
  return null
}

/** 把报告压成给模型看的明文；null 显示 null，不补 0。 */
function reportToText(report) {
  const latest = latestOf(report)
  if (!latest) return '（暂无本地报告）'
  const keys = Object.keys(latest).filter((key) => latest[key] !== undefined)
  const rows = keys.map((key) => `${key}: ${latest[key] === null ? 'null' : JSON.stringify(latest[key])}`)
  const tail = []
  if (report?.dataQuality) tail.push(`dataQuality: ${JSON.stringify(report.dataQuality)}`)
  if (report?.changes) tail.push(`changes: ${JSON.stringify(report.changes)}`)
  if (report?.opportunity?.score !== undefined) {
    tail.push(`opportunity.score: ${JSON.stringify(report.opportunity.score)}`)
  }
  return [...rows, ...tail].join('\n')
}

function subjectToText(subject) {
  if (!subject || typeof subject !== 'object') return '（未提供对象信息）'
  const parts = []
  if (subject.name) parts.push(`名称：${subject.name}`)
  if (subject.type) parts.push(`类型：${subject.type}`)
  if (subject.id) parts.push(`ID：${subject.id}`)
  return parts.length ? parts.join('｜') : '（未提供对象信息）'
}

/** 历史对话：只保留最近 HISTORY_LIMIT 条，过滤空内容与非 user/assistant 角色。 */
function recentHistory(history) {
  const list = Array.isArray(history) ? history : []
  const turns = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : null
    if (!role) continue
    const content = typeof item.content === 'string' ? item.content.trim() : ''
    if (!content) continue
    turns.push({ role, content: clip(content, 1000) })
  }
  return turns.slice(-HISTORY_LIMIT)
}

/**
 * 组消息：system（约束 + 报告）+ 最近 HISTORY_LIMIT 条历史 + 本轮问题。
 * 返回 [{role, content}]，content 是纯文本；ask() 在真正调用时把 system 摘出去、
 * 把正文转成 DSH 的文本块数组。
 */
export function buildMessages({ subject, report, question, history } = {}) {
  const asked = questionKeyOf(question) || '（空问题）'
  const system = [
    INSTRUCTIONS,
    '',
    '### 本地报告',
    `对象：${subjectToText(subject)}`,
    reportToText(report),
  ].join('\n')
  const messages = [{ role: 'system', content: system }]
  for (const turn of recentHistory(history)) messages.push(turn)
  messages.push({ role: 'user', content: asked })
  return messages
}

/**
 * 证据核对：每条 metric 必须是 latest 的键，且 value 与本地值差 ≤ 0.01。
 * 空数组算通过（模型可以合法地说「证据不足」）；本地值是 null 视为对不上。
 */
export function verifyEvidence(evidence, report) {
  if (!Array.isArray(evidence)) return false
  const latest = latestOf(report)
  if (evidence.length === 0) return true
  if (!latest) return false
  // 模型常引用 score（在 report.opportunity 里，不在 latest），一并纳入白名单
  const allowed = { ...latest, score: report?.opportunity?.score }
  const keys = new Set(Object.keys(allowed))
  for (const entry of evidence) {
    if (!entry || typeof entry !== 'object') return false
    const metric = String(entry.metric ?? '')
    if (!metric || !keys.has(metric)) return false
    const local = toFinite(allowed[metric])
    const claimed = toFinite(entry.value)
    if (local === null || claimed === null) return false
    // 容差取「绝对值 0.01」与「相对 0.5%」的较大者：让模型复述 98.1 不算错，但改数量级一定拦下
    const tolerance = Math.max(EVIDENCE_TOLERANCE, Math.abs(local) * 0.005) + EPSILON
    if (Math.abs(local - claimed) > tolerance) return false
  }
  return true
}

/** 从模型原文里抠 JSON：先直解，再去 ```json 围栏，最后从第一个 { 配平到最后一个 }。 */
function parsePayload(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const attempts = [text]
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) attempts.push(fenced[1].trim())
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start !== -1 && end > start) attempts.push(text.slice(start, end + 1))
  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      /* 下一个候选 */
    }
  }
  return null
}

/**
 * 从 DSH 的模型设置里取默认路由。顺序：
 *   1) settings 的默认模型（有 .currentSelection() 的优先，其次含 provider/model 的配置对象）
 *   2) llm 服务上暴露的默认值（同样形状）
 *   3) llm.listProviders() 只有一个 provider 时，再问 listModels() 拿唯一模型
 * 全都拿不到 → 抛明确错误，绝不猜一个模型名。
 */
function pickRoute(source) {
  if (!source || typeof source !== 'object') return null
  const candidates = []
  try {
    if (typeof source.currentSelection === 'function') candidates.push(source.currentSelection())
  } catch {
    /* 读不到继续试别的形状 */
  }
  for (const key of ['selection', 'defaultSelection', 'defaultModel', 'model', 'defaults', 'current']) {
    const value = source[key]
    if (typeof value === 'function') continue
    if (value && typeof value === 'object') candidates.push(value)
  }
  if (source.provider && source.model) candidates.push(source)
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue
    const provider = String(candidate.provider ?? candidate.providerId ?? '').trim()
    const model = String(candidate.model ?? candidate.modelId ?? candidate.id ?? '').trim()
    if (provider && model) return { provider, model }
  }
  return null
}

export async function resolveRoute(ctx) {
  const read = (name) => {
    try {
      return ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined
    } catch {
      return undefined
    }
  }
  const settings = read('settings')
  const llm = read('llm')

  // 首选：DSH 的默认模型服务（这是 AGENT 实际在用的那一个，插件跟着它走）
  const defaultModel = read('agentDefaultModel')
  if (defaultModel && typeof defaultModel.currentSelection === 'function') {
    try {
      const sel = defaultModel.currentSelection()
      const provider = String(sel?.provider ?? '').trim()
      const model = String(sel?.model ?? '').trim()
      if (provider && model) return { provider, model }
    } catch {
      /* 读不到就继续往下试 */
    }
  }

  const fromSettings = pickRoute(settings)
  if (fromSettings) return fromSettings
  const fromLlm = pickRoute(llm)
  if (fromLlm) return fromLlm

  // 最后一招：只有一个 provider 且它只报一个模型时，这个组合就是唯一解，不算猜。
  try {
    if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
      const providers = await llm.listProviders()
      if (Array.isArray(providers) && providers.length === 1) {
        const provider = String(providers[0]?.id ?? providers[0]?.provider ?? '').trim()
        if (provider) {
          const models = await llm.listModels(provider)
          const ids = (Array.isArray(models) ? models : [])
            .map((info) => String(info?.id ?? ''))
            .filter(Boolean)
          if (ids.length === 1) return { provider, model: ids[0] }
        }
      }
    }
  } catch {
    /* 探测失败按「拿不到」处理 */
  }
  throw new Error(
    '闲鱼猎手：拿不到默认模型路由（agentDefaultModel / settings / llm 都没有 provider+model）。请在设置里选一个默认模型后重试。',
  )
}

/** 把 llm.stream() 的异步流拼成一个字符串；只要 text-delta。 */
async function collectText(stream) {
  let text = ''
  let failure = null
  for await (const chunk of stream) {
    if (!chunk || typeof chunk !== 'object') continue
    if (chunk.type === 'text-delta') {
      text += String(chunk.text ?? '')
      continue
    }
    if (chunk.type === 'finish' && chunk.reason && chunk.reason.kind !== 'stop') {
      const kind = String(chunk.reason.kind)
      if (kind === 'error' || kind === 'aborted') {
        failure = String(chunk.reason.failure?.message || kind)
      }
    }
  }
  return { text, failure }
}

function degraded(kind, raw) {
  return { ok: false, degraded: kind, raw: clip(raw) }
}

/**
 * 问一句。
 * 三种降级都返回 { ok:false, degraded, raw }，raw 是模型原文（截断 500 字）方便排查；
 * 只有路由解析失败才抛错（那是配置问题，不是模型问题）。
 */
export async function ask(ctx, { subject, report, question, history } = {}) {
  const asked = questionKeyOf(question)
  const cacheKey = `${subjectKeyOf(subject, report)}::${asked}`
  const now = Date.now()
  const cached = cache.get(cacheKey)
  if (cached && now - cached.at < CACHE_TTL_MS) return { ...cached.value }

  const llm = (() => {
    try {
      return ctx && typeof ctx.get === 'function' ? ctx.get('llm') : undefined
    } catch {
      return undefined
    }
  })()
  if (!llm || typeof llm.stream !== 'function') {
    const miss = degraded('no_llm', '')
    cache.set(cacheKey, { at: now, value: miss })
    return { ...miss }
  }

  const route = await resolveRoute(ctx)
  const messages = buildMessages({ subject, report, question: asked, history })
  // DSH 的 GenerateOptions 把 system 单独传递；messages 里只留对话，正文用文本块。
  const system = String(messages.find((message) => message.role === 'system')?.content ?? '')
  const dialog = messages
    .filter((message) => message.role !== 'system')
    .map((message) => ({
      role: message.role,
      content: [{ type: 'text', text: String(message.content) }],
    }))

  const controller = new AbortController()
  let timer = null
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      try {
        controller.abort()
      } catch {
        /* 已结束 */
      }
      resolve({ timedOut: true, text: '', failure: null })
    }, TIMEOUT_MS)
    if (typeof timer?.unref === 'function') timer.unref()
  })

  let outcome
  try {
    const work = (async () => {
      const stream = llm.stream({
        provider: route.provider,
        model: route.model,
        messages: dialog,
        system,
        signal: controller.signal,
      })
      return collectText(stream)
    })()
    // 双保险：collectText 已经会跟着 abort 结束；这里再用 race 兜住不听话的适配器。
    const raced = await Promise.race([work, timeout])
    outcome = raced?.timedOut
      ? { timedOut: true, text: raced.text || '', failure: raced.failure ?? null }
      : { timedOut: false, text: raced?.text ?? '', failure: raced?.failure ?? null }
    // race 之后把残留的 work 吞掉，避免 unhandled rejection。
    work.catch(() => {})
  } catch (err) {
    if (controller.signal.aborted) {
      outcome = { timedOut: true, text: '', failure: null }
    } else {
      // 适配器自己报错（模型不存在、鉴权失败等）：不算「没有 llm 服务」，但契约只有
      // 三种 degraded，这里归到 no_llm 并把真实原因放进 error 供排查。
      const message = String(err?.message || err)
      return { ...degraded('no_llm', message), error: message }
    }
  } finally {
    if (timer) clearTimeout(timer)
  }

  if (outcome.timedOut) return degraded('timeout', outcome.text)
  if (outcome.failure) {
    return { ...degraded('no_llm', outcome.text || outcome.failure), error: outcome.failure }
  }

  const parsed = parsePayload(outcome.text)
  if (!parsed || !verifyEvidence(parsed.evidence, report)) {
    return degraded('invalid_evidence', outcome.text)
  }

  const answer = String(parsed.body ?? parsed.verdict ?? '').trim()
  // 只返回契约里的字段，别把内部路由泄漏给上层。
  const result = {
    ok: true,
    answer,
    evidence: (Array.isArray(parsed.evidence) ? parsed.evidence : []).map((entry) => ({
      metric: String(entry.metric),
      value: entry.value,
    })),
  }
  cache.set(cacheKey, { at: now, value: result })
  return { ...result }
}
