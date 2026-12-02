// 面板**版式**的回归：顶栏 6 项 + 底栏 5 项 + 左上角「收起 DSH 左侧菜单」。
//
// ## 为什么这条测试值得存在
//
// 这一版版式被做错过一次：11 项被排成左侧竖栏（WeFlow 的版式），用户要的是
// 「顶栏 6 项、底栏 5 项、内容区占满中间」。这种错**不会**让任何页面报错——每一页照样画得
// 出来，只是外壳不对。所以必须在外壳本身上钉四条：
//
//   1. 结构：`.wl-root` 下依次是顶栏 / `.wl-content` / 底栏，**没有** `aside.wl-sidebar`；
//   2. 分栏：顶栏那一份 `tablist` 恰好是 `zone === 'top'` 的 6 项、底栏是 `bottom` 的 5 项，
//      顺序与 `lib/live/pages.js` 的 `order` 一致；
//   3. 右上角「账号▾」「⚙」还在；底栏右侧状态灯还在；
//   4. 「收起 DSH 左侧菜单」：宿主给了 `layout.toggleSidebar` 时点一下**真的调到它**；
//      没给时按钮 `disabled` 且 `title` 说明原因（不假装点了）。
//
// 渲染外壳用桩 React + 桩 fetch（与 `render-harness.mjs` 同一套）。注意桩的 `useState` 不保存
// **挂载之后**写进状态的值，所以这里只验「外壳本身长什么样」，不验「点某一项之后切到哪一页」
// ——那条由 `client-check` / 各页冒烟与 `ui.set` 的用例钉着。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createRenderHarness, elements, textOf } from './render-harness.mjs'
import { applyPlugin, liveAppFrom } from './chat-page-loader.mjs'

/** 外壳里所有 `className` 含 `name` 的元素（外壳是**已求值**的树：组件都展开了）。 */
const byClass = (tree, name) => elements(tree, (node) => String(node.props?.className ?? '').split(/\s+/).includes(name))

const harness = createRenderHarness({ loader: { applyPlugin, liveAppFrom } })
await harness.load()
// 账号清单：顶栏的「账号▾」要读它（读不到时会画成「读不到账号」，那也是同一颗按钮）。
harness.answers['accounts'] = { accounts: [{ wxid: 'wxid_a', running: true }], active: 'wxid_a' }
harness.answers['ui.get'] = { page: 'profile' }

test.after(() => harness.dispose())

/** 画一遍外壳（页面本身只求值一层，够看外壳了）。 */
function shellOf() {
  harness.reset()
  harness.answers['accounts'] = { accounts: [{ wxid: 'wxid_a', running: true }], active: 'wxid_a' }
  harness.answers['ui.get'] = { page: 'profile' }
  return harness.panel()({}, {})
}

/** 面板里那一颗「收起 DSH 左侧菜单」。 */
const sidebarToggle = (tree) => elements(
  tree,
  (node) => node.type === 'button' && /DSH 左侧菜单/u.test(String(node.props?.['aria-label'] ?? '')),
)[0]

test('版式：顶栏 / 内容两块竖排，没有左侧竖栏，也没有底部横条', () => {
  const shell = shellOf()
  const root = byClass(shell, 'wl-root')[0]
  assert.ok(root, '要有一个 .wl-root')
  // 用户第 2 条：底部那 5 项并进顶栏、合成一行，于是"布局块"只剩两块。
  //
  // 第三块是 `MediaViewerHost`（用户第 5 条：面板内放大图片/视频）。
  // 它平时渲染 `null`、**不占布局**，所以这里按"有 class 的布局块"过滤，
  // 而不是要求 children 恰好两个——否则每加一个纯逻辑挂载点都要改这条测试。
  const layout = root.children
    .map((child) => String(child?.props?.className ?? ''))
    .filter((name) => name !== '')
  assert.deepEqual(
    layout.slice(0, 2),
    ['wl-bar wl-bar-top', 'wl-content'],
    '根节点下前两块必须依次是：顶栏、页面容器（底部不再有条）',
  )
  // 媒体查看器挂在根节点里（而不是宿主的 `shell.overlay`）——
  // 挂到 overlay 就成了整框浮层，会盖住左侧菜单栏。
  const viewerHost = root.children.find((child) => typeof child?.type === 'function')
  assert.ok(viewerHost, '根节点里要挂一个媒体查看器宿主（面板内放大用的）')
  assert.equal(root.children.length, 3, '根节点下三块：顶栏、内容、查看器宿主')
  assert.equal(byClass(shell, 'wl-bar-bottom').length, 0, '不许再有底部横条')
  // 用户要的版式里没有左侧竖向导航：`aside` 一个都不能有。
  assert.equal(elements(shell, (node) => node.type === 'aside').length, 0, '不许再有左侧竖栏')
  assert.equal(byClass(shell, 'wl-sidebar').length, 0, '不许再有 .wl-sidebar')
})

