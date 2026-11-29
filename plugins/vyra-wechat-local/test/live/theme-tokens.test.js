// 样式里用到的 `--dsw-*` token 必须真实存在。
//
// ## 为什么要有这一条
//
// 宿主只暴露 14 个主题 token（`Theme.listTokens` 的清单，见下面的 THEME_TOKENS）。
// 我们自己在 `src/live/styles.css` 里写过 `--dsw-alias-label-tertiary`、
// `--dsw-alias-border-selected`、`--dsw-radius-md` 这些**并不存在**的名字——
// 浏览器遇到 `var(不存在的变量)` 会把整条声明丢掉，于是：
//
//   文字色失效 → 字和背景同色，看起来「白屏」；
//   圆角失效   → 一片直角色块；
//   选中底色失效 → 看不出选了哪个。
//
// 真机上的「点进去白屏 / 样式完全不对」就是这么来的，而当时的冒烟只查
// 「类名有没有对应规则」，从不查 **token 是否存在**，所以 776 条全绿。
//
// 这条测试把那个盲区封住：以后写错 token 名，`npm test` 直接红。
//
// 跑法：node --test test/live/theme-tokens.test.js

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel) => readFileSync(`${root}${rel}`, 'utf8')

/**
 * 宿主 `Theme.listTokens` 给出的全部 token。
 *
 * 抄自运行时清单（`cordis_inspect Theme.listTokens`），不是猜的。
 * 宿主升级时这里要跟着更新：漏掉一个会让合法用法误报，多写一个会让坏用法漏网。
 */
const THEME_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-specific-sidebar-fill',
])

/**
 * 去掉注释再查。
 *
 * 注释里会**举例**写 token（`fill: var(--dsw-alias-…)`），那是给人看的说明文字，
 * 不是真声明；不剥掉就会把说明文字当成坏用法报出来。
 */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 本插件自己声明并赋值的局部变量（`--wl-*`），它们的值是字面量，不需要宿主提供。 */
function localVars(css) {
  const out = new Set()
  for (const m of css.matchAll(/(--wl-[a-z0-9-]+)\s*:/gi)) out.add(m[1])
  return out
}

test('src/live/styles.css 里用到的 --dsw-* token 全部真实存在', () => {
  const css = stripComments(read('src/live/styles.css'))
  const local = localVars(css)

  const bad = new Map()
  for (const m of css.matchAll(/var\(\s*(--dsw-[a-z0-9-]*)/gi)) {
    const name = m[1]
    if (local.has(name)) continue
    if (THEME_TOKENS.has(name)) continue
    bad.set(name, (bad.get(name) ?? 0) + 1)
  }

  const detail = [...bad.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `  ${name} x ${count}`)
    .join('\n')

  assert.equal(
    bad.size,
    0,
    `这些 token 宿主并没有提供（浏览器会丢掉整条声明，表现为白屏 / 文字看不见）：\n${detail}\n`
    + `可用的只有：\n${[...THEME_TOKENS].map((t) => `  ${t}`).join('\n')}`,
  )
})

test('没有写残的 var(--dsw-...) 名字', () => {
  const css = stripComments(read('src/live/styles.css'))
  // 形如 `var(--dsw-alias-)`：拼名字时漏了后半截。
  assert.doesNotMatch(css, /var\(\s*--dsw-[a-z-]*-\s*[,)]/u, '有 token 名字没写完')
})

test('没有 `var(字面值)` 这种无效写法', () => {
  // `var()` 里必须是**变量名**。写成 `var(8px)` / `var(0 8px 24px rgb(…))`，
  // 浏览器会把整条声明丢掉（圆角全变直角、阴影全没有），语法上却看不出来。
  //
  // 来历：把不存在的 `--dsw-radius-*` 换成字面值时，替换发生在 `var(...)` **内部**，
  // 一共留下 120 处。这条钉子让同类事故不会再悄悄发生。
  const css = stripComments(read('src/live/styles.css'))
  const offenders = []
  for (const m of css.matchAll(/var\(\s*(?!-)/gu)) {
    const around = css.slice(Math.max(0, m.index - 50), m.index + 50).replace(/\s+/gu, ' ')
    offenders.push(around)
  }
  assert.deepEqual(
    offenders,
    [],
    `这些 var() 里不是变量名（整条声明会失效）：\n${offenders.slice(0, 12).join('\n')}`,
  )
})

test('CSS 花括号配平', () => {
  const css = stripComments(read('src/live/styles.css'))
  let depth = 0
  for (const ch of css) {
    if (ch === '{') depth += 1
    else if (ch === '}') depth -= 1
    if (depth < 0) break
  }
  assert.equal(depth, 0, '花括号没有配平（多半是替换脚本吃掉了半个块）')
})

test('每一处 var(--wl-*) 都有对应声明', () => {
  const css = stripComments(read('src/live/styles.css'))
  const declared = localVars(css)
  const missing = new Set()
  for (const m of css.matchAll(/var\(\s*(--wl-[a-z0-9-]+)/gi)) {
    const name = m[1]
    if (!declared.has(name)) missing.add(name)
  }
  assert.equal(
    missing.size,
    0,
    `这些局部变量没有声明：${[...missing].join(', ')}（styles.css 的 :root 那边要给个值）`,
  )
})

test('源码里也只用合法的 --dsw-* token（页面可能写内联样式）', () => {
  const files = [
    'src/live/shell/app.js',
    'src/live/shell/nav.js',
    'src/live/components/avatar.js',
  ]
  const bad = []
  for (const file of files) {
    let text
    try {
      text = stripComments(read(file))
    } catch {
      continue
    }
    for (const m of text.matchAll(/var\(\s*(--dsw-[a-z0-9-]+)/gi)) {
      if (!THEME_TOKENS.has(m[1])) bad.push(`${file}: ${m[1]}`)
    }
  }
  assert.deepEqual(bad, [], `源码里有不存在的 token：\n${bad.join('\n')}`)
})