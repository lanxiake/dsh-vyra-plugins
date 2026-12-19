/**
 * 作品详情：一篇作品的全部内容。
 *
 * 顶部是主题、标题、阶段和研究按钮，下面四个页签：参考、写作思路、正文、复盘。
 * 研究在后台跑，研究中每 2 秒取一次最新状态，研究结束后通知外壳刷新导航计数。
 * 各页签自己维护编辑中的内容，只有后端数据真的变了才会覆盖，轮询不会冲掉正在写的字。
 *
 * @module dsh-vyra-media-studio/client/pages/work-detail
 */

import { createElement as h, useCallback, useEffect, useRef, useState } from 'react'

import { del, get, patch as patchApi, post } from '../api.js'
import { Button, Card, CardTitle, Dialog, Empty, Field, Glyph, MiniCard, Pill, Segmented, Tabs, TextArea, TextInput } from '../ui/kit.js'
import { METRICS, ResearchPill, STAGES, copyText, firstError, splitLines, stageLabel } from '../ui/studio.js'

/** 页签文字前的小图标。 */
function tabLabel(icon, text) {
  return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
    h(Glyph, { name: icon, size: 15 }), text)
}

const TABS = [
  { id: 'refs', label: tabLabel('book', '参考') },
  { id: 'plan', label: tabLabel('bulb', '写作思路') },
  { id: 'body', label: tabLabel('pen', '正文') },
  { id: 'review', label: tabLabel('chart', '复盘') },
]

/**
 * 作品详情。
 * @param {{ id: string, initialTab?: string, toast: Function, reload?: () => void, onBack: () => void }} props
 */
export function WorkDetail({ id, initialTab, toast, reload, onBack }) {
  const [work, setWork] = useState(null)
  const [running, setRunning] = useState(false)
  const [missing, setMissing] = useState('')
  const [tab, setTab] = useState(initialTab || 'refs')
  const [busy, setBusy] = useState('')
  const wasRunning = useRef(false)

  const load = useCallback(async () => {
    const answer = await get(`/works/${id}`)
    if (answer?.ok) {
      setWork(answer.item)
      setRunning(answer.running === true || answer.item.research.status === 'running')
      setMissing('')
    } else {
      setMissing(firstError(answer, '这篇作品读不出来，返回列表再点一次'))
    }
  }, [id])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [running, load])

  useEffect(() => {
    if (wasRunning.current && !running) reload?.()
    wasRunning.current = running
  }, [running, reload])

  /**
   * 调一个会改动作品的接口：成功就换上新数据并提示，失败就说原因。
   * @returns {Promise<object | null>} 成功时的返回体，失败时 null。
   */
  const act = useCallback(async (label, request, success) => {
    setBusy(label)
    const answer = await request()
    setBusy('')
    if (!answer?.ok) {
      toast(firstError(answer, `${label}没成功，稍后再试`), true)
      return null
    }
    if (answer.item) setWork(answer.item)
    if (success) toast(success)
    reload?.()
    return answer
  }, [toast, reload])

  /** 保存作品字段。 */
  const save = useCallback((fields, success) => act('保存', () => patchApi(`/works/${id}`, fields), success), [act, id])

  /** 开始（或重新开始）研究，然后进入轮询。 */
  const startResearch = async () => {
    const answer = await act('研究', () => post(`/works/${id}/research`))
    if (!answer) return
    setRunning(true)
    load()
  }

  /** 删除作品，删前确认。 */
  const removeWork = async () => {
    if (!window.confirm('删掉这篇作品？参考、思路、正文和复盘会一起删除。')) return
    const answer = await act('删除', () => del(`/works/${id}`))
    if (answer) onBack()
  }

  if (missing) {
    return h('div', { className: 'ms-page' },
      h(Empty, null, missing),
      h('div', { className: 'ms-row', style: { justifyContent: 'center' } }, h(Button, { onClick: onBack }, '返回作品列表')))
  }
  if (!work) return h('div', { className: 'ms-page' }, h(Empty, null, '载入中…'))

  const researchLabel = work.research.status === 'idle' ? '开始研究' : '重新研究'
  const shared = { work, act, busy, toast }

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { gap: 8, marginBottom: 12 } },
      h(Button, { variant: 'ghost', small: true, onClick: onBack }, '← 作品列表'),
      h('span', { className: 'ms-spacer' }),
      h(ResearchPill, { research: work.research }),
      h(Button, { variant: 'primary', small: true, onClick: startResearch, disabled: running || busy !== '' },
        running ? '研究中…' : researchLabel),
      h(Button, { variant: 'danger', small: true, onClick: removeWork, disabled: busy !== '' }, '删除'),
    ),
    h(Card, null,
      h(HeaderFields, { work, onSave: save }),
      h('div', { className: 'ms-row', style: { gap: 8, marginTop: 12 } },
        h('span', { className: 'ms-muted' }, '阶段'),
        h(Segmented, {
          value: work.stage,
          options: STAGES,
          onChange: (stage) => save({ stage }, `已改成「${stageLabel(stage)}」`),
        }),
      ),
    ),
    h('div', { style: { margin: '16px 0 12px' } }, h(Tabs, { value: tab, options: TABS, onChange: setTab })),
    tab === 'refs' ? h(RefsTab, { ...shared, running }) : null,
    tab === 'plan' ? h(PlanTab, shared) : null,
    tab === 'body' ? h(BodyTab, shared) : null,
    tab === 'review' ? h(ReviewTab, shared) : null,
  )
}

