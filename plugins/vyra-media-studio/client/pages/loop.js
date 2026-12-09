/**
 * 闭环: the one page that explains the whole thing.
 *
 * The other pages each own a step. None of them can answer "where am I, and
 * what is the next thing to do", because each one only sees itself. That is what
 * this page is for, and it is why it exists as a page rather than a tooltip.
 *
 * Three questions, one page, three tabs:
 *
 * - **八步** — the loop itself: what goes in, what comes out, what the agent can
 *   do here, and what to do when it is stuck. Each card is also a door: press it
 *   and you land on the page that owns that step.
 * - **使用顺序** — the order to walk it in. Written twice on purpose: the first
 *   run and every day after are different jobs, and conflating them is what
 *   makes a first-time user give up.
 * - **Agent 怎么用** — which parts to hand over and which parts never to. A tool
 *   list alone would leave the reader guessing that everything is hand-over-able.
 *
 * Nothing here fetches. Every readiness number already arrives with `/state`,
 * so this page is correct the moment the shell renders it, and it cannot show a
 * stale count while a fetch is in flight.
 *
 * @module dsh-vyra-media-studio/client/pages/loop
 */

import { createElement as h, useState } from 'react'

import { Card, Empty, PageIntro, Pill, Tabs } from '../ui/kit.js'

/**
 * The eight steps.
 *
 * `needs` is the number of the step that must have produced something first, or
 * `null` for a step that only needs the account. It drives the verdict, so the
 * rule lives here once instead of in eight places.
 */
const STEPS = [
  {
    no: 1, id: 'account', name: '账号画像', page: 'account', count: null,
    io: '你是谁，帮谁，帮到哪一步',
    input: ['你自己的身份和能力边界', '目标读者是谁：岗位或处境', '你帮他解决哪一步', '你的红线'],
    work: '写定位句三格。后面所有判断都从这里长出来。',
    output: ['账号记录', '定位句三格', '红线，发布前检查要用'],
    agent: ['media_studio_state：不知道从哪开始时先问它'],
    stuck: '三格缺一建不起来。写「职场人」会被退回，要求写岗位或处境。',
    needs: null,
  },
  {
    no: 2, id: 'collect', name: '采集', page: 'discover', count: 'discoveries',
    io: '线索进来，去重后落表',
    input: ['一个订阅地址、一个关键词、一批链接', '或者别人推来的数据'],
    work: '点「跑一次」。想看的时候跑，不一定非得定时。',
    output: ['线索表，已去重、已过关键词', '每条带平台、作者、互动数、发布时间'],
    agent: ['media_studio_collect 的 run 与 runAll：跑采集', 'push：把外部结果推回来'],
    stuck: '「找到 0 条」和「失败」是两件事：前者正常，后者红框带原因。',
    needs: null,
  },
  {
    no: 3, id: 'teardown', name: '拆解', page: 'teardown', count: 'teardowns',
    io: '一条线索，拆成结构模型',
    input: ['第 2 步进来的一条线索'],
    work: '五层填满：人群、钩子、结构、动作、分发。每层要有落点句。',
    output: ['结构模型，骨架和要给出去的东西', '第 6 步铺大纲抄的就是它'],
    agent: ['media_studio_teardown：让它先填草稿，你改'],
    stuck: '五层不满不能生选题，失败时会指出缺哪几层。',
    needs: 2,
  },
  {
    no: 4, id: 'research', name: '研究', page: 'research', count: 'research',
    io: '历史数据，变成判断',
    input: ['已完成的拆解', '已发内容的两轮数据', '你还没答完的问题'],
    work: '看数据自己给出的结论，把从别处看到的规律记成一条发现。',
    output: ['交叉统计结论，带样本量', '可一键变选题的发现'],
    agent: ['patterns：数据说明了什么', 'toIdea：把发现变选题'],
    stuck: '低于 3 条样本会明说还看不出结论，不硬给一个。',
    needs: 3,
  },
  {
    no: 5, id: 'ideas', name: '选题', page: 'ideas', count: 'ideas',
    io: '决定写什么',
    input: ['第 1 步的受众资产', '角度与来源', '第 4 步的结论或发现'],
    work: '建选题，写清受众、人群、具体问题、角度。',
    output: ['带优先级的选题', '每条来源可追'],
    agent: ['media_studio_idea：按受众批量建'],
    stuck: '写「职场人」「效率低」会被退回，并指出哪一格不合格。',
    needs: 3,
  },
  {
    no: 6, id: 'drafts', name: '加工', page: 'drafts', count: 'drafts',
    io: '选题变成成稿',
    input: ['一张工单，由选题派生'],
    work: '铺大纲，照第 3 步的结构，然后一节一节写正文。',
    output: ['大纲和正文', '可以拿去打包的成稿'],
    agent: ['media_studio_package 的 outline：铺骨架，正文留给你'],
    stuck: '没钩子不能派工。大纲里已经写了内容时不会重铺，免得覆盖手打的东西。',
    needs: 5,
  },
  {
    no: 7, id: 'packages', name: '发布包', page: 'packages', count: 'packages',
    io: '成稿，变成可发文本',
    input: ['待发的工单', '目标平台'],
    work: '按平台打包，过四项检查，复制出去发，回来登记链接。',
    output: ['可粘贴的成品', '过检查才标成可以发'],
    agent: ['build 与 queue：打包、看排期', 'copyOut：把成品取出来'],
    stuck: '检查不过就还是草稿，按钮禁用，并说清是哪一项不过。',
    needs: 6,
  },
  {
    no: 8, id: 'review', name: '复盘', page: 'review', count: 'publishes',
    io: '数据回来，改下一轮',
    input: ['已发布的内容', '首小时和 24 小时两轮数'],
    work: '录数，看卡在漏斗哪一层，决定写回哪几项。',
    output: ['诊断结论', '写回画像事实和选题优先级。事实要你下一轮自己看，优先级会直接改选题排序'],
    agent: ['diagnose：看卡在哪一层', 'apply：写回，写哪些你挑'],
    stuck: '完读不能大于点击，点击不能大于曝光，填错会被拒。写回哪几项由你决定。',
    needs: 7,
  },
]

