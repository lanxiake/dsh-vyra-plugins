import { useState } from 'react'
import { Link, navigate } from '../router.jsx'
import { useAsync } from '../hooks/useAsync.js'
import { useCopy } from '../hooks/useClipboard.js'
import { useI18n } from '../i18n/index.jsx'
import { decodeRow, loadFeatured, loadManifest, loadTop } from '../data/catalog.js'
import CatalogGrid from '../components/catalog/CatalogGrid.jsx'
import { CardSkeletonGrid } from '../components/ui/Skeleton.jsx'
import { ErrorPanel } from '../components/ui/ErrorPanel.jsx'

const PROFILES = ['web', 'work', 'auto']

export default function Home() {
  const { lang, t } = useI18n()
  const [profile, setProfile] = useState('web')
  const [search, setSearch] = useState('')
  const { copied, failed, copy } = useCopy()

  const { data, error, showSkeleton, isRefreshing, retry } = useAsync(async () => {
    const [manifest, featured, top] = await Promise.all([loadManifest(), loadFeatured(), loadTop()])
    return {
      manifest,
      featured: featured.map((row) => decodeRow(row, manifest.sources)),
      top: top.map((row) => decodeRow(row, manifest.sources)),
    }
  }, [])

  const manifest = data?.manifest
  const sources = Object.entries(manifest?.stats?.sources ?? {}).filter(([, count]) => count > 0)
  const vyraCount = manifest?.stats?.featured ?? 0
  const total = manifest?.stats?.total ?? 0
  const statVars = { total: total.toLocaleString(), sources: sources.length, count: vyraCount }

  const command = `dsh plugin --profile ${profile} add dsh-vyra-plugin-market`
  // 「Vyra 出品」= Vyra 索引源按真实 star 排序取前 4；「编辑精选」= 跨源 top 取前 4。
  const vyraTop = data ? [...data.featured].sort((a, b) => (b.stats?.stars ?? 0) - (a.stats?.stars ?? 0)).slice(0, 4) : []
  const editorsPick = data ? data.top.slice(0, 4) : []

  function submitSearch(event) {
    event.preventDefault()
    navigate('/plugins', { query: { q: search.trim() }, scroll: 'top' })
  }

  function copyInstall() {
    copy(command, t('announce.copied', { name: 'dsh-vyra-plugin-market' }), t('announce.copyFailed'))
  }

  return (
    <>
      <section className="hero">
        <div className="hero-grid">
          <div className="hero-copy">
            <p className="hero-kicker">{t('home.kicker')}</p>
            <h1 tabIndex={-1}>Everything is a <span className="accent">Plugin</span>.</h1>
            <p className="hero-sub">{t('home.subtitle', statVars)}</p>

            <form className="hero-search" onSubmit={submitSearch}>
              <div className="hero-search-field">
                <svg className="search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" strokeLinecap="round" />
                </svg>
                <input
                  data-search-input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('browse.search', statVars)}
                  aria-label={t('browse.search', statVars)}
                />
                <kbd className="kbd-hint">{t('browse.shortcut')}</kbd>
              </div>
              <button type="submit" className="button primary">{t('home.browse')}</button>
            </form>
          </div>

          <div className="hero-meta">
            <div className="hero-quick">
              <Link to="/plugins" query={{ quality: 'vyra' }} className="chip">{t('home.quickVyra')}</Link>
              <Link to="/plugins" query={{ quality: 'editors' }} className="chip">{t('home.quickEditors')}</Link>
              <Link to="/plugins" query={{ quality: 'installable' }} className="chip">{t('home.quickInstallable')}</Link>
            </div>
            <p className="hero-rec">
              <span className="rec-star">★</span>
              {t('home.recLegend')}
            </p>
          </div>

          <div className="terminal">
            <div className="terminal-bar">
              <span className="terminal-dots" aria-hidden="true"><i /><i /><i /></span>
              <span className="terminal-title">dsh · install</span>
            </div>
            <div className="terminal-body">
              <p className="terminal-label">{t('home.installTitle')}</p>
              <div className="terminal-cmd">
                <code>
                  dsh plugin --profile{' '}
                  <select
                    value={profile}
                    onChange={(event) => setProfile(event.target.value)}
                    aria-label="profile"
                  >
                    {PROFILES.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                  {' '}add dsh-vyra-plugin-market
                </code>
              </div>
              <button
                type="button"
                className={`button primary terminal-copy${copied ? ' is-copied' : ''}${failed ? ' is-failed' : ''}`}
                onClick={copyInstall}
              >
                {copied ? t('home.copied') : failed ? t('detail.copyFailed') : t('home.copy')}
              </button>
              <p className="terminal-hint">{t('home.installHint')}</p>
            </div>
            <div className="terminal-foot">
              <span>{sources.length} sources</span>
              <span className="sep">·</span>
              <span>{total.toLocaleString()} plugins</span>
              <span className="sep">·</span>
              <span>{t('home.upkeep')}</span>
            </div>
          </div>
        </div>

        <div className="stats" aria-label={t('home.statTotal')}>
          {showSkeleton || !manifest ? (
            Array.from({ length: 4 }, (_, i) => (
              <div className="stat" key={i} aria-hidden="true">
                <span className="sk sk-stat-num" />
                <span className="sk sk-stat-label" />
              </div>
            ))
          ) : (
            <>
              <div className="stat">
                <strong>{total.toLocaleString()}</strong>
                <span>{t('home.statTotal')}</span>
              </div>
              <div className="stat highlight">
                <strong>{vyraCount.toLocaleString()}</strong>
                <span>{t('home.statVyra')}</span>
              </div>
              <div className="stat">
                <strong>{sources.length}</strong>
                <span>{t('home.statSources')}</span>
              </div>
              <div className="stat">
                <strong className="stat-upkeep">{t('home.upkeep')}</strong>
                <span>{t('home.statUpkeep')}</span>
              </div>
            </>
          )}
        </div>
      </section>

      {error && !manifest && <ErrorPanel error={error} t={t} onRetry={retry} />}

      <section className={`section${isRefreshing ? ' is-refreshing' : ''}`}>
        {isRefreshing && <div className="refresh-bar" role="progressbar" aria-label={t('common.refreshing')} />}
        <div className="section-head">
          <div>
            <h2>{t('home.featured')}</h2>
            <p className="muted">{t('home.featuredNote', statVars)}</p>
          </div>
          <Link to="/plugins" query={{ quality: 'vyra' }} className="more-link">
            {t('home.viewVyra')} →
          </Link>
        </div>
        {showSkeleton || !manifest ? (
          <CardSkeletonGrid count={4} />
        ) : (
          <CatalogGrid items={vyraTop} dense />
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>{t('home.editorsPick')}</h2>
            <p className="muted">{t('home.editorsPickNote', statVars)}</p>
          </div>
          <Link to="/plugins" query={{ quality: 'editors' }} className="more-link">
            {t('home.enterMarket')} →
          </Link>
        </div>
        {showSkeleton || !manifest ? (
          <CardSkeletonGrid count={4} />
        ) : (
          <CatalogGrid items={editorsPick} dense />
        )}
      </section>

      <nav className="value-tiers" aria-label={t('scenarios.title')}>
        {[
          { key: 'acquisition', num: '01', href: '/scenarios#s-funnel' },
          { key: 'monetization', num: '02', href: '/scenarios#s-suites' },
          { key: 'brand', num: '03', href: '/scenarios#s-differentiation' },
        ].map((tier) => (
          <Link to={tier.href} className="value-tier" key={tier.key}>
            <span className="value-tier-num">{tier.num}</span>
            <span className="value-tier-title">{t(`home.valueTiers.${tier.key}.title`)}</span>
            <span className="value-tier-desc">{t(`home.valueTiers.${tier.key}.desc`)}</span>
            <span className="value-tier-link">{t('scenarios.common.enterScenario')}</span>
          </Link>
        ))}
      </nav>

      {manifest && (
        <section className="section">
          <h2>{t('home.sources')}</h2>
          <ul className="source-list">
            {sources.map(([id, count]) => (
              <li key={id}>
                <code>{id}</code>
                <span>{count.toLocaleString()}</span>
              </li>
            ))}
          </ul>
          <p className="muted footer-note">{t('home.footer', statVars)}</p>
        </section>
      )}
    </>
  )
}
