/** 用户化错误态：技术细节收进 <details>，提供重试按钮。 */
export function ErrorPanel({ error, t, onRetry }) {
  const detail = error instanceof Error ? error.message : String(error ?? '')

  return (
    <div className="error-panel" role="alert">
      <p className="error-title">{t('common.error')}</p>
      <button type="button" className="button" onClick={onRetry}>
        {t('common.retry')}
      </button>
      {detail !== '' && (
        <details className="error-detail">
          <summary>{t('common.errorDetail')}</summary>
          <code>{detail}</code>
        </details>
      )}
    </div>
  )
}

export default ErrorPanel
