// 状态桩的兜底读法：`settle` / `readRef` / `useRefState`。
//
// 为什么有这一层：本仓库**没有测试 DOM**，页面的渲染冒烟（`test/live/chat-page.mjs`、
// `test/live/contacts-page.mjs`）用的是一套很薄的状态桩，组件分层越深，hook 槽位就越容易串。
// 读到 `null` 之后 `state.rows` 直接抛 `TypeError`，整页白屏。
//
// 这不只是为测试让路：它同时表达了「状态对象永远是完整的」这条不变量——读不出就别猜一半，
// 退回这个组件自己的初始状态。放在这里而不是各页自己抄一份，是因为聊天页拆出共用件之后，
// 共用件自己也要读状态（`AccountBar` 之下的 `useAccount` 就在本模块的使用者里）。
import { useRef } from './react.js'

/**
 * `useState` 的槽位里读到了一个**不是对象**的值（`null` / `undefined`）时，当成「还没设过」。
 * @template T
 * @param {T | null | undefined} value
 * @param {T} initial
 * @returns {T}
 */
export function settle(value, initial) {
  return value && typeof value === 'object' ? value : initial
}

/**
 * 读一个 `useRef` 的返回值；**读不到**（不是 `{ current }`）就给 `null`，由调用方决定怎么办。
 * 真 React 里 `useRef` 一定返回 `{ current }`，而渲染冒烟的桩在组件分层很深时可能对不上槽位。
 * @param {unknown} ref
 */
export function readRef(ref) {
  return ref && typeof ref === 'object' && 'current' in ref ? ref : null
}

/**
 * `useRef` 的**兜底版**：读不到 `{ current }` 时就地造一个。
 *
 * 用在「这个 ref 必须能写」的地方（代际号、在途计数、模型缓存）。真 React 里它等价于
 * `useRef(initial)`；渲染冒烟的桩里，它保证页面不会因为「ref 是 undefined」白屏。
 * 注意它**不**跨那一次渲染保存：桩里读不到槽位意味着本来就没有可用的持久化。
 * @template T
 * @param {T} initial
 * @returns {{ current: T }}
 */
export function useRefState(initial) {
  const ref = useRef(initial)
  return readRef(ref) ?? { current: initial }
}
