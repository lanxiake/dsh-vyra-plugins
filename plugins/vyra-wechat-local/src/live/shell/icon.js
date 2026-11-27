// 左侧栏「微信 Live」那一行的图标。
//
// 沿用设置页的微信气泡造型，但按宿主普通图标的口径画：16×16 矢量、1px 描边、
// `currentColor`（跟随侧栏前景色与传入的尺寸），不画彩色底。
import { h } from '../react.js'

export function LiveIcon({ size = 16 }) {
  return h('svg', {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    'aria-hidden': true,
  },
    h('path', {
      d: 'M2 3.75h12v8H6.75L3.5 14.5v-2.75H2z',
      stroke: 'currentColor',
      strokeWidth: 1,
      strokeLinejoin: 'round',
    }),
    h('path', { d: 'M5 6.75h6M5 9.25h3.5', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'round' }))
}
