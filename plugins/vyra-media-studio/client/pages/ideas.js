/**
 * The topic pool.
 *
 * Two things this page refuses to compromise on:
 *
 * - a vague topic is rejected *at the box that is vague*, with the reason, so
 *   the user learns the rule instead of retyping blindly;
 * - a topic whose source row was deleted stays in the list and shows red,
 *   because a silently repaired source hides the fact that something was lost.
 *
 * @module dsh-vyra-media-studio/client/pages/ideas
 */

import { createElement as h, useCallback, useEffect, useMemo, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import {
  Button, Card, Dialog, Empty, Field, Pill, Segmented, Select, TextArea, TextInput,
} from '../ui/kit.js'

/** The three states. */
const STATUS = [
  { value: 'todo', label: '待写' },
  { value: 'writing', label: '在写' },
  { value: 'published', label: '已发' },
]

/** The three ways in. */
const ANGLES = [
  { value: 'scene', label: '场景' },
  { value: 'compare', label: '对比' },
  { value: 'demo', label: '演示' },
]

const STATUS_TONE = { todo: undefined, writing: 'warn', published: undefined }

/** A readable label for where a topic came from. */
function sourceLabel(idea, teardowns, discoveries) {
  const kind = idea.source?.kind
  if (kind === 'manual') return '手动'
  if (kind === 'teardown') {
    const row = teardowns.find((entry) => entry.id === idea.source.ref)
    return row ? `拆解：${row.title.slice(0, 10)}` : '拆解（已删除）'
  }
  if (kind === 'discovery') {
    const row = discoveries.find((entry) => entry.id === idea.source.ref)
    return row ? `发现：${row.title.slice(0, 10)}` : '发现（已删除）'
  }
  if (kind === 'material') return '取材'
  if (kind === 'comment') return '评论'
  return kind
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, onDraft: Function }} props
 */
export function IdeasPage({ state, reload, toast, onDraft, go }) {
  const accountId = state?.activeAccountId ?? null
  const [items, setItems] = useState([])
  const [personas, setPersonas] = useState([])
  const [teardowns, setTeardowns] = useState([])
  const [discoveries, setDiscoveries] = useState([])
  const [status, setStatus] = useState('')
  const [personaId, setPersonaId] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState([])
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const [list, audience, tears, leads] = await Promise.all([
      get('/ideas', { accountId, status, personaId, search }),
      get('/assets/persona', { accountId }),
      get('/teardowns', { accountId }),
      get('/discoveries', { accountId }),
    ])
    if (list?.ok) setItems(list.items)
    if (audience?.ok) setPersonas(audience.items)
    if (tears?.ok) setTeardowns(tears.items)
    if (leads?.ok) setDiscoveries(leads.items)
    setLoading(false)
  }, [accountId, status, personaId, search])

  useEffect(() => { load() }, [load])

  const toggle = (id, on) => setSelected((current) => (on ? [...current, id] : current.filter((entry) => entry !== id)))
  const allOn = items.length > 0 && selected.length === items.length

  const bulk = useCallback(async (action, extra) => {
    const answer = await post('/ideas/bulk', { accountId, action, ids: selected, ...extra })
    if (!answer?.ok) return toast((answer?.errors ?? ['这几条没改成，可以稍后再试一次']).join('；'), true)
    setSelected([])
    toast(action === 'delete' ? `已删除 ${answer.removed?.length ?? 0} 条` : '已更新')
    await load()
    await reload()
  }, [accountId, load, reload, selected, toast])

  /** Turn a topic into a draft and go there. */
  const makeDraft = useCallback(async (idea) => {
    const answer = await post('/drafts', { accountId, ideaId: idea.id })
    if (!answer?.ok) return toast((answer?.errors ?? ['建工单失败'])[0], true)
    toast(answer.existing ? `选题 #${idea.no} 已经有工单了` : `已为 #${idea.no} 建好工单`)
    await load()
    await reload()
    onDraft?.()
  }, [accountId, load, onDraft, reload, toast])

  const removeOne = useCallback(async (idea) => {
    const answer = await del(`/ideas/${idea.id}?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败'])[0], true)
    toast(`已删除 #${idea.no}`)
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  if (!accountId) return null

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { marginBottom: 8, flexWrap: 'wrap' } },
      h(Segmented, {
        value: status,
        onChange: setStatus,
        options: [{ value: '', label: '全部' }, ...STATUS],
      }),
      h('div', { style: { width: 150 } }, h(Select, {
        value: personaId,
        onChange: setPersonaId,
        placeholder: '全部受众',
        options: personas.map((persona) => ({ value: persona.id, label: persona.name })),
      })),
      h('div', { style: { flex: 1, minWidth: 160 } },
        h(TextInput, { value: search, onChange: setSearch, placeholder: '搜索人群 / 问题 / 角度' })),
      h('Button', { variant: 'primary', onClick: () => setEditing({ mode: 'create' }) }, '＋ 新选题'),
    ),
    selected.length > 0 ? h('div', { className: 'ms-row', style: { marginBottom: 8, padding: '6px 10px', borderRadius: 9, background: 'var(--gh-sky)' } },
      h('span', null, `已选 ${selected.length} 条`),
      h('span', { className: 'ms-spacer' }),
      h(Button, { small: true, onClick: () => bulk('status', { status: 'writing' }) }, '标为在写'),
      h(Button, { small: true, variant: 'danger', onClick: () => bulk('delete') }, '批量删除'),
      h(Button, { small: true, onClick: () => setSelected([]) }, '取消选择'),
    ) : null,
    h(Card, null,
      loading
        ? h(Empty, null, '载入中…')
        : items.length === 0
          ? h(Empty, null, '还没有选题。从一个拆解生成，或者直接新建一条。')
          : h('table', { className: 'ms-table' },
            h('thead', null, h('tr', null,
              h('th', { style: { width: 30 } }, h('input', {
                type: 'checkbox',
                checked: allOn,
                onChange: (event) => setSelected(event.target.checked ? items.map((item) => item.id) : []),
              })),
              h('th', { style: { width: 52 } }, '编号'),
              h('th', { style: { width: 44 } }, '优先'),
              h('th', { style: { width: 100 } }, '受众'),
              h('th', null, '人群'),
              h('th', null, '问题'),
              h('th', { style: { width: 130 } }, '角度'),
              h('th', { style: { width: 120 } }, '来源'),
              h('th', { style: { width: 62 } }, '状态'),
              h('th', { style: { width: 120 } }, ''),
            )),
            h('tbody', null, items.map((idea) => h('tr', { key: idea.id },
              h('td', null, h('input', {
                type: 'checkbox',
                checked: selected.includes(idea.id),
                onChange: (event) => toggle(idea.id, event.target.checked),
              })),
              h('td', { className: 'ms-cellnum' }, `#${idea.no}`),
              h('td', null, idea.priority ? h(Pill, { tone: 'warn' }, `${idea.priority > 0 ? '+' : ''}${idea.priority}`) : h('span', { className: 'ms-muted' }, '—')),
              h('td', null, idea.personaName || h('span', { className: 'ms-muted' }, '—')),
              h('td', null, idea.audience),
              h('td', null, idea.problem),
              h('td', { className: 'ms-muted' }, idea.angle || '—'),
              h('td', null, idea.dangling
                ? h(Pill, { tone: 'bad' }, sourceLabel(idea, teardowns, discoveries))
                : h('span', { className: 'ms-muted' }, sourceLabel(idea, teardowns, discoveries))),
              h('td', null, h(Pill, { tone: STATUS_TONE[idea.status] }, STATUS.find((entry) => entry.value === idea.status)?.label ?? idea.status)),
              h('td', null, h('div', { className: 'ms-actions' },
                h(Button, { small: true, onClick: () => setEditing({ mode: 'edit', idea }) }, '改'),
                h(Button, { small: true, onClick: () => makeDraft(idea) }, '→ 工单'),
                h(Button, { small: true, variant: 'danger', onClick: () => removeOne(idea) }, '删'),
              )),
            ))),
          ),
    ),
    editing ? h(IdeaDialog, {
      accountId,
      idea: editing.idea,
      personas,
      onClose: () => setEditing(null),
      onSaved: async () => { setEditing(null); toast('已保存'); await load(); await reload() },
    }) : null,
  )
}

