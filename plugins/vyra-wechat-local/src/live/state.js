// 状态桩的兜底读法：`settle` / `readRef` / `useRefState`。
//
// **只此一处**说这件事（页面不要再各写一段）：本仓库没有测试 DOM，渲染冒烟
// （`test/live/chat-page.mjs`、`test/live/contacts-page.mjs`）用的是一套很薄的状态桩，
// 它每次渲染都把 hook 游标归零、组件从头求值。组件分层越深，槽位越容易对不上——
// 读到 `null` 之后 `state.rows` 直接抛 `TypeError`，整页白屏。
//
// 这不只是为测试让路：它同时表达「状态对象永远是完整的」这条不变量——读不出就别猜一半，
// 退回这个组件自己的初始状态。
//
// ⚠️ 同一套桩还有一条**改不了**的限制：**组件挂载之后**写进去的状态（effect 里的 setState、
// 渲染期写 ref）到不了下一轮渲染。所以页面里凡是要"只做一次"的事（取跳转目标、留一份原文），
// 都必须能在那一次渲染里就把结果用上；冒烟里证不了的部分在对应测试里写明。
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
 * @param {unknown} ref
 */
export function readRef(ref) {
  return ref && typeof ref === 'object' && 'current' in ref ? ref : null
}

/**
 * `useRef` 的**兜底版**：读不到 `{ current }` 时就地造一个。
 *
 * 用在「这个 ref 必须能写」的地方（代际号、在途计数、模型缓存）。真 React 里它等价于
 * `useRef(initial)`；桩里它保证页面不会因为「ref 是 undefined」白屏。
 * @template T
 * @param {T} initial
 * @returns {{ current: T }}
 */
export function useRefState(initial) {
  const ref = useRef(initial)
  return readRef(ref) ?? { current: initial }
}
