// 头像：**全站唯一的那个方块**（会话列表、消息气泡、通讯录、朋友圈都用它）。
//
// ## 为什么要单独一个文件
//
// 之前每个列表各画一枚「圆角块 + 名字首字」（`conversation-rows.js` 的 `Avatar`），于是
// 同一屏里会出现 32px 与 40px 两种尺寸、方角与圆角两种角。用户看出来的就是「还原度不够」。
// 现在**尺寸、角、加载骨架、失败降级**只写在这一处。
//
// ## 契约（对齐参考实现 WeFlow 的 `Avatar.tsx`）
//
//   src       头像 URL；空 / 加载失败 → 首字块
//   name      首字从哪来（`[...name][0] || '?'`，与 WeFlow 的 `getAvatarLetter` 同一条）
//   size      数字（px）或 CSS 长度串；默认 48
//   shape     'rounded'（默认，圆角方形）| 'square'（直角）| 'circle'
//   lazy      默认 true：交给 `<img loading="lazy">`（见下面「懒加载」）
//   loading   外部告知「正在查头像」：这一档显示骨架，而不是一上来就说「没有头像」
//   className 追加类名（调用方给尺寸/间距之类的局部调整）
//
// ## 几条不能踩的线
//
// 1. **拿不到图必须显示名字首字，不许留白**。微信头像存在本地库（`head_image.db`），
//    机器上可能压根没有这个人的头像（新加的群、没缓存的公众号）。空着比首字差得多。
// 2. **失败过的 URL 不再重试**（`failedUrls`，与 WeFlow 的 `avatarLoadQueue.hasFailed` 同理）：
//    一个 404 的头像在一屏几十行里会重试几十次，而且结果是注定的一样。
// 3. **加载过的 URL 不做淡入**（`loadedUrls`，上限 3000）：翻历史时同一批头像会被反复挂载，
//    每次淡入一遍就是整屏闪烁。
// 4. **懒加载不依赖 `IntersectionObserver`**：直接用浏览器原生的 `<img loading="lazy">`。
//    少一个观察器就少一处「卸载了没断开」的泄漏，而且渲染冒烟的桩里没有这个 API
//    （有它也只会在真机上跑，测不到的行为不该是唯一路径）。
// 5. 首字块与图片**同一个盒子**、同一个圆角：切换时不跳动。
// 6. **没有图片 URL 时不画 `<img>`**：一个注定 404 的标签在真机上会闪一下破图，
//    在桩里会让「这张图到底加载没加载」变成两套判断。没有 URL 就直接是首字块。
//
// 群与个人的区别由调用方用 `shape` 表达（群用 `square` 更方一点），这里不按会话 id 猜。
import { h, useEffect, useMemo, useRef, useState } from '../react.js'

/** 默认尺寸（WeFlow 的默认值）。 */
const DEFAULT_SIZE = 48

/** 加载过的 URL 记多少条（WeFlow 的 `MAX_LOADED_AVATAR_CACHE_SIZE`）。 */
const MAX_LOADED = 3000

/** 成功加载过的 `src`（命中就不做淡入）。 */
const loadedUrls = new Set()

/** 加载失败过的 `src`（命中就直接画首字，不再发请求）。 */
const failedUrls = new Set()

/** 记住「这个 URL 加载好了」（LRU 上限，最旧的一条先丢）。 */
function rememberLoaded(src) {
  if (!src) return
  loadedUrls.delete(src)
  loadedUrls.add(src)
  while (loadedUrls.size > MAX_LOADED) {
    const oldest = loadedUrls.values().next().value
    if (oldest === undefined) break
    loadedUrls.delete(oldest)
  }
}

/**
 * 名字首字。与 WeFlow 的 `getAvatarLetter` 逐字一致：按**字素**取第一个
 * （`[...name]` 而不是 `name[0]`），否则 emoji 名字会被切成半个字符。
 *
 * @param {string} [name]
 * @returns {string} 第一个字符；名字为空时是 `'?'`
 */
