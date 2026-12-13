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

import { buildGraph, neighborhoodOf, targetOf } from './graph.js'
import {
  GRAPH_VIEWS,
  normalizeGraphView,
  scopeNote,
  scopeTeam,
  viewCounts,
} from './graph-view-mode.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 徽标 → 文案键（与 `panel.js` 的 `badgeKey` 同一份判据）。 */
const BADGE_KEYS = Object.freeze(['needs-attention', 'working', 'failed', 'blocked', 'delivered', 'pending', 'unassigned', 'removed'])

/**
 * 图的视图模型。
 *
 * ## 2026-12-08：加了**视角**与**折叠**
 *
 * 用户的原话是"关系和元素很多，需要可以收起和展开"+"多些视角，只展示已经在运行的"。
 * 所以这一层现在多接三个输入：
 *
 * | 输入 | 作用 |
 * |---|---|
 * | `viewId` | 视角（all / running / pending / attention / members）—— 在**上游**裁名册 |
 * | `collapsed` | 折叠哪些层（member / task） |
 * | `onView` / `onCollapse` | 渲染层的回调（不在这一层实现，只透传） |
 *
 * @param {object} input
 * @param {object} input.team - 名册（**未裁剪**的原始名册）。
 * @param {(key: string, vars?: object) => string} input.t - 翻译函数。
 * @param {string} [input.viewId] - 视角 id（认不出来按 `all`）。
 * @param {{ has: (kind: string) => boolean } | string[]} [input.collapsed] - 折叠的层。
 * @returns {{
 *   width: number, height: number,
 *   nodes: Array<object>, edges: Array<object>,
 *   legend: Array<{ kind: string, label: string, className: string }>,
 *   views: Array<{ id: string, label: string, hint: string, count: number, selected: boolean }>,
 *   scoped: { agents: number, tasks: number },
 *   total: { agents: number, tasks: number },
 *   scopeNote: string,
 *   collapsed: { member: boolean, task: boolean },
 *   empty: boolean,
 *   emptyBecauseFiltered: boolean,
 *   overflowText: string,
 * }}
 */
export function graphView({ team, t, viewId, collapsed } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const view = normalizeGraphView(viewId)
  // ★ 先在**上游**裁：布局、命中、点击都用同一份数据，不需要让下游都知道视角。
  const scoped = scopeTeam(team, view)
  const graph = buildGraph({ team: scoped.team, collapsed })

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
    { kind: 'ASSIGN', labelId: 'graph.edge.assign', className: 'at-edge--assign' },
    { kind: 'DEPENDENCY', labelId: 'graph.edge.dependency', className: 'at-edge--dependency' },
    { kind: 'REPORT', labelId: 'graph.edge.report', className: 'at-edge--report' },
  ]
  const legend = LEGEND.map((item) => ({
    kind: item.kind,
    label: translate(item.labelId),
    className: item.className,
  }))

  /**
   * 视角按钮。**计数标在按钮上** —— 用户不用点进去就知道有没有东西看。
   *
   * 计数来自**未裁剪**的名册（`viewCounts` 自己过滤），否则"在跑 3"会随着你切视角变成 0。
   */
  const counts = viewCounts(team)
  const views = GRAPH_VIEWS.map((entry) => ({
    id: entry.id,
    label: translate(entry.labelKey),
    hint: translate(entry.hintKey),
    count: counts[entry.id] ?? 0,
    selected: entry.id === view,
  }))

  const bits = []
  if (graph.overflow.members > 0) bits.push(translate('graph.overflow.members', { n: graph.overflow.members }))
  if (graph.overflow.tasks > 0) bits.push(translate('graph.overflow.tasks', { n: graph.overflow.tasks }))

  const note = scopeNote({ viewId: view, kept: scoped.kept, total: scoped.total, t: translate })

  return {
    width: graph.width,
    height: graph.height,
    nodes,
    edges,
    legend,
    views,
    scoped: scoped.kept,
    total: scoped.total,
    scopeNote: note,
    collapsed: graph.collapsed,
    // "空"有两种原因，界面上要说清是哪一种：本来就没有 vs 被你的筛选挡住了。
    empty: graph.nodes.length === 0,
    emptyBecauseFiltered: graph.nodes.length === 0 && scoped.total.agents > 0,
    overflowText: bits.join(' · '),
  }
}

