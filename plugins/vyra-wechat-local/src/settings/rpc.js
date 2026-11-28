// 「PC微信」设置页的 RPC 封装：走插件自己的 `/api/wechat-local/rpc`。
//
// 与 Live 的 `src/live/rpc.js` 是**两条不同的路**（两个 Host 分发），别合并：
// 这条回的是 `{ ok, error }`，Live 那条回 `{ ok, error_code, suggestion, stage }`。
// 逻辑原样搬自迁移前 `client.js` 的 factory 头部，未改动。

export const SETTINGS_RPC_PATH = '/api/wechat-local/rpc'

export async function call(op, extra) {
  const res = await fetch(SETTINGS_RPC_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(extra === undefined ? { op } : { op, ...extra }),
  })
  const data = await res.json()
  if (!data.ok) throw new Error(data.error || '请求失败')
  return data.data
}
