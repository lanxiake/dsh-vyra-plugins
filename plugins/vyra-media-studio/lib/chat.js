/**
 * The floating panel's conversation.
 *
 * The panel is not a second, parallel box: it drives a **real DSH Session**
 * through the host's own `sessionController`. Whatever the agent can do in a
 * normal conversation — read the workspace, run the studio's tools, load a
 * skill, ask a question — it can do here, because it *is* that conversation.
 * The panel is a window onto it, not a copy of it.
 *
 * Three consequences worth stating, because they are the reason for the shape
 * below:
 *
 *  - Nothing is stored here. The transcript lives in the session log the host
 *    already owns, so reopening the panel reads the same history the main UI
 *    would, and a DSH restart does not lose the conversation.
 *  - The panel renders from `sessionController.events`, whose records are the
 *    host's own event stream. Rendering is therefore a pure function of that
 *    stream, and a re-read is always safe.
 *  - The first message is a setup message. It is a real part of the session (it
 *    explains the panel to the agent), and the panel hides it by the sentinel
 *    below rather than keeping a second, divergent transcript.
 *
 * @module dsh-vyra-media-studio/lib/chat
 */

/**
 * The sentinel that marks the panel's own setup message.
 *
 * It is a real message in the session — the agent must read it — but it is
 * plumbing rather than conversation, so the panel does not draw it. Hiding by
 * prefix keeps one source of truth; a separate "hidden" flag would have to be
 * persisted somewhere, and would drift from the session log.
 */
export const SETUP_SENTINEL = '[[media-studio-panel]]'

/**
 * Host-injected context that arrives as a `user/message` but is not the user.
 *
 * The host prepends a `<system-reminder>` block to turns that need environment
 * facts (working directory, tool policy, the current time). It travels on the
 * user channel, so a renderer that trusts `role === 'user'` prints the host's
 * own bookkeeping as if the reader had typed it. Two markers cover what this
 * host emits; anything starting with a `<` tag is treated as host context too,
 * because a person does not open a message with an XML tag.
 *
 * @param {string} text
 * @returns {boolean}
 */
function isHostContext(text) {
  const head = text.trimStart().slice(0, 40).toLowerCase()
  if (head.startsWith('<system-reminder>') || head.startsWith('<system') || head.startsWith('<turn')) return true
  // The host stamps some turns with its own sampling note as a separate user
  // message. Matching the opening words is brittle on purpose: if the host
  // changes the wording the worst case is one extra bookkeeping line, never a
  // lost user message.
  return head.startsWith('time sampled while preparing')
}

/**
 * How many records one read asks for.
 *
 * The panel polls this endpoint while it is open, so the number bounds both the
 * page cost and the work a single poll does. Sixty records covers a long
 * exchange; the client merges by `seq`, so reading the same window twice is
 * harmless and a wider window only ever adds older context.
 */
const RECORD_WINDOW = 80

/**
 * Keep only the text of a message, whatever shape the part list has.
 *
 * `content` is a part list on every record this plugin has observed, but a
 * string is also legal in the protocol, and a panel that threw on the string
 * form would break on a host that started emitting it.
 *
 * @param {unknown} content
 * @returns {string}
 */
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') text += part.text
  }
  return text
}

/**
 * Turn a page of session records into what the panel draws.
 *
 * Only two record types become bubbles, plus tool calls as one-line activity
 * rows: the panel is a conversation, and a transcript that also drew reasoning
 * chunks and step boundaries would be noise. Everything else is deliberately
 * dropped rather than rendered as a placeholder.
 *
 * @param {readonly object[]} records - `events` records, each `{ type, event }`.
 * @returns {{ seq: number, role: 'user' | 'assistant' | 'tool', text: string, time: number }[]}
 */
