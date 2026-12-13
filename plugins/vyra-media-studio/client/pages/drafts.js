/**
 * The draft board: one column per state, one drawer per draft.
 *
 * The drawer is where the handover to `dsh-vyra-media-desk` happens, and it
 * shows the truth about that handover rather than a hopeful button: whether the
 * desk is installed, what will be sent, and — after collecting — what came back.
 * A desk that is not installed explains itself instead of failing silently.
 *
 * @module dsh-vyra-media-studio/client/pages/drafts
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import { Button, Card, Dialog, Empty, Field, PageIntro, Pill, Select, TextInput } from '../ui/kit.js'

/** The board columns, in order. */
const COLUMNS = [
  { id: 'idea', label: '灵感' },
  { id: 'outline', label: '大纲' },
  { id: 'draft', label: '草稿' },
  { id: 'ready', label: '待发' },
  { id: 'published', label: '已发' },
]

const STATE_LABEL = Object.fromEntries(COLUMNS.map((column) => [column.id, column.label]))

/** What the hook bets on, for the picker. */
const ATTENTION = { situation: '处境认领', gap: '缺口牵引', verdict: '判断待验' }

/**
 * @param {{ state: object | null, reload: Function, toast: Function }} props
 */
export function DraftsPage({ state, reload, toast , go, focus }) {
  const accountId = state?.activeAccountId ?? null
  const [items, setItems] = useState([])
  const [hooks, setHooks] = useState([])
  const [desk, setDesk] = useState(null)
  const [openId, setOpenId] = useState(null)
  const [loading, setLoading] = useState(true)

  // A caller may arrive here naming one draft — 发布包 does, when a package is
  // blocked and the fix is in the draft that made it. Opening it directly is the
  // difference between "go fix it" and "go find where to fix it".
  useEffect(() => {
    if (focus && items.some((item) => item.id === focus)) setOpenId(focus)
  }, [focus, items])

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const [list, hookList, deskStatus] = await Promise.all([
      get('/drafts', { accountId }),
      get('/assets/hook', { accountId }),
      get('/drafts/desk'),
    ])
    if (list?.ok) setItems(list.items)
    if (hookList?.ok) setHooks(hookList.items)
    if (deskStatus?.ok) setDesk(deskStatus)
    setLoading(false)
  }, [accountId])

  useEffect(() => { load() }, [load])

  const current = items.find((item) => item.id === openId) ?? null

  if (!accountId) return null

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '一条内容从灵感到发出去，就是一张工单。状态只能一级一级往前推，想走到「待发」，手里得先有钩子。',
      next: { label: '去排期', onClick: () => go?.('calendar') },
    }),
    h('div', { className: 'ms-row', style: { marginBottom: 8 } },
      desk
        ? h('span', { className: 'ms-muted' },
          desk.installed
            ? `自媒体工作台已就绪（${desk.items ?? 0} 张灵感卡）。派工后去那边生成，回来点回收`
            : `自媒体工作台：${desk.reason ?? '未就绪'}`)
        : h('span', { className: 'ms-muted' }, '正在检查自媒体工作台…'),
      h('span', { className: 'ms-spacer' }),
      h(Button, { small: true, onClick: load }, '刷新'),
    ),
    loading
      ? h(Card, null, h(Empty, null, '载入中…'))
      : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10 } },
        COLUMNS.map((column) => {
          const rows = items.filter((item) => item.status === column.id)
          return h('div', {
            key: column.id,
            style: { background: 'var(--gh-sky-soft)', borderRadius: 12, padding: 8, minHeight: 180 },
          },
          h('div', { className: 'ms-row', style: { marginBottom: 8 } },
            h('b', { style: { fontSize: 12 } }, column.label),
            h('span', { className: 'ms-spacer' }),
            h('span', { className: 'ms-muted' }, String(rows.length)),
          ),
          rows.length === 0
            ? h('div', { className: 'ms-muted', style: { fontSize: 12, padding: 4 } }, '空')
            : rows.map((item) => h('div', {
              key: item.id,
              onClick: () => setOpenId(item.id),
              style: {
                background: 'var(--dsw-alias-bg-base, transparent)',
                border: '1px solid var(--gh-line-soft)',
                borderRadius: 9,
                padding: 8,
                marginBottom: 6,
                cursor: 'pointer',
                fontSize: 12,
              },
            },
            h('div', { style: { fontWeight: 600, marginBottom: 3 } }, item.title || '（无标题）'),
            h('div', { className: 'ms-muted' },
              `#${item.idea?.no ?? '?'} · ${item.hooks.length ? `${item.hooks.length} 个钩子` : '缺钩子'}${item.deskId ? ' · 已派工' : ''}`),
            )),
          )
        }),
      ),
    current ? h(DraftDialog, {
      accountId,
      draft: current,
      hooks,
      desk,
      onClose: () => setOpenId(null),
      onChanged: async () => { await load(); await reload() },
      toast,
    }) : null,
  )
}

