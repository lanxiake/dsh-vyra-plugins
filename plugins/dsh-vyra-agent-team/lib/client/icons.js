/**
 * 图标：**内联 SVG**，不用 emoji。
 *
 * ## 为什么不用 emoji
 *
 * 1. **渲染不可控**：emoji 由系统字体决定，Windows / macOS / Linux 长得都不一样，
 *    同一个界面在三台机器上是三种观感；有些还是彩色的，与宿主的中性色 token 打架。
 * 2. **不能跟随主题**：emoji 的颜色写死在字体里，深色主题下不会变亮。
 *    SVG 用 `currentColor`，颜色由 CSS 的 `color` 决定，主题切换自动生效。
 * 3. **基线不齐**：emoji 的垂直基线随字体不同，在一行文字里常需要逐处微调。
 *
 * ## 契约
 *
 * - 每个图标都是一个**纯函数** `(props) => element`，用调用方给的 `h` 造节点；
 * - 尺寸默认 `1em`，跟随字号（`width/height` 用 `1em`，不用像素）；
 * - 描边用 `currentColor` + `stroke-width:1.6`，与宿主其它线性图标同一视觉重量；
 * - `aria-hidden="true"`：图标永远配文字标签，不该被读屏单独念出来。
 *
 * 这些是 24×24 网格的标准几何（Material Symbols 风格的轮廓线），不是描出来的美术稿 ——
 * 以后要换成一套设计稿，只改这个文件，调用方一行都不用动。
 */

/** 24×24 网格的公共属性。 */
const BASE = Object.freeze({
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  // ★ 用 React 的驼峰属性名。写成 `stroke-width` 在 React 里是**非法 DOM 属性**：
  //   React 19 会逐条 warn（真机渲染实测一次面板刷出三条），而且在部分版本里不会落到
  //   真实 DOM 上 —— 线条会失去描边粗细。驼峰写法两种环境都对。
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true',
  focusable: 'false',
})

/**
 * 造一个图标节点。
 *
 * @param {Function} h - 宿主的 `React.createElement`。
 * @param {Array<[string, Record<string, unknown>]>} paths - `[标签名, 属性]` 列表。
 * @param {object} [props] - 调用方的覆盖（`className`、`size` 等）。
 * @returns {unknown} 元素
 */
function icon(h, paths, props = {}) {
  const size = props.size ?? '1em'
  const style = { width: size, height: size, flex: 'none', display: 'inline-block', verticalAlign: '-0.15em', ...(props.style ?? {}) }
  const attrs = { ...BASE, ...props, style }
  delete attrs.size
  return h('svg', attrs, paths.map(([tag, pathAttrs], index) => h(tag, { key: String(index), ...pathAttrs })))
}

/** 团队 / 成员（侧栏那一行的图标）。 */
export const IconTeam = (h, props) => icon(h, [
  ['path', { d: 'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19' }],
  ['circle', { cx: 10, cy: 7.5, r: 3.2 }],
  ['path', { d: 'M20 19v-1.5a3.5 3.5 0 0 0-2.6-3.4' }],
  ['path', { d: 'M15.5 4.6a3.2 3.2 0 0 1 0 5.8' }],
], props)

