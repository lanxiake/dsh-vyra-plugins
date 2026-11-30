// 图标组件：把 lucide 的 SVG 节点画成一个 `<svg>`。
//
// 为什么自己画而不是装 lucide-react：插件前端 bundle 不许引入新的运行时依赖。
// `lucide-icons.js` 里存的是从 lucide-react 1.23.0 抄来的原始节点数组，
// 这里只负责包一层 `<svg>` 外壳（viewBox / stroke / fill / 尺寸），
// 与 lucide 自己的 `createLucideIcon` 渲染结果一致。
//
// 用法：
//   h(Icon, { name: 'Sparkles', size: 18 })
//   h(Icon, { name: 'Loader2', size: 18, className: 'wl-spin', title: '正在生成' })
import { h } from '../react.js'
import { LUCIDE_NODES } from './lucide-icons.js'

/** lucide 的默认外壳属性（与它的 `defaultAttributes` 一致）。
 *  注意 JSX 属性名必须是驼峰：`strokeWidth` 而不是 `stroke-width`，
 *  否则 React 会告警（`Invalid DOM property`）并把属性丢掉。 */
const BASE = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

/** 列出可用的图标名（测试与调试用）。 */
export const ICON_NAMES = Object.freeze(Object.keys(LUCIDE_NODES))

/**
 * @param {object} props
 * @param {string} props.name `LUCIDE_NODES` 里的键
 * @param {number} [props.size] 边长（px），默认 18
 * @param {string} [props.className]
 * @param {string} [props.title] 有 title 时才加 `<title>`（给读屏与悬停提示）
 */
export function Icon({ name, size = 18, className = '', title }) {
  const nodes = LUCIDE_NODES[name]
  // 拼错名字时**不抛错**：画画的地方崩掉会让整页白屏。画一个空 svg，
  // 名字留在 `data-icon` 上，排查时一眼能看到。
  if (!nodes) {
    return h('svg', {
      ...BASE,
      width: size,
      height: size,
      className: `wl-icon ${className}`.trim(),
      'data-icon': String(name),
      'data-missing': 'true',
      'aria-hidden': 'true',
    })
  }

  return h('svg', {
    ...BASE,
    width: size,
    height: size,
    className: `wl-icon ${className}`.trim(),
    'data-icon': name,
    // 有 title 时让读屏念它；没有就当装饰（外面的按钮自己有 label）。
    role: title ? 'img' : undefined,
    'aria-hidden': title ? undefined : 'true',
    'aria-label': title || undefined,
  },
  title ? h('title', null, title) : null,
  // lucide 的节点是 `[tag, attrs]`；key 让 React 稳定复用。
  nodes.map(([tag, attrs], index) => h(tag, { key: `${name}-${index}`, ...attrs })))
}