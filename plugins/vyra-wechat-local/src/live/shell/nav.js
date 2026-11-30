// 顶栏 / 底栏的横向导航：`zone === 'top'` 六项、`zone === 'bottom'` 五项，各自按 `order` 排好。
//
// 选中项的**唯一来源**是 `aria-current="page"`；样式全在 `styles.css`，这里只管结构与
// 可访问性（`role="tablist"` + 左右方向键移动，与横向导航的键盘习惯一致）。
//
// 曾经被改成「左侧竖向导航（WeFlow 版式）」，那是错的：用户要的是顶栏 6 项 + 底栏 5 项，
// 内容区占满中间。`'all'` 仍然保留给「不分区、一把列出全部 11 项」的调用方（调试用），
// 但面板本身只用 `'top'` / `'bottom'` 两栏。
//
// **两栏都水平居中**（用户第二轮反馈第 2 条）：导航条本来靠左排，现在由它自己
// `justify-content: center` 居中，外壳只负责给它一条够宽的位置。这样即使某一侧
// （顶栏左侧的收起按钮、底栏右侧的状态灯）宽度不对称，导航也是相对**整条栏**居中的。
import { h } from '../react.js'
import { pagesOf } from './pages.js'

export { pagesOf }

/**
 * @param {object} props
 * @param {'top'|'bottom'|'all'} props.zone 哪一栏
 * @param {string} props.active 当前页 id
 * @param {(id: string) => void} props.onSelect 点了某一页
 */
export function Nav({ zone, active, onSelect }) {
  const pages = pagesOf(zone)

  // 左右方向键在条目之间移动（横向 tablist 的键盘习惯；宿主自己的 tablist 也是左右键）。
  // 不做 useCallback：`pages` 每次渲染都会新建数组，包起来也换不来稳定的引用。
  const onKeyDown = (event) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    const index = pages.findIndex((page) => page.id === active)
    if (index < 0) return
    event.preventDefault()
    onSelect(pages[(index + step + pages.length) % pages.length].id)
  }

  return h('div', {
    className: 'wl-nav',
    role: 'tablist',
    'aria-label': zone === 'bottom' ? '算数据与产出' : '看微信',
    'aria-orientation': 'horizontal',
    // 「居中」是导航自己的属性（见文件头末段）：样式里 `.wl-nav { justify-content: center }`。
    'data-zone': zone,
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
  }, h('span', { className: 'wl-nav-label' }, page.label))))
}
