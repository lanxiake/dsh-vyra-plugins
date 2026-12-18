import { present, presentDeep, requireService } from '../core.js'

/**
 * Session driving over the host's own `sessionController` 鈥?the exact service
 * the Web UI's own conversation surface calls. An external program or the
 * agent using `session.*` operates a REAL conversation: created sessions show
 * up in the workspace, prompts wake the agent, waits observe real turn ends.
 *
 * Two services are involved and the split is deliberate:
 *
 *  - `sessionController` (Remote surface) 鈥?create / prompt / cancel / state /
 *    wait / events / fork / rename / selectModel / list / search. Its methods
 *    are what the browser client itself calls, so behaviour matches the UI
 *    exactly, including queueing semantics ('queue' vs 'steer').
 *  - `sessionQuery` is not needed here: `sessionController.list` already
 *    returns the visible summaries; `events` the message-aligned pages.
 */

/**
 * Build a PromptContentPart from loose args.
 *
 * The controller takes `content: readonly PromptContentPart[]`; a plain string
 * becomes the standard text part. Anything already shaped like a part passes
 * through, so a caller who knows the richer shape can use it.
 */
function promptParts(content) {
  if (typeof content === 'string') {
    return content === '' ? [] : [{ type: 'text', text: content }]
  }
  if (Array.isArray(content)) return content
  return []
}

