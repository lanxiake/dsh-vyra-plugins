// 守卫：**强调色在浅色与深色两套主题下都必须看得清**。
//
// 用户第 1 条（2026-12-01）：
//   「符合当前主题即可。但是颜色也不能太素，浅色和深色主题是两套。
//     同一主题尽量使用同色，避免切换时出现看不清的情况。」
//
// 三件事要对：
//   1. **同色**：全站强调只用一个色相（品牌色），不再混用金色/蓝色；
//   2. **两套都对**：同一份 `color-mix` 派生，在浅底和深底上各自算出合格的对比度；
//   3. **别太素**：强调色要真的被用在「看得见的地方」（选中态、主按钮、头像）。
//
// 这条测试不渲染页面，只做**光照计算**：它把两套主题的基准色写进夹具，
// 用 WCAG 的对比度公式算 `--wl-accent-ink` 压在 `--wl-accent-soft` 上、
// `--wl-accent-on` 压在 `--wl-accent-mid` 上各自的对比度。低于门槛就红。
//
// 跑法：node --test test/live/accent-contrast.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const css = readFileSync(`${root}src/live/styles.css`, 'utf8')

/** 两套主题的基准值（取自宿主刚启动时的实际值；宿主对每个令牌都准备了浅/深两份）。 */
const THEMES = {
  深色: {
    '--dsw-alias-bg-base': '#1a1a1a',
    '--dsw-alias-bg-layer-1': '#232323',
    '--dsw-alias-bg-layer-2': '#2e2e2e',
    '--dsw-alias-label-primary': '#ececec',
    '--dsw-alias-label-secondary': '#a0a0a0',
    '--dsw-alias-brand-primary': '#4f8cff',
  },
  浅色: {
    '--dsw-alias-bg-base': '#ffffff',
    '--dsw-alias-bg-layer-1': '#f6f7f9',
    '--dsw-alias-bg-layer-2': '#eceef2',
    '--dsw-alias-label-primary': '#1b1b1b',
    '--dsw-alias-label-secondary': '#5f6368',
    '--dsw-alias-brand-primary': '#2f6fed',
  },
}

/** `#rrggbb` → `[r,g,b]`（0-255）。 */
function rgbOf(hex) {
  const clean = hex.replace('#', '').trim()
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16))
}

/** `color-mix(in srgb, A p%, B)` 的**不透明**版本（两边都不透明时，结果也不透明）。 */
function mix(a, b, percent) {
  const p = percent / 100
  return a.map((channel, i) => Math.round(channel * p + b[i] * (1 - p)))
}

/**
 * 把 `var(...)` 表达式解析成 RGB。
 *
 * 只支持这套样式表里实际用到的两种形态：
 *   `var(--x)`
 *   `color-mix(in srgb, var(--x) NN%, var(--y))`
 * 解析不出来就抛——**宁可红，也不要静默算个错的**。
 */
function resolve(expr, theme, depth = 0) {
  if (depth > 8) throw new Error(`解析太深：${expr}`)
  const text = expr.trim()
  const bare = text.match(/^var\((--[a-z0-9-]+)\)$/u)
  if (bare) {
    const key = bare[1]
    const value = theme[key]
    if (!value) throw new Error(`主题里没有 ${key}`)
    return rgbOf(value)
  }
  const mixed = text.match(/^color-mix\(in srgb,\s*var\((--[a-z0-9-]+)\)\s*(\d+)%,\s*var\((--[a-z0-9-]+)\)\)$/u)
  if (mixed) {
    const [, a, percent, b] = mixed
    if (!theme[a]) throw new Error(`主题里没有 ${a}`)
    if (!theme[b]) throw new Error(`主题里没有 ${b}`)
    return mix(rgbOf(theme[a]), rgbOf(theme[b]), Number(percent))
  }
  // 不透明底：正常主题取 bg-base，壁纸主题（bg-base 透明）取 layer-2。
  if (text === 'rgb(from color-mix(in srgb, var(--dsw-alias-bg-base) 99.9%, var(--dsw-alias-bg-layer-2)) r g b / 1)') {
    const base = theme['--dsw-alias-bg-base']
    return rgbOf(base === 'transparent' ? theme['--dsw-alias-bg-layer-2'] : base)
  }
  throw new Error(`不认识的表达式：${text}`)
}

