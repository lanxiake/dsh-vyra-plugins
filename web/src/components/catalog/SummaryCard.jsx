import { Link } from '../../router.jsx'
import { useI18n } from '../../i18n/index.jsx'
import { categoryLabel } from '../../logic/categories.js'
import { isOneClickInstall } from '../../logic/install.js'

/**
 * 搜索态轻量摘要卡：search.json 每行仅 8 字段，无 icon/description/sourceBits/flags。
 * 无图标块、无描述、无来源徽章；整卡点击进详情。
 */
export default function SummaryCard({ plugin }) {
  const { lang, t, pick } = useI18n()
  const title = pick(plugin.title, plugin.name)
  // search.json 只带 method，没有 command/spec，按方法口径判定一键/手动
  const oneClick = isOneClickInstall(plugin, { methodOnly: true })
  const stars = plugin.stats?.stars ?? null

  return (
    <Link to={`/plugins/${encodeURIComponent(plugin.name)}`} className="summary-card">
      <div className="summary-row">
        <span className="summary-title" title={title}>{title}</span>
        <code className="summary-pkg" title={plugin.name}>{plugin.name}</code>
      </div>
      <div className="summary-row summary-row-2">
        {stars !== null && <span className="card-recommend" title={t('detail.stars')}>★ {stars.toLocaleString()}</span>}
        <span className="summary-cat">{categoryLabel(plugin.category, lang)}</span>
        {plugin.version && <code className="summary-version">{plugin.version}</code>}
        <span className={oneClick ? 'summary-method oneclick' : 'summary-method manual'}>
          {oneClick ? t('browse.methodOneClick') : t('badge.manual')}
        </span>
      </div>
    </Link>
  )
}