/** 概览（首页格）。 */
export const IconHome = (h, props) => icon(h, [
  ['rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 }],
  ['rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 }],
  ['rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 }],
  ['rect', { x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.5 }],
], props)

/** 任务（清单勾选）。 */
export const IconTasks = (h, props) => icon(h, [
  ['path', { d: 'M9 6h11' }],
  ['path', { d: 'M9 12h11' }],
  ['path', { d: 'M9 18h11' }],
  ['path', { d: 'm3.5 6 1.4 1.4L7.5 4.8' }],
  ['path', { d: 'm3.5 12 1.4 1.4L7.5 10.8' }],
  ['path', { d: 'm3.5 18 1.4 1.4L7.5 16.8' }],
], props)

/** 群聊（对话气泡）。 */
export const IconChat = (h, props) => icon(h, [
  ['path', { d: 'M20.5 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.4A8 8 0 1 1 20.5 12Z' }],
], props)

/** 设置（齿轮简化版）。 */
export const IconSettings = (h, props) => icon(h, [
  ['circle', { cx: 12, cy: 12, r: 3 }],
  ['path', { d: 'M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H4a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3H10a1.6 1.6 0 0 0 1-1.5V4a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8V10a1.6 1.6 0 0 0 1.5 1h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1Z' }],
], props)

/** 新建（加号）。 */
export const IconPlus = (h, props) => icon(h, [
  ['path', { d: 'M12 5v14' }],
  ['path', { d: 'M5 12h14' }],
], props)

/** 已绑定 IM（手机）。 */
export const IconPhone = (h, props) => icon(h, [
  ['rect', { x: 6.5, y: 2.5, width: 11, height: 19, rx: 2.5 }],
  ['path', { d: 'M10.5 18.5h3' }],
], props)

/** 形象位：首字母。 */
export const IconInitial = (h, props) => icon(h, [
  ['path', { d: 'M5 18.5 10 5.5l5 13' }],
  ['path', { d: 'M7.2 14h5.6' }],
], props)

/** 形象位：图片。 */
export const IconImage = (h, props) => icon(h, [
  ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 }],
  ['circle', { cx: 9, cy: 9.8, r: 1.6 }],
  ['path', { d: 'm4.5 17 4.6-4.6a2 2 0 0 1 2.8 0l5 5' }],
], props)

/** 形象位：立绘 / 宠物帧。 */
export const IconLayers = (h, props) => icon(h, [
  ['path', { d: 'm12 3 8.5 4.5L12 12 3.5 7.5 12 3Z' }],
  ['path', { d: 'm3.5 12 8.5 4.5 8.5-4.5' }],
  ['path', { d: 'm3.5 16.5 8.5 4.5 8.5-4.5' }],
], props)

/** 诊断（心跳 / 折线）：一眼"这段时间有没有在动"。 */
export const IconPulse = (h, props) => icon(h, [
  ['path', { d: 'M3 12h4l2.5-6 4 12 2.5-6h5' }],
], props)

/**
 * 查找 / 定位（放大镜）。
 *
 * 用在消息定位入口上：用户的心智是"我要找我说过的那句话"，放大镜是通用语义。
 */
export const IconSearch = (h, props) => icon(h, [
  ['circle', { cx: 10.5, cy: 10.5, r: 6.5 }],
  ['path', { d: 'm20 20-4.9-4.9' }],
], props)

/**
 * 向下箭头。
 *
 * 用在「回到最新」上 —— 新版消息在列表下方，箭头向下是唯一不会引起歧义的方向
 * （向上在"翻历史"语境里会被读成"继续往上翻"）。
 */
export const IconArrowDown = (h, props) => icon(h, [
  ['path', { d: 'M12 4.5v15' }],
  ['path', { d: 'm5.5 13 6.5 6.5 6.5-6.5' }],
], props)

/** 视图 id → 图标。 */
/** 关系图：三个节点 + 一条连线。与其它图标同一线宽与视圈。 */
function IconGraph(h) {
  return h('svg', {
    key: 'i-graph',
    viewBox: '0 0 16 16',
    width: 16,
    height: 16,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.5,
    'aria-hidden': 'true',
  }, [
    h('circle', { key: 'a', cx: 4, cy: 4, r: 2.2 }),
    h('circle', { key: 'b', cx: 12, cy: 4, r: 2.2 }),
    h('circle', { key: 'c', cx: 8, cy: 12.5, r: 2.2 }),
    h('path', { key: 'e', d: 'M6.2 4h3.6M5 6l2 4M11 6l-2 4' }),
  ])
}

export const VIEW_ICONS = Object.freeze({
  home: IconHome,
  graph: IconGraph,
  // 「Bot 管理」复用团队/成员图标：它管的就是这一组常驻 Bot。
  bots: IconTeam,
  tasks: IconTasks,
  chat: IconChat,
  settings: IconSettings,
  diag: IconPulse,
  // 历史团队：一个"归档盒"（盖子 + 盒身），与别的图标一线宽、同视圈。
  archive: (h) => h('svg', {
    key: 'i-archive',
    viewBox: '0 0 16 16',
    width: 16,
    height: 16,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.5,
    'aria-hidden': 'true',
  }, [
    h('rect', { key: 'lid', x: 2.2, y: 3.2, width: 11.6, height: 3.2, rx: 1 }),
    h('path', { key: 'box', d: 'M3.4 6.4v6.2a1 1 0 0 0 1 1h7.2a1 1 0 0 0 1-1V6.4' }),
    h('path', { key: 'slot', d: 'M6.4 9.2h3.2' }),
  ]),
})

/** 形象位 kind → 图标。 */
export const FACE_ICONS = Object.freeze({
  initial: IconInitial,
  image: IconImage,
  frames: IconLayers,
})