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
import {
  Button, Card, Dialog, Dot, Empty, Field, Pill, Select, TextArea, TextInput,
} from '../ui/kit.js'

/** How each execution mode reads, so a row never implies more than it does. */
const MODE_LABEL = {
  builtin: '本插件自己跑',
  cli: '调本机命令',
  guided: '出任务，结果推回来',
  push: '别人推数据进来',
}

/**
 * What a source can be set to.
 *
 * There is no "every 30 minutes" here, and that is deliberate. The host's
 * scheduled tasks accept day-or-longer recurrences only, so a sub-daily option
 * would be a promise nothing can keep: the value would be stored, the task would
 * still run once a day, and the difference would only surface later as "the
 * timer is broken". Two honest choices beat five that lie.
 */
const INTERVALS = [
  { value: '0', label: '仅手动' },
  { value: '1440', label: '跟着定时任务跑' },
]

/** The rhythms the host can actually express. */
const RHYTHMS = [
  { value: '1440', label: '每天' },
  { value: '10080', label: '每周一' },
]

/** Anything not in the list still has to read as something. */
function intervalLabel(minutes) {
  if (!minutes) return '仅手动'
  const known = INTERVALS.find((entry) => Number(entry.value) === minutes)
  return known ? known.label : '跟着定时任务跑'
}

