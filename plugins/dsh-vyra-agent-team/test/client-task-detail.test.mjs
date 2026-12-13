import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { renderTaskDetail, taskDetailOf } from '../lib/client/task-detail.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

/**
 * 用户 2026-12-09：「点击概览中的 BOT 卡片中的任务，应该显示任务详情，而不是 bot 本身的详情」。
 *
 * 两件事都要成立，缺一件用户就还是看到错的界面：
 * 1. **数据**：`taskDetailOf` 从一条任务里取出任务自己的属性（状态/执行者/依赖/时间）；
 * 2. **交互**：任务行自己吞掉 click，不再冒泡到整张卡（卡片点击是 Bot 预览）。
 *
 * 第 2 条在 `client-bot-card` 那组用例里盯，这里盯第 1 条与抽屉的形态。
 */

/** 形如快照里真实任务的一条记录。 */
const task = (over = {}) => ({
  id: 'k_000eccc1',
  subject: '实现审查：错误处理与失败路径',
  state: 'completed',
  assignee: 'a_d2d6be6f',
  attempt: 2,
  dependencies: ['k_000ecc01', 'k_000ecc02'],
  result: { summary: '找出 12 处吞错' },
  failure: null,
  createdAt: 1796606559377,
  updatedAt: 1796606577755,
  sessionId: 's_abc123',
  ...over,
})

const agents = [
  { id: 'a_d2d6be6f', name: '开发' },
  { id: 'a_e0e1d270', name: '需求官' },
]

const translate = (key) => key
const rowOf = (detail, label) => detail.sections.flatMap((s) => s.rows).find((row) => row.label === label)

test('★ 任务详情取的是任务自己的属性（不是执行者的）', () => {
  const detail = taskDetailOf({ task: task(), agents, t: translate })
  assert.equal(detail.id, 'k_000eccc1')
  assert.equal(detail.title, '实现审查：错误处理与失败路径')

  // 四个区块里，状态/执行者/依赖/时间都在。
  const sections = detail.sections.map((s) => s.key)
  assert.deepEqual(sections, ['state', 'who', 'deps', 'time'])

  // ★ 这是这次修复的核心：`assignee` 是 `a_xxx`，界面上必须是名字。
  const assignee = rowOf(detail, 'task.assignee')
  assert.equal(assignee.value, '开发', 'assignee 要换成名字，不能显示 a_xxx')

  assert.equal(rowOf(detail, 'task.state').value, 'completed')
  assert.equal(rowOf(detail, 'task.result').value, '找出 12 处吞错')
  assert.equal(rowOf(detail, 'task.dependencies').value, 'k_000ecc01、k_000ecc02')
  assert.equal(rowOf(detail, 'task.session').value, 's_abc123')
  assert.equal(rowOf(detail, 'task.attempt').value, '2')
})

test('认不出的执行者回退成 id（不编名字、不显示空白）', () => {
  const detail = taskDetailOf({ task: task({ assignee: 'a_unknown' }), agents, t: translate })
  assert.equal(rowOf(detail, 'task.assignee').value, 'a_unknown')
})

test('没指派时显示「未指派」，而不是一个空字符串', () => {
  const detail = taskDetailOf({ task: task({ assignee: '' }), agents, t: translate })
  assert.equal(rowOf(detail, 'task.assignee').value, 'task.unassigned')
})

test('失败的任务：失败原因与失败类型都进状态区，且标成危险色', () => {
  const detail = taskDetailOf({
    task: task({ state: 'failed', result: null, failure: { message: '工具连续失败', code: 'tool-loop-breaker' } }),
    agents,
    t: translate,
  })
  const failure = rowOf(detail, 'task.failure')
  assert.equal(failure.value, '工具连续失败')
  assert.equal(failure.tone, 'danger', '失败原因必须能一眼看出是错误')
  assert.equal(rowOf(detail, 'task.failureCode').value, 'tool-loop-breaker')
  // 状态那一行也标红：状态是 failed。
  assert.equal(rowOf(detail, 'task.state').tone, 'danger')
})

test('状态 → 色调：失败/阻塞红、进行中蓝、完成绿、待办黄', () => {
  const tone = (state) => rowOf(taskDetailOf({ task: task({ state }), agents, t: translate }), 'task.state').tone
  assert.equal(tone('failed'), 'danger')
  assert.equal(tone('blocked'), 'danger')
  assert.equal(tone('in_progress'), 'biz')
  assert.equal(tone('running'), 'biz')
  assert.equal(tone('completed'), 'success')
  assert.equal(tone('delivered'), 'success')
  assert.equal(tone('pending'), 'warn')
  // 认不出来的状态：中性色，不瞎上色。
  assert.equal(tone('weird-new-state'), '')
})

test('没有依赖也没有阻塞时，整个「依赖」区块不出现（不留一个空标题）', () => {
  const detail = taskDetailOf({ task: task({ dependencies: [] }), agents, t: translate })
  assert.equal(detail.sections.some((s) => s.key === 'deps'), false)
})

