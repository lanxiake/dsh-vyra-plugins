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
 * The panel itself.
 *
 * @param {{ onClose?: () => void }} props
 */
export function AssistantPanel({ onClose }) {
  const [open, setOpen] = useState(false)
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

  return h('aside', { className: 'ms-assist', role: 'complementary', 'aria-label': 'AI 助手' },
    h('style', null, ASSIST_CSS),

    h('header', { className: 'ms-assist-head' },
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
        'aria-label': '收起助手',
      }, '收起'),
    ),

    h('div', { className: 'ms-assist-body', ref: scroller },
      unavailable
        ? h('div', { className: 'ms-assist-note' }, unavailable)
        : null,
      messages.length === 0 && !unavailable
        ? h('div', { className: 'ms-assist-note' },
          '问它什么都行：今天该做什么、这条线索值不值得拆、把我刚采的东西写成选题。',
          h('br'),
          '它和你在左侧看到的是同一批数据。它调用的是插件自己的工具，不走另一套逻辑。')
        : null,
      messages.map((message) => message.role === 'tool'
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
      running
        ? h('div', { className: 'ms-assist-row is-bot' },
          h('div', { className: 'ms-assist-bubble', style: BUBBLE.assistant },
            h('span', { className: 'ms-assist-pending' }, '正在处理…')))
        : null,
    ),

    h('div', { className: 'ms-assist-compose' },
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
  position: fixed; top: 0; right: 0; bottom: 0; z-index: 70;
  pointer-events: auto;
  width: min(420px, 94vw);
  display: flex; flex-direction: column;
  background-color: var(--gh-surface);
  border-left: 1px solid var(--gh-line);
  box-shadow: var(--gh-shadow);
  font-family: var(--gh-font);
  color: var(--gh-ink);
}

.ms-assist-head {
  display: flex; align-items: center; gap: 8px;
  padding: 14px 16px; border-bottom: 1px solid var(--gh-line-soft);
}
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
