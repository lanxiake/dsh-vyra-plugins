// 顶/底两栏的横向胶囊导航。
//
// 选中项实心（`aria-current="page"`），其余透明、悬停变浅——样式都在 `styles.css`，
// 这里只管结构与可访问性（`role="tablist"` + 方向键左右移动）。
import { h, useCallback } from '../react.js'
import { PAGES } from './pages.js'

/** 某一栏的页面，已按 `order` 排好。 */
export function pagesOf(zone) {
  return PAGES.filter((page) => page.zone === zone)
}

/**
 * @param {object} props
 * @param {'top'|'bottom'} props.zone 哪一栏
 * @param {string} props.active 当前页 id
 * @param {(id: string) => void} props.onSelect 点了某一页
 */
export function Nav({ zone, active, onSelect }) {
  const pages = pagesOf(zone)

  // 左右方向键在胶囊之间移动（与宿主 tablist 的键盘习惯一致）。
  const onKeyDown = useCallback((event) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    const index = pages.findIndex((page) => page.id === active)
    if (index < 0) return
    event.preventDefault()
    const next = pages[(index + step + pages.length) % pages.length]
    onSelect(next.id)
  }, [active, onSelect, pages])

  return h('div', {
    className: 'wl-nav',
    role: 'tablist',
    'aria-label': zone === 'top' ? '看微信' : '算数据与产出',
    onKeyDown,
  }, pages.map((page) => h('button', {
    key: page.id,
    type: 'button',
    role: 'tab',
    className: 'wl-nav-item',
    'aria-current': page.id === active ? 'page' : undefined,
    'aria-selected': page.id === active,
    'data-page': page.id,
    title: page.label,
    onClick: () => onSelect(page.id),
  }, page.label)))
}
