// 发送：**两次点击，中间隔着一个能看清楚的预览**。
//
// 这是整个聊天页唯一会**真的以本人身份把字发出去**的地方。规矩全在 `composer-logic.js`
// （纯函数、单测覆盖），这个文件只负责把它们接到界面上：
//
//   1. `sendPreview` 与 `sendConfirm` 是两条 op、两个按钮。**没有任何一个按钮会先预览再真发**——
//      「点一下顺便发出去」正是用户最怕的那种自动化。预览按钮永远是 `dry_run: true`。
//   2. 预览的内容必须是**将要发出去的原样正文**（不是截断、不是渲染后的样子），
//      而且显示给谁、用哪个号发。用户确认的是这几件事。
//   3. 预览之后**正文被改过，预览就作废**（`previewMatches` 比 `talker + text`），
//      改一个字都得重新预览。否则用户会确认「A」、发出去「B」。
//   4. 真发会**抢前台几秒**：这件事在界面上先说一次（`SEND_NOTICE`），不是发完再说。
//   5. 发成功之后清空输入框并让页面刷新消息流；失败则**保留**正文（否则用户写的东西就没了）。
import { h, useCallback, useState } from '../../react.js'
import * as api from '../../api.js'
import { FailureReport } from '../../report.js'
import { useRefState } from '../../state.js'
import {
  SEND_NOTICE,
  canSend,
  composerState,
  confirmArgs,
  previewLines,
  previewMatches,
  sendFailure,
} from './composer-logic.js'

/**
 * 输入框 + 预览 + 确认。
 *
 * `useState` 的初值是 `undefined`、读的时候用 `composerState` 兜底：真 React 里初值就在槽位里，
 * 但本仓库没有测试 DOM，渲染冒烟用的状态桩可能读回「还没设过」。`composerState` 本来就
 * 接受 `null/undefined`（它把拿不准的一律当初始状态），所以这样写不影响任何一条真实路径。
 *
 * @param {{
 *   account: string | null,
 *   conversation: object | null,
 *   onSent: () => void,
 *   draft?: { text: string, at: number } | null,
 * }} props
 */