/**
 * 主题和标题：离开输入框时保存，内容没变不发请求；保存失败恢复原值。
 * @param {{ work: object, onSave: (fields: object) => Promise<object | null> }} props
 */
function HeaderFields({ work, onSave }) {
  const [topic, setTopic] = useState(work.topic)
  const [title, setTitle] = useState(work.title)

  useEffect(() => {
    setTopic(work.topic)
    setTitle(work.title)
  }, [work.topic, work.title])

  /** 提交一个字段；失败时把输入框恢复成后端的值。 */
  const commit = async (key, value, reset) => {
    if (value.trim() === work[key]) return
    const answer = await onSave({ [key]: value })
    if (!answer) reset(work[key])
  }

  return h('div', { className: 'ms-grid two', style: { gap: 12 } },
    h(Field, { label: '主题', hint: '研究按这句话去搜' },
      h(TextInput, { value: topic, onChange: setTopic, onBlur: () => commit('topic', topic, setTopic) })),
    h(Field, { label: '标题', hint: '可以先空着，写完再定' },
      h(TextInput, { value: title, onChange: setTitle, placeholder: '还没定', onBlur: () => commit('title', title, setTitle) })),
  )
}

/** 参考来源的显示名、标签色调和卡片色调。 */
const ORIGINS = {
  manual: { label: '我加的', pill: 'info', tone: 'lilac', icon: 'link' },
  search: { label: '搜到的', pill: 'ok', tone: 'mint', icon: 'search' },
  history: { label: '我的旧作', pill: 'warn', tone: 'sand', icon: 'book' },
}

/**
 * 参考页签：研究进度、总结、参考列表，以及手动加链接。
 * @param {{ work: object, act: Function, busy: string, running: boolean }} props
 */
function RefsTab({ work, act, busy, running }) {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const { research } = work

  /** 手动加一条参考链接。 */
  const add = async () => {
    const answer = await act('加参考', () => post(`/works/${work.id}/references`, { url, title }), '参考加上了，重新研究时会读它')
    if (!answer) return
    setUrl('')
    setTitle('')
  }

  /** 移除一条参考。 */
  const remove = (reference) => act('移除参考', () => del(`/works/${work.id}/references/${reference.id}`))

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    research.status !== 'idle'
      ? h(Card, {
        title: h(CardTitle, { icon: h(Glyph, { name: 'search', size: 16 }), tone: 'mint' }, '这次研究'),
        tone: research.status === 'failed' ? 'sand' : 'sky',
      },
        h('div', { className: 'ms-stack', style: { gap: 6 } },
          running ? h('div', null, `正在${research.step || '准备'}，可以先去做别的，研究完这里会更新`) : null,
          research.error ? h('div', { className: 'ms-error' }, research.error) : null,
          research.terms.length
            ? h('div', { className: 'ms-chips' },
              h('span', { className: 'ms-muted' }, '搜了：'),
              research.terms.map((term) => h(Pill, { key: term }, term)))
            : null,
          research.summary ? h('div', { style: { lineHeight: 1.75, whiteSpace: 'pre-wrap' } }, research.summary) : null,
          research.notices.map((notice) => h('div', { key: notice, className: 'ms-muted' }, `提示：${notice}`)),
        ))
      : null,
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'link', size: 16 }), tone: 'lilac' }, '加一篇参考'),
    },
      h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
        h('div', { style: { flex: 2, minWidth: 0 } },
          h(TextInput, { value: url, onChange: setUrl, placeholder: '文章链接', 'aria-label': '参考链接' })),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h(TextInput, { value: title, onChange: setTitle, placeholder: '标题（可不填）', 'aria-label': '参考标题' })),
        h(Button, { onClick: add, disabled: busy !== '' || (!url.trim() && !title.trim()) }, '加进来'),
      ),
    ),
    work.references.length === 0
      ? h(Empty, { icon: '⌕' }, running
        ? '正在找参考，找到会显示在这里'
        : '还没有参考。点右上角「开始研究」去搜，或者把看到的好文章链接贴进来')
      : h('div', { className: 'ms-cardgrid-ref' }, work.references.map((reference) => h(ReferenceCard, {
        key: reference.id,
        reference,
        onRemove: () => remove(reference),
      }))),
  )
}

