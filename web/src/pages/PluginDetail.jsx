import { Link } from '../router.jsx'
import { useAsync } from '../hooks/useAsync.js'
import { useCopy } from '../hooks/useClipboard.js'
import { useI18n } from '../i18n/index.jsx'
import { CATEGORY_ORDER, categoryLabel } from '../logic/categories.js'
import { installCommandOf, isOneClickInstall } from '../logic/install.js'
import { decodeRows, loadCategory, loadLookup, loadManifest, lookupMap } from '../data/catalog.js'
import { notices, pkgToSuites, suiteById } from '../data/scenarios.js'
import Badge from '../components/ui/Badge.jsx'
import PluginIcon from '../components/ui/PluginIcon.jsx'
import Notice from '../components/scenarios/Notice.jsx'
import { ErrorPanel } from '../components/ui/ErrorPanel.jsx'

const SUITE_SHORT_KEYS = {
  acquisition: 'scenarios.anchors.funnel',
  differentiation: 'scenarios.anchors.differentiation',
  distribution: 'scenarios.anchors.matrix',
}

function suiteShortTitleKey(id) {
  return SUITE_SHORT_KEYS[id] ?? `scenarios.suites.subAnchors.${id}`
}

function DetailSkeleton() {
  return (
    <div className="detail detail-layout" aria-hidden="true">
      <div className="sk sk-back" />
      <div className="detail-head">
        <span className="sk sk-detail-icon" />
        <div className="detail-titles">
          <span className="sk sk-detail-title" />
          <span className="sk sk-pkg" />
          <span className="sk sk-pill" />
        </div>
      </div>
      <aside className="detail-install">
        <span className="sk sk-install-box" />
      </aside>
      <div className="detail-body">
        <span className="sk sk-line" />
        <span className="sk sk-line" />
      </div>
    </div>
  )
}