test('顶栏：左「收起 DSH 侧栏」、中 11 项（看微信 6 + 算数据 5，同一行）、右 账号▾ 与 ⚙', () => {
  const shell = shellOf()
  const top = byClass(shell, 'wl-bar-top')[0]
  assert.deepEqual(
    top.children.map((child) => String(child?.props?.className ?? '')),
    ['wl-bar-lead', 'wl-bar-center', 'wl-actions'],
    '顶栏从左到右：收起按钮 / 导航 / 账号与设置',
  )
  const toggle = sidebarToggle(byClass(shell, 'wl-bar-lead')[0])
  assert.ok(toggle, '左上角要有一颗按钮')
  assert.equal(toggle.props['aria-label'], '收起 DSH 左侧菜单', '按钮的名字说清它收起的是什么')

  // 两组导航都在**同一个顶栏**里，靠一道分隔线区分，不另起一行。
  const tablists = elements(top, (node) => node.props?.role === 'tablist')
  assert.equal(tablists.length, 2, '顶栏里有两组 tablist：看微信 / 算数据')
  for (const list of tablists) {
    assert.equal(list.props['aria-orientation'], 'horizontal', '两组都是横向导航')
  }
  assert.equal(byClass(top, 'wl-bar-split').length, 1, '两组之间有一道分隔线')

  // 2026-12-02：用户要求把「年度报告」「我的足迹」从导航里隐藏，所以是 **9 项**，
  // 不是 11 项。它们仍在 `PAGES` 里（标了 `hidden: true`），深链还能打开，
  // 只是不出现在顶栏——`NAV_PAGES` / `pagesOf()` 负责过滤。
  assert.deepEqual(
    byClass(top, 'wl-nav-item').map((node) => node.props['data-page']),
    ['chat', 'profile', 'ai', 'sns', 'contacts', 'resources', 'analytics', 'export', 'backup'],
    '顶栏一行 9 项（看微信 6 + 算数据 3）：年度报告与我的足迹已按用户要求隐藏',
  )
  // 隐藏项**不许**出现在导航里，但**必须**仍能按 id 打开（路由不跟着消失）。
  assert.equal(
    byClass(top, 'wl-nav-item').some((node) => ['annual-report', 'footprint'].includes(node.props['data-page'])),
    false,
    '年度报告 / 我的足迹 不该出现在导航里',
  )
  // 第 3 条：**聊天排第一**（默认进入聊天），画像排第二。
  assert.match(textOf(tablists[0]), /聊天[\s\S]*用户画像[\s\S]*AI Agent[\s\S]*朋友圈[\s\S]*通讯录[\s\S]*资源浏览/u, '聊天在前、画像在后')

  // 右侧：账号那一颗（只有一个号时是 `span.wl-account-top`，多个号时是按钮）与 ⚙。
  const actions = byClass(top, 'wl-actions')[0]
  assert.ok(
    byClass(actions, 'wl-account-menu').length + byClass(actions, 'wl-account-top').length >= 1,
    '右上角要有「账号▾」',
  )
  assert.ok(
    elements(actions, (node) => node.props?.['aria-label'] === '打开设置').length === 1,
    '右上角要有 ⚙',
  )
})

test('状态灯在顶栏右端（底部条已经并进顶栏）', () => {
  const shell = shellOf()
  const top = byClass(shell, 'wl-bar-top')[0]
  // 状态灯现在挂在顶栏中间那一块的右端，与 11 项导航并列。
  assert.equal(byClass(top, 'wl-bar-end').length, 1, '顶栏里要有一块放状态灯')
  const status = byClass(top, 'wl-status')[0]
  assert.ok(status, '顶栏要带状态灯')
  assert.match(status.props['aria-label'], /^状态：/u, '状态灯照旧')
})

