// 页面与数据层之间的一句话：**发生了什么错、用户该做什么** —— 画出来的那一半。
//
// `lib/live/rpc.js` 的失败信封是 `{ ok: false, error_code, detail, suggestion, stage }`，
// 由 `src/live/rpc.js` 还原成 `LiveError`（`code` / `suggestion` / `stage` 都在）。
// 页面不直接显示 `detail`：同一句话「微信没运行」在用户看来该有一句「怎么办」，
// 而且 `env_not_ready` 与「这个会话没有消息」必须长得不一样——前者是环境问题，
// 后者是空结果（设计文档 §8：失败不许伪装成空结果）。
//
// **判定（`describeFailure`）在 `failure.js`**，这个文件只管把它画成一块：
// 宿主的 React 只在浏览器构建里存在，而 `lib/live/resources.js` 也要用同一份判定，
// 所以那份判定不能住在有 JSX 的文件里（否则 Host 一 import 就 `ERR_MODULE_NOT_FOUND`）。
// 下面仍把 `describeFailure` 再导出一次：老页面 `import { describeFailure } from './report.js'`
// 不用改，也仍然是**同一份**说法。
import { h } from './react.js'
import { describeFailure } from '../../lib/live/failure.js'

export { describeFailure }

/**
 * 一块失败提示：标题 + 做什么 + 原始报错（小字）+ 可选的「重试」按钮。
 *
 * 全插件的失败都走这一个组件：不同页面各写一套「哎呀出错了」最容易出现
 * 「有的页面把环境问题写成空列表」。`className` 追加在 `wl-report` 后面做局部调整。
 *
 * `title` 可选：**结局比错误码更具体**的地方（发送的 `send_not_confirmed`「可能已经发出去了」）
 * 用它覆盖码表那句结论，其余仍走 `describeFailure`。别拿它当第二套文案系统。
 */
export function FailureReport({ error, onRetry, retryLabel = '重试', className = '', title }) {
  const report = describeFailure(error)
  return h('div', {
    className: `wl-report ${className}`.trim(),
    role: 'alert',
    'data-error-code': report.code || undefined,
    'data-tone': report.env ? 'env' : 'error',
  },
    h('p', { className: 'wl-report-title' }, title || report.title),
    h('p', { className: 'wl-report-hint' }, report.hint),
    report.detail
      ? h('p', { className: 'wl-report-detail' }, report.detail)
      : null,
    typeof onRetry === 'function'
      ? h('button', { type: 'button', className: 'wl-button', onClick: onRetry }, retryLabel)
      : null,
  )
}

/**
 * 空结果的统一样子（「这个会话没有消息」这类）——**只用于「真没有」**，
 * 失败一律走 `FailureReport`。`tone="error"` 留给「筛选后什么都没有」这种真错误。
 */
export function EmptyState({ text, hint }) {
  return h('div', { className: 'wl-empty' },
    h('p', { className: 'wl-empty-text' }, text),
    hint ? h('p', { className: 'wl-empty-hint' }, hint) : null)
}
