/**
 * 关系图的**渲染模型**（P1 / 设计 §10.2）。
 *
 * 与 `graph.js` 的分工：那里算坐标与边（纯几何）；这里把几何翻成"要画什么"
 * —— 每个节点的文案、每个边的 title、图例、溢出提示。渲染层（`index.js` 的 `h()`）
 * 只读这里的结果，**不再判任何东西**。
 *
 * 这一层仍是纯函数，所以能在不建 DOM 的前提下钉住"节点的可读文案"与"跳不跳得过去"。
 *
 * @module dsh-vyra-agent-team/client/graph-view
 */

import { buildGraph, targetOf } from './graph.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 徽标 → 文案键（与 `panel.js` 的 `badgeKey` 同一份判据）。 */
const BADGE_KEYS = Object.freeze(['needs-attention', 'working', 'failed', 'blocked', 'delivered', 'pending', 'unassigned', 'removed'])

/**
 * 图的视图模型。
 *
 * @param {object} input
 * @param {object} input.team - 名册。
 * @param {(key: string, vars?: object) => string} input.t - 翻译函数。
 * @returns {{
 *   width: number, height: number,
 *   nodes: Array<object>, edges: Array<object>,
 *   legend: Array<{ kind: string, label: string, className: string }>,
 *   empty: boolean,
 *   overflowText: string,
 * }}
 */
export function graphView({ team, t } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const graph = buildGraph({ team })

  const nodes = graph.nodes.map((node) => {
    const target = targetOf(node)
    return {
      ...node,
      className: `at-gnode at-gnode--${node.kind}`,
      // 徽标文案：认不出来的不画（不编一个假徽标）。
      badgeText: BADGE_KEYS.includes(node.badge) ? translate(`badge.${node.badge}`) : '',
      badgeClass: BADGE_KEYS.includes(node.badge) ? `at-badge at-badge--${node.badge}` : '',
      // 能不能点：`targetOf` 说能跳才给 target，否则 `null`（渲染层据此不挂点击）。
      target,
      clickable: target !== null,
      title: `${node.label}${node.sub === '' ? '' : ` · ${node.sub}`}`,
    }
  })

  const edges = graph.edges.map((edge) => ({
    ...edge,
    title: translate(edge.labelId),
  }))

  const LEGEND = [
    { kind: 'DISPATCH', labelId: 'graph.edge.dispatch', className: 'at-edge--dispatch' },
    { kind: 'DEPENDENCY', labelId: 'graph.edge.dependency', className: 'at-edge--dependency' },
    { kind: 'REPORT', labelId: 'graph.edge.report', className: 'at-edge--report' },
  ]
  const legend = LEGEND.map((item) => ({
    kind: item.kind,
    label: translate(item.labelId),
    className: item.className,
  }))

  const bits = []
  if (graph.overflow.members > 0) bits.push(translate('graph.overflow.members', { n: graph.overflow.members }))
  if (graph.overflow.tasks > 0) bits.push(translate('graph.overflow.tasks', { n: graph.overflow.tasks }))

  return {
    width: graph.width,
    height: graph.height,
    nodes,
    edges,
    legend,
    empty: graph.nodes.length === 0,
    overflowText: bits.join(' · '),
  }
}

/**
 * 把图画成 VNode 树（纯函数：只调 `h()`，不碰 hooks / 事件）。
 *
 * ## 为什么是 SVG 而不是绝对定位的 div
 *
 * 节点与**边**都要画。用 div 画边就得自己算斜线的长度与旋转角，并且
 * 缩放时两者的误差会带来“线头对不上节点”。SVG 的坐标系与 `graph.js` 的
 * 几何是**同一个**，所以线自然就对上了。
 *
 * ## 为什么节点是 `rect + 2 行 text` 而不是 `<foreignObject>`
 *
 * `foreignObject` 在一些宿主环境下对渲染与事件都不稳；而这里要的就是
 * “一个名字 + 一行副标题”，用 `<text>` 就够，且能被测试直接断言文案。
 *
 * @param {(tag: string, props?: object, children?: unknown) => object} h - 宿主给的创建函数。
 * @param {object} input
 * @param {object} input.team
 * @param {(key: string, vars?: object) => string} input.t
 * @param {(sessionId: string) => void} [input.onOpenSession]
 * @returns {object}
 */
export function renderGraph(h, { team, t, onOpenSession } = {}) {
  const view = graphView({ team, t })
  const title = h('div', { key: 'h', className: 'at-section-head' }, [
    h('h3', { key: 't', className: 'at-section-title' }, translate(t, 'graph.title')),
    view.overflowText === '' ? null : h('span', { key: 'o', className: 'at-graphnote' }, view.overflowText),
  ])

  if (view.empty) {
    return h('section', { key: 'graph', className: 'at-section at-graphsection' }, [
      title,
      h('p', { key: 'empty', className: 'at-graphnote' }, translate(t, 'graph.empty')),
    ])
  }

  const edges = view.edges.map((edge) => h('path', {
    key: edge.id,
    className: edge.className,
    d: `M${edge.x1},${edge.y1} C${edge.x1 + 40},${edge.y1} ${edge.x2 - 40},${edge.y2} ${edge.x2},${edge.y2}`,
  }))

  const nodes = view.nodes.map((node) => {
    const children = [
      h('rect', { key: 'r', x: node.x, y: node.y, width: node.w, height: node.h, rx: node.kind === 'lead' ? 12 : 6 }),
      h('text', { key: 't', className: 'at-gnodetext', x: node.x + 10, y: node.y + 19 }, clip(node.label, 16)),
      node.sub === ''
        ? null
        : h('text', { key: 's', className: 'at-gnodesub', x: node.x + 10, y: node.y + 34 }, clip(node.sub, 20)),
    ]
    const props = { key: node.id, className: `${node.className}${node.clickable ? ' at-gnode--clickable' : ''}` }
    if (node.clickable && typeof onOpenSession === 'function') {
      props.onClick = () => {
        if (node.target?.kind === 'session') onOpenSession(node.target.sessionId)
      }
    }
    return h('g', props, children)
  })

  const svg = h('svg', {
    key: 'svg',
    className: 'at-graph',
    width: view.width,
    height: view.height,
    viewBox: `0 0 ${view.width} ${view.height}`,
    role: 'img',
    'aria-label': translate(t, 'graph.title'),
  }, [...edges, ...nodes])

  const legend = h('div', { key: 'legend', className: 'at-glegend' }, view.legend.map((item) => h('span', { key: item.kind }, [
    h('i', { key: 'i', className: item.className }),
    h('span', { key: 'l' }, item.label),
  ])))

  return h('section', { key: 'graph', className: 'at-section at-graphsection' }, [
    title,
    legend,
    h('div', { key: 'wrap', className: 'at-graphwrap' }, svg),
  ])
}

/** 安全取译文（`t` 缺失时原样返回键）。 */
function translate(t, key, vars) {
  return typeof t === 'function' ? t(key, vars) : key
}

/** 文本超长时裁掉并加省略号（SVG 里没有自动折行，不裁就溢出节点）。 */
function clip(text, max) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}
