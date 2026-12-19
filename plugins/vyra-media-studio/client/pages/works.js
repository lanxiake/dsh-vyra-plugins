/**
 * 作品页：一篇作品从主题到发布都在一张卡里。
 *
 * 外壳传进来的 `focus` 决定显示列表还是详情：`null` 是列表，`'<id>'` 打开
 * 详情，`'<id>:review'` 打开详情的复盘页签（复盘页的「表现最好」会这样跳）。
 *
 * @module dsh-vyra-media-studio/client/pages/works
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Empty, Glyph, MiniCard, Pill, Segmented, TextInput } from '../ui/kit.js'
import { ResearchPill, STAGES, firstError, metricLine, shortDate, stageLabel } from '../ui/studio.js'
import { WorkDetail } from './work-detail.js'

const STAGE_FILTERS = [{ value: 'all', label: '全部' }, ...STAGES]

/** 阶段对应的卡片色调和图标，列表一眼看出进度。 */
const STAGE_STYLE = {
  idea: ['sky', 'bulb'],
  researched: ['lilac', 'search'],
  drafting: ['sand', 'pen'],
  published: ['mint', 'send'],
}

/**
 * 作品页。
 * @param {{ reload?: () => void, toast: (text: string, bad?: boolean) => void, go: Function, focus: string | null, onFocus: (focus: string | null) => void }} props
 */
export function WorksPage({ reload, toast, focus, onFocus }) {
  const [openId, openTab] = focus ? focus.split(':') : [null, null]
  if (openId) {
    return h(WorkDetail, {
      key: openId,
      id: openId,
      initialTab: openTab || 'refs',
      toast,
      reload,
      onBack: () => onFocus(null),
    })
  }
  return h(WorkList, { reload, toast, onOpen: (id) => onFocus(id) })
}

/**
 * 作品列表：按阶段筛选、搜索、新建；有研究中的作品时定时刷新。
 * @param {{ reload?: () => void, toast: Function, onOpen: (id: string) => void }} props
 */
function WorkList({ reload, toast, onOpen }) {
  const [items, setItems] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [stage, setStage] = useState('all')
  const [q, setQ] = useState('')
  const [topic, setTopic] = useState('')

  const load = useCallback(async () => {
    const answer = await get('/works', { stage: stage === 'all' ? '' : stage, q: q.trim() })
    if (answer?.ok) setItems(answer.items)
    else toast(firstError(answer, '作品没读出来，刷新一下再试'), true)
    setLoaded(true)
  }, [stage, q, toast])

  useEffect(() => { load() }, [load])

  const researching = items.some((item) => item.research.status === 'running')
  useEffect(() => {
    if (!researching) return undefined
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [researching, load])

  /** 只填一个主题就建一篇作品，然后打开它。 */
  const create = async () => {
    if (!topic.trim()) return
    const answer = await post('/works', { topic })
    if (!answer?.ok) {
      toast(firstError(answer, '没建成，再试一次'), true)
      return
    }
    setTopic('')
    reload?.()
    onOpen(answer.item.id)
  }

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { gap: 8, marginBottom: 16 } },
      h(Segmented, { value: stage, options: STAGE_FILTERS, onChange: setStage }),
      h('div', { style: { width: 200 } },
        h(TextInput, { value: q, onChange: setQ, placeholder: '搜作品', 'aria-label': '搜作品' })),
      h('span', { className: 'ms-spacer' }),
      h('div', { style: { width: 240 } },
        h(TextInput, {
          value: topic,
          onChange: setTopic,
          placeholder: '直接写个主题新建',
          'aria-label': '新作品主题',
          onKeyDown: (event) => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) create()
          },
        })),
      h(Button, { variant: 'primary', onClick: create, disabled: !topic.trim() }, '新建作品'),
    ),
    !loaded
      ? h(Empty, null, '载入中…')
      : items.length === 0
        ? h(Empty, { icon: '✎' }, stage === 'all' && !q.trim()
          ? '还没有作品。去「灵感」页把一条想法变成作品，或者在右上角直接写个主题新建'
          : '没有符合条件的作品，换个阶段或关键词')
        : h('div', { className: 'ms-cardgrid-sm' },
          items.map((item) => h(WorkCard, { key: item.id, item, onOpen: () => onOpen(item.id) }))),
  )
}

/**
 * 列表里的一张作品小卡：整张卡都能点开。
 * @param {{ item: object, onOpen: () => void }} props
 */
function WorkCard({ item, onOpen }) {
  const metrics = metricLine(item.review?.metrics)
  const [tone, icon] = STAGE_STYLE[item.stage] ?? STAGE_STYLE.idea
  return h(MiniCard, {
    tone,
    icon: h(Glyph, { name: icon, size: 17 }),
    title: item.title || item.topic,
    meta: [
      h(Pill, { key: 'stage', tone: item.stage === 'published' ? 'ok' : undefined }, stageLabel(item.stage)),
      h(ResearchPill, { key: 'research', research: item.research }),
    ],
    titleAttr: '点击打开作品',
    onClick: onOpen,
    footer: [
      h('span', { key: 'refs', className: 'ms-muted' }, `参考 ${item.references.length} 篇，${shortDate(item.updatedAt)} 更新`),
      h('span', { key: 'go', className: 'ms-mini-go' }, '打开作品 →'),
    ],
  },
  item.title ? h('div', { className: 'ms-muted ms-mini-text' }, `主题：${item.topic}`) : null,
  metrics ? h('div', { style: { fontWeight: 600, color: 'var(--gh-ink)' } }, metrics) : null,
  )
}
