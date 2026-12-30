// 备份页自用的线性图标（24 网格）。公共图标表里没有下载以外的这一组，所以放在本页目录里。
import { h } from '../../react.js'

/** 每个图标由若干条路径组成。 */
const PATHS = {
  create: ['M12 3v12', 'm7 10 5 5 5-5', 'M4 17v3h16v-3'],
  load: ['M12 15V3', 'm7 8 5-5 5 5', 'M4 17v3h16v-3'],
  archive: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M10 4v1', 'M12 6v1', 'M10 8v1', 'M12 10v1', 'M10 13h3v4h-3z'],
  image: ['M3 5h18v14H3z', 'm3 16 5-5 4 4 3-3 6 6', 'M15 9h.01'],
  video: ['M3 6h12v12H3z', 'm15 10 6-3v10l-6-3'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  status: ['M3 4h18v4H3z', 'M5 8v12h14V8', 'M12 17v-6', 'm9.5 13.5 2.5-2.5 2.5 2.5'],
  store: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
  table: ['M4 4h16v16H4z', 'M4 10h16', 'M10 10v10'],
  rows: ['M4 6h16', 'M4 12h16', 'M4 18h10'],
}

/**
 * 画一个备份页图标，颜色跟随 currentColor。
 * @param {{ name: string, size?: number }} props
 */
export function BackupIcon({ name, size = 16 }) {
  const paths = PATHS[name] ?? []
  return h('svg', {
    className: 'wl-bak-icon',
    'data-bak-icon': name,
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }, paths.map((d) => h('path', { key: d, d })))
}
