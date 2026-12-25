import { useEffect, useState } from 'react'

/** 去掉 Vite base 后剩下的站点内路径。 */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '')

function readPath() {
  const pathname = window.location.pathname
  const stripped = BASE !== '' && pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname
  if (stripped.length > 1) return stripped.replace(/\/+$/, '') || '/'
  return stripped === '' ? '/' : stripped
}

/** 把 `to` 中的 `#hash` 拆出来，查询参数只能插在 hash 之前。 */
function splitTo(to) {
  const idx = String(to ?? '/').indexOf('#')
  if (idx === -1) return { path: String(to ?? '/'), hash: '' }
  return { path: String(to).slice(0, idx), hash: String(to).slice(idx) }
}

function buildUrl(to, query) {
  const { path, hash } = splitTo(to)
  let next = BASE + path
  if (query && Object.keys(query).length > 0) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== '' && value != null) params.set(key, String(value))
    }
    const qs = params.toString()
    if (qs !== '') next += '?' + qs
  }
  return next + hash
}

/**
 * 极简路径路由：不引第三方路由库，popstate + pushState 足够。
 * - 只有真正切换页面时才回到顶部；筛选变更（同路径）保持滚动位置。
 * - 仅 hash 变化时用 replaceState，不触发 scrollTo(0) 与 h1 抢焦点。
 */
export function useRoute() {
  const [path, setPath] = useState(readPath)

  useEffect(() => {
    const onPop = () => setPath(readPath())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  return path
}

/** 当前 URL hash（含 `#`），随 popstate / hashchange / vyra:hash 同步。 */
export function useHash() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const sync = () => setHash(window.location.hash)
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    window.addEventListener('vyra:hash', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('vyra:hash', sync)
    }
  }, [])
  return hash
}

export function navigate(to, options = {}) {
  const next = buildUrl(to, options.query)
  const current = window.location.pathname + window.location.search + window.location.hash
  if (next === current) return

  const prevPath = window.location.pathname
  const currentPathQuery = window.location.pathname + window.location.search
  const nextPathQuery = next.split('#')[0]
  const hashOnly = nextPathQuery === currentPathQuery

  if (hashOnly || options.replace) window.history.replaceState({}, '', next)
  else window.history.pushState({}, '', next)

  window.dispatchEvent(new PopStateEvent('popstate'))
  if (hashOnly) window.dispatchEvent(new Event('vyra:hash'))

  const routeChanged = prevPath !== window.location.pathname
  if (options.scroll === 'top' || (options.scroll !== false && routeChanged && !hashOnly)) {
    window.scrollTo({ top: 0 })
  }
}

/** 读取当前 URL 查询参数，随 popstate / replaceState 更新。 */
export function useQuery() {
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search))
  useEffect(() => {
    const onPop = () => setQuery(new URLSearchParams(window.location.search))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return query
}

export function Link({ to, query, replace, scroll, children, ...rest }) {
  const href = buildUrl(to, query)

  return (
    <a
      href={href}
      {...rest}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(to, { query, replace, scroll })
      }}
    >
      {children}
    </a>
  )
}
