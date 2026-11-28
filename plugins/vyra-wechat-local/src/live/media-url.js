// 媒体 URL 与失败码的**唯一**出处（页面侧）。
//
// Host 的路由是 `GET /api/wechat-live/media?account=&talker=&localId=&ts=&kind=`
// （`lib/live/media-route.js`）。页面只该拼这一个形状——各页各拼一遍，就会出现某一页把
// `localId` 写成 `local_id`、Host 当「没给」然后回 400 的无声空图。
//
// 另一件事：`<img>` / `<video>` 的失败**不会**经过 `fetch`，页面拿不到 JSON 信封，
// 只有一个 `error` 事件。所以 `src` 指过去之后，`MediaBox` 会自己去问一次同一个 URL，
// 把服务端的 `{ ok:false, error_code, suggestion }` 读回来，再交给统一的 `FailureReport`
// 显示（「微信没运行」/「图片密钥没就绪」/「本机没有这段视频」…），而不是留一张破图。

export const MEDIA_PATH = '/api/wechat-live/media'

/**
 * 一条媒体的 URL。参数缺失时返回 `''`（调用方据此显示「取不到」，不要拼一个半截 URL）。
 *
 * @param {{ account?: string, talker?: string, localId?: number, ts?: number }} message
 * @param {'image'|'video'} kind
 */
export function mediaUrl(message, kind) {
  const account = String(message?.account ?? '').trim()
  const talker = String(message?.talker ?? '').trim()
  const localId = Number(message?.localId)
  if (!account || !talker || !Number.isSafeInteger(localId) || localId <= 0) return ''
  const params = new URLSearchParams({ account, talker, localId: String(localId), kind })
  const ts = Number(message?.time)
  if (Number.isFinite(ts) && ts > 0) params.set('ts', String(Math.floor(ts)))
  return `${MEDIA_PATH}?${params.toString()}`
}

/**
 * 用一个 GET 把服务端的失败信封读回来（`<img>` 的 `error` 事件之后调）。
 *
 * 成功（2xx/206）说明图片其实拿得到：这时返回 `null`，让调用方当「只是一次渲染抖动」处理。
 * 失败返回 `{ message, code, suggestion, stage }`——形状与 `LiveError` 一致，
 * 可以直接喂给 `report.js` 的 `describeFailure` / `FailureReport`。
 */
export async function mediaFailure(url) {
  let response
  try {
    response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
  } catch (err) {
    return { message: `连不上微信 Live 服务：${err?.message ?? err}`, code: 'network_error', suggestion: '' }
  }
  if (response.ok) return null
  let payload = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!payload || typeof payload !== 'object') {
    return {
      message: `微信 Live 服务返回 ${response.status}`,
      code: 'http_error',
      suggestion: 'DSH 可能正在重启；稍后重试。',
    }
  }
  return {
    message: String(payload.detail ?? payload.error_code ?? `微信 Live 服务返回 ${response.status}`),
    code: String(payload.error_code ?? 'http_error'),
    suggestion: typeof payload.suggestion === 'string' ? payload.suggestion : '',
    // `report.js` 靠 `stage` 区分「环境没就绪 = 微信没运行」与「图片密钥没抓到」——
    // 两者共用 `env_not_ready` 这个码。媒体这里永远是后者。
    stage: 'media',
  }
}
