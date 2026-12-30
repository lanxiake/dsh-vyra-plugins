// 资源浏览页的详情查看器：铺满插件面板的覆盖层。
//
// 顶栏放标题与工具（缩放、旋转、下载、信息、关闭），中间是媒体舞台，两侧翻页，
// 信息面板在右侧展开。快捷键见 `lib/live/resources.js` 的 `viewerShortcut`。
// 上一张 / 下一张按当前序列走，到头就禁用。
import { h, useCallback, useEffect, useState } from '../../react.js'
import { mediaFailure } from '../../media-url.js'
import {
  VIEW_INITIAL,
  durationText,
  mediaInfoRows,
  nextImageView,
  viewerShortcut,
} from '../../../../lib/live/resources.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import { IconButton, ResIcon } from './icons.js'
import { urlOf } from './cards.js'

const VIDEO_INITIAL = Object.freeze({ playing: false, time: 0, duration: 0, volume: 1, muted: false, waiting: true })

/** 读出绑定到某一条媒体的状态；换成另一条时退回初始值。 */
export function stateFor(raw, key, initial) {
  const value = settle(raw, initial)
  return value.key === key ? value : { ...initial, key }
}

/** 按键是否来自正在输入的控件。 */
export function isTyping(target) {
  const tag = String(target?.tagName ?? '').toUpperCase()
  if (tag === 'INPUT' && target.type === 'range') return false
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable === true
}

/** 播放视频，吞掉被浏览器拦截的自动播放错误。 */
export function playVideo(video) {
  try {
    Promise.resolve(video?.play?.()).catch(() => {})
  } catch {
    // 环境不支持播放时保持暂停。
  }
}

/** 顶栏里的一组图片工具。 */
export function ImageTools({ view, onAction }) {
  return h('div', { className: 'wl-res-viewer-tools', role: 'group', 'aria-label': '图片工具' },
    h(IconButton, { icon: 'zoomOut', label: '缩小 (-)', 'data-action': 'zoom-out', onClick: () => onAction('out') }),
    h('button', {
      type: 'button', className: 'wl-res-zoom', 'data-action': 'reset-view',
      title: '恢复初始视图 (0 / 双击)', onClick: () => onAction('reset'),
    }, `${Math.round(view.scale * 100)}%`),
    h(IconButton, { icon: 'zoomIn', label: '放大 (+)', 'data-action': 'zoom-in', onClick: () => onAction('in') }),
    h('span', { className: 'wl-res-divider' }),
    h(IconButton, { icon: 'rotateCcw', label: '逆时针旋转 (Shift+R)', 'data-action': 'rotate-ccw', onClick: () => onAction('ccw') }),
    h(IconButton, { icon: 'rotateCw', label: '顺时针旋转 (R)', 'data-action': 'rotate-cw', onClick: () => onAction('cw') }),
    h('span', { className: 'wl-res-divider' }))
}

