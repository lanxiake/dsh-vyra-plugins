/**
 * 复盘页：发出去的作品表现如何，学到了什么。
 *
 * 上面是统计，中间是表现最好的几篇（点开直接到它的复盘页签），下面是经验库：
 * 这里记下的经验会在下次研究和写作时交给 AI 参考。
 *
 * @module dsh-vyra-media-studio/client/pages/retro
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, CardTitle, Empty, Glyph, MiniCard, Pill, Segmented, Stat, TextInput } from '../ui/kit.js'
import { firstError, metricLine, shortDate } from '../ui/studio.js'

const KIND_OPTIONS = [
  { value: 'keep', label: '值得保持' },
  { value: 'avoid', label: '下次避开' },
]

const TONES = ['mint', 'sky', 'lilac', 'sand', 'blush']

/** 按内容稳定选一个色调。 */
function toneFor(seed, offset = 0) {
  const text = String(seed ?? '')
  let sum = offset
  for (let i = 0; i < text.length; i += 1) sum = (sum + text.charCodeAt(i)) % 997
  return TONES[sum % TONES.length]
}

/**
 * 复盘页。
 * @param {{ toast: Function, go: (page: string, focus?: string) => void }} props
 */
export function RetroPage({ toast, go }) {
  const [data, setData] = useState(null)
  const [lessons, setLessons] = useState([])
  const [kind, setKind] = useState('keep')
  const [text, setText] = useState('')

  const load = useCallback(async () => {
    const [overview, lessonList] = await Promise.all([get('/overview'), get('/lessons')])
    if (overview?.ok) setData(overview)
    else toast(firstError(overview, '复盘数据没读出来，刷新一下再试'), true)
    if (lessonList?.ok) setLessons(lessonList.items)
  }, [toast])

  useEffect(() => { load() }, [load])

  /** 手动记一条经验。 */
  const addLesson = async () => {
    const answer = await post('/lessons', { text, kind })
    if (!answer?.ok) {
      toast(firstError(answer, '没记上，再试一次'), true)
      return
    }
    setText('')
    toast(answer.duplicate ? '经验库里已经有这条了' : '记下了')
    load()
  }

  /** 删除一条经验。 */
  const removeLesson = async (lesson) => {
    const answer = await del(`/lessons/${lesson.id}`)
    if (!answer?.ok) {
      toast(firstError(answer, '没删掉，刷新一下再试'), true)
      return
    }
    load()
  }

  if (!data) return h('div', { className: 'ms-page' }, h(Empty, null, '载入中…'))
  const { counts, averages } = data
  const openReview = (brief) => go('works', `${brief.id}:review`)

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-grid four', style: { gap: 12 } },
      h(Stat, {
        label: '记下的灵感',
        value: counts.inspirations,
        foot: `${counts.fresh} 条还没变成作品`,
        tone: 'mint',
        icon: h(Glyph, { name: 'spark', size: 16 }),
      }),
      h(Stat, {
        label: '作品',
        value: counts.works,
        foot: `写作中 ${counts.drafting} 篇`,
        tone: 'sky',
        icon: h(Glyph, { name: 'pen', size: 16 }),
      }),
      h(Stat, {
        label: '已发布',
        value: counts.published,
        foot: `经验 ${counts.lessons} 条`,
        tone: 'lilac',
        icon: h(Glyph, { name: 'send', size: 16 }),
      }),
      h(Stat, {
        label: '平均阅读/播放',
        value: averages.views ?? '没数据',
        foot: averages.likes === undefined ? '复盘里填了数据才有' : `平均点赞 ${averages.likes}`,
        tone: 'sand',
        icon: h(Glyph, { name: 'chart', size: 16 }),
      }),
    ),
    h('div', { className: 'ms-grid two', style: { gap: 12, alignItems: 'start' } },
      h(Card, {
        title: h(CardTitle, { icon: h(Glyph, { name: 'chart', size: 16 }), tone: 'mint' }, '表现最好的作品'),
        tone: 'mint',
      },
      data.best.length === 0
        ? h('div', { className: 'ms-muted' }, '还没有带数据的作品。在作品的「复盘」页填上阅读量，这里就会排出来')
        : h('div', { className: 'ms-stack', style: { gap: 8 } }, data.best.map((brief, index) => h(BriefRow, {
          key: brief.id,
          brief,
          rank: index + 1,
          onOpen: () => openReview(brief),
        })))),
      h(Card, {
        title: h(CardTitle, { icon: h(Glyph, { name: 'book', size: 16 }), tone: 'sand' }, '经验库'),
        tone: 'sand',
      },
      h('div', { className: 'ms-stack', style: { gap: 8 } },
        h(Segmented, { value: kind, options: KIND_OPTIONS, onChange: setKind }),
        h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h(TextInput, { value: text, onChange: setText, placeholder: '比如：标题带数字点击更高' })),
          h(Button, { onClick: addLesson, disabled: !text.trim() }, '记下'),
        ),
        lessons.length === 0
          ? h('div', { className: 'ms-muted' }, '还没有经验。复盘时让 AI 提炼，或者在上面手动记一条')
          : lessons.map((lesson) => h(MiniCard, {
            key: lesson.id,
            tone: lesson.kind === 'keep' ? 'mint' : 'blush',
            icon: h(Glyph, { name: lesson.kind === 'keep' ? 'check' : 'ban', size: 16 }),
            title: lesson.text,
            meta: h(Pill, { tone: lesson.kind === 'keep' ? 'ok' : 'warn' }, lesson.kind === 'keep' ? '值得保持' : '下次避开'),
            footer: [
              h('span', { key: 'spacer', className: 'ms-spacer' }),
              h(Button, { key: 'del', small: true, variant: 'ghost', onClick: () => removeLesson(lesson) }, '删除'),
            ],
          }))),
      )),
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'send', size: 16 }), tone: 'lilac' }, `已发布（${data.published.length}）`),
      tone: 'sky',
      style: { marginTop: 0 },
    },
      data.published.length === 0
        ? h(Empty, { icon: '◔' }, '还没有发布过的作品。作品发出去后，在它的「复盘」页填上数据，这里就会出现')
        : h('div', { className: 'ms-cardgrid-sm' },
          data.published.map((brief) => h(BriefRow, {
            key: brief.id,
            brief,
            onOpen: () => openReview(brief),
          }))),
    ),
  )
}

/**
 * 一张作品摘要小卡：标题、平台、日期、数据和总结；整张卡点开看复盘。
 * @param {{ brief: object, rank?: number, onOpen: () => void }} props
 */
function BriefRow({ brief, rank, onOpen }) {
  const metrics = metricLine(brief.metrics)
  const tone = rank ? TONES[(rank - 1) % TONES.length] : toneFor(brief.id)
  const meta = [brief.platform, shortDate(brief.publishedAt), metrics].filter(Boolean).join('，') || '没填数据'
  return h(MiniCard, {
    tone,
    icon: rank ? h('span', { className: 'ms-rank' }, String(rank)) : h(Glyph, { name: 'quote', size: 17 }),
    title: brief.title || brief.topic,
    meta,
    titleAttr: '点击看这篇的复盘',
    onClick: onOpen,
    footer: h('span', { className: 'ms-mini-go' }, '看复盘 →'),
  },
  brief.summary ? h('div', { className: 'ms-mini-text' }, brief.summary) : null,
  )
}
