/**
 * 内容决策的外壳：导航、标题、使用指引和页面区域。
 *
 * 一共四页，没有前置门槛：打开就是灵感页，什么都没设置也能直接记。导航上的
 * 数字来自 `/overview`，页面改了数据就调 `reload`，不需要轮询。
 *
 * @module dsh-vyra-media-studio/client/app
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get } from './api.js'
import { CloudLayer, Button, Dot, Empty, Glyph, Styles, useToast } from './ui/kit.js'
import { GuideDialog } from './ui/guide.js'
import { AssistantPanel } from './panel/panel.js'
import { InspirePage } from './pages/inspire.js'
import { WorksPage } from './pages/works.js'
import { RetroPage } from './pages/retro.js'
import { SettingsPage } from './pages/settings.js'

/** 导航。`count` 是 `/overview` 里 counts 的字段，非零时显示在右边。 */
const NAV = [
  { id: 'inspire', label: '灵感', icon: 'spark', tone: 'mint', count: 'fresh' },
  { id: 'works', label: '作品', icon: 'pen', tone: 'sky', count: 'drafting' },
  { id: 'retro', label: '复盘', icon: 'chart', tone: 'lilac' },
  { id: 'settings', label: '设置', icon: 'settings', tone: 'sand' },
]

/** 每页的标题和一句说明。 */
const TITLES = {
  inspire: ['灵感', '想到什么先记一句。要查资料的，打开旁边的「立即研究」'],
  works: ['作品', '每篇作品的参考、写作思路、正文和复盘都在一张卡里'],
  retro: ['复盘', '发出去的作品表现如何，学到的经验记在这里'],
  settings: ['设置', '写给谁、什么风格、去哪里搜，填一次就行'],
}

const PAGE_ICONS = {
  inspire: ['spark', 'mint'],
  works: ['pen', 'sky'],
  retro: ['chart', 'lilac'],
  settings: ['settings', 'sand'],
}

/**
 * 宿主挂进 `main` 插槽的根组件。
 * @param {{ SessionProvider?: unknown, renderFactorySlot?: unknown, sessions?: unknown }} props
 */
export function MediaStudioApp({ SessionProvider, renderFactorySlot, sessions }) {
  const [page, setPage] = useState('inspire')
  const [focus, setFocus] = useState(null)
  const [counts, setCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [guideOpen, setGuideOpen] = useState(false)
  const toast = useToast()

  const reload = useCallback(async () => {
    const next = await get('/overview')
    if (next?.ok) setCounts(next.counts)
    else if (next?.errors) toast.show(next.errors[0], true)
    setLoading(false)
  }, [toast])

  useEffect(() => { reload() }, [reload])

  /** 切换页面，可以带上要打开的对象（例如作品 id）。 */
  const go = useCallback((next, target = null) => {
    setFocus(target)
    setPage(next)
  }, [])

  /** 渲染当前页。 */
  const renderPage = () => {
    const shared = { reload, toast: toast.show, go }
    if (page === 'inspire') return h(InspirePage, shared)
    if (page === 'works') return h(WorksPage, { ...shared, focus, onFocus: setFocus })
    if (page === 'retro') return h(RetroPage, shared)
    if (page === 'settings') return h(SettingsPage, shared)
    return h('div', { className: 'ms-page' }, h(Empty, null, '这一页不存在，点左边菜单换一页'))
  }

  const [title, subtitle] = TITLES[page] ?? ['内容决策', '']
  const [pageIcon, pageTone] = PAGE_ICONS[page] ?? ['spark', 'mint']

  return h('div', { className: 'ms-root' },
    h(Styles),
    h(CloudLayer),
    // 助手从这里渲染而不是从 overlay 注册渲染：只有这棵树拿得到宿主给的 SessionProvider。
    h(AssistantPanel, { SessionProvider, renderFactorySlot, sessions }),
    h('div', { className: 'ms-toolbar' },
      h('div', { className: 'ms-titleblock', style: { minWidth: 0 } },
        h('span', { className: 'ms-titleicon', 'data-tone': pageTone, 'aria-hidden': 'true' }, h(Glyph, { name: pageIcon, size: 22 })),
        h('div', { style: { minWidth: 0 } },
          h('h1', null, title),
          h('div', { className: 'ms-sub' }, subtitle),
        ),
      ),
      h('span', { className: 'ms-spacer' }),
      counts.researching
        ? h('span', {
          className: 'ms-muted',
          style: { display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' },
        }, h(Dot, { tone: 'info' }), `研究中 ${counts.researching} 篇`)
        : null,
      h(Button, {
        variant: 'guide',
        small: true,
        icon: '?',
        onClick: () => setGuideOpen(true),
        title: '打开使用指引',
      }, '使用指引'),
    ),
    h('div', { className: 'ms-body', style: { display: 'flex', gap: 24, alignItems: 'flex-start' } },
      h('nav', { className: 'ms-nav', style: { flex: '0 0 auto', position: 'sticky', top: 0, alignSelf: 'flex-start' } },
        NAV.map((item) => h('button', {
          key: item.id,
          type: 'button',
          className: 'ms-nav-item',
          'aria-current': page === item.id ? 'true' : 'false',
          onClick: () => go(item.id),
        },
        h('span', { className: 'ms-navicon', 'data-tone': item.tone }, h(Glyph, { name: item.icon, size: 17 })),
        h('span', { className: 'ms-truncate' }, item.label),
        item.count && counts[item.count]
          ? h('span', { className: 'ms-navcount' }, String(counts[item.count]))
          : null,
        )),
        h('div', { className: 'ms-navguide' },
          h('button', {
            type: 'button',
            className: 'ms-nav-item',
            'aria-current': 'false',
            onClick: () => setGuideOpen(true),
          },
          h('span', { className: 'ms-navicon', 'data-tone': 'sand' }, h(Glyph, { name: 'book', size: 17 })),
          h('span', { className: 'ms-truncate' }, '使用指引'),
          ),
        ),
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        loading ? h(Empty, null, '载入中…') : renderPage()),
    ),
    guideOpen ? h(GuideDialog, { onClose: () => setGuideOpen(false), go }) : null,
    toast.node,
  )
}