export default function PluginDetail({ name }) {
  const { lang, t, pick } = useI18n()
  const { copied, failed, copy } = useCopy()

  const { data, error, showSkeleton, isRefreshing, retry } = useAsync(async () => {
    const [manifest, lookup] = await Promise.all([loadManifest(), loadLookup()])
    const index = lookupMap(lookup)
    const catIdx = index.get(name)
    if (catIdx === undefined) return { manifest, plugin: null }

    const rows = await loadCategory(CATEGORY_ORDER[catIdx] ?? 'other')
    const plugin = decodeRows(rows, manifest.sources).find((item) => item.name === name) ?? null
    return { manifest, plugin, lookupNames: new Set(index.keys()) }
  }, [name])

  if (showSkeleton || !data) {
    return (
      <section className="section">
        {error ? <ErrorPanel error={error} t={t} onRetry={retry} /> : <DetailSkeleton />}
      </section>
    )
  }

  const { manifest, plugin, lookupNames } = data
  if (plugin === null) {
    return (
      <section className="section not-found">
        <h1 tabIndex={-1}>{t('detail.notFound')}</h1>
        <p className="muted"><code>{name}</code></p>
        <div className="empty-actions">
          <Link to="/plugins" query={{ q: name }} className="button primary">{t('browse.searchScope')}「{name}」</Link>
          <Link to="/plugins" className="button">{t('detail.back')}</Link>
        </div>
      </section>
    )
  }

  const title = pick(plugin.title, plugin.name)
  const description = pick(plugin.description, '')
  const command = installCommandOf(plugin)
  const oneClick = isOneClickInstall(plugin)
  const methodLabel = t(`detail.methodLabel.${plugin.install?.method ?? 'unknown'}`)
  const repoUrl = plugin.repo ? `https://github.com/${plugin.repo}` : null
  const sourceLabel = (id) => {
    const key = `browse.sourceLabels.${id}`
    const label = t(key)
    return label === key ? id : label
  }

  // 由 pkgToSuites 单一反查索引派生：回链、条件 notice、同场景插件，杜绝双份映射。
  const suiteIds = pkgToSuites.get(plugin.name) ?? []
  const visibleSuites = suiteIds.slice(0, 2)
  const extraSuites = suiteIds.length - visibleSuites.length
  const applicableNotices = notices.filter(
    (n) => (n.tone === 'compliance' || n.tone === 'gap') && n.appliesTo.includes(plugin.name),
  )
  const sameSuitePkgs = [...new Set(
    suiteIds
      .flatMap((id) => suiteById.get(id)?.chain ?? [])
      .filter((node) => node.listed && node.pkg !== plugin.name && lookupNames.has(node.pkg))
      .map((node) => node.pkg),
  )].slice(0, 12)

  function copyInstall() {
    copy(command, t('announce.copied', { name: title }), t('announce.copyFailed'))
  }

  return (
    <article className={`section detail detail-layout${isRefreshing ? ' is-refreshing' : ''}`}>
      {isRefreshing && <div className="refresh-bar" role="progressbar" aria-label={t('common.refreshing')} />}

      <nav className="breadcrumb" aria-label={t('detail.breadcrumb')}>
        <Link to="/plugins" className="back">← {t('detail.back')}</Link>
        <span className="crumb-sep" aria-hidden="true">/</span>
        <Link to="/plugins" query={{ category: plugin.category }}>{categoryLabel(plugin.category, lang)}</Link>
        <span className="crumb-sep" aria-hidden="true">/</span>
        <span aria-current="page">{title}</span>
      </nav>

      <header className="detail-head">
        <PluginIcon src={plugin.icon} name={plugin.name} title={title} size="detail" className="detail-icon" />
        <div className="detail-titles">
          <h1 tabIndex={-1}>{title}</h1>
          <code className="detail-name">{plugin.name}</code>
          <div className="card-meta">
            <Badge>{categoryLabel(plugin.category, lang)}</Badge>
            {plugin.featured && <Badge tone="brand">Vyra</Badge>}
            {!oneClick && <Badge tone="amber" dot>{t('badge.manual')}</Badge>}
            {plugin.stats?.stars != null && (
              <span className="card-recommend" title={t('detail.stars')}>★ {plugin.stats.stars.toLocaleString()} {t('detail.recommend')}</span>
            )}
          </div>
          {visibleSuites.length > 0 && (
            <div className="suite-backlink">
              <span className="suite-backlink-label">{t('detail.backlinkPrefix')}</span>
              {visibleSuites.map((id) => {
                const suite = suiteById.get(id)
                return (
                  <Link
                    key={id}
                    to={`/scenarios${suite.anchor}`}
                    className="suite-backlink-item"
                    aria-label={t('detail.suiteBacklinkSr', { title: t(suiteShortTitleKey(id)) })}
                  >
                    {t(suiteShortTitleKey(id))} →
                  </Link>
                )
              })}
              {extraSuites > 0 && (
                <span className="suite-backlink-more">
                  <span aria-hidden="true">+{extraSuites}</span>
                  <span className="sr-only">{t('detail.suiteMoreSr', { count: extraSuites })}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      <aside className="detail-install" aria-label={t('detail.install')}>
        <div className="install-panel">
          <h2>{t('detail.install')}</h2>
          {oneClick ? (
            <>
              <div className="install-box">
                <code>{command}</code>
                <button
                  type="button"
                  className={`button primary${copied ? ' is-copied' : ''}`}
                  onClick={copyInstall}
                  aria-label={t('card.copyInstall', { name: title })}
                >
                  {copied ? t('detail.copied') : failed ? t('detail.copyFailed') : t('detail.copy')}
                </button>
              </div>
              <p className="install-method-note">{t('detail.installMethod')}: {methodLabel}</p>
            </>
          ) : (
            <div className="manual-install-panel">
              <p className="manual-title">{t('detail.noInstallTitle')} · {methodLabel}</p>
              <p>{t('detail.noInstall')}</p>
              {repoUrl && (
                <a href={repoUrl} target="_blank" rel="noopener noreferrer" className="button">
                  {t('detail.openRepo')} ↗
                </a>
              )}
            </div>
          )}
        </div>
      </aside>

      <div className="detail-body">
        {description !== '' && <p className="detail-desc">{description}</p>}

        {applicableNotices.length > 0 && (
          <div className="boundaries-notices">
            {applicableNotices.map((notice) => (
              <Notice key={notice.id} notice={notice} t={t} />
            ))}
          </div>
        )}

        <section className="block">
          <h2>{t('detail.credibility')}</h2>
          <dl className="meta-grid credibility-grid">
            <div>
              <dt>{t('detail.stars')}</dt>
              <dd className="mono-num">{plugin.stats?.stars != null ? `★ ${plugin.stats.stars.toLocaleString()}` : '—'}</dd>
            </div>
            <div>
              <dt>{t('detail.sources')}</dt>
              <dd>{plugin.sources.length || 1}</dd>
            </div>
            <div>
              <dt>{t('detail.version')}</dt>
              <dd className="mono-num">{plugin.version ?? '—'}</dd>
            </div>
            <div>
              <dt>{t('detail.updated')}</dt>
              <dd>{plugin.publishedAt ? new Date(plugin.publishedAt).toLocaleDateString() : '—'}</dd>
            </div>
          </dl>
          {plugin.verified && <p className="muted verified-note">{t('detail.verifiedNote')}</p>}
        </section>

        {plugin.sources.length > 0 && (
          <section className="block">
            <h2>{t('detail.sourcesList')}</h2>
            <ul className="source-list">
              {plugin.sources.map((id) => (
                <li key={id}>
                  <code>{id}</code>
                  <span>{sourceLabel(id)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="block">
          <h2>{t('detail.metadata')}</h2>
          <dl className="meta-grid">
            <div>
              <dt>{t('detail.category')}</dt>
              <dd>{categoryLabel(plugin.category, lang)}</dd>
            </div>
            <div>
              <dt>{t('detail.installMethod')}</dt>
              <dd>{methodLabel}</dd>
            </div>
            {plugin.license && (
              <div>
                <dt>{t('detail.license')}</dt>
                <dd>{plugin.license}</dd>
              </div>
            )}
            {plugin.tags.length > 0 && (
              <div>
                <dt>{t('detail.tags')}</dt>
                <dd>{plugin.tags.slice(0, 8).join(' · ')}</dd>
              </div>
            )}
          </dl>
        </section>

        {(repoUrl || plugin.homepage) && (
          <section className="block">
            <h2>{t('detail.repo')}</h2>
            <ul className="link-list">
              {repoUrl && (
                <li>
                  <a href={repoUrl} target="_blank" rel="noopener noreferrer">
                    github.com/{plugin.repo} ↗
                  </a>
                </li>
              )}
              {plugin.homepage && (
                <li>
                  <a href={plugin.homepage} target="_blank" rel="noopener noreferrer">
                    {plugin.homepage} ↗
                  </a>
                </li>
              )}
            </ul>
          </section>
        )}

        {sameSuitePkgs.length > 0 && (
          <section className="block">
            <h2>{t('detail.sameSuiteTitle')}</h2>
            <ul className="source-list">
              {sameSuitePkgs.map((pkg) => (
                <li key={pkg}>
                  <Link to={`/plugins/${encodeURIComponent(pkg)}`}>{pkg}</Link>
                  <span aria-hidden="true">→</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </article>
  )
}