/**
 * 一条参考小卡：整张卡点开阅读文章，标题、来源、可借鉴的点、亮点和摘录。
 * @param {{ reference: object, onRemove: () => void }} props
 */
function ReferenceCard({ reference, onRemove }) {
  const origin = ORIGINS[reference.origin] ?? ORIGINS.search
  const heading = reference.url
    ? h('a', { href: reference.url, target: '_blank', rel: 'noreferrer' }, reference.title)
    : reference.title
  const open = reference.url
    ? () => window.open(reference.url, '_blank', 'noopener,noreferrer')
    : undefined
  return h(MiniCard, {
    tone: origin.tone,
    icon: h(Glyph, { name: origin.icon, size: 16 }),
    title: heading,
    meta: [
      h(Pill, { key: 'origin', tone: origin.pill }, origin.label),
      reference.source ? h('span', { key: 'source' }, reference.source) : null,
    ],
    titleAttr: reference.url ? '点击阅读文章' : undefined,
    onClick: open,
    footer: [
      h(Button, { key: 'remove', small: true, variant: 'ghost', onClick: onRemove }, '移除'),
      reference.url ? h('span', { key: 'go', className: 'ms-mini-go' }, '点击阅读 →') : null,
    ],
  },
  reference.takeaway ? h('div', null, `可以借鉴：${reference.takeaway}`) : null,
  reference.highlight ? h('div', null, `亮点：${reference.highlight}`) : null,
  reference.excerpt
    ? h('div', { className: 'ms-muted ms-mini-text' },
      reference.excerpt.length > 160 ? `${reference.excerpt.slice(0, 160)}…` : reference.excerpt)
    : null,
  )
}

/** 写作思路的四个字段。 */
const PLAN_FIELDS = [
  { key: 'angles', label: '切入角度', hint: '一行一个' },
  { key: 'outline', label: '大纲', hint: '一行一节' },
  { key: 'titles', label: '备选标题', hint: '一行一个，点下面的标题可以直接用' },
  { key: 'hooks', label: '开头钩子', hint: '一行一个' },
]

/**
 * 思路对象转成表单用的多行文本。
 * @param {Record<string, string[]>} plan
 */
function linesOf(plan) {
  return Object.fromEntries(PLAN_FIELDS.map(({ key }) => [key, plan[key].join('\n')]))
}

/**
 * 写作思路页签：四个可编辑的列表，备选标题可以一键用作标题。
 * @param {{ work: object, act: Function, busy: string }} props
 */
