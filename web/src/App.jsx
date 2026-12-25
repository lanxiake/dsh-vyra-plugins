import { useEffect, useRef } from 'react'
import { Link, navigate, useRoute } from './router.jsx'
import Header from './components/layout/Header.jsx'
import Footer from './components/layout/Footer.jsx'
import LiveRegion from './components/ui/LiveRegion.jsx'
import Home from './pages/Home.jsx'
import Browse from './pages/Browse.jsx'
import PluginDetail from './pages/PluginDetail.jsx'
import Docs from './pages/Docs.jsx'
import Scenarios from './pages/Scenarios.jsx'
import { useI18n } from './i18n/index.jsx'
import { useDensity } from './hooks/useDensity.js'
import { scenarioTargetIds } from './data/scenarios.js'

function match(path) {
  if (path === '/') return { page: 'home' }
  if (path === '/plugins') return { page: 'browse' }
  if (path === '/docs') return { page: 'docs' }
  if (path === '/scenarios') return { page: 'scenarios' }
  const detail = path.match(/^\/plugins\/(.+)$/)
  if (detail) return { page: 'detail', name: decodeURIComponent(detail[1]) }
  return { page: '404' }
}

export default function App() {
  const path = useRoute()
  const route = match(path)
  const { t } = useI18n()
  useDensity()
  const prevPathRef = useRef(null)

  useEffect(() => {
    const titles = {
      home: 'meta.titleHome',
      browse: 'meta.titleBrowse',
      docs: 'meta.titleDocs',
      scenarios: 'meta.titleScenarios',
      detail: 'meta.titleDetail',
      '404': 'meta.title404',
    }
    document.title = t(titles[route.page], route.name ? { name: route.name } : undefined)

    // 路由切换焦点迁移到 <h1 tabindex="-1">；仅查询参数或 hash 变化不抢焦点。
    // 带场景深链 hash 时焦点由 Scenarios 的目标标题接管，避免 h1 覆盖。
    const hashTarget = window.location.hash.slice(1)
    const hasScenarioHash = route.page === 'scenarios' && scenarioTargetIds.includes(hashTarget)
    if (prevPathRef.current !== null && prevPathRef.current !== path && !hasScenarioHash) {
      const h1 = document.querySelector('main h1')
      if (h1) {
        if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1')
        h1.focus({ preventScroll: true })
      }
    }
    prevPathRef.current = path
  }, [path, route.page, route.name, t])

  // ⌘K / Ctrl+K 聚焦当前页搜索框；没有搜索框则跳到市场并聚焦。
  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        const input = document.querySelector('[data-search-input]')
        if (input) {
          input.focus()
          input.select?.()
          return
        }
        navigate('/plugins', { scroll: false })
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const next = document.querySelector('[data-search-input]')
            next?.focus()
          })
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [path])

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">{t('common.skipToContent')}</a>
      <Header path={path} />
      <main className="main" id="main-content">
        {route.page === 'home' && <Home />}
        {route.page === 'browse' && <Browse />}
        {route.page === 'detail' && <PluginDetail name={route.name} />}
        {route.page === 'docs' && <Docs />}
        {route.page === 'scenarios' && <Scenarios />}
        {route.page === '404' && (
          <section className="section">
            <h1 tabIndex={-1}>404</h1>
            <p className="muted">{t('notFound')}</p>
            <Link to="/plugins" className="button primary">{t('detail.back')}</Link>
          </section>
        )}
      </main>
      <Footer />
      <LiveRegion />
    </div>
  )
}