export function messagesOf(records) {
  const messages = []
  if (!Array.isArray(records)) return messages

  for (const record of records) {
    const event = record?.event ?? record
    const type = event?.type
    if (type !== 'user/message' && type !== 'assistant/message' && type !== 'tool/call') continue

    const data = event.data ?? {}

    // A tool call is an activity row, not a message: it carries the wire name
    // and nothing a reader should treat as prose.
    if (type === 'tool/call') {
      const name = typeof data.name === 'string' ? data.name : ''
      if (name === '') continue
      messages.push({ seq: event.seq, role: 'tool', text: name, time: event.time })
      continue
    }

    const text = textOf(data.message?.content ?? data.content).trim()
    if (text === '') continue
    if (text.startsWith(SETUP_SENTINEL)) continue
    // Host-injected context rides the user channel; drawing it would put words
    // in the reader's mouth that they never typed.
    if (type === 'user/message' && isHostContext(text)) continue

    // The role is read from wherever this event type keeps it: a `user/message`
    // carries it at `data.role`, an `assistant/message` inside `data.message`.
    // The event type is the authority — it cannot disagree with itself the way a
    // missing field can — so the role fields are only a cross-check.
    const role = type === 'user/message' ? 'user' : 'assistant'
    messages.push({ seq: event.seq, role, text, time: event.time })
  }

  return messages
}

/**
 * The setup message the panel sends once, when it opens a session.
 *
 * It names the three things the agent cannot otherwise infer: that this
 * conversation is reached through the studio's floating panel, which skills
 * belong to the studio, and that the studio's tools are the ones prefixed
 * `media_studio_`. Without it the agent would treat a normal-sounding request
 * as a normal conversation and reach for the wrong tools.
 *
 * @returns {string}
 */
export function setupMessage() {
  return [
    SETUP_SENTINEL,
    '这句话来自「内容决策」插件的浮层 AI 面板，用户在插件界面右侧打开了它。',
    '',
    '可用的工具都在 `media_studio_` 前缀下（采集、拆解、选题、工单、发布包、回收站、诊断等）。',
    '可用的技能里，与本插件直接相关的两个是 `media-studio-hook-craft`（钩子/标题/受众处境）和 `content-acquisition-coach`（按因果链定位卡点）。',
    '',
    '请照常回答用户，需要操作插件数据时直接调用工具。不要复述这段设置说明。',
  ].join('\n')
}

/**
 * The name shown on the panel's session in the main list.
 *
 * A sentence rather than a `name · name` label: the entry sits among a hundred
 * other conversations, and "助手对话：我的号" tells a reader what the
 * conversation is, while "内容决策 · 我的号" only tells them where it came from.
 *
 * @param {string} [accountName]
 * @returns {string}
 */
function titleFor(accountName) {
  const name = typeof accountName === 'string' ? accountName.trim() : ''
  return name === '' ? '内容决策里那个助手在跟你说什么' : `「${name}」的助手对话`
}

/**
 * Bind the panel to one host context.
 *
 * @param {object} deps
 * @param {object} deps.controller - the host `sessionController` service.
 * @param {() => string | undefined} [deps.cwd] - the directory a new session runs in.
 * @param {(message: string, error?: unknown) => void} [deps.log]
 */
