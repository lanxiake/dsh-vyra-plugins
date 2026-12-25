import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, navigate, useQuery } from '../router.jsx'
import { useAsync } from '../hooks/useAsync.js'
import { useDebouncedValue } from '../hooks/useDebouncedValue.js'
import { useDensity } from '../hooks/useDensity.js'
import { useMediaQuery } from '../hooks/useMediaQuery.js'
import { useI18n } from '../i18n/index.jsx'
import { CATEGORY_ORDER, categoryLabel } from '../logic/categories.js'
import { isOneClickInstall } from '../logic/install.js'
import {
  decodeRows,
  loadAllCategories,
  loadCategory,
  loadFeatured,
  loadManifest,
  loadSearchIndex,
  loadTop,
  searchEntryMatches,
  searchEntryToPlugin,
} from '../data/catalog.js'
import CatalogGrid from '../components/catalog/CatalogGrid.jsx'
import { ErrorPanel } from '../components/ui/ErrorPanel.jsx'

const SORTS = ['recommend', 'updated', 'name']
const QUALITY_FILTERS = ['all', 'installable', 'vyra', 'editors', 'latest', 'multi']

const normalizeCategory = (value) =>
  value === 'all' || CATEGORY_ORDER.includes(value) ? value : 'all'
const normalizeQuality = (value) =>
  QUALITY_FILTERS.includes(value) ? value : 'all'
const normalizeSort = (value) =>
  SORTS.includes(value) ? value : 'recommend'

function sortPlugins(list, sort) {
  const copy = [...list]
  if (sort === 'name') copy.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  else if (sort === 'updated') {
    copy.sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')))
  } else {
    // 按真实 GitHub Star 降序，其次按名称
    copy.sort((a, b) => {
      const av = a.stats?.stars ?? 0
      const bv = b.stats?.stars ?? 0
      if (av !== bv) return bv - av
      return String(a.name).localeCompare(String(b.name))
    })
  }
  return copy
}

function applyQuality(list, filter, methodOnly = false) {
  if (filter === 'installable') return list.filter((p) => isOneClickInstall(p, { methodOnly }))
  if (filter === 'vyra') return list.filter((p) => p.featured)
  if (filter === 'editors') return list.filter((p) => (p.stats?.stars ?? 0) >= 80)
  if (filter === 'multi') return list.filter((p) => (p.sources?.length ?? 0) > 1)
  return list
}

function applySource(list, source) {
  if (source === 'all') return list
  return list.filter((p) => p.sources.includes(source))
}

