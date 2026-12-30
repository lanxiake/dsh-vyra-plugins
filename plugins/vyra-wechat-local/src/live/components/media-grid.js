// 九宫格：1 / 2 / 3 / 4 / 9 的版式，**「未缓存」是一等公民，不是错误态**。
//
// 朋友圈的媒体与资源页的瓦片不是一回事：资源页的瓦片是「本机真有字节的媒体」，点开看大图；
// 这里是「别人发的一条动态里的 1～9 张图」，尺寸跟着条数排（微信自己就是这个版式）。
//
// ## 三件必须分清的事
//
//   1. **没缓存在本机 ≠ 出错**。朋友圈的图在库里只有远端 key，本机没有文件是**常态**：
//      侧车每项带 `cached`（`vyra_sns.judge_media` 是唯一的判定点），画一块写着「未缓存」的
//      占位砖——不画破图（`<img src="">` 的破图图标比占位砖糟得多），也不画一个假的灰块冒充图。
//   2. **版式按条数定，不按有没有图定**。4 张是 2×2，5～9 张是 3 列（微信的规矩），
//      多出来的照样排进网格；1 张时给一个大一点的格子。
//   3. **视频与图片分开认**：视频砖带播放符与「视频」角标，图片砖没有。
//
// ## 谁在用
//
// 朋友圈页（`pages/sns/index.js`）。资源页的瓦片是**另一件事**（`resources-grid.js` 的
// `MediaTile`：打开 / 删除 / 跳会话三件事），没有硬并进来——两种瓦片长一样、行为不一样，
// 合在一起只会让每个分支都要问「我是哪一页的」。两处共用的只有「未缓存的占位」这一块
// （`PlaceholderTile` 的类名与文案），改文案只改 `lib/live/sns.js` 里的那一份。
import { h } from '../react.js'
import { MEDIA_PLACEHOLDER_LABEL } from '../../../lib/live/sns.js'

/**
 * 一次画几列。**版式规则只在这里**（页面、样式、测试都从它走）：
 *
 *   1 张 → 1 列（单张大图，宽高比 4:3 的那一版交给样式）
 *   2 张 → 2 列
 *   3 张 → 3 列
 *   4 张 → 2 列（2×2 方阵）
 *   其余（5～9…）→ 3 列
 *
 * 与 WeFlow `components/Sns/SnsMediaGrid.tsx` 的 `grid-1 / grid-2 / grid-3 / grid-4 / grid-6 /
 * grid-9` 同一套：那边 `grid-6` 是 3 列 2 行，`grid-9` 是 3×3，落到这里都是「3 列」。
 *
 * @param {number} count 这一条帖子的媒体条数
 */
export function gridColumns(count) {
  const n = Number(count) || 0
  if (n <= 1) return 1
  if (n === 2) return 2
  if (n === 4) return 2
  return 3
}

/**
 * 版式名（`data-layout`）：`none` / `1` / `2` / `3` / `4` / `6` / `9`。
 *
 * 与 WeFlow 的 `grid-N` 一一对应（`SnsMediaGrid.tsx`：1 张 `grid-1`、2 张 `grid-2`、
 * 3 张 `grid-3`、4 张 `grid-4`（2×2）、5～6 张 `grid-6`（3 列 2 行）、7 张以上 `grid-9`（3×3））。
 * 冒烟按这套名字认版式，别在这里另起一套名字。
 */
export function gridLayout(count) {
  const n = Number(count) || 0
  if (n <= 0) return 'none'
  if (n <= 4) return String(n)
  if (n <= 6) return '6'
  return '9'
}

/**
 * 一块「没有这份文件」的砖。**这不是错误**：朋友圈的图本来就不在本机。
 *
 * @param {object} props
 * @param {'未缓存'} [props.label]
 * @param {boolean} [props.video] 视频也走它（视频的远端文件同样不落地）
 * @param {string} [props.hint] 一行更具体的说明（比如「抓一次图片密钥就能看」）
 */
export function PlaceholderTile({ label = MEDIA_PLACEHOLDER_LABEL, video = false, hint = '' }) {
  return h('span', {
    className: 'wl-grid-placeholder',
    'data-media-state': 'placeholder',
    'aria-hidden': true,
  },
    video ? h('span', { className: 'wl-grid-play' }, '▶') : null,
    h('span', { className: 'wl-grid-placeholder-label' }, label),
    hint ? h('span', { className: 'wl-grid-placeholder-hint' }, hint) : null)
}

/**
 * 一张砖。三种形态，**互斥**：
 *
 *   - 有本机文件（`src`）→ 真 `<img>`（暂不出现：侧车这一版不产 `src`）
 *   - 视频 → 播放符 + 「视频」（不预载字节）
 *   - 其余 → 「未缓存」占位
 *
 * 点击由调用方给（`onOpen`）：没有可看的东西时点一下只该是「什么都不会发生」，
 * 所以 `src` 为空的砖**不是按钮**——一个点了没反应的按钮比没有糟。
 */
export function MediaTile({ item, video = false, onOpen }) {
  const isVideo = video || item?.kind === 'video'
  const src = item?.src ?? ''
  if (src) {
    return h('button', {
      type: 'button',
      className: 'wl-grid-tile',
      'data-media-kind': isVideo ? 'video' : 'image',
      'data-media-state': 'cached',
      title: isVideo ? '播放视频' : '看大图',
      onClick: () => onOpen?.(item),
    },
    h('img', {
      className: 'wl-grid-image',
      src,
      alt: '朋友圈图片',
      loading: 'lazy',
      // 缩略图取不到时退回原图；仍然失败就标成不可用。
      onError: (event) => {
        const img = event.currentTarget
        if (!isVideo && item?.fullSrc && img.getAttribute('src') !== item.fullSrc) {
          img.src = item.fullSrc
          return
        }
        img.dataset.failed = 'true'
        img.alt = '图片已失效'
      },
    }),
    isVideo ? h('span', { className: 'wl-grid-play wl-grid-play-over', 'aria-hidden': true }, '▶') : null)
  }
  return h('span', {
    className: 'wl-grid-tile',
    'data-media-kind': isVideo ? 'video' : 'image',
    'data-media-state': 'placeholder',
  },
    // 图不在本机的两种原因，说法不一样：
    //   - 图片：微信的图是 AES 加密的，**抓一次密钥**就能解（用户第 2 条）；
    //   - 视频：文件在远端，这一版不落地，抓密钥也没用——不要给他一个错误的期待。
    h(PlaceholderTile, {
      video: isVideo,
      hint: isVideo ? '' : '点上面「抓图片密钥」可看',
    }),
    isVideo ? h('span', { className: 'wl-grid-kind' }, '视频') : null)
}

/**
 * 一条帖子的九宫格。
 *
 * @param {object} props
 * @param {Array<object>} props.media `lib/live/sns.js` 的 `normalizeMedia()` 结果
 * @param {boolean} [props.video] 这条帖子本身是视频（媒体项可能缺 `kind`）
 * @param {(item: object) => void} [props.onOpen]
 */
export function MediaGrid({ media, video = false, onOpen }) {
  const items = Array.isArray(media) ? media : []
  if (items.length === 0) return null
  const columns = gridColumns(items.length)
  return h('div', {
    className: 'wl-grid',
    'data-layout': gridLayout(items.length),
    'data-columns': String(columns),
    role: 'group',
    'aria-label': `${items.length} 张媒体`,
  },
    items.map((item) => h(MediaTile, {
      key: item.key ?? String(item.index),
      item,
      video: video && items.length === 1,
      onOpen,
    })))
}