/** The first-run walkthrough. Deliberately smaller than the daily one. */
const FIRST_RUN = [
  ['建账号，三格写实。写你的处境，不写行业名词', '5 分钟'],
  ['加一个订阅源，跑一次，看到线索进来', '3 分钟'],
  ['挑最有感觉的一条拆解，五层填满', '8 分钟'],
  ['从这条拆解派生一个选题', '2 分钟'],
  ['派工单，铺大纲', '2 分钟'],
  ['写正文。写不满也没关系，先有', '10 分钟起'],
  ['打包，过检查，复制出去发', '3 分钟'],
  ['回来登记链接，录首小时数', '2 分钟'],
]

/** The daily walkthrough. Same eight steps, fewer of them. */
const DAILY = [
  '打开「今日」，看哪一步堵着',
  '跑一次采集，或昨晚定时已经跑过',
  '有新线索就拆一条，没有就跳过',
  '看研究页有没有新增结论',
  '从选题池挑一条，派工单，写',
  '写完打包、发、登记',
  '有数据回来就录两轮数',
]

/** Which steps can be skipped, and when. */
const SKIPPABLE = [
  ['② 采集', '你本来就有写不完的题。硬采只会让待办表更长'],
  ['③ 拆解', '你已经知道怎么写。拆解是给知道好但说不出为什么好的人用的'],
  ['④ 研究', '已发内容不到 3 条。样本不够时它只会说还看不出结论'],
  ['⑤ 选题', '你只写一个固定栏目。这时候工单直接建就行'],
  ['⑥ 大纲', '两百字以内的短内容，铺大纲反而碍事'],
]

/** Who does what. Three kinds of hand-over, not one. */
const DIVISION = [
  ['它跑完整步', '机械活，判断少', '跑采集、去重、交叉统计、打包、诊断'],
  ['它填草稿，你改', '填空题', '拆解五层、铺大纲、按受众批量建选题'],
  ['它只答不写', '你要的是信息，不是产物', '问它现在该做什么、卡在哪一层、这条数据说明什么'],
]

/** The tool map, grouped by step rather than by tool name. */
const TOOLS = [
  ['随时', 'media_studio_state', '看现状、三个数、今天该做什么'],
  ['随时', 'media_studio_today', '今天该写哪篇，哪一步堵着'],
  ['随时', 'media_studio_assets', '能反复用的零件：钩子、结构、角度'],
  ['①', 'media_studio_state', '看现状；画像还没写时，建选题那一步会拦住你'],
  ['②', 'media_studio_collect', 'run、runAll、push、providers、add、update、remove'],
  ['②', 'media_studio_discover', '探一下、搜、读一条、存一条、列出来'],
  ['③', 'media_studio_teardown', '建、改、五层、生选题'],
  ['④', 'media_studio_research', 'patterns、createQuestion、addFinding、toIdea'],
  ['⑤', 'media_studio_idea', '建、改、改状态；派生工单在 draft 那边'],
  ['⑥', 'media_studio_draft', '工单的增删改、状态流转、派工、回收'],
  ['⑥', 'media_studio_package', 'outline、saveOutline'],
  ['⑦', 'media_studio_package', 'preview、build、queue、copyOut、publish'],
  ['⑦', 'media_studio_publish', '排期、发布登记，走发布前的检查'],
  ['⑧', 'media_studio_attribute', 'diagnose、apply'],
]