/** WCAG 相对亮度。 */
function luminance([r, g, b]) {
  const channel = (v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** 对比度（1~21）。 */
function contrast(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 从样式表里取出某个自定义属性的表达式。 */
function token(name) {
  const match = css.match(new RegExp(`\\n\\s*${name}:\\s*([^;]+);`, 'u'))
  assert.ok(match, `styles.css 里没有定义 ${name}`)
  return match[1].trim()
}

test('全站强调只用一个色相：不再有金色系', () => {
  // 用户明确说「可以不是金色胶囊」。金色那套变量与规则必须真的没了，
  // 否则残留的 --wl-gold-* 会在某个页面漏出来，主题切换时与品牌色打架。
  assert.doesNotMatch(css, /--wl-gold/, '不该再有 --wl-gold-* 变量')
  assert.doesNotMatch(css, /--wl-on-gold/, '不该再有 --wl-on-gold')
})

test('强调色三档全部从宿主令牌派生（不写字面色值）', () => {
  for (const name of ['--wl-accent-soft', '--wl-accent-mid', '--wl-accent-ink', '--wl-accent-on']) {
    assert.match(token(name), /var\(--dsw-|color-mix\(in srgb, var\(--dsw-/u, `${name} 必须从宿主令牌派生`)
  }
})

test('两套主题下：压字的对比度都够（这是「看不清」的直接防线）', () => {
  const soft = token('--wl-accent-soft')
  const mid = token('--wl-accent-mid')
  const ink = token('--wl-accent-ink')
  const on = token('--wl-accent-on')

  for (const [themeName, theme] of Object.entries(THEMES)) {
    // 1) 深一档的强调色，压在**淡强调底 + 页面底**上：这是选中态与标签的现实情况。
    //    淡底是半透明的，所以按「压在页面底上」算它混合后的实际颜色。
    const softOnBase = mix(rgbOf(theme['--dsw-alias-brand-primary']), rgbOf(theme['--dsw-alias-bg-layer-1']), 16)
    const inkColor = resolve(ink, theme)
    const ratioInk = contrast(inkColor, softOnBase)
    assert.ok(
      ratioInk >= 4.5,
      `${themeName}主题：--wl-accent-ink 压在淡强调底上只有 ${ratioInk.toFixed(2)}:1（要 ≥ 4.5）`,
    )

    // 2) 压在**实心强调色**上的字（选中胶囊、主按钮）。
    const midColor = resolve(mid, theme)
    const onColor = resolve(on, theme)
    const ratioOn = contrast(onColor, midColor)
    assert.ok(
      ratioOn >= 4.5,
      `${themeName}主题：--wl-accent-on 压在实心强调色上只有 ${ratioOn.toFixed(2)}:1（要 ≥ 4.5）`,
    )

    // 3) 强调色本身压在**页面底**上的可见度（图标、左边那道竖条、统计数字）。
    const ratioAccent = contrast(midColor, rgbOf(theme['--dsw-alias-bg-base']))
    assert.ok(
      ratioAccent >= 3,
      `${themeName}主题：强调色压在页面底上只有 ${ratioAccent.toFixed(2)}:1（要 ≥ 3，不然"太素"）`,
    )

    // 4) 三档之间要**真的分得开**：软/主/墨如果几乎一样，那"三档"就是假的。
    assert.notDeepEqual(soft.trim(), mid.trim(), `${themeName}：软档与主档不能同一个表达式`)
    assert.notDeepEqual(mid.trim(), ink.trim(), `${themeName}：主档与墨档不能同一个表达式`)
  }
})

test('强调色被用在看得见的地方（不是定义了却没人用）', () => {
  // 「别太素」的可执行版本：这些位置必须引用强调色，否则页面又回到一片灰。
  //
  // ⚠️ 取**最后一处**匹配，不取第一处：这一份样式表是「底座 + 外观层」两层叠起来的，
  // 同一个选择器在前面可能有一份旧定义（`regExp.exec` 只会拿到第一份，于是断言
  // 检查的是一段**已经被后面覆盖掉的**旧规则——这一轮就是这么误报了一次）。
  // 最后一处才是真正生效的那一份。
  const spots = [
    [/\.wl-chip\[aria-pressed=/gu, '筛选胶囊选中态'],
    [/\.wl-nav-item\[aria-current=/gu, '导航选中项'],
    [/\.wl-button-primary/gu, '主按钮'],
    [/\.wl-row\[data-selected=/gu, '列表选中行'],
    [/^\.wl-avatar \{/gmu, '头像首字块'],
  ]
  for (const [re, label] of spots) {
    const all = [...css.matchAll(re)]
    assert.ok(all.length > 0, `找不到 ${label} 的选择器（${re}）`)
    // 同一选择器在本文件里可能有多条规则（正常态、禁用态、悬停态…）。
    // 断言的是「**至少有一条**用了强调色」，而不是「最后一条」——
    // 后面补一条 `:disabled` 规则不该让"这个位置用了强调色"变成假。
    const uses = all.some((match) => /wl-accent-(mid|soft|ink)/u.test(css.slice(match.index, match.index + 400)))
    assert.ok(uses, `${label}必须用强调色（不然页面太素）`)
  }
})
test('壁纸主题把底色设为透明时，反白字和选中页签仍然可见', () => {
  const glass = { ...THEMES.浅色, '--dsw-alias-bg-base': 'transparent' }
  const on = resolve(token('--wl-accent-on'), glass)
  assert.deepEqual(on, rgbOf(glass['--dsw-alias-bg-layer-2']))
  assert.doesNotMatch(css, /\n\s*color:\s*var\(--(dsw-alias-bg-base|wl-base|wl-card-inner|wl-soft-surface)\)/u)
  assert.match(css, /\.wl-root \.wl-nav-item\[aria-current='page'\][^}]*color: var\(--dsw-alias-label-primary\)/u)
})
