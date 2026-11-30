import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  APPROACH, PRESENTATION, PREVIEW, DEFAULT_BINDING,
  validateAnchor, defineAnchors, createCapabilityRegistry,
  normalizeBinding, resolveLayout,
} from '../src/client/model.js'

/** 一个最小可用的锚点。 */
const anchor = (id, extra = {}) => ({
  id,
  title: id,
  sub: '',
  accent: '#fff',
  rect: { x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.3 },
  ...extra,
})

const cap = (id, extra = {}) => ({ id, label: id, render: () => [], ...extra })

/* ---------------------------------------------------------- 锚点校验 */

test('合法锚点通过校验', () => {
  assert.doesNotThrow(() => validateAnchor(anchor('a')))
})

test('rect 超出 0~1 被拒', () => {
  assert.throws(
    () => validateAnchor(anchor('a', { rect: { x0: -0.1, y0: 0, x1: 0.2, y1: 1 } })),
    /超出 0~1/,
  )
})

test('rect 宽高反向被拒', () => {
  assert.throws(
    () => validateAnchor(anchor('a', { rect: { x0: 0.5, y0: 0.1, x1: 0.4, y1: 0.3 } })),
    /x1 必须大于 rect\.x0/,
  )
})

test('缺少 id 被拒', () => {
  assert.throws(() => validateAnchor({ rect: anchor('a').rect }), /缺少 id/)
})

test('approach 可以写死成坐标点', () => {
  assert.doesNotThrow(() => validateAnchor(anchor('a', { approach: { x: 1.2, z: -3 } })))
})

test('approach 是非法枚举值时被拒', () => {
  assert.throws(() => validateAnchor(anchor('a', { approach: 'teleport' })), /approach/)
})

test('defineAnchors 检测 id 重复', () => {
  assert.throws(
    () => defineAnchors([anchor('dup'), anchor('dup')]),
    /id 重复/,
  )
})

test('defineAnchors 按 zone 分组', () => {
  const a = defineAnchors([
    anchor('t1', { zone: 'comm' }),
    anchor('t2', { zone: 'comm' }),
    anchor('w1', { zone: 'work' }),
  ])
  assert.deepEqual(a.zones.sort(), ['comm', 'work'])
  assert.equal(a.inZone('comm').length, 2)
  assert.equal(a.get('w1').id, 'w1')
  assert.equal(a.get('nope'), null)
})

test('没有 zone 的锚点归到 default', () => {
  const a = defineAnchors([anchor('x')])
  assert.deepEqual(a.zones, ['default'])
})

/* ---------------------------------------------------------- 能力 */

test('能力必须有 render 函数', () => {
  const reg = createCapabilityRegistry()
  assert.throws(() => reg.register({ id: 'x' }), /缺少 render/)
})

test('能力注册后能取到', () => {
  const reg = createCapabilityRegistry()
  reg.register(cap('sessions.list', { source: 'dsh' }))
  assert.ok(reg.has('sessions.list'))
  assert.equal(reg.get('sessions.list').label, 'sessions.list')
  assert.equal(reg.get('nope'), null)
})

test('能力按 source 分组', () => {
  const reg = createCapabilityRegistry()
  reg.register(cap('a', { source: 'dsh' }))
  reg.register(cap('b', { source: 'dsh' }))
  reg.register(cap('c', { source: 'plugin:foo' }))
  const groups = reg.bySource()
  assert.equal(groups.get('dsh').length, 2)
  assert.equal(groups.get('plugin:foo').length, 1)
})

/* ---------------------------------------------------------- 绑定 */

test('空绑定归一化成默认值', () => {
  const b = normalizeBinding(null)
  assert.deepEqual(b, DEFAULT_BINDING)
})

