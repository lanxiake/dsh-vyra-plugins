/**
 * 「房间设置」面板 —— 用户在这里决定每件家具连什么功能。
 *
 * 这是自举的：设置面板本身也是一个能力（`room.settings`），
 * 绑在「控制台」上。所以如果你把它解绑了……就去配置文件里改吧。
 * （代码里留了一条兜底：控制台永远能打开设置，见 capabilities.js）
 *
 * 交互刻意做得很朴素：**列表 + 下拉框**，不做拖拽。
 * 理由：拖拽在 3D 场景里要处理投影、吸附、命中测试，成本高且容易误操作。
 * 一个下拉框 5 秒能改完的事，不值得为它冒 3 天的风险。
 */

import { PRESENTATION, APPROACH, PREVIEW } from '../model.js'

const PRESENTATION_LABELS = {
  [PRESENTATION.SIDE_PANEL]: '右侧抽屉',
  [PRESENTATION.CENTER_MODAL]: '居中浮层',
  [PRESENTATION.BOTTOM_SHEET]: '底部抽屉',
  [PRESENTATION.INLINE]: '贴在物体上',
}

const APPROACH_LABELS = {
  [APPROACH.WALK_GREET]: '走过去 + 招手',
  [APPROACH.WALK]: '走过去',
  [APPROACH.INSTANT]: '不移动，直接开',
}

const PREVIEW_LABELS = {
  [PREVIEW.COUNT]: '显示数量',
  [PREVIEW.LATEST]: '显示最新一条',
  [PREVIEW.NONE]: '不显示',
}

/**
 * @param ctx.layout        当前 resolveLayout 结果
 * @param ctx.capabilities  能力列表
 * @param ctx.bindings      当前用户绑定（原始对象）
 * @param ctx.onChange      用户改了之后回调，参数是新的 bindings 对象
 * @param ctx.onReset       要求恢复出厂
 * @param ctx.onOpenSettings 打开 DSH 原生设置页（可选）
 */
export function createSettingsPanel({
  layout, capabilities, bindings, onChange, onReset, onOpenSettings,
}) {
  const root = document.createElement('div')
  root.className = 'dsh-whale-room-panel-list dsh-whale-room-settings'

  /* ---- 说明 ---- */
  const intro = document.createElement('div')
  intro.className = 'dsh-whale-room-note'
  intro.textContent = '每件家具都能接上不同的功能。改完立刻生效，下次打开还是这样。'
  root.appendChild(intro)

  /* ---- 每个锚点一张卡 ---- */
  for (const item of layout.items) {
    const { anchor, binding } = item
    const row = document.createElement('div')
    row.className = 'dsh-whale-room-setting-row'

    // 标题行
    const head = document.createElement('div')
    head.className = 'dsh-whale-room-setting-head'
    const dot = document.createElement('span')
    dot.className = 'dsh-whale-room-setting-dot'
    dot.style.background = anchor.accent
    const name = document.createElement('strong')
    name.textContent = anchor.title
    const zone = document.createElement('span')
    zone.className = 'dsh-whale-room-setting-zone'
    zone.textContent = anchor.zone ?? ''
    head.append(dot, name, zone)
    row.appendChild(head)

    // 能力下拉
    row.appendChild(field(
      '连接的功  能',
      select({
        value: binding.capability ?? '',
        options: [
          { value: '', label: '（不接任何功能）' },
          ...capabilities.map((c) => ({ value: c.id, label: `${c.label} · ${c.id}` })),
        ],
        onChange: (v) => update(anchor.id, { capability: v || null }),
      }),
    ))

    // 呈现形态
    row.appendChild(field(
      '面板样式',
      select({
        value: binding.presentation,
        options: Object.entries(PRESENTATION_LABELS).map(([v, l]) => ({ value: v, label: l })),
        onChange: (v) => update(anchor.id, { presentation: v }),
      }),
    ))

    // 演出形态
    row.appendChild(field(
      '交互方式',
      select({
        value: binding.approach,
        options: Object.entries(APPROACH_LABELS).map(([v, l]) => ({ value: v, label: l })),
        onChange: (v) => update(anchor.id, { approach: v }),
      }),
    ))

    // 角标
    row.appendChild(field(
      '名牌角标',
      select({
        value: binding.preview,
        options: Object.entries(PREVIEW_LABELS).map(([v, l]) => ({ value: v, label: l })),
        onChange: (v) => update(anchor.id, { preview: v }),
      }),
    ))

    // 能力缺失时给个明确说明，别让用户猜为什么保存了还是没反应
    if (layout.missing.includes(anchor.id)) {
      const warn = document.createElement('div')
      warn.className = 'dsh-whale-room-note dsh-whale-room-warn'
      warn.textContent = '之前绑定的功能找不到了（提供它的插件可能被卸载了）。'
      row.appendChild(warn)
    }

    root.appendChild(row)
  }

  /* ---- 底部操作 ---- */
  const actions = document.createElement('div')
  actions.className = 'dsh-whale-room-setting-actions'

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = 'dsh-whale-room-card'
  resetBtn.dataset.static = 'true'
  resetBtn.textContent = '恢复默认绑定'
  resetBtn.addEventListener('click', () => {
    if (typeof onReset === 'function') onReset()
  })
  actions.appendChild(resetBtn)

  // DSH 原生设置页的入口。放在这里而不是占一个家具——房间设置才是高频操作。
  if (typeof onOpenSettings === 'function') {
    const nativeBtn = document.createElement('button')
    nativeBtn.type = 'button'
    nativeBtn.className = 'dsh-whale-room-card'
    nativeBtn.dataset.static = 'true'
    nativeBtn.textContent = '打开 DSH 设置（模型、外观、快捷键）'
    nativeBtn.addEventListener('click', () => onOpenSettings())
    actions.appendChild(nativeBtn)
  }

  // 保存状态提示：存失败了必须让用户知道，不能假装成功
  const status = document.createElement('div')
  status.className = 'dsh-whale-room-note'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  actions.appendChild(status)

  root.appendChild(actions)

  /* ---- 逻辑 ---- */

  /**
   * 改一条绑定。
   *
   * **立刻落盘**，不设「保存」按钮——多一个按钮就多一个「忘了点」的失败模式。
   * 写失败会显示提示。
   */
  function update(anchorId, patch) {
    const next = {
      ...bindings,
      [anchorId]: { ...(bindings[anchorId] ?? {}), ...patch },
    }
    const ok = onChange?.(next)
    if (ok === false) {
      status.textContent = '⚠️ 保存失败，改动只在本次会话有效'
      status.dataset.error = 'true'
    } else {
      status.textContent = '已保存'
      status.dataset.error = 'false'
    }
  }

  return [root]
}

/* ------------------------------------------------------------ 小工具 */

function field(label, control) {
  const wrap = document.createElement('label')
  wrap.className = 'dsh-whale-room-setting-field'
  const span = document.createElement('span')
  span.textContent = label
  wrap.append(span, control)
  return wrap
}

function select({ value, options, onChange }) {
  const el = document.createElement('select')
  el.className = 'dsh-whale-room-select'
  for (const opt of options) {
    const o = document.createElement('option')
    o.value = opt.value
    o.textContent = opt.label
    if (opt.value === value) o.selected = true
    el.appendChild(o)
  }
  el.addEventListener('change', () => onChange(el.value))
  return el
}