/**
 * 灵感页：想到什么先记一句。
 *
 * 输入框按回车就入库，只有内容是必填的。旁边的「立即研究」开关打开时，
 * 记下的同时会建一篇作品并在后台开始研究。开关状态存在本机，下次打开
 * 还是上次的选择；从没选过时用设置里的默认值。
 *
 * @module dsh-vyra-media-studio/client/pages/inspire
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, Empty, Field, Glyph, MiniCard, Pill, TextInput } from '../ui/kit.js'
import { firstError, shortDate } from '../ui/studio.js'

const AUTO_KEY = 'media-studio:auto-research'

/** 读取上次选的「立即研究」开关；没选过或读不了时返回 null。 */
function readStoredAuto() {
  try {
    const value = localStorage.getItem(AUTO_KEY)
    return value === null ? null : value === '1'
  } catch {
    return null
  }
}

/** 记住「立即研究」开关；存不了（隐私模式等）就算了。 */
function storeAuto(value) {
  try {
    localStorage.setItem(AUTO_KEY, value ? '1' : '0')
  } catch {
    // 本机存储不可用时只影响下次打开的默认值。
  }
}

/**
 * 灵感页。
 * @param {{ reload?: () => void, toast: (text: string, bad?: boolean) => void, go: (page: string, focus?: string) => void }} props
 */
export function InspirePage({ reload, toast, go }) {
  const [items, setItems] = useState([])
  const [tags, setTags] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState({ q: '', tag: '' })
  const [text, setText] = useState('')
  const [extra, setExtra] = useState({ link: '', tags: '' })
  const [showExtra, setShowExtra] = useState(false)
  const [auto, setAuto] = useState(() => readStoredAuto() ?? false)
  const [saving, setSaving] = useState(false)
  const [related, setRelated] = useState({})

  useEffect(() => {
    if (readStoredAuto() !== null) return undefined
    let alive = true
    get('/settings').then((answer) => {
      if (alive && answer?.ok) setAuto(answer.settings.research.autoDefault)
    })
    return () => { alive = false }
  }, [])

  const load = useCallback(async () => {
    const answer = await get('/inspirations', { q: filter.q.trim(), tag: filter.tag })
    if (answer?.ok) {
      setItems(answer.items)
      setTags(answer.tags)
    } else {
      toast(firstError(answer, '灵感没读出来，刷新一下再试'), true)
    }
    setLoaded(true)
  }, [filter, toast])

  useEffect(() => { load() }, [load])

  /** 切换「立即研究」并记住选择。 */
  const toggleAuto = () => {
    const next = !auto
    setAuto(next)
    storeAuto(next)
  }

  /** 记下一条灵感；开关打开时顺便开始研究。 */
  const submit = async () => {
    if (!text.trim() || saving) return
    setSaving(true)
    const answer = await post('/inspirations', { text, link: extra.link, tags: extra.tags, research: auto })
    setSaving(false)
    if (!answer?.ok) {
      toast(firstError(answer, '这条没记上，再试一次'), true)
      return
    }
    setText('')
    setExtra({ link: '', tags: '' })
    if (answer.errors?.length) toast(`灵感记下了，但研究没开始：${answer.errors[0]}`, true)
    else toast(auto ? '记下了，研究已经开始，去「作品」里看进度' : '记下了')
    load()
    reload?.()
  }

  /** 回车提交；输入法组字时的回车不算。 */
  const onKeyDown = (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent?.isComposing) return
    event.preventDefault()
    submit()
  }

  /** 把灵感变成作品并打开它。 */
  const toWork = async (item, research) => {
    const answer = await post(`/inspirations/${item.id}/work`, { research })
    if (!answer?.ok) {
      toast(firstError(answer, '没能建成作品，稍后再试'), true)
      return
    }
    reload?.()
    go('works', answer.item.id)
  }

  /** 找和这条相近的灵感，再点一次收起。 */
  const toggleRelated = async (item) => {
    if (related[item.id]) {
      setRelated(({ [item.id]: _, ...rest }) => rest)
      return
    }
    const answer = await get(`/inspirations/${item.id}/related`)
    if (!answer?.ok) {
      toast(firstError(answer, '没找到相似的灵感'), true)
      return
    }
    setRelated((current) => ({ ...current, [item.id]: answer.items }))
  }

  /** 删除一条灵感，删前确认。 */
  const remove = async (item) => {
    if (!window.confirm('删掉这条灵感？已经建好的作品不受影响。')) return
    const answer = await del(`/inspirations/${item.id}`)
    if (!answer?.ok) {
      toast(firstError(answer, '没删掉，刷新一下再试'), true)
      return
    }
    load()
    reload?.()
  }

  const filtered = filter.q.trim() !== '' || filter.tag !== ''

  return h('div', { className: 'ms-page' },
    h(Card, { tone: 'mint', className: 'ms-compose-card' },
      h('div', { className: 'ms-stack', style: { gap: 12 } },
        h('div', { className: 'ms-composehead' },
          h('span', { className: 'ms-compose-icon', 'aria-hidden': 'true' }, h(Glyph, { name: 'spark', size: 20 })),
          h('div', { className: 'ms-composecopy' },
            h('div', { className: 'ms-composetitle' }, '今天想写点什么？'),
            h('div', { className: 'ms-muted' }, '一句话就行，按回车记下；想查资料就打开旁边的「立即研究」'),
          ),
        ),
        h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h(TextInput, {
              value: text,
              onChange: setText,
              onKeyDown,
              placeholder: '想到什么写一句，按回车记下',
              'aria-label': '新灵感',
            })),
          h('button', {
            type: 'button',
            className: 'ms-chip',
            'aria-pressed': auto,
            title: '打开后，记下的同时开始搜同类内容并整理写作思路',
            onClick: toggleAuto,
          }, auto ? '✓ 立即研究' : '立即研究'),
          h(Button, { variant: 'primary', onClick: submit, disabled: saving || !text.trim() }, saving ? '记录中…' : '记下'),
        ),
        h('div', { className: 'ms-row', style: { gap: 8 } },
          h(Button, { variant: 'ghost', small: true, onClick: () => setShowExtra(!showExtra) },
            showExtra ? '收起' : '加链接和标签'),
          h('span', { className: 'ms-muted' }, auto ? '记下后会建一篇作品并开始研究' : '只记下，想研究时点开卡片'),
        ),
        showExtra
          ? h('div', { className: 'ms-grid two', style: { gap: 12 } },
            h(Field, { label: '相关链接', hint: '看到的好文章，研究时会读它' },
              h(TextInput, { value: extra.link, onChange: (link) => setExtra({ ...extra, link }), placeholder: 'https://' })),
            h(Field, { label: '标签', hint: '用逗号隔开' },
              h(TextInput, { value: extra.tags, onChange: (value) => setExtra({ ...extra, tags: value }), placeholder: '效率，小红书' })),
          )
          : null,
      ),
    ),
    h('div', { className: 'ms-row', style: { gap: 8, margin: '16px 0' } },
      h('div', { style: { width: 220 } },
        h(TextInput, {
          value: filter.q,
          onChange: (q) => setFilter({ ...filter, q }),
          placeholder: '搜灵感',
          'aria-label': '搜灵感',
        })),
      h('div', { className: 'ms-chips' },
        h('button', {
          type: 'button',
          className: 'ms-chip',
          'aria-pressed': filter.tag === '',
          onClick: () => setFilter({ ...filter, tag: '' }),
        }, '全部'),
        tags.map((entry) => h('button', {
          key: entry.tag,
          type: 'button',
          className: 'ms-chip',
          'aria-pressed': filter.tag === entry.tag,
          onClick: () => setFilter({ ...filter, tag: filter.tag === entry.tag ? '' : entry.tag }),
        }, `${entry.tag} ${entry.count}`)),
      ),
    ),
    !loaded
      ? h(Empty, null, '载入中…')
      : items.length === 0
        ? h(Empty, { icon: '✦' }, filtered
          ? '没有符合条件的灵感，换个关键词或点「全部」'
          : '还没有灵感。在上面输入框写一句想法，按回车就记下了')
        : h('div', { className: 'ms-cardgrid-sm' },
          items.map((item) => h(InspirationCard, {
            key: item.id,
            item,
            related: related[item.id],
            onWork: (research) => toWork(item, research),
            onOpenWork: () => go('works', item.workId),
            onRelated: () => toggleRelated(item),
            onRemove: () => remove(item),
          }))),
  )
}

