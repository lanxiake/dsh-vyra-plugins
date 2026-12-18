/**
 * The teardown page: five layers on the left, the open layer on the right.
 *
 * The navigation carries a completion dot per layer, because the useful
 * question while filling one in is "what is still empty", and the page answers
 * it without the user counting fields. The structure layer's table is the one
 * place with row editing: a paragraph is a pair of debts, and the table is the
 * whole point of reading a piece this way.
 *
 * @module dsh-vyra-media-studio/client/pages/teardown
 */

import { createElement as h, useCallback, useEffect, useMemo, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import { Button, Card, Dialog, Empty, Field, PageIntro, Pill, Segmented, Select, TextArea, TextInput } from '../ui/kit.js'

/** The five layers, in reader order. */
const LAYERS = [
  { id: 'audience', label: '1 人群层' },
  { id: 'hook', label: '2 钩子层' },
  { id: 'structure', label: '3 结构层' },
  { id: 'action', label: '4 动作层' },
  { id: 'distribution', label: '5 分发层' },
]

const CREDIBILITY = [
  { value: 'reciprocity', label: '互惠' },
  { value: 'authority', label: '权威' },
  { value: 'social', label: '社会认同' },
  { value: 'other', label: '其它' },
]

const SIGNALS = [
  { value: 'click', label: '点击率' },
  { value: 'completion', label: '完读率' },
  { value: 'engagement', label: '互动率' },
]

const GAP_SIZE = [
  { value: 'small', label: '过小' },
  { value: 'right', label: '合适' },
  { value: 'wide', label: '过宽' },
]

const GAP_REAL = [
  { value: 'real', label: '真缺口' },
  { value: 'fake', label: '假缺口' },
]

/**
 * @param {{ state: object | null, reload: Function, toast: Function, focus?: string }} props
 */
/**
 * The original material, shown beside the layers being filled.
 *
 * A teardown is a set of claims about a piece of content — where the hook lands,
 * what the audience was meant to feel, which structure it borrows. Every one of
 * them is checkable only against the content itself, so the page shows it:
 * cover, title, author, and as much of the body as is useful, collapsed by
 * default because a 15,000-word article would bury the form.
 *
 * @param {{ source: object }} props
 */
function SourceCard({ source }) {
  const [expanded, setExpanded] = useState(false)
  const body = String(source.body ?? '')
  const long = body.length > 600
  const shown = expanded || !long ? body : `${body.slice(0, 600)}…`

  return h(Card, { title: '原文' },
    h('div', { style: { display: 'flex', gap: 12, alignItems: 'flex-start' } },
      source.cover
        ? h('img', {
          src: source.cover,
          alt: '',
          loading: 'lazy',
          style: {
            width: 96, height: 96, objectFit: 'cover', flex: '0 0 auto',
            borderRadius: 'var(--gh-radius-input)', background: 'var(--gh-wash)',
          },
          // A dead cover link must not leave a broken-image glyph in the form.
          onError: (event) => { event.currentTarget.style.display = 'none' },
        })
        : null,
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { fontSize: 14.5, fontWeight: 600, lineHeight: 1.5 } }, source.title || '(没有标题)'),
        h('div', { className: 'ms-muted', style: { fontSize: 12.5, marginTop: 4 } },
          [source.platform, source.author].filter(Boolean).join(' · ') || '来源未标注'),
        source.mediaUrl
          ? h('div', { style: { marginTop: 8 } },
            h('a', { href: source.mediaUrl, target: '_blank', rel: 'noreferrer', style: { fontSize: 12.5 } },
              '打开视频原文件'))
          : null,
      ),
    ),
    body
      ? h('div', {
        style: {
          marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--gh-line-soft)',
          fontSize: 13, lineHeight: 1.8, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          maxHeight: expanded ? 'none' : 260, overflow: 'auto',
        },
      }, shown)
      : h('div', { className: 'ms-muted', style: { marginTop: 10, fontSize: 12.5 } },
        '这条没有正文（视频类通常如此）。拆解请对照封面和原视频。'),
    long
      ? h('div', { style: { marginTop: 8 } },
        h(Button, { small: true, onClick: () => setExpanded((value) => !value) },
          expanded ? '收起正文' : `展开全文（${body.length} 字）`))
      : null,
    source.url
      ? h('div', { style: { marginTop: 8 } },
        h('a', { href: source.url, target: '_blank', rel: 'noreferrer', style: { fontSize: 12.5 } },
          '在原站打开'))
      : null,
  )
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, focus?: string, go?: Function }} props
 */
