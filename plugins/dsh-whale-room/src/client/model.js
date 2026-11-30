/**
 * 房间的「锚点 / 能力 / 绑定」三层模型。
 *
 * 重构前这三件事混在 `scene.js` 的 STATIONS 里：
 *   · 锚点（画面矩形）—— 房间布局作者关心
 *   · 能力（真实功能）—— 宿主 / 插件关心
 *   · 绑定（谁连谁、怎么演）—— **用户**关心
 *
 * 混在一起时，改任何一件都会牵动另外两件。拆开后各管各的：
 *
 *   anchors.js       房间画好之后，对着图量出来的坐标（换图才变）
 *   capabilities.js  有哪些真实功能（装插件才变）
 *   defaults.js      出厂绑定（开箱即用）
 *   user layout      用户的覆盖配置（随时可改，优先级最高）
 *
 * 这个文件只有纯函数，不碰 DOM 和 three——所以能直接单测。
 */

/* ------------------------------------------------------------ 枚举 */

/**
 * 面板怎么呈现。
 *
 * 做成枚举而不是自由参数：可配置 ≠ 什么都可调。
 * 四种形态覆盖了绝大多数场景，而且每一种我们都能保证不崩。
 */
export const PRESENTATION = Object.freeze({
  SIDE_PANEL: 'side-panel',     // 右侧抽屉。列表类（会话、插件）
  CENTER_MODAL: 'center-modal', // 中央浮层。看板、大图、需要专注的内容
  BOTTOM_SHEET: 'bottom-sheet', // 底部抽屉。窄屏默认
  INLINE: 'inline',             // 贴在物体旁的浮窗。最贴 3D，后续阶段做
})

/** 到一个锚点之后怎么演。 */
export const APPROACH = Object.freeze({
  WALK_GREET: 'walk-greet', // 走过去 → 招手 → 开面板（有仪式感，默认）
  WALK: 'walk',             // 走过去 → 直接开（快）
  INSTANT: 'instant',       // 不移动直接开（最快）
})

export const APPROACH_VALUES = Object.freeze(Object.values(APPROACH))
export const PRESENTATION_VALUES = Object.freeze(Object.values(PRESENTATION))

/** 锚点上显示什么角标。 */
export const PREVIEW = Object.freeze({
  COUNT: 'count',   // 「12 个」
  LATEST: 'latest', // 最新一条的标题
  NONE: 'none',
})

export const PREVIEW_VALUES = Object.freeze(Object.values(PREVIEW))

/* ------------------------------------------------------------ 校验 */

/**
 * 一个锚点是否合法。
 *
 * 校验在**建表时**做一次，而不是每次点击时做——坏数据应该在开发期
 * 就炸出来，不要留到用户点下去才发现光圈飘在天上。
 */
export function validateAnchor(anchor, index = -1) {
  const at = index >= 0 ? `anchors[${index}]` : `anchor(${anchor?.id ?? '?'})`
  const fail = (msg) => { throw new Error(`${at}: ${msg}`) }

  if (!anchor || typeof anchor !== 'object') fail('不是一个对象')
  if (!anchor.id || typeof anchor.id !== 'string') fail('缺少 id')

  const { rect } = anchor
  if (!rect || typeof rect !== 'object') fail('缺少 rect')
  for (const key of ['x0', 'y0', 'x1', 'y1']) {
    const v = rect[key]
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`rect.${key} 不是数字`)
    if (v < 0 || v > 1) fail(`rect.${key} 超出 0~1（实际 ${v}）—— rect 是图像归一化坐标`)
  }
  if (rect.x1 <= rect.x0) fail('rect.x1 必须大于 rect.x0')
  if (rect.y1 <= rect.y0) fail('rect.y1 必须大于 rect.y0')

  if (anchor.approach !== undefined && anchor.approach !== 'auto') {
    const a = anchor.approach
    if (!APPROACH_VALUES.includes(a) && !isApproachPoint(a)) {
      fail(`approach 既不是 auto 也不是合法落点对象（实际 ${JSON.stringify(a)}）`)
    }
  }
  return anchor
}

function isApproachPoint(v) {
  return v && typeof v === 'object' &&
    Number.isFinite(v.x) && Number.isFinite(v.z)
}

/**
 * 建锚点表：校验 + 按 id 索引 + 按 zone 分组。
 *
 * @returns {{ all, byId, byZone, zones }}
 */
export function defineAnchors(list) {
  if (!Array.isArray(list)) throw new Error('defineAnchors 需要一个数组')

  const byId = new Map()
  const byZone = new Map()

  list.forEach((anchor, i) => {
    validateAnchor(anchor, i)
    if (byId.has(anchor.id)) {
      throw new Error(`锚点 id 重复: ${anchor.id}`)
    }
    byId.set(anchor.id, anchor)

    const zone = anchor.zone ?? 'default'
    if (!byZone.has(zone)) byZone.set(zone, [])
    byZone.get(zone).push(anchor)
  })

  return {
    all: list.slice(),
    byId,
    byZone,
    zones: [...byZone.keys()],
    get: (id) => byId.get(id) ?? null,
    inZone: (zone) => byZone.get(zone) ?? [],
  }
}

