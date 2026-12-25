import { Link } from '../router.jsx'
import { useAsync } from '../hooks/useAsync.js'
import { useCopy } from '../hooks/useClipboard.js'
import { useI18n } from '../i18n/index.jsx'
import { loadManifest } from '../data/catalog.js'
import { notices, stages, workbenches } from '../data/scenarios.js'
import { INDEX_URLS } from '../logic/site.js'
import Notice from '../components/scenarios/Notice.jsx'
import { ErrorPanel } from '../components/ui/ErrorPanel.jsx'

const SOURCE_URLS = {
  vyra: 'https://github.com/lanxiake/dsh-vyra-plugins',
  market: 'https://dsh-plugin.shop',
  dshmarket: 'https://dshmarket.com',
  dshopen: 'https://dshopen.org',
  dshtui: 'https://go.dshtui.com',
}

const INSTALL_CODE = 'dsh plugin --profile web add <package-name>'

export default function Docs() {
  const { t } = useI18n()
  const { copied, failed, copy } = useCopy()
  const { data: manifest, error, retry } = useAsync(loadManifest, [])

  const sourceCounts = manifest?.stats?.sources ?? {}
  const activeSources = Object.entries(sourceCounts).filter(([, count]) => count > 0)
  const sourceList = (manifest?.sources ?? Object.keys(SOURCE_URLS)).map((id) => ({
    id,
    count: sourceCounts[id] ?? 0,
    url: SOURCE_URLS[id] ?? '—',
  }))

  return (
    <article className="section docs">
      <h1 tabIndex={-1}>{t('docs.title')}</h1>
      <p className="muted">{t('docs.intro')}</p>

      <nav className="docs-anchors" aria-label={t('docs.title')}>
        <a href="#docs-install">{t('docs.installTitle')}</a>
        <a href="#docs-index">{t('docs.indexTitle')}</a>
        <a href="#docs-sources">{t('docs.sourceTitle')}</a>
        <a href="#docs-workbenches">{t('docs.workbenchesTitle')}</a>
        <a href="#docs-boundaries">{t('docs.boundariesTitle')}</a>
      </nav>

      {error && <ErrorPanel error={error} t={t} onRetry={retry} />}

      <section className="block" id="docs-install">
        <h2>{t('docs.installTitle')}</h2>
        <p>{t('docs.installBody')}</p>
        <div className="code-block">
          <code>{INSTALL_CODE}</code>
          <button
            type="button"
            className="button code-copy"
            aria-label={t('docs.copyCode')}
            onClick={() => copy(INSTALL_CODE, t('docs.copyCode'), t('announce.copyFailed'))}
          >
            {copied ? t('detail.copied') : failed ? t('detail.copyFailed') : t('detail.copy')}
          </button>
        </div>
      </section>

      <section className="block" id="docs-index">
        <h2>{t('docs.indexTitle')}</h2>
        <p>{t('docs.indexBody')}</p>
        <dl className="meta-grid">
          <div>
            <dt>{t('docs.indexDomestic')}</dt>
            <dd><code className="break">{INDEX_URLS.domestic}</code></dd>
          </div>
          <div>
            <dt>{t('docs.indexOverseas')}</dt>
            <dd><code className="break">{INDEX_URLS.overseas}</code></dd>
          </div>
        </dl>
      </section>

      <section className="block" id="docs-sources">
        <h2>{t('docs.sourceTitle')}</h2>
        <p>{t('docs.sourceBody', { active: activeSources.length })}</p>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t('docs.sourceTableSource')}</th>
                <th scope="col">{t('docs.sourceTableUrl')}</th>
                <th scope="col">{t('docs.sourceTableCount')}</th>
              </tr>
            </thead>
            <tbody>
              {sourceList.map((item) => (
                <tr key={item.id} className={item.count === 0 ? 'row-muted' : ''}>
                  <td><code>{item.id}</code></td>
                  <td className="break">{item.url}</td>
                  <td className="mono-num">{item.count.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="block" id="docs-workbenches">
        <h2>{t('docs.workbenchesTitle')}</h2>
        <p>{t('docs.workbenchesIntro')}</p>
        <div className="workbench-grid">
          {workbenches.map((wb) => (
            <article className="summary-card workbench-card" key={wb.id}>
              <div>
                <span className="workbench-id">{wb.id}</span>
                <h3>{t(wb.titleKey)}</h3>
              </div>
              <p className="workbench-summary">{t(wb.summaryKey)}</p>
              <ul className="workbench-members" aria-label={t('scenarios.workbenches.members')}>
                {wb.members.map((member) => (
                  <li key={member.name}>
                    {member.enabled ? (
                      <Link to={`/plugins/${encodeURIComponent(member.name)}`}>{member.name}</Link>
                    ) : (
                      <span className="workbench-off" aria-disabled="true">
                        <span className="sr-only">{t('scenarios.common.defaultOffAria', { pkg: member.name })}</span>
                        <span aria-hidden="true">{member.name}</span>
                        <span className="workbench-off-label">{t('scenarios.common.defaultOff')}</span>
                      </span>
                    )}
                    {member.required && (
                      <span className="workbench-required">{t('scenarios.common.required')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="block" id="docs-boundaries">
        <h2>{t('docs.boundariesTitle')}</h2>
        <p>{t('docs.boundariesIntro')}</p>
        <div className="boundaries-notices">
          {notices.filter((notice) => notice.tone !== 'planned').map((notice) => (
            <Notice key={notice.id} notice={notice} t={t} />
          ))}
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t('scenarios.boundaries.col.stage')}</th>
                <th scope="col">{t('scenarios.boundaries.col.gap')}</th>
                <th scope="col">{t('scenarios.boundaries.col.detail')}</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((stage) => (
                <tr key={stage.id}>
                  <td>{t(stage.titleKey)}</td>
                  <td>{t(stage.gapKey)}</td>
                  <td className="row-muted">{t(stage.canDoKey)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="footer-note">
          <Link to="/scenarios#s-boundaries" className="text-link">{t('docs.boundariesLink')}</Link>
        </p>
      </section>
    </article>
  )
}
