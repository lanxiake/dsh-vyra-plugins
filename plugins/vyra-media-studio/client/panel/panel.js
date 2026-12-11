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

/** The smallest the window may be dragged down to. */
const MIN_WIDTH = 320
const MIN_HEIGHT = 260

/** The gap kept between the window and the edge of the screen. */
const EDGE = 8

/**
 * Where the window sits when it opens, and how big it is.
 *
 * Centred rather than docked: the assistant is used *while* reading a page, so
 * it covers the middle and leaves the page's own edges reachable. A drawer on
 * one side forces a choice between reading and asking.
 */
function initialBox() {
  const viewportWidth = typeof window === 'undefined' ? 1200 : (window.innerWidth || 1200)
  const viewportHeight = typeof window === 'undefined' ? 800 : (window.innerHeight || 800)
  const width = Math.max(MIN_WIDTH, Math.min(560, Math.round(viewportWidth * 0.42)))
  const height = Math.max(MIN_HEIGHT, Math.min(640, Math.round(viewportHeight * 0.62)))
  return {
    left: Math.max(EDGE, Math.round((viewportWidth - width) / 2)),
    top: Math.max(EDGE, Math.round((viewportHeight - height) / 2)),
    width,
    height,
  }
}

/** Keep a proposed box on screen, and no smaller than the floor. */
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

/** Bubble colours by role, taken from the theme rather than hard-coded. */
const BUBBLE = {
  user: { background: 'var(--gh-sky-soft)', color: 'var(--gh-ink)' },
  assistant: { background: 'var(--gh-fill)', color: 'var(--gh-ink)' },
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
 * `session` is passed when the panel has claimed a session of its own, and left
 * off otherwise — the provider reads `Object.hasOwn(props, 'session')` and, when
 * the prop is absent, falls back to the ambient scope, which is the page's own
 * conversation. That fallback is why the panel first showed the page's history
 * instead of the assistant's.
 */
export function HostConversation({ SessionProvider, renderFactorySlot, session }) {
  if (typeof SessionProvider !== 'function' || typeof renderFactorySlot !== 'function') {
    return h('div', { className: 'ms-assist-note', style: { margin: 16 } },
      '这个宿主没有把会话正文交给插件，浮窗里嵌不了输入框。',
      h('br'),
      '可以直接在这里提问，回答会以文字显示。')
  }
  const props = session ? { session } : {}
  return h(SessionProvider, props,
    // `variant: 'embedded'` keeps the host's own spacing and scroll behaviour for
    // a panel-sized frame instead of a full-page one; `hero: false` drops the
    // blank-session greeting, which belongs to the main view.
    renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }))
}

/**
 * The panel itself.
 *
 * @param {{ onClose?: () => void, SessionProvider?: Function, renderFactorySlot?: Function }} props
 */