/* ------------------------------------------------------------ 能力 */

/**
 * 能力注册表。
 *
 * 能力是「房间能做的一件真事」。它不知道自己在房间的哪个位置——
 * 那是锚点和绑定的事。
 *
 * 每个能力：
 *   id       唯一标识（建议带命名空间，如 'sessions.list'）
 *   label    人类可读的名字
 *   source   'dsh' | 'plugin:<name>' | 'builtin'  用来在配置里分组
 *   render   (ctx) => Node[] | Promise<Node[]>    面板内容
 *   preview  (ctx) => { kind, value } | null      锚点角标（可选）
 *   available (host) => boolean                   宿主没这个 API 时置灰（可选）
 */
export function createCapabilityRegistry() {
  const map = new Map()

  return {
    register(capability) {
      if (!capability?.id || typeof capability.id !== 'string') {
        throw new Error('能力必须有 id')
      }
      if (typeof capability.render !== 'function') {
        throw new Error(`能力 ${capability.id} 缺少 render 函数`)
      }
      map.set(capability.id, capability)
      return capability
    },
    get: (id) => map.get(id) ?? null,
    has: (id) => map.has(id),
    list: () => [...map.values()],
    /** 按 source 分组，配置面板要用。 */
    bySource() {
      const out = new Map()
      for (const c of map.values()) {
        const key = c.source ?? 'builtin'
        if (!out.has(key)) out.set(key, [])
        out.get(key).push(c)
      }
      return out
    },
  }
}

/* ------------------------------------------------------------ 绑定 */

/** 一个绑定的默认值。 */
export const DEFAULT_BINDING = Object.freeze({
  capability: null,                  // null = 这个锚点还没接上
  presentation: PRESENTATION.SIDE_PANEL,
  approach: APPROACH.WALK_GREET,
  preview: PREVIEW.NONE,
})

/**
 * 归一化一条绑定。
 *
 * 用户的配置文件可能缺字段、写错枚举值。这里**宽松修正**而不是抛错——
 * 用户手改 JSON 写错一个词，不该让整个房间打不开。
 */
export function normalizeBinding(raw, warn = () => {}) {
  const out = { ...DEFAULT_BINDING }
  if (!raw || typeof raw !== 'object') return out

  if (typeof raw.capability === 'string') out.capability = raw.capability
  else if (raw.capability !== null && raw.capability !== undefined) {
    warn(`capability 应该是字符串，收到 ${typeof raw.capability}`)
  }

  if (raw.presentation !== undefined) {
    if (PRESENTATION_VALUES.includes(raw.presentation)) out.presentation = raw.presentation
    else warn(`未知的 presentation: ${raw.presentation}，用默认值`)
  }
  if (raw.approach !== undefined) {
    if (APPROACH_VALUES.includes(raw.approach)) out.approach = raw.approach
    else warn(`未知的 approach: ${raw.approach}，用默认值`)
  }
  if (raw.preview !== undefined) {
    if (PREVIEW_VALUES.includes(raw.preview)) out.preview = raw.preview
    else warn(`未知的 preview: ${raw.preview}，用默认值`)
  }
  return out
}

/**
 * 把三层合成「房间实际长这样」。
 *
 * 优先级：user > defaults（后者是出厂配置）。
 * 能力不存在时**不报错**，而是把 binding.capability 清成 null 并标记 missing——
 * 用户可能刚卸载了一个插件，房间应该优雅地显示「还没接上」而不是白屏。
 *
 * @returns {{ items, missing, byId }}
 *   items   [{ anchor, binding, capability }]
 *   missing [anchorId]  绑了能力但能力不存在的锚点
 */
export function resolveLayout({ anchors, capabilities, defaults = {}, user = {}, warn }) {
  const log = warn ?? (() => {})
  const items = []
  const missing = []

  for (const anchor of anchors.all) {
    // 用户配置优先，其次出厂默认，最后空绑定
    const raw = user[anchor.id] ?? defaults[anchor.id] ?? null
    const binding = normalizeBinding(raw, log)

    // 锚点自己也能指定落点（写死）——这属于锚点，不属于绑定
    if (anchor.approach !== undefined && anchor.approach !== 'auto') {
      binding.approach = anchor.approach
    }

    let capability = null
    if (binding.capability) {
      capability = capabilities.get(binding.capability)
      if (!capability) {
        missing.push(anchor.id)
        binding.capability = null
      }
    }

    items.push({ anchor, binding, capability })
  }

  return {
    items,
    byId: new Map(items.map((it) => [it.anchor.id, it])),
    missing,
  }
}