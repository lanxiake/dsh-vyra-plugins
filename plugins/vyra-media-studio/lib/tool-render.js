/**
 * 所有工具共用的文本渲染器。
 *
 * 宿主注册工具时要求 `output.render` 是个函数，用来把 `execute` 的返回值变成
 * 对话里看得到的渲染块。这里统一输出一段文本：失败时先给第一条原因，成功时
 * 把结果按 JSON 排版，模型和人都能直接读。
 *
 * @module dsh-vyra-media-studio/lib/tool-render
 */

/**
 * 把工具结果转成一段可读文本。
 * @param {unknown} value
 * @returns {string}
 */
function describe(value) {
  if (value && typeof value === 'object' && value.ok === false) {
    const errors = Array.isArray(value.errors)
      ? value.errors.filter((item) => typeof item === 'string' && item.trim() !== '')
      : []
    const first = errors[0] ?? (typeof value.error === 'string' ? value.error : '')
    return first ? `没成功：${first}` : '没成功'
  }
  if (typeof value === 'string') return value
  if (value === undefined) return ''
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * 工具定义的 `output.render`。
 * @param {unknown} _args - 调用参数，渲染不需要。
 * @param {unknown} value - `execute` 的返回值。
 * @returns {Array<{ type: 'text', text: string }>}
 */
export function renderToolResult(_args, value) {
  return [{ type: 'text', text: describe(value) }]
}
