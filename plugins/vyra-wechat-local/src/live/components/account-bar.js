// 账号：**在看哪个微信号**，以及「选了哪个号」的共用来源。
//
// ## 第二轮反馈之后的形状
//
// 用户原话：「每一个 TAB 页面都有切换账号的选项，需要移除。切换账号到面板右上角切换，
// 右上角显示账号名称和 ID 和头像」。
//
// 所以这里**不再有账号行**（原来那个 `AccountBar`：一排「账号：xxx ▾」），每个页面也不再画它；
// 唯一能换号的地方是顶栏右上角的 `AccountMenu`（`shell/app.js`）。本文件剩下两件事：
//
//   1. `useAccount()` —— 页面用它拿「当前是哪个号」（`active`），以及账号清单读没读到
//      （`status: 'error'`）。**页面只用它取数据，不渲染任何切换控件。**
//   2. 本机账号的**昵称**（`nickname`）：顶栏要显示「微信名称」，而 `list_accounts` 只给
//      wxid。昵称从已有的读 op 里取（最便宜的那条：`sessions.list` 里「和我自己的会话」
//      ——文件传输助手 / 与自己的聊天——的名字就是我的微信名称），不动侧车、不加 op。
//      取不到就是空串，顶栏回落到 wxid（**不编名字**）。
//
// ## 两条照旧成立的规矩
//
//   1. **没有账号清单时如实说读不到**（`error`），不要假装「只有一个号」。
//   2. `useAccount().pick` **只在换号时真的动状态**：传进来的就是当前账号就直接忽略。
//      页面**自己**决定换号之后要不要清掉正在看的东西（聊天页清选中的会话、通讯录页清选中的
//      联系人）；换号的入口在顶栏，页面靠 `useResetOnAccount` 在渲染期发现「号变了」再去清。
//
// ## 清单各页自己取，「选了哪个号」共用一份
//
// 账号**清单**留在每个页面自己的 `useState` 里：每个页面都该能独立显示「读不到账号」
// （设计文档 §8：失败不被伪装成空），一个页面失败不该把别的页面也打成失败。
// 但「用户选了哪个号」必须是面板级的（顶栏的账号菜单与当前页要是**同一个号**），
// 那一件小事住在 `src/live/account-store.js`。
import { useCallback, useEffect, useState } from '../react.js'
import * as api from '../api.js'
import {
  nicknameOf,
  pickedAccount,
  pickAccount,
  rememberNickname,
  subscribeAccount,
} from '../account-store.js'
import { settle } from '../state.js'

/** 账号状态：`{ status, accounts, active, error }`。 */
const INITIAL_ACCOUNT = { status: 'loading', accounts: [], active: null, error: null }

/**
 * 账号：清单由**本页面自己**取（失败只影响这一页），「选了哪个号」与整个面板共用一份
 * （`account-store.js`，见文件头末段）——所以顶栏换了号，页面会跟着变。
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
    // 顶栏换了号，这一页也要跟上。**不带 `onMount`**：换页时旧页面卸载、新页面挂载，
    // `picked` 并没有变，不需要被通知一次（那会变成「挂载→通知→重渲染」的自激，见 store）。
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

/**
 * 账号清单（顶栏的账号菜单用这一份：它要列全部号，并且要能读到本机昵称）。
 *
 * 与 `useAccount()` 的区别：**不订阅换号**（顶栏自己就是换号的地方，它只要「清单」与
 * 「当前号」），但**换页回来会重读一次**——`onMount: true` 的订阅在挂载/卸载时也会被叫一次，
 * 用来重新拉一遍昵称（用户可能在别的页面里换过号、或者微信刚启动）。
 *
 * @returns {{ status: 'loading'|'ready'|'error', accounts: Array<object>,
 *   active: string|null, error: unknown, reload: () => void }}
 */
export function useAccountList() {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_ACCOUNT)

  const reload = useCallback(() => {
    // 换一个戳，让下面那个 effect 重跑（`reloadAt` 就存在同一格状态里）。
    setState((previous) => ({ ...settle(previous, INITIAL_ACCOUNT), status: 'loading', reloadAt: Date.now() }))
  }, [])

  const reloadAt = Number.isFinite(state.reloadAt) ? state.reloadAt : 0

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const answer = await api.accounts({ signal: controller.signal })
        if (controller.signal.aborted) return
        const accounts = Array.isArray(answer?.accounts) ? answer.accounts : []
        const active = typeof answer?.active === 'string' && answer.active ? answer.active : accounts[0]?.wxid ?? null
        setState((previous) => ({ ...settle(previous, INITIAL_ACCOUNT), status: 'ready', accounts, active, error: null }))
      } catch (err) {
        if (err?.name === 'AbortError') return
        setState((previous) => ({ ...settle(previous, INITIAL_ACCOUNT), status: 'error', accounts: [], active: null, error: err }))
      }
    })()
    // 换页回来就重读一次清单（见函数头）；换号本身也会走到这里（订阅在挂载/卸载时被叫一次）。
    //
    // ⚠️ **不能把这次通知再喂给 `revision`**：`onMount` 的语义是「通知里**其它**监听者」，
    // 但实现里会把它自己也算进去（见 `subscribeAccount`）。若在这里 `setRevision(v => v+1)`，
    // 而 effect 又依赖 `revision`，就会「挂载 → 通知 → 改 revision → effect 重跑 → 再挂载 …」
    // 无限循环。真机上表现为**点进微信 Live 后整页卡死**（React 报
    // `Maximum update depth exceeded`），11 个页面全都中招，因为它们共用顶栏的这句 hook。
    //
    // 需要的只是「挂载时多拉一次」，用 `reloadAt` 这一个戳就够了，不必再动 `revision`。
    const unsubscribe = subscribeAccount(() => {}, { onMount: true })
    return () => {
      controller.abort()
      unsubscribe()
    }
  }, [reloadAt])

  const knownAccounts = Array.isArray(state.accounts) ? state.accounts : []
  const picked = pickedAccount()
  const pickedKnown = picked !== null && knownAccounts.some((account) => account.wxid === picked)
  return { ...state, accounts: knownAccounts, active: pickedKnown ? picked : state.active, reload }
}

