import { test } from 'node:test'
import assert from 'node:assert/strict'

import { OVERLAY_FORM } from '../lib/client/overlay-model.js'
import { renderOverlay } from '../lib/client/overlay-view.js'

/**
 * 活动浮层的渲染层（P1 / 设计 §10.1）。
 *
 * 这里只钉"照着 model 画"这件事：形态对不对、点击穿透的设置对不对、回调有没有接上。
 * 判据（该不该显示 / 是哪种形态 / 药丸写什么）全在 `overlay-model.js`，那边有用例。
 *
 * 用一个**极小的 `h`**：`React.createElement` 的形状是 `{ type, props }`，用例只需要读取它，
 * 不需要真的渲染。这个仓库里的其它 client 用例都用同一个写法。
 */

const h = (type, props, children) => ({
  type,
  props: { ...(props ?? {}), children: children === undefined ? [] : (Array.isArray(children) ? children : [children]) },
})

const t = (key, vars) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`)

/** 取一个节点的文本（`h` 把 child 统一包成数组，所以取第一个）。 */
const textOf = (node) => {
  const children = node?.props?.children
  if (!Array.isArray(children)) return children
  return children.length === 1 ? children[0] : children
}

/** 在树里按 `data-testid` 找节点。 */
function findTestId(node, id) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (node.props?.['data-testid'] === id) return node
  for (const child of node.props?.children ?? []) {
    const hit = findTestId(child, id)
    if (hit !== null) return hit
  }
  return null
}

/** 按 className 找节点（`h` 的 children 会被包一层，所以不能直接按数组下标取）。 */
function findByClass(node, className) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  const actual = node.props?.className
  if (typeof actual === 'string' && actual.split(' ').includes(className)) return node
  for (const child of node.props?.children ?? []) {
    const hit = findByClass(child, className)
    if (hit !== null) return hit
  }
  return null
}

const modelOf = (extra = {}) => ({
  visible: true,
  reason: 'ok',
  form: OVERLAY_FORM.DOCKED,
  teamName: '重构前端',
  rows: [{ id: 'a_lead', name: 'Lead', badge: 'working', activity: 'working', currentTask: 'k_1', busy: true }],
  running: 1,
  queued: 0,
  failed: 0,
  total: 1,
  pill: { text: 'overlay.pill.running:{"n":1}', running: 1, failed: 0, tone: 'active' },
  position: null,
  ...extra,
})

test('★ 不该显示时返回 null（不是空 div —— 空 div 会在浮层里占位）', () => {
  assert.equal(renderOverlay(h, null, { t }), null)
  assert.equal(renderOverlay(h, undefined, { t }), null)
  assert.equal(renderOverlay(h, modelOf({ visible: false }), { t }), null)
})

test('★ 根节点必须点击穿透，面板本体自己收回（否则全屏 div 会盖住整个应用）', () => {
  const tree = renderOverlay(h, modelOf(), { t })
  assert.equal(tree.props.style.pointerEvents, 'none', '★ 宿主的 overlay 整层是 click-through，插件不能把它盖死')
  const panel = findTestId(tree, 'at-overlay-panel')
  assert.ok(panel !== null, '面板本体在')
  assert.equal(panel.props.style.pointerEvents, 'auto', '★ 本体要能点')
})

test('★ 药丸形态：只有一枚按钮，点了展开', () => {
  let expanded = 0
  const tree = renderOverlay(h, modelOf({ form: OVERLAY_FORM.PILL }), { t, onExpand: () => { expanded += 1 } })
  const pill = findTestId(tree, 'at-overlay-pill')
  assert.ok(pill !== null, '药丸在')
  assert.equal(findTestId(tree, 'at-overlay-panel'), null, '药丸形态下不该有面板')
  assert.equal(pill.props.style.pointerEvents, 'auto', '药丸自己可点')
  pill.props.onClick()
  assert.equal(expanded, 1)
})

test('★ 停靠 / 浮动形态：有面板、有成员行、有收起与打开两个动作', () => {
  let collapsed = 0
  let opened = 0
  let openedMember = null
  const tree = renderOverlay(h, modelOf({ form: OVERLAY_FORM.FLOATING }), {
    t,
    onCollapse: () => { collapsed += 1 },
    onOpenPanel: () => { opened += 1 },
    onOpenMember: (id) => { openedMember = id },
  })
  assert.ok(findTestId(tree, 'at-overlay-panel') !== null)
  findTestId(tree, 'at-overlay-collapse').props.onClick()
  assert.equal(collapsed, 1, '收起 → 药丸')
  findTestId(tree, 'at-overlay-open').props.onClick()
  assert.equal(opened, 1, '「打开」是另一个动作：去主面板，不是收起')
  findTestId(tree, 'at-overlay-row-a_lead').props.onClick()
  assert.equal(openedMember, 'a_lead', '点成员 → 打开它的会话')
})

test('★ "收起"与"打开"是两个不同的回调（合成一个会让用户没法只收起）', () => {
  let collapsed = 0
  let opened = 0
  const tree = renderOverlay(h, modelOf(), {
    t,
    onCollapse: () => { collapsed += 1 },
    onOpenPanel: () => { opened += 1 },
  })
  findTestId(tree, 'at-overlay-collapse').props.onClick()
  assert.deepEqual({ collapsed, opened }, { collapsed: 1, opened: 0 })
  findTestId(tree, 'at-overlay-open').props.onClick()
  assert.deepEqual({ collapsed, opened }, { collapsed: 1, opened: 1 })
})

test('★ 没有在跑的成员 → 一句空态，不画空列表', () => {
  const tree = renderOverlay(h, modelOf({ rows: [] }), { t })
  const empty = findByClass(tree, 'at-ovempty')
  assert.ok(empty !== null, '空态在')
  assert.equal(textOf(empty), 'overlay.noRows')
  assert.equal(findTestId(tree, 'at-overlay-row-a_lead'), null)
})

test('★ 浮动形态 + 合法坐标 → 外面套一层定位容器，位置按 model 给', () => {
  const tree = renderOverlay(h, modelOf({ form: OVERLAY_FORM.FLOATING, position: { x: 40, y: 120 } }), { t })
  const wrapper = findByClass(tree, 'at-ovfloat')
  assert.ok(wrapper !== null, '浮动坐标容器在')
  assert.equal(wrapper.props.style.left, '40px')
  assert.equal(wrapper.props.style.top, '120px')
})

test('★ 浮动形态但坐标缺失 / 半截 → 退回普通面板（不飞到屏幕外）', () => {
  for (const position of [null, undefined, { x: 1 }, { x: Number.NaN, y: 2 }, 'x']) {
    const tree = renderOverlay(h, modelOf({ form: OVERLAY_FORM.FLOATING, position }), { t })
    assert.equal(findByClass(tree, 'at-ovfloat'), null, JSON.stringify(position))
    assert.ok(findTestId(tree, 'at-overlay-panel') !== null, '面板本身还在')
  }
})

test('停靠形态即使有坐标也不套定位容器（停靠就是停靠）', () => {
  const tree = renderOverlay(h, modelOf({ form: OVERLAY_FORM.DOCKED, position: { x: 5, y: 5 } }), { t })
  assert.equal(findByClass(tree, 'at-ovfloat'), null)
})

test('回调全部缺失时不抛错（宿主还没接上时浮层也该画出来）', () => {
  assert.doesNotThrow(() => renderOverlay(h, modelOf(), { t }))
  const tree = renderOverlay(h, modelOf(), { t })
  assert.doesNotThrow(() => findTestId(tree, 'at-overlay-collapse').props.onClick())
  assert.doesNotThrow(() => findTestId(tree, 'at-overlay-open').props.onClick())
  assert.doesNotThrow(() => findTestId(tree, 'at-overlay-row-a_lead').props.onClick())
})

test('没有 t 时用 key 本身（渲染层不该自己写中文）', () => {
  const tree = renderOverlay(h, modelOf({ rows: [] }), {})
  const empty = findByClass(tree, 'at-ovempty')
  assert.equal(textOf(empty), 'overlay.noRows')
})

test('★ 药丸文案原样用 model 给的（渲染层不重算数字）', () => {
  const tree = renderOverlay(h, modelOf({ form: OVERLAY_FORM.PILL, pill: { text: '自定义文案', tone: 'error', running: 0, failed: 3 } }), { t })
  const pill = findTestId(tree, 'at-overlay-pill')
  const text = findByClass(pill, 'at-ovpilltext')
  assert.equal(textOf(text), '自定义文案')
  assert.match(pill.props.className, /at-ovpill--error/u)
})