/** The drawer for one draft. */
function DraftDialog({ accountId, draft, hooks, desk, onClose, onChanged, toast }) {
  const [title, setTitle] = useState(draft.title)
  const [body, setBody] = useState(draft.body ?? '')
  const [outline, setOutline] = useState(draft.outline ?? [])
  const [stretching, setStretching] = useState(false)
  const [plan, setPlan] = useState(null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    const answer = await patch(`/drafts/${draft.id}`, { accountId, title, body })
    if (!answer?.ok) return toast((answer?.errors ?? ['保存失败'])[0], true)
    toast('已保存')
    await onChanged()
  }

  const addHook = async (hookId) => {
    if (!hookId) return
    const answer = await patch(`/drafts/${draft.id}`, { accountId, addHookId: hookId })
    if (!answer?.ok) return toast((answer?.errors ?? ['加钩子失败'])[0], true)
    await onChanged()
  }

  const removeHook = async (hookId) => {
    const answer = await patch(`/drafts/${draft.id}`, { accountId, removeHookId: hookId })
    if (!answer?.ok) return toast((answer?.errors ?? ['移除失败'])[0], true)
    await onChanged()
  }

  /**
   * Lay the skeleton out from the structure this draft's idea points at.
   *
   * It copies a teardown rather than inventing beats, because a skeleton that
   * already worked somewhere beats one generated from nothing. When the idea has
   * no structure attached the host answers with a generic shape and says so, and
   * the toast repeats that instead of pretending it was bespoke.
   */
  const stretch = async () => {
    setStretching(true)
    const answer = await post(`/drafts/${draft.id}/outline`, { accountId })
    setStretching(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['没铺成'])[0], true)
    setOutline(answer.item?.outline ?? [])
    toast(answer.from === 'teardown'
      ? '照第 3 步的结构铺好了，一节一节填'
      : '这条选题没挂结构，铺的是通用骨架')
    await onChanged()
  }

  const saveOutline = async () => {
    const answer = await patch(`/drafts/${draft.id}/outline`, { sections: outline })
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    setOutline(answer.item?.outline ?? outline)
    toast('大纲存好了')
    await onChanged()
  }

  const editSection = (index, text) => {
    setOutline((rows) => rows.map((row, at) => (at === index ? { ...row, text } : row)))
  }

  const advance = async () => {
    if (!draft.nextState) return toast('已经是最后一个状态')
    const answer = await post(`/drafts/${draft.id}/advance`, { accountId, to: draft.nextState })
    if (!answer?.ok) return toast((answer?.errors ?? ['推进失败'])[0], true)
    toast(`已推进到「${STATE_LABEL[draft.nextState]}」`)
    await onChanged()
  }

  const prepareDispatch = async () => {
    setBusy(true)
    const answer = await post(`/drafts/${draft.id}/dispatch`, { accountId })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['无法派工'])[0], true)
    setPlan(answer)
  }

  const collect = async () => {
    setBusy(true)
    const answer = await post(`/drafts/${draft.id}/collect`, { accountId })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['回收失败'])[0], true)
    toast('已回收产物')
    setPlan(null)
    await onChanged()
  }

  const remove = async () => {
    const answer = await del(`/drafts/${draft.id}?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败'])[0], true)
    toast('已删除，选题回到待写')
    onClose()
    await onChanged()
  }

  return h(Dialog, {
    title: `工单：${draft.title || '（无标题）'}`,
    onClose,
    footer: [
      h(Button, { key: 'd', variant: 'danger', onClick: remove }, '删除'),
      h(Button, { key: 'c', onClick: onClose }, '关闭'),
      h(Button, { key: 's', variant: 'primary', onClick: save }, '保存'),
    ],
  },
  h(Field, { label: '标题' }, h(TextInput, { value: title, onChange: setTitle })),
  h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 8 } },
    `来源选题 #${draft.idea?.no ?? '?'} · 当前状态「${STATE_LABEL[draft.status]}」`),

  h(Field, { label: `钩子（${draft.hooks.length}）`, hint: '没有钩子不能派工，也不能到待发' },
    h('div', { className: 'ms-stack' },
      draft.hooks.length === 0
        ? h('div', { className: 'ms-muted', style: { fontSize: 12 } }, '还没有钩子')
        : draft.hooks.map((hook) => h('div', { key: hook.id, className: 'ms-row', style: { padding: '4px 0', borderBottom: '1px solid var(--gh-line-soft)' } },
          h('div', { style: { flex: 1 } },
            h('div', null, hook.text),
            h('div', { className: 'ms-muted' }, `${hook.text.length} 字 · ${ATTENTION[hook.attention] ?? ''}${hook.supports ? ` · ${hook.supports}` : ''}`),
          ),
          h(Button, { small: true, variant: 'danger', onClick: () => removeHook(hook.id) }, '移除'),
        )),
      h('div', { style: { width: 260 } }, h(Select, {
        value: '',
        onChange: addHook,
        placeholder: '从钩子库挑一条…',
        options: hooks
          .filter((hook) => !draft.hooks.some((each) => each.id === hook.id))
          .map((hook) => ({ value: hook.id, label: hook.text.slice(0, 22) })),
      })),
    )),

  h(Card, {
    title: `大纲（${outline.length} 节）`,
    actions: h('div', { className: 'ms-row', style: { gap: 6 } },
      h(Button, { small: true, onClick: stretch, disabled: stretching },
        stretching ? '铺着…' : '照结构铺大纲'),
      outline.length > 0
        ? h(Button, { small: true, variant: 'primary', onClick: saveOutline }, '保存大纲')
        : null,
    ),
  },
  outline.length === 0
    ? h('div', { className: 'ms-muted', style: { fontSize: 12.5, lineHeight: 1.75 } },
      '还没有骨架。铺大纲会抄第 3 步拆出来的结构：一节该写什么先摆好，正文你自己填。')
    : h('div', { className: 'ms-stack', style: { gap: 10 } },
      outline.map((section, index) => h('div', { key: index },
        h('div', { className: 'ms-row', style: { gap: 6, marginBottom: 4, alignItems: 'flex-start' } },
          h('span', { style: { fontSize: 12, fontWeight: 600, lineHeight: '18px', flex: '0 0 auto' } },
            String(index + 1)),
          h('span', { className: 'ms-muted', style: { fontSize: 12, lineHeight: 1.6 } },
            section.hint || '这一节没写提示'),
        ),
        h('textarea', {
          className: 'ms-textarea',
          style: { minHeight: 56 },
          value: section.text ?? '',
          placeholder: '这一节写什么',
          onChange: (event) => editSection(index, event.target.value),
        }),
      ))),
  ),

  h(Field, {
    label: '正文（回收后自动填入，也可以手写）',
    hint: '留空也行。打包的时候会用大纲各节拼成正文。',
  },
    h('textarea', {
      className: 'ms-textarea',
      style: { minHeight: 120 },
      value: body,
      onChange: (event) => setBody(event.target.value),
    })),

  h(Card, { title: '交稿给自媒体工作台' },
    desk?.installed
      ? h('div', { className: 'ms-muted', style: { fontSize: 12 } }, '工作台已经连上了。派工会生成一份「写作包」，回来的时候带着标签，你点回收就能读回成稿。')
      : h('div', { className: 'ms-muted', style: { fontSize: 12 } }, desk?.reason ?? '正在检查…'),
    h('div', { className: 'ms-row', style: { marginTop: 8 } },
      h(Button, { onClick: prepareDispatch, disabled: busy }, busy ? '处理中…' : '准备写作包'),
      h(Button, { onClick: collect, disabled: busy }, '回收产物'),
    ),
    plan
      ? h('div', { style: { marginTop: 10 } },
        h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 4 } },
          `把下面这份内容交到工作台（带标签 ${plan.link}）：`),
        h('pre', {
          style: {
            whiteSpace: 'pre-wrap',
            fontSize: 12,
            background: 'var(--gh-sky-soft)',
            padding: 10,
            borderRadius: 8,
            maxHeight: 220,
            overflow: 'auto',
          },
        }, JSON.stringify(plan.request, null, 2)),
      )
      : null,
  ),

  h('div', { className: 'ms-row', style: { marginTop: 10 } },
    h(Button, { variant: 'primary', onClick: advance, disabled: !draft.nextState },
      draft.nextState ? `推进到「${STATE_LABEL[draft.nextState]}」` : '已是最后一个状态'),
  ),
  )
}