/**
 * 把一张边翻成 SVG 的 `d` 属性（折线 / 曲线由 `graph.js` 的几何字段决定）。
 *
 * ## 三种几何，三种画法
 *
 * | 几何 | 字段 | 画法 |
 * |---|---|---|
 * | 跨层向下 | `vertical` + `x1,y1,x2,y2` | 三次贝塞尔，控制点在垂直方向拉开 —— 看起来是一条"从上面掉下来"的弧线 |
 * | 同层 | `sameRow` | 横向的三次贝塞尔（左右各拉一段） |
 * | 汇报 | `orthogonal` + `laneX` | 三段折线：右出 → 沿外圈上行 → 左回到 Lead |
 *
 * 为什么不用直线：分层图里直线会让"同一个父节点的两条边"在父节点正下方交叉成一团。
 * 贝塞尔把线在中段收窄，视觉上归属更清楚。
 *
 * @param {object} edge
 * @returns {string}
 */
function edgePath(edge) {
  if (edge.orthogonal === true) {
    // 汇报边：源右边缘 → 外圈（竖直上行）→ Lead 右边缘。
    const { fromX, fromY, toX, toY, laneX } = edge
    // 外圈竖直段的上下边界留一点圆角，避免直角太硬。
    const up = Math.min(fromY, toY)
    const down = Math.max(fromY, toY)
    const r = Math.min(12, Math.abs(fromY - toY) / 2)
    return [
      `M${fromX},${fromY}`,
      `L${laneX - r},${fromY}`,
      `Q${laneX},${fromY} ${laneX},${fromY - Math.sign(fromY - up || 1) * r}`,
      `L${laneX},${toY + Math.sign(down - toY || 1) * r}`,
      `Q${laneX},${toY} ${laneX - r},${toY}`,
      `L${toX},${toY}`,
    ].join(' ')
  }
  if (edge.sameRow === true) {
    // 同层：横向贝塞尔。
    const mid = (edge.x1 + edge.x2) / 2
    return `M${edge.x1},${edge.y1} C${mid},${edge.y1} ${mid},${edge.y2} ${edge.x2},${edge.y2}`
  }
  // 跨层向下：竖向贝塞尔（控制点各在中段，让线"垂直地"落下去）。
  const mid = (edge.y1 + edge.y2) / 2
  return `M${edge.x1},${edge.y1} C${edge.x1},${mid} ${edge.x2},${mid} ${edge.x2},${edge.y2}`
}

/**
 * 边的箭头方向（`marker-end` 用）。
 *
 * 三种几何共用同一个箭头定义，但**汇报边**用另一种颜色（它是回边，不该和主干同色）。
 *
 * @param {object} edge
 * @returns {string}
 */
function arrowOf(edge) {
  return edge.kind === 'REPORT' ? 'url(#at-arrow-report)' : 'url(#at-arrow)'
}