/** 视频舞台与控制条。 */
export function VideoStage({ url, state, videoRef, onState, onAction, onError }) {
  return h('div', { className: 'wl-res-video' },
    h('video', {
      ref: videoRef,
      className: 'wl-res-viewer-media',
      src: url,
      autoPlay: true,
      playsInline: true,
      preload: 'metadata',
      onClick: () => onAction('play'),
      onLoadedMetadata: (event) => onState({ duration: event.currentTarget.duration || 0, waiting: false }),
      onTimeUpdate: (event) => onState({ time: event.currentTarget.currentTime || 0 }),
      onPlay: () => onState({ playing: true }),
      onPause: () => onState({ playing: false }),
      onEnded: () => onState({ playing: false }),
      onWaiting: () => onState({ waiting: true }),
      onCanPlay: () => onState({ waiting: false }),
      onVolumeChange: (event) => onState({ volume: event.currentTarget.volume, muted: event.currentTarget.muted }),
      onError,
    }),
    state.waiting ? h('span', { className: 'wl-res-video-center', 'aria-label': '正在加载视频' },
      h(ResIcon, { name: 'Loader2', size: 36, spin: true })) : null,
    !state.playing && !state.waiting ? h('button', {
      type: 'button', className: 'wl-res-video-center', 'data-action': 'play-center', 'aria-label': '播放',
      onClick: () => onAction('play'),
    }, h(ResIcon, { name: 'play', size: 40 })) : null,
    h('div', { className: 'wl-res-video-bar' },
      h('input', {
        className: 'wl-res-slider', type: 'range', min: 0, max: state.duration || 0, step: 0.1,
        value: Math.min(state.time, state.duration || 0), 'aria-label': '播放进度', disabled: !state.duration,
        onChange: (event) => onAction('seek', Number(event.target.value)),
      }),
      h('div', { className: 'wl-res-video-row' },
        h(IconButton, {
          icon: state.playing ? 'pause' : 'play', label: state.playing ? '暂停 (空格)' : '播放 (空格)',
          'data-action': 'play', onClick: () => onAction('play'),
        }),
        h(IconButton, { icon: 'rotateCcw', label: '重新播放', 'data-action': 'replay', onClick: () => onAction('replay') }),
        h('span', { className: 'wl-res-video-time' }, `${durationText(state.time)} / ${durationText(state.duration)}`),
        h('div', { className: 'wl-res-volume' },
          h(IconButton, {
            icon: state.muted || state.volume === 0 ? 'mute' : 'volume', label: state.muted ? '取消静音 (M)' : '静音 (M)',
            'data-action': 'mute', onClick: () => onAction('mute'),
          }),
          h('input', {
            className: 'wl-res-slider', type: 'range', min: 0, max: 1, step: 0.05,
            value: state.muted ? 0 : state.volume, 'aria-label': '音量',
            onChange: (event) => onAction('volume', Number(event.target.value)),
          })))))
}

/** 右侧信息面板。 */
export function InfoPanel({ item, onClose }) {
  const label = item.kind === 'video' ? '视频' : '图片'
  return h('aside', { className: 'wl-res-viewer-info', 'aria-label': `${label}信息` },
    h('header', { className: 'wl-res-info-head' },
      h('span', null, `${label}信息`),
      h(IconButton, { icon: 'close', label: '收起信息', size: 14, onClick: onClose })),
    h('dl', { className: 'wl-res-info-list' },
      mediaInfoRows(item).map(([name, value]) => h('div', { key: name, className: 'wl-res-info-row' },
        h('dt', { className: 'wl-res-info-label' }, name),
        h('dd', { className: 'wl-res-info-value', 'data-info': name }, value)))))
}

/**
 * @param {object} props
 * @param {object|null} props.item 归一后的条目
 * @param {number} props.index 在序列里的位置
 * @param {number} props.count 序列长度
 * @param {string|null} props.account 当前账号
 * @param {boolean} [props.info] 信息面板是否展开
 */
