// 顶栏的下拉菜单不许被裁（用户第 3 条：「检测到两个微信号，为什么左侧面板中只有一个」）。
//
// ## 根因
//
// `.wl-bar` 上有 `overflow: hidden`（为了让 11 项导航挤在一行时不撑破顶栏）。
// 但账号下拉是**绝对定位**在 `.wl-bar` 里面的——于是被裁到只剩顶栏那 44px 高，
// 第二个账号正好落在外面，看不见。
//
// 用户的观察完全正确：数据里确实有两个号（`accounts` 返回 2 条），是样式把它们裁掉了。
//
// ## 这条测试钉住什么
//
//   1. `.wl-bar` 不能是 `overflow: hidden`（否则任何下拉/浮层都会被裁）；
//   2. "不许溢出"的约束要落在 `.wl-bar-center`（真正会溢出的那一块）上；
//   3. 账号按钮是两行内容，必须**显式裁剪**（否则会压住旁边的状态灯——用户同一句里报的另一半）。
//
// 跑法：node --test test/live/account-menu-layout.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const css = readFileSync(`${ROOT}src/live/styles.css`, 'utf8')

/** 取某条规则块的**最后一次**定义（样式表是"底座 + 外观层"两层叠的，后面的覆盖前面）。 */
function lastRule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matches = [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g'))]
  assert.ok(matches.length > 0, `样式表里没有 ${selector}`)
  return matches[matches.length - 1][1]
}

test('顶栏不能裁掉下拉菜单', () => {
  const bar = lastRule('.wl-bar')
  // `.wl-bar` 那一条可能是合并选择器（`.wl-bar` 单独一条就够）
  assert.doesNotMatch(bar, /overflow\s*:\s*hidden/,
    '.wl-bar 不能 overflow:hidden——账号下拉是绝对定位在里面的，会被裁到只剩顶栏高度，'
    + '第二个账号就看不见了（用户第 3 条的原话是"为什么只有一个微信号"）')
})

test('"不许溢出"的约束落在中间导航上（那才是真会溢出的一块）', () => {
  const center = lastRule('.wl-bar-center')
  assert.match(center, /overflow\s*:\s*hidden/,
    '.wl-bar-center 要自己收（11 项导航太宽时不能撑破顶栏）')
})

test('账号按钮是两行内容，必须显式裁剪（不许压住状态灯）', () => {
  const button = lastRule('.wl-account-button')
  assert.match(button, /overflow\s*:\s*hidden/,
    '账号按钮里是昵称 + wxid 两行，不裁剪就会溢出压住旁边的登录状态')
  // 高度不能写死：两行的实际高度由行高决定，写死会溢出。
  // 只查**最后一条**定义——旧定义里的 `height: 34px` 已经被后面这条覆盖了。
  assert.doesNotMatch(button, /(^|;)\s*height\s*:\s*\d+px/,
    '账号按钮别再写死固定高度——两行放不进去（用 min-height / max-height）')
  const text = lastRule('.wl-account-text')
  assert.match(text, /overflow\s*:\s*hidden/, '账号文字区也要收')
})

test('wxid 与昵称一行一个、超出省略', () => {
  for (const selector of ['.wl-account-name', '.wl-account-id']) {
    const rule = lastRule(selector)
    assert.match(rule, /text-overflow\s*:\s*ellipsis/, `${selector} 超长时要省略号`)
    assert.match(rule, /white-space\s*:\s*nowrap/, `${selector} 不许换行（换行就压到别人身上）`)
  }
})

test('下拉要盖在内容区之上', () => {
  const pop = lastRule('.wl-account-pop')
  assert.match(pop, /z-index\s*:\s*\d+/, '下拉必须有 z-index，否则会被页面里的 sticky 头盖住')
  const zIndex = Number(/z-index\s*:\s*(\d+)/.exec(pop)[1])
  assert.ok(zIndex >= 100, `下拉的 z-index 要够高（现在是 ${zIndex}，页面里的 sticky 头通常是 1~20）`)
})