export function Composer({ account, conversation, onSent, draft }) {
  const [text, setText] = useState('')
  const [rawState, setState] = useState()
  // `noop` 只做兜底：拿到的是完整状态就原样返回。
  const state = composerState(rawState ?? null, { type: 'noop' })
  const talker = conversation?.talker ?? null

  /**
   * 外部填进来的草稿（聊天页头部「AI 见解 / AI 总结」把 DSH 的回答放进来）。
   *
   * `draft.at` 是**这一次**填进来的标记：同一个 `at` 只填一次，用户随后改了字也不会被
   * 反复覆盖；再来一次（新的回答）就再填一次。
   *
   * 用 `useRef` 记「已经填过哪个 `at`」，**不用** `useState`：渲染期调 `setState` 只是
   * 「排队一次重渲染」，这一轮渲染读到的还是旧值——于是下一轮又会填一次，用户改的字被
   * 一遍遍冲掉（jsdom 实测复现）。ref 是**立即**生效的，填完这一轮就知道「填过了」。
   * 状态仍然只用 `setText` 一个：填字这件事本来就只是「把输入框的内容换掉」。
   */
  const appliedDraftAt = useRefState(0)
  const draftText = draft && typeof draft.text === 'string' ? draft.text : ''
  const draftAt = draft && Number.isFinite(draft.at) ? draft.at : 0
  if (draftAt > 0 && draftAt !== appliedDraftAt.current && draftText.trim() !== '') {
    appliedDraftAt.current = draftAt
    setText(draftText)
    setState((previous) => composerState(previous ?? null, { type: 'edit' }))
  }

  const editable = canSend({ talker, text })
  const stale = state.status === 'previewed' && !previewMatches(state.preview, { talker, text })

  const edit = useCallback((next) => {
    setText(next)
    setState((previous) => composerState(previous ?? null, { type: 'edit' }))
  }, [])

  /** 第一步：预览（`dry_run: true`，**不会发出去**）。 */
  const preview = useCallback(async () => {
    if (!account || !talker) return
    const check = canSend({ talker, text })
    if (!check.ok) {
      setState((previous) => composerState(previous ?? null, {
        type: 'preview.fail',
        error: Object.assign(new Error(check.reason), { code: 'bad_args' }),
      }))
      return
    }
    setState((previous) => composerState(previous ?? null, { type: 'preview.start' }))
    try {
      const answer = await api.sendPreview(account, { talker, text })
      setState((previous) => composerState(previous ?? null, {
        type: 'preview.ok',
        // 存的是**我们发出去的**原样入参与会话名；确认时逐字比对。
        preview: {
          talker,
          text,
          name: conversation?.name ?? talker,
          outcome: answer?.outcome ?? null,
        },
      }))
    } catch (err) {
      setState((previous) => composerState(previous ?? null, { type: 'preview.fail', error: err }))
    }
  }, [account, talker, text, conversation])

  /** 第二步：真发（`dry_run: false`）。**只有**这个函数会让消息真的发出去。 */
  const confirm = useCallback(async () => {
    if (!account || !talker) return
    // 最后一道闸：正文与预览必须逐字相同。按钮也按这个条件禁用，这里是双重保险——
    // 「确认 A、发出 B」是那种出了事无法挽回的错。
    if (!previewMatches(state.preview, { talker, text })) return
    setState((previous) => composerState(previous ?? null, { type: 'send.start' }))
    try {
      await api.sendConfirm(account, confirmArgs({ talker, text }))
      setState((previous) => composerState(previous ?? null, { type: 'send.ok' }))
      setText('')
      if (typeof onSent === 'function') onSent()
    } catch (err) {
      setState((previous) => composerState(previous ?? null, { type: 'send.fail', error: err }))
    }
  }, [account, talker, text, state.preview, onSent])

  if (!conversation || !talker) {
    return h('div', { className: 'wl-composer' },
      h('div', { className: 'wl-composer-hint' }, '选一个会话就能在这里回消息'))
  }

  // 这次失败发生在「真发」还是「预览」：手里还留着预览、且状态是 failed 时可能是前者。
  const failure = state.error ? sendFailure(state.error, state.status === 'failed' && state.preview !== null) : null
  const confirmable = previewMatches(state.preview, { talker, text }) && !state.sending

  return h('div', { className: 'wl-composer' },
    // 抢前台这件事在**点之前**说一次（见文件头第 4 条）。
    h('p', { className: 'wl-composer-notice' }, SEND_NOTICE),
    h('div', { className: 'wl-composer-row' },
      h('textarea', {
        className: 'wl-composer-input',
        'aria-label': `发给 ${conversation.name ?? talker} 的消息`,
        rows: 2,
        value: text,
        placeholder: '写点什么…先预览，再确认发送',
        onChange: (event) => edit(event.target.value),
      }),
      h('div', { className: 'wl-composer-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'preview',
          disabled: !editable.ok || state.status === 'previewing' || state.sending,
          onClick: preview,
        }, state.status === 'previewing' ? '正在预览…' : '预览'),
        h('button', {
          type: 'button',
          className: 'wl-button wl-button-primary',
          'data-action': 'confirm',
          // 没有有效预览就**不能**真发：这是「两次点击」的机械保证。
          disabled: !confirmable,
          onClick: confirm,
        }, state.sending ? '正在发送…' : '确认发送'))),
    state.preview
      ? h('div', {
        className: 'wl-composer-preview',
        'data-state': stale ? 'stale' : 'current',
        role: 'group',
        'aria-label': '将要发送的内容',
      },
        h('p', { className: 'wl-composer-preview-title' },
          stale ? '正文改过了，这次预览已经作废——请重新预览' : '预览（还没发出去）：'),
        previewLines(state.preview, () => state.preview.name).map((line) => h('p', {
          key: line.key,
          className: 'wl-composer-preview-line',
        },
          h('span', { className: 'wl-composer-preview-label' }, `${line.label}：`),
          h('span', { className: 'wl-composer-preview-value' }, line.value))))
      : null,
    failure
      ? h(FailureReport, {
        // 结论与下一步都由 `sendFailure`（纯逻辑）给；这里只把两句塞成统一的失败块形状。
        error: Object.assign(new Error(failure.hint), {
          code: state.error?.code ?? 'internal_error',
          suggestion: failure.hint,
        }),
        // `send_not_confirmed` 不给重试按钮（见 `sendFailure`）；其余失败重试就是**再预览一次**。
        onRetry: failure.retryable ? preview : undefined,
        retryLabel: '重新预览',
        className: 'wl-report-inline',
        title: failure.title,
      })
      : null)
}
