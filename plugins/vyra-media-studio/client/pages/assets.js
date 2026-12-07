/**
 * The asset library: the four things a creator reuses instead of rebuilding.
 *
 * An audience is not a string — it carries the words the person actually
 * searches for, because that is what a hook is written against. An angle is a
 * reusable way into a topic. A hook records what it bets on and how the body
 * pays it off, and remembers how it performed. A series keeps consecutive
 * pieces aimed at one goal.
 *
 * Deleting any of them names what it will affect; the topics and drafts that
 * pointed at it keep their text and show the gap.
 *
 * @module dsh-vyra-media-studio/client/pages/assets
 */

import { createElement as h, useCallback, useEffect, useMemo, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, Dialog, Empty, Field, PageIntro, Pill, Segmented, Select, TextArea, TextInput } from '../ui/kit.js'

/** The four kinds, in the order they are learned. */
const KINDS = [
  { id: 'persona', label: '受众' },
  { id: 'angle', label: '角度' },
  { id: 'hook', label: '钩子' },
  { id: 'series', label: '系列' },
]

/** The three angles a topic may take. */
const ANGLE_TYPES = [
  { value: 'scene', label: '场景' },
  { value: 'compare', label: '对比' },
  { value: 'demo', label: '演示' },
]

/** What a hook bets on. */
const ATTENTIONS = [
  { value: 'situation', label: '处境认领' },
  { value: 'gap', label: '缺口牵引' },
  { value: 'verdict', label: '判断待验' },
]

/** A hook longer than this stops being a hook. */
const HOOK_MAX = 25

function blank(kind) {
  if (kind === 'persona') return { name: '', role: '', situation: '', words: '', pains: '', tone: '' }
  if (kind === 'angle') return { name: '', type: 'scene', hook: '', fits: '' }
  if (kind === 'hook') return { text: '', attention: 'gap', supports: '' }
  return { name: '', goal: '' }
}

/** Turn a stored record into the form's shape. */
function toForm(kind, item) {
  if (!item) return blank(kind)
  if (kind === 'persona') {
    return {
      name: item.name, role: item.role, situation: item.situation,
      words: (item.words ?? []).join('，'), pains: (item.pains ?? []).join('，'), tone: item.tone ?? '',
    }
  }
  if (kind === 'angle') {
    return { name: item.name, type: item.type, hook: item.hook ?? '', fits: (item.fits ?? []).join('，') }
  }
  if (kind === 'hook') return { text: item.text, attention: item.attention, supports: item.supports ?? '' }
  return { name: item.name, goal: item.goal ?? '' }
}

/**
 * @param {{ state: object | null, reload: () => Promise<void>, toast: Function }} props
 */