function PlanTab({ work, act, busy }) {
  const planKey = JSON.stringify(work.plan)
  const [form, setForm] = useState(() => linesOf(work.plan))

  useEffect(() => { setForm(linesOf(JSON.parse(planKey))) }, [planKey])

  const dirty = PLAN_FIELDS.some(({ key }) => form[key] !== work.plan[key].join('\n'))
  const empty = PLAN_FIELDS.every(({ key }) => work.plan[key].length === 0)

  /** 保存四个列表。 */
  const save = () => act('保存思路', () => patchApi(`/works/${work.id}`, {
    plan: Object.fromEntries(PLAN_FIELDS.map(({ key }) => [key, splitLines(form[key])])),
  }), '思路存好了')

  /** 把一个备选标题设为作品标题。 */
  const pickTitle = (title) => act('用这个标题', () => patchApi(`/works/${work.id}`, { title }), `标题改成「${title}」`)

  /** 把大纲按小标题插到正文末尾；正文为空时就是正文的骨架。 */
  const insertOutline = () => {
    const skeleton = work.plan.outline.map((line) => `## ${line}\n`).join('\n')
    const body = work.body.trim() ? `${work.body.trimEnd()}\n\n${skeleton}` : skeleton
    return act('插入大纲', () => patchApi(`/works/${work.id}`, { body }), '大纲插进正文了，去「正文」页接着写')
  }

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    empty ? h(Empty, { icon: '◎' }, '还没有写作思路。先在「参考」页开始研究，或者直接在下面自己写') : null,
    work.research.summary
      ? h(Card, {
        title: h(CardTitle, { icon: h(Glyph, { name: 'quote', size: 16 }), tone: 'sky' }, '研究总结'),
        tone: 'sky',
      },
        h('div', { style: { lineHeight: 1.75, whiteSpace: 'pre-wrap' } }, work.research.summary))
      : null,
    work.plan.titles.length
      ? h(Card, {
        title: h(CardTitle, { icon: h(Glyph, { name: 'spark', size: 16 }), tone: 'sand' }, '备选标题'),
        tone: 'sand',
      },
        h('div', { className: 'ms-chips' }, work.plan.titles.map((title) => h('button', {
          key: title,
          type: 'button',
          className: 'ms-chip',
          'aria-pressed': work.title === title,
          onClick: () => pickTitle(title),
        }, title))))
      : null,
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'pen', size: 16 }), tone: 'lilac' }, '编辑思路'),
    },
      h('div', { className: 'ms-grid two', style: { gap: 12 } },
        PLAN_FIELDS.map(({ key, label, hint }) => h(Field, { key, label, hint },
          h(TextArea, { value: form[key], onChange: (value) => setForm({ ...form, [key]: value }), rows: 6 })))),
      h('div', { className: 'ms-row', style: { gap: 8, marginTop: 12 } },
        h(Button, { variant: 'primary', onClick: save, disabled: !dirty || busy !== '' }, '保存思路'),
        h(Button, { onClick: insertOutline, disabled: dirty || busy !== '' || work.plan.outline.length === 0 }, '把大纲插入正文'),
        dirty ? h('span', { className: 'ms-muted' }, '有改动还没保存') : null,
      ),
    ),
  )
}

/**
 * 正文页签：自己写，或让 AI 写初稿、按一句话修改；AI 改动可以撤回一次。
 * 也可以把写作包交给自媒体工作台，写完再取回。
 * @param {{ work: object, act: Function, busy: string, toast: Function }} props
 */
