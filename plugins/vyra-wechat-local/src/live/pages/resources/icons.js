// 资源浏览页用到、而共用图标表里没有的几个线条图标。
import { h } from '../../react.js'
import { Icon, ICON_NAMES } from '../../components/icon.js'

/** 额外图标的路径（24×24 视口）。 */
const LOCAL_PATHS = {
  user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
  zoomIn: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'm21 21-4.3-4.3', 'M11 8v6', 'M8 11h6'],
  zoomOut: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'm21 21-4.3-4.3', 'M8 11h6'],
  rotateCw: ['M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8', 'M21 3v5h-5'],
  rotateCcw: ['M3 12a9 9 0 1 0 9-9c-2.5 0-4.9 1-6.7 2.7L3 8', 'M3 3v5h5'],
  play: ['M7 4v16l13-8z'],
  pause: ['M7 5h3v14H7z', 'M14 5h3v14h-3z'],
  volume: ['M11 5 6 9H2v6h4l5 4z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'],
  mute: ['M11 5 6 9H2v6h4l5 4z', 'm22 9-6 6', 'm16 9 6 6'],
  chat: ['M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12z'],
}

/** 画一个资源页图标：先找本页的线条图标，否则交给共用的 `Icon`。 */
export function ResIcon({ name, size = 16, spin = false }) {
  const className = spin ? 'wl-res-icon wl-res-spin' : 'wl-res-icon'
  const paths = LOCAL_PATHS[name]
  if (!paths) return ICON_NAMES.includes(name) ? h(Icon, { name, size, className }) : null
  return h('svg', {
    className,
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }, paths.map((d) => h('path', { key: d, d })))
}

/** 只有图标的按钮：`label` 同时作为悬停提示与读屏名称。 */
export function IconButton({ icon, label, size = 16, ...rest }) {
  return h('button', {
    type: 'button',
    className: 'wl-res-icon-button',
    title: label,
    'aria-label': label,
    ...rest,
  }, h(ResIcon, { name: icon, size }))
}
