// `components/avatar.js` 的契约测试：首字、URL、形状、失败降级、三张缓存表。
//
// 跑法：node plugins/vyra-wechat-local/test/live/avatar.test.js
//
// 为什么单独测它：这个方块是会话列表、消息气泡、通讯录、朋友圈**共用**的那一个。页面冒烟
// （`chat-page.mjs`）能证明「页面上出现了 `wl-avatar`」，但证明不了「没有图时显示的是名字
// 首字而不是空白」「失败的 URL 不会被反复重试」——那几条恰好就是用户这次说的「没看到头像」
// 最直接的成因。
//
// ⚠️ 从**构建产物**里取这些函数（与其它 live 测试同一条路）：`src/live/react.js` 是
// `import 'react'`，而 React 只由宿主提供、不在本插件目录里，在 node 里直接 import 源码
// 会是 `ERR_MODULE_NOT_FOUND`。产物把 react 留成 external，由 `__ModuleLoader__` 注入。
//
// 用法约束：`pick()` 只取**纯函数**并用它们自己的名字取（产物闭包里没有导出表）。
// 组件本身由页面冒烟覆盖，这里钉住不依赖渲染的那一半。
import assert from 'node:assert/strict'

import { acquireSharedArtifactLock } from './shared-artifact-lock.mjs'

// ---- React 桩（只够 avatar.js 用）----------------------------------------------------
//
// 必须在 import 产物**之前**挂好：产物的 apply 与组件求值都要从这里拿 React。
const slots = []
let cursor = 0

const React = {
  createElement: (type, props, ...children) => {
    const flat = children.flat(Infinity).filter((child) => child !== null && child !== undefined)
    const merged = { ...(props ?? {}) }
    if (flat.length > 0) merged.children = flat
    return { type, props: merged, children: flat }
  },
  Fragment: Symbol('Fragment'),
  useState(initial) {
    const index = cursor++
    if (!(index in slots)) slots[index] = initial
    return [slots[index], (next) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
  },
  useEffect() {},
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useRef: (value) => ({ current: value }),
}

globalThis.window = {
  __ModuleLoader__: {
    load: ({ factory }) => {
      globalThis.__plugin = factory((name) => {
        if (name === 'react' || name === 'react/jsx-runtime') return React
        throw new Error(`unexpected require: ${name}`)
      })
    },
  },
}

const styleTags = []
globalThis.document = {
  head: { appendChild: (node) => styleTags.push(node) },
  createElement: (tag) => ({ tagName: String(tag).toUpperCase(), dataset: {}, textContent: '', remove() {} }),
  addEventListener() {},
  removeEventListener() {},
}

const releaseLoad = acquireSharedArtifactLock('avatar-test:load')
try {
  await import('../../client.js')
} finally {
  releaseLoad()
}

const plugin = globalThis.__plugin
assert.ok(plugin, 'client.js 必须注册一个插件（`window.__ModuleLoader__` 那一套）')

/**
 * 头像那一段函数在产物里是**模块内私有**的，没有导出表；但插件对象上挂着测试钩子。
 * 拿不到就说明钩子没接（那本身就是该报的错）。
 */
const hook = plugin.avatar
assert.ok(hook && typeof hook === 'object', '插件对象上要有 `avatar` 测试钩子（见 `src/live/entry.js`）')
const { avatarUrl, getAvatarLetter, renderAvatar, resetAvatarCache, avatarCacheSize } = hook
for (const [name, fn] of Object.entries({ avatarUrl, getAvatarLetter, renderAvatar, resetAvatarCache, avatarCacheSize })) {
  assert.equal(typeof fn, 'function', `测试钩子 ${name} 必须是函数`)
}

/**
 * 求值一次头像。**每次都换一套全新的 hook 槽位**：桩的 `useState` 按调用顺序编号，
 * 而这里要模拟的是「换了一个 name / 一个 src 之后重新挂载」——不清槽位就会读到上一个
 * 用例留下的 `broken` / `loaded`，断言于是测的是上一个用例的状态。
 *
 * 为什么每次清空而不是只清游标：真 React 里换 `src` 时 `useEffect` 会重置这两个状态，
 * 而这个桩的 `useEffect` 是空的。清槽位 = 模拟「冷启动读到缓存表」那一份，
 * 也正是组件在真机上首次出现时的行为。缓存表（loaded/failed）**不清**：那才是要测的东西。
 */
function render(props) {
  slots.length = 0
  cursor = 0
  return renderAvatar(props ?? {})
}

// ---- 小工具 -------------------------------------------------------------------------

const byClass = (node, name) => {
  const out = []
  const walk = (current) => {
    if (current === null || current === undefined || typeof current !== 'object') return
    if (Array.isArray(current)) {
      current.forEach(walk)
      return
    }
    if (String(current.props?.className ?? '').split(/\s+/).includes(name)) out.push(current)
    ;(current.children ?? []).forEach(walk)
  }
  walk(node)
  return out
}

const textOf = (node) => {
  if (node === null || node === undefined) return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node !== 'object') return ''
  return (node.children ?? []).map(textOf).join('')
}

