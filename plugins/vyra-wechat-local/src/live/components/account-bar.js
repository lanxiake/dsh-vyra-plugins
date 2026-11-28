// 账号行：**在看哪个微信号**，多开时可切换。通讯录、聊天、以后的每一页都用这一份。
//
// 两条规矩（都是从聊天页搬过来的，行为未改）：
//
//   1. **没有账号清单时如实说读不到**（`error`），不要假装「只有一个号」；
//      只有一个号时也照常显示——用户一眼能确认「看的是哪个微信」。
//   2. `useAccount().pick` **只在换号时真的动状态**：传进来的就是当前账号（某个回调把当前值
//      原样回传）就直接忽略。`useStream` / `useContacts` 的 effect 依赖 `account`，一次
//      「设成同一个值」的 setState 被 React 弹掉不会重跑 effect，但会让页面在「以为换号了」
//      与「其实没换」之间出现两次来源不同的状态。
//
// 页面**自己**决定换号之后要不要清掉正在看的东西（聊天页清选中的会话，通讯录页清选中的
// 联系人）：那属于页面的责任，不属于这一行。
import { h, useCallback, useEffect, useState } from '../react.js'
import * as api from '../api.js'
import { settle } from '../state.js'

/**
 * 账号行。`{ status, accounts, active }`；没有账号清单时 `error` 有值。
 *
 * @param {object} props
 * @param {Array<{wxid: string, running?: boolean}>} props.accounts
 * @param {string|null} props.active 当前账号的 wxid
 * @param {Node|string|null} [props.error] 读不到账号时的原因（直接显示，不再包装）
 * @param {(wxid: string) => void} props.onPick
 */
export function AccountBar({ accounts, active, error, onPick }) {
  if (error) {
    return h('div', { className: 'wl-account-bar', 'data-tone': 'error' },
      h('span', { className: 'wl-account-label' }, '读不到本机微信账号：'),
      h('span', { className: 'wl-account-error' }, error))
  }
  if (accounts.length === 0) {
    return h('div', { className: 'wl-account-bar' },
      h('span', { className: 'wl-account-label' }, '没有找到本机微信账号数据目录'))
  }
  if (accounts.length === 1 && active) {
    return h('div', { className: 'wl-account-bar' },
      h('span', { className: 'wl-account-label' }, '账号：'),
      h('span', { className: 'wl-account-name' }, accounts[0].wxid),
      accounts[0].running ? null : h('span', { className: 'wl-account-muted' }, '（未运行）'))
  }
  return h('div', { className: 'wl-account-bar' },
    h('label', { className: 'wl-account-label', htmlFor: 'wl-account-select' }, '账号：'),
    h('select', {
      id: 'wl-account-select',
      className: 'wl-select',
      value: active ?? '',
      onChange: (event) => onPick(event.target.value),
    }, accounts.map((account) => h('option', {
      key: account.wxid,
      value: account.wxid,
    }, `${account.wxid}${account.running ? '' : '（未运行）'}`))))
}

/** 账号行的状态：`{ status, accounts, active, error }`。 */
const INITIAL_ACCOUNT = { status: 'loading', accounts: [], active: null, error: null }

/**
 * 账号：默认侧车里「当前选中的」那个（`active`），切号后页面自己记。
 * 账号清单读不到时 `active` 仍可能来自侧车——一并如实显示。
 *
 * @returns {{ status: 'loading'|'ready'|'error', accounts: Array<object>,
 *   active: string|null, error: unknown, pick: (wxid: string) => void }}
 */
export function useAccount() {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_ACCOUNT)
  const [picked, setPicked] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const answer = await api.accounts({ signal: controller.signal })
        if (controller.signal.aborted) return
        const accounts = Array.isArray(answer?.accounts) ? answer.accounts : []
        const active = typeof answer?.active === 'string' && answer.active ? answer.active : accounts[0]?.wxid ?? null
        setState({ status: 'ready', accounts, active, error: null })
      } catch (err) {
        if (err?.name === 'AbortError') return
        setState({ status: 'error', accounts: [], active: null, error: err })
      }
    })()
    return () => controller.abort()
  }, [])

  const active = picked ?? state.active
  /** 换号；和当前一样就什么都不做（见文件头第 2 条）。 */
  const pick = useCallback((wxid) => {
    if (typeof wxid !== 'string' || !wxid) return
    setPicked((previous) => (previous === wxid ? previous : wxid))
  }, [])
  return { ...state, active, pick }
}
