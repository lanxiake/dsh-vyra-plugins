/**
 * The floating assistant panel.
 *
 * It is registered in `shell.overlay` rather than drawn inside the studio page
 * because `main` sits inside the shell's scroll container: a `fixed` element
 * there is at the mercy of whatever ancestor establishes a containing block,
 * while `shell.overlay` is the frame-wide layer the shell itself provides for
 * exactly this.
 *
 * The panel is *not* a second assistant. Backing it is a real DSH Session, read
 * through `/chat/state`; this file only draws that transcript and delivers what
 * the user types. Nothing is accumulated here that the host does not already
 * own, so reopening the panel reads the same history.
 *
 * The launcher is always present while the plugin is enabled — see the note
 * below on why gating it on the studio page was a mistake.
 *
 * @module dsh-vyra-media-studio/client/panel
 */

import { createElement as h, useCallback, useEffect, useRef, useState } from 'react'

import { get, post } from '../api.js'

/**
 * Whether the studio page is currently on screen.
 *
 * The launcher is **not** gated on the studio page being on screen. An earlier
 * version tried that: the page published its mount state into a module-level
 * store and the overlay subscribed. It was the wrong trade — it coupled two
 * slot registrations that the host mounts independently, and when the two ended
 * up in different module instances the assistant simply never appeared, with
 * nothing in the console to say why. An assistant that is sometimes invisible is
 * worse than one that is always one click away.
 */

/** How often the open panel asks for new records. */
const POLL_MS = 1400

/** 历史会话列表里的时间：短格式，空值不显示。 */
function assistTimeText(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n)
  const p = (x) => String(x).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Shared floating-window geometry (identical across the three Vyra assistants). */
const MIN_WIDTH = 384
const MIN_HEIGHT = 432
const EDGE = 12
const DOCK = 24
// 旧版存下来的尺寸（320×360）重新打开还是小的：版本号不匹配就按新默认尺寸重新落位。
const BOX_VERSION = 2

function initialBox() {
  const viewportWidth = typeof window === 'undefined' ? 1200 : (window.innerWidth || 1200)
  const viewportHeight = typeof window === 'undefined' ? 800 : (window.innerHeight || 800)
  const width = Math.max(MIN_WIDTH, Math.min(648, Math.round(viewportWidth * 0.48)))
  const height = Math.max(MIN_HEIGHT, Math.min(744, Math.round(viewportHeight * 0.8)))
  return {
    left: Math.max(EDGE, viewportWidth - width - DOCK),
    top: Math.max(EDGE, viewportHeight - height - DOCK - 56),
    width,
    height,
  }
}

function clampBox(next) {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const width = Math.max(MIN_WIDTH, Math.min(next.width, viewportWidth - EDGE * 2))
  const height = Math.max(MIN_HEIGHT, Math.min(next.height, viewportHeight - EDGE * 2))
  return {
    left: Math.max(EDGE, Math.min(next.left, viewportWidth - width - EDGE)),
    top: Math.max(EDGE, Math.min(next.top, viewportHeight - height - EDGE)),
    width,
    height,
  }
}

/** The unified assistant icon used by every Vyra floating launcher/window. */
function AssistIcon({ size = 15 }) {
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': 'true', focusable: 'false', className: 'va-icon',
  },
  h('path', { d: 'M12 2.5l2.1 6.4 6.4 2.1-6.4 2.1L12 19.5l-2.1-6.4L3.5 11l6.4-2.1z' }),
  h('path', { d: 'M19 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z' }))
}

/**
 * Hide the panel's own setup/context rows inside the embedded host transcript.
 *
 * The host renders our setup message as a context row. It is plumbing for the
 * model, not something the reader wrote, so the panel hides any row carrying
 * our sentinel or non-user source label. Rows already in old sessions (created
 * before context injection) are caught by their opening sentence too.
 */
