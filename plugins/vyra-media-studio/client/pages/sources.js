/**
 * 采集源: the repeatable half of collection.
 *
 * A paste is a one-off; a source is a thing you poll. Keeping the two apart is
 * what makes daily collection possible without a platform login: this card only
 * ever fetches feeds and re-runs queries, and the `adapter` kind is a documented
 * slot for a dedicated scraper plugin to push rows into.
 *
 * The honesty rule the page is built around: **"found nothing" and "failed" must
 * look different.** A run reports both counts, and the last result stays on the
 * row, so a source that quietly stopped working cannot hide behind an empty
 * table.
 *
 * @module dsh-vyra-media-studio/client/pages/sources
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import { Button, Card, Dialog, Dot, Empty, Field, Pill, TextArea, TextInput } from '../ui/kit.js'

/** How each execution mode reads, so a row never implies more than it does. */
const MODE_LABEL = {
  builtin: '本插件自己跑',
  cli: '调本机命令',
  guided: '出任务，结果推回来',
  push: '别人推数据进来',
}

/** How a source's last run reads. */
function lastRunText(source) {
  const last = source.lastResult
  if (!last) return '还没跑过'
  if (last.error) return `上次没成功：${last.error}`
  if (last.task) return '这是个需要人去跑的源，点「跑一次」会给你任务'
  return `上次找到 ${last.found} 条，入库 ${last.added} 条`
}

/**
 * The sources card, mounted inside 发现.
 *
 * It asks the host which schemes are usable instead of assuming: a missing
 * MediaCrawler shows as "装一下就能用" with the command, not as a button that
 * silently does nothing.
 *
 * @param {{ accountId: string, toast: Function, onCollected: Function }} props
 */
