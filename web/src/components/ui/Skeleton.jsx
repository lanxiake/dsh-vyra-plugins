/** 与真实卡片 1:1 对齐的骨架，超 200ms 才渲染、最短展示 300ms。 */
export function CardSkeleton() {
  return (
    <div className="card card-skeleton" aria-hidden="true">
      <div className="card-head">
        <span className="sk sk-icon" />
        <div className="card-titles">
          <span className="sk sk-title" />
          <span className="sk sk-pkg" />
        </div>
      </div>
      <div className="card-desc sk-desc">
        <span className="sk sk-line" />
        <span className="sk sk-line" />
      </div>
      <div className="card-meta compact">
        <span className="sk sk-pill" />
        <span className="sk sk-pill" />
      </div>
    </div>
  )
}

/** 搜索摘要卡专用紧凑骨架（r10 / padding 14 / 约 92px 高，与真实摘要卡差 ≤4px）。 */
export function SummarySkeleton() {
  return (
    <div className="summary-card summary-skeleton" aria-hidden="true">
      <div className="summary-row">
        <span className="sk sk-summary-title" />
        <span className="sk sk-summary-pkg" />
      </div>
      <div className="summary-row summary-row-2">
        <span className="sk sk-pill" />
        <span className="sk sk-pill" />
        <span className="sk sk-summary-method" />
      </div>
    </div>
  )
}

export function CardSkeletonGrid({ count = 6, compact = false }) {
  const Item = compact ? SummarySkeleton : CardSkeleton
  return (
    <div className={compact ? 'grid summary-grid' : 'grid'} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <Item key={i} />)}
    </div>
  )
}