function hideSetupRows(container, markers) {
  if (!container) return () => {}
  const hide = () => {
    const nodes = container.querySelectorAll('[data-slot="conversation.chat.node"], [data-message-bubble], [data-context-source]')
    for (const node of nodes) {
      if (!node || node.nodeType !== 1) continue
      let row = null
      if (node.matches && node.matches('[data-slot="conversation.chat.node"]')) row = node
      else if (node.closest) row = node.closest('[data-slot="conversation.chat.node"]') || node.closest('[data-message-bubble]')
      if (!row) continue
      const sourceEl = row.querySelector('[data-context-source]')
      const sourceText = sourceEl
        ? `${sourceEl.getAttribute('data-context-source') || ''} ${sourceEl.textContent || ''}`
        : ''
      const text = (row.textContent || '').slice(0, 4000)
      const hit = markers.some((m) => m.kind && sourceText.includes(m.kind))
        || markers.some((m) => m.text && text.includes(m.text))
      if (hit) {
        row.setAttribute('data-va-hidden', '1')
        row.style.setProperty('display', 'none', 'important')
      }
    }
  }
  hide()
  const observer = new MutationObserver(hide)
  observer.observe(container, { childList: true, subtree: true, characterData: true })
  return () => observer.disconnect()
}

const MEDIA_HIDE_MARKERS = [
  { kind: 'media-studio-panel' },
  { text: '[[media-studio-panel]]' },
]

/** The panel's opening prompt / hint card, shown every time it opens. */
function WelcomeCard({ onPick, disabled }) {
  const chips = [
    '今天该做什么？',
    '这条线索值不值得拆？',
    '把我刚采的东西写成选题',
    '有哪些卡点还没解决？',
  ]
  return h('div', { className: 'va-welcome' },
    h('div', { className: 'va-welcome-title' }, '内容决策的 AI 助手'),
    h('div', { className: 'va-welcome-text' },
      '问它什么都行：今天该做什么、这条线索值不值得拆、把我刚采的东西写成选题。它调用的是插件自己的工具，和你在左侧看到的是同一批数据。'),
    h('div', { className: 'va-chips' },
      chips.map((text) => h('button', {
        key: text,
        type: 'button',
        className: 'va-chip',
        disabled,
        onClick: () => onPick(text),
      }, text))))
}

/**
 * Whether a message is host bookkeeping rather than something a person said.
 *
 * The host delivers its own context on the user channel: a `<system-reminder>`
 * block with the working directory and tool policy, and a separate `Time
 * sampled while preparing turn N` line. A renderer that trusts `role === 'user'`
 * prints them as if the reader had typed them, which is both ugly and a lie
 * about who said what.
 *
 * The host half filters these too (`lib/chat.js`), and this copy is deliberate:
 * a renderer must never put words in the user's mouth even when it is talking to
 * an older host that has not been restarted yet.
 */
function isHostContext(text) {
  const head = text.trimStart().slice(0, 40).toLowerCase()
  if (head.startsWith('<system') || head.startsWith('<turn')) return true
  return head.startsWith('time sampled while preparing')
}

/**
 * Merge a fresh page of messages into what is already drawn.
 *
 * Keyed by `seq` because that is the host's own ordering: polling returns a
 * moving window, so a wider window replays older messages and a re-read after
 * a turn adds the new ones. Merging by identity is what makes polling safe
 * without a cursor of our own.
 */
function merge(previous, incoming) {
  if (!Array.isArray(incoming) || incoming.length === 0) return previous
  const bySeq = new Map(previous.map((message) => [message.seq, message]))
  for (const message of incoming) {
    if (message.role === 'user' && isHostContext(message.text)) continue
    bySeq.set(message.seq, message)
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq)
}

/**
 * How the host's `sessions` service is reached from a slot component.
 *
 * The studymate plugin injects `@deepseek-ai/dsh-client-ui-session` and reads
 * `ctx.get('sessions')` at activation, handing the service down through props.
 * This panel follows the same route: the service arrives as a prop and is only
 * used when the host actually provided it.
 */
export const RETAIN_SOURCE = 'vyraMediaStudioAssistant'

/**
 * The host's own conversation, rendered inside our panel.
 *
 * `SessionProvider` treats an **absent** `session` prop as "inherit the ambient
 * page session". That is why a session reference is required here, never
 * optional: rendering without one would show (and type into) whatever other
 * conversation the page happens to have open. Callers wait until retain's
 * `ready` resolved and only then mount this component.
 */
export function HostConversation({ SessionProvider, renderFactorySlot, session }) {
  if (typeof SessionProvider !== 'function' || typeof renderFactorySlot !== 'function') {
    return h('div', { className: 'va-note' },
      '这个宿主没有把会话正文交给插件，浮窗里嵌不了输入框。',
      h('br'),
      '可以直接在这里提问，回答会以文字显示。')
  }
  if (!session) {
    return h('div', { className: 'va-note' }, '助手会话还没有打开。')
  }
  return h(SessionProvider, { session },
    renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }))
}