export function SourceCard({ accountId, toast, onCollected }) {
  const [items, setItems] = useState([])
  const [providers, setProviders] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(null)
  const [task, setTask] = useState(null)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const [list, schemes] = await Promise.all([
      get('/sources', { accountId }),
      get('/providers'),
    ])
    if (list?.ok) setItems(list.items ?? [])
    if (schemes?.ok) setProviders(schemes.collect ?? [])
    setLoading(false)
  }, [accountId])

  useEffect(() => { load() }, [load])

  const run = useCallback(async (source) => {
    setBusy(true)
    const answer = await post(`/sources/${source.id}/run`, {})
    setBusy(false)
    // A guided provider answers with a task, which is a success in the only
    // sense available: the source is configured, the work needs a human.
    if (answer?.task) setTask({ source, text: answer.task })
    else if (!answer?.ok) toast((answer?.errors ?? ['没跑成'])[0], true)
    else if (answer.added > 0) toast(`新进来 ${answer.added} 条`)
    else toast(`看了 ${answer.found} 条，都是已经有的`)
    await load()
    await onCollected?.()
  }, [load, onCollected, toast])

  const runAll = useCallback(async () => {
    setBusy(true)
    const answer = await post('/sources/run', { accountId })
    setBusy(false)
    if (!answer?.ok) return toast('没跑成', true)
    const added = answer.results.reduce((sum, row) => sum + (row.added ?? 0), 0)
    const failed = answer.results.filter((row) => !row.ok)
    const tasks = answer.results.filter((row) => row.task)
    toast(
      `${answer.results.length} 个源：新进来 ${added} 条`
      + (failed.length ? `，${failed.length} 个没成功` : '')
      + (tasks.length ? `，${tasks.length} 个在等人跑` : ''),
      failed.length > 0,
    )
    await load()
    await onCollected?.()
  }, [accountId, load, onCollected, toast])

  const toggle = useCallback(async (source) => {
    const answer = await patch(`/sources/${source.id}`, { enabled: !source.enabled })
    if (!answer?.ok) return toast('改不动', true)
    await load()
  }, [load, toast])

  const remove = useCallback(async (source) => {
    const answer = await del(`/sources/${source.id}`)
    if (!answer?.ok) return toast('删不掉', true)
    await load()
  }, [load, toast])

  const save = useCallback(async (draft) => {
    const answer = draft.id
      ? await patch(`/sources/${draft.id}`, draft)
      : await post('/sources', { ...draft, accountId })
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast('存好了')
    setEditing(null)
    await load()
  }, [accountId, load, toast])

  const usable = providers.filter((provider) => provider.available)

  return h(Card, {
    title: '定时去收',
    actions: h('div', { className: 'ms-row', style: { gap: 8 } },
      items.length > 0
        ? h(Button, { small: true, onClick: runAll, disabled: busy }, busy ? '跑着…' : '全跑一遍')
        : null,
      h(Button, {
        small: true,
        variant: 'primary',
        onClick: () => setEditing({ kind: usable[0]?.id ?? 'feed', name: '', target: '', command: '' }),
      }, '＋ 加一个源'),
    ),
  },
  // The schemes are listed even when unusable: a greyed option with its install
  // command is more useful than an option that is not there at all.
  h('div', { className: 'ms-row', style: { gap: 10, flexWrap: 'wrap', marginBottom: 12 } },
    providers.map((provider) => h('span', {
      key: provider.id,
      className: 'ms-row',
      style: { gap: 5, fontSize: 12, color: 'var(--gh-ink-2)' },
      title: provider.reason ?? provider.summary,
    },
    h(Dot, { tone: provider.available ? 'ok' : 'warn' }),
    provider.label,
    ))),

  loading
    ? h(Empty, null, '载入中…')
    : items.length === 0
      ? h(Empty, { icon: '⌕' }, '还没有源。加一个订阅地址，以后它自己去看有没有新的。')
      : h('div', { className: 'ms-stack', style: { gap: 10 } }, items.map((source) => h('div', {
        key: source.id,
        className: 'ms-guide-step',
        'data-tone': source.lastResult?.error ? 'blush' : 'mint',
      },
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { className: 'ms-row', style: { gap: 8, marginBottom: 4 } },
          h('span', { style: { fontWeight: 600 } }, source.name),
          h(Pill, null, providers.find((p) => p.id === source.kind)?.label ?? source.kind),
          source.enabled ? null : h(Pill, { tone: 'warn' }, '已停用'),
          source.totalAdded > 0 ? h(Pill, { tone: 'ok' }, `累计 ${source.totalAdded} 条`) : null,
        ),
        h('div', { className: 'ms-muted', style: { fontSize: 12, lineHeight: 1.7 } },
          source.target || source.command || '（没填目标）'),
        h('div', {
          className: 'ms-muted',
          style: { fontSize: 12, lineHeight: 1.7, color: source.lastResult?.error ? 'var(--gh-bad)' : undefined },
        }, lastRunText(source)),
      ),
      h('div', { className: 'ms-row', style: { gap: 6, flexWrap: 'wrap' } },
        h(Button, { small: true, onClick: () => run(source), disabled: busy }, '跑一次'),
        h(Button, { small: true, onClick: () => toggle(source) }, source.enabled ? '停用' : '启用'),
        h(Button, { small: true, onClick: () => setEditing(source) }, '改'),
        h(Button, { small: true, variant: 'ghost', onClick: () => remove(source) }, '删'),
      ),
      ))),

  editing ? h(SourceDialog, {
    value: editing,
    providers: providers.length > 0 ? providers : PROVIDER_FALLBACK,
    onClose: () => setEditing(null),
    onSave: save,
  }) : null,
  task ? h(Dialog, {
    title: `这个源要人来跑 · ${task.source.name}`,
    subtitle: '本插件调不到它的接口，所以把任务给你。跑完把结果推回这个源，去重和入库还是这里做。',
    onClose: () => setTask(null),
    wide: true,
    footer: h('div', { className: 'ms-row' },
      h(Button, {
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(task.text)
            toast('任务已复制，粘贴给 agent 就行')
          } catch {
            toast('复制没成功，可以手动选中下面这段', true)
          }
        },
      }, '复制任务'),
      h(Button, { variant: 'primary', onClick: () => setTask(null) }, '知道了'),
    ),
  },
  h(TextArea, { value: task.text, onChange: () => {}, rows: 10 }),
  ) : null,
  )
}

