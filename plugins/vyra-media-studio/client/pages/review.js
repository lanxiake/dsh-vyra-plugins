/**
 * The publish and review page.
 *
 * Two behaviours carry the weight here:
 *
 * - the pre-publish check is shown *before* the publish button, with the exact
 *   words that would be refused, so the gate teaches instead of blocking;
 * - the funnel names the one transition that lost the most readers, because
 *   "change one thing next time" only works if the page says which thing.
 *
 * @module dsh-vyra-media-studio/client/pages/review
 */

import { createElement as h, useCallback, useEffect, useMemo, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import { Button, Card, Dialog, Empty, Field, PageIntro, Pill, Select, TextInput } from '../ui/kit.js'

/** The six steps a publish record carries. */
const STEPS = [
  ['title', '标题'],
  ['cover', '封面'],
  ['body', '正文'],
  ['tags', '标签与话题'],
  ['timing', '首发时段'],
  ['after', '发布后'],
]

/** What each step is expected to affect. */
const EFFECTS = [
  { value: 'pool', label: '人群匹配' },
  { value: 'click', label: '点击' },
  { value: 'completion', label: '完读' },
  { value: 'boost', label: '加推' },
]

const METRICS = [
  ['exposure', '曝光'],
  ['clicks', '点击'],
  ['completions', '完读'],
  ['interactions', '互动'],
]

/**
 * @param {{ state: object | null, reload: Function, toast: Function, focus?: string }} props
 */
export function ReviewPage({ state, reload, toast, focus , go }) {
  const accountId = state?.activeAccountId ?? null
  const [items, setItems] = useState([])
  const [drafts, setDrafts] = useState([])
  const [currentId, setCurrentId] = useState(null)
  const [gate, setGate] = useState(null)
  const [diagnosis, setDiagnosis] = useState(null)
  const [attribution, setAttribution] = useState(null)
  const [loading, setLoading] = useState(true)
  const [metricsOpen, setMetricsOpen] = useState(null)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const [list, draftList] = await Promise.all([
      get('/publishes', { accountId }),
      get('/drafts', { accountId }),
    ])
    if (list?.ok) {
      setItems(list.items)
      setCurrentId((current) => {
        if (current && list.items.some((row) => row.id === current)) return current
        if (focus && list.items.some((row) => row.id === focus)) return focus
        return list.items[0]?.id ?? null
      })
      if (focus) {
        const target = list.items.find((row) => row.id === focus)
        if (target) {
          const check = await post(`/publishes/${target.id}/check`, { accountId })
          setGate(check)
        }
      }
    }
    if (draftList?.ok) setDrafts(draftList.items)
    setLoading(false)
  }, [accountId, focus])

  useEffect(() => { load() }, [load])

  const current = useMemo(() => items.find((row) => row.id === currentId) ?? null, [items, currentId])
  const draft = useMemo(
    () => (current ? drafts.find((row) => row.id === current.draftId) ?? null : null),
    [current, drafts],
  )

  // The diagnosis and the existing attribution follow the selection, so the
  // write-back controls always describe the piece on screen.
  useEffect(() => {
    if (!current || !accountId) { setDiagnosis(null); setAttribution(null); return }
    let live = true
    Promise.all([
      get(`/attributions/diagnose/${current.id}`, { accountId }),
      get(`/attributions/of/${current.id}`, { accountId }),
    ]).then(([diag, attr]) => {
      if (!live) return
      setDiagnosis(diag?.ok ? diag : null)
      setAttribution(attr?.ok ? attr.item : null)
    })
    return () => { live = false }
  }, [accountId, current?.id, current?.day24, current?.firstHour])

  const titleOf = (row) => drafts.find((entry) => entry.id === row.draftId)?.title ?? '（草稿已删）'

  const runCheck = useCallback(async () => {
    if (!current) return
    const answer = await post(`/publishes/${current.id}/check`, { accountId })
    setGate(answer)
    if (answer?.ok) toast('发布前检查通过')
    else toast('检查没通过，见下面列出的词', true)
  }, [accountId, current, toast])

  const savePlan = useCallback(async (plan) => {
    if (!current) return
    const answer = await patch(`/publishes/${current.id}`, { accountId, ...plan })
    if (!answer?.ok) return toast((answer?.errors ?? ['保存失败'])[0], true)
    toast('已保存')
    await load()
  }, [accountId, current, load, toast])

  const publish = useCallback(async () => {
    if (!current) return
    const answer = await post(`/publishes/${current.id}/go`, { accountId, url: current.url })
    if (!answer?.ok) {
      setGate(answer)
      return toast((answer?.errors ?? ['发布失败'])[0], true)
    }
    toast('已登记发布')
    await load()
    await reload()
  }, [accountId, current, load, reload, toast])

  const remove = useCallback(async () => {
    if (!current) return
    const answer = await del(`/publishes/${current.id}?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败'])[0], true)
    toast('已删除')
    setCurrentId(null)
    await load()
    await reload()
  }, [accountId, current, load, reload, toast])

  if (!accountId) return null

  if (!loading && items.length === 0) {
    return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '录两轮数：首小时和 24 小时。看完读和点击比平时差多少，再把结论写回画像或选题。',
      next: { label: '回今日', onClick: () => go?.('today') },
    }), h(Card, null,
      h(Empty, null, '还没有发布记录。工单推进到「待发」后，在「排产」里挑一天。'),
    ))
  }

  const funnel = current?.funnel
  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { marginBottom: 10 } },
      h('div', { style: { minWidth: 260 } }, h(Select, {
        value: currentId ?? '',
        onChange: (id) => { setCurrentId(id); setGate(null) },
        options: items.map((row) => ({ value: row.id, label: titleOf(row).slice(0, 26) })),
      })),
      current?.publishedAt ? h(Pill, { tone: 'ok' }, '已发布') : h(Pill, { tone: 'warn' }, '未发布'),
      h('span', { className: 'ms-spacer' }),
      h(Button, { small: true, variant: 'danger', onClick: remove }, '删除'),
    ),
    current ? h('div', { className: 'ms-grid two' },
      h(Card, { title: '发布前检查' },
        h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 8 } },
          '检查标题与正文里的绝对化、保证、夸大说法。'),
        h(Button, { onClick: runCheck }, '跑一次检查'),
        gate
          ? gate.ok
            ? h('div', { style: { marginTop: 8 } }, h(Pill, { tone: 'ok' }, '通过'))
            : h('div', { style: { marginTop: 8 } },
              h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 4 } }, '这些词会被拦：'),
              h('div', { className: 'ms-row', style: { flexWrap: 'wrap', gap: 6 } },
                (gate.hits ?? []).map((hit) => h(Pill, { key: hit.word, tone: 'bad' }, `${hit.word}（${hit.category}）`))),
            )
          : null,
      ),
      h(Card, { title: '两轮读数' },
        h('table', { className: 'ms-table' },
          h('thead', null, h('tr', null, h('th', null, '指标'), h('th', null, '首 1 小时'), h('th', null, '24 小时'))),
          h('tbody', null, METRICS.map(([key, label]) => h('tr', { key },
            h('td', null, label),
            h('td', { className: 'ms-cellnum' }, current.firstHour ? String(current.firstHour[key]) : '—'),
            h('td', { className: 'ms-cellnum' }, current.day24 ? String(current.day24[key]) : '—'),
          ))),
        ),
        h('div', { className: 'ms-row', style: { marginTop: 8 } },
          h(Button, { small: true, onClick: () => setMetricsOpen('firstHour') }, '录首 1 小时'),
          h(Button, { small: true, onClick: () => setMetricsOpen('day24') }, '录 24 小时'),
        ),
      ),
    ) : null,
    current ? h(Card, { title: '漏斗' },
      funnel
        ? h('div', { className: 'ms-stack' },
          ...[
            ['曝光', current.day24?.exposure ?? current.firstHour?.exposure ?? 0, ''],
            ['点击', current.day24?.clicks ?? current.firstHour?.clicks ?? 0, `${(funnel.ctr * 100).toFixed(1)}%`],
            ['完读', current.day24?.completions ?? current.firstHour?.completions ?? 0, `${(funnel.completion * 100).toFixed(1)}%`],
            ['互动', current.day24?.interactions ?? current.firstHour?.interactions ?? 0, `${(funnel.engagement * 100).toFixed(1)}%`],
          ].map(([label, value, ratio]) => h('div', { key: label, className: 'ms-row' },
            h('span', { style: { width: 48 } }, label),
            h('b', { className: 'ms-cellnum' }, String(value)),
            h('span', { className: 'ms-spacer' }),
            h('span', { className: 'ms-muted' }, ratio),
          )))
        : h('div', { className: 'ms-muted', style: { fontSize: 12 } }, '还没有读数。')
    ) : null,
    current && !current.publishedAt ? h(Card, { title: '登记发布' },
      h(Field, { label: '标签三档（主题 / 问题 / 人群）',
        hint: '三档都得填。只打主题标签，正在搜问题的人就找不到你。' },
        h('div', { className: 'ms-grid three' },
          h(TextInput, {
            value: current.tags?.topic ?? '', placeholder: '主题',
            onChange: (value) => savePlan({ tags: { ...(current.tags ?? {}), topic: value } }),
          }),
          h(TextInput, {
            value: current.tags?.problem ?? '', placeholder: '问题（用户会搜的词）',
            onChange: (value) => savePlan({ tags: { ...(current.tags ?? {}), problem: value } }),
          }),
          h(TextInput, {
            value: current.tags?.audience ?? '', placeholder: '人群',
            onChange: (value) => savePlan({ tags: { ...(current.tags ?? {}), audience: value } }),
          }),
        )),
      h(Field, { label: '发布链接' },
        h(TextInput, { value: current.url, placeholder: 'https://…', onChange: () => {} })),
      h(Button, { variant: 'primary', onClick: publish }, '登记发布'),
    ) : null,
    current ? h(Card, { title: '六步清单' },
      h('div', { className: 'ms-stack' }, STEPS.map(([id, label]) => {
        const step = (current.steps ?? []).find((row) => row.step === id) ?? { step: id, did: '', effect: 'pool' }
        return h('div', { key: id, className: 'ms-row' },
          h('span', { style: { width: 80 } }, label),
          h('div', { style: { flex: 1 } },
            h(TextInput, {
              value: step.did,
              placeholder: '这一步做了什么',
              onChange: (value) => {
                const steps = STEPS.map(([each]) => (current.steps ?? []).find((row) => row.step === each) ?? { step: each, did: '', effect: 'pool' })
                savePlan({ steps: steps.map((row) => (row.step === id ? { ...row, did: value } : row)) })
              },
            })),
          h('div', { style: { width: 110 } },
            h(Select, {
              value: step.effect,
              options: EFFECTS,
              onChange: (value) => {
                const steps = STEPS.map(([each]) => (current.steps ?? []).find((row) => row.step === each) ?? { step: each, did: '', effect: 'pool' })
                savePlan({ steps: steps.map((row) => (row.step === id ? { ...row, effect: value } : row)) })
              },
            })),
        )
      })),
    ) : null,
    metricsOpen && current ? h(MetricsDialog, {
      accountId,
      publishId: current.id,
      round: metricsOpen,
      initial: metricsOpen === 'firstHour' ? current.firstHour : current.day24,
      onClose: () => setMetricsOpen(null),
      onSaved: async () => { setMetricsOpen(null); toast('已保存'); await load(); await reload() },
    }) : null,
    current ? h(AttributionBlock, {
      accountId,
      publishId: current.id,
      diagnosis,
      attribution,
      onChanged: async () => { await load(); await reload() },
      toast,
    }) : null,
    current?.comments?.length ? h(Card, { title: '评论洞察' },
      h('div', { className: 'ms-stack' }, current.comments.map((comment, index) => h('div', {
        key: index,
        className: 'ms-row',
        style: { padding: '4px 0', borderBottom: '1px solid var(--gh-line-soft)' },
      },
      h('div', { style: { flex: 1 } },
        h('div', null, comment.text),
        h('div', { className: 'ms-muted' }, comment.kind)),
      ))),
    ) : null,
  )
}

/**
 * The write-back controls.
 *
 * The three targets are separate checkboxes rather than one "save" button,
 * because the whole point is that "I learned something" and "I will schedule
 * differently" are different decisions that the user may want to make
 * independently — and undo independently afterwards.
 */
function AttributionBlock({ accountId, publishId, diagnosis, attribution, onChanged, toast }) {
  const [targets, setTargets] = useState(['evidence', 'priority'])
  const [delta, setDelta] = useState('2')
  const [busy, setBusy] = useState(false)

  const toggle = (value) => setTargets((current) => (current.includes(value)
    ? current.filter((entry) => entry !== value)
    : [...current, value]))

  const applyIt = async () => {
    setBusy(true)
    const answer = await post(`/attributions/${publishId}/apply`, {
      accountId,
      targets: targets.length === 0 ? ['none'] : targets,
      priorityDelta: Number(delta) || 0,
      conclusion: diagnosis?.suggestion,
    })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['归因失败'])[0], true)
    toast('已写回')
    await onChanged()
  }

  const undoSelf = async (targetId) => {
    const answer = await del(`/attributions/${attribution.id}/writebacks/${targetId}?accountId=${accountId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['撤销失败'])[0], true)
    toast('已撤销这一条')
    await onChanged()
  }

  if (attribution) {
    return h(Card, { title: '已归因，写回了哪儿' },
      attribution.archived
        ? h('div', { className: 'ms-muted', style: { fontSize: 12 } }, '这条只存了档，哪儿都没写回。')
        : null,
      h('div', { className: 'ms-stack' }, attribution.writeBacks.map((write) => h('div', {
        key: write.targetId,
        className: 'ms-row',
        style: { padding: '5px 0', borderBottom: '1px solid var(--gh-line-soft)' },
      },
      h('div', { style: { flex: 1 } },
        h('div', null, write.target === 'evidence' ? '画像事实' : '选题优先级'),
        h('div', { className: 'ms-muted' },
          write.target === 'evidence'
            ? `成立次数 ${write.before} → ${write.after}`
            : `旧值 ${write.before} → 新值 ${write.after}`)),
      h(Button, { small: true, variant: 'danger', onClick: () => undoSelf(write.targetId) }, '撤销'),
      ))),
      h('div', { className: 'ms-muted', style: { fontSize: 12, marginTop: 6 } },
        `结论：${attribution.conclusion}`),
    )
  }

  if (!diagnosis) return null

  return h(Card, { title: '写回哪里？两项分开记，各管各的' },
    h('div', { className: 'ms-muted', style: { fontSize: 12, marginBottom: 8 } },
      `诊断：卡在${({ click: '点击', completion: '完读', engagement: '互动' })[diagnosis.verdict.layer]}层` +
      `（基线来自${diagnosis.baseline.source === 'history' ? '历史均值' : '经验下界'}）· ${diagnosis.verdict.advice}`),
    h('label', { style: { display: 'flex', gap: 8, padding: '4px 0', cursor: 'pointer' } },
      h('input', { type: 'checkbox', checked: targets.includes('evidence'), onChange: () => toggle('evidence') }),
      h('span', null, '写回画像的「已验证事实」，以后的选题评分都受影响')),
    h('label', { style: { display: 'flex', gap: 8, padding: '4px 0', cursor: 'pointer' } },
      h('input', { type: 'checkbox', checked: targets.includes('priority'), onChange: () => toggle('priority') }),
      h('span', null, '写回选题优先级，影响眼前排产，同一来源的选题会一起动')),
    targets.includes('priority')
      ? h('div', { className: 'ms-row', style: { margin: '4px 0 8px 24px' } },
        h('span', { className: 'ms-muted' }, '增减'),
        h('div', { style: { width: 80 } }, h(TextInput, { value: delta, onChange: setDelta })),
        h('span', { className: 'ms-muted' }, targets.length ? '' : ''),
      )
      : null,
    h('div', { className: 'ms-muted', style: { fontSize: 12, margin: '4px 0 8px' } },
      targets.length === 0 ? '不勾任何一项 = 只存档，不写回任何地方。' : ''),
    h(Button, { variant: 'primary', onClick: applyIt, disabled: busy }, busy ? '处理中…' : '应用回写'),
  )
}