export function getAvatarLetter(name) {
  const text = String(name ?? '').trim()
  if (!text) return '?'
  return [...text][0] || '?'
}

/**
 * 一个头像的 URL。**空串就是「没有」**——调用方拿到空串就该画首字块。
 *
 * 走的是 Host 已有的字节路由（`index.js` 的 `AVATAR_PATH`，数据来自侧车 `wechat_avatar`）：
 *
 *   /api/wechat-local/avatar?account=<wxid>&talker=<会话 id>
 *
 * 拿不到（404）时 `<img>` 会 `onError`，组件自己降级成首字块——不需要调用方再判一次。
 * 之所以不新开一条路由：那条路由已经在给设置页发字节，`wechat_avatar` 也已经按账号绑定过
 * （`vyra_sidecar.py` 的 `_ACCOUNT_SCOPED`），多开时同一 talker 在两个号里是不同的头像。
 *
 * @param {{ account?: string, talker?: string }} [input]
 * @returns {string} 有 talker 才有 URL；参数都按 `encodeURIComponent` 转义
 */
export function avatarUrl({ account, talker } = {}) {
  const who = String(talker ?? '').trim()
  if (!who) return ''
  const owner = String(account ?? '').trim()
  return `/api/wechat-local/avatar?account=${encodeURIComponent(owner)}&talker=${encodeURIComponent(who)}`
}

/** `size` 归一成 CSS 长度：数字 → `Npx`，字符串原样（`'2em'` 之类）。 */
function cssSize(size) {
  return typeof size === 'number' && Number.isFinite(size) && size > 0 ? `${size}px` : String(size || `${DEFAULT_SIZE}px`)
}

/** 首字块的圆角：与 `--wl-avatar-size` 一起决定观感。 */
function shapeOf(shape) {
  return shape === 'circle' || shape === 'square' ? shape : 'rounded'
}

/**
 * 头像。
 *
 * @param {object} props
 * @param {string} [props.src] 图片地址（空 → 首字块）
 * @param {string} [props.name] 首字来源
 * @param {number|string} [props.size] 默认 48
 * @param {'square'|'rounded'|'circle'} [props.shape] 默认 `'rounded'`
 * @param {boolean} [props.lazy] 默认 true（原生 `loading="lazy"`）
 * @param {boolean} [props.loading] 外部正在查头像 → 骨架
 * @param {string} [props.className] 追加类名
 * @param {string} [props.title] 悬停提示（调用方按需给）
 */