/**
 * The schemes, before the host has answered.
 *
 * Only used for the very first render: the dialog must not open with an empty
 * picker for the half second before `/providers` returns.
 */
const PROVIDER_FALLBACK = [
  { id: 'feed', label: '订阅源', summary: '填一个 RSS / Atom 地址。', needs: [], available: true },
  { id: 'search', label: '关键词搜索', summary: '交给 Agent Reach 去搜。', needs: ['agent-reach'], available: true },
  { id: 'adapter', label: '外部推送', summary: '别的工具把数据推到这里。', needs: [], available: true },
]

/** Add or edit one source. The picker only offers what this machine can run. */
function SourceDialog({ value, providers, onClose, onSave }) {
  const [kind, setKind] = useState(value.kind ?? 'feed')
  const [name, setName] = useState(value.name ?? '')
  const [target, setTarget] = useState(value.target ?? '')
  const [command, setCommand] = useState(value.command ?? '')
  const [keywords, setKeywords] = useState((value.keywords ?? []).join('，'))
  const [blocked, setBlocked] = useState((value.blocked ?? []).join('，'))

  const provider = providers.find((entry) => entry.id === kind) ?? providers[0]

  return h(Dialog, {
    title: value.id ? '改这个源' : '加一个采集源',
    subtitle: '同一个地址只入库一次，跑多少遍都不会堆重复。',
    onClose,
    footer: h('div', { className: 'ms-row' },
      h(Button, { variant: 'ghost', onClick: onClose }, '取消'),
      h(Button, {
        variant: 'primary',
        onClick: () => onSave({ ...value, kind, name, target, command, keywords, blocked }),
      }, '保存'),
    ),
  },
  h(Field, { label: '用哪种方式' },
    h('div', { className: 'ms-stack', style: { gap: 6 } }, providers.map((entry) => h(Button, {
      key: entry.id,
      small: true,
      variant: kind === entry.id ? 'primary' : undefined,
      disabled: !entry.available,
      title: entry.reason ?? entry.summary,
      onClick: () => setKind(entry.id),
    }, `${entry.available ? '' : '✕ '}${entry.label}`))),
    h('div', { className: 'ms-hint', style: { marginTop: 8, lineHeight: 1.8 } },
      provider?.available
        ? `${MODE_LABEL[provider.mode] ?? ''}。${provider.summary}`
        : `${provider?.reason ?? ''}${provider?.install ? ` · ${provider.install}` : ''}`)),
  h(Field, { label: '给它起个名字' },
    h(TextInput, { value: name, onChange: setName, placeholder: '例如：内容运营观察' })),
  h(Field, {
    label: provider?.targetLabel ?? '目标',
    hint: provider?.targetHint ? `例如：${provider.targetHint}` : '',
  },
  h(TextInput, { value: target, onChange: setTarget, placeholder: provider?.targetHint ?? '' })),
  kind === 'cli'
    ? h(Field, {
      label: '命令模板',
      hint: '{query} 换成上面的关键词，{limit} 换成条数。命令要输出 JSON，或者一行一个 JSON。',
    },
    h(TextInput, {
      value: command,
      onChange: setCommand,
      placeholder: 'node C:\\path\\to\\cli.js search --q "{query}" --limit {limit}',
    }))
    : null,
  h(Field, { label: '只要提到这些的（逗号隔开，可空）', hint: '空着就全收。填了之后，没有命中的直接丢。' },
    h(TextInput, { value: keywords, onChange: setKeywords, placeholder: '周报，效率，自动化' })),
  h(Field, { label: '不要这些（逗号隔开，可空）' },
    h(TextInput, { value: blocked, onChange: setBlocked, placeholder: '抽奖，广告' })),
  )
}