// ---- 首字 ---------------------------------------------------------------------------

assert.equal(getAvatarLetter('张三'), '张')
assert.equal(getAvatarLetter('Alice'), 'A')
assert.equal(getAvatarLetter('  Bob  '), 'B', '首尾空白不算')
assert.equal(getAvatarLetter(''), '?', '空名字给 ?，不是空白')
assert.equal(getAvatarLetter(undefined), '?')
assert.equal(getAvatarLetter(null), '?')
assert.equal(getAvatarLetter('😀小明'), '😀', 'emoji 按字素取，不被切成半个字符')
assert.equal(getAvatarLetter('项目群'), '项')

// ---- URL ----------------------------------------------------------------------------

assert.equal(avatarUrl({}), '', '没有 talker 就是空串（调用方据此画首字块）')
assert.equal(avatarUrl({ account: 'wxid_me' }), '', '光有账号拼不出头像')
assert.equal(
  avatarUrl({ account: 'wxid_me', talker: '123@chatroom' }),
  '/api/wechat-local/avatar?account=wxid_me&talker=123%40chatroom',
  '群 id 里的 @ 要转义，走的是 Host 已有的头像字节路由',
)
assert.equal(
  avatarUrl({ talker: 'wxid_a' }),
  '/api/wechat-local/avatar?account=&talker=wxid_a',
  '没有账号时 account 留空（Host 用当前选中的号）',
)
assert.ok(avatarUrl({ account: 'a b', talker: 'c d' }).includes('account=a%20b'), '空格也要转义')

// ---- 组件（同步求值一次）------------------------------------------------------------

// 1) 没有 src → **首字块**。这正是「没看到头像」的反面：宁可给首字，也绝不留白。
{
  resetAvatarCache()
  const node = render({ name: '小王' })
  assert.equal(node.type, 'span')
  assert.ok(String(node.props.className).includes('wl-avatar'), '根节点是 wl-avatar')
  assert.equal(node.props['data-shape'], 'rounded', '默认圆角方形（与 WeFlow 一致）')
  assert.equal(node.props['data-state'], 'letter')
  assert.equal(textOf(node), '小', '没有图时显示名字首字')
  assert.equal(byClass(node, 'wl-avatar-image').length, 0, '没有 URL 就不画 <img>')
}

// 2) size / shape 落到内联样式（字号跟着尺寸走，否则 48px 的头像字小得看不见）。
{
  const node = render({ name: '群', size: 44 })
  assert.equal(node.props.style.width, '44px')
  assert.equal(node.props.style.height, '44px')
  assert.match(node.props.style.fontSize, /44px/u, '字号跟着尺寸走')
  assert.equal(render({ name: '群', shape: 'square' }).props['data-shape'], 'square', '群用更方的角')
  assert.equal(render({ name: '人', shape: 'circle' }).props['data-shape'], 'circle')
  assert.equal(render({ name: '人', shape: '三角形' }).props['data-shape'], 'rounded', '认不出的形状回落默认')
  assert.equal(render({ name: '人', size: '2em' }).props.style.width, '2em', '字符串尺寸原样交给 CSS')
}

// 3) 有 src → `<img>`（懒加载、无 referrer），骨架先占位。
{
  resetAvatarCache()
  const url = '/api/wechat-local/avatar?account=wxid_me&talker=wxid_a'
  const node = render({ src: url, name: '小王' })
  assert.equal(node.props['data-state'], 'loading', '图还没到：loading')
  const img = byClass(node, 'wl-avatar-image')[0]
  assert.ok(img, '有 URL 就画 <img>')
  assert.equal(img.props.src, url)
  assert.equal(img.props.loading, 'lazy', '默认懒加载（浏览器原生的 loading=lazy）')
  assert.equal(img.props.referrerPolicy, 'no-referrer')
  assert.equal(byClass(node, 'wl-avatar-skeleton').length, 1, '加载中先给骨架')
  assert.equal(byClass(node, 'wl-avatar-image')[0].props.loading, 'lazy')
  assert.equal(render({ src: url, name: '小王', lazy: false }).children
    .find((child) => String(child?.props?.className ?? '').includes('wl-avatar-image')).props.loading, 'eager')
}