export function TeardownPage({ state, reload, toast, focus, go }) {
  const accountId = state?.activeAccountId ?? null
  const [items, setItems] = useState([])
  const [currentId, setCurrentId] = useState(null)
  const [layer, setLayer] = useState('audience')
  const [draft, setDraft] = useState(null)
  const [personas, setPersonas] = useState([])
  const [splitOpen, setSplitOpen] = useState(false)

  const load = useCallback(async () => {
    if (!accountId) return
    const [list, audience] = await Promise.all([
      get('/teardowns', { accountId }),
      get('/assets/persona', { accountId }),
    ])
    if (list?.ok) {
      setItems(list.items)
      // The first load opens the teardown the caller pointed at, or the newest.
      setCurrentId((current) => {
        if (current && list.items.some((item) => item.id === current)) return current
        if (focus && list.items.some((item) => item.id === focus)) return focus
        return list.items[0]?.id ?? null
      })
    }
    if (audience?.ok) setPersonas(audience.items)
  }, [accountId, focus])

  useEffect(() => { load() }, [load])

  const current = useMemo(() => items.find((item) => item.id === currentId) ?? null, [items, currentId])

  // The open layer edits a copy; saving is explicit so a half-typed sentence in
  // one layer is never written while the user is filling another.
  useEffect(() => {
    if (!current) { setDraft(null); return }
    setDraft(structuredClone(current.layers[layer]))
  }, [current?.id, current?.completedAt, layer])

  const setField = (key, value) => setDraft((existing) => ({ ...(existing ?? {}), [key]: value }))

  const saveLayer = useCallback(async () => {
    if (!current || !draft) return
    const answer = await patch(`/teardowns/${current.id}/layers/${layer}`, { accountId, ...draft })
    if (!answer?.ok) return toast((answer?.errors ?? ['保存失败']).join('；'), true)
    toast('这一层已保存')
    await load()
  }, [accountId, current, draft, layer, load, toast])

  const complete = useCallback(async () => {
    if (!current) return
    const answer = await post(`/teardowns/${current.id}/complete`, { accountId })
    if (!answer?.ok) {
      const list = (answer?.missing ?? []).slice(0, 3).map((entry) => entry.message).join('；')
      return toast(list || (answer?.errors ?? ['还差一些']).join('；'), true)
    }
    toast('拆解完成，已生成结构模型')
    await load()
    await reload()
  }, [accountId, current, load, reload, toast])

  const removeTeardown = useCallback(async () => {
    if (!current) return
    const answer = await del(`/teardowns/${current.id}?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败'])[0], true)
    toast(answer.cited?.length ? `已删除，${answer.cited.length} 条选题的来源会标红` : '已删除')
    setCurrentId(null)
    await load()
    await reload()
  }, [accountId, current, load, reload, toast])

  if (!accountId) return null

  if (items.length === 0) {
    return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '五层填满才算拆完：人群、钩子、结构、动作、分发。缺一层就不能拿它生选题。',
      next: { label: '去选题池', onClick: () => go?.('ideas') },
    }), h(Card, null,
      h(Empty, null, '还没有拆解。去「发现」挑一条线索开拆，或者在这里新建一个。'),
    ))
  }

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { marginBottom: 10 } },
      h('div', { style: { minWidth: 240 } },
        h(Select, {
          value: currentId ?? '',
          onChange: setCurrentId,
          options: items.map((item) => ({
            value: item.id,
            label: `${item.complete ? '✓ ' : ''}${item.title.slice(0, 24)}`,
          })),
        })),
      current?.complete ? h(Pill, { tone: 'ok' }, '已完成') : h(Pill, { tone: 'warn' }, '未完成'),
      h('span', { className: 'ms-spacer' }),
      h(Button, { small: true, variant: 'danger', onClick: removeTeardown }, '删除'),
    ),
    current ? (draft ? h('div', { style: { display: 'flex', gap: 12, alignItems: 'flex-start' } },
      h('div', { style: { width: 190, flex: '0 0 auto' } },
        h('div', { className: 'ms-stack' }, LAYERS.map((entry) => {
          const status = current.layerStatus?.[entry.id]
          return h('button', {
            key: entry.id,
            type: 'button',
            className: 'ms-btn',
            style: {
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              borderColor: layer === entry.id ? 'var(--gh-accent)' : undefined,
            },
            onClick: () => setLayer(entry.id),
          },
          h('span', null, entry.label),
          h(Pill, { tone: status?.complete ? 'ok' : undefined }, status?.complete ? '已填' : '待补'),
          )
        })),
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        // The material, beside the layers. Judging a teardown is impossible
        // without the thing being torn down: "钩子在前三秒" cannot be checked
        // against an empty page. This sits above the layer being edited so it
        // stays visible while the reader fills each field.
        current.source ? h(SourceCard, { source: current.source }) : null,
        h(Card, { title: LAYERS.find((entry) => entry.id === layer)?.label, style: { marginTop: current.source ? 12 : 0 } },
          renderLayer(layer, draft, setField, personas),
          h('div', { className: 'ms-row', style: { marginTop: 10 } },
            h(Button, { variant: 'primary', onClick: saveLayer }, '保存这一层'),
            h(Button, { onClick: complete }, '完成拆解'),
          ),
        ),
        current.structureModel ? h(Card, { title: '产出：结构模型', actions: h(Button, { small: true, onClick: () => setSplitOpen(true) }, '用它新建选题') },
          h('div', { className: 'ms-row', style: { flexWrap: 'wrap', gap: 6 } },
            current.structureModel.skeleton.map((step, index) => h(Pill, { key: step + index }, `${index + 1}. ${step}`))),
          h('div', { className: 'ms-muted', style: { marginTop: 6 } },
            `缺口类型：${current.structureModel.gapType} · 给出去的物：${current.structureModel.offer}`),
        ) : null,
      ),
    ) : h(Card, null, h(Empty, null, '正在读这条拆解的草稿…'))) : null,
    splitOpen && current ? h(SplitDialog, {
      accountId,
      teardownId: current.id,
      personas,
      suggested: current.layers.audience.personaId,
      onClose: () => setSplitOpen(false),
      onDone: async (count) => {
        setSplitOpen(false)
        toast(`已生成 ${count} 条选题`)
        await load()
        await reload()
      },
    }) : null,
  )
}

/** The form for one layer. */
function renderLayer(layer, draft, setField, personas) {
  if (layer === 'audience') {
    return h('div', null,
      h(Field, { label: '这层人群对应哪个受众' },
        h(Select, {
          value: draft.personaId ?? '',
          onChange: (value) => setField('personaId', value || undefined),
          placeholder: '（未指定）',
          options: personas.map((persona) => ({ value: persona.id, label: persona.name })),
        })),
      h(Field, { label: '落点句', hint: '判别标准：把这条内容原封不动发给另一个人群，还成立吗？' },
        h(TextArea, { value: draft.sentence, onChange: (value) => setField('sentence', value) })),
      h(Field, { label: '原话（搜的时候会敲的词）', hint: '原话只能靠证据：翻评论区、翻同类内容的提问' },
        h(TextInput, { value: draft.raw, onChange: (value) => setField('raw', value) })),
    )
  }
  if (layer === 'hook') {
    return h('div', null,
      h(Field, { label: '封面原文' }, h(TextInput, { value: draft.cover, onChange: (value) => setField('cover', value) })),
      h(Field, { label: '标题原文' }, h(TextInput, { value: draft.title, onChange: (value) => setField('title', value) })),
      h(Field, { label: '正文第一行' }, h(TextInput, { value: draft.first, onChange: (value) => setField('first', value) })),
      h(Field, { label: '真缺口 / 假缺口' }, h(Segmented, { value: draft.real, options: GAP_REAL, onChange: (value) => setField('real', value) })),
      h(Field, { label: '缺口大小' }, h(Segmented, { value: draft.gapSize, options: GAP_SIZE, onChange: (value) => setField('gapSize', value) })),
      h(Field, { label: '判断依据（缺口里有没有一个具体的东西）' },
        h(TextInput, { value: draft.reasoning, onChange: (value) => setField('reasoning', value) })),
    )
  }
  if (layer === 'structure') {
    const rows = draft.rows ?? []
    const setRow = (index, key, value) => {
      const next = rows.map((row, position) => (position === index ? { ...row, [key]: value } : row))
      setField('rows', next)
    }
    return h('div', null,
      h('div', { className: 'ms-field' },
        h('label', null, '逐段欠账表'),
        h('table', { className: 'ms-table' },
          h('thead', null, h('tr', null,
            h('th', { style: { width: 64 } }, '段'),
            h('th', null, '兑现了上一段留下的什么'),
            h('th', null, '又新欠下了什么'),
            h('th', { style: { width: 48 } }, ''),
          )),
          h('tbody', null, rows.map((row, index) => h('tr', { key: index },
            h('td', { className: 'ms-muted' }, `第 ${index + 1} 段`),
            h('td', null, h(TextInput, {
              value: row.from,
              onChange: (value) => setRow(index, 'from', value),
              placeholder: index === 0 ? '（开头无欠账）' : '',
            })),
            h('td', null, h(TextInput, { value: row.to, onChange: (value) => setRow(index, 'to', value) })),
            h('td', null, h(Button, {
              small: true,
              variant: 'danger',
              onClick: () => setField('rows', rows.filter((_, position) => position !== index)),
            }, '删')),
          ))),
        ),
        h(Button, { small: true, onClick: () => setField('rows', [...rows, { from: '', to: '' }]) }, '＋ 加一段'),
        h('div', { className: 'ms-hint' }, '右栏连续两格为空，说明那一段只是在重复。'),
      ),
      h(Field, { label: '这一节的小结' }, h(TextInput, { value: draft.sentence, onChange: (value) => setField('sentence', value) })),
    )
  }
  if (layer === 'action') {
    return h('div', null,
      h(Field, { label: '读者拿走的那件东西', hint: '要具体到能指认：一份清单、一个顺序、一句能转述的话' },
        h(TextInput, { value: draft.takeaway, onChange: (value) => setField('takeaway', value) })),
      h(Field, { label: '引导的下一步' },
        h(TextInput, { value: draft.next, onChange: (value) => setField('next', value) })),
      h(Field, { label: '可信度来自' },
        h(Segmented, { value: draft.credibility, options: CREDIBILITY, onChange: (value) => setField('credibility', value) })),
      h(Field, { label: '小结' }, h(TextInput, { value: draft.sentence, onChange: (value) => setField('sentence', value) })),
    )
  }
  return h('div', null,
    h(Field, { label: '内容标签' }, h(TextInput, { value: draft.contentTag, onChange: (value) => setField('contentTag', value) })),
    h(Field, { label: '账号标签' }, h(TextInput, { value: draft.accountTag, onChange: (value) => setField('accountTag', value) })),
    h(Field, { label: '靠哪一层信号过关' },
      h(Segmented, { value: draft.signal, options: SIGNALS, onChange: (value) => setField('signal', value) })),
    h(Field, { label: '依据', hint: '评论区在追问细节 → 完读率；评论区在说「我也这样」→ 互动率' },
      h(TextInput, { value: draft.evidence, onChange: (value) => setField('evidence', value) })),
    h(Field, { label: '小结' }, h(TextInput, { value: draft.sentence, onChange: (value) => setField('sentence', value) })),
  )
}

/** Pick the audiences one teardown should seed topics for. */
function SplitDialog({ accountId, teardownId, personas, suggested, onClose, onDone }) {
  const [picked, setPicked] = useState(() => (suggested ? [suggested] : []))
  const [error, setError] = useState('')

  const submit = async () => {
    if (picked.length === 0) return setError('至少选一个受众')
    const answer = await post(`/teardowns/${teardownId}/split`, { accountId, personaIds: picked })
    if (!answer?.ok) return setError((answer?.errors ?? ['生成失败']).join('；'))
    await onDone(answer.items.length)
  }

  return h(Dialog, {
    title: '用结构模型生成选题',
    onClose,
    footer: [h(Button, { key: 'c', onClick: onClose }, '取消'), h(Button, { key: 's', variant: 'primary', onClick: submit }, '生成')],
  },
  h('div', { className: 'ms-muted', style: { marginBottom: 8 } },
    '只换第 1 层和第 4 层：每个受众生成一条选题，结构模型还是同一个。'),
  error ? h('div', { className: 'ms-error', style: { marginBottom: 8 } }, error) : null,
  personas.length === 0
    ? h(Empty, null, '还没有受众，先去资产库建一个。')
    : personas.map((persona) => h('label', {
      key: persona.id,
      style: { display: 'flex', gap: 8, alignItems: 'center', padding: '5px 0', cursor: 'pointer' },
    },
    h('input', {
      type: 'checkbox',
      checked: picked.includes(persona.id),
      onChange: (event) => setPicked((current) => (event.target.checked
        ? [...current, persona.id]
        : current.filter((id) => id !== persona.id))),
    }),
    h('div', null, h('b', null, persona.name), h('span', { className: 'ms-muted' }, `　${persona.situation ?? ''}`)),
    )),
  )
}