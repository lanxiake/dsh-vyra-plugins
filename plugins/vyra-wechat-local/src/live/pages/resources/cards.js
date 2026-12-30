// 资源浏览页的卡片网格：大图 + 会话名 / 时间 / 类型 / wxid。
import { h, memo } from '../../react.js'
import { mediaUrl } from '../../media-url.js'
import { isLongImage } from '../../../../lib/live/resources.js'
import { ResIcon } from './icons.js'

/** 拼一条资源的媒体地址。 */
export function urlOf(account, item) {
  return mediaUrl({ account, talker: item.talker, localId: item.localId, time: item.time }, item.kind)
}

/** 卡片上的时间文字。 */
export function timeText(item) {
  return `${String(item.dayLabel || '').replace(/-/gu, '/')} ${item.timeLabel || ''}`.trim()
}

/** 图片加载完成：长图记到 DOM 上，不触发重渲染。 */
export function markImageShape(event) {
  const image = event?.currentTarget
  if (!image?.dataset) return
  image.dataset.long = isLongImage(image.naturalWidth, image.naturalHeight) ? 'true' : 'false'
  delete image.dataset.failed
}

/** 缩略图加载失败：隐藏破图，由 CSS 露出后面的失败提示。 */
export function markImageFailed(event) {
  const image = event?.currentTarget
  if (image?.dataset) image.dataset.failed = 'true'
}

/** 卡片的图像区内容。视频不预载字节。 */
export function CardVisual({ item, src, onFailed }) {
  if (item.kind === 'video') {
    return h('span', { className: 'wl-res-placeholder', 'aria-hidden': true },
      h('span', { className: 'wl-res-play' }, h(ResIcon, { name: 'play', size: 20 })))
  }
  if (!src) {
    return h('span', { className: 'wl-res-placeholder', 'aria-hidden': true }, h(ResIcon, { name: 'Image', size: 30 }))
  }
  return h('span', { className: 'wl-res-frame' },
    h('img', {
      key: src,
      className: 'wl-res-image',
      src,
      alt: `${item.name} 的图片`,
      loading: 'lazy',
      decoding: 'async',
      draggable: false,
      onLoad: markImageShape,
      onError: (event) => {
        markImageFailed(event)
        onFailed?.(item.key)
      },
    }),
    h('span', { className: 'wl-res-broken', 'aria-hidden': true },
      h(ResIcon, { name: 'Image', size: 30 }),
      h('span', null, '预览加载失败，点开查看原因')))
}

/** 卡片图像区右上角的悬浮操作。 */
export function CardAction({ action, icon, label, title, disabled, onClick }) {
  return h('button', {
    type: 'button',
    className: 'wl-res-action',
    'data-action': action,
    title: title ?? label,
    'aria-label': label,
    disabled,
    onClick,
  }, h(ResIcon, { name: icon, size: 14 }), h('span', { className: 'wl-res-sr' }, label))
}

/** 单张资源卡片。点图像区打开详情，点下方信息区切换选中。 */
export function ResourceCard({ item, account, selected, marked, deleting, decrypting, outcome, retry, actions }) {
  const base = urlOf(account, item)
  const src = base && retry ? `${base}&retry=${retry}` : base
  const line = `${item.name} · ${timeText(item)}`
  const kind = item.kind === 'video' ? '视频' : '图片'
  return h('article', {
    className: 'wl-res-tile',
    role: 'listitem',
    'data-media-kind': item.kind,
    'data-media-key': item.key,
    'data-selected': selected ? 'true' : undefined,
    'data-marked': marked ? 'true' : undefined,
    'data-decrypting': decrypting ? 'true' : undefined,
  },
    h('button', {
      type: 'button',
      className: 'wl-res-open',
      title: `${line}${item.sizeLabel ? ` · ${item.sizeLabel}` : ''}`,
      'aria-label': `查看${kind}：${line}`,
      onClick: () => actions.open(item),
    }, h(CardVisual, { item, src, onFailed: actions.failed })),
    decrypting ? h('span', { className: 'wl-res-decrypting', 'aria-hidden': true },
      h(ResIcon, { name: 'Loader2', size: 28, spin: true })) : null,
    h('label', { className: 'wl-res-pick', title: marked ? '取消选中' : '选中这一条' },
      h('input', {
        type: 'checkbox',
        'data-action': 'toggle',
        checked: marked === true,
        'aria-label': `选中「${line}」`,
        onChange: () => actions.toggle(item),
      })),
    h('div', { className: 'wl-res-actions' },
      h(CardAction, { action: 'jump', icon: 'chat', label: '跳到原会话', title: `跳到「${item.name}」原会话`, onClick: () => actions.jump(item) }),
      h(CardAction, {
        action: 'delete', icon: 'Trash2', label: deleting ? '删除中…' : '删除缓存',
        title: '删掉本机这份解密缓存（微信的原图不动）', disabled: deleting, onClick: () => actions.remove(item),
      }),
      h(CardAction, { action: 'info', icon: 'Info', label: '查看资源信息', onClick: () => actions.info(item) })),
    h('div', {
      className: 'wl-res-meta',
      title: '点击选中 / 取消选中',
      onClick: () => actions.toggle(item),
    },
      h('div', { className: 'wl-res-meta-row' },
        h('span', { className: 'wl-res-meta-name', title: item.name }, item.name),
        h('span', { className: 'wl-res-meta-time' }, timeText(item))),
      h('div', { className: 'wl-res-meta-row', 'data-sub': 'true' },
        h('span', { className: 'wl-res-kind' }, kind),
        h('span', { className: 'wl-res-meta-id', title: item.talker }, item.talker)),
      outcome ? h('span', { className: 'wl-res-outcome', 'data-outcome': outcome.tone }, outcome.text) : null))
}

const MemoCard = memo(ResourceCard)

/** 卡片网格。条目已由页面按批截取。 */
export function ResourceCards({ items, account, selectedKey, marked, deletingKey, decrypting, outcomes, retries, actions }) {
  return h('div', { className: 'wl-res-grid', role: 'list', 'aria-label': '媒体' },
    items.map((item) => h(MemoCard, {
      key: item.key,
      item,
      account,
      selected: item.key === selectedKey,
      marked: marked.has(item.key),
      deleting: deletingKey === item.key,
      decrypting: decrypting?.has?.(item.key) === true,
      outcome: outcomes?.[item.key] ?? null,
      retry: retries?.[item.key] ?? 0,
      actions,
    })))
}
