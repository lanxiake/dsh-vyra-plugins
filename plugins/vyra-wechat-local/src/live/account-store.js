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

/**
 * 订阅者**数量变化**过几次。
 *
 * 为什么要有它：`useAccount()` 的订阅是按「活的页面/顶栏」加的。用户**换页**时，旧页面卸载
 * （订阅者 −1）、新页面挂载（+1），`picked` 一点没变——它不需要任何通知，也**不该**被通知。
 * 订阅者在换页前后是同一批功能的重新挂载，不是数据变了；把「订阅者变了」当成「数据变了」
 * 去广播，就会自激成「一只挂载→广播→驱动一次重渲染」的循环。
 * 需要**重新读一次数据**的订阅者（顶栏的账号菜单要拉本机昵称）订阅时带上 `onMount: true`，
 * 自己按这个数判断「是换页回来的」还是「别人换了号」。
 */
let mounts = 0

/** 用户选过的号；没选过是 `null`。 */
export function pickedAccount() {
  return picked
}

/** 订阅者数量变过几次（见 `mounts` 的说明）。 */
export function subscribeRevision() {
  return mounts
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

/**
 * 订阅「用户换号了」。
 *
 * `options.onMount: true` 的订阅者**还会**收到「订阅者表变过」的通知（`picked` 原样传回去，
 * 可能还是 `null`）——那是给「新挂上来 / 换页回来时要重新读自己那份数据」的组件用的（顶栏的
 * 账号菜单：换页回来要重新拉一次昵称）。缺省订阅者只认真正的换号。
 *
 * @param {(wxid: string|null) => void} listener
 * @param {{ onMount?: boolean }} [options]
 */
export function subscribeAccount(listener, options = {}) {
  listeners.add(listener)
  if (options?.onMount === true) {
    mounts += 1
    for (const other of listeners) if (other !== listener) other(picked)
    listener(picked)
  }
  return () => {
    listeners.delete(listener)
    if (options?.onMount === true) {
      mounts += 1
      for (const other of listeners) other(picked)
    }
  }
}

/**
 * 本机微信账号的**昵称**缓存（`<wxid> → 昵称`）。
 *
 * 只放昵称：清单（有哪些号、在不在跑）仍由每个页面自己取（见文件头），这里是「顶栏那颗
 * 账号按钮要显示什么名字」的一小块记忆——它是**读回来的结果**，不是用户的选择，所以不参与
 * 换号语义、也不需要广播：读到了就记下，谁要看谁取。
 */
const nicknames = new Map()

/** 记下（或覆盖）一个号的昵称。 */
export function rememberNickname(wxid, nickname) {
  const who = String(wxid ?? '')
  const name = String(nickname ?? '').trim()
  if (!who) return
  if (name) nicknames.set(who, name)
  else nicknames.delete(who)
}

/** 一个号已知的昵称；没读到过（或侧车给的空串）回 `''`。 */
export function nicknameOf(wxid) {
  return nicknames.get(String(wxid ?? '')) ?? ''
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
  nickname: (wxid) => nicknameOf(wxid),
  rememberNickname: (wxid, name) => rememberNickname(wxid, name),
  reset: () => {
    listeners.clear()
    picked = null
    mounts = 0
    nicknames.clear()
  },
})