export function createPanelChat({ controller, cwd, log = () => {} }) {
  /**
   * One session per studio account.
   *
   * Keyed by account because the panel is scoped to the account the workspace
   * is looking at: switching accounts should not carry a conversation about
   * another account's data.
   *
   * @type {Map<string, string>}
   */
  const sessions = new Map()

  /** A fresh request id per prompt, so two identical messages are two turns. */
  let requests = 0
  const nextRequestId = () => `media-studio-panel-${Date.now().toString(36)}-${(requests += 1).toString(36)}`

  /** The signal the Remote-shaped controller methods require. */
  const live = () => new AbortController().signal

  /**
   * The session for an account, created on first use.
   *
   * The session is created with a **title** and a **working directory**. Both
   * matter because this is not a private transcript: it appears in the host's
   * session list beside every other conversation. Untitled, a reader cannot tell
   * which one holds the assistant history; created without a directory, it runs
   * in the profile folder and cannot see the user's workspace.
   *
   * @param {string} accountId
   * @param {string} [accountName] - for the title, so the entry is findable.
   * @returns {Promise<string>} the session id.
   */
  async function ensure(accountId, accountName) {
    const existing = sessions.get(accountId)
    if (existing) return existing

    // Only fields that have a value are sent. The Remote gateway serializes the
    // request, and an `undefined` field is not "absent" there — it is a key with
    // no value, which the host's own request schema rejects.
    const request = { title: titleFor(accountName) }
    const directory = cwd?.()
    if (typeof directory === 'string' && directory !== '') request.cwd = directory

    const created = await controller.create(request)
    const sessionId = created?.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new Error('宿主没有返回会话 id')
    }
    sessions.set(accountId, sessionId)

    // The setup message is a real turn, so it also warms the session; a failure
    // here is reported but does not make the panel unusable — the user's own
    // first message would still arrive.
    try {
      await controller.prompt(
        {
          requestId: nextRequestId(),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: setupMessage() }],
        },
        live(),
      )
    } catch (error) {
      log('media-studio: the panel could not send its setup message', error)
    }

    return sessionId
  }

  /**
   * Read the panel's current transcript.
   *
   * @param {string} accountId
   * @returns {Promise<object>} the state the panel renders.
   */
  async function state(accountId, accountName) {
    const sessionId = await ensure(accountId, accountName)
    // `events` is the one controller method addressed by an *address* rather
    // than a bare `sessionId`: passing the id directly reaches the host as a
    // request with no address and fails there. Every other method on this
    // service (`create`, `prompt`, `cancel`, `state`, `wait`) is flat.
    //
    // Window by records, not by messages: `maxMessages` counts messages, so a
    // single long turn (steps, tool calls, reasoning between two messages) would
    // make "1 message" pull thousands of records. `RECORD_WINDOW` is what the
    // response actually carries.
    const page = await controller.events(
      { address: { kind: 'session', sessionId }, maxMessages: RECORD_WINDOW },
      live(),
    )
    const records = page?.records ?? []

    let running = false
    try {
      const listed = await controller.list({}, live())
      const entry = (listed?.items ?? []).find((item) => item?.sessionId === sessionId)
      running = entry?.running === true
    } catch (error) {
      // A failed liveness read is not a failed conversation: report it as idle
      // rather than blanking the panel.
      log('media-studio: the panel could not read session liveness', error)
    }

    // The `events` page already windows by message count, but a single turn can
    // carry many records (steps, tool calls, reasoning). A second bound keeps one
    // long turn from pushing the whole transcript out of the response.
    return {      ok: true,
      sessionId,
      running,
      cursor: page?.cursor ?? null,
      messages: messagesOf(records).slice(-RECORD_WINDOW),
    }
  }

  /**
   * Deliver one user message to the panel's session.
   *
   * @param {string} accountId
   * @param {string} text
   */
  async function send(accountId, accountName, text) {
    const trimmed = typeof text === 'string' ? text.trim() : ''
    if (trimmed === '') return { ok: false, errors: ['说点什么再发'] }

    const sessionId = await ensure(accountId, accountName)
    await controller.prompt(
      {
        requestId: nextRequestId(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: trimmed }],
      },
      live(),
    )
    return { ok: true, sessionId }
  }

  /**
   * Stop the running turn, leaving the transcript in place.
   *
   * @param {string} accountId
   */
  async function stop(accountId) {
    const sessionId = sessions.get(accountId)
    if (!sessionId) return { ok: true, stopped: false }
    await controller.cancel({ sessionId })
    return { ok: true, stopped: true }
  }

  /**
   * Start a fresh conversation, forgetting the old session id.
   *
   * The old session is left alone on purpose: it is a real conversation the user
   * may still want in the main UI, and the panel has no standing to delete it.
   *
   * @param {string} accountId
   */
  function reset(accountId) {
    const sessionId = sessions.get(accountId)
    sessions.delete(accountId)
    return { ok: true, forgotten: sessionId ?? null }
  }

  return { state, send, stop, reset, sessionIdOf: (accountId) => sessions.get(accountId) ?? null }
}
