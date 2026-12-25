import { useId } from 'react'

/**
 * 合规 / 缺口 / 规划中提示条。
 * role="note" + aria-labelledby；--error 仅用于真实复制失败，绝不用于此处。
 * compliance 的标题与正文统一 var(--text)，琥珀仅保留 3px 左边框与前置 ! 标记。
 */
export default function Notice({ notice, t, className = '' }) {
  const uid = useId()
  const headingId = `notice-${notice.id}-${uid}`
  const tone = notice.tone

  return (
    <aside
      className={`notice notice--${tone}${className ? ` ${className}` : ''}`}
      role="note"
      aria-labelledby={headingId}
    >
      <h3 className="notice-title" id={headingId}>
        {tone === 'compliance' && <span className="notice-mark" aria-hidden="true">!</span>}
        {t(notice.titleKey)}
      </h3>
      <p className="notice-body">{t(notice.bodyKey)}</p>
    </aside>
  )
}