/** Create or edit one topic, with the three boxes checked in place. */
function IdeaDialog({ accountId, idea, personas, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    personaId: idea?.personaId ?? '',
    audience: idea?.audience ?? '',
    problem: idea?.problem ?? '',
    angle: idea?.angle ?? '',
    angleType: 'scene',
    status: idea?.status ?? 'todo',
  }))
  const [errors, setErrors] = useState({})
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))

  const submit = async () => {
    const payload = {
      accountId,
      personaId: form.personaId,
      audience: form.audience,
      problem: form.problem,
      angle: form.angle,
      status: form.status,
    }
    const answer = idea
      ? await patch(`/ideas/${idea.id}`, payload)
      : await post('/ideas', payload)
    if (!answer?.ok) {
      // A refusal that names a field is shown beside that field.
      if (answer?.fields) setErrors(answer.fields)
      else setErrors({})
      return
    }
    await onSaved()
  }

  return h(Dialog, {
    title: idea ? `编辑选题 #${idea.no}` : '新建选题',
    onClose,
    footer: [h(Button, { key: 'c', onClick: onClose }, '取消'), h(Button, { key: 's', variant: 'primary', onClick: submit }, '保存')],
  },
  h(Field, { label: '受众（必选）', error: errors.persona },
    h(Select, {
      value: form.personaId,
      onChange: set('personaId'),
      placeholder: '（选一个）',
      options: personas.map((persona) => ({ value: persona.id, label: `${persona.name} — ${persona.role}` })),
    })),
  h(Field, { label: '人群描述（谁 + 什么处境）', error: errors.audience },
    h(TextInput, { value: form.audience, onChange: set('audience'), invalid: !!errors.audience, placeholder: '每周一早上要交报表的行政' })),
  h(Field, { label: '问题（一件具体的事）', error: errors.problem },
    h(TextInput, { value: form.problem, onChange: set('problem'), invalid: !!errors.problem, placeholder: '三个后台的数据要一条条粘进表里' })),
  h(Field, { label: '切入角度', error: errors.angle },
    h(TextInput, { value: form.angle, onChange: set('angle'), invalid: !!errors.angle, placeholder: '手做一遍 vs 脚本跑一遍' })),
  idea ? h(Field, { label: '状态' }, h(Segmented, { value: form.status, options: STATUS, onChange: set('status') })) : null,
  )
}