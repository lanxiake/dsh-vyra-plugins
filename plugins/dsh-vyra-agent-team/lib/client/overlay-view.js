/**
 * 活动面板的渲染层（`shell.overlay`，P1 / 设计 §10.1）。
 *
 * ## 边界
 *
 * 这里**只画**：三种形态长什么样、点哪里触发什么。所有判据（该不该显示、此刻是哪种形态、
 * 药丸上写什么）都在 `overlay-model.js` 里，`node --test` 直接驱动那一层。
 *
 * 这样分的理由很实际：`shell.overlay` 是根作用域，**它一旦抛错整个浮动层就没了**，
 * 而浏览器里的 DOM 断言要么很慢、要么很脆。把会错的东西（判据）挪到纯函数里，
 * 渲染层剩下的就是"照着画"——那一类代码只可能"画得难看"，不可能"画得不对"。
 *
 * ## 点击穿透
 *
 * 宿主的 `shell.overlay` 整层是**点击穿透**的（`catalog` 原话：the layer itself is
 * click-through — entries opt back into pointer events）。所以根节点必须显式
 * `pointer-events: none`，而面板本体 `auto` —— 否则一块透明的 div 会盖住整个应用，
 * 用户点哪儿都没反应。
 *
 * @module dsh-vyra-agent-team/client/overlay-view
 */

import { OVERLAY_FORM } from './overlay-model.js'

/**
 * 画活动面板。
 *
 * @param {Function} h - `React.createElement`。
 * @param {object} model - `overlayModel()` 算好的结果（见 `overlay-model.js`）。
 * @param {object} model.form - `pill` / `docked` / `floating`。
 * @param {Array<object>} model.rows - 要列的成员（`activityOf().members`）。
 * @param {object} model.pill - `pillSummary()` 的结果。
 * @param {string} model.teamName
 * @param {object} handlers
 * @param {(key: string, vars?: object) => string} handlers.t
 * @param {() => void} [handlers.onExpand] - 药丸 → 面板。
 * @param {() => void} [handlers.onCollapse] - 面板 → 药丸。
 * @param {() => void} [handlers.onOpenPanel] - 点"打开团队面板"。
 * @param {(memberId: string) => void} [handlers.onOpenMember] - 点某个成员。
 * @returns {object | null} React 元素树；不该显示时 `null`。
 */
export function renderOverlay(h, model, handlers = {}) {
  if (model === null || model === undefined || model.visible !== true) return null
  const t = typeof handlers.t === 'function' ? handlers.t : (key) => key
  const form = model.form

  // 药丸：一枚，只有数字 + 短词。点它展开。
  if (form === OVERLAY_FORM.PILL) {
    return h('div', { key: 'overlay', className: 'at-ov at-ov--pill', style: { pointerEvents: 'none' } }, [
      h('button', {
        key: 'b',
        type: 'button',
        className: 'at-ovpill at-ovpill--' + String(model.pill.tone),
        'data-testid': 'at-overlay-pill',
        title: model.teamName,
        style: { pointerEvents: 'auto' },
        onClick: () => handlers.onExpand?.(),
      }, [
        h('span', { key: 'd', className: 'at-ovpilldot', 'aria-hidden': 'true' }),
        h('span', { key: 't', className: 'at-ovpilltext' }, model.pill.text),
      ]),
    ])
  }

  const panel = h('div', {
    key: 'panel',
    className: 'at-ovpanel at-ovpanel--' + String(form),
    'data-testid': 'at-overlay-panel',
    style: { pointerEvents: 'auto' },
  }, [
    h('div', { key: 'h', className: 'at-ovhead' }, [
      h('span', { key: 'n', className: 'at-ovtitle' }, model.teamName),
      h('span', { key: 'c', className: 'at-ovcount' }, model.pill.text),
      // 「收起」与「打开团队面板」是两个不同的动作 —— 前者让它变成药丸，后者跳去主面板。
      h('button', {
        key: 'open',
        type: 'button',
        className: 'at-btn at-btn--ghost at-btn--sm',
        'data-testid': 'at-overlay-open',
        onClick: () => handlers.onOpenPanel?.(),
      }, t('overlay.open')),
      h('button', {
        key: 'fold',
        type: 'button',
        className: 'at-btn at-btn--ghost at-btn--sm',
        'data-testid': 'at-overlay-collapse',
        title: t('overlay.collapse'),
        onClick: () => handlers.onCollapse?.(),
      }, '—'),
    ]),
    model.rows.length === 0
      ? h('p', { key: 'empty', className: 'at-ovempty' }, t('overlay.noRows'))
      : h('div', { key: 'rows', className: 'at-ovrows' }, model.rows.map((row) => h('button', {
        key: row.id,
        type: 'button',
        className: 'at-ovrow',
        'data-testid': 'at-overlay-row-' + row.id,
        onClick: () => handlers.onOpenMember?.(row.id),
      }, [
        h('span', { key: 'dot', className: 'at-ovrowdot', 'aria-hidden': 'true' }),
        h('span', { key: 'n', className: 'at-ovrowname' }, row.name),
        h('span', { key: 's', className: 'at-ovrowstate' }, t('badge.' + (row.badge === '' ? 'unknown' : row.badge))),
      ]))),
  ])

  // 浮动形态：外面再套一层定位容器，让它能被拖动（拖动这件事由装配层接，渲染层只给位置）。
  //
  // ⚠️ 坐标要**两个都是有限数**才用：半截坐标（`{x:1}`）会让面板 `top:0` 贴在屏幕顶上，
  //    看起来像"浮层跑到看不见的地方去了"。`overlayModel` 已经过滤过一次，这里再挡一次 ——
  //    渲染层不该假设调用方一定走了那个函数。
  const hasPosition = isPosition(model.position)
  return h('div', {
    key: 'overlay',
    className: 'at-ov at-ov--' + String(form),
    style: { pointerEvents: 'none' },
  }, [
    form === OVERLAY_FORM.FLOATING && hasPosition
      ? h('div', {
        key: 'pos',
        className: 'at-ovfloat',
        style: { pointerEvents: 'auto', left: `${model.position.x}px`, top: `${model.position.y}px` },
      }, [panel])
      : panel,
  ])
}

/** 坐标必须是两个有限数。半截 / 非数一律当"没有坐标"。 */
function isPosition(value) {
  return value !== null
    && typeof value === 'object'
    && Number.isFinite(value.x)
    && Number.isFinite(value.y)
}
