// 「用户明确选了哪个微信号」——**只有这一件事**是面板级的。
//
// ## 为什么需要它
//
// `useAccount()` 的账号清单是**每个页面自己取**的（每个页面都该能独立显示「读不到账号」，
// 那是设计文档 §8 要的：失败不被伪装成空）。但「用户选了哪个号」必须在**整个面板**里
// 是同一份：顶栏的「账号▾」切了，当前页要跟着换；页面里那一行切了，顶栏也要跟着变。
// 组件级 `useState` 做不到——顶栏与页面是两棵子树，各存一份就互相看不见。
// 原来顶栏那颗按钮干脆是个占位（没有 `onClick`），用户点了「没有用」。
//
// ## 为什么不把清单也放进来
//
// 试过：把整份账号状态（status / accounts / error）提到模块级。问题在于它是**进程级**
// 单例——上一页失败留下的 `error` 会漏给下一页，渲染冒烟里也会在用例之间串味（同一进程、
// 同一模块实例）。清单属于「这一页读到了什么」，只有**选择**属于「用户决定了什么」。
//
// ## 不落盘
//
// 这是**本次打开看哪个号**，不是设置。刷新页面回到侧车当前选中的那个号
// （`list_accounts` 的 `active`）——与「上次看的是哪一页」那条
// （`lib/live/pages.js`）同一档：只记本次会话。
/** 用户选过的号（`null` = 没选过，用侧车给的那个）。 */
let picked = null
/** 订阅者。 */
const listeners = new Set()

/** 用户选过的号；没选过是 `null`。 */
export function pickedAccount() {
  return picked
}

/**
 * 换号。**和当前一样就什么都不做**（`components/account-bar.js` 文件头第 2 条）：
 * 一次「设成同一个值」的 setState 会让页面在「以为换号了」与「其实没换」之间出现两次
 * 来源不同的状态。
 *
 * 传空串 / 非字符串视为「清掉用户的选择」，回 `false`（调用方据此决定要不要弹提示）。
 *
 * @param {string} wxid
 * @returns {boolean} 真的变了没有
 */
export function pickAccount(wxid) {
  const next = typeof wxid === 'string' && wxid ? wxid : null
  if (picked === next) return false
  picked = next
  for (const listener of listeners) listener(picked)
  return true
}

/** 订阅变化，返回退订函数（直接给 `useEffect` 用；返回 void 语义的清理函数）。 */
export function subscribeAccount(listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 测试与调试用（产物是闭包，只有从里面问得到）。
 *
 * `reset()` 让每个用例从「还没选过」开始（与 `settings-wiring.js` / `navigate.js` 同一条），
 * 否则上一个用例选的号会漏到下一个用例里。
 */
export const ACCOUNT_STORE_TEST_HOOKS = Object.freeze({
  picked: () => picked,
  set: (wxid) => pickAccount(wxid),
  reset: () => {
    listeners.clear()
    picked = null
  },
})