/**
 * The panel itself.
 *
 * @param {{ onClose?: () => void, SessionProvider?: Function, renderFactorySlot?: Function }} props
 */
export function AssistantPanel({ onClose, SessionProvider, renderFactorySlot, sessions }) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState(() => {
    try {
      const raw = window.localStorage.getItem('dsh.vyra.assist.media.box.v1')
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && parsed.v === BOX_VERSION) return clampBox(parsed)
      }
    } catch { /* ignore storage failures */ }
    return initialBox()
  })
  const [sessionId, setSessionId] = useState(null)

  const [reference, setReference] = useState(null)
  const [ready, setReady] = useState(false)
  const [ownError, setOwnError] = useState(null)
  useEffect(() => {
    if (!open || !sessionId) {
      setReference(null)
      setReady(false)
      setOwnError(null)
      return undefined
    }
    if (!sessions || typeof sessions.retain !== 'function') {
      setReference(null)
      setReady(false)
      setOwnError('拿不到宿主的会话服务，这个浮窗打不开独立会话。')
      return undefined
    }
    let held = null
    let alive = true
    setReference(null)
    setReady(false)
    setOwnError(null)
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const acquire = async () => {
      let lastError = null
      for (let attempt = 0; attempt < 8 && alive; attempt += 1) {
        if (typeof sessions.refresh === 'function') {
          try { await sessions.refresh() } catch (error) { lastError = lastError || error }
        }
        if (!alive) return
        try {
          // DSH 0.4 起，嵌入的 conversation.content 要求 retain 时声明 conversation 这个 facet，
          // 否则对话装配不跟随数据，浮窗里只有输入框、看不到消息。
          held = sessions.retain(sessionId, { source: RETAIN_SOURCE, facets: { conversation: true } })
          setReference(held)
          try {
            await Promise.resolve(held && held.ready)
          } catch (error) {
            if (!alive) return
            try { held?.release?.() } catch { /* ignore */ }
            held = null
            setReference(null)
            setReady(false)
            setOwnError('这份助手会话打不开了（可能已被删除），点「新对话」重新开一份。')
            return
          }
          if (alive) setReady(true)
          return
        } catch (error) {
          lastError = error
          if (!/unknown session/i.test(String(error?.message || error))) break
          await pause(180)
        }
      }
      if (!alive) return
      setReference(null)
      setReady(false)
      const detail = lastError ? String(lastError?.message || lastError) : '会话没有出现在会话列表里'
      setOwnError(`这份助手会话打不开了（${detail}），点「新对话」重新开一份。`)
    }
    void acquire()
    return () => {
      alive = false
      setReady(false)
      setReference(null)
      try { held?.release?.() } catch { /* a failed release must not break close */ }
    }
  }, [open, sessionId, sessions])
  const drag = useRef(null)
  const [messages, setMessages] = useState([])
  const [running, setRunning] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [unavailable, setUnavailable] = useState(null)
  const [history, setHistory] = useState({ open: false, loading: false, error: '', items: [] })
  const scroller = useRef(null)
  const hostRef = useRef(null)

  /** Read the transcript once. */
  const load = useCallback(async (replace = false) => {
    const answer = await get('/chat/state')
    if (answer?.unavailable) {
      setUnavailable((answer.errors ?? ['浮层对话不可用'])[0])
      return
    }
    if (answer?.ok === false) {
      setUnavailable((answer.errors ?? ['读不到对话'])[0])
      return
    }
    setUnavailable(null)
    setRunning(answer.running === true)
    setSessionId(answer.sessionId ?? null)
    const incoming = answer.messages ?? []
    if (replace) setMessages(incoming)
    else setMessages((previous) => merge(previous, incoming))
  }, [])

  const loadHistory = useCallback(async () => {
    setHistory((h) => ({ ...h, loading: true, error: '' }))
    const answer = await get('/chat/sessions')
    if (answer?.unavailable || answer?.ok === false) {
      setHistory((h) => ({
        ...h,
        loading: false,
        error: (answer && answer.errors && answer.errors[0]) || '读取历史会话失败',
      }))
      return
    }
    setHistory((h) => ({
      ...h,
      loading: false,
      error: '',
      items: Array.isArray(answer?.items) ? answer.items : [],
    }))
  }, [])

  const useSession = useCallback(async (sessionId) => {
    const id = String(sessionId || '')
    if (id === '') return
    const answer = await post('/chat/use', { sessionId: id })
    if (answer?.unavailable || answer?.ok === false) {
      setHistory((h) => ({
        ...h,
        error: (answer && answer.errors && answer.errors[0]) || '打开历史会话失败',
      }))
      return
    }
    setHistory((h) => ({ ...h, open: false, error: '' }))
    setUnavailable(null)
    setRunning(false)
    setMessages([])
    setSessionId(null)
    setReference(null)
    setReady(false)
    setOwnError(null)
    await load(true)
  }, [load])

  // Poll only while the panel is open. A closed panel costs nothing.
  useEffect(() => {
    if (!open || unavailable) return undefined
    load()
    const timer = setInterval(load, POLL_MS)
    return () => clearInterval(timer)
  }, [open, unavailable, load])

  // Keep the newest message in view, the way any conversation does.
  useEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messages, running])

  // Keep the host transcript free of our setup/context rows.
  useEffect(() => {
    if (!open || !ready) return undefined
    return hideSetupRows(hostRef.current, MEDIA_HIDE_MARKERS)
  }, [open, ready, reference, ownError, unavailable])

  const sendText = useCallback(async (raw) => {
    const text = String(raw ?? '').trim()
    if (text === '' || sending) return
    setSending(true)
    if (raw === draft) setDraft('')
    const answer = await post('/chat/send', { text })
    setSending(false)
    if (answer?.ok === false) {
      setUnavailable((answer.errors ?? ['没发出去'])[0])
      setDraft(text)
      return
    }
    load()
  }, [draft, sending, load])

  const send = useCallback(() => sendText(draft), [draft, sendText])

  const stop = useCallback(async () => {
    await post('/chat/stop', {})
    load()
  }, [load])

  const restart = useCallback(async () => {
    setReference(null)
    setReady(false)
    setOwnError(null)
    setSessionId(null)
    await post('/chat/reset', {})
    setHistory((h) => ({ ...h, open: false }))
    setMessages([])
    await load(true)
  }, [load])

  const follow = useCallback((compute) => {
    const onMove = (event) => {
      if (!drag.current) return
      event.preventDefault()
      setBox(clampBox(compute(drag.current.start, event)))
    }
    const onUp = () => {
      drag.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onUp)
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onUp)
    document.body.style.userSelect = 'none'
  }, [])

  const beginDrag = useCallback((event) => {
    if (event.button !== 0) return
    if (event.target && event.target.closest && event.target.closest('button')) return
    event.preventDefault()
    drag.current = { start: { ...box, x: event.clientX, y: event.clientY } }
    follow((start, now) => ({
      ...start,
      left: start.left + (now.clientX - start.x),
      top: start.top + (now.clientY - start.y),
    }))
  }, [box, follow])

  const beginResize = useCallback((event) => {
    if (event.button !== 0) return
    event.preventDefault()
    drag.current = { start: { ...box, x: event.clientX, y: event.clientY } }
    follow((start, now) => ({
      ...start,
      width: start.width + (now.clientX - start.x),
      height: start.height + (now.clientY - start.y),
    }))
  }, [box, follow])

  const dock = useCallback(() => setBox(initialBox()), [])

  const hostUi = typeof SessionProvider === 'function'
    && typeof renderFactorySlot === 'function'

  useEffect(() => {
    if (!open) return undefined
    const onResize = () => setBox((current) => clampBox(current))
    window.addEventListener('resize', onResize)
    try { window.localStorage.setItem('dsh.vyra.assist.media.box.v1', JSON.stringify({ ...box, v: BOX_VERSION })) } catch { /* ignore */ }
    return () => window.removeEventListener('resize', onResize)
  }, [open, box])

  if (!open) {
    return h('div', null,
      h('style', null, ASSIST_CSS),
      h('button', {
        type: 'button',
        className: 'ms-assist-launch',
        onClick: () => setOpen(true),
        title: '打开内容决策 AI 助手（真实的 DSH 会话）',
        'aria-label': '打开内容决策 AI 助手',
      }, h(AssistIcon, { size: 15 }), h('span', null, '助手')),
    )
  }

  return h('div', {
    className: 'va-panel ms-assist',
    role: 'dialog',
    'aria-label': '内容决策 AI 助手',
    'aria-modal': 'false',
    style: { left: box.left, top: box.top, width: box.width, height: box.height, boxSizing: 'border-box' },
  },
  h('style', null, ASSIST_CSS),

  h('header', {
    className: 'va-head',
    onMouseDown: beginDrag,
    onDoubleClick: dock,
    title: '拖动标题栏移动，双击回到右下角',
  },
  h(AssistIcon, { size: 15 }),
  h('div', { style: { minWidth: 0 } },
    h('div', { className: 'va-head-title' },
      '内容决策的 AI 助手',
      running ? h('span', { className: 'va-dot is-live', title: '正在回复' }) : null),
    h('div', { className: 'va-head-sub' }, '后台是一条真实的 DSH 会话，能改插件里的数据')),
  h('span', { className: 'va-head-fill' }),
  running ? h('button', { type: 'button', className: 'va-head-btn', onClick: stop }, '停下') : null,
  h('button', {
    type: 'button', className: 'va-head-btn',
    title: '查看并继续历史会话',
    'data-assist-history': '1',
    onClick: () => {
      setHistory((h) => {
        const next = !h.open
        if (next) void loadHistory()
        return { ...h, open: next }
      })
    },
  }, '历史'),
  h('button', { type: 'button', className: 'va-head-btn', onClick: restart, title: '开一段新对话' }, '新对话'),
  h('button', {
    type: 'button',
    className: 'va-head-btn',
    onClick: () => { setOpen(false); onClose?.() },
    'aria-label': '关闭助手',
  }, '关闭'),
  ),
  history.open ? h('div', { className: 'va-history', role: 'list', 'aria-label': '历史会话' },
    h('div', { className: 'va-history-head' },
      h('span', null, '历史会话'),
      h('button', {
        type: 'button', className: 'va-head-btn',
        disabled: history.loading,
        onClick: () => { void loadHistory() },
      }, history.loading ? '刷新中…' : '刷新')),
    history.error ? h('div', { className: 'va-history-empty' }, history.error) : null,
    history.loading && !history.items.length
      ? h('div', { className: 'va-history-empty' }, '正在读取历史会话…')
      : history.items.length
        ? history.items.map((it) => h('button', {
            key: it.sessionId,
            type: 'button',
            role: 'listitem',
            'data-session-id': it.sessionId,
            className: `va-history-item${it.sessionId === sessionId ? ' is-current' : ''}`,
            onClick: () => { void useSession(it.sessionId) },
          },
            h('span', { className: 'va-history-title' }, it.title || '未命名会话'),
            h('span', { className: 'va-history-meta' },
              [
                it.sessionId === sessionId ? '当前' : '',
                it.running ? '运行中' : '',
                assistTimeText(it.updatedAt),
              ].filter(Boolean).join(' · '))))
        : (history.error ? null : h('div', { className: 'va-history-empty' }, '还没有历史会话')),
  ) : null,

  h('div', { className: 'va-body' },
    h(WelcomeCard, {
      disabled: sending || unavailable !== null || !sessionId,
      onPick: (text) => { void sendText(text) },
    }),
    hostUi
      ? (unavailable
          ? h('div', { className: 'va-note' }, unavailable)
          : ownError
            ? h('div', { className: 'va-note' }, ownError)
            : (!reference || !ready)
              ? h('div', { className: 'va-note' }, sessionId ? '正在打开助手会话…' : '正在准备助手会话…')
              : h('div', { className: 'va-host', ref: hostRef },
                  h(HostConversation, { SessionProvider, renderFactorySlot, session: reference })))
      : h('div', { className: 'va-scroll', ref: scroller },
          unavailable
            ? h('div', { className: 'va-note' }, unavailable)
            : messages.length === 0
              ? h('div', { className: 'va-note' }, '助手会话还没有消息，点上面任一句开场，或在下面输入。')
              : null,
          messages.map((message) => message.role === 'tool'
            ? h('div', { key: message.seq, className: 'va-tool' },
              h('span', { 'aria-hidden': 'true' }, '⚙'),
              h('span', null, message.text.replace(/^media_studio_/, '')))
            : h('div', {
              key: message.seq,
              className: `va-row ${message.role === 'user' ? 'is-user' : 'is-bot'}`,
            }, h('div', { className: 'va-bubble' }, message.text))),
          !running ? null : h('div', { className: 'va-row is-bot' },
            h('div', { className: 'va-bubble' }, '正在处理…'))),
  ),

  h('div', {
    className: 'va-resize',
    'aria-hidden': 'true',
    onMouseDown: beginResize,
    title: '拖动右下角调整大小',
  }),

  hostUi
    ? null
    : h('div', { className: 'va-compose' },
      h('textarea', {
        className: 'va-input',
        value: draft,
        rows: 3,
        placeholder: '跟它说要做什么，Enter 发送，Shift+Enter 换行',
        disabled: unavailable !== null,
        onChange: (event) => setDraft(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            send()
          }
        },
      }),
      h('div', { className: 'va-actions' },
        h('span', { className: 'va-hint' }, unavailable ? '暂不可用' : '它会直接改数据，改完告诉你'),
        h('button', {
          type: 'button',
          className: 'va-send',
          onClick: send,
          disabled: sending || unavailable !== null || draft.trim() === '',
        }, sending ? '发送中' : '发送'),
      ),
    ),
)
}