/** 按内容固定选一个色调，卡片不会每次刷新换颜色。 */
function toneOf(item) {
  const tones = ['mint', 'sky', 'lilac', 'sand', 'blush']
  const seed = item.tags[0] || item.id || item.text || ''
  let sum = 0
  for (let i = 0; i < seed.length; i += 1) sum = (sum + seed.charCodeAt(i)) % 997
  return tones[sum % tones.length]
}

/**
 * 一条灵感：整张卡点开就是主操作，里面的小按钮管次要动作。
 * @param {{ item: object, related?: object[], onWork: (research: boolean) => void, onOpenWork: () => void, onRelated: () => void, onRemove: () => void }} props
 */
function InspirationCard({ item, related, onWork, onOpenWork, onRelated, onRemove }) {
  const open = item.workId ? onOpenWork : () => onWork(true)
  const actions = h('div', { className: 'ms-miniactions' },
    item.workId ? null : h(Button, { small: true, variant: 'ghost', onClick: () => onWork(false) }, '只建作品'),
    h(Button, { small: true, variant: 'ghost', onClick: onRelated }, related ? '收起相似' : '找相似'),
    h(Button, { small: true, variant: 'ghost', onClick: onRemove }, '删除'),
  )
  return h(MiniCard, {
    tone: toneOf(item),
    icon: h(Glyph, { name: 'quote', size: 17 }),
    title: item.text,
    meta: `${shortDate(item.createdAt)}，${item.workId ? '已建作品' : '未建作品'}`,
    titleAttr: item.workId ? '点击打开作品' : '点击变成作品并研究',
    onClick: open,
    className: 'ms-icard',
    footer: [actions, h('span', { key: 'go', className: 'ms-mini-go' }, item.workId ? '打开作品 →' : '开始研究 →')],
  },
  item.link
    ? h('a', { href: item.link, target: '_blank', rel: 'noreferrer' }, item.link)
    : null,
  item.tags.length
    ? h('div', { className: 'ms-chips' }, item.tags.map((tag) => h(Pill, { key: tag }, tag)))
    : null,
  related
    ? h('div', { className: 'ms-relatedbox' },
      h('div', { className: 'ms-muted' }, related.length ? '相近的灵感：' : '没有找到相近的灵感'),
      related.map((other) => h('div', { key: other.id, className: 'ms-relateditem' }, `• ${other.text}`)))
    : null,
  )
}