/**
 * 本机账号的昵称：`<wxid> → 昵称`（取不到的号不在表里，调用方回落到 wxid）。
 *
 * @param {Array<{wxid: string}>} accounts
 * @param {string|null} active
 * @returns {Record<string, string>}
 */
export function useAccountNames(accounts, active) {
  // 初值从缓存里取：同一会话里第二次挂上来（换页回来）不该先闪一下 wxid。
  const [names, setNames] = useState(() => {
    const out = {}
    for (const row of Array.isArray(accounts) ? accounts : []) {
      const known = nicknameOf(row?.wxid)
      if (known) out[row.wxid] = known
    }
    return out
  })
  const key = (Array.isArray(accounts) ? accounts : []).map((row) => row?.wxid ?? '').join('\u0008')

  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    void (async () => {
      const known = nicknameOf(active)
      if (known) {
        setNames((previous) => (previous[active] === known ? previous : { ...previous, [active]: known }))
        return
      }
      try {
        const rows = await api.sessions(active, { signal: controller.signal })
        if (controller.signal.aborted) return
        const name = selfNameFromSessions(rows, active)
        if (!name) return
        rememberNickname(active, name)
        setNames((previous) => (previous[active] === name ? previous : { ...previous, [active]: name }))
      } catch {
        // 读不到昵称不是错误：顶栏回落到 wxid（见 `AccountMenu`）。
      }
    })()
    return () => controller.abort()
    // `key` 进依赖：清单变了（多开时多了一个号）也该再试一次。
  }, [active, key])

  return names
}

/**
 * 「和我自己的会话」的名字 = 我的微信名称。
 *
 * 两个来源，取第一个命中的：
 *   1. `talker === 本账号 wxid`——与自己的聊天（很多人手机上就有这个会话）；
 *   2. `filehelper`（文件传输助手）——它**不是**我的名字，只作最后兜底？**不作**兜底：
 *      它的名字是「文件传输助手」，显示出来是错的。所以这里只认第 1 种。
 *
 * 读不到就是 `''`（调用方回落 wxid）。**不猜、不编**。
 *
 * @param {unknown} rows `sessions.list` 的返回（一个数组）
 * @param {string} wxid 本账号
 * @returns {string}
 */
export function selfNameFromSessions(rows, wxid) {
  const who = String(wxid ?? '').trim()
  if (!who || !Array.isArray(rows)) return ''
  const hit = rows.find((row) => {
    const talker = String(row?.talker ?? '')
    if (talker !== who) return false
    const name = String(row?.name ?? '').trim()
    // 名字就是 wxid（侧车没拿到名字时的回落）不算「读到了昵称」。
    return name !== '' && name !== talker
  })
  return hit ? String(hit.name).trim() : ''
}

// ---------------------------------------------------------------------------
// 兼容：`AccountBar` 这个**名字**还留着
// ---------------------------------------------------------------------------

/**
 * 原来的「账号行」。**现在什么都不画**（返回 `null`）。
 *
 * 为什么留着这个名字、而不直接删掉：它是全插件九个页面曾经 `import` 过的共用件，
 * 删掉之后任何一个漏改的 `import { AccountBar }` 都会在加载期抛
 * `The requested module does not provide an export named 'AccountBar'`——整页白屏，
 * 而且只在那一页出现。留一个返回 `null` 的空壳，漏改的页面最多是「没有账号行」，
 * 与现在的设计一致（换号只在顶栏）。
 *
 * 新代码**不要再 import 它**（`test/live/shell-layout.test.js` 钉着「各页不再渲染账号行」）。
 */
export function AccountBar() {
  return null
}

/** 测试与调试用：把 store 的当前值直接交给一个组件树（冒烟里代替「先跑一遍 effect」）。 */
export { ACCOUNT_STORE_TEST_HOOKS } from '../account-store.js'
