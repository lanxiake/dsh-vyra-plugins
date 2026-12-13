/**
 * 研究: what the finished pieces actually say, and the questions behind them.
 *
 * Two halves, and the order matters.
 *
 * The top half is **mined, not written**. It cross-tabs the publishes already in
 * the workspace and reports what correlates with a better number. Nobody types
 * it, so it cannot drift; the arithmetic is the same every time it loads, and a
 * pattern that does not clear the sample floor says so instead of inventing a
 * conclusion. This is the feedback edge of the loop: without it the six steps
 * are a straight line that never learns anything.
 *
 * The bottom half is a **question** with findings hanging off it. A finding
 * quotes what it came from, because a claim you cannot quote is a claim nobody
 * can check later. One click turns a finding into a topic, and the topic keeps
 * the trail back, so a result can be traced to the claim that caused it.
 *
 * @module dsh-vyra-media-studio/client/pages/research
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import {
  Bar, Button, Card, Dialog, Dot, Empty, Field, PageIntro, Pill, Stat, TextArea, TextInput,
} from '../ui/kit.js'

/** Confidence, said the way a person says it. */
const CONFIDENCE = {
  high: { label: '我确定', tone: 'ok' },
  medium: { label: '大致如此', tone: 'warn' },
  low: { label: '只是猜测', tone: 'bad' },
}

/**
 * One mined pattern: the table, then the sentence it supports.
 *
 * The sentence is generated server-side from the same numbers in the table, so
 * the two can never disagree.
 */
function PatternCard({ finding }) {
  const best = finding.rows[0]
  const worst = finding.rows[finding.rows.length - 1]
  const span = best && worst ? Math.max(best.value - worst.value, 0.0001) : 1

  return h(Card, { title: finding.title },
    h('div', { className: 'ms-muted', style: { marginBottom: 14, lineHeight: 1.8 } }, finding.statement),
    h('div', { className: 'ms-stack', style: { gap: 12 } },
      finding.rows.map((row) => h('div', { key: row.key },
        h('div', { className: 'ms-row', style: { marginBottom: 4 } },
          h('span', { style: { fontWeight: 600 } }, row.label),
          h('span', { className: 'ms-muted', style: { fontSize: 12 } },
            ` ${(row.value * 100).toFixed(1)}% · ${row.n} 条`),
          h('span', { className: 'ms-spacer' }),
          row.weak ? h(Pill, { tone: 'warn' }, '样本不够') : null,
        ),
        h(Bar, { value: row.weak ? (row.value / span) * 0.6 : row.value / span, tone: row.weak ? 'warn' : 'accent' }),
      )),
    ),
    h('div', { className: 'ms-muted', style: { marginTop: 14, fontSize: 12 } },
      `一共 ${finding.n} 条数据，低于 ${3} 条的分组还不算数。`),
  )
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, go: Function }} props
 */
