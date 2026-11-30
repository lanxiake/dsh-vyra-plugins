// 长列表的**增量渲染**：先画一屏，滚到底再画下一屏。
//
// ## 为什么需要它
//
// 用户第 2 条：「聊天和通讯录查询都很慢，还有一些其他页面加载也很慢」。
//
// 实测（`scripts/probe-perf.mjs`，真数据真 DOM）：
//
//   contacts    847ms   1030 行     ← 一次画完 1030 个行组件
//   chat        161ms      0 行     （打开会话后才是大头）
//   sns         100ms
//   resources   109ms
//
// 后端并不慢（`sessions.list` 243ms / `history.read` 120~490ms / `contacts.list` 15ms），
// 慢的是**首屏把每一行都建出来了**：1030 个 `ContactRow`，每个里面还有头像、两段文字、
// 尾随胶囊。建一次 800ms，之后任何状态变化还要重渲染整批。
//
// ## 为什么是「增量」而不是真正的虚拟滚动
//
// 真正的虚拟滚动要量每行高度、处理不定高、还要接管滚动位置——那是几百行的复杂度，
// 而且一旦算错就是「滚着滚着跳一下」这类难查的毛病。这里要解决的只是「一次别建太多」：
// 先建 `step` 行，滚到接近底部再加 `step`。行高不参与计算，所以**不可能**出现位置错乱。
//
// 代价是最底部会多渲染一屏左右的内容——这个代价换来的是「点开就有」。
//
// 这也是 React 官方文档里推荐的第一种做法（"render a portion at a time"），
// 在「一千行以内」这个量级上，它和虚拟滚动的性能差距远小于它省下的复杂度。
import { useCallback, useRef, useState } from './react.js'

/** 一屏先画多少行：够填满任何常见窗口（每行约 44px）。 */
export const FIRST_CHUNK = 60

/** 每次「滚到底」再加多少行。 */
export const NEXT_CHUNK = 60

/**
 * @param {number} total 一共多少行（变了就从头算：换了筛选、换了搜索词）
 * @param {{ first?: number, step?: number }} [options]
 * @returns {{ visible: number, containerRef: (node: object|null) => void, onScroll: (event: object) => void, more: () => void }}
 */
export function useProgressiveRows(total, { first = FIRST_CHUNK, step = NEXT_CHUNK } = {}) {
  const count = Number.isSafeInteger(total) && total > 0 ? total : 0
  const [visible, setVisible] = useState(() => Math.min(count, first))

  // `total` 变了（换了筛选 / 搜索词 / 换了号）：回到第一屏。
  //
  // 用 ref 记住上一次的 total：直接拿 `visible` 和 `count` 比会在「count 变小」时
  // 反复 setState（1074 → 60 → 又比一次…）。ref 只在**总数真的变了**那一刻重置一次。
  const lastTotal = useRef(count)
  if (lastTotal.current !== count) {
    lastTotal.current = count
    // 渲染期同步状态是 React 允许的「派生自 props 的状态」写法（不需要 effect，也不会多一帧）。
    if (visible !== Math.min(count, first)) setVisible(Math.min(count, first))
  }

  // 到底了就再加一屏。`visible` 已经 >= count 时什么都不做（不会无限加）。
  const more = useCallback(() => {
    setVisible((current) => {
      if (current >= count) return current
      return Math.min(count, current + step)
    })
  }, [count, step])

  /**
   * 滚动到接近底部时自动加一屏。
   *
   * 「接近底部」留 200px 余量：用户还没真正到底就已经有下一屏了，滚起来是连续的。
   * 高度拿不到（jsdom / 隐藏容器）时**不**自动加——宁可让用户点「再显示一些」，
   * 也不要因为一次 `NaN` 比较就把一千行全建出来。
   */
  const onScroll = useCallback((event) => {
    const node = event?.currentTarget
    if (!node || typeof node.scrollTop !== 'number') return
    const height = Number(node.clientHeight)
    const scrollHeight = Number(node.scrollHeight)
    if (!Number.isFinite(height) || !Number.isFinite(scrollHeight) || height <= 0) return
    if (node.scrollTop + height >= scrollHeight - 200) more()
  }, [more])

  const containerRef = useRef(null)

  return { visible, more, onScroll, containerRef }
}