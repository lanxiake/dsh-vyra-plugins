// 页面与数据层之间的一句话：**发生了什么错、用户该做什么**。
//
// `lib/live/rpc.js` 的失败信封是 `{ ok: false, error_code, detail, suggestion, stage }`，
// 由 `src/live/rpc.js` 还原成 `LiveError`（`code` / `suggestion` / `stage` 都在）。
// 页面不直接显示 `detail`：同一句话「微信没运行」在用户看来该有一句「怎么办」，
// 而且 `env_not_ready` 与「这个会话没有消息」必须长得不一样——前者是环境问题，
// 后者是空结果（设计文档 §8：失败不许伪装成空结果）。
//
// 这里只在**中文文案**这一层做映射；错误码本身不动，页面要判断 `code` 随时能判断。
import { h } from './react.js'

/** 不该期待用户看懂的原始错误前缀（侧车抛出来时是 `ERROR: <类型名>: …`）。 */
const ERROR_PREFIX = /^ERROR:\s*([A-Za-z_][\w.]*):\s*/

/**
 * `LiveError` → `{ title, hint, detail, env }`。
 *
 * - `title`：一句中文结论（「微信没运行」这类），页面顶部/中间显示它；
 * - `hint`：下一步做什么（侧车已给 `suggestion` 就用它，没有就按码给一句）；
 * - `detail`：原始错误（去掉 `ERROR: XxxError:` 前缀），放在标题下面小字里——
 *   用户点「复制报错」或截图反馈时需要它；
 * - `env`：是不是「微信没运行 / 环境没就绪」这一类——它决定界面走「环境」而不是「错误」。
 */
export function describeFailure(err) {
  const code = typeof err?.code === 'string' ? err.code : ''
  const raw = String(err?.message ?? err ?? '').trim()
  const detail = raw.replace(ERROR_PREFIX, '').trim()
  const suggestion = typeof err?.suggestion === 'string' && err.suggestion.trim() ? err.suggestion.trim() : ''
  const env = code === 'env_not_ready'
  const mapped = {
    env_not_ready: {
      title: '微信没运行',
      hint: '打开微信、登录并点开一个会话，然后点「重试」。',
    },
    not_running: {
      title: '微信侧车没在运行',
      hint: '到「PC微信」设置页的「状态信息」里点「启动」（或「重启」），再回到这里。',
    },
    exited: {
      title: '微信侧车已退出',
      hint: '到「PC微信」设置页的「状态信息」里点「重启」，再回到这里。',
    },
    timeout: {
      title: '侧车超时没有回应',
      hint: '微信可能正忙；等几秒后点「重试」。',
    },
    target_not_found: {
      title: '找不到这个会话',
      hint: '它可能被删除了，或者换了名字；刷新会话列表再选一次。',
    },
    bad_args: {
      title: '请求参数不对',
      hint: suggestion || '刷新页面后重试；若仍不行，说明插件版本与页面不匹配。',
    },
    tool_error: {
      title: '侧车拒绝了这次请求',
      hint: suggestion || '点「重试」；若反复失败，把下面的原文反馈给开发者。',
    },
    network_error: {
      title: '连不上微信 Live 服务',
      hint: 'DSH 可能正在重启；稍等片刻再点「重试」。',
    },
    http_error: {
      title: '微信 Live 服务拒绝了这个请求',
      hint: 'DSH 可能正在重启，或插件版本不匹配；刷新页面后重试。',
    },
    bad_response: {
      title: '微信 Live 服务返回的内容看不懂',
      hint: '多半是插件版本不匹配；刷新页面，必要时重装插件。',
    },
    not_archived: {
      title: '这条消息不在归档里',
      hint: suggestion || '撤回防护要先启动守护才会留存历史。',
    },
  }[code]
  return {
    title: mapped?.title ?? '出错了',
    hint: mapped?.hint ?? (suggestion || '点「重试」；若反复失败，把下面的原文反馈给开发者。'),
    detail,
    env,
    code,
  }
}

/**
 * 一块失败提示：标题 + 做什么 + 原始报错（小字）+ 可选的「重试」按钮。
 *
 * 全插件的失败都走这一个组件：不同页面各写一套「哎呀出错了」最容易出现
 * 「有的页面把环境问题写成空列表」。`className` 追加在 `wl-report` 后面做局部调整。
 */
export function FailureReport({ error, onRetry, retryLabel = '重试', className = '' }) {
  const report = describeFailure(error)
  return h('div', {
    className: `wl-report ${className}`.trim(),
    role: 'alert',
    'data-error-code': report.code || undefined,
    'data-tone': report.env ? 'env' : 'error',
  },
    h('p', { className: 'wl-report-title' }, report.title),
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
