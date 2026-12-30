// 网盘路径统一用「相对根目录、无前导斜杠、正斜杠」表示。
// 夸克用 fid 解析目录，百度 bdpan 吃相对 /apps/bdpan 的路径；面板只存/传这一种形态。

export function normalizeRelPath(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/')
}

export function joinRelPath(base, name) {
  const a = normalizeRelPath(base)
  const b = normalizeRelPath(name)
  if (!a) return b
  if (!b) return a
  return `${a}/${b}`
}
