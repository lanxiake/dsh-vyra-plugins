// 用 WeFlow 的**真实色板**校验我们派生出来的四档灰是否真的分得开。
//
// ## 为什么需要这个
//
// 用户：「样式还是有差距，长得不一样」。
//
// 查下来根因很具体：我一直用 `color-mix(..., 4%)` / `8%` 这种**很小的混合比例**
// 去造层次，结果四档灰在深色主题里几乎融成一片——看起来"没有层次"，
// 与 WeFlow 那种一眼能分出来的四档完全不同。
//
// WeFlow 的真实四档（CDP 从它自己的 CSS 变量里读出来的）：
//
//     --bg-sidebar       #171717   最暗：侧栏
//     --bg-primary       #212121   主底
//     --card-bg          #2f2f2f   卡片
//     --card-inner-bg    #353535   卡片内
//     --bg-hover         #383838   悬停
//
// 这个脚本把「WeFlow 相邻两档的相对亮度比」算出来当**目标**，
// 再算我们的派生规则在深/浅两套主题下得到的比值，看是否接近。
//
// 跑法：node scripts/check-layering.mjs
const WEFLOW = {
  侧栏: [0x17, 0x17, 0x17],
  主底: [0x21, 0x21, 0x21],
  卡片: [0x2f, 0x2f, 0x2f],
  卡片内: [0x35, 0x35, 0x35],
  悬停: [0x38, 0x38, 0x38],
}

/** WCAG 相对亮度。 */
function luminance([r, g, b]) {
  const ch = (v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
}

/** 两个色之间的亮度比（≥1）。 */
function ratio(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** `color-mix(in srgb, A p%, B)`（不透明版本）。 */
function mix(a, b, percent) {
  const p = percent / 100
  return a.map((channel, i) => Math.round(channel * p + b[i] * (1 - p)))
}

const hexOf = ([r, g, b]) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')

console.log('=== WeFlow 的四档（真实值）===')
const pairs = [
  ['主底 → 卡片', '主底', '卡片'],
  ['卡片 → 卡片内', '卡片', '卡片内'],
  ['主底 → 悬停', '主底', '悬停'],
  ['侧栏 → 主底', '侧栏', '主底'],
]
const targets = {}
for (const [label, a, b] of pairs) {
  const r = ratio(WEFLOW[a], WEFLOW[b])
  targets[label] = r
  console.log(`  ${label.padEnd(16)} ${hexOf(WEFLOW[a])} → ${hexOf(WEFLOW[b])}   亮度比 ${r.toFixed(3)}`)
}

console.log('\n=== 我们的派生（用宿主令牌混出来的）===')
// 深色主题的基准（宿主实际值）。
const DARK = {
  bgBase: [0x1a, 0x1a, 0x1a],
  layer1: [0x23, 0x23, 0x23],
  layer2: [0x2e, 0x2e, 0x2e],
  labelPrimary: [0xec, 0xec, 0xec],
}
// 浅色主题的基准。
const LIGHT = {
  bgBase: [0xff, 0xff, 0xff],
  layer1: [0xf6, 0xf7, 0xf9],
  layer2: [0xec, 0xee, 0xf2],
  labelPrimary: [0x1b, 0x1b, 0x1b],
}

let bad = 0
for (const [themeName, t] of [['深色', DARK], ['浅色', LIGHT]]) {
  console.log(`\n【${themeName}主题】`)
  // 与 styles.css 里的派生规则**逐字对应**：
  //   --wl-bg-sunken   label-primary 12% 混 bg-base
  //   --wl-card        label-primary  6% 混 bg-base
  //   --wl-card-inner  label-primary 10% 混 bg-base
  //   --wl-hover       label-primary 14%（半透明，近似按叠在 bg-base 上算）
  const sunken = mix(t.labelPrimary, t.bgBase, 12)
  const card = mix(t.labelPrimary, t.bgBase, 6)
  const cardInner = mix(t.labelPrimary, t.bgBase, 10)
  const hover = mix(t.labelPrimary, t.bgBase, 14)
  const cases = [
    ['主底 → 卡片', t.bgBase, card],
    ['卡片 → 卡片内', card, cardInner],
    ['主底 → 下沉', t.bgBase, sunken],
    ['主底 → 悬停', t.bgBase, hover],
  ]
  for (const [label, a, b] of cases) {
    const r = ratio(a, b)
    // 目标：相邻档至少要能看出差别。WeFlow 最弱的一对是 卡片→卡片内 ≈1.09，
    // 我们要求 ≥1.08 —— 低于这个数在屏幕上几乎不可分辨。
    const ok = r >= 1.08
    if (!ok) bad += 1
    console.log(`  ${label.padEnd(14)} ${hexOf(a)} → ${hexOf(b)}   亮度比 ${r.toFixed(3)}  ${ok ? 'OK' : '**太接近**'}`)
  }
}

console.log('\n=== 结论 ===')
console.log(`WeFlow 相邻档的亮度比在 ${Math.min(...Object.values(targets)).toFixed(2)} ~ ${Math.max(...Object.values(targets)).toFixed(2)} 之间`)
if (bad > 0) {
  console.log(`✗ 有 ${bad} 处层次差小于 1.08，屏幕上会糊成一片`)
  process.exitCode = 1
} else {
  console.log('✓ 两套主题下每一对相邻层的亮度比都 ≥ 1.08，层次分得开')
}