export function renderGraph(h, { team, t, viewId, collapsed, selectedNodeId, onView, onToggleCollapse, onSelectNode, onOpenSession, onOpenAgent } = {}) {
  const view = graphView({ team, t, viewId, collapsed })
  /**
   * 选中节点的关系邻域（2026-12-08 用户要求「点击其他地方使用特效展示相关连线」）。
   *
   * 命中的边与节点**高亮**，其余**淡出**。淡出而不是隐藏：位置记忆保留，用户仍然知道
   * "这条线通向的那个节点在整张图的什么位置"。
   */
  const hood = neighborhoodOf({ nodes: view.nodes, edges: view.edges }, selectedNodeId)
  const dimming = hood.node !== null
  const title = h('div', { key: 'h', className: 'at-section-head' }, [
    h('h3', { key: 't', className: 'at-section-title' }, translate(t, 'graph.title')),
    view.overflowText === '' ? null : h('span', { key: 'o', className: 'at-graphnote' }, view.overflowText),
  ])

  /**
   * 视角切换条（2026-12-08）。
   *
   * | 元素 | 为什么 |
   * |---|---|
   * | 每个视角一个按钮 + **计数** | 不用点进去就知道有没有东西看 |
   * | `hint` 走 `title`（hover 出说明） | 界面不堆文字，但想知道的人查得到 |
   * | 选中态高亮 | 用户随时知道自己戴着什么滤镜 |
   */
  const viewBar = h('div', { key: 'views', className: 'at-gviews', role: 'tablist' }, view.views.map((entry) => h('button', {
    key: entry.id,
    type: 'button',
    role: 'tab',
    className: 'at-gview' + (entry.selected === true ? ' at-gview--on' : ''),
    'aria-selected': entry.selected === true ? 'true' : 'false',
    title: entry.hint,
    'data-testid': 'at-graph-view-' + entry.id,
    onClick: () => onView?.(entry.id),
  }, [
    h('span', { key: 'l', className: 'at-gviewlabel' }, entry.label),
    // 计数永远显示（0 也显示）—— 0 本身是信息："这个视角下没有东西"。
    h('span', { key: 'c', className: 'at-gviewcount' }, String(entry.count)),
  ])))

  /**
   * 折叠开关（用户："元素很多，需要可以收起和展开"）。
   *
   * 两个开关（成员 / 任务）而不是全局一个"全部折叠"：
   * 用户常常只想收起一半 —— 例如"我要看谁在队里，但不想看几十条任务"。
   */
  const collapseBar = h('div', { key: 'collapse', className: 'at-gcollapse' }, [
    toggleButton('member', translate(t, 'graph.collapse.member'), view.collapsed?.member === true),
    toggleButton('task', translate(t, 'graph.collapse.task'), view.collapsed?.task === true),
  ])

  function toggleButton(kind, label, on) {
    return h('button', {
      key: kind,
      type: 'button',
      className: 'at-gctoggle' + (on ? ' at-gctoggle--on' : ''),
      'aria-pressed': on ? 'true' : 'false',
      'data-testid': 'at-graph-collapse-' + kind,
      // 折成员会连带折任务，所以成员那个按钮的说明要说清这一点。
      title: kind === 'member' ? translate(t, 'graph.collapse.memberHint') : translate(t, 'graph.collapse.taskHint'),
      onClick: () => onToggleCollapse?.(kind),
    }, [
      h('span', { key: 'i', className: 'at-gcaret', 'aria-hidden': 'true' }, on ? '▸' : '▾'),
      h('span', { key: 'l' }, label),
    ])
  }

  // 空态：说清是"本来就没有"还是"被你的筛选挡住了"。
  if (view.empty) {
    return h('section', { key: 'graph', className: 'at-section at-graphsection' }, [
      title,
      viewBar,
      h('p', { key: 'empty', className: 'at-graphnote', 'data-testid': 'at-graph-empty' },
        translate(t, view.emptyBecauseFiltered === true ? 'graph.emptyFiltered' : 'graph.empty')),
    ])
  }

  /**
   * 箭头定义。
   *
   * 没有 `marker-end` 的线在分层图里是"无向"的，用户看不出谁指向谁 —— 而这张图的全部意义
   * 就是"谁派给谁、谁在做、谁在等"。所以每条边都带箭头，汇报边用另一种颜色。
   */
  const defs = h('defs', { key: 'defs' }, [
    h('marker', {
      key: 'arrow',
      id: 'at-arrow',
      viewBox: '0 0 8 8',
      refX: '7',
      refY: '4',
      markerWidth: '7',
      markerHeight: '7',
      orient: 'auto-start-reverse',
    }, h('path', { key: 'p', d: 'M0,0 L8,4 L0,8 z', className: 'at-garrowhead' })),
    h('marker', {
      key: 'arrow-report',
      id: 'at-arrow-report',
      viewBox: '0 0 8 8',
      refX: '7',
      refY: '4',
      markerWidth: '7',
      markerHeight: '7',
      orient: 'auto-start-reverse',
    }, h('path', { key: 'p', d: 'M0,0 L8,4 L0,8 z', className: 'at-garrowhead at-garrowhead--report' })),
  ])

  /**
   * 每层的背景带 + 左侧层标签（"Lead" / "成员" / "任务"）。
   *
   * 这条带子是"流程图"与"散点图"的区别：它让"纵向第几层"一眼可读，用户不用数间距。
   * 只画带子不画边框（`fill` 用极淡的层色），不抢节点的视觉重量。
   */
  const layerBands = Array.isArray(view.layers)
    ? view.layers.map((layer) => h('g', { key: 'layer-' + String(layer.index), className: 'at-glayer' }, [
      h('rect', {
        key: 'r',
        className: 'at-glayerband at-glayerband--' + layer.kind,
        x: 0,
        y: layer.y - 10,
        width: view.width,
        height: layer.height + 20,
        rx: 8,
      }),
      h('text', { key: 't', className: 'at-glayerlabel', x: 8, y: layer.y - 14 }, translate(t, 'graph.layer.' + layer.kind)),
    ]))
    : []

  const edges = view.edges.map((edge) => {
    const lit = !dimming || hood.edges.has(edge.id)
    return h('path', {
      key: edge.id,
      className: `${edge.className}${dimming ? (lit ? ' at-edge--lit' : ' at-edge--dim') : ''}`,
      d: edgePath(edge),
      'marker-end': arrowOf(edge),
    })
  })

  const nodes = view.nodes.map((node) => {
    const lit = !dimming || hood.nodes.has(node.id)
    const isSelf = dimming && node.id === hood.node
    const children = [
      h('rect', { key: 'r', className: 'at-gnoderect', x: node.x, y: node.y, width: node.w, height: node.h, rx: node.kind === 'lead' ? 12 : 8 }),
      h('text', { key: 't', className: 'at-gnodetext', x: node.x + 10, y: node.y + 18 }, clip(node.label, 18)),
      node.sub === ''
        ? null
        : h('text', { key: 's', className: 'at-gnodesub', x: node.x + 10, y: node.y + 33 }, clip(node.sub, 22)),
    ]
    /**
     * 卡片上的**跳转按钮**（用户 2026-12-08：「卡片上增加一个按钮点击后再跳转会话或者
     * AGENT 详情，点击其他地方使用特效展示相关连线」）。
     *
     * ## 为什么把"跳转"从整卡点击里拆出来
     *
     * 以前整张卡就是"跳转"。但那样用户**没法只是看一眼关系**——一点就离开这张图了。
     * 现在：
     *
     * | 点哪里 | 发生什么 |
     * |---|---|
     * | 卡片本身 | 高亮它的相关连线（特效），其余淡出。再点一次取消 |
     * | 卡片右上角的小箭头 | 才真的跳走（会话 / Agent 详情） |
     *
     * 这样"看关系"和"跳过去"是两个动作，不会互相抢。
     */
    const canJump = node.target !== null
    const jumpButton = canJump
      ? h('g', {
        key: 'jump',
        className: 'at-gjump',
        role: 'button',
        tabIndex: 0,
        'aria-label': translate(t, 'graph.jump'),
        'data-testid': 'at-graph-jump-' + node.id,
        onClick: (event) => {
          event?.stopPropagation?.()
          if (node.target.kind === 'session' && typeof onOpenSession === 'function') {
            onOpenSession(node.target.sessionId)
            return
          }
          if (node.target.kind === 'task' && typeof onOpenAgent === 'function') onOpenAgent(node.taskId)
        },
      }, [
        // 按钮底：一个小圆，压在卡片右下角外侧，视觉上像"从这里跳出去"。
        h('circle', { key: 'c', className: 'at-gjumpbuf', cx: node.x + node.w - 2, cy: node.y + node.h - 2, r: 8 }),
        h('text', { key: 'a', className: 'at-gjumptext', x: node.x + node.w - 2, y: node.y + node.h + 1.5 }, '↗'),
      ])
      : null

    const props = {
      key: node.id,
      className: `${node.className}${dimming ? (lit ? ' at-gnode--lit' : ' at-gnode--dim') : ''}${isSelf ? ' at-gnode--self' : ''} at-gnode--tappable`,
      tabIndex: 0,
      'data-testid': 'at-graph-node-' + node.id,
      // 卡片本身的点击 = 选中 / 取消选中（看关系），**不**跳转。
      onClick: (event) => {
        event?.stopPropagation?.()
        onSelectNode?.(isSelf ? null : node.id)
      },
    }
    return h('g', props, jumpButton === null ? children : [...children, jumpButton])
  })

  const svg = h('svg', {
    key: 'svg',
    className: 'at-graph',
    width: view.width,
    height: view.height,
    viewBox: `0 0 ${view.width} ${view.height}`,
    role: 'img',
    'aria-label': translate(t, 'graph.title'),
    // 点空白处取消选中（用户说"点击其他地方"——就是点画布空白）。
    onClick: () => onSelectNode?.(null),
  // 顺序不可换：层带最底 → 边 → 节点（节点必须压在线上面，否则线头会压在文字上）。
  }, [defs, ...layerBands, ...edges, ...nodes])

  const legend = h('div', { key: 'legend', className: 'at-glegend' }, view.legend.map((item) => h('span', { key: item.kind }, [
    h('i', { key: 'i', className: item.className }),
    h('span', { key: 'l' }, item.label),
  ])))

  return h('section', { key: 'graph', className: 'at-section at-graphsection' }, [
    title,
    viewBar,
    collapseBar,
    legend,
    // "被筛掉了多少"必须说出来，否则用户以为"就这么多"。
    view.scopeNote === '' ? null : h('p', { key: 'scope', className: 'at-graphnote at-graphnote--scope', 'data-testid': 'at-graph-scope' }, view.scopeNote),
    h('div', { key: 'wrap', className: 'at-graphwrap' }, svg),
  ].filter((part) => part !== null))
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
