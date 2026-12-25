import { Link } from '../../router.jsx'
import { useI18n } from '../../i18n/index.jsx'
import { categoryLabel } from '../../logic/categories.js'
import { installCommandOf, isOneClickInstall } from '../../logic/install.js'
import { useCopy } from '../../hooks/useClipboard.js'
import PluginIcon from '../ui/PluginIcon.jsx'
import Badge from '../ui/Badge.jsx'

/** 合规卡片：<article> + stretched-link <Link> + 同级安装按钮，无 <a> 嵌 <button>。 */
export default function PluginCard({ plugin, showInstall = true }) {
  const { lang, t, pick } = useI18n()
  const { copied, failed, copy } = useCopy()

  const title = pick(plugin.title, plugin.name)
  const description = pick(plugin.description, '')
  const command = installCommandOf(plugin)
  const oneClick = isOneClickInstall(plugin)
  const recommend = plugin.stats?.stars ?? null
  const sourceCount = plugin.sources?.length ?? 0
  const isEditorsPick = recommend !== null && recommend >= 80
  const href = `/plugins/${encodeURIComponent(plugin.name)}`

  async function copyInstall() {
    await copy(
      command,
      t('announce.copied', { name: title }),
      t('announce.copyFailed'),
    )
  }

  // 徽章优先级：手动安装 > Vyra 出品 > 编辑精选 > 多源（≤2 个；一键安装用按钮表达，不共现徽章）
  const badges = []
  if (!oneClick) {
    badges.push(<Badge key="manual" tone="amber" dot>{t('badge.manual')}</Badge>)
  }
  if (plugin.featured) {
    badges.push(<Badge key="vyra" tone="brand">Vyra</Badge>)
  }
  if (isEditorsPick && badges.length < 2) {
    badges.push(<Badge key="editors" tone="amber">{t('badge.editors')}</Badge>)
  }
  if (sourceCount > 1 && badges.length < 2) {
    badges.push(<Badge key="sources" tone="default">{sourceCount} {t('badge.sourcesUnit')}</Badge>)
  }

  return (
    <article className={`card${plugin.featured ? ' vyra-own' : ''}${showInstall && oneClick ? ' has-install' : ''}`}>
      <Link to={href} className="card-main">
        <div className="card-head">
          <PluginIcon src={plugin.icon} name={plugin.name} title={title} size="card" className="card-icon" />
          <div className="card-titles">
            <h3 title={title}>{title}</h3>
            <code title={plugin.name}>{plugin.name}</code>
          </div>
        </div>

        <p className="card-desc">{description}</p>

        <div className="card-meta compact">
          {recommend !== null && <span className="card-recommend" title={t('detail.stars')}>★ {recommend.toLocaleString()}</span>}
          {badges}
        </div>
        <span className="sr-only">{categoryLabel(plugin.category, lang)}</span>
      </Link>

      {showInstall && oneClick && (
        <button
          type="button"
          className={`card-install${copied ? ' copied' : ''}${failed ? ' failed' : ''}`}
          aria-label={t('card.copyInstall', { name: title })}
          onClick={copyInstall}
        >
          {copied ? t('detail.copied') : failed ? t('detail.copyFailed') : t('detail.install')}
        </button>
      )}
    </article>
  )
}