function BodyTab({ work, act, busy, toast }) {
  const [body, setBody] = useState(work.body)
  const [instruction, setInstruction] = useState('')
  const [pack, setPack] = useState(null)

  useEffect(() => { setBody(work.body) }, [work.body])

  const dirty = body !== work.body
  const idle = busy === ''

  /** 让 AI 按写作思路写一版。 */
  const draft = () => act('写初稿', () => post(`/works/${work.id}/draft`), '初稿写好了，不满意可以点「回到上一版」')

  /** 按一句话修改正文。 */
  const revise = async () => {
    const answer = await act('修改', () => post(`/works/${work.id}/revise`, { instruction }), '改好了')
    if (answer) setInstruction('')
  }

  /** 撤回最近一次 AI 改动。 */
  const undo = () => act('回到上一版', () => post(`/works/${work.id}/undo-body`), '回到上一版了')

  /** 复制正文。 */
  const copyBody = async () => toast(await copyText(work.body) ? '正文复制好了' : '复制没成功，手动全选复制吧', !work.body)

  /** 生成写作包并打开说明框。 */
  const toDesk = async () => {
    const answer = await act('生成写作包', () => post(`/works/${work.id}/desk`))
    if (answer) setPack({ text: answer.pack, tag: answer.tag })
  }

  /** 从工作台取回写好的内容。 */
  const collect = () => act('从工作台取回', () => post(`/works/${work.id}/desk/collect`), '取回来了，原来的正文可以用「回到上一版」找回')

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'pen', size: 16 }), tone: 'lilac' }, '正文'),
      actions: h('div', { className: 'ms-row', style: { gap: 6 } },
        work.bodyBackup ? h(Button, { small: true, variant: 'ghost', onClick: undo, disabled: !idle }, '回到上一版') : null,
        h(Button, { small: true, variant: 'ghost', onClick: copyBody, disabled: !work.body }, '复制正文'),
        h(Button, { small: true, variant: 'primary', onClick: draft, disabled: !idle },
          busy === '写初稿' ? 'AI 写作中…' : work.body ? 'AI 重写一版' : 'AI 写初稿'),
      ),
    },
    h(TextArea, { value: body, onChange: setBody, rows: 18, placeholder: '在这里写正文，或者点右上角让 AI 按写作思路写初稿' }),
    h('div', { className: 'ms-row', style: { marginTop: 10 } },
      h(Button, {
        onClick: () => act('保存正文', () => patchApi(`/works/${work.id}`, { body }), '正文存好了'),
        disabled: !dirty || !idle,
      }, '保存正文'),
      dirty ? h('span', { className: 'ms-muted' }, '有改动还没保存，AI 改写前先保存') : null,
    ),
    ),
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'spark', size: 16 }), tone: 'mint' }, '让 AI 按一句话改'),
    },
      h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'nowrap' } },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h(TextInput, { value: instruction, onChange: setInstruction, placeholder: '比如：开头再短一点，多举一个例子' })),
        h(Button, { onClick: revise, disabled: !idle || !instruction.trim() || !work.body || dirty },
          busy === '修改' ? '修改中…' : '按这句改'),
      ),
    ),
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'send', size: 16 }), tone: 'lilac' }, '交给自媒体工作台'),
      tone: 'lilac',
    },
      h('div', { className: 'ms-muted', style: { marginBottom: 10 } },
        work.deskTag
          ? `已经交过去了。工作台里写完后点「取回」，按标签 ${work.deskTag} 找回标题和正文`
          : '想在自媒体工作台排版、配图，就生成一份写作包贴过去'),
      h('div', { className: 'ms-row', style: { gap: 8 } },
        h(Button, { onClick: toDesk, disabled: !idle }, work.deskTag ? '再看一次写作包' : '生成写作包'),
        work.deskTag ? h(Button, { onClick: collect, disabled: !idle }, '从工作台取回') : null,
      ),
    ),
    pack ? h(PackDialog, { pack, toast, onClose: () => setPack(null) }) : null,
  )
}

/**
 * 写作包说明框：整段复制，贴进工作台新建的灵感卡。
 * @param {{ pack: { text: string, tag: string }, toast: Function, onClose: () => void }} props
 */
function PackDialog({ pack, toast, onClose }) {
  /** 复制写作包。 */
  const copy = async () => toast(await copyText(pack.text) ? '写作包复制好了，去工作台粘贴' : '复制没成功，手动全选复制吧')
  return h(Dialog, {
    title: '写作包',
    subtitle: `在自媒体工作台新建灵感卡，把下面整段贴进去，并保留最后一行的标签 ${pack.tag}，写完回来点「从工作台取回」`,
    onClose,
    wide: true,
    footer: h('div', { className: 'ms-row', style: { gap: 8 } },
      h(Button, { onClick: onClose }, '关闭'),
      h(Button, { variant: 'primary', onClick: copy }, '复制写作包')),
  },
  h('pre', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.7, margin: 0 } }, pack.text),
  )
}

/** 复盘页签表单的空值。 */
function reviewForm(review) {
  return {
    platform: review?.platform ?? '',
    url: review?.url ?? '',
    notes: review?.notes ?? '',
    summary: review?.summary ?? '',
    metrics: Object.fromEntries(METRICS.map(({ key }) => [key, review?.metrics?.[key] === undefined ? '' : String(review.metrics[key])])),
  }
}

/** 经验类型的显示名。 */
const LESSON_KINDS = { keep: '值得保持', avoid: '下次避开' }

/**
 * 复盘页签：填发布数据和一句总结，可以让 AI 提炼经验，再挑几条记进经验库。
 * @param {{ work: object, act: Function, busy: string, toast: Function }} props
 */
