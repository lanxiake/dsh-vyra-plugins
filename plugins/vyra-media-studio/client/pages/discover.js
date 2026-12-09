/**
 * The discovery page: where outside content enters the workspace.
 *
 * The page is built around one rule the host half enforces and the UI must show:
 * a lead is either real content or an honest failure. A search that the CLI
 * refused, and a read that came back as a login wall, both print the reason in
 * the row rather than disappearing — because a silently empty list teaches the
 * user the tool is broken.
 *
 * @module dsh-vyra-media-studio/client/pages/discover
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get, post, patch } from '../api.js'
import { Button, Card, Dialog, Empty, Field, PageIntro, Pill, Select, TextArea, TextInput } from '../ui/kit.js'
import { SourceCard } from './sources.js'

/** The channels this page offers up front. Others come from the probe. */
const CHANNELS = [
  { value: 'xiaohongshu', label: '小红书（需登录）' },
  { value: 'bilibili', label: 'B站' },
  { value: 'web', label: '网页' },
]

/** What each lead state means, in the words the list shows. */
const STATUS = {
  new: { label: '未拆解', tone: '' },
  torn: { label: '拆解中', tone: 'warn' },
  used: { label: '已用过', tone: 'ok' },
  ignored: { label: '已忽略', tone: '' },
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenTeardown: Function }} props
 */
export function DiscoverPage({ state, reload, toast, onOpenTeardown , go }) {
  const accountId = state?.activeAccountId ?? null
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('xiaohongshu')
  const [probe, setProbe] = useState(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(null)

  const load = useCallback(async () => {
    if (!accountId) { setItems([]); setLoading(false); return }
    setLoading(true)
    const answer = await get('/discoveries', { accountId })
    if (answer?.ok) setItems(answer.items)
    else if (answer?.errors) toast(answer.errors[0], true)
    setLoading(false)
  }, [accountId, toast])

  useEffect(() => { load() }, [load])

  const checkReach = useCallback(async () => {
    const answer = await post('/discoveries/probe', {})
    if (answer?.ok) setProbe(answer)
  }, [])

  useEffect(() => { checkReach() }, [checkReach])

  const runSearch = useCallback(async () => {
    if (!query.trim()) return toast('先写一个关键词', true)
    setBusy(true)
    const answer = await post('/discoveries/search', { accountId, query, channel })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['搜索失败'])[0], true)
    toast(`搜到 ${answer.items.length} 条，新入库 ${answer.items.filter((item) => item.status === 'new').length} 条`)
    await load()
    await reload()
  }, [accountId, channel, load, query, reload, toast])

  const readOne = useCallback(async (item) => {
    if (!item.url) return toast('这条没有链接，请直接粘贴正文', true)
    setBusy(true)
    const answer = await post('/discoveries/read', { accountId, url: item.url, platform: item.platform })
    setBusy(false)
    // A refusal is information, not an error to hide: say what happened.
    if (!answer?.ok) return toast((answer?.errors ?? ['读不到'])[0], true)
    toast('已读入正文')
    await load()
  }, [accountId, load, toast])

  const setStatus = useCallback(async (item, status) => {
    const answer = await post(`/discoveries/${item.id}/status`, { accountId, status })
    if (!answer?.ok) return toast((answer?.errors ?? ['更新失败'])[0], true)
    await load()
  }, [accountId, load, toast])

  /**
   * Open a teardown for this lead.
   *
   * The host half returns the existing teardown when one already exists for the
   * lead, so clicking twice never creates a second one for the same piece.
   */
  const openTeardown = useCallback(async (item) => {
    const answer = await post('/teardowns', { accountId, discoveryId: item.id })
    if (!answer?.ok) return toast((answer?.errors ?? ['开拆解失败'])[0], true)
    await load()
    onOpenTeardown?.(answer.item)
  }, [accountId, load, onOpenTeardown, toast])

  const remove = useCallback(async (item) => {
    const answer = await patch(`/discoveries/${item.id}`, { title: item.title })
    // Deleting a lead belongs to the trash slice; for now it is hidden rather
    // than removed, so nothing is lost before the recycle bin exists.
    await setStatus(item, 'ignored')
  }, [setStatus])

  if (!accountId) return null

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '刷到的爆款、看着像线索的，都记在这儿。同一条链接只存一次，拆过的会标出来。',
      next: { label: '去拆解', onClick: () => go?.('teardown') },
    }),
    h(Card, { title: '到外面找点东西回来' },
      h('div', { className: 'ms-row', style: { marginBottom: 8 } },
        h('div', { style: { width: 170 } },
          h(Select, { value: channel, onChange: setChannel, options: CHANNELS })),
        h('div', { style: { flex: 1 } },
          h(TextInput, { value: query, onChange: setQuery, placeholder: '搜关键词，例如「周报 自动化」' })),
        h(Button, { variant: 'primary', onClick: runSearch, disabled: busy }, busy ? '处理中…' : '搜索'),
        h(Button, { onClick: () => setEditing({ mode: 'paste' }) }, '＋ 粘贴一条'),
      ),
      probe
        ? h('div', { className: 'ms-muted' },
          probe.installed
            ? `Agent Reach 已就绪${probe.channels?.length ? ` · 可用渠道：${probe.channels.slice(0, 8).join(' / ')}` : ''}`
            : `没检测到 Agent Reach。${probe.hint ?? ''}装上之后能自动搜索和抓取，现在手动粘贴也照样能用。`)
        : h('div', { className: 'ms-muted' }, '正在检查 Agent Reach…'),
    ),
    h(SourceCard, { accountId, toast, onCollected: load }),
    h(Card, null,
      loading
        ? h(Empty, null, '载入中…')
        : items.length === 0
          ? h(Empty, null, '还没有线索。搜一个关键词，或者把看到的爆款粘进来。')
          : h('table', { className: 'ms-table' },
            h('thead', null, h('tr', null,
              h('th', { style: { width: 80 } }, '平台'),
              h('th', null, '标题 / 摘要'),
              h('th', { style: { width: 64 } }, '互动'),
              h('th', { style: { width: 80 } }, '状态'),
              h('th', { style: { width: 220 } }, ''),
            )),
            h('tbody', null, items.map((item) => h('tr', { key: item.id },
              h('td', null, item.platform || '—'),
              h('td', null,
                h('div', null, item.title),
                h('div', { className: 'ms-muted' },
                  item.blockedReason
                    ? h('span', { style: { color: 'var(--gh-bad)' } }, `抓取失败：${item.blockedReason}`)
                    : (item.excerpt || item.body || '').slice(0, 80) || '—'),
              ),
              h('td', { className: 'ms-cellnum' }, item.stats?.likes ? String(item.stats.likes) : '—'),
              h('td', null, h(Pill, { tone: STATUS[item.status]?.tone }, STATUS[item.status]?.label ?? item.status)),
              h('td', null, h('div', { className: 'ms-actions' },
                item.url ? h(Button, { small: true, onClick: () => readOne(item), disabled: busy }, '读正文') : null,
                item.status !== 'ignored'
                  ? h(Button, { small: true, onClick: () => openTeardown(item) }, '开拆解')
                  : null,
                h(Button, { small: true, onClick: () => setStatus(item, 'ignored') }, '忽略'),
                h(Button, { small: true, variant: 'danger', onClick: () => remove(item) }, '删'),
              )),
            ))),
          ),
    ),
    editing ? h(PasteDialog, {
      accountId,
      onClose: () => setEditing(null),
      onSaved: async () => { setEditing(null); toast('已入库'); await load(); await reload() },
    }) : null,
  )
}