/** The four things that never leave the human's hands. */
const NEVER = [
  ['写正文', '它写得出通顺的段落，写不出你的口气。骨架可以给，声音不能给'],
  ['决定写回哪几项', '写回意味着改你的画像和优先级，这个决定权在你'],
  ['点发布', '没有平台登录态，也不该有'],
  ['改红线', '红线是你自己划的，它不该动'],
]

/** A small labelled list, used by every step card. */
function Row({ label, items }) {
  return h('div', { style: { marginTop: 10 } },
    h('div', { className: 'ms-muted', style: { fontSize: 12, fontWeight: 600, marginBottom: 4 } }, label),
    h('div', { style: { fontSize: 13, lineHeight: 1.7, color: 'var(--gh-ink)' } },
      items.map((item, index) => h('div', { key: index }, item))),
  )
}

/**
 * One step.
 *
 * The verdict is computed, not stored: a step is ready when the step it depends
 * on has produced something, and done when it has produced something itself.
 * Storing a status would let it disagree with the counts.
 */
function StepCard({ step, counts, hasAccount, onGo }) {
  const own = step.count ? (counts[step.count] ?? 0) : 0
  const parent = step.needs === null ? null : STEPS.find((entry) => entry.no === step.needs)
  const depsReady = parent?.count ? (counts[parent.count] ?? 0) > 0 : true

  let verdict = ['可以做了', 'ok']
  if (step.no === 1) verdict = hasAccount ? ['已就绪', 'ok'] : ['还没建', 'warn']
  else if (own > 0) verdict = [`有 ${own} 条`, 'ok']
  else if (!depsReady) verdict = ['待做', 'warn']

  const tone = step.no <= 2 ? 'sky' : step.no <= 4 ? 'lilac' : step.no <= 6 ? 'mint' : 'sand'

  return h('div', {
    // The card is focusable and pressable, so it stays keyboard-reachable while
    // still reading as a place rather than as a toolbar button.
    role: 'button',
    tabIndex: 0,
    'aria-label': `第 ${step.no} 步 ${step.name}，去这一页`,
    className: `ms-card ms-${tone}`,
    style: { cursor: 'pointer', textAlign: 'left', padding: 18 },
    onClick: () => onGo(step.page),
    onKeyDown: (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onGo(step.page) }
    },
  },
  h('div', { className: 'ms-row', style: { gap: 8, justifyContent: 'space-between' } },
    h('div', { className: 'ms-row', style: { gap: 8 } },
      h('span', {
        style: {
          width: 22, height: 22, borderRadius: 7, display: 'inline-flex',
          alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700,
          backgroundColor: 'var(--gh-surface)', color: 'var(--gh-ink-2)',
        },
      }, String(step.no)),
      h('span', { style: { fontSize: 15, fontWeight: 650 } }, step.name),
    ),
    h(Pill, { tone: verdict[1] }, verdict[0]),
  ),
  h('div', { className: 'ms-muted', style: { marginTop: 6, fontSize: 13 } }, step.io),
  h(Row, { label: '输入', items: step.input }),
  h(Row, { label: '做什么', items: [step.work] }),
  h(Row, { label: '输出', items: step.output }),
  h(Row, { label: 'Agent 能替你做', items: step.agent }),
  h('div', {
    style: {
      marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--gh-line-soft)',
      fontSize: 12.5, lineHeight: 1.65, color: 'var(--gh-ink-2)',
    },
  }, h('b', { style: { color: 'var(--gh-ink)' } }, '卡住时：'), step.stuck),
  )
}

/** A two-column table with a plain header. */
function Table({ head, rows }) {
  return h('table', {
    style: { width: '100%', borderCollapse: 'collapse', fontSize: 13, lineHeight: 1.7 },
  },
  h('thead', null,
    h('tr', null, head.map((cell, index) => h('th', {
      key: index,
      style: {
        textAlign: 'left', padding: '6px 10px 6px 0', fontWeight: 600,
        fontSize: 12, color: 'var(--gh-ink-2)', borderBottom: '1px solid var(--gh-line-soft)',
      },
    }, cell)))),
  h('tbody', null, rows.map((row, index) => h('tr', { key: index },
    row.map((cell, cellIndex) => h('td', {
      key: cellIndex,
      style: {
        padding: '7px 10px 7px 0', verticalAlign: 'top',
        color: cellIndex === 0 ? 'var(--gh-ink)' : 'var(--gh-ink-2)',
        borderBottom: '1px solid var(--gh-line-soft)',
      },
    }, cell))))),
  )
}

/** Numbered rows, for the two walkthroughs. */
function Walk({ rows, numbered }) {
  return h('ol', { style: { margin: 0, paddingLeft: numbered ? 20 : 18, fontSize: 13.5, lineHeight: 1.9 } },
    rows.map((row, index) => h('li', { key: index, style: { marginBottom: 2 } },
      h('span', { className: 'ms-row', style: { gap: 10, justifyContent: 'space-between' } },
        h('span', null, row[0]),
        row[1] ? h('span', { className: 'ms-muted', style: { fontSize: 12, flex: '0 0 auto' } }, row[1]) : null,
      ))),
  )
}