export function ResearchPage({ state, reload, toast, go }) {
  const accountId = state?.activeAccountId ?? null
  const [patterns, setPatterns] = useState({ items: [], top: null })
  const [projects, setProjects] = useState([])
  const [schemes, setSchemes] = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [findingFor, setFindingFor] = useState(null)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const [mined, list, providers] = await Promise.all([
      get('/research/patterns', { accountId }),
      get('/research', { accountId }),
      get('/providers'),
    ])
    if (mined?.ok) setPatterns({ items: mined.items ?? [], top: mined.top ?? null })
    if (list?.ok) setProjects(list.items ?? [])
    if (providers?.ok) setSchemes(providers.research ?? [])
    setLoading(false)
  }, [accountId])

  useEffect(() => { load() }, [load])

  const saveProject = useCallback(async (draft) => {
    const answer = draft.id
      ? await patch(`/research/${draft.id}`, draft)
      : await post('/research', { ...draft, accountId })
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast('存好了')
    setEditing(null)
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  const addFinding = useCallback(async (draft) => {
    const answer = await post('/research/findings', { ...draft, accountId })
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast('记下了')
    setFindingFor(null)
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  const removeFinding = useCallback(async (id) => {
    const answer = await del(`/research/findings/${id}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删不掉'])[0], true)
    await load()
    await reload()
  }, [load, reload, toast])

  const toIdea = useCallback(async (finding) => {
    const answer = await post(`/research/findings/${finding.id}/to-idea`, {
      audience: '',
      problem: finding.claim,
      angle: '',
    })
    if (!answer?.ok) {
      // The topic rules are strict on purpose; the reason is worth showing.
      return toast((answer?.errors ?? ['成不了选题'])[0], true)
    }
    toast('已变成一条选题')
    await load()
    await reload()
    go?.('ideas')
  }, [go, load, reload, toast])

  if (!accountId) return null

  const usable = patterns.items.filter((finding) => !finding.weak)
  // The bar the digging uses. Repeating it here is deliberate: "not enough
  // data" is the one message that is useless without the number to reach.
  const MIN_SAMPLE = 3
  const torn = state?.counts?.teardowns ?? 0
  const short = patterns.items.filter((finding) => finding.weak).length

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '把已经发出去的数据反过来用：哪种钩子点得动、结构写多长还能读完，以及你手上还没答完的问题。',
      next: { label: '去选题', onClick: () => go?.('ideas') },
    }),

    // ---- the schemes this stage offers ---------------------------------
    // Several ways to research, and the page says which ones this machine can
    // actually run. A missing one stays visible with its install line, so the
    // stage never looks like it has only one option.
    schemes.length > 0
      ? h(Card, { title: '可以用哪几种方式' },
        h('div', { className: 'ms-stack', style: { gap: 10 } }, schemes.map((scheme) => h('div', {
          key: scheme.id,
          className: 'ms-guide-rule',
          style: { alignItems: 'flex-start' },
        },
        h(Dot, { tone: scheme.available ? 'ok' : 'warn' }),
        h('span', { style: { flex: 1, minWidth: 0 } },
          h('b', null, scheme.label),
          h('span', { className: 'ms-muted' }, ` ${scheme.summary}`),
          scheme.available
            ? null
            : h('span', { className: 'ms-muted', style: { display: 'block', color: 'var(--gh-warn)' } },
              `${scheme.reason ?? ''}${scheme.install ? ` · ${scheme.install}` : ''}`),
        ),
        ))))
      : null,

    // ---- mined patterns ------------------------------------------------
    h('div', { className: 'ms-row', style: { margin: '18px 0 8px' } },
      h('b', null, '数据自己说的'),
      h('span', { className: 'ms-spacer' }),
      usable.length > 0
        ? h(Pill, { tone: 'ok' }, `${usable.length} 条结论站得住`)
        : h(Pill, { tone: 'warn' }, '还没有站得住的结论'),
    ),

    loading
      ? h(Card, null, h(Empty, null, '载入中…'))
      : patterns.items.length === 0
        // "No data yet" is a state, not the end of the page. What the reader
        // needs is the next move and a door to it, so both are here.
        ? h(Card, { tone: 'sky' },
          h('div', { style: { fontSize: 13.5, lineHeight: 1.85 } },
            torn === 0
              ? '这里现在还没有数据。它算的是你已经发过、已经拆过的东西，你还没有。'
              : `这里现在还没有数据。你有 ${torn} 条拆解，但还没有发布记录可以拿来算。`),
          h('div', { className: 'ms-muted', style: { fontSize: 12.5, marginTop: 8, lineHeight: 1.75 } },
            `两组数据一交叉，每条要够 ${MIN_SAMPLE} 条才敢下结论。先去拆几条，等发过的内容回来再算。`),
          h('div', { className: 'ms-row', style: { marginTop: 12, gap: 8 } },
            h(Button, { variant: 'primary', onClick: () => go?.('teardown') }, '去拆解'),
            h(Button, { onClick: () => go?.('discover') }, '先去采点线索')),
        )
        : h('div', null,
          h('div', { className: 'ms-grid two', style: { marginBottom: 18 } },
            patterns.items.map((finding) => h(PatternCard, { key: finding.id, finding }))),
          // A page full of "样本不够" pills with nothing to do about it is a
          // dead end. Say how many are short and where the samples come from.
          short > 0
            ? h('div', {
              className: 'ms-muted',
              style: { fontSize: 12.5, lineHeight: 1.75, marginBottom: 18 },
            }, `还有 ${short} 组样本不到 ${MIN_SAMPLE} 条，它们的结论先别用。`, ' ',
            h(Button, { small: true, onClick: () => go?.('teardown') }, '多拆几条'),
            )
            : null,
        ),

    patterns.top
      ? h(Card, { tone: 'mint', title: '这一条最值得先动手' },
        h('div', { style: { lineHeight: 1.8 } }, patterns.top.statement),
        h('div', { className: 'ms-muted', style: { marginTop: 10, fontSize: 12 } },
          `依据 ${patterns.top.n} 条数据，不是猜的。`),
      )
      : null,

    // ---- questions -----------------------------------------------------
    h('div', { className: 'ms-row', style: { margin: '18px 0 8px' } },
      h('b', null, `我在研究的问题（${projects.length}）`),
      h('span', { className: 'ms-spacer' }),
      h(Button, { variant: 'primary', onClick: () => setEditing({ title: '', question: '' }) }, '＋ 提一个问题'),
    ),

    projects.length === 0
      ? h(Card, null, h(Empty, { icon: '◎' }, '还没有研究项目。先提一个你真想知道答案的问题，比如「什么开头让人愿意读完」。'))
      : h('div', { className: 'ms-stack' }, projects.map((project) => h(Card, {
        key: project.id,
        title: project.title,
        actions: h('div', { className: 'ms-row', style: { gap: 8 } },
          h(Pill, { tone: project.status === 'concluded' ? 'ok' : 'warn' },
            project.status === 'concluded' ? '已下结论' : '在查'),
          h(Button, { small: true, onClick: () => setEditing(project) }, '改'),
          h(Button, {
            small: true,
            variant: 'danger',
            onClick: async () => {
              const answer = await del(`/research/${project.id}`)
              if (!answer?.ok) return toast('删不掉', true)
              await load()
              await reload()
            },
          }, '删'),
        ),
      },
      h('div', { className: 'ms-muted', style: { marginBottom: 12 } }, `问题：${project.question}`),
      project.conclusion
        ? h('div', { className: 'ms-intro', style: { padding: '12px 16px', marginBottom: 12 } },
          h('b', null, '结论：'), h('span', null, project.conclusion))
        : null,

      (project.findings ?? []).length === 0
        ? h(Empty, null, '还没有记录。查到什么就记一条，带上原文。')
        : h('div', { className: 'ms-stack', style: { gap: 10 } },
          project.findings.map((finding) => {
            const mark = CONFIDENCE[finding.confidence] ?? CONFIDENCE.medium
            return h('div', {
              key: finding.id,
              className: 'ms-guide-step',
              'data-tone': finding.confidence === 'high' ? 'mint' : 'sky',
            },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontWeight: 600, marginBottom: 4 } }, finding.claim),
              finding.quote
                ? h('div', { className: 'ms-muted', style: { fontSize: 13, lineHeight: 1.7 } },
                  `「${finding.quote}」${finding.sourceLabel ? ` —— ${finding.sourceLabel}` : ''}`)
                : null,
              h('div', { className: 'ms-row', style: { marginTop: 8, gap: 8 } },
                h(Pill, { tone: mark.tone }, mark.label),
                finding.usedByIdeaId ? h(Pill, { tone: 'ok' }, '已变成选题') : null,
                h('span', { className: 'ms-spacer' }),
                finding.usedByIdeaId
                  ? null
                  : h(Button, { small: true, onClick: () => toIdea(finding) }, '变成选题'),
                h(Button, { small: true, variant: 'ghost', onClick: () => removeFinding(finding.id) }, '删'),
              ),
            ),
            )
          }),
        ),
      h('div', { style: { marginTop: 12 } },
        h(Button, { small: true, onClick: () => setFindingFor(project) }, '＋ 记一条发现')),
      ))),

    editing ? h(ProjectDialog, {
      value: editing,
      onClose: () => setEditing(null),
      onSave: saveProject,
    }) : null,
    findingFor ? h(FindingDialog, {
      project: findingFor,
      onClose: () => setFindingFor(null),
      onSave: addFinding,
    }) : null,
  )
}

/** The question form. A project with no question cannot be answered. */
function ProjectDialog({ value, onClose, onSave }) {
  const [title, setTitle] = useState(value.title ?? '')
  const [question, setQuestion] = useState(value.question ?? '')
  const [conclusion, setConclusion] = useState(value.conclusion ?? '')

  return h(Dialog, {
    title: value.id ? '改这个研究' : '提一个问题',
    subtitle: '问题要具体到能回答。答不出答案的问题，写出来也只会一直挂着。',
    onClose,
    footer: h('div', { className: 'ms-row' },
      h(Button, { variant: 'ghost', onClick: onClose }, '取消'),
      h(Button, {
        variant: 'primary',
        onClick: () => onSave({ ...value, title, question, conclusion }),
      }, '保存'),
    ),
  },
  h(Field, { label: '给这个研究起个名字' },
    h(TextInput, { value: title, onChange: setTitle, placeholder: '例如：什么开头让人愿意读完' })),
  h(Field, { label: '你要回答的那个问题', hint: '具体到能用一条发现回答。' },
    h(TextArea, { value: question, onChange: setQuestion, rows: 3, placeholder: '例如：处境开场和结论开场，哪种完读率更高？' })),
  h(Field, { label: '结论（查清了再填）', hint: '没查清就空着，空着不代表没做完。' },
    h(TextArea, { value: conclusion, onChange: setConclusion, rows: 3 })),
  )
}

/** The finding form. A quote is optional; a source for a borrowed claim is not. */
function FindingDialog({ project, onClose, onSave }) {
  const [claim, setClaim] = useState('')
  const [quote, setQuote] = useState('')
  const [sourceLabel, setSourceLabel] = useState('')
  const [confidence, setConfidence] = useState('medium')

  return h(Dialog, {
    title: `记一条发现 · ${project.title}`,
    subtitle: '一条发现说一件事。原文那一栏能填就填，以后回头核对全靠它。',
    onClose,
    footer: h('div', { className: 'ms-row' },
      h(Button, { variant: 'ghost', onClick: onClose }, '取消'),
      h(Button, {
        variant: 'primary',
        onClick: () => onSave({ researchId: project.id, claim, quote, sourceLabel, confidence }),
      }, '记下'),
    ),
  },
  h(Field, { label: '这条发现是什么', hint: '一句话说完，至少 8 个字。' },
    h(TextArea, { value: claim, onChange: setClaim, rows: 2, placeholder: '例如：处境开头的完读率比结论开头高两成' })),
  h(Field, { label: '原文（可空）' },
    h(TextArea, { value: quote, onChange: setQuote, rows: 2, placeholder: '照抄一句，别用自己的话概括' })),
  h(Field, { label: '出自哪里（可空）' },
    h(TextInput, { value: sourceLabel, onChange: setSourceLabel, placeholder: '例如：《周报自动化的七种做法》' })),
  h(Field, { label: '我有多确定' },
    h('div', { className: 'ms-row' }, ['high', 'medium', 'low'].map((tone) => h(Button, {
      key: tone,
      small: true,
      variant: confidence === tone ? 'primary' : undefined,
      onClick: () => setConfidence(tone),
    }, CONFIDENCE[tone].label)))),
  )
}