// 4) **加载失败 → 首字块**，而且这个 URL 被记下来。
{
  resetAvatarCache()
  const url = '/api/wechat-local/avatar?account=wxid_me&talker=nobody'
  const first = render({ src: url, name: '小李' })
  byClass(first, 'wl-avatar-image')[0].props.onError()
  const after = render({ src: url, name: '小李' })
  assert.equal(after.props['data-state'], 'letter', '失败之后是首字块')
  assert.equal(byClass(after, 'wl-avatar-image').length, 0, '失败的 URL 不再挂 <img>')
  assert.equal(textOf(after), '小', '降级成首字（「小李」的第一个字），不是空白')
  assert.equal(avatarCacheSize().failed, 1, '失败的 URL 记了一笔')
  const other = render({ src: '/api/wechat-local/avatar?account=wxid_me&talker=wxid_b', name: '小王' })
  assert.ok(byClass(other, 'wl-avatar-image')[0], '别的 URL 不受影响')
}

// 5) 加载成功 → 记住这个 URL（下次命中不淡入，整屏不闪）。
{
  resetAvatarCache()
  const url = '/api/wechat-local/avatar?account=wxid_me&talker=wxid_a'
  const first = render({ src: url, name: '小王' })
  byClass(first, 'wl-avatar-image')[0].props.onLoad()
  assert.equal(avatarCacheSize().loaded, 1, '加载过的 URL 记了一笔')
  const again = render({ src: url, name: '小王' })
  const img = byClass(again, 'wl-avatar-image')[0]
  assert.equal(img.props['data-instant'], 'true', '命中缓存：不淡入')
  assert.equal(img.props['data-loaded'], 'true')
  img.props.onError()
  assert.equal(avatarCacheSize().loaded, 0, '失败了就不再算「加载过」')
}

// 6) `loading`（外部正在查头像）：没有 URL 时给骨架，而不是一上来就说「没有头像」。
{
  resetAvatarCache()
  const pending = render({ name: '小王', loading: true })
  assert.equal(pending.props['data-state'], 'pending')
  assert.equal(byClass(pending, 'wl-avatar-skeleton').length, 1, '查头像的时候给骨架')
  assert.equal(textOf(pending), '', '查的时候别先闪一下首字')
  assert.equal(render({ src: '/x.png', name: '小王', loading: true }).props['data-state'], 'loading')
}

// 7) `className` 追加，不覆盖根类名；没给类名时不留尾随空格。
{
  assert.equal(render({ name: '小王', className: 'wl-msg-avatar' }).props.className, 'wl-avatar wl-msg-avatar')
  assert.equal(render({ name: '小王', className: '' }).props.className, 'wl-avatar')
}

// 8) **给 `talker` 就要出真图**。
//
// 回归背景：`Avatar` 过去只读 `src`，而会话列表一直按 `{ name, talker, account }` 调用
// （`conversation-rows` 的老签名），于是 `talker` 被静默丢掉、`src` 为空，
// 每一行都退化成名字首字——真机上「会话列表只显示第一个字」就是这个 bug。
// 所有冒烟都没发现，因为它们只看有没有头像节点，不看到底是不是一张图。
{
  const node = render({ name: '小王', talker: 'wxid_abc', account: 'wxid_me' })
  const img = byClass(node, 'wl-avatar-image')[0]
  assert.ok(img, '给了 talker 就应该画 <img>，而不是退回首字块')
  assert.equal(
    img.props.src,
    '/api/wechat-local/avatar?account=wxid_me&talker=wxid_abc',
    'src 按 account + talker 拼成头像路由',
  )

  // 显式给了 `src` 时以 `src` 为准（调用方可能已经算好）
  const overridden = render({ name: '小王', talker: 'wxid_abc', src: '/custom.png' })
  assert.equal(byClass(overridden, 'wl-avatar-image')[0]?.props.src, '/custom.png')

  // 什么都没给：只有首字块，不画注定 404 的 <img>
  const bare = render({ name: '小王' })
  assert.equal(byClass(bare, 'wl-avatar-image').length, 0, '没有 talker / src 时不该画 <img>')
  assert.ok(byClass(bare, 'wl-avatar-letter').length > 0, '没有图时要有首字块兜底')
}

console.log('avatar ok')
