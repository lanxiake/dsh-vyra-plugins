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
//   createAgentBridge({ agents, sessionController })            { openScope, listSessions }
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
export function createAgentBridge({ agents, sessionController, workspace, agentOptions, timeoutMs, onHandle } = {}) {
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROMPT_TIMEOUT_MS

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
    const sessionId = randomUUID()
    const ws = typeof workspace === 'function' ? await workspace() : workspace ?? null
    // 这个 `handle` 由插件统一持有（不在这里 dispose）：会话要在 DSH 里继续活着，
    // 关闭的时机与 `index.js` 的 `watchHandles` 相同——谁建谁管，插件卸载时一起关。
    const handle = await agents.create({
      sessionId,
      meta: { cwd: ws?.path ?? process.cwd() },
      ...(agentOptions ? { agentOptions } : {}),
    }).catch((err) => {
      const wrapped = new Error(`建立 DSH 会话失败：${String(err?.message ?? err)}`, { cause: err })
      wrapped.code = 'session_failed'
      wrapped.sessionId = sessionId
      throw wrapped
    })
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
    return { sessionId, title, prompt: text, account: typeof account === 'string' ? account : '' }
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

  return { openScope, listSessions }
}