test('选中项：缺省页那一项带 aria-current="page"，两栏里各只有它那一项', () => {
  const shell = shellOf()
  const marked = elements(shell, (node) => node.props?.['aria-current'] === 'page')
  // 第二轮反馈第 3 条：缺省页改成**聊天**（用户要求默认进入聊天界面）。
  assert.deepEqual(marked.map((node) => node.props['data-page']), ['chat'],
    '缺省页（聊天）在顶栏被标成当前页；底栏一项都不标')
})

test('样式：两栏 44px 高、内容区是唯一滚动块，左栏那套规则已经删掉', () => {
  const css = harness.styleTags[harness.styleTags.length - 1].textContent
  const rule = (selector) => css.match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
  assert.match(rule('.wl-bar'), /height:\s*44px/u, '顶/底栏 44px')
  assert.match(rule('.wl-bar'), /flex:\s*none/u, '顶/底栏不参与伸缩')
  assert.match(rule('.wl-content'), /overflow:\s*auto/u, '内容区自己滚')
  assert.match(rule('.wl-content'), /flex:\s*1\s+1\s+auto/u, '内容区吃掉中间剩下的高度')
  assert.match(rule('.wl-root'), /flex-direction:\s*column/u, '三块竖排')
  assert.doesNotMatch(css, /\.wl-sidebar\s*\{/u, '左侧竖栏那套规则要删干净（`.wl-sidebar-toggle` 不算）')
  assert.match(css, /\.wl-nav-item\[aria-current='page'\]/u, '选中项要有明显的样式')
})

// ---- 「收起 DSH 左侧菜单」接上了没有 -------------------------------------------------
//
// 用**产物**交出来的登记钩子（`plugin.liveSettings.sidebar`，`entry.js` 转发 `toggle-sidebar.js`
// 的那几个函数）。面板用的是打包进 `client.js` 的那一份模块；这里 `import` 源码拿到的是
// **另一个实例**——在源码那一份上登记，面板（产物里的那一份）读不到，按钮永远是灰的。
// 这一块的契约是「登记了就能点、没登记就 disabled」；`apply` 里怎么查宿主那条由
// `sidebar-switch.test.js` 的反射代理用例把着。

const hooks = harness.plugin.liveSettings
assert.ok(hooks?.sidebar, '产物要交出 `toggle-sidebar.js` 的测试钩子')

test('宿主给了 toggleSidebar：按钮可点，点了真的调到宿主那一下', async () => {
  const calls = []
  const off = hooks.sidebar.register(() => calls.push('toggle'))
  try {
    const toggle = sidebarToggle(shellOf())
    assert.ok(toggle, '面板里要有「收起 DSH 左侧菜单」那颗按钮')
    assert.equal(toggle.props.disabled, false, '接上了就一定能点')
    await toggle.props.onClick()
    assert.deepEqual(calls, ['toggle'], '点一下就要请宿主切换一次')
  } finally {
    off()
    assert.equal(hooks.sidebar.registered(), false, '撤销登记之后就没接上了')
  }
})

test('宿主没给 toggleSidebar：按钮 disabled，title 写明原因（不假装点了）', async () => {
  hooks.sidebar.reset()
  const toggle = sidebarToggle(shellOf())
  assert.equal(toggle.props.disabled, true, '拿不到能力就不可点')
  assert.match(toggle.props.title, /没有提供|不可用/u, `title 要说清为什么不可用：${toggle.props.title}`)
  // 拿不到时点它也不该有任何副作用（`toggleDshSidebar` 回 false，不假装成功）。
  assert.equal(await hooks.sidebar.toggle(), false)
})

test('产物：新外壳进了 client.js，旧的左栏没有', () => {
  const bundle = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  // 用户第 2 条之后：底部那 5 项并进顶栏，`wl-bar-bottom` 应当**消失**，
// 取而代之的是同一行里的分组线 `wl-bar-split`。
  for (const needle of ['wl-bar-lead', 'wl-bar-center', 'wl-bar-split', '收起 DSH 左侧菜单']) {
    assert.ok(bundle.includes(needle), `client.js 里缺少「${needle}」——构建可能没吃进这次改动`)
  }
  assert.ok(!bundle.includes('wl-bar-bottom'), 'client.js 里不该再有底部横条（已并进顶栏）')
  assert.ok(!bundle.includes('wl-sidebar"'), 'client.js 里不该再有左侧竖栏')
})