/** Paste one lead by hand: the path that works with no CLI installed. */
function PasteDialog({ accountId, onClose, onSaved }) {
  const [form, setForm] = useState({ platform: '小红书', title: '', excerpt: '', url: '' })
  const [error, setError] = useState('')
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))

  const submit = async () => {
    if (!form.title.trim()) return setError('标题必填')
    const answer = await post('/discoveries', { accountId, ...form })
    if (!answer?.ok) return setError((answer?.errors ?? ['保存失败']).join('；'))
    await onSaved()
  }

  return h(Dialog, {
    title: '粘贴一条线索',
    onClose,
    footer: [h(Button, { key: 'c', onClick: onClose }, '取消'), h(Button, { key: 's', variant: 'primary', onClick: submit }, '入库')],
  },
  error ? h('div', { className: 'ms-field' }, h('div', { className: 'ms-error' }, error)) : null,
  h(Field, { label: '平台' }, h(TextInput, { value: form.platform, onChange: set('platform') })),
  h(Field, { label: '标题' }, h(TextInput, { value: form.title, onChange: set('title'), placeholder: '照抄原标题' })),
  h(Field, { label: '链接（可选）' }, h(TextInput, { value: form.url, onChange: set('url'), placeholder: 'https://…' })),
  h(Field, { label: '正文 / 摘要' }, h(TextArea, { value: form.excerpt, onChange: set('excerpt'), rows: 5 })),
  )
}