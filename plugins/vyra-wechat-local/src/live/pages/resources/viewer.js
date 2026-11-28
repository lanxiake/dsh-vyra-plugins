// 资源浏览页的整屏查看器：大图/视频 + 上一张 / 下一张 + 这一条的全部信息 + 两个动作。
//
// 它挂在 `shell/theater`（`Esc` 关闭）；内容由页面在 effect 里 `openTheater(...)` 摆上去。
// **为什么单独一个文件**：它要在冒烟里被直接摆到台上验证（「点一条之后台上是什么」），
// 而页面组件需要 AccountBar、四个接口、整条网格才能渲染。把它拆出来，查看器本身的
// 行为（上一张 / 下一张的边界、删掉之后说什么、信息表里有什么）就能脱离页面脖子来测。
//
// ## 两条规矩
//
// 1. **上一张 / 下一张按当前分档的序列走**（序列由页面给），不会跳到另一个分档的条目上；
//    到头就**禁用**按钮，而不是绕回去——绕回去会让「还有几张」失去意义。
// 2. **删掉之后不自动收层**：本地缓存没了，但用户还在看；直接收层等于把人弹出去。
//    台上改成一句「这条缓存已经删掉了」+ 关闭按钮，比突然消失礼貌。
import { h, useEffect } from '../../react.js'
import { mediaUrl } from '../../media-url.js'
import { clockText, dayText, sizeText } from '../../../../lib/live/resources.js'
import { EmptyState } from '../../report.js'

/**
 * @param {object} props
 * @param {object|null} props.item 归一后的条目（`mediaItem()` 的产物）；`null` = 已经不在列表里
 * @param {number} props.index 它在序列里的位置（0 起；`-1` 表示找不到）
 * @param {number} props.count 序列长度
 * @param {string|null} props.account 当前账号（拼媒体地址要）
 * @param {() => void} props.onPrev
 * @param {() => void} props.onNext
 * @param {() => void} props.onClose
 * @param {(item: object) => void} props.onJump 跳到原会话
 * @param {(item: object) => void} props.onDelete
 * @param {boolean} [props.deleting] 这一条的删除请求在途
 * @param {boolean} [props.deleted] 这一条**刚被删掉**（决定那句「已经删掉了」说不说）
 */
export function MediaViewer({
  item,
  index,
  count,
  account,
  onPrev,
  onNext,
  onClose,
  onJump,
  onDelete,
  deleting,
  deleted,
}) {
  // 左右方向键翻页。`Esc` 由 `LiveTheater` 负责（它挂的时候就订阅了）。
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'ArrowLeft') onPrev()
      else if (event.key === 'ArrowRight') onNext()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onPrev, onNext])

  if (!item || index < 0) {
    return h('div', { className: 'wl-res-viewer', 'data-state': 'gone' },
      h('p', { className: 'wl-res-viewer-title' }, deleted ? '这条缓存已经删掉了' : '这条已经不在列表里了'),
      h('button', { type: 'button', className: 'wl-button', onClick: onClose }, '关闭'))
  }

  const url = mediaUrl({ account, talker: item.talker, localId: item.localId, time: item.time }, item.kind)
  // 信息表：会话 / 时间 / 大小 / md5 / 类型。
  // **live photo** 单独说一句「未知」：侧车这一版不给这个信息，空着与「不是 live photo」
  // 在页面上分不出来，所以照实写「未知」——不猜。
  const fields = [
    ['会话', item.name === item.talker ? item.talker : `${item.name}（${item.talker}）`],
    ['时间', `${dayText(item.time)} ${clockText(item.time)}`.trim()],
    ['大小', sizeText(item.size) || '未知'],
    ['md5', item.md5 || '未知'],
    ['类型', item.kind === 'video' ? '视频' : '图片'],
    ['live photo', '未知（本版索引里没有这项信息）'],
  ]

  return h('div', { className: 'wl-res-viewer', 'data-state': 'open', 'data-media-kind': item.kind },
    h('div', { className: 'wl-res-viewer-bar' },
      h('span', { className: 'wl-res-viewer-title', 'data-position': `${index + 1}/${count}` },
        `${item.name} · ${index + 1} / ${count}`),
      h('div', { className: 'wl-res-viewer-nav' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'prev',
          disabled: index <= 0,
          onClick: onPrev,
        }, '上一张'),
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'next',
          disabled: index >= count - 1,
          onClick: onNext,
        }, '下一张'),
        h('button', { type: 'button', className: 'wl-button', 'data-action': 'close', onClick: onClose }, '关闭'))),
    h('div', { className: 'wl-res-viewer-stage' },
      url === ''
        ? h(EmptyState, { text: '这条拼不出媒体地址', hint: '关掉之后再点开一次。' })
        : item.kind === 'video'
          ? h('video', {
            className: 'wl-res-viewer-media',
            src: url,
            controls: true,
            // 不自动播：用户点开的是「看这一条」，不是「让它从第一秒开始吵起来」。
            autoPlay: false,
            preload: 'metadata',
          })
          : h('img', { className: 'wl-res-viewer-media', src: url, alt: `${item.name} 的图片` })),
    h('div', { className: 'wl-res-viewer-info' },
      h('dl', { className: 'wl-contact-fields' },
        fields.map(([label, value]) => h('div', { className: 'wl-contact-field', key: label },
          h('dt', { className: 'wl-contact-field-label' }, label),
          h('dd', { className: 'wl-contact-field-value', 'data-field': label }, value)))),
      h('div', { className: 'wl-contact-actions' },
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'jump',
          onClick: () => onJump(item),
        }, '跳到原会话'),
        h('button', {
          type: 'button',
          className: 'wl-button',
          'data-action': 'delete',
          disabled: deleting,
          onClick: () => onDelete(item),
        }, deleting ? '删除中…' : '删除缓存'))))
}
