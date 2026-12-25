import { useEffect, useState } from 'react'
import { Link, useHash } from '../router.jsx'
import { useI18n } from '../i18n/index.jsx'
import { useCopy } from '../hooks/useClipboard.js'
import { useMediaQuery } from '../hooks/useMediaQuery.js'
import {
  noticeById,
  notices,
  plannedPackages,
  scenarioAnchors,
  scenarioTargetIds,
  stages,
  suiteById,
  suites,
  workbenches,
} from '../data/scenarios.js'
import Chain, { UnlistedNode } from '../components/scenarios/Chain.jsx'
import Notice from '../components/scenarios/Notice.jsx'

const FUNNEL_CMD = 'dsh plugin --profile web add dsh-vyra-free-model'
const SUITE_CARD_IDS = ['xianyu', 'creator', 'private', 'automation']
const SUITE_SUB_ANCHORS = new Set(SUITE_CARD_IDS.map((id) => `#suite-${id}`))
const SCROLL_OFFSET = 120

/** 子锚点高亮归属到父锚点（#suite-* → #s-suites），保证 6 项锚点条始终有当前项。 */
function highlightOf(hash) {
  if (SUITE_SUB_ANCHORS.has(hash)) return '#s-suites'
  return hash
}

const LEGEND = [
  { key: 'listed', className: 'legend-listed' },
  { key: 'unlisted', className: 'legend-unlisted' },
  { key: 'compliance', className: 'legend-compliance' },
  { key: 'gap', className: 'legend-gap' },
]

