// 导出页顶部栏：导出路径、打开目录、目录结构 A/B/C、全局配置。
import { h } from '../../react.js'
import { XpIcon } from './icons.js'

/** 没读到 Host 清单时兜底的三种目录结构。 */
const FALLBACK_LAYOUTS = [
  { id: 'type', label: 'A（类型分目录）' },
  { id: 'session', label: 'B（文本根目录 + 媒体按会话）' },
  { id: 'by-session', label: 'C（按会话分目录）' },
]

/** 导出路径显示 + 打开目录按钮；点路径本身进入修改。 */
export function PathField({ root, loading, onEdit, onReveal, revealBusy, action = 'reveal-root' }) {
  return h('div', { className: 'wl-xp2-path' },
    h('button', {
      type: 'button',
      className: 'wl-xp2-path-value',
      'data-action': 'edit-path',
      title: root ? `${root}（点击修改）` : '修改导出路径',
      disabled: loading === true,
      onClick: () => onEdit?.(),
    },
      h(XpIcon, { name: 'folder' }),
      h('span', { className: 'wl-xp2-path-text' }, root || (loading ? '正在读取导出路径…' : '默认目录 ~/Documents/微信 Live'))),
    h('button', {
      type: 'button',
      className: 'wl-xp2-icon-btn',
      'data-action': action,
      title: '打开导出目录',
      'aria-label': '打开导出目录',
      disabled: revealBusy === true,
      onClick: () => onReveal?.(),
    }, h(XpIcon, { name: 'external', size: 14 })))
}

/** 导出页顶部栏。 */
export function ExportPathBar({ settings, loading, saving, error, note, root, revealBusy, onEdit, onReveal, onLayout, onSettings }) {
  const layouts = Array.isArray(settings?.layouts) && settings.layouts.length > 0 ? settings.layouts : FALLBACK_LAYOUTS
  const current = settings?.layout ?? ''
  return h('div', { className: 'wl-xp2-topbar' },
    h('div', { className: 'wl-xp2-topbar-main' },
      h('div', { className: 'wl-xp2-group' },
        h('span', { className: 'wl-xp2-label' }, '导出路径'),
        h(PathField, { root, loading, onEdit, onReveal, revealBusy })),
      h('div', { className: 'wl-xp2-group' },
        h('span', { className: 'wl-xp2-label' }, '目录结构'),
        h('div', { className: 'wl-xp2-segment', role: 'group', 'aria-label': '目录结构' },
          layouts.map((item) => h('button', {
            key: item.id,
            type: 'button',
            className: 'wl-xp2-seg',
            'data-layout': item.id,
            title: item.hint ?? item.label,
            'aria-pressed': item.id === current ? 'true' : 'false',
            disabled: saving === true || !settings,
            onClick: () => { if (item.id !== current) onLayout?.(item.id) },
          }, item.label)))),
      h('button', {
        type: 'button',
        className: 'wl-xp2-ghost',
        'data-action': 'open-settings',
        onClick: () => onSettings?.(),
      }, h(XpIcon, { name: 'settings' }), '全局配置')),
    error || note
      ? h('p', { className: 'wl-xp2-note', 'data-tone': error ? 'bad' : 'muted', role: 'status' }, error || note)
      : null)
}
