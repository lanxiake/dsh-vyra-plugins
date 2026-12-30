// 闲鱼登录态里的 tracknick 来自 cookie，平台按 URL 编码保存
// （例如 `%E9%81%AE%E5%A4%A9%E4%B9%8B%E7%97%95`）。它是展示字段，不参与
// 账号寻址（寻址用 unb）；统一在读取边界解码，坏数据原样保留，不能因为一个
// 昵称让登录态或账号列表读不出来。
export function decodeDisplayName(raw) {
  const text = String(raw ?? '')
  if (!/%[0-9a-fA-F]{2}/.test(text)) return text
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