/** The clock time of the last run, or nothing when it never ran. */
function lastRunTime(source) {
  if (!source.lastRunAt) return ''
  const when = new Date(source.lastRunAt)
  if (Number.isNaN(when.getTime())) return ''
  const hh = String(when.getHours()).padStart(2, '0')
  const mm = String(when.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/**
 * How a source's last run reads.
 *
 * The three outcomes are worded differently on purpose. "Found 12, added 0" and
 * "failed" are the two states that most often get conflated in a crawler UI, and
 * conflating them means a dead source looks the same as a quiet one.
 */
function lastRunText(source) {
  const last = source.lastResult
  if (!last) return '还没跑过'
  const at = lastRunTime(source)
  const when = at ? `上次 ${at}，` : '上次'
  if (last.error) return `${when}没成功：${last.error}`
  if (last.task) return `${when}这个源要人来跑，点「跑一次」会给你任务`
  if (!last.found) return `${when}没有新内容。源是通的`
  return `${when}找到 ${last.found} 条，入库 ${last.added} 条`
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
  const [schedule, setSchedule] = useState(false)
  const [bulkEvery, setBulkEvery] = useState('0')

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

  /**
   * Put one source on an interval.
   *
   * Saving immediately rather than after a confirm: the control sits on the row
   * and reads as a setting, and a setting that needs a second click to stick is
   * the kind of thing people get wrong twice.
   */
  const setEvery = useCallback(async (source, raw) => {
    const everyMinutes = Number(raw) || 0
    const answer = await patch(`/sources/${source.id}`, { everyMinutes })
    if (!answer?.ok) return toast((answer?.errors ?? ['没改成'])[0], true)
    toast(everyMinutes ? '改好了：它会跟着定时任务跑' : '改好了：只在你点的时候跑')
    await load()
  }, [load, toast])

  /**
   * The same interval for every source.
   *
   * This writes the value onto each source instead of storing it once, so there
   * is exactly one answer to "how often does this source run" and no way for a
   * global setting and a per-row setting to disagree.
   */
  const applyBulk = useCallback(async () => {
    const everyMinutes = Number(bulkEvery) || 0
    setBusy(true)
    const answer = await post('/sources/bulk-interval', { accountId, everyMinutes })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['没改成'])[0], true)
    toast(everyMinutes
      ? `改好了：${answer.updated} 个源都会跟着定时任务跑`
      : `改好了：${answer.updated} 个源都改成只手动`)
    await load()
  }, [accountId, bulkEvery, load, toast])

  /**
   * Open the "hand this to a scheduled task" dialog.
   *
   * The plugin does not create the task. The host already owns scheduled work,
   * and a plugin that quietly adds timers leaves you with two places that both
   * think they are in charge. So this fills in the parameters and hands them
   * over; whether a task gets created stays your decision.
   */
  const askSchedule = useCallback(() => { setSchedule(true) }, [])

  const copyText = useCallback(async (text, done) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(done)
    } catch {
      toast('复制没成功，可以手动选中那段', true)
    }
  }, [toast])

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

  // The two ways to get collection to happen without being watched: a timer on
  // each source, or one button that hands the whole job to the host's scheduled
  // tasks. Both live here because they answer the same question.
  h('div', {
    className: 'ms-row',
    style: {
      gap: 8, flexWrap: 'wrap', marginBottom: 12, paddingBottom: 12,
      borderBottom: '1px solid var(--gh-line-soft)',
    },
  },
  h('span', { className: 'ms-muted', style: { fontSize: 12.5 } }, '全部源'),
  h('div', { style: { width: 140 } },
    h(Select, { value: bulkEvery, onChange: setBulkEvery, options: INTERVALS })),
  h(Button, { small: true, onClick: applyBulk, disabled: busy || items.length === 0 }, '应用'),
  h('span', { className: 'ms-spacer' }),
  h(Button, {
    small: true,
    variant: 'ghost',
    onClick: askSchedule,
    title: '生成一条定时任务的参数，交给宿主的自动化任务去跑',
  }, '交给 DSH 定时任务…'),
  ),
  h('div', {
    className: 'ms-muted',
    style: { fontSize: 12, lineHeight: 1.7, marginBottom: 12 },
  }, '不设也行。想看的时候点「跑一次」就是最合适的频率。'),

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
        // The interval sits on the row it changes, so the two never drift: what
        // you read next to a source is what that source is set to.
        h('div', { className: 'ms-row', style: { gap: 6, marginTop: 6 } },
          h('div', { style: { width: 132 } },
            h(Select, {
              value: String(source.everyMinutes ?? 0),
              onChange: (value) => setEvery(source, value),
              options: INTERVALS,
            })),
        ),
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
  schedule ? h(ScheduleDialog, {
    initialEvery: Number(bulkEvery) || 1440,
    onClose: () => setSchedule(false),
    copyText,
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

/**
 * The scheduled-task handover.
 *
 * It fetches the parameters rather than composing them here, because the rrule
 * rules belong to the host, not to this page: the host rejects some recurrences
 * outright, and a client that built one by hand would produce a task that cannot
 * be created. What lands on screen is exactly what the host would accept.
 */
function ScheduleDialog({ initialEvery, onClose, copyText }) {
  const [every, setEvery] = useState(String(initialEvery))
  const [answer, setAnswer] = useState(null)
  const [failed, setFailed] = useState('')

  useEffect(() => {
    let alive = true
    setAnswer(null)
    setFailed('')
    get('/schedule-task', { everyMinutes: every }).then((next) => {
      if (!alive) return
      if (next?.ok) setAnswer(next)
      else setFailed((next?.errors ?? ['没能生成'])[0])
    })
    return () => { alive = false }
  }, [every])

  const task = answer?.task
  const text = task
    ? [
      `title: ${task.title}`,
      `rrule: ${task.rrule.replace('\n', ' ')}`,
      `prompt: ${task.prompt}`,
      `target: ${task.target}`,
    ].join('\n')
    : ''

  return h(Dialog, {
    title: '交给 DSH 定时任务',
    subtitle: '本插件不自建调度器。这里只生成参数，建不建由你决定。',
    onClose,
    wide: true,
    footer: h('div', { className: 'ms-row' },
      task
        ? h(Button, { onClick: () => copyText(text, '参数已复制，粘给 agent 就能建这条任务') }, '复制参数')
        : null,
      h(Button, { variant: 'primary', onClick: onClose }, '知道了'),
    ),
  },
  h(Field, { label: '多久跑一次', hint: '宿主的定时任务只接受按天或以更长的周期，所以这里只有两种。' },
    h('div', { style: { width: 160 } },
      h(Select, { value: every, onChange: setEvery, options: RHYTHMS }))),

  failed
    ? h('div', { style: { color: 'var(--gh-bad)', fontSize: 13, lineHeight: 1.7 } }, failed)
    : !task
      ? h(Empty, null, '正在算…')
      : h('div', { className: 'ms-stack', style: { gap: 10 } },
        h('div', null,
          h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 4 } }, '任务名'),
          h('div', { style: { fontSize: 13.5, fontWeight: 600 } }, task.title)),
        h('div', null,
          h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 4 } }, '多久跑'),
          h('div', { style: { fontSize: 13, lineHeight: 1.7 } }, answer.human ?? task.rrule)),
        h('div', null,
          h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 4 } }, '跑起来做什么'),
          h(TextArea, { value: task.prompt, onChange: () => {}, rows: 3 })),
        h('div', null,
          h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 4 } }, '规则原文'),
          h(TextArea, { value: task.rrule, onChange: () => {}, rows: 2 })),
        // A frequency that got rounded down has to say so, or the user reads
        // one thing and gets another.
        answer.fallback
          ? h('div', {
            style: {
              fontSize: 12.5, lineHeight: 1.75, color: 'var(--gh-ink)',
              backgroundColor: 'var(--gh-sand-soft)', borderRadius: 10,
              border: '1px solid var(--gh-sand)', padding: '8px 10px',
            },
          }, answer.fallback)
          : null,
        answer.why
          ? h('div', {
            className: 'ms-muted',
            style: { fontSize: 12.5, lineHeight: 1.75 },
          }, answer.why)
          : null,
      ),
  )
}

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