/**
 * @param {{ state: object | null, go: Function }} props
 */
export function LoopPage({ state, go }) {
  const [tab, setTab] = useState('steps')

  const counts = state?.counts ?? {}
  const hasAccount = Boolean(state?.activeAccountId)

  const steps = h('div', null,
    h('div', {
      className: 'ms-muted',
      style: { fontSize: 13, lineHeight: 1.75, marginBottom: 14 },
    }, '八步不是八条线。第 8 步会把结论写回第 1 步和第 5 步，所以下一轮比这一轮聪明。'
      + '哪一步堵着，卡片右边就写着。点卡片直接去那一页。'),
    h('div', {
      style: {
        display: 'grid', gap: 14,
        gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
      },
    }, STEPS.map((step) => h(StepCard, {
      key: step.id, step, counts, hasAccount, onGo: go,
    }))),
  )

  const order = h('div', { className: 'ms-stack' },
    h(Card, { title: '第一次用，大概半小时，跑通一条', tone: 'sky' },
      h('div', { className: 'ms-muted', style: { fontSize: 13, marginBottom: 10 } },
        '目的不是产出爆款，是让这条环转过一圈。转过一圈你才知道哪里硌手。'),
      h(Walk, { rows: FIRST_RUN, numbered: true }),
      h('div', {
        style: { marginTop: 12, fontSize: 13, color: 'var(--gh-ink-2)', lineHeight: 1.7 },
      }, '第一次不用碰研究，也不用录 24 小时。第 4 步先用不上，因为它要历史数据，你还没有。'),
    ),
    h(Card, { title: '之后每天，五分钟做个决定，剩下是写的时间', tone: 'mint' },
      h(Walk, { rows: DAILY.map((line) => [line]), numbered: true }),
    ),
    h(Card, { title: '什么时候可以省掉哪一步', tone: 'sand' },
      h(Table, {
        head: ['省掉', '什么情况下可以'],
        rows: [...SKIPPABLE, ['①②③ 省不掉', '没有画像选题套不到人，没有输入选题会枯，没有拆解就只能凭感觉写']],
      }),
    ),
  )

  const agent = h('div', { className: 'ms-stack' },
    h(Card, { title: '三种分工', tone: 'lilac' },
      h('div', { className: 'ms-muted', style: { fontSize: 13, marginBottom: 10 } },
        '交给它之前先想清楚是哪一种。三种混着用，是它做得对但你觉得没用的主要原因。'),
      h(Table, { head: ['用法', '什么时候', '例子'], rows: DIVISION }),
    ),
    h(Card, { title: '工具清单，按环节排' },
      h('div', { className: 'ms-muted', style: { fontSize: 13, marginBottom: 10 } },
        '工具名就是你在会话里能叫出来的名字。不用记，说人话它也认。'),
      h(Table, { head: ['环节', '工具', '能做什么'], rows: TOOLS }),
    ),
    h(Card, { title: '这四件事不交给它', tone: 'sand' },
      h(Table, { head: ['不交', '为什么'], rows: NEVER }),
    ),
    h(Card, { title: '一个具体例子' },
      h('div', {
        style: {
          fontSize: 13.5, lineHeight: 1.85, color: 'var(--gh-ink)',
          padding: '10px 12px', borderRadius: 10,
          backgroundColor: 'var(--gh-wash)',
          border: '1px solid var(--gh-line-soft)',
        },
      }, '跑一次全部采集源，把新进来的线索里互动最高的三条拆解，然后告诉我数据说明了什么。'),
      h('div', { className: 'ms-muted', style: { fontSize: 13, marginTop: 10, lineHeight: 1.75 } },
        '它依次调 collect 的 runAll，挑出三条，teardown 三次，再调 research 的 patterns，'
        + '最后给你一段结论加三条拆解的编号。它不会自己发出去，不会改你的画像，也不会替你写正文。'),
    ),
  )

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '这一页不干活，只回答三件事：现在在第几步，按什么顺序走，哪部分能交给 Agent。',
      next: hasAccount ? null : { label: '先建账号', onClick: () => go('account') },
    }),
    h(Tabs, {
      value: tab,
      options: [
        { id: 'steps', label: '八步' },
        { id: 'order', label: '使用顺序' },
        { id: 'agent', label: 'Agent 怎么用' },
      ],
      onChange: setTab,
    }),
    h('div', { style: { marginTop: 16 } },
      tab === 'steps' ? steps : tab === 'order' ? order : tab === 'agent' ? agent
        : h(Empty, null, '这一栏还是空的。')),
  )
}
