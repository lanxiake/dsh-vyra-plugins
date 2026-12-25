import { useIncrementalList } from '../../hooks/useIncrementalList.js'
import { useI18n } from '../../i18n/index.jsx'
import PluginCard from './PluginCard.jsx'
import SummaryCard from './SummaryCard.jsx'
import { CardSkeletonGrid } from '../ui/Skeleton.jsx'

export default function CatalogGrid({
  items,
  dense = false,
  compact = false,
  skeleton = false,
  skeletonCount = 6,
  isRefreshing = false,
  emptyAction = null,
}) {
  const { visible, sentinelRef, total, hasMore, loadMore } = useIncrementalList(items)
  const { t } = useI18n()

  if (skeleton) return <CardSkeletonGrid count={skeletonCount} compact={compact} />

  if (total === 0) {
    return (
      <div className="empty-state">
        <p className="empty-title">{t('browse.empty')}</p>
        <p className="muted">{t('browse.emptyHint')}</p>
        {emptyAction}
      </div>
    )
  }

  return (
    <div className={`catalog-body${isRefreshing ? ' is-refreshing' : ''}`}>
      {isRefreshing && <div className="refresh-bar" role="progressbar" aria-label={t('common.refreshing')} />}
      <div className={compact ? 'grid summary-grid' : dense ? 'grid dense' : 'grid'}>
        {visible.map((plugin) =>
          compact ? (
            <SummaryCard key={plugin.id} plugin={plugin} />
          ) : (
            <PluginCard key={plugin.id} plugin={plugin} />
          ),
        )}
      </div>
      <div className="sentinel" ref={sentinelRef}>
        <span className="muted">
          {t('browse.shownOf', { shown: visible.length.toLocaleString(), total: total.toLocaleString() })}
        </span>
        {hasMore && (
          <button type="button" className="button load-more" onClick={loadMore}>
            {t('browse.loadMore')}
          </button>
        )}
      </div>
    </div>
  )
}