export function AssistantPanel({ onClose, SessionProvider, renderFactorySlot, sessions }) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState(initialBox)
  const [sessionId, setSessionId] = useState(null)

  /**
   * The panel's own conversation, held open while the panel is showing.
   *
   * This is what separates the assistant from the page: without it the host's
   * transcript binds to whatever session the studio page sits in, so the panel
   * showed *your* chat history — including messages about other plugins — and
   * anything typed there landed in that conversation.
   *
   * The reference comes from `sessions.retain(id)`, which is the only way to
   * point a `SessionProvider` at a session the shell did not open. Releasing it
   * on close lets the host drop the live bindings.
   *
   * When retain is unavailable or refuses the id, the panel keeps `null` and
   * falls back to the ambient session rather than showing an empty box — and it
   * says so, because a panel that silently shows someone else's conversation is
   * worse than one that admits it is sharing.
   */
  const [reference, setReference] = useState(null)
  const [ownNotice, setOwnNotice] = useState(null)
  useEffect(() => {
    if (!open || !sessionId) return undefined
    if (!sessions || typeof sessions.retain !== 'function') {
      setOwnNotice('拿不到宿主的会话服务，这个浮窗暂时借用你当前页面的会话。')
      return undefined
    }
    let held
    try {
      held = sessions.retain(sessionId, { source: RETAIN_SOURCE })
      setReference(held)
      setOwnNotice(null)
    } catch (error) {
      setReference(null)
      setOwnNotice('这个会话没法单独打开，浮窗暂时借用你当前页面的会话。')
    }
    return () => {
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
  const scroller = useRef(null)

  /** Read the transcript once. */
  const load = useCallback(async () => {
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
    setMessages((previous) => merge(previous, answer.messages ?? []))
  }, [])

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

  const send = useCallback(async () => {
    const text = draft.trim()
    if (text === '' || sending) return
    setSending(true)
    setDraft('')
    const answer = await post('/chat/send', { text })
    setSending(false)
    if (answer?.ok === false) {
      setUnavailable((answer.errors ?? ['没发出去'])[0])
      setDraft(text)
      return
    }
    load()
  }, [draft, sending, load])

  const stop = useCallback(async () => {
    await post('/chat/stop', {})
    load()
  }, [load])

  const restart = useCallback(async () => {
    await post('/chat/reset', {})
    setMessages([])
    load()
  }, [load])

  /**
   * Follow the pointer for one gesture.
   *
   * The listeners live on `window`, not on the element: a fast drag leaves the
   * handle behind, and an element-bound `mousemove` would stop receiving events
   * the moment the pointer outran it. Both are removed on mouseup and on the
   * window losing focus, so an interrupted drag cannot leave the window glued to
   * the cursor.
   */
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
    // A click on a header control is a click, not the start of a drag.
    if (event.target.closest('button')) return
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

  const centre = useCallback(() => setBox(initialBox()), [])

  /**
   * Whether the host's own conversation can be drawn here.
   *
   * When it can, the panel shows *that* instead of our bubbles: the host
   * component carries uploads, model switching, the permission control and real
   * streaming. Our renderer stays as the fallback for hosts that do not hand
   * over the kit, because a panel that only says "unavailable" would be worse
   * than one that at least shows the conversation.
   */
  const hostUi = typeof SessionProvider === 'function'
    && typeof renderFactorySlot === 'function'

  // A window that was dragged near an edge must not become half off-screen when
  // the browser window shrinks.
  useEffect(() => {
    if (!open) return undefined
    const onResize = () => setBox((current) => clampBox(current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [open])

  if (!open) {
    return h('div', null,
      // The stylesheet has to be in **every** branch, not just the open one.
      // Rendering it only beside the drawer left the launcher unstyled while
      // closed: `position` fell back to `static`, so the button shrank to its
      // text size in the top-left corner and disappeared under whatever the
      // shell drew there. It looked like the assistant had never been installed.
      h('style', null, ASSIST_CSS),
      h('button', {
        type: 'button',
        className: 'ms-assist-launch',
        onClick: () => setOpen(true),
        title: '打开 AI 助手（和你对话的是一个真实的 DSH 会话）',
        'aria-label': '打开 AI 助手',
      }, h('span', { 'aria-hidden': 'true' }, '✦'), h('span', null, '助手')),
    )
  }

  return h('div', {
    className: 'ms-assist',
    role: 'dialog',
    'aria-label': 'AI 助手',
    'aria-modal': 'false',
    // `box-sizing` is inline, not in the stylesheet, because the host ships a
    // global reset with a more specific selector than a bare class: the window
    // computed as `content-box` and ended up 2px larger than the size the handle
    // wrote, so the floor could never be reached exactly. An inline value wins
    // regardless of what the shell later declares.
    style: {
      left: box.left, top: box.top, width: box.width, height: box.height, boxSizing: 'border-box',
    },
  },
  h('style', null, ASSIST_CSS),

  // The header is the drag handle. `onMouseDown` on the header only, so
  // dragging a message or the textarea never moves the window.
  h('header', {
    className: 'ms-assist-head',
    onMouseDown: beginDrag,
    onDoubleClick: centre,
    title: '拖动标题栏可以移动，双击回到中间',
  },
  h('span', { className: 'ms-assist-grip', 'aria-hidden': 'true' }, '⠿'),
  h('div', { style: { minWidth: 0 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 600 } },
      'AI 助手',
      running
        ? h('span', { className: 'ms-assist-dot is-live', title: '正在回复' })
        : null,
    ),
    h('div', { className: 'ms-assist-sub' }, '一个真实的 DSH 会话，能改插件里的数据'),
  ),
  h('span', { style: { flex: 1 } }),
  running ? h('button', { type: 'button', className: 'ms-assist-ghost', onClick: stop }, '停下') : null,
  h('button', { type: 'button', className: 'ms-assist-ghost', onClick: restart, title: '开一段新对话' }, '新对话'),
  h('button', {
    type: 'button',
    className: 'ms-assist-ghost',
    onClick: () => { setOpen(false); onClose?.() },
    'aria-label': '关闭助手',
  }, '关闭'),
  ),

  h('div', { className: 'ms-assist-body', ref: scroller },
    // The host's own transcript and composer win whenever the kit is present:
    // they carry uploads, model switching, the permission control and real
    // streaming, none of which a hand-built bubble list can offer. The renderer
    // below stays for hosts that do not hand over the kit.
    hostUi
      ? h('div', { className: 'ms-assist-host' }, h(HostConversation, {
        SessionProvider,
        renderFactorySlot,
        session: reference,
      }))
      : null,
    // A panel that quietly shows someone else's conversation is worse than one
    // that says it is sharing. This line appears only when the panel could not
    // claim a session of its own.
    hostUi && ownNotice
      ? h('div', { className: 'ms-assist-share' }, ownNotice)
      : null,
    hostUi
      ? null
      : unavailable
        ? h('div', { className: 'ms-assist-note' }, unavailable)
        : null,
    hostUi
      ? null
      : messages.length === 0 && !unavailable
        ? h('div', { className: 'ms-assist-note' },
          '问它什么都行：今天该做什么、这条线索值不值得拆、把我刚采的东西写成选题。',
          h('br'),
          '它和你在左侧看到的是同一批数据。它调用的是插件自己的工具，不走另一套逻辑。')
        : null,
    hostUi
      ? null
      : messages.map((message) => message.role === 'tool'
        ? h('div', { key: message.seq, className: 'ms-assist-tool' },
          h('span', { 'aria-hidden': 'true' }, '⚙'),
          h('span', null, message.text.replace(/^media_studio_/, '')))
        : h('div', {
          key: message.seq,
          className: `ms-assist-row ${message.role === 'user' ? 'is-user' : 'is-bot'}`,
        }, h('div', {
          className: 'ms-assist-bubble',
          style: BUBBLE[message.role] ?? BUBBLE.assistant,
        }, message.text))),
    hostUi || !running
      ? null
      : h('div', { className: 'ms-assist-row is-bot' },
        h('div', { className: 'ms-assist-bubble', style: BUBBLE.assistant },
          h('span', { className: 'ms-assist-pending' }, '正在处理…'))),
  ),

  // The resize grip. A native CSS `resize: both` corner cannot report its own
  // size back, so the window would jump on the next open; a handle that writes
  // to state keeps one source of truth for where the box is and how big.
  h('div', {
    className: 'ms-assist-resize',
    'aria-hidden': 'true',
    onMouseDown: beginResize,
    title: '拖动右下角调整大小',
  }),

  // The hand-built composer is rendered **only** when the host's own could not
  // be. Both were showing at once after the embed landed, which put a second
  // input box under the real one — the panel looked like it had two ways to
  // send and the reader had to guess which worked.
  hostUi
    ? null
    : h('div', { className: 'ms-assist-compose' },
      h('textarea', {
        className: 'ms-assist-input',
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
      h('div', { className: 'ms-assist-actions' },
        h('span', { className: 'ms-assist-hint' }, unavailable ? '暂不可用' : '它会直接改数据，改完告诉你'),
        h('button', {
          type: 'button',
          className: 'ms-assist-send',
          onClick: send,
          disabled: sending || unavailable !== null || draft.trim() === '',
        }, sending ? '发送中' : '发送'),
      ),
    ),
)
}

/** The panel's own stylesheet, rendered with the panel so unmounting removes it. */
const ASSIST_CSS = `
/* The plugin's tokens are declared on the studio page's root element, and the
   overlay lives outside that element. Every theme variable below therefore had
   no value here: the drawer and the launcher came out with a transparent
   background and invisible hairlines. The panel carries its own copy of the
   mapping, scoped to its two roots. Host tokens are global, so this needs no
   knowledge of the page. */
.ms-assist, .ms-assist-launch {
  --gh-surface: var(--dsw-alias-bg-layer-2);
  --gh-wash: var(--dsw-alias-interactive-bg-hover);
  --gh-fill: var(--dsw-alias-interactive-bg-active);
  --gh-hover: var(--gh-wash);
  --gh-ink: var(--dsw-alias-label-primary);
  --gh-ink-2: var(--dsw-alias-label-secondary);
  --gh-ink-3: var(--dsw-alias-label-tertiary);
  --gh-line: var(--dsw-alias-border-l1);
  --gh-line-soft: var(--dsw-alias-border-l2);
  --gh-line-strong: var(--dsw-alias-border-l2);
  --gh-accent: var(--dsw-alias-link);
  --gh-on-accent: var(--dsw-alias-label-on-color);
  --gh-ok: var(--dsw-alias-state-success-primary);
  --gh-mint-soft: var(--dsw-alias-interactive-bg-hover);
  --gh-font: var(--dsw-font-family), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --gh-ease: cubic-bezier(.4, 0, .2, 1);
  --gh-shadow: var(--dsw-elevation-soft);
  --gh-shadow-hover: var(--dsw-elevation-prominent);
  --gh-radius-card: var(--dsw-radius-lg);
  --gh-radius-input: var(--dsw-radius-md);
}

/* The host's overlay layer is click-through: the layer itself ignores pointer
   events so it never blocks the app behind it, and each entry opts back in.
   Without this the button draws but cannot be pressed, and the drawer would let
   every click fall through to the page underneath. */
.ms-assist-launch {
  position: fixed; right: 24px; bottom: 24px; z-index: 70;
  pointer-events: auto;
  display: inline-flex; align-items: center; gap: 7px;
  padding: 10px 15px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--gh-line);
  background-color: var(--gh-surface); color: var(--gh-ink);
  font: inherit; font-size: 13px; font-weight: 600;
  box-shadow: var(--gh-shadow);
  transition: transform 120ms var(--gh-ease), box-shadow 120ms var(--gh-ease);
}
.ms-assist-launch:hover { transform: translateY(-2px); box-shadow: var(--gh-shadow-hover); }

.ms-assist {
  position: fixed; z-index: 70;
  pointer-events: auto;
  /* Without this the width written by the resize handle counts content only,
     and the 1px border adds 2px on top: the window stops 2px short of the
     floor it was given, and the clamp keeps correcting for a gap it cannot
     see. The inline style on the element is what actually wins — this line is
     the documented intent, not the mechanism. */
  box-sizing: border-box;
  display: flex; flex-direction: column;
  min-width: 320px; min-height: 260px;
  background-color: var(--gh-surface);
  border: 1px solid var(--gh-line);
  border-radius: var(--gh-radius-card);
  box-shadow: var(--gh-shadow-hover);
  font-family: var(--gh-font);
  color: var(--gh-ink);
  /* The box position comes from state, which drives left/top/width/height
     inline; no transition, because a transition turns a drag into a rubber
     band that lags behind the cursor. */
  overflow: hidden;
}

.ms-assist-head {
  display: flex; align-items: center; gap: 8px;
  padding: 12px 14px; border-bottom: 1px solid var(--gh-line-soft);
  cursor: move; user-select: none;
  flex: none;
}
.ms-assist-grip { color: var(--gh-ink-4); letter-spacing: -2px; flex: none; }
.ms-assist-share {
  margin: 0 14px 8px; padding: 7px 11px; border-radius: var(--gh-radius-input);
  background-color: var(--gh-wash); color: var(--gh-ink-2);
  font-size: 12px; line-height: 1.6;
}
.ms-assist-host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.ms-assist-resize {
  position: absolute; right: 0; bottom: 0; width: 16px; height: 16px;
  cursor: nwse-resize; z-index: 2;
  background: linear-gradient(135deg, transparent 50%, var(--gh-line-strong) 50%);
  opacity: .55;
}
.ms-assist-resize:hover { opacity: 1; }
.ms-assist-sub { font-size: 11.5px; color: var(--gh-ink-3); margin-top: 3px; }
.ms-assist-dot {
  width: 7px; height: 7px; border-radius: 50%;
  background-color: var(--gh-line-strong);
}
.ms-assist-dot.is-live { background-color: var(--gh-ok); box-shadow: 0 0 0 3px var(--gh-mint-soft); }
.ms-assist-ghost {
  border: 1px solid transparent; background: none; color: var(--gh-ink-2);
  font: inherit; font-size: 12px; padding: 5px 9px; border-radius: 999px; cursor: pointer;
}
.ms-assist-ghost:hover { background-color: var(--gh-hover); color: var(--gh-ink); }

.ms-assist-body {
  flex: 1; min-height: 0; overflow-y: auto;
  padding: 16px; display: flex; flex-direction: column; gap: 10px;
}
.ms-assist-note {
  font-size: 13px; line-height: 1.75; color: var(--gh-ink-2);
  background-color: var(--gh-wash); border-radius: var(--gh-radius-card);
  padding: 12px 14px;
}
.ms-assist-row { display: flex; }
.ms-assist-row.is-user { justify-content: flex-end; }
.ms-assist-bubble {
  max-width: 88%; padding: 9px 13px; border-radius: 13px;
  font-size: 13.5px; line-height: 1.7;
  white-space: pre-wrap; word-break: break-word;
}
.ms-assist-pending { color: var(--gh-ink-3); }
.ms-assist-tool {
  align-self: flex-start;
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 11.5px; color: var(--gh-ink-3);
  background-color: var(--gh-wash); border-radius: 999px;
  padding: 3px 9px;
}

.ms-assist-compose { border-top: 1px solid var(--gh-line-soft); padding: 12px 14px 14px; }
.ms-assist-input {
  width: 100%; box-sizing: border-box; resize: none;
  padding: 10px 12px; font: inherit; font-size: 13.5px; line-height: 1.6;
  color: var(--gh-ink); background-color: var(--gh-wash);
  border: 1px solid var(--gh-line); border-radius: var(--gh-radius-input);
}
.ms-assist-input:focus { outline: 2px solid var(--gh-accent); outline-offset: -1px; }
.ms-assist-actions { display: flex; align-items: center; gap: 10px; margin-top: 9px; }
.ms-assist-hint { font-size: 11.5px; color: var(--gh-ink-3); }
.ms-assist-send {
  margin-left: auto; border: none; cursor: pointer;
  padding: 8px 18px; border-radius: var(--gh-radius-input);
  font: inherit; font-size: 13px; font-weight: 600;
  background-color: var(--gh-accent); color: var(--gh-on-accent);
  transition: transform 120ms var(--gh-ease);
}
.ms-assist-send:hover:not(:disabled) { transform: translateY(-1px); }
.ms-assist-send:disabled { opacity: .5; cursor: not-allowed; }
`