export function AssetsPage({ state, reload, toast , go }) {
  const [kind, setKind] = useState('persona')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [personas, setPersonas] = useState([])

  const accountId = state?.activeAccountId ?? null

  const load = useCallback(async () => {
    if (!accountId) { setItems([]); setLoading(false); return }
    setLoading(true)
    const [list, audience] = await Promise.all([
      get(`/assets/${KINDS.find((entry) => entry.id === kind).id}`, { accountId }),
      get('/assets/persona', { accountId }),
    ])
    if (list?.ok) setItems(list.items)
    else if (list?.errors) toast(list.errors[0], true)
    if (audience?.ok) setPersonas(audience.items)
    setLoading(false)
  }, [accountId, kind, toast])

  useEffect(() => { load() }, [load])

  const personaName = useMemo(() => {
    const map = new Map(personas.map((persona) => [persona.id, persona.name]))
    return (id) => map.get(id) ?? '（已删除）'
  }, [personas])

  const remove = useCallback(async (item) => {
    const answer = await del(`/assets/${kind}/${item.id}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败']).join('；'), true)
    const usage = answer.usage ?? {}
    const touched = (usage.ideas?.length ?? 0) + (usage.drafts?.length ?? 0)
    toast(touched > 0 ? `已删除，${touched} 处引用已解除` : '已删除')
    await load()
    await reload()
  }, [kind, load, reload, toast])

  const label = KINDS.find((entry) => entry.id === kind).label

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '受众、角度、钩子、系列 —— 这些是可复用的零件，选题时从这里取，不用每次重想。',
      next: { label: '去选题', onClick: () => go?.('ideas') },
    }),
    h('div', { className: 'ms-row', style: { marginBottom: 10 } },
      h('div', { className: 'ms-tabs' }, KINDS.map((entry) => h('button', {
        key: entry.id,
        type: 'button',
        className: 'ms-tabs-item',
        'aria-selected': entry.id === kind,
        onClick: () => setKind(entry.id),
      }, entry.label))),
      h('span', { className: 'ms-spacer' }),
      h(Button, { variant: 'primary', onClick: () => setEditing({ mode: 'create' }) }, `＋ 新建${label}`),
    ),
    h(Card, null,
      loading
        ? h(Empty, null, '载入中…')
        : items.length === 0
          ? h(Empty, null, emptyHint(kind))
          : h('table', { className: 'ms-table' },
            h('thead', null, h('tr', null, columnsFor(kind, personaName).map((column) => h('th', { key: column.key, style: column.style }, column.label)))),
            h('tbody', null, items.map((item) => h('tr', { key: item.id },
              columnsFor(kind, personaName).map((column) => h('td', { key: column.key, className: column.numeric ? 'ms-cellnum' : undefined },
                column.render(item),
              )),
              h('td', null, h('div', { className: 'ms-actions' },
                h(Button, { small: true, onClick: () => setEditing({ mode: 'edit', item }) }, '改'),
                h(Button, { small: true, variant: 'danger', onClick: () => remove(item) }, '删'),
              )),
            ))),
          ),
    ),
    editing ? h(AssetDialog, {
      kind,
      item: editing.item,
      personas,
      accountId,
      onClose: () => setEditing(null),
      onSaved: async () => { setEditing(null); toast('已保存'); await load(); await reload() },
      toast,
    }) : null,
  )
}

/** What to say when a tab is empty, in the words of the rule it enforces. */
function emptyHint(kind) {
  if (kind === 'persona') return '还没有受众。受众要带他会搜的原话 —— 钩子是对着原话写的。'
  if (kind === 'angle') return '还没有角度。角度是一个可复用的切入方式，比如「处境开场 → 三步操作」。'
  if (kind === 'hook') return '还没有钩子。钩子不超过 25 字，并要写清正文怎么接住它。'
  return '还没有系列。系列让连续几篇内容有一个共同目标。'
}

/** The table columns for one kind. */
function columnsFor(kind, personaName) {
  if (kind === 'persona') {
    return [
      { key: 'name', label: '受众', render: (item) => h('b', null, item.name) },
      { key: 'role', label: '身份', render: (item) => item.role },
      { key: 'situation', label: '处境', render: (item) => item.situation || '—' },
      { key: 'words', label: '他会搜的原话', render: (item) => h('span', { className: 'ms-muted' }, (item.words ?? []).map((word) => `「${word}」`).join(' ') || '—') },
      { key: 'pains', label: '痛点', render: (item) => h('span', { className: 'ms-muted' }, (item.pains ?? []).join('、') || '—') },
    ]
  }
  if (kind === 'angle') {
    return [
      { key: 'name', label: '角度', render: (item) => h('b', null, item.name) },
      { key: 'type', label: '类型', render: (item) => ANGLE_TYPES.find((entry) => entry.value === item.type)?.label ?? item.type },
      { key: 'hook', label: '钩子模板', render: (item) => h('span', { className: 'ms-muted' }, item.hook || '—') },
      { key: 'fits', label: '适配受众', render: (item) => h('span', { className: 'ms-muted' }, (item.fits ?? []).map(personaName).join(' / ') || '—') },
      { key: 'uses', label: '用过', numeric: true, render: (item) => String(item.uses ?? 0) },
    ]
  }
  if (kind === 'hook') {
    return [
      { key: 'text', label: '钩子', render: (item) => h('b', null, item.text) },
      { key: 'length', label: '字数', numeric: true, render: (item) => String(item.text.length) },
      { key: 'attention', label: '押什么', render: (item) => ATTENTIONS.find((entry) => entry.value === item.attention)?.label ?? '—' },
      { key: 'supports', label: '正文怎么接住', render: (item) => h('span', { className: 'ms-muted' }, item.supports || '—') },
      { key: 'uses', label: '用过', numeric: true, render: (item) => String(item.uses ?? 0) },
      { key: 'best', label: '最好点击率', numeric: true, render: (item) => (item.best ? `${(item.best.ctr * 100).toFixed(1)}%` : '—') },
    ]
  }
  return [
    { key: 'name', label: '系列', render: (item) => h('b', null, item.name) },
    { key: 'goal', label: '目标', render: (item) => h('span', { className: 'ms-muted' }, item.goal || '—') },
  ]
}

/** Create or edit one asset. */
function AssetDialog({ kind, item, personas, accountId, onClose, onSaved, toast }) {
  const [form, setForm] = useState(() => toForm(kind, item))
  const [error, setError] = useState('')

  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))

  const submit = async () => {
    const payload = { accountId, ...form }
    if (item?.id) payload.id = item.id
    if (kind === 'hook') {
      const length = form.text.trim().length
      if (length === 0) return setError('写一句钩子')
      if (length > HOOK_MAX) return setError(`${length} 字，超过 ${HOOK_MAX} 字`)
    }
    if (kind === 'persona' && (!form.name.trim() || !form.role.trim())) return setError('名字和身份都要填')
    if (kind === 'angle' && !form.name.trim()) return setError('给这个角度起个名字')
    if (kind === 'series' && !form.name.trim()) return setError('给这个系列起个名字')

    const answer = await post(`/assets/${kind}`, payload)
    if (!answer?.ok) return setError((answer?.errors ?? ['保存失败']).join('；'))
    await onSaved()
  }

  const title = `${item ? '编辑' : '新建'}${KINDS.find((entry) => entry.id === kind).label}`

  return h(Dialog, {
    title,
    onClose,
    footer: [h(Button, { key: 'c', onClick: onClose }, '取消'), h(Button, { key: 's', variant: 'primary', onClick: submit }, '保存')],
  },
  error ? h('div', { className: 'ms-field' }, h('div', { className: 'ms-error' }, error)) : null,
  kind === 'persona' ? h('div', null,
    h('div', { className: 'ms-grid two' },
      h(Field, { label: '短名字' }, h(TextInput, { value: form.name, onChange: set('name'), placeholder: '报表岗行政' })),
      h(Field, { label: '身份 / 岗位' }, h(TextInput, { value: form.role, onChange: set('role'), placeholder: '行政 / 运营' })),
    ),
    h(Field, { label: '处境', hint: '他在什么时候、被什么拖住' }, h(TextInput, { value: form.situation, onChange: set('situation'), placeholder: '每周一早上要交周报，数据散在三个系统' })),
    h(Field, { label: '他会搜的原话（逗号分隔）', hint: '照抄，不要概括。钩子是对着原话写的。' }, h(TextInput, { value: form.words, onChange: set('words'), placeholder: '周报数据怎么自动汇总，每天手动粘贴表格太浪费时间' })),
    h(Field, { label: '痛点（逗号分隔）' }, h(TextInput, { value: form.pains, onChange: set('pains'), placeholder: '表格式不统一，总在重复粘' })),
  ) : null,
  kind === 'angle' ? h('div', null,
    h(Field, { label: '角度名字' }, h(TextInput, { value: form.name, onChange: set('name'), placeholder: '处境开场 → 三步操作' })),
    h(Field, { label: '类型' }, h(Segmented, { value: form.type, options: ANGLE_TYPES, onChange: set('type') })),
    h(Field, { label: '钩子模板（可选）' }, h(TextInput, { value: form.hook, onChange: set('hook'), placeholder: '每周一早上第一件事，是…' })),
  ) : null,
  kind === 'hook' ? h('div', null,
    h(Field, { label: `钩子（≤${HOOK_MAX} 字）`, hint: `${form.text.trim().length} 字` },
      h(TextInput, { value: form.text, onChange: set('text'), placeholder: '周报我做了个东西让它自己跑' })),
    h(Field, { label: '押什么' }, h(Segmented, { value: form.attention, options: ATTENTIONS, onChange: set('attention') })),
    h(Field, { label: '正文怎么接住它' }, h(TextInput, { value: form.supports, onChange: set('supports'), placeholder: '第一段直接说周一早上的处境' })),
  ) : null,
  kind === 'series' ? h('div', null,
    h(Field, { label: '系列名' }, h(TextInput, { value: form.name, onChange: set('name'), placeholder: '表格自动化系列' })),
    h(Field, { label: '这个系列想达成什么' }, h(TextArea, { value: form.goal, onChange: set('goal'), placeholder: '让行政岗意识到重复劳动可以消失' })),
  ) : null,
  )
}