/** Enter one round of metrics, with the funnel's own arithmetic checked first. */
function MetricsDialog({ accountId, publishId, round, initial, onClose, onSaved }) {
  const [values, setValues] = useState(() => Object.fromEntries(METRICS.map(([key]) => [key, String(initial?.[key] ?? '')])))
  const [error, setError] = useState('')

  const submit = async () => {
    const metrics = {}
    for (const [key] of METRICS) metrics[key] = Number(values[key] || 0)
    const answer = await post(`/publishes/${publishId}/metrics`, { accountId, round, metrics })
    if (!answer?.ok) return setError((answer?.errors ?? ['保存失败']).join('；'))
    await onSaved()
  }

  return h(Dialog, {
    title: round === 'firstHour' ? '录入首 1 小时数据' : '录入 24 小时数据',
    onClose,
    footer: [h(Button, { key: 'c', onClick: onClose }, '取消'), h(Button, { key: 's', variant: 'primary', onClick: submit }, '保存')],
  },
  error ? h('div', { className: 'ms-field' }, h('div', { className: 'ms-error' }, error)) : null,
  h('div', { className: 'ms-grid two' }, METRICS.map(([key, label]) => h(Field, { key, label },
    h(TextInput, {
      value: values[key],
      onChange: (value) => setValues((current) => ({ ...current, [key]: value })),
    })))),
  h('div', { className: 'ms-muted', style: { fontSize: 12 } }, '完读不能大于点击，点击不能大于曝光。'),
  )
}