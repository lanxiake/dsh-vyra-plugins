/**
 * 新模块共用的几个小工具：统一的失败返回，以及把用户输入规整成干净的字符串。
 *
 * @module dsh-vyra-media-studio/lib/outcome
 */

/**
 * 构造统一的失败返回。
 * @param {string | string[]} errors - 给用户看的原因。
 * @returns {{ ok: false, errors: string[] }}
 */
export function fail(errors) {
  return { ok: false, errors: Array.isArray(errors) ? errors : [errors] }
}

/**
 * 把任意输入变成去掉首尾空白、限定长度的字符串。
 * @param {unknown} value - 输入。
 * @param {number} max - 最多保留的字符数。
 * @returns {string}
 */
export function cleanText(value, max) {
  if (value === null || value === undefined) return ''
  return String(value).trim().slice(0, max)
}

/**
 * 把逗号分隔的字符串或数组规整成干净的字符串列表。
 * @param {unknown} value - 字符串按中英文逗号拆分；数组逐项处理；其他类型返回空列表。
 * @param {{ limit?: number, max?: number }} [options] - 最多几项、每项最多几个字符。
 * @returns {string[]}
 */
export function cleanList(value, { limit = 8, max = 120 } = {}) {
  let raw = []
  if (Array.isArray(value)) raw = value
  else if (typeof value === 'string') raw = value.split(/[，,]/u)
  const seen = new Set()
  const out = []
  for (const entry of raw) {
    if (entry === null || entry === undefined) continue
    const item = String(entry).trim().slice(0, max)
    if (item === '' || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= limit) break
  }
  return out
}