test('合法的绑定字段被保留', () => {
  const b = normalizeBinding({
    capability: 'sessions.list',
    presentation: PRESENTATION.CENTER_MODAL,
    approach: APPROACH.INSTANT,
    preview: PREVIEW.COUNT,
  })
  assert.equal(b.capability, 'sessions.list')
  assert.equal(b.presentation, PRESENTATION.CENTER_MODAL)
  assert.equal(b.approach, APPROACH.INSTANT)
  assert.equal(b.preview, PREVIEW.COUNT)
})

test('非法枚举值被修正成默认值，而不是抛错', () => {
  const warnings = []
  const b = normalizeBinding(
    { presentation: 'hologram', approach: 'beam-me-up', preview: 'chart' },
    (m) => warnings.push(m),
  )
  assert.equal(b.presentation, DEFAULT_BINDING.presentation)
  assert.equal(b.approach, DEFAULT_BINDING.approach)
  assert.equal(b.preview, DEFAULT_BINDING.preview)
  assert.equal(warnings.length, 3, '三个非法值都应该有警告')
})

test('写坏一个字段不影响其它字段', () => {
  const b = normalizeBinding({ capability: 'ok', presentation: 'bogus' })
  assert.equal(b.capability, 'ok')
  assert.equal(b.presentation, DEFAULT_BINDING.presentation)
})

/* ---------------------------------------------------------- 合并 */

test('resolveLayout 把三层合成一条', () => {
  const anchors = defineAnchors([anchor('tower', { zone: 'comm' })])
  const caps = createCapabilityRegistry()
  caps.register(cap('sessions.list'))

  const layout = resolveLayout({
    anchors,
    capabilities: caps,
    defaults: { tower: { capability: 'sessions.list', preview: PREVIEW.COUNT } },
  })

  assert.equal(layout.items.length, 1)
  assert.equal(layout.items[0].capability.id, 'sessions.list')
  assert.equal(layout.items[0].binding.preview, PREVIEW.COUNT)
  assert.equal(layout.missing.length, 0)
})

test('用户配置覆盖出厂默认', () => {
  const anchors = defineAnchors([anchor('tower')])
  const caps = createCapabilityRegistry()
  caps.register(cap('a'))
  caps.register(cap('b'))

  const layout = resolveLayout({
    anchors,
    capabilities: caps,
    defaults: { tower: { capability: 'a' } },
    user: { tower: { capability: 'b' } },
  })

  assert.equal(layout.byId.get('tower').capability.id, 'b')
})

test('绑了不存在的能力时标记 missing，不抛错', () => {
  const anchors = defineAnchors([anchor('tower')])
  const caps = createCapabilityRegistry()

  const layout = resolveLayout({
    anchors,
    capabilities: caps,
    defaults: { tower: { capability: 'ghost' } },
  })

  assert.deepEqual(layout.missing, ['tower'])
  assert.equal(layout.items[0].binding.capability, null)
  assert.equal(layout.items[0].capability, null)
})

test('没有绑定的锚点 capability 为 null，仍在 items 里', () => {
  const anchors = defineAnchors([anchor('lonely')])
  const layout = resolveLayout({ anchors, capabilities: createCapabilityRegistry() })
  assert.equal(layout.items.length, 1)
  assert.equal(layout.items[0].binding.capability, null)
  assert.deepEqual(layout.missing, [], '没绑定不算 missing')
})

test('锚点上写死的落点覆盖绑定的 approach', () => {
  const anchors = defineAnchors([
    anchor('fixed', { approach: { x: 2, z: -3 } }),
    anchor('normal'),
  ])
  const layout = resolveLayout({
    anchors,
    capabilities: createCapabilityRegistry(),
    defaults: { fixed: { approach: APPROACH.INSTANT } },
  })
  // 写死的坐标不是枚举值，normalizeBinding 会警告并退回默认，
  // 然后被锚点上的显式值覆盖
  const fixed = layout.byId.get('fixed')
  assert.deepEqual(fixed.binding.approach, { x: 2, z: -3 })
  assert.equal(layout.byId.get('normal').binding.approach, APPROACH.WALK_GREET)
})