test('阻塞原因进依赖区，且标成警告色', () => {
  const detail = taskDetailOf({ task: task({ blockedByText: '等 Lead 批计划' }), agents, t: translate })
  const deps = detail.sections.find((s) => s.key === 'deps')
  assert.ok(deps !== undefined)
  const blocked = deps.rows.find((row) => row.label === 'task.blockedBy')
  assert.equal(blocked.value, '等 Lead 批计划')
  assert.equal(blocked.tone, 'warn')
})

test('没有时间戳时不留空的时间区块', () => {
  const detail = taskDetailOf({ task: task({ createdAt: undefined, updatedAt: undefined }), agents, t: translate })
  assert.equal(detail.sections.some((s) => s.key === 'time'), false)
})

test('丑输入不抛（快照里出现过半条任务）', () => {
  for (const bad of [undefined, null, {}, 'nope', { id: 'k_1' }, { id: 'k_1', dependencies: 'not-an-array' }]) {
    const detail = taskDetailOf({ task: bad, agents, t: translate })
    assert.equal(typeof detail.id, 'string')
    assert.ok(Array.isArray(detail.sections))
    assert.ok(detail.sections.length > 0, '状态区永远在，哪怕什么都没有')
  }
  // 没有 t 的时候用 key 当文案，不崩。
  const detail = taskDetailOf({ task: task() })
  assert.ok(detail.sections.length > 0)
})

test('标题缺失时回退成任务 id（抽屉不能没有标题）', () => {
  const detail = taskDetailOf({ task: task({ subject: '' }), agents, t: translate })
  assert.equal(detail.title, 'k_000eccc1')
})

// ---------------------------------------------------------------------------
// 抽屉的渲染形态
// ---------------------------------------------------------------------------

/** 最小的 h：造普通对象，够按 testid 走树。 */
const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: (Array.isArray(children) ? children : [children]).flat(Infinity).filter((c) => c !== null && c !== undefined),
})

const find = (node, test) => {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (test(node)) return node
  for (const child of node.children ?? []) {
    const hit = find(child, test)
    if (hit !== null) return hit
  }
  return null
}

const text = (node) => {
  const out = []
  const walk = (n) => {
    if (typeof n === 'string') out.push(n)
    else if (n !== null && typeof n === 'object') for (const c of n.children ?? []) walk(c)
  }
  walk(node)
  return out.join('')
}

test('抽屉带 testid，四个区块都渲染成 dt/dd 对', () => {
  const detail = taskDetailOf({ task: task(), agents, t: translate })
  const vnode = renderTaskDetail(h, { detail, t: translate, onClose: () => {} })
  assert.equal(vnode.props['data-testid'], 'at-task-detail', '测试与排障靠这个 testid 找抽屉')

  const sections = []
  const collect = (node) => {
    if (node === null || typeof node !== 'object') return
    if (String(node.props?.className ?? '').split(/\s+/).includes('at-tdsection')) sections.push(node)
    for (const child of node.children ?? []) collect(child)
  }
  collect(vnode)
  assert.equal(sections.length, detail.sections.length, '每个区块一个 section')

  // 每行必须是 dt/dd 一对：屏幕阅读器与"标签 | 值"的对齐都靠它。
  const dts = []
  const dds = []
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return
    if (node.type === 'dt') dts.push(node)
    if (node.type === 'dd') dds.push(node)
    for (const child of node.children ?? []) walk(child)
  }
  walk(vnode)
  assert.ok(dts.length > 0)
  assert.equal(dts.length, dds.length)
})

test('有关闭按钮；只有给了 onOpenSession 才出现「去会话」', () => {
  const detail = taskDetailOf({ task: task(), agents, t: translate })
  const withSession = renderTaskDetail(h, { detail, t: translate, onOpenSession: () => {}, onClose: () => {} })
  assert.ok(find(withSession, (n) => n.props?.['data-testid'] === 'at-task-detail-session') !== null)
  const closeBtn = find(withSession, (n) => n.props?.['data-testid'] === 'at-task-detail-close')
  assert.ok(closeBtn !== null, '必须有明确的关闭入口')
  assert.equal(closeBtn.props['aria-label'], 'common.close', '关闭按钮是图标，需要 aria-label')

  const without = renderTaskDetail(h, { detail, t: translate, onClose: () => {} })
  assert.equal(find(without, (n) => n.props?.['data-testid'] === 'at-task-detail-session'), null,
    '没有会话就不该给一个点了没反应的按钮')
})

test('点关闭 / 去会话会调到回调', () => {
  const detail = taskDetailOf({ task: task(), agents, t: translate })
  let closed = 0
  let opened = null
  const vnode = renderTaskDetail(h, {
    detail,
    t: translate,
    onOpenSession: (id) => { opened = id },
    onClose: () => { closed++ },
  })
  find(vnode, (n) => n.props?.['data-testid'] === 'at-task-detail-close').props.onClick()
  find(vnode, (n) => n.props?.['data-testid'] === 'at-task-detail-session').props.onClick()
  assert.equal(closed, 1)
  assert.equal(opened, 'k_000eccc1', '「去会话」拿到的是任务 id，由装配层换成 sessionId')
})

