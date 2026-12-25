import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 增量列表：只渲染第一批，末尾哨兵进入视口时追加下一批；
 * 同时返回 loadMore，供「加载更多」按钮做键盘兜底。
 * 移植自 dsh-plugin-hub `src/client/hooks/useIncrementalList.ts`（MIT）。
 */
const PAGE_SIZE = 100
const PRELOAD_MARGIN = '800px 0px'

export function useIncrementalList(items) {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const sentinelRef = useRef(null)

  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [items])

  const loadMore = useCallback(() => {
    setLimit((current) => Math.min(current + PAGE_SIZE, items.length))
  }, [items.length])

  useEffect(() => {
    const el = sentinelRef.current
    if (el === null || limit >= items.length) return undefined

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((current) => Math.min(current + PAGE_SIZE, items.length))
        }
      },
      { rootMargin: PRELOAD_MARGIN },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [limit, items.length])

  return {
    visible: items.slice(0, limit),
    sentinelRef,
    total: items.length,
    hasMore: limit < items.length,
    loadMore,
  }
}