export function MediaViewer({
  item, index, count, account, onPrev, onNext, onClose, onJump, onDelete,
  deleting, deleted, deleteError, info = false, onToggleInfo, hasMore = false,
}) {
  const key = item?.key ?? ''
  const kind = item?.kind ?? 'image'
  const url = item ? urlOf(account, item) : ''
  const [rawView, setView] = useState()
  const view = stateFor(rawView, key, VIEW_INITIAL)
  const [rawVideo, setVideo] = useState()
  const video = stateFor(rawVideo, key, VIDEO_INITIAL)
  const [rawFailure, setFailure] = useState()
  const failure = stateFor(rawFailure, key, { error: null, attempt: 0 })
  const stageRef = useRefState(null)
  const videoRef = useRefState(null)
  const dragRef = useRefState(null)

  /** 对当前图片做一次变换。 */
  const transform = useCallback((action, value) => {
    setView((previous) => ({ ...nextImageView(stateFor(previous, key, VIEW_INITIAL), action, value), key }))
  }, [key])

  /** 更新当前视频的播放状态。 */
  const patchVideo = useCallback((patch) => {
    setVideo((previous) => ({ ...stateFor(previous, key, VIDEO_INITIAL), ...patch }))
  }, [key])

  /** 视频控制动作。 */
  const controlVideo = useCallback((action, value) => {
    const node = videoRef.current
    if (!node) return
    const length = Number.isFinite(node.duration) ? node.duration : 0
    /** 跳到指定秒数。 */
    const seekTo = (time) => {
      node.currentTime = Math.max(0, length ? Math.min(length, time) : time)
    }
    /** 设置音量；有声音时顺带取消静音。 */
    const setVolume = (volume) => {
      node.volume = Math.min(1, Math.max(0, volume))
      node.muted = node.volume === 0
    }
    if (action === 'play') {
      if (node.paused) playVideo(node)
      else node.pause()
    } else if (action === 'replay') {
      seekTo(0)
      playVideo(node)
    } else if (action === 'seek') seekTo(value)
    else if (action === 'seek-back') seekTo(node.currentTime - 5)
    else if (action === 'seek-forward') seekTo(node.currentTime + 5)
    else if (action === 'mute') node.muted = !node.muted
    else if (action === 'volume') setVolume(value)
    else if (action === 'volume-up') setVolume(node.volume + 0.1)
    else if (action === 'volume-down') setVolume(node.volume - 0.1)
  }, [])

  /** 媒体加载失败后去问服务端的具体原因。 */
  const onMediaError = useCallback(async () => {
    const attempt = failure.attempt
    setFailure({ key, attempt, error: { code: 'media_error', message: '正在读取失败原因…' } })
    const reason = await mediaFailure(url)
    setFailure({
      key, attempt,
      error: reason ?? { code: 'media_error', message: kind === 'video' ? '视频无法播放' : '图片无法显示' },
    })
  }, [key, url, kind, failure.attempt])

  useEffect(() => {
    /** 查看器快捷键。 */
    const onKeyDown = (event) => {
      const action = viewerShortcut(event, kind)
      if (!action) return
      if (action === 'close') {
        onClose()
        return
      }
      if (!item || isTyping(event.target)) return
      event.preventDefault?.()
      if (action === 'prev') onPrev()
      else if (action === 'next') onNext()
      else if (action === 'info') onToggleInfo?.()
      else if (kind === 'video') controlVideo(action)
      else transform(action)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [item, kind, onPrev, onNext, onClose, onToggleInfo, transform, controlVideo])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage?.addEventListener || kind !== 'image') return undefined
    /** 滚轮缩放，不让页面跟着滚。 */
    const onWheel = (event) => {
      event.preventDefault()
      if (event.deltaY) transform('zoom', -Math.sign(event.deltaY) * 0.15)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [kind, key, transform])

  /** 开始拖动图片。 */
  const startDrag = (event) => {
    if (kind !== 'image' || event.button !== 0) return
    event.preventDefault()
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: view.x, oy: view.y }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  /** 拖动中平移。 */
  const moveDrag = (event) => {
    const drag = dragRef.current
    if (!drag || drag.id !== event.pointerId) return
    transform('pan', { x: drag.ox + event.clientX - drag.x, y: drag.oy + event.clientY - drag.y })
  }
  /** 结束拖动。 */
  const endDrag = () => {
    dragRef.current = null
  }

  if (!item || index < 0) {
    return h('div', { className: 'wl-res-viewer', 'data-state': 'gone', role: 'dialog' },
      h('p', { className: 'wl-res-viewer-title' }, deleted ? '这条缓存已经删掉了' : '这条已经不在列表里了'),
      h('button', { type: 'button', className: 'wl-res-btn', 'data-action': 'close', onClick: onClose }, '关闭'))
  }

  const isVideo = kind === 'video'
  let media
  if (url === '') {
    media = h(EmptyState, { text: '这条拼不出媒体地址', hint: '关掉之后再点开一次。' })
  } else if (failure.error) {
    media = h('div', { className: 'wl-res-viewer-failure', onPointerDown: (event) => event.stopPropagation() },
      h(FailureReport, {
        error: failure.error, title: isVideo ? '视频加载失败' : '图片加载失败', className: 'wl-report-inline',
        onRetry: () => setFailure({ key, attempt: failure.attempt + 1, error: null }),
      }))
  } else if (isVideo) {
    media = h(VideoStage, { key: `${key}:${failure.attempt}`, url, state: video, videoRef, onState: patchVideo, onAction: controlVideo, onError: onMediaError })
  } else {
    media = h('div', {
      className: 'wl-res-viewer-canvas',
      style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale}) rotate(${view.rotate}deg)` },
    }, h('img', {
      key: `${key}:${failure.attempt}`, className: 'wl-res-viewer-media', src: url,
      alt: `${item.name} 的图片`, draggable: false, onError: onMediaError,
    }))
  }

  return h('div', {
    className: 'wl-res-viewer', 'data-state': 'open', 'data-media-kind': kind,
    role: 'dialog', 'aria-modal': 'true', 'aria-label': isVideo ? '视频播放' : '图片查看',
  },
    h('header', { className: 'wl-res-viewer-bar' },
      h('span', { className: 'wl-res-viewer-title', title: item.name }, item.name),
      h('span', { className: 'wl-res-viewer-count', 'data-position': `${index + 1}/${count}` },
        `${index + 1} / ${count}${hasMore ? '+' : ''}`),
      isVideo ? null : h(ImageTools, { view, onAction: transform }),
      url ? h('a', {
        className: 'wl-res-icon-button', href: url, download: '', title: '下载', 'aria-label': '下载', 'data-action': 'download',
      }, h(ResIcon, { name: 'Download' })) : null,
      h(IconButton, {
        icon: 'Info', label: '资源信息 (I)', 'data-action': 'toggle-info',
        'aria-pressed': info ? 'true' : 'false', onClick: onToggleInfo,
      }),
      h(IconButton, { icon: 'close', label: '关闭 (Esc)', 'data-action': 'close', onClick: onClose })),
    h('div', { className: 'wl-res-viewer-body' },
      h('div', { className: 'wl-res-viewer-main' },
        h('div', {
          ref: stageRef,
          className: 'wl-res-viewer-stage',
          onPointerDown: startDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onDoubleClick: isVideo ? undefined : () => transform('reset'),
        }, media),
        h('button', {
          type: 'button', className: 'wl-res-viewer-nav', 'data-action': 'prev',
          disabled: index <= 0, title: '上一张 (←)', 'aria-label': '上一张', onClick: onPrev,
        }, h(ResIcon, { name: 'left', size: 22 })),
        h('button', {
          type: 'button', className: 'wl-res-viewer-nav', 'data-action': 'next',
          disabled: index >= count - 1 && !hasMore, title: '下一张 (→)', 'aria-label': '下一张', onClick: onNext,
        }, h(ResIcon, { name: 'right', size: 22 }))),
      info ? h(InfoPanel, { item, onClose: onToggleInfo }) : null),
    deleteError ? h(FailureReport, {
      error: deleteError, title: '没能删掉这条缓存', retryLabel: '再试一次',
      onRetry: () => onDelete(item), className: 'wl-report-inline',
    }) : null,
    h('footer', { className: 'wl-res-viewer-foot' },
      h('span', { className: 'wl-res-viewer-hint' },
        isVideo ? '空格 播放/暂停 · M 静音 · Shift+←/→ 快退快进 · ←/→ 切换' : '滚轮缩放 · 拖动平移 · 双击复位 · R 旋转 · ←/→ 切换'),
      h('button', { type: 'button', className: 'wl-res-btn', 'data-action': 'jump', onClick: () => onJump(item) },
        h(ResIcon, { name: 'chat', size: 14 }), '跳到原会话'),
      h('button', {
        type: 'button', className: 'wl-res-btn wl-res-danger', 'data-action': 'delete', disabled: deleting,
        title: '只删除本插件的解密缓存，微信原文件不动', onClick: () => onDelete(item),
      }, h(ResIcon, { name: 'Trash2', size: 14 }), deleting ? '删除中…' : '删除缓存')))
}
