/**
 * `face()` 必须产出**真 React 元素**，不能是手搓的 `{ type, props }` 对象。
 *
 * ## 这条用例为什么必须存在
 *
 * 真机事故（2026-12-03）：`face()` 曾自己拼 `{ type, props }` 当元素返回，注释还写着
 * "React 认得这个形状"。**React 不认** —— 真元素带 `$$typeof: Symbol.for('react.element')`，
 * 手搓的普通对象没有这个标记，React 渲染时抛：
 *
 *     Error #31: object with keys {type, props}
 *     slot entry crashed in 'sidebar.panellist'
 *
 * 后果是**左侧菜单里「Agent 团队」那一行整个消失**（不是空白，是整条不见）。
 *
 * 为什么全量测试一直是绿的：其它用例里的 `h` 是替身，替身返回的正是 `{ type, props }`
 * 形状 —— 和手搓的一模一样，所以"测试通过"证明不了"React 能渲染"。
 * 这条用例用**模拟真 React 语义**的 `h`（给元素打 `$$typeof` 标记）来钉住它。
 *
 * @see docs/superpowers/reviews/2026-12-02-m0-m5-implementation-record.md
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { face, botHeader, mentionPopup } from '../lib/client/bot-first.js'

/** 真 React 用的那个标记（`Symbol.for('react.element')`）。 */
const REACT_ELEMENT = Symbol.for('react.element')

/**
 * 模拟 `React.createElement` 的**关键语义**：返回带 `$$typeof` 的对象。
 *
 * 只模拟这一点。它是"React 认不认"的唯一判据 —— 形状再像、没有这个标记就会被拒。
 */
function createElement(type, props, ...children) {
  return { $$typeof: REACT_ELEMENT, type, props: { ...props, children }, key: null, ref: null }
}

/** 递归检查：元素与它的所有子元素都必须带真 React 的标记。 */
function assertRealElement(node, path = 'root') {
  if (node === null || node === undefined || typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) {
    node.forEach((child, index) => assertRealElement(child, `${path}[${index}]`))
    return
  }
  assert.equal(
    node.$$typeof,
    REACT_ELEMENT,
    `${path} 不是真 React 元素（缺 $$typeof）—— React 会抛 Error #31：${JSON.stringify(node).slice(0, 120)}`,
  )
  assertRealElement(node.props?.children, `${path}.children`)
}

const lead = { id: 'b_d6c63607', name: 'Lead', role: 'lead', isDefault: true, face: { kind: 'initial' } }

test('★ face() 传了 h 就产出真 React 元素，而且**子元素也是**', () => {
  const element = face(lead, 'sm', undefined, createElement)
  assertRealElement(element, 'face')
  // 首字母子元素同样要带标记 —— 内层手搓的话，外层是真是假没用。
  const children = Array.isArray(element.props.children) ? element.props.children : [element.props.children]
  assert.ok(children.some((child) => child?.type === 'span' && child?.props?.className === 'at-face-initial'), '首字母 span 在')
})

test('★ face() 不传 h 时退回旧形状（测试替身 / 无 React 环境仍可用）', () => {
  const element = face(lead, 'sm')
  assert.equal(element.$$typeof, undefined, '没有 h 时不打 React 标记，保持与替身同形')
  assert.equal(element.type, 'span')
})

test('★ botHeader 的 face 也是真元素（头卡同样不能手搓）', () => {
  const header = botHeader(lead, { h: createElement })
  assertRealElement(header.face, 'botHeader.face')
})

test('★ mentionPopup 的每个候选 face 也是真元素', () => {
  const popup = mentionPopup({ bots: [lead], text: '@', h: createElement })
  assert.equal(popup.open, true, '打 @ 应该打开列表')
  assert.ok(popup.items.length > 0, '列出了候选')
  for (const [index, item] of popup.items.entries()) {
    if (item.face !== undefined) assertRealElement(item.face, `items[${index}].face`)
  }
})