/** Unified floating-assistant stylesheet shared by all three Vyra assistants. */
const ASSIST_CSS = `
.ms-assist-launch, .va-panel {
  --va-bg: var(--dsw-alias-bg-layer-2);
  --va-bg-soft: var(--dsw-alias-interactive-bg-hover);
  --va-ink: var(--dsw-alias-label-primary);
  --va-ink-2: var(--dsw-alias-label-secondary);
  --va-ink-3: var(--dsw-alias-label-tertiary);
  --va-line: var(--dsw-alias-border-l1);
  --va-line-soft: var(--dsw-alias-border-l2);
  --va-accent: var(--dsw-alias-link);
  --va-on-accent: var(--dsw-alias-label-on-color);
  --va-ok: var(--dsw-alias-state-success-primary);
  --va-font: var(--dsw-font-family), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --va-radius: var(--dsw-radius-lg);
  --va-radius-sm: var(--dsw-radius-md);
}
.ms-assist { pointer-events: auto; }
.ms-assist-launch {
  position: fixed; right: 24px; bottom: 24px; z-index: 905; pointer-events: auto;
  display: inline-flex; align-items: center; gap: 7px; padding: 10px 15px;
  border-radius: 999px; border: 1px solid var(--va-line);
  background: var(--va-bg); color: var(--va-ink);
  font-family: var(--va-font); font-size: 13px; font-weight: 600; line-height: 1;
  cursor: pointer; box-shadow: 0 6px 20px color-mix(in srgb, var(--va-ink) 18%, transparent);
  transition: transform 120ms ease, box-shadow 120ms ease;
}
.ms-assist-launch:hover { transform: translateY(-2px); box-shadow: 0 10px 26px color-mix(in srgb, var(--va-ink) 24%, transparent); }
.ms-assist-launch:focus-visible { outline: 2px solid var(--va-accent); outline-offset: 2px; }
.va-panel {
  position: fixed; z-index: 905; pointer-events: auto; box-sizing: border-box;
  display: flex; flex-direction: column; min-width: 384px; min-height: 432px;
  background: var(--va-bg); border: 1px solid var(--va-line);
  border-radius: var(--va-radius); box-shadow: 0 18px 56px color-mix(in srgb, var(--va-ink) 28%, transparent);
  font-family: var(--va-font); color: var(--va-ink); overflow: hidden;
}
.va-head {
  display: flex; align-items: center; gap: 8px; padding: 11px 12px;
  border-bottom: 1px solid var(--va-line-soft); flex: none; min-width: 0;
  cursor: move; user-select: none; background: var(--va-bg);
}
.va-icon { display: block; flex: none; }
.va-head-title { display: flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 700; white-space: nowrap; }
.va-head-sub { font-size: 11px; color: var(--va-ink-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.va-head-fill { flex: 1; min-width: 4px; }
.va-head-btn {
  border: 1px solid transparent; background: none; color: var(--va-ink-2);
  font-family: inherit; font-size: 12px; line-height: 1.2; padding: 5px 8px;
  border-radius: 999px; cursor: pointer; white-space: nowrap;
}
.va-head-btn:hover { background: var(--va-bg-soft); color: var(--va-ink); }
.va-head-btn:disabled { opacity: .5; cursor: default; }
.va-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--va-ink-3); flex: none; }
.va-dot.is-live { background: var(--va-ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--va-ok) 18%, transparent); }
.va-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px 12px;
  display: flex; flex-direction: column; gap: 8px;
}
.va-welcome {
  border: 1px solid var(--va-line-soft); background: var(--va-bg-soft);
  border-radius: var(--va-radius-sm); padding: 8px 10px;
  display: flex; flex-direction: column; gap: 5px; flex: none;
}
.va-welcome-title { font-size: 12.5px; font-weight: 700; color: var(--va-ink); }
.va-welcome-text { font-size: 11.5px; line-height: 1.5; color: var(--va-ink-2); }
.va-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.va-chip {
  border: 1px solid var(--va-line-soft); background: var(--va-bg); color: var(--va-ink-2);
  font-family: inherit; font-size: 11.5px; line-height: 1.35; padding: 4px 8px;
  border-radius: 999px; cursor: pointer; text-align: left;
}
.va-chip:hover { border-color: var(--va-accent); color: var(--va-accent); }
.va-chip:disabled { opacity: .5; cursor: default; }
.va-host { flex: 1 1 0; min-height: 140px; display: flex; flex-direction: column; overflow: hidden; }
.va-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 9px; padding: 2px; }
.va-note { font-size: 12.5px; line-height: 1.7; color: var(--va-ink-2); background: var(--va-bg-soft); border-radius: var(--va-radius-sm); padding: 10px 12px; }
.va-row { display: flex; }
.va-row.is-user { justify-content: flex-end; }
.va-bubble { max-width: 88%; padding: 8px 12px; border-radius: 12px; font-size: 13px; line-height: 1.65; white-space: pre-wrap; word-break: break-word; background: var(--va-bg-soft); color: var(--va-ink); }
.va-row.is-user .va-bubble { background: color-mix(in srgb, var(--va-accent) 14%, var(--va-bg)); }
.va-tool { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--va-ink-3); background: var(--va-bg-soft); border-radius: 999px; padding: 3px 9px; }
.va-history { position: absolute; top: 56px; right: 10px; left: 10px; z-index: 8;
  max-height: 62%; overflow-y: auto; background: var(--va-bg); border: 1px solid var(--va-line);
  border-radius: var(--va-radius-sm); box-shadow: 0 14px 36px color-mix(in srgb, var(--va-ink) 24%, transparent);
  padding: 6px; display: flex; flex-direction: column; gap: 4px; }
.va-history-head { display: flex; align-items: center; gap: 6px; padding: 2px 4px 4px;
  font-size: 11.5px; font-weight: 700; color: var(--va-ink-2); }
.va-history-head span { flex: 1; min-width: 0; }
.va-history-item { display: flex; flex-direction: column; gap: 2px; align-items: stretch;
  text-align: left; width: 100%; border: 1px solid transparent; background: none;
  color: var(--va-ink); font-family: inherit; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
.va-history-item:hover { background: var(--va-bg-soft); }
.va-history-item.is-current { border-color: var(--va-accent); background: var(--va-bg-soft); }
.va-history-title { font-size: 12px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.va-history-meta { font-size: 10.5px; color: var(--va-ink-3); }
.va-history-empty { font-size: 11.5px; color: var(--va-ink-3); padding: 8px 6px; }
.va-compose { border-top: 1px solid var(--va-line-soft); padding: 10px 12px 12px; flex: none; }
.va-input { width: 100%; resize: none; padding: 9px 11px; font-family: inherit; font-size: 13px; line-height: 1.55; color: var(--va-ink); background: var(--va-bg-soft); border: 1px solid var(--va-line); border-radius: var(--va-radius-sm); }
.va-input:focus { outline: 2px solid var(--va-accent); outline-offset: -1px; }
.va-actions { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.va-hint { font-size: 11px; color: var(--va-ink-3); }
.va-send { margin-left: auto; border: none; cursor: pointer; padding: 7px 16px; border-radius: var(--va-radius-sm); font-family: inherit; font-size: 12.5px; font-weight: 600; background: var(--va-accent); color: var(--va-on-accent); }
.va-send:disabled { opacity: .5; cursor: not-allowed; }
.va-resize { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; z-index: 3; background: linear-gradient(135deg, transparent 50%, var(--va-line) 50%); opacity: .7; }
.va-resize:hover { opacity: 1; }
`