function ReviewTab({ work, act, busy, toast }) {
  const reviewKey = JSON.stringify(work.review)
  const [form, setForm] = useState(() => reviewForm(work.review))
  const [suggestions, setSuggestions] = useState(null)
  const [adopted, setAdopted] = useState([])

  useEffect(() => { setForm(reviewForm(JSON.parse(reviewKey))) }, [reviewKey])

  const idle = busy === ''

  /** 保存复盘，作品会标成已发布。 */
  const save = () => act('保存复盘', () => post(`/works/${work.id}/review`, {
    platform: form.platform,
    url: form.url,
    notes: form.notes,
    summary: form.summary,
    metrics: form.metrics,
  }), '复盘存好了，作品标成已发布')

  /** 让 AI 根据数据和正文写总结并提炼经验。 */
  const aiReview = async () => {
    const answer = await act('AI 复盘', () => post(`/works/${work.id}/review/ai`), 'AI 复盘写好了，挑几条记进经验库')
    if (answer) setSuggestions(answer.suggestions)
  }

  /** 把一条建议记进经验库。 */
  const adopt = async (text, kind) => {
    const answer = await post('/lessons', { text, kind, fromWorkId: work.id })
    if (!answer?.ok) {
      toast(firstError(answer, '没记上，稍后再试'), true)
      return
    }
    setAdopted((current) => [...current, text])
    toast(answer.duplicate ? '经验库里已经有这条了' : '记进经验库了，下次研究和写作会参考')
  }

  const setMetric = (key, value) => setForm({ ...form, metrics: { ...form.metrics, [key]: value } })

  return h('div', { className: 'ms-stack', style: { gap: 12 } },
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'chart', size: 16 }), tone: 'sky' }, '发布数据（都可以不填）'),
    },
      h('div', { className: 'ms-grid two', style: { gap: 12 } },
        h(Field, { label: '发在哪个平台' }, h(TextInput, { value: form.platform, onChange: (platform) => setForm({ ...form, platform }) })),
        h(Field, { label: '作品链接' }, h(TextInput, { value: form.url, onChange: (url) => setForm({ ...form, url }), placeholder: 'https://' })),
      ),
      h('div', { className: 'ms-grid three', style: { gap: 12, marginTop: 12 } },
        METRICS.map(({ key, label }) => h(Field, { key, label },
          h(TextInput, { value: form.metrics[key], onChange: (value) => setMetric(key, value), inputMode: 'numeric' })))),
      h('div', { className: 'ms-grid two', style: { gap: 12, marginTop: 12 } },
        h(Field, { label: '一句话总结', hint: '这篇哪里好、哪里不好' },
          h(TextArea, { value: form.summary, onChange: (summary) => setForm({ ...form, summary }), rows: 3 })),
        h(Field, { label: '备注' },
          h(TextArea, { value: form.notes, onChange: (notes) => setForm({ ...form, notes }), rows: 3 })),
      ),
      h('div', { className: 'ms-row', style: { gap: 8, marginTop: 12 } },
        h(Button, { variant: 'primary', onClick: save, disabled: !idle }, '保存复盘'),
        h(Button, { onClick: aiReview, disabled: !idle || !work.review },
          busy === 'AI 复盘' ? 'AI 复盘中…' : '让 AI 帮我复盘'),
        work.review ? null : h('span', { className: 'ms-muted' }, '先保存一次复盘，AI 才有数据可看'),
      ),
    ),
    suggestions
      ? h(Card, {
        title: h(CardTitle, { icon: h(Glyph, { name: 'spark', size: 16 }), tone: 'sand' }, 'AI 提炼的经验'),
        tone: 'sand',
      },
        ['keep', 'avoid'].map((kind) => h('div', { key: kind, className: 'ms-stack', style: { gap: 8, marginBottom: 10 } },
          h('div', { style: { fontWeight: 650, display: 'inline-flex', alignItems: 'center', gap: 6 } },
            h(Glyph, { name: kind === 'keep' ? 'check' : 'ban', size: 15 }),
            LESSON_KINDS[kind]),
          suggestions[kind].length === 0
            ? h('div', { className: 'ms-muted' }, '这次没有')
            : suggestions[kind].map((text) => {
              const saved = adopted.includes(text)
              return h(MiniCard, {
                key: text,
                tone: kind === 'keep' ? 'mint' : 'blush',
                icon: h(Glyph, { name: kind === 'keep' ? 'check' : 'ban', size: 16 }),
                title: text,
                titleAttr: saved ? '已经记进经验库' : '点击记进经验库',
                onClick: saved ? undefined : () => adopt(text, kind),
                footer: h('span', { className: 'ms-mini-go' }, saved ? '已记下' : '点击记进经验库 →'),
              })
            }))))
      : null,
  )
}