export default function Scenarios() {
  const { t } = useI18n()
  const { copied, failed, copy } = useCopy()
  const hash = useHash()
  const stacked = useMediaQuery('(max-width: 959px)')
  const [activeHash, setActiveHash] = useState(() => highlightOf(window.location.hash))

  // hash 状态机：route-enter / hash-only-change / hashchange / popstate 共用此路径。
  // 只移动目标标题焦点并滚动到目标；无 hash 时不滚动、不抢 h1 焦点。
  useEffect(() => {
    const raw = window.location.hash
    setActiveHash(highlightOf(raw))
    if (raw === '' || !scenarioTargetIds.includes(raw.slice(1))) return undefined

    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(raw.slice(1))
      if (!target) return
      const heading = target.matches('h1, h2, h3') ? target : target.querySelector('h2, h3')
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      // 显式计算滚动位置，避免 scroll-padding-top 与 scroll-margin-top 叠加成 240px。
      const top = target.getBoundingClientRect().top + window.scrollY - SCROLL_OFFSET
      window.scrollTo({ top: Math.max(0, top), behavior: reduced ? 'auto' : 'smooth' })
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
        heading.focus({ preventScroll: true })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [hash])

  const funnel = suiteById.get('acquisition')
  const differentiation = suiteById.get('differentiation')
  const suiteCards = SUITE_CARD_IDS.map((id) => suiteById.get(id))
  const complianceById = new Map(notices.filter((n) => n.tone === 'compliance').map((n) => [n.id, n]))
  const endorsementNotice = noticeById.get('imEndorsement')
  // 边界段只收合规与缺口：planned 提示回到各自语境（Step01 常驻 caveat / 差异化链背书）。
  const boundaryNotices = notices.filter((n) => n.tone !== 'planned')

  function copyFunnel() {
    copy(FUNNEL_CMD, t('scenarios.funnel.step1.copied'), t('scenarios.funnel.step1.copyFailed'))
  }

  return (
    <div className="scenarios">
      <header className="section scenarios-head">
        <h1 tabIndex={-1}>{t('scenarios.title')}</h1>
        <p className="muted scenarios-intro">{t('scenarios.intro')}</p>

        <ul className="scenarios-legend" aria-label={t('scenarios.legendTitle')}>
          {LEGEND.map((item) => (
            <li key={item.key} className={item.className}>
              {t(`scenarios.legend.${item.key}`)}
            </li>
          ))}
        </ul>

        <nav className="scenarios-anchors" aria-label={t('scenarios.title')}>
          {scenarioAnchors.map((item) => (
            <Link
              key={item.id}
              to={`/scenarios#${item.id}`}
              className={`scenarios-anchor${activeHash === `#${item.id}` ? ' active' : ''}`}
              aria-current={activeHash === `#${item.id}` ? 'location' : undefined}
            >
              {t(item.labelKey)}
            </Link>
          ))}
        </nav>
      </header>

      {/* #s-funnel：拉新三步漏斗，Step01 为全页唯一主 CTA */}
      <section className="section" id="s-funnel">
        <h2 tabIndex={-1}>{t('scenarios.funnel.title')}</h2>
        <p className="muted">{t('scenarios.funnel.intro')}</p>
        <p className="chain-hint">{t('scenarios.common.chainHint')}</p>

        <div className="funnel">
          <article className="funnel-step">
            <h3>{t('scenarios.funnel.step1.title')}</h3>
            <p>{t('scenarios.funnel.step1.body')}</p>
            <div className="funnel-cmd">
              <code>{FUNNEL_CMD}</code>
            </div>
            <button
              type="button"
              className={`button primary funnel-copy${copied ? ' is-copied' : ''}${failed ? ' is-failed' : ''}`}
              onClick={copyFunnel}
            >
              {copied
                ? t('scenarios.funnel.step1.copied')
                : failed
                  ? t('scenarios.funnel.step1.copyFailed')
                  : t('scenarios.funnel.step1.copy')}
            </button>
            <p className="funnel-caveat">{t('scenarios.funnel.step1.caveat')}</p>
          </article>

          <article className="funnel-step">
            <h3>{t('scenarios.funnel.step2.title')}</h3>
            <p>{t('scenarios.funnel.step2.body')}</p>
            <Link to="/plugins/dsh-vyra-plugin-market" className="text-link funnel-link">
              {t('scenarios.funnel.step2.link')}
            </Link>
          </article>

          <article className="funnel-step">
            <div className="funnel-step-inner">
              <h3>{t('scenarios.funnel.step3.title')}</h3>
              <p>{t('scenarios.funnel.step3.body')}</p>
              <UnlistedNode pkg={funnel.chain[2].pkg} labelKey="scenarios.common.unlisted" t={t} />
              <p className="planned-tag">{t('scenarios.funnel.step3.plannedTag')}</p>
            </div>
          </article>
        </div>
      </section>

      {/* #s-suites：4 条可落地变现/自动化套件链 */}
      <section className="section" id="s-suites">
        <h2 tabIndex={-1}>{t('scenarios.suites.title')}</h2>
        <p className="muted">{t('scenarios.suites.intro')}</p>
        <p className="chain-hint">{t('scenarios.common.chainHint')}</p>

        <nav className="suite-subanchors" aria-label={t('scenarios.suites.title')}>
          {suiteCards.map((suite) => (
            <Link key={suite.id} to={`/scenarios${suite.anchor}`} className="suite-subanchor">
              {t(`scenarios.suites.subAnchors.${suite.id}`)}
            </Link>
          ))}
        </nav>

        <div className="suite-grid">
          {suiteCards.map((suite) => (
            <article className="card suite-card" id={suite.anchor.slice(1)} key={suite.id}>
              <p className="suite-priority">{suite.priority}</p>
              <h3 tabIndex={-1}>{t(suite.titleKey)}</h3>
              <p className="suite-summary">{t(suite.summaryKey)}</p>
              <Chain chain={suite.chain} t={t} />
              {suite.collaboration?.verified && (
                <p className="chain-sync">{t(suite.collaboration.evidenceKey)}</p>
              )}
              {suite.noticeKeys
                .filter((id) => complianceById.has(id))
                .map((id) => (
                  <Notice key={id} notice={complianceById.get(id)} t={t} className="notice--compact" />
                ))}
            </article>
          ))}
        </div>
      </section>

      {/* #s-differentiation：技术品牌链 */}
      <section className="section" id="s-differentiation">
        <h2 tabIndex={-1}>{t('scenarios.differentiation.title')}</h2>
        <p className="muted">{t('scenarios.differentiation.intro')}</p>
        <p className="chain-hint">{t('scenarios.common.chainHint')}</p>
        <Chain chain={differentiation.chain} t={t} />
        {endorsementNotice && (
          <Notice notice={endorsementNotice} t={t} className="notice--compact" />
        )}
      </section>

      {/* #s-matrix：7 环节矩阵；两套 DOM 只挂载一套 */}
      <section className="section" id="s-matrix">
        <h2 tabIndex={-1}>{t('scenarios.matrix.title')}</h2>
        <p className="muted">{t('scenarios.matrix.intro')}</p>

        {stacked ? (
          <dl className="matrix-stack" aria-label={t('scenarios.matrix.stackAria')}>
            {stages.map((stage) => (
              <div className="matrix-stack-item" key={stage.id}>
                <dt>{t(stage.titleKey)}</dt>
                <dd>
                  <span className="matrix-stack-label">{t('scenarios.matrix.col.packages')}</span>
                  <ul className="matrix-pkgs">
                    {stage.packages.map((pkg) => (
                      <li key={pkg}>
                        <Link to={`/plugins/${encodeURIComponent(pkg)}`}>{pkg}</Link>
                      </li>
                    ))}
                  </ul>
                </dd>
                <dd>
                  <span className="matrix-stack-label">{t('scenarios.matrix.col.canDo')}</span>
                  <p>{t(stage.canDoKey)}</p>
                </dd>
                <dd>
                  <span className="matrix-stack-label">{t('scenarios.matrix.col.gap')}</span>
                  <span className={`matrix-gap${stage.gapKey === 'scenarios.stages.gapNone' ? ' matrix-gap--none' : ''}`}>
                    {t(stage.gapKey)}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="table-wrap">
            <table className="matrix">
              <thead>
                <tr>
                  <th scope="col">{t('scenarios.matrix.col.stage')}</th>
                  <th scope="col">{t('scenarios.matrix.col.packages')}</th>
                  <th scope="col">{t('scenarios.matrix.col.canDo')}</th>
                  <th scope="col">{t('scenarios.matrix.col.gap')}</th>
                </tr>
              </thead>
              <tbody>
                {stages.map((stage) => (
                  <tr key={stage.id}>
                    <th scope="row">{t(stage.titleKey)}</th>
                    <td>
                      <ul className="matrix-pkgs">
                        {stage.packages.map((pkg) => (
                          <li key={pkg}>
                            <Link to={`/plugins/${encodeURIComponent(pkg)}`}>{pkg}</Link>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td>{t(stage.canDoKey)}</td>
                    <td>
                      <span className={`matrix-gap${stage.gapKey === 'scenarios.stages.gapNone' ? ' matrix-gap--none' : ''}`}>
                        {t(stage.gapKey)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* #s-workbenches：5 个真实模板卡，enabled:false 成员纯文本无链接 */}
      <section className="section" id="s-workbenches">
        <h2 tabIndex={-1}>{t('scenarios.workbenches.title')}</h2>
        <p className="muted">{t('scenarios.workbenches.intro')}</p>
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

      {/* #s-boundaries：合规边界 + 已知缺口 + 规划中 3 包纯文字清单 */}
      <section className="section" id="s-boundaries">
        <h2 tabIndex={-1}>{t('scenarios.boundaries.title')}</h2>
        <p className="muted">{t('scenarios.boundaries.intro')}</p>

        <div className="boundaries-notices">
          {boundaryNotices.map((notice) => (
            <Notice key={notice.id} notice={notice} t={t} />
          ))}
        </div>

        <h3>{t('scenarios.boundaries.gapTableTitle')}</h3>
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

        <div className="planned-list">
          <h3>{t('scenarios.boundaries.plannedTitle')}</h3>
          <p className="muted">{t('scenarios.boundaries.plannedIntro')}</p>
          <ul>
            {plannedPackages.map((item) => (
              <li key={item.pkg}>
                <UnlistedNode pkg={item.pkg} labelKey={item.labelKey} t={t} />
              </li>
            ))}
          </ul>
          <p className="muted footer-note">{t('scenarios.boundaries.plannedConfirm')}</p>
        </div>
      </section>
    </div>
  )
}