function pluginMatches(plugin, needle) {
  if (needle === '') return true
  return [plugin.name, plugin.title?.zh, plugin.title?.en, ...(plugin.tags ?? [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(needle)
}

function tabKeyboard(event, index, count, onSelect, refs) {
  let next = null
  if (event.key === 'ArrowRight') next = (index + 1) % count
  else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = count - 1
  if (next === null) return
  event.preventDefault()
  onSelect(next)
  refs.current[next]?.focus()
}

export default function Browse() {
  const { lang, t } = useI18n()
  const query = useQuery()
  const requestedQ = query.get('q') ?? ''
  const requestedCategory = normalizeCategory(query.get('category') ?? 'all')
  const requestedQuality = normalizeQuality(query.get('quality') ?? 'all')
  const requestedSource = query.get('source') ?? 'all'
  const requestedSort = normalizeSort(query.get('sort') ?? 'recommend')
  const urlDensity = query.get('density')

  const [searchText, setSearchText] = useState(requestedQ)
  const debouncedQ = useDebouncedValue(searchText.trim(), 250)
  const [loadAll, setLoadAll] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [catScroll, setCatScroll] = useState({ left: false, right: false })
  const [density, setDensity] = useDensity()
  const wideEnough = useMediaQuery('(min-width: 1360px)')

  const searchRef = useRef(null)
  const categoryBarRef = useRef(null)
  const resultsRef = useRef(null)
  const qualityRefs = useRef([])
  const categoryRefs = useRef([])
  const lastWrittenQRef = useRef(requestedQ)

  useEffect(() => {
    if (urlDensity === '3' || urlDensity === '4') setDensity(urlDensity)
  }, [urlDensity, setDensity])

  // 浏览器前进/后退时把 URL 中的 q 同步回输入框；不覆盖正在输入的防抖写回。
  useEffect(() => {
    if (requestedQ !== lastWrittenQRef.current) setSearchText(requestedQ)
  }, [requestedQ])

  const manifestState = useAsync(loadManifest, [])
  const manifest = manifestState.data

  const needle = debouncedQ.trim().toLowerCase()
  const searching = needle.length >= 2
  const shortSearch = searchText.trim().length > 0 && needle.length < 2
  const useSearchIndex = searching && requestedSource === 'all'

  const searchState = useAsync(
    (signal) => (useSearchIndex ? loadSearchIndex(signal) : Promise.resolve(null)),
    [useSearchIndex],
    { enabled: useSearchIndex },
  )

  // 默认「全部分类」只加载轻量 top.json，避免首屏并行拉 12.43MB；
  // 只有显式点击「加载全部分类」或选中具体分类时才加载全量文件。
  const catalogMode = useSearchIndex
    ? 'search'
    : requestedCategory !== 'all'
      ? 'category'
      : requestedQuality === 'vyra'
        ? 'featured'
        : requestedQuality === 'editors'
          ? 'top'
          : loadAll
            ? 'all'
            : 'top'

  const catalogState = useAsync(
    (signal) => {
      if (catalogMode === 'category') return loadCategory(requestedCategory, signal)
      if (catalogMode === 'featured') return loadFeatured()
      if (catalogMode === 'all') return loadAllCategories(signal)
      return loadTop()
    },
    [catalogMode, requestedCategory],
    { enabled: catalogMode !== 'search' },
  )

  useEffect(() => {
    if (manifest && requestedSource !== 'all' && !manifest.sources.includes(requestedSource)) {
      navigate('/plugins', { query: paramsFor({ source: 'all' }), replace: true, scroll: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, requestedSource])

  const qualityNeedsFull = ['installable', 'latest', 'multi'].includes(requestedQuality)
  const searchQualityNeedsFull = ['vyra', 'editors', 'latest', 'multi'].includes(requestedQuality)
  const needsFullCatalog = !loadAll && (
    (useSearchIndex && searchQualityNeedsFull) ||
    (!useSearchIndex && requestedCategory === 'all' && (qualityNeedsFull || (searching && requestedSource !== 'all')))
  )

  const items = useMemo(() => {
    if (manifest == null || needsFullCatalog) return []
    let base
    let compact = false
    if (useSearchIndex) {
      if (searchState.data == null) return []
      const catIdx = requestedCategory === 'all' ? null : CATEGORY_ORDER.indexOf(requestedCategory)
      base = searchState.data
        .filter((entry) => (catIdx === null || entry[3] === catIdx) && searchEntryMatches(entry, needle))
        .map((entry) => searchEntryToPlugin(entry, manifest.sources))
      compact = true
    } else {
      if (catalogState.data == null) return []
      base = decodeRows(catalogState.data, manifest.sources)
      if (searching) base = base.filter((plugin) => pluginMatches(plugin, needle))
    }
    base = applySource(base, requestedSource)
    // 专属数据文件已经按 Vyra 出品 / 编辑精选筛好，不重复套阈值。
    const effectiveQuality =
      !useSearchIndex && catalogMode === 'featured'
        ? 'all'
        : !useSearchIndex && catalogMode === 'top' && requestedQuality === 'editors'
          ? 'all'
          : requestedQuality
    return { list: sortPlugins(applyQuality(base, effectiveQuality, useSearchIndex), requestedSort), compact }
  }, [
    manifest, needsFullCatalog, useSearchIndex, searchState.data, catalogState.data,
    catalogMode, needle, searching, requestedSource, requestedSort, requestedQuality, requestedCategory,
  ])

  const resultList = items?.list ?? []
  const compact = items?.compact ?? false
  const busy = manifestState.showSkeleton || (useSearchIndex ? searchState.showSkeleton : catalogState.showSkeleton)
  const isRefreshing = manifestState.isRefreshing ||
    (useSearchIndex ? searchState.isRefreshing : catalogState.isRefreshing)
  const activeError = manifestState.error ?? (useSearchIndex ? searchState.error : catalogState.error)
  const activeRetry = manifestState.error ? manifestState.retry : (useSearchIndex ? searchState.retry : catalogState.retry)

  function paramsFor(overrides = {}) {
    const q = (overrides.q ?? searchText).trim()
    const category = overrides.category ?? requestedCategory
    const quality = overrides.quality ?? requestedQuality
    const source = overrides.source ?? requestedSource
    const sort = overrides.sort ?? requestedSort
    const valueDensity = overrides.density ?? density
    return {
      q: q || undefined,
      category: category !== 'all' ? category : undefined,
      quality: quality !== 'all' ? quality : undefined,
      source: source !== 'all' ? source : undefined,
      sort: sort !== 'recommend' ? sort : undefined,
      density: valueDensity !== '3' ? valueDensity : undefined,
    }
  }

  function commit(overrides = {}, options = {}) {
    const nextQ = (overrides.q ?? searchText).trim()
    if (options.replace) lastWrittenQRef.current = nextQ
    navigate('/plugins', { query: paramsFor(overrides), replace: Boolean(options.replace), scroll: false })
  }

  function scrollToResults() {
    resultsRef.current?.scrollIntoView({ block: 'start' })
  }

  // 250ms 防抖后 replaceState，不打断输入，不触发滚动。
  useEffect(() => {
    if (debouncedQ === requestedQ) return
    commit({ q: debouncedQ }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ])

  function selectQuality(key) {
    commit({ quality: normalizeQuality(key) })
    scrollToResults()
  }

  function selectCategory(key) {
    commit({ category: normalizeCategory(key) })
    scrollToResults()
  }

  function selectSource(next) {
    const safe = next === 'all' || manifest?.sources.includes(next) ? next : 'all'
    commit({ source: safe })
  }

  function selectSort(next) {
    commit({ sort: normalizeSort(next) })
  }

  function selectDensity(next) {
    setDensity(next)
    commit({ density: next })
  }

  function resetFilters() {
    setLoadAll(false)
    setSearchText('')
    lastWrittenQRef.current = ''
    commit({ q: '', category: 'all', quality: 'all', source: 'all', sort: 'recommend' })
    scrollToResults()
  }

  function updateCatScroll() {
    const el = categoryBarRef.current
    if (!el) return
    setCatScroll({
      left: el.scrollLeft > 4,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
    })
  }

  useEffect(() => {
    const el = categoryBarRef.current
    if (!el || !manifest) return undefined
    updateCatScroll()
    const active = el.querySelector('[aria-selected="true"]')
    if (active) {
      const target = active.offsetLeft - el.clientWidth / 2 + active.offsetWidth / 2
      el.scrollTo({ left: Math.max(0, target), behavior: 'smooth' })
    }
    window.addEventListener('resize', updateCatScroll)
    return () => window.removeEventListener('resize', updateCatScroll)
  }, [requestedCategory, manifest])

  const categories = manifest?.categories.filter((entry) => entry.count > 0) ?? []
  const activeFilterCount = [
    requestedQuality !== 'all',
    requestedSource !== 'all',
    requestedSort !== 'recommend',
    density !== '3',
  ].filter(Boolean).length
  const hasActiveControls = searchText.trim() !== '' || requestedCategory !== 'all' ||
    requestedQuality !== 'all' || requestedSource !== 'all' || requestedSort !== 'recommend'

  function sourceLabel(id) {
    const key = `browse.sourceLabels.${id}`
    const label = t(key)
    return label === key ? id : label
  }

  const emptyAction = (
    <div className="empty-actions">
      <button type="button" className="button primary" onClick={resetFilters}>{t('browse.clearFilters')}</button>
      <Link to="/plugins" className="button" onClick={() => setSearchText('')}>{t('browse.viewAll')}</Link>
    </div>
  )

  return (
    <section className="section browse">
      <div className="section-head">
        <h1 tabIndex={-1}>{t('browse.title')}</h1>
      </div>

      <Link to="/scenarios" className="browse-scenarios-entry">{t('browse.scenariosEntry')}</Link>

      {/* 第 1 行：搜索 + 排序 + 来源 + 重置 */}
      <div className="toolbar">
        <div className="search-field">
          <svg className="search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            ref={searchRef}
            data-search-input
            className="search"
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') scrollToResults()
            }}
            placeholder={t('browse.search', { total: (manifest?.stats?.total ?? 0).toLocaleString() })}
            aria-label={t('browse.search', { total: (manifest?.stats?.total ?? 0).toLocaleString() })}
          />
          {searchText !== '' && (
            <button
              type="button"
              className="search-clear"
              aria-label={t('browse.clearSearch')}
              onClick={() => {
                setSearchText('')
                lastWrittenQRef.current = ''
                searchRef.current?.focus()
              }}
            >
              ×
            </button>
          )}
          <kbd className="kbd-hint">{t('browse.shortcut')}</kbd>
        </div>

        <div className={`toolbar-controls${drawerOpen ? ' is-open' : ''}`}>
          <label className="select-label">
            <span className="sr-only">{t('browse.sortRecommend')}</span>
            <select className="select" value={requestedSort} onChange={(event) => selectSort(event.target.value)}>
              {SORTS.map((key) => (
                <option key={key} value={key}>
                  {t({
                    recommend: 'browse.sortRecommend',
                    updated: 'browse.sortUpdated',
                    name: 'browse.sortName',
                  }[key])}
                </option>
              ))}
            </select>
          </label>
          <label className="select-label">
            <span className="sr-only">{t('browse.sourceAll')}</span>
            <select className="select" value={requestedSource} onChange={(event) => selectSource(event.target.value)}>
              <option value="all">{t('browse.sourceAll')}</option>
              {(manifest?.sources ?? []).map((id) => (
                <option key={id} value={id}>{sourceLabel(id)}</option>
              ))}
            </select>
          </label>
          {hasActiveControls && (
            <button type="button" className="button reset-button" onClick={resetFilters}>
              {t('browse.resetFilters')}
            </button>
          )}
          {wideEnough && (
            <label className="select-label density-label">
              <span className="sr-only">{t('browse.density')}</span>
              <select className="select" value={density} onChange={(event) => selectDensity(event.target.value)}>
                <option value="3">{t('browse.density3')}</option>
                <option value="4">{t('browse.density4')}</option>
              </select>
            </label>
          )}
        </div>

        <button
          type="button"
          className="button filter-toggle"
          aria-expanded={drawerOpen}
          aria-controls="browse-filter-drawer"
          onClick={() => setDrawerOpen((open) => !open)}
        >
          {t('browse.filters')}
          {activeFilterCount > 0 && <span className="filter-badge">{activeFilterCount}</span>}
        </button>
      </div>

      {/* 第 2 行：质量分层 tablist + 分类横向滚动 tab 条 */}
      <div className="filter-rows">
        <div className="quality-bar" role="tablist" aria-label={t('browse.quality')}>
          {QUALITY_FILTERS.map((key, index) => {
            const label = {
              all: t('browse.filterAll'),
              installable: t('browse.filterInstallable'),
              vyra: t('browse.filterVyra'),
              editors: t('browse.filterEditors'),
              latest: t('browse.filterLatest'),
              multi: t('browse.filterMultiSource'),
            }[key]
            const active = requestedQuality === key
            return (
              <button
                key={key}
                ref={(el) => { qualityRefs.current[index] = el }}
                type="button"
                role="tab"
                id={`quality-tab-${key}`}
                aria-controls="browse-results"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={`tab${active ? ' active' : ''}${key === 'vyra' ? ' vyra' : ''}`}
                onClick={() => selectQuality(key)}
                onKeyDown={(event) => tabKeyboard(event, index, QUALITY_FILTERS.length, (next) => selectQuality(QUALITY_FILTERS[next]), qualityRefs)}
              >
                {label}
                {key === 'vyra' && <span className="tab-count">{manifest?.stats?.featured ?? 0}</span>}
              </button>
            )
          })}
        </div>

        <div className={`category-bar-wrap${catScroll.left ? ' has-left' : ''}${catScroll.right ? ' has-right' : ''}`}>
          <div
            className="category-bar"
            ref={categoryBarRef}
            role="tablist"
            aria-label={t('browse.allCategories')}
            onScroll={updateCatScroll}
          >
            {[{ key: 'all', count: manifest?.stats?.total ?? 0, label: t('browse.allCategories') },
              ...categories.map((entry) => ({ key: entry.key, count: entry.count, label: categoryLabel(entry.key, lang) })),
            ].map((entry, index) => {
              const active = !searching && requestedCategory === entry.key
              return (
                <button
                  key={entry.key}
                  ref={(el) => { categoryRefs.current[index] = el }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className={`category-tab${active ? ' active' : ''}`}
                  onClick={() => selectCategory(entry.key)}
                  onKeyDown={(event) => {
                    const list = ['all', ...categories.map((c) => c.key)]
                    tabKeyboard(event, index, list.length, (next) => selectCategory(list[next]), categoryRefs)
                  }}
                >
                  <span>{entry.label}</span>
                  <span className="category-count">{entry.count.toLocaleString()}</span>
                </button>
              )
            })}
          </div>
          {catScroll.right && (
            <button
              type="button"
              className="category-scroll-btn"
              aria-label={t('browse.scrollCategoriesRight')}
              onClick={() => categoryBarRef.current?.scrollBy({ left: 260, behavior: 'smooth' })}
            >
              →
            </button>
          )}
        </div>
      </div>

      <div className="result-count" aria-live="polite" aria-atomic="true">
        {busy ? (
          <span>{t('common.refreshing')}</span>
        ) : (
          <>
            {t('browse.found')} <b>{resultList.length.toLocaleString()}</b> {t('browse.pluginsFound')}
            {!needsFullCatalog && (() => {
              const parts = t('browse.sortedBy').split('★')
              return <> · {parts[0]}<span className="rec-star">★</span>{parts[1]}</>
            })()}
          </>
        )}
      </div>

      {activeError && (
        <ErrorPanel error={activeError} t={t} onRetry={activeRetry} />
      )}

      {shortSearch ? (
        <p className="hint-panel">{t('browse.searchShort')}</p>
      ) : needsFullCatalog ? (
        <div className="callout-panel">
          <p>{t('browse.loadAllHint', {
            shown: '12',
            total: (manifest?.stats?.total ?? 0).toLocaleString(),
          })}</p>
          <button type="button" className="button primary" onClick={() => setLoadAll(true)}>
            {t('browse.loadAllCategories', { total: (manifest?.stats?.total ?? 0).toLocaleString() })}
          </button>
        </div>
      ) : !loadAll && !useSearchIndex && requestedCategory === 'all' && (
        <div className="callout-panel callout-subtle">
          <p>{t('browse.loadAllHint', {
            shown: (catalogState.data?.length ?? 0).toLocaleString(),
            total: (manifest?.stats?.total ?? 0).toLocaleString(),
          })}</p>
          <button type="button" className="button" onClick={() => setLoadAll(true)}>
            {t('browse.loadAllCategories', { total: (manifest?.stats?.total ?? 0).toLocaleString() })}
          </button>
        </div>
      )}

      <div ref={resultsRef} className="results-anchor" />
      <div id="browse-results" role="tabpanel" aria-labelledby={`quality-tab-${requestedQuality}`}>

      {busy ? (
        <CatalogGrid items={[]} compact={useSearchIndex} skeleton skeletonCount={useSearchIndex ? 8 : 6} />
      ) : (
        <CatalogGrid
          items={resultList}
          compact={compact}
          isRefreshing={isRefreshing}
          emptyAction={emptyAction}
        />
      )}
      </div>
    </section>
  )
}
