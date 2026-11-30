import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * 转场策略的测试。
 *
 * `moveTo` 本身在 scene.js 里（依赖 three），但**决策部分**可以抽出来测：
 * 距离 → 用走过去还是淡入淡出。
 *
 * 这里直接测 scene.js 里那段判断的等价逻辑，
 * 保证「3 米」这个临界点的行为不会悄悄变。
 */

const FADE_DISTANCE = 3

/** 和 scene.js 里 moveTo 相同的决策逻辑。 */
function pickMode(from, to, opts = {}) {
  const dist = Math.hypot(to.x - from.x, to.z - from.z)
  if (dist < 0.2) return 'none'
  const wantFade = opts.fade === true || dist >= FADE_DISTANCE
  return wantFade ? 'fade' : 'walk'
}

const at = (x, z) => ({ x, z })
const ORIGIN = at(0, 2.04)

/* ---------------------------------------------------------- 决策 */

test('太近不动', () => {
  assert.equal(pickMode(ORIGIN, at(0, 2.1)), 'none')
  assert.equal(pickMode(ORIGIN, at(0, 2.04)), 'none')
})

test('近距离走过去', () => {
  assert.equal(pickMode(ORIGIN, at(0, 0)), 'walk')     // 2.04 米
  assert.equal(pickMode(ORIGIN, at(2, 2.04)), 'walk')  // 2 米
})

test('远距离淡入淡出', () => {
  assert.equal(pickMode(ORIGIN, at(-4, 1.4)), 'fade')  // 4 米
  assert.equal(pickMode(ORIGIN, at(0, -3)), 'fade')    // 5 米
})

test('★ 临界点 3 米', () => {
  // 刚好 3 米 → 淡入淡出（>= 判定）
  assert.equal(pickMode(ORIGIN, at(3, 2.04)), 'fade')
  // 略小于 3 米 → 走过去
  assert.equal(pickMode(ORIGIN, at(2.99, 2.04)), 'walk')
})

test('enter: fade 可以强制淡入淡出（近距离也淡）', () => {
  assert.equal(pickMode(ORIGIN, at(1, 2.04), { fade: true }), 'fade')
})

test('enter: fade 不影响「太近不动」', () => {
  assert.equal(pickMode(ORIGIN, at(0, 2.05), { fade: true }), 'none')
})

/* ---------------------------------------------------------- 活动表里的实际站位 */

test('活动表里最远的两点会走淡入淡出', () => {
  // 工作区 (0,-2.4) ↔ 休息区 (-3.4, 1.4)
  const mode = pickMode(at(0, -2.4), at(-3.4, 1.4))
  assert.equal(mode, 'fade', '跨区应该淡入淡出，不要横穿屏幕')
})

test('同一个区内的两个位置会走过去', () => {
  // 休息区内的两个位置
  const mode = pickMode(at(-3.4, 1.4), at(-3.4, 1.2))
  assert.equal(mode, 'none', '几乎重合，不该动')

  const mode2 = pickMode(at(-3.4, 1.4), at(-2.4, 1.4))
  assert.equal(mode2, 'walk', '1 米，走过去')
})