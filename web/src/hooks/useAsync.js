import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Stale-while-revalidate 异步数据 hook。
 * - 依赖变化时不清空旧数据（不再整页替换成文字占位）。
 * - 首次请求 >200ms 才显示骨架，骨架最短展示 300ms 防止闪烁。
 * - 已有数据时保持旧列表，仅置 isRefreshing（由调用方渲染顶部进度条）。
 * - loader 收到 AbortController.signal，旧请求可被取消。
 */
const SKELETON_DELAY = 200
const SKELETON_MIN = 300

export function useAsync(loader, deps, options = {}) {
  const { enabled = true } = options
  const [state, setState] = useState({
    data: null,
    error: null,
    status: 'loading',
    showSkeleton: false,
    isRefreshing: false,
  })
  const [retryTick, setRetryTick] = useState(0)

  const dataRef = useRef(null)
  const showSkeletonRef = useRef(false)
  const skeletonAtRef = useRef(0)
  const hideTimerRef = useRef(null)

  const retry = useCallback(() => setRetryTick((n) => n + 1), [])

  useEffect(() => {
    if (!enabled) return undefined

    let alive = true
    const controller = new AbortController()
    const hadData = dataRef.current !== null
    setState((prev) => ({
      ...prev,
      error: null,
      status: hadData ? 'ready' : 'loading',
      isRefreshing: hadData,
    }))

    const delayTimer = setTimeout(() => {
      if (!alive || dataRef.current !== null) return
      showSkeletonRef.current = true
      skeletonAtRef.current = Date.now()
      setState((prev) => ({ ...prev, showSkeleton: true }))
    }, SKELETON_DELAY)

    const settle = (next) => {
      clearTimeout(hideTimerRef.current)
      if (showSkeletonRef.current) {
        const remaining = SKELETON_MIN - (Date.now() - skeletonAtRef.current)
        if (remaining > 0) {
          hideTimerRef.current = setTimeout(() => {
            if (!alive) return
            showSkeletonRef.current = false
            setState(next)
          }, remaining)
          return
        }
      }
      showSkeletonRef.current = false
      setState(next)
    }

    Promise.resolve()
      .then(() => loader(controller.signal))
      .then(
        (data) => {
          if (!alive) return
          clearTimeout(delayTimer)
          dataRef.current = data
          settle({ data, error: null, status: 'ready', showSkeleton: false, isRefreshing: false })
        },
        (error) => {
          if (!alive || controller.signal.aborted) return
          clearTimeout(delayTimer)
          settle({
            data: dataRef.current,
            error,
            status: dataRef.current === null ? 'error' : 'ready',
            showSkeleton: false,
            isRefreshing: false,
          })
        },
      )

    return () => {
      alive = false
      controller.abort()
      clearTimeout(delayTimer)
      clearTimeout(hideTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, retryTick, enabled])

  return { ...state, retry }
}