test('回调缺省时不抛（抽屉是纯展示，不该依赖调用方给全回调）', () => {
  const detail = taskDetailOf({ task: task(), agents, t: translate })
  const vnode = renderTaskDetail(h, { detail, t: translate })
  assert.doesNotThrow(() => find(vnode, (n) => n.props?.['data-testid'] === 'at-task-detail-close')?.props?.onClick?.())
})

// ---------------------------------------------------------------------------
// 装配层真的接上了吗（单测能证明函数对，证明不了接线）
// ---------------------------------------------------------------------------

test('★ 装配层：任务行点击指向任务详情，onOpenTask 接到了 setTaskDetailId', () => {
  const src = read('lib/client/index.js')
// botCard 的调用点必须传 onOpenTask，否则任务行点了还是走卡片预览。
  assert.match(src, /onOpenTask:\s*\(taskId\)\s*=>\s*setTaskDetailId\(taskId\)/u,
    '★ 没有这一行，点任务行还是打开 Bot 预览')
  // 抽屉必须被渲染出来（只在 state 里存了 id 而没渲染 = 点了什么都没发生）。
  assert.match(src, /renderTaskDetail\(/u, '抽屉要被真正渲染')
  assert.match(src, /taskDetailOf\(\{/u)
  // 抽屉按 id 从最新快照里查，而不是缓存打开那一刻的对象。
  assert.match(src, /tasks\.find\(\(row\)\s*=>\s*row\?\.id === taskDetailId\)/u,
    '每次渲染都从最新快照查，状态才会跟着刷新')
})

test('★ 装配层：对话用了窗口化 + 定位 + 回到最新', () => {
  const src = read('lib/client/index.js')
  assert.match(src, /chatWindowOf\(\{ messages, limit: chatLimit \}\)/u, '列表必须走窗口化')
  assert.match(src, /locatorEntries\(messages\)/u, '要有定位条目')
  assert.match(src, /'data-msg-id': message\.id/u, '★ 每个气泡都要有锚点，否则滚不过去')
  assert.match(src, /at-chat-locator/u, '定位入口')
  assert.match(src, /at-chat-latest/u, '回到最新入口')
  assert.match(src, /at-chat-more/u, '往上翻入口')
  // 「回到最新」必须**同时**收窗口和滚到底：只滚不收 = 翻了 300 条之后一直是 300 条。
  assert.match(src, /const backToLatest = \(\) => \{[\s\S]*?setChatLimit\(CHAT_WINDOW\)/u,
    '★ 回到最新要把窗口收回默认 40 条，不只是滚一下')
})

test('★ 定位跳转前先把窗口撑开（否则目标没渲染，scrollIntoView 静默无效）', () => {
  const src = read('lib/client/index.js')
  const body = /const revealMessage = \(id\) => \{([\s\S]*?)\n    \}/u.exec(src)
  assert.ok(body !== null, '应有 revealMessage')
  assert.match(body[1], /if \(fromEnd > chatLimit\) setChatLimit\(fromEnd\)/u,
    '★ 这一步不能省：目标在窗口外时它根本没渲染，滚不动')
})

test('CSS：三个新部件都有样式，且绝不脱离文档流', () => {
  // ⚠️ 只看 `CSS` 常量，不看整个源文件：模块注释里就写着
  // 「`position: absolute` 找不到已定位的祖先就相对视口铺满…」这类**解释性**文字，
  // 拿整份源码正则，它会被当成真的声明读出来 —— 一条永远在的红灯。
  // `*.js` 的 import 是 ESM，这里用动态 import 拿真正的 CSS 值。
  return import('../lib/client/styles.js').then(({ CSS }) => {
    for (const cls of ['at-taskdetail', 'at-tdrows', 'at-chatmore', 'at-chatlocpop', 'at-chatlatest', 'at-trow--clickable']) {
      assert.ok(CSS.includes(`.${cls}{`) || CSS.includes(`.${cls} `) || CSS.includes(`.${cls},`), `缺少 .${cls} 的样式`)
    }
    // 这个插槽的父级是 static：任何 absolute/fixed 都会盖住宿主标题栏与左侧菜单。
    // （活动浮层 `.at-ov*` 是宿主给的独立层，是唯一例外，由 client-styles 用例盯着。）
    const outside = CSS
      .split('}')
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk !== '')
      .filter((chunk) => !/\.at-ov[\w-]*\s*\{/u.test(chunk))
      .join('}')
    assert.doesNotMatch(outside, /position\s*:\s*(absolute|fixed|sticky)/iu,
      '★ 任务详情与定位列表都必须留在文档流里')
    // 抽屉靠 grid 单格叠放（与编辑器弹窗同一套），这是这个面板的既定做法。
    assert.match(CSS, /\.at-taskdetail\{[^}]*grid-area:stack/u, '★ 抽屉靠 grid-area:stack 叠在内容上')
  })
})
