// 钉死「柔和界面风」的几个硬约束。
//
// ## 为什么要有这条
//
// 用户给了一份完整的风格规格（大圆角、彩色柔光阴影、低饱和、浮起交互）。
// 这种"设计规范"最容易在后续改动里慢慢漏气：谁加一个 `border: 1px solid`、
// 谁写一个硬阴影、谁把圆角改回 6px，界面上看不出来哪里错了，
// 但整体气质就散了。
//
// 这条测试把规格里**最有辨识度的几条**变成断言：
//   1. 卡片圆角 24px、按钮/输入 16px（不许出现更小的直角感 */
//   2. 阴影必须带模糊（≥ 24px）且**不许纯黑**——
//      规格原话：「不要用无模糊的硬阴影」
//   3. 卡片不许用 1px 实色描边切分——规格原话：「不要用 1px 实色描边切分区块」
//   4. 动效时长 300ms / 500ms，不许出现 0ms（那等于没有柔和）
//   5. 尊重减少动态效果（`prefers-reduced-motion`）
//
// 跑法：node --test test/live/soft-ui.test.js
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const CSS = readFileSync(new URL('../../src/live/styles.css', import.meta.url), 'utf8')

/** 取出「柔和界面风」那一节（从标记到文件末尾）。 */
const SOFT_START = CSS.indexOf('柔和界面风（Soft UI）')
assert.notEqual(SOFT_START, -1, '找不到柔和界面风那一节')
const SOFT = CSS.slice(SOFT_START)

test('圆角：卡片 24px、按钮与输入 16px', () => {
  assert.match(SOFT, /--wl-soft-radius-sm:\s*16px/, '按钮/输入圆角应是 16px')
  assert.match(SOFT, /--wl-soft-radius-card:\s*24px/, '卡片圆角应是 24px')
  assert.match(SOFT, /--wl-soft-radius-pill:\s*999px/, '图标应是圆形')
})

test('阴影带模糊且不纯黑', () => {
  // 规格里所有阴影都必须有第三段（模糊半径）。形如 `0 12px 32px <color>`。
  //
  // ⚠️ 只看**颜色之前**那一段：颜色是 `color-mix(in srgb, … 18%, transparent)`，
  // 里面的百分比数字会让「取三个 px」的匹配错位。所以先按 `color-mix` 切开。
  const shadows = [...SOFT.matchAll(/--wl-soft-shadow-([a-z-]+):\s*([^;]+);/g)]
    .map((m) => ({ name: m[1], value: m[2].trim() }))
  assert.ok(shadows.length >= 4, `阴影变量太少：${shadows.length}`)

  for (const { name, value } of shadows) {
    // 内凹阴影是另一种语法（inset 0 4px 10px），模糊段仍然在，同样检查。
    //
    // ⚠️ 第一个值常常是裸 `0`（没有 px）——`0 12px 32px`。所以首段要允许无单位。
    const geometry = value.split('color-mix')[0].trim()
    const dims = geometry.match(/(-?\d+(?:\.\d+)?)(?:px)?\s+(-?\d+(?:\.\d+)?)px\s+(\d+)px/u)
    assert.ok(dims, `阴影 --wl-soft-shadow-${name} 缺少「x y blur」三段式：${value}`)
    const blur = Number(dims[3])
    assert.ok(blur >= 10, `阴影模糊太小（规格：不要硬阴影），实际 ${blur}px：${value}`)
  }

  // 卡片级阴影的模糊要 ≥ 24px（规格原话："模糊 24px 以上"）
  //
  // ⚠️ 要取**第三个**数字（x y blur）。直接 `match(/(\d+)px/)[1]` 拿到的是
  // y 偏移（12px），会误判成"不够 24"。
  const cardShadow = shadows.find((s) => s.name === 'card')
  assert.ok(cardShadow, '缺少卡片阴影')
  const cardGeom = cardShadow.value.split('color-mix')[0].trim()
  const cardDims = cardGeom.match(/(-?\d+(?:\.\d+)?)(?:px)?\s+(-?\d+(?:\.\d+)?)px\s+(\d+)px/u)
  assert.ok(cardDims, `卡片阴影解析失败：${cardGeom}`)
  const cardBlur = Number(cardDims[3])
  assert.ok(cardBlur >= 24, `卡片阴影模糊应 ≥ 24px，实际 ${cardBlur}px`)

  // 不许纯黑（black 字面量）
  assert.doesNotMatch(SOFT, /shadow[^;]*\bblack\b/u, '阴影不许用 black')
})

test('卡片不用 1px 实色描边切分', () => {
  // 柔和风的卡片规则块里不该出现 `border: 1px solid`
  const cardRule = SOFT.match(/\.wl-analytics-block,\s*\n\.wl-foot-block[^{]*\{[^}]*\}/u)
  assert.ok(cardRule, '找不到卡片规则块')
  assert.doesNotMatch(cardRule[0], /border:\s*1px\s+solid/u, '卡片不该有 1px 实色描边')
  assert.match(cardRule[0], /border:\s*0/u, '卡片应是 border: 0')
})

test('动效 300ms / 500ms，不出现 0', () => {
  assert.match(SOFT, /--wl-soft-dur:\s*300ms/u, '元素动效应是 300ms')
  assert.match(SOFT, /--wl-soft-dur-slow:\s*500ms/u, '卡片动效应是 500ms')
  assert.doesNotMatch(SOFT, /--wl-soft-dur[a-z-]*:\s*0ms/u, '动效不该是 0ms')
})

test('尊重减少动态效果', () => {
  assert.match(SOFT, /@media \(prefers-reduced-motion: reduce\)/u, '要处理 prefers-reduced-motion')
})

test('浮起交互：hover 位移、active 回落', () => {
  assert.match(SOFT, /transform:\s*translateY\(-\d+px\)/u, 'hover 应上移')
  assert.match(SOFT, /transform:\s*translateY\(0\)\s*scale\(0\.9\d\)/u, '按下应回落并缩放')
})

test('颜色全部从主题令牌派生（不写死色值）', () => {
  // 这一节里不许出现十六进制色值
  assert.doesNotMatch(SOFT, /#[0-9a-fA-F]{3,8}\b/u, '柔和风这节不许写死色值')
  // 六个角色色都要有
  for (const name of ['primary', 'canvas', 'surface', 'blossom', 'mint', 'amber']) {
    assert.match(SOFT, new RegExp(`--wl-soft-${name}:`), `缺少角色色 --wl-soft-${name}`)
  }
})