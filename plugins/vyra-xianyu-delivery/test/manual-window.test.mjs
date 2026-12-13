// 卖家接管窗口：纯函数，时间由测试注入。
import test from 'node:test'
import assert from 'node:assert/strict'
import { nextControl, manualGate, manualSuffix, MANUAL_WINDOW_MS } from '../lib/manual.js'

const T0 = 1000

/**
 * nextControl 返回的是 camelCase（manualUntil / manualAt），manualGate 读的是
 * 数据库列名（manual_until）。两者必须手工对接——见最终报告里的源码 bug。
 */
const asRow = (control) => ({ mode: control.mode, manual_until: control.manualUntil, manual_at: control.manualAt })

test('MANUAL_WINDOW_MS 是 30 分钟', () => {
  assert.equal(MANUAL_WINDOW_MS, 30 * 60 * 1000)
})

test('卖家刚说话 → manual，manualUntil = now + 窗口', () => {
  const c = nextControl({ now: T0, ownerSpoke: true })
  assert.equal(c.mode, 'manual')
  assert.equal(c.manualUntil, T0 + MANUAL_WINDOW_MS)
  assert.equal(c.manualAt, T0)
  assert.equal(c.released, false)
  assert.ok(c.manualReason.length > 0)
})

test('窗口内 blocked，窗口边界与之后 unblocked', () => {
  const c = nextControl({ now: T0, ownerSpoke: true })

  const inside = manualGate(asRow(c), T0 + MANUAL_WINDOW_MS - 1)
  assert.equal(inside.blocked, true)
  assert.equal(inside.reason, 'manual')

  const edge = manualGate(asRow(c), T0 + MANUAL_WINDOW_MS)
  assert.equal(edge.blocked, false)

  const after = manualGate(asRow(c), T0 + MANUAL_WINDOW_MS + 1)
  assert.equal(after.blocked, false)
  assert.equal(after.reason, '')
})

test('卖家再次发言续期：新 now 覆盖 until', () => {
  const first = nextControl({ now: T0, ownerSpoke: true })
  const later = T0 + 10 * 60 * 1000
  const second = nextControl({ now: later, current: { mode: 'manual', manual_until: first.manualUntil }, ownerSpoke: true })
  assert.equal(second.mode, 'manual')
  assert.equal(second.manualUntil, later + MANUAL_WINDOW_MS)
  assert.ok(second.manualUntil > first.manualUntil)
  assert.equal(second.manualAt, later)
})

test('卖家没说话但窗口未过：沿用当前 until（不续期）', () => {
  const current = { mode: 'manual', manual_until: T0 + MANUAL_WINDOW_MS, manual_at: T0, manual_reason: '卖家在闲鱼发过消息' }
  const c = nextControl({ now: T0 + 5 * 60 * 1000, current })
  assert.equal(c.mode, 'manual')
  assert.equal(c.manualUntil, current.manual_until)
  assert.equal(c.manualAt, T0)
})

test('卖家没说话且窗口已过：回到 auto，且清空 until', () => {
  const current = { mode: 'manual', manual_until: T0 }
  const c = nextControl({ now: T0 + 1, current })
  assert.equal(c.mode, 'auto')
  assert.equal(c.manualUntil, 0)
})

test('released:true 立刻回到 auto（即使窗口内、即使卖家同时说话）', () => {
  const current = { mode: 'manual', manual_until: T0 + MANUAL_WINDOW_MS }
  const c = nextControl({ now: T0 + 1, current, released: true })
  assert.equal(c.mode, 'auto')
  assert.equal(c.manualUntil, 0)
  assert.equal(c.released, true)

  const both = nextControl({ now: T0, ownerSpoke: true, released: true })
  assert.equal(both.mode, 'auto')
})

test('自定义 windowMs 生效', () => {
  const c = nextControl({ now: T0, ownerSpoke: true, windowMs: 5000 })
  assert.equal(c.manualUntil, T0 + 5000)
  assert.equal(manualGate(asRow(c), T0 + 4999).blocked, true)
  assert.equal(manualGate(asRow(c), T0 + 5000).blocked, false)
})

test('null / 非 manual 的 control 一律放行', () => {
  for (const control of [null, undefined, {}, { mode: 'auto' }, { mode: 'auto', manual_until: T0 + MANUAL_WINDOW_MS }]) {
    assert.deepEqual(manualGate(control, T0), { blocked: false, reason: '' })
  }
})

test('manual_until 缺失时 manual 也不锁死（不崩、不 block）', () => {
  assert.equal(manualGate({ mode: 'manual' }, T0).blocked, false)
  assert.equal(manualGate({ mode: 'manual', manual_until: 0 }, T0).blocked, false)
})

test('manualSuffix：窗口内含「人工」，窗口外空串', () => {
  const c = nextControl({ now: T0, ownerSpoke: true })
  const inside = manualSuffix(asRow(c), T0 + 1000)
  assert.ok(inside.includes('人工'), inside)

  assert.equal(manualSuffix(asRow(c), T0 + MANUAL_WINDOW_MS), '')
  assert.equal(manualSuffix(null, T0), '')
})

// nextControl 产出 camelCase、库里是 snake_case，gate 必须两种都认，
// 否则「卖家接管了 AI 还在抢话」。
test('nextControl 的输出可以直接喂 manualGate（camelCase 与 snake_case 都认）', () => {
  const c = nextControl({ now: T0, ownerSpoke: true })
  assert.equal(c.manualUntil, T0 + MANUAL_WINDOW_MS)
  // camelCase 直连：必须锁住
  assert.equal(manualGate(c, T0 + 1000).blocked, true)
  // 数据库行（snake_case）：同样必须锁住
  assert.equal(manualGate({ mode: 'manual', manual_until: c.manualUntil }, T0 + 1000).blocked, true)
  assert.ok(manualSuffix(c, T0 + 1000).includes('人工'))
  // 窗口过了都放行
  assert.equal(manualGate(c, T0 + MANUAL_WINDOW_MS + 1).blocked, false)
})