export function Avatar({ src, talker, account, name, size = DEFAULT_SIZE, shape = 'rounded', lazy = true, loading = false, className = '', title }) {
  // `src` 与 `talker` 两种给法都认。
  //
  // **为什么必须两种都认**：会话列表一直按 `h(Avatar, { talker, account, name })` 调用
  // （`conversation-rows` 的老签名就是 `{ name, talker }`），而这里过去只读 `src`。
  // 传进来的 `talker` 被静默丢掉 → `src` 为空 → 每一行都退化成名字首字。
  // 真机上「会话列表只显示名字第一个字」就是这么来的，而且所有冒烟都绿，
  // 因为它们只看有没有头像节点，不看它到底是不是一张图。
  //
  // 显式给了 `src` 就以 `src` 为准（调用方可能已经算好，或被测试替换成桩）。
  const explicit = typeof src === 'string' ? src.trim() : ''
  const url = explicit || (talker ? avatarUrl({ account, talker }) : '')
  // 进来时就知道「这个 URL 失败过 / 加载过」：都不用等 `<img>` 的事件。
  const cached = useMemo(() => (url ? loadedUrls.has(url) : false), [url])
  const knownBad = useMemo(() => (url ? failedUrls.has(url) : false), [url])

  const [loaded, setLoaded] = useState(cached)
  const [broken, setBroken] = useState(knownBad)
  // 上一次的 URL：换了人就重新开始（新 URL 一般不在缓存里）。
  // 冒烟的桩在组件分层很深时读不到 ref 槽位（src/live/state.js 文件头），兜一个本地的：
  // 读不到就等于「上一轮没有 URL」，useEffect 只是多做一次无害的重新判定。
  const ref = useRef('')
  const previous = ref && typeof ref === 'object' && 'current' in ref ? ref : { current: '' }

  useEffect(() => {
    if (previous.current === url) return
    previous.current = url
    setLoaded(url ? loadedUrls.has(url) : false)
    setBroken(url ? failedUrls.has(url) : false)
  }, [url])

  // **没有 URL 就不画 `<img>`**（见文件头第 6 条）：这时只有两种样子——骨架（外面说正在查）
  // 或首字块。加载失败过的 URL 同理，直接退回首字块。
  const showImage = url !== '' && !broken
  const box = cssSize(size)

  let content
  if (showImage) {
    content = [
      // 骨架与原图同框：图片没到之前先占位，到了再淡入（加载过的那批不淡入，见第 3 条）。
      loaded ? null : h('span', { key: 'skeleton', className: 'wl-avatar-skeleton' }),
      h('img', {
        key: 'image',
        className: 'wl-avatar-image',
        src: url,
        alt: '',
        loading: lazy ? 'lazy' : 'eager',
        decoding: 'async',
        // 头像多半是同源路由，但真出现外部 URL 时别把我们自己的 Referer 发出去。
        referrerPolicy: 'no-referrer',
        'data-loaded': loaded ? 'true' : 'false',
        'data-instant': cached ? 'true' : undefined,
        onLoad: () => {
          rememberLoaded(url)
          failedUrls.delete(url)
          setLoaded(true)
          setBroken(false)
        },
        onError: () => {
          // 失败就降级成首字块，并把 URL 拉黑（同一屏几十行不再各试一次）。
          failedUrls.add(url)
          loadedUrls.delete(url)
          setLoaded(false)
          setBroken(true)
        },
      }),
    ]
  } else if (loading) {
    content = h('span', { key: 'pending', className: 'wl-avatar-skeleton' })
  } else {
    content = h('span', { key: 'letter', className: 'wl-avatar-letter' }, getAvatarLetter(name))
  }

  return h('span', {
    className: `wl-avatar ${className}`.trim(),
    'data-shape': shapeOf(shape),
    'data-state': showImage ? (loaded ? 'loaded' : 'loading') : loading ? 'pending' : 'letter',
    style: {
      '--wl-avatar-size': box,
      width: box,
      height: box,
      // 首字的字号跟着盒子走：48px 的头像写死 14px 会小得像蚊子腿。
      fontSize: `calc(${box} * 0.42)`,
    },
    title,
    'aria-hidden': true,
  }, content)
}

/** 测试用：清空两张表（用例之间不互相污染）。 */
export function __resetAvatarCache() {
  loadedUrls.clear()
  failedUrls.clear()
}

/** 测试用：两张表的大小（证明 LRU 真的封了顶）。 */
export function __avatarCacheSize() {
  return { loaded: loadedUrls.size, failed: failedUrls.size }
}

/**
 * 测试钩子：`test/live/avatar.test.js` 从**构建产物**上取这一份。
 *
 * 为什么要有它：`avatar.js` 顶层 `import '../react.js'`，而它是 `import 'react'`——React
 * 只由宿主提供，在 node 里 import 源码就是 `ERR_MODULE_NOT_FOUND`。所以「没有图时显示首字」
 * 「失败的 URL 不再重试」这些规矩只能在产物里真的调一次（与 `charts` / `navigation` 同一条
 * 理由，见 `entry.js`）。宿主不认识这个字段，也不会用它。
 *
 * `renderAvatar` 是**同步求值一次**的薄壳：调用方（测试的 React 桩）负责提供 hook 槽位。
 */
export const AVATAR_TEST_HOOKS = Object.freeze({
  avatarUrl,
  getAvatarLetter,
  renderAvatar: (props) => Avatar(props ?? {}),
  resetAvatarCache: __resetAvatarCache,
  avatarCacheSize: __avatarCacheSize,
})