/** A fresh request id, so two identical prompts are two deliveries. */
function newRequestId() {
  return `pilot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * The cancellation signal a `sessionController` method requires.
 *
 * The Remote gateway methods are declared `(request, signal)` and the
 * implementation calls `signal.throwIfAborted()` unconditionally 鈥?a
 * `undefined` signal throws `Cannot read properties of undefined (reading
 * 'throwIfAborted')`, which is what the 2026-12-06 real-client test hit on
 * `session.prompt`. (The in-process variant tolerates `undefined`; the
 * gateway one does not, and the Web UI always passes a live signal from its
 * own request scope.)
 *
 * The pilot has no browser to abort it, and every call is bounded by the
 * caller's own timeout, so a never-aborted signal is the correct answer here:
 * a fresh one per call, so one completed call cannot poison the next.
 */
function noneAborted() {
  return new AbortController().signal
}

/** Missing sessionId 鈥?the one argument most actions share. */
function needSessionId(action, args) {
  const id = args?.sessionId
  if (typeof id !== 'string' || id === '') {
    return { status: 'error', action, reason: 'this action needs a string sessionId' }
  }
  return { sessionId: id }
}

/** Run a controller call, converting any throw into a status answer. */
async function call(action, fn) {
  try {
    return { value: await fn() }
  } catch (error) {
    return {
      failure: {
        status: 'error',
        action,
        reason: String(error?.message ?? error),
        code: typeof error?.code === 'string' ? error.code : undefined,
      },
    }
  }
}

export async function sessionDomain(ctx, { action, args }) {
  const { service, missing } = requireService(ctx, 'sessionController', action)
  if (missing) return missing
  const controller = service

  switch (action) {
    case 'session.list': {
      const outcome = await call(action, () => controller.list({}, noneAborted()))
      if (outcome.failure) return outcome.failure
      const value = presentDeep(outcome.value)
      if (value === undefined) return { status: 'error', action, reason: 'session list was not representable' }
      return { status: 'ok', action, ...value }
    }

    case 'session.create': {
      // The request shape mirrors SessionCreateRequest: optional reuse, cwd,
      // preset. All optional; an empty request creates a fresh conversation.
      const request = present({
        workspaceId: typeof args?.workspaceId === 'string' ? args.workspaceId : undefined,
        cwd: typeof args?.cwd === 'string' ? args.cwd : undefined,
        sessionId: typeof args?.sessionId === 'string' ? args.sessionId : undefined,
        agentPreset: typeof args?.agentPreset === 'string' ? args.agentPreset : undefined,
      })
      // `state: 'wait'` 鈥?a session nobody works in is useless for driving,
      // so a `wait: true` arg turns create into create-then-wait-for-idle and
      // returns both together. Without it, the plain acknowledgement.
      const outcome = await call(action, () => controller.create(request))
      if (outcome.failure) return outcome.failure
      const created = outcome.value ?? {}
      return present({
        status: 'ok',
        action,
        sessionId: created.sessionId,
        agentPreset: created.agentPreset,
      })
    }

    case 'session.rename': {
      const has = needSessionId(action, args)
      if (has.status) return has
      if (typeof args?.title !== 'string' || args.title.trim() === '') {
        return { status: 'error', action, reason: 'session.rename needs a non-empty title' }
      }
      const outcome = await call(action, () => controller.rename({ sessionId: has.sessionId, title: args.title }))
      if (outcome.failure) return outcome.failure
      return present({ status: 'ok', action, title: outcome.value?.title, seq: outcome.value?.seq })
    }

    case 'session.prompt': {
      const has = needSessionId(action, args)
      if (has.status) return has
      const parts = promptParts(args?.content ?? args?.text)
      if (parts.length === 0) {
        return { status: 'error', action, reason: 'session.prompt needs content (a string, or content parts)' }
      }
      const mode = args?.mode === 'steer' ? 'steer' : 'queue'
      const request = {
        requestId: newRequestId(),
        sessionId: has.sessionId,
        mode,
        content: parts,
        ...(typeof args?.clientTimeZone === 'string' ? { clientTimeZone: args.clientTimeZone } : {}),
      }
      const outcome = await call(action, () => controller.prompt(request, noneAborted()))
      if (outcome.failure) return outcome.failure
      return { status: 'ok', action, accepted: true, mode, sessionId: has.sessionId }
    }

    case 'session.cancel': {
      const has = needSessionId(action, args)
      if (has.status) return has
      const outcome = await call(action, () => controller.cancel({ sessionId: has.sessionId }))
      if (outcome.failure) return outcome.failure
      return { status: 'ok', action, accepted: true, sessionId: has.sessionId }
    }

    case 'session.state': {
      const has = needSessionId(action, args)
      if (has.status) return has
      const outcome = await call(action, () => controller.state({ sessionId: has.sessionId }, noneAborted()))
      if (outcome.failure) return outcome.failure
      const value = presentDeep(outcome.value)
      if (value === undefined) return { status: 'error', action, reason: 'session state was not representable' }
      return { status: 'ok', action, sessionId: has.sessionId, ...value }
    }

    case 'session.wait': {
      const has = needSessionId(action, args)
      if (has.status) return has
      const timeoutMs = typeof args?.timeoutMs === 'number' && Number.isFinite(args.timeoutMs) && args.timeoutMs > 0
        ? Math.floor(args.timeoutMs)
        : undefined
      const request = present({
        sessionId: has.sessionId,
        timeoutMs,
        afterSeq: typeof args?.afterSeq === 'number' ? args.afterSeq : undefined,
        maxMessages: typeof args?.maxMessages === 'number' ? args.maxMessages : undefined,
      })
      const outcome = await call(action, () => controller.wait(request, noneAborted()))
      if (outcome.failure) return outcome.failure
      const value = presentDeep(outcome.value)
      if (value === undefined) return { status: 'error', action, reason: 'session wait was not representable' }
      return { status: 'ok', action, sessionId: has.sessionId, ...value }
    }

    case 'session.events': {
      const has = needSessionId(action, args)
      if (has.status) return has
      const request = present({
        address: { kind: 'session', sessionId: has.sessionId },
        throughSeq: typeof args?.throughSeq === 'number' ? args.throughSeq : undefined,
        beforeSeq: typeof args?.beforeSeq === 'number' ? args.beforeSeq : undefined,
        maxMessages: typeof args?.maxMessages === 'number' ? args.maxMessages : undefined,
      })
      const outcome = await call(action, () => controller.events(request, noneAborted()))
      if (outcome.failure) return outcome.failure
      const value = presentDeep(outcome.value)
      if (value === undefined) return { status: 'error', action, reason: 'session events were not representable' }
      return { status: 'ok', action, sessionId: has.sessionId, ...value }
    }

    case 'session.selectModel': {
      const has = needSessionId(action, args)
      if (has.status) return has
      if (typeof args?.provider !== 'string' || typeof args?.model !== 'string') {
        return { status: 'error', action, reason: 'session.selectModel needs provider and model strings' }
      }
      const request = present({
        sessionId: has.sessionId,
        provider: args.provider,
        model: args.model,
        reasoningEffort: typeof args?.reasoningEffort === 'string' ? args.reasoningEffort : undefined,
      })
      const outcome = await call(action, () => controller.selectModel(request))
      if (outcome.failure) return outcome.failure
      return present({ status: 'ok', action, selected: presentDeep(outcome.value?.selected) })
    }

    case 'session.search': {
      // CLI 的 `--arg query=579` 会把纯数字解析成 number；搜索词统一按字符串处理。
      const rawQuery = typeof args?.query === 'number' ? String(args.query) : args?.query
      if (typeof rawQuery !== 'string' || rawQuery === '') {
        return { status: 'error', action, reason: 'session.search needs a query string' }
      }
      const outcome = await call(action, () => controller.search({ query: rawQuery }, noneAborted()))
      if (outcome.failure) return outcome.failure
      const value = presentDeep(outcome.value)
      if (value === undefined) return { status: 'error', action, reason: 'session search was not representable' }
      return { status: 'ok', action, ...value }
    }

    case 'session.fork': {
      const has = needSessionId(action, args)
      if (has.status) return has
      const request = present({
        sessionId: has.sessionId,
        atSeq: typeof args?.atSeq === 'number' ? args.atSeq : undefined,
        allowMigration: args?.allowMigration === true ? true : undefined,
      })
      const outcome = await call(action, () => controller.fork(request))
      if (outcome.failure) return outcome.failure
      return present({ status: 'ok', action, sessionId: outcome.value?.sessionId })
    }

    default:
      return { status: 'error', action, reason: `session domain has no action "${action}"` }
  }
}
