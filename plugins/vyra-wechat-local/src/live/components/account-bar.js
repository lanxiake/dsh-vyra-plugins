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
//
// ## 清单各页自己取，「选了哪个号」共用一份
//
// 账号**清单**留在每个页面自己的 `useState` 里：每个页面都该能独立显示「读不到账号」
// （设计文档 §8：失败不被伪装成空），一个页面失败不该把别的页面也打成失败。
// 但「用户选了哪个号」必须是面板级的（顶栏的「账号▾」与当前页要是**同一个号**），
// 那一件小事住在 `src/live/account-store.js`。`useAccount()` 的返回值形状没变，
// 页面一行都不用改。
import { h, useCallback, useEffect, useState } from '../react.js'
import * as api from '../api.js'
import { pickedAccount, pickAccount, subscribeAccount } from '../account-store.js'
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
 * 账号：清单由**本页面自己**取（失败只影响这一页），「选了哪个号」与整个面板共用一份
 * （`account-store.js`，见文件头末段）——所以在顶栏切号，页面这一行会跟着变；
 * 页面自己切，顶栏也跟着变。
 *
 * @returns {{ status: 'loading'|'ready'|'error', accounts: Array<object>,
 *   active: string|null, error: unknown, pick: (wxid: string) => void }}
 */
export function useAccount() {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_ACCOUNT)
  // 用户选的号：**初次渲染就取**（顶栏可能先选过了，页面一挂上就该是那个号）。
  const [picked, setPicked] = useState(() => pickedAccount())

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
    // 别的组件（顶栏）换了号，这一页也要跟上。
    const unsubscribe = subscribeAccount(setPicked)
    return () => {
      controller.abort()
      unsubscribe()
    }
  }, [])

  // 用户选的号优先；新清单里没有它（换了账号数据目录）就退回侧车给的那个。
  //
  // `state.accounts` 要再兜一次：`settle` 只保证「是个对象」，不保证字段齐全——
  // 测试桩、旧值的半截快照、宿主热重载时的中间态都可能给出 `{ status }` 而没有 `accounts`。
  // 原来这里直接 `.some(...)`，九个页面冒烟一起红在 `Cannot read properties of undefined`。
  const knownAccounts = Array.isArray(state.accounts) ? state.accounts : []
  const pickedKnown = picked !== null && knownAccounts.some((account) => account.wxid === picked)
  const active = pickedKnown ? picked : state.active

  /** 换号；和当前一样就什么都不做（见文件头第 2 条）。 */
  const pick = useCallback((wxid) => {
    if (typeof wxid !== 'string' || !wxid) return
    const next = pickAccount(wxid)
    if (next) setPicked(wxid)
  }, [])
  return { ...state, accounts: knownAccounts, active, pick }
}

/** 测试与调试用：把 store 的当前值直接交给一个组件树（冒烟里代替「先跑一遍 effect」）。 */
export { ACCOUNT_STORE_TEST_HOOKS } from "../account-store.js"
