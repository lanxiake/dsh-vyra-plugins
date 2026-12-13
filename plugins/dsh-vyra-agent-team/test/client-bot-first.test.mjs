/**
 * M5 —— "先列 Bot"这一版前端面板（`lib/client/bot-first.js`）。
 *
 * 这个文件钉的是**设计里写了硬要求**的那几条，不是"跑一遍看看"：
 *
 * 1. 侧栏先列 Bot（3 个 Bot = 3 行 + 视图入口），空态说清楚怎么开始；
 * 2. `face()` 是数字人的**唯一入口**（§5B.1b）：三种 kind 各自的产物、尺寸走令牌、同 id 同色相；
 * 3. 并发上限超范围**标红但不夹紧**（§5A.6）——填 99 就还是 99；
 * 4. 无依赖 → 并行网格，有依赖 → 列式 DAG（反思 C.4 的判据逐字实现）；
 * 5. 侧栏进度摘要：2 条全显示，3 条显示前两条 + `…`，0 条这一行**不出现**；
 * 6. @ 补全带并发读数 + 底部固定提示。
 *
 * 全部是纯数据：`bot-first.js` 不碰 DOM、不碰 React、不发请求，所以这里 `node --test` 直接钉
 * （与 `test/client-panel.test.mjs` 钉 `panel.js` 同一套纪律）。
 *
 *   node --test plugins/dsh-vyra-agent-team/test/client-bot-first.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import {
  AVATAR_TOKENS,
  CSS,
  HOST_TOKENS,
} from '../lib/client/styles.js'
import {
  BOT_FIRST_LOCALE_KEYS,
  FACE_SIZES,
  FALLBACK_LIMITS,
  SUMMARY_MAX,
  VIEW_IDS,
  botActivity,
  botHeader,
  botNavRow,
  botProgressSummary,
  botReadout,
  botTaskRow,
  shortSessionId,
  concurrentLimitField,
  face,
  faceStateOf,
  formatLogTime,
  hueOf,
  mentionPopup,
  mentionQueryOf,
  renderBotHome,
  renderSidebar,
  resolveConcurrentLimits,
  taskLayout,
  usesParallelTaskGrid,
  viewEntries,
} from '../lib/client/bot-first.js'
import { en, zh } from '../lib/client/locales.js'

const ROOT = new URL('../', import.meta.url)
const read = (relative) => readFileSync(new URL(relative, ROOT), 'utf8')

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

/** 一个 Bot（字段名照快照 §5.3：`activeTasks` / `queuedTasks` / `maxConcurrentTasks`）。 */
function bot(id, name, extra = {}) {
  return { id, name, role: '后端', activeTasks: 0, queuedTasks: 0, maxConcurrentTasks: 4, tasks: [], ...extra }
}

/** 一条任务。`dependencies` 缺省为空 —— 这正是"无依赖"的定义。 */
function task(id, subject, state = 'open', extra = {}) {
  return { id, subject, state, dependencies: [], ...extra }
}

/** 快照里的 `limits`（设计 §5.3：服务端给范围，前端不硬编码）。 */
const SNAPSHOT_LIMITS = Object.freeze({ maxConcurrentPerBot: { min: 1, max: 16, default: 4 } })

/** 把渲染结果拍平成便于断言的字符串（React 元素树 → 可见文字）。 */
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object') return String(node)
  return textOf(node.props?.children)
}

// ===========================================================================
// 1. 侧栏：先列 Bot（T5.0）
// ===========================================================================

test('★ M5/T5.0：3 个 Bot → 恰好 3 行，每行有形象 + 名字 + `N/M 在跑`，下面才是视图入口', { timeout: 5000 }, () => {
  const bots = [
    bot('b1', '阿岚', { activeTasks: 2, maxConcurrentTasks: 4, queuedTasks: 1 }),
    bot('b2', '祁安', { activeTasks: 4, maxConcurrentTasks: 4 }),
    bot('b3', '小满', { activeTasks: 0, queuedTasks: 0 }),
  ]
  const view = renderSidebar({ bots, selectedBotId: 'b1', view: 'chat' })

  // 3 个 Bot = 3 行，顺序与快照一致（侧栏不重排：用户按位置找 Bot）。
  assert.equal(view.bots.length, 3)
  assert.deepEqual(view.bots.map((row) => row.name), ['阿岚', '祁安', '小满'])
  assert.equal(view.empty, false)

  // 每行都带**唯一入口**产出的形象（不是自己拼的首字母）。
  for (const row of view.bots) {
    assert.equal(row.face.type, 'span', '行首是一个 face() 元素')
    assert.match(row.face.props.className, /\bat-face\b/u)
    assert.match(row.face.props.className, /\bat-face--sm\b/u, '侧栏行用 sm')
  }

  // 读数是 `N/M 在跑`，数字来自快照派生的 `activeTasks` / `maxConcurrentTasks`。
  assert.equal(view.bots[0].readoutText, '2/4 在跑')
  assert.equal(view.bots[0].readout.running, 2)
  assert.equal(view.bots[0].readout.queued, 1)
  assert.equal(view.bots[1].readoutText, '4/4 在跑')
  assert.equal(view.bots[1].full, true, '顶到上限 = 满')
  assert.equal(view.bots[1].fullText, '满')
  assert.equal(view.bots[2].full, false)
  assert.equal(view.bots[2].fullText, '')

  // 选中态只落在点开的那个 Bot 上。
  assert.deepEqual(view.bots.map((row) => row.selected), [true, false, false])

  // 行**下面**是视图入口（概览 / Bot 管理 / 群聊 / 设置）。
  // 「任务」已合并进「概览」（2026-12-03：两页内容大部分重复）；
  // 「Bot 管理」单独成页（创建 / 编辑 / 预览 / 删除是另一类动作）。
  assert.deepEqual(view.views.map((entry) => entry.id), [...VIEW_IDS])
  assert.deepEqual(
    view.views.map((entry) => entry.id),
    ['home', 'bots', 'graph', 'chat', 'settings', 'diag', 'archive'],
    '没有 tasks 了；关系图排在 Bot 管理后；历史在最后（它是收件箱，不是日常页面）',
  )
  assert.deepEqual(view.views.map((entry) => entry.selected), [false, false, false, true, false, false, false], '群聊高亮')
  assert.equal(view.views[3].label, '群聊')
})

test('★ M5/T5.0：一个 Bot 都没有 → 空态，并且文案说的是"点 + 新建"', { timeout: 5000 }, () => {
  for (const bots of [[], undefined, null]) {
    const view = renderSidebar({ bots })
    assert.equal(view.bots.length, 0, `bots=${String(bots)}`)
    assert.equal(view.empty, true)
    assert.match(view.emptyText, /还没有 Bot/u)
    assert.match(view.emptyText, /新建/u)
    // 视图入口仍然在：没有 Bot 也要能进"设置"。
    assert.equal(view.views.length, 7, '概览 / Bot 管理 / 关系图 / 群聊 / 设置 / 诊断 / 历史')
  }
})

test('★ M5/T5.0：一天只有一个 Bot 时侧栏只有一行（不把它错排成"成员卡"）', { timeout: 5000 }, () => {
  const view = renderSidebar({ bots: [bot('solo', '独苗', { activeTasks: 1 })] })
  assert.equal(view.bots.length, 1)
  assert.equal(view.bots[0].readoutText, '1/4 在跑')
})

test('★ M5/T5.0：旧快照没有 `activeTasks` 字段时，按 bot.tasks 数出来并如实标记 derived', { timeout: 5000 }, () => {
  // 旧宿主不会给派生字段；此时不能显示 0/4（那是在撒谎），要按任务自己数。
  const legacy = bot('old', '老快照', {
    activeTasks: undefined,
    queuedTasks: undefined,
    tasks: [task('t1', 'A', 'in_progress'), task('t2', 'B', 'in_progress'), task('t3', 'C', 'pending')],
  })
  const readout = botReadout(legacy)
  assert.equal(readout.derived, false, '没有派生字段 = derived:false')
  assert.equal(readout.running, 2)
  assert.equal(readout.queued, 1)
  assert.equal(readout.limit, 4, '没配上限时用兜底 4')
})

test('★ 2026-12-05：只给 `busyCount` 的旧快照也读得出数（不退回前端数任务）', { timeout: 5000 }, () => {
  // 服务端在 M0 之前只产出 `busyCount` / `queuedCount`；新客户端必须认这两个老名字，
  // 否则升级前的快照会让「N/M 在跑」偷偷退回"前端数列表长度"。
  const legacyField = bot('old', '老字段', {
    activeTasks: undefined,
    queuedTasks: undefined,
    busyCount: 3,
    queuedCount: 2,
    tasks: [],
  })
  const readout = botReadout(legacyField)
  assert.equal(readout.derived, true, '★ 老字段也是服务端给的数，不能退回前端计数')
  assert.equal(readout.running, 3)
  assert.equal(readout.queued, 2)
})

test('★ `activeTasks` 优先于 `busyCount`（两个都在时以正式字段为准）', { timeout: 5000 }, () => {
  const both = bot('b', '两个都有', { activeTasks: 1, busyCount: 9, queuedTasks: 0, queuedCount: 9 })
  const readout = botReadout(both)
  assert.equal(readout.running, 1, '正式字段优先')
  assert.equal(readout.queued, 0)
})

// ===========================================================================
// 2. face()：唯一渲染入口（T5.3 / 设计 §5B.1b）
// ===========================================================================

test('★ M5/T5.3：`face()` 的 kind=initial（缺省）画首字母，且是全站唯一的"取首字母"处', { timeout: 5000 }, () => {
  const el = face({ id: 'b1', name: '阿岚' }, 'md')
  assert.equal(el.type, 'span')
  assert.match(el.props.className, /\bat-face--md\b/u)
  // 中文名 `slice(0,1)` = '阿'，`toUpperCase()` 不改它；英文名取首字母大写。
  assert.equal(textOf(el), '阿')
  assert.equal(el.props.children.type, 'span')
  assert.equal(el.props.children.props.className, 'at-face-initial')
  assert.equal(textOf(face({ id: 'b2', name: 'qi an' })), 'Q')

  // 名字缺失也不能让整个面板挂掉：画 `?`，不抛。
  assert.equal(textOf(face({ id: 'b3' })), '?')
  assert.equal(textOf(face(undefined)), '?')
  assert.doesNotThrow(() => face(null))

  // **唯一性**：`lib/client/` 里取名字首字母只允许出现在 `bot-first.js` 的 `face()` 里。
  for (const file of ['index.js', 'panel.js', 'badges.js', 'data.js']) {
    const source = read(`lib/client/${file}`)
    assert.doesNotMatch(source, /\.name\s*\[\s*0\s*\]/u, `${file} 不许自己取名字首字母`)
    assert.doesNotMatch(source, /\.slice\(\s*0\s*,\s*1\s*\)\s*\.toUpperCase\(\)/u, `${file} 不许自己画头像`)
  }
})

test('★ M5/T5.3：kind=image 产出 <img>，src 来自 bot.face.src，alt 用名字', { timeout: 5000 }, () => {
  const el = face({ id: 'b1', name: '阿岚', face: { kind: 'image', src: 'https://example.test/a.png' } }, 'lg')
  assert.equal(el.props.className.includes('at-face--lg'), true)
  const img = el.props.children
  assert.equal(img.type, 'img')
  assert.equal(img.props.src, 'https://example.test/a.png')
  assert.equal(img.props.alt, '阿岚')
  assert.equal(img.props.className, 'at-face-media')
  // 没有 src 的 image 声明要退回首字母，而不是画一个空圆。
  assert.equal(textOf(face({ id: 'b1', name: '阿岚', face: { kind: 'image' } })), '阿')
})

test('★ M5/T5.3：kind=frames 按状态挑帧（working → idle 回落），并标 data-state', { timeout: 5000 }, () => {
  const frames = { idle: 'https://example.test/idle.png', working: 'https://example.test/working.png' }
  const working = face({ id: 'b1', name: '阿岚', face: { kind: 'frames', frames } }, 'xl', 'working')
  assert.match(working.props.className, /at-face--frames/u)
  assert.equal(working.props['data-state'], 'working')
  assert.match(working.props.style.backgroundImage, /working\.png/u)

  // 只有 idle 帧（"两态"的最低要求）：任何状态都回落 idle，不能变成空白。
  const onlyIdle = { idle: 'https://example.test/idle.png' }
  const queued = face({ id: 'b1', name: '阿岚', face: { kind: 'frames', frames: onlyIdle } }, 'md', 'queued')
  assert.match(queued.props.style.backgroundImage, /idle\.png/u)
  assert.equal(queued.props['data-state'], 'queued')
})

test('★ M5/T5.3：size 是令牌名 → 类名，五个尺寸都对；未知尺寸回落到 sm 而不是抛', { timeout: 5000 }, () => {
  assert.deepEqual([...FACE_SIZES], ['xs', 'sm', 'md', 'lg', 'xl'])
  for (const size of FACE_SIZES) {
    const el = face({ id: 'b1', name: 'X' }, size)
    assert.equal(el.props.className.includes(`at-face--${size}`), true, `${size} → at-face--${size}`)
  }
  assert.match(face({ id: 'b1', name: 'X' }, 'huge').props.className, /\bat-face--sm\b/u, '未知尺寸回落 sm')
  assert.match(face({ id: 'b1', name: 'X' }).props.className, /\bat-face--sm\b/u, '缺省 = sm')

  // 尺寸由样式表按 AVATAR_TOKENS 生成（生成期展开，`face()` 与布局都不写像素）。
  for (const [size, px] of Object.entries(AVATAR_TOKENS)) {
    assert.match(CSS, new RegExp(`\\.at-face--${size}\\{width:${px}px;height:${px}px`, 'u'), `${size} 规则来自令牌表`)
  }
  assert.deepEqual({ ...AVATAR_TOKENS }, { xs: 20, sm: 26, md: 40, lg: 64, xl: 96 }, '令牌表就是设计 §5B.1 的五个数')
  assert.doesNotMatch(read('lib/client/bot-first.js'), /\d+px/u, 'bot-first.js 里不出现任何 px')
})

test('★ M5/T5.3：同一个 id 永远同色相（改名字不换色），颜色由 hueOf(bot.id) 决定', { timeout: 5000 }, () => {
  const a = face({ id: 'bot-alpha', name: '阿岚' })
  const renamed = face({ id: 'bot-alpha', name: '换了个名字' })
  const other = face({ id: 'bot-beta', name: '阿岚' })

  assert.equal(hueOf('bot-alpha'), hueOf('bot-alpha'))
  assert.match(a.props.style.background, new RegExp(`hsl\\(${hueOf('bot-alpha')} `, 'u'))
  assert.equal(a.props.style.background, renamed.props.style.background, '名字变了，颜色不变')

  // 不同 id 至少**算**出不同色相（碰撞可能，但算法得真的在滚动）。
  assert.notEqual(hueOf('bot-alpha'), hueOf('bot-beta'))
  assert.match(other.props.style.background, new RegExp(`hsl\\(${hueOf('bot-beta')} `, 'u'))
  // 色相永远落在 [0,360)。
  for (const id of ['', 'a', 'x'.repeat(100), '中文 id', '🙂']) {
    const hue = hueOf(id)
    assert.ok(Number.isInteger(hue) && hue >= 0 && hue < 360, `hueOf(${JSON.stringify(id)}) = ${hue}`)
  }
})

test('★ M5/T5.3：形象状态全部来自已有数据（in_progress→working / pending→queued / failed→error）', { timeout: 5000 }, () => {
  assert.equal(faceStateOf({ tasks: [task('t1', 'a', 'in_progress')] }), 'working')
  assert.equal(faceStateOf({ tasks: [task('t1', 'a', 'pending')] }), 'queued')
  assert.equal(faceStateOf({ tasks: [task('t1', 'a', 'failed')] }), 'error')
  assert.equal(faceStateOf({ tasks: [task('t1', 'a', 'completed')] }), 'idle')
  assert.equal(faceStateOf({ tasks: [] }), 'idle')
  assert.equal(faceStateOf({}), 'idle')
  assert.equal(faceStateOf(undefined), 'idle')
  // 失败压过在跑：出过错要先被看见。
  assert.equal(faceStateOf({ tasks: [task('t1', 'a', 'in_progress'), task('t2', 'b', 'failed')] }), 'error')
  // 在跑压过排队。
  assert.equal(faceStateOf({ tasks: [task('t1', 'a', 'pending'), task('t2', 'b', 'in_progress')] }), 'working')
  // 显式传入的 state 优先（面板也可以在别处推好了再传）。
  assert.match(face({ id: 'b1', name: 'X' }, 'sm', 'error').props.className, /at-face--error/u)
})

// ===========================================================================
// 3. Bot 头卡 + 任务列表（T5.1）
// ===========================================================================

test('★ M5/T5.1：头卡 face(lg) + 名字 + 角色 + 并发条；满额时 warn 色 + `排队 N`', { timeout: 5000 }, () => {
  const busy = botHeader(bot('b1', '阿岚', { activeTasks: 4, queuedTasks: 2, maxConcurrentTasks: 4 }))
  assert.match(busy.face.props.className, /\bat-face--lg\b/u, '头卡用 lg')
  assert.equal(busy.name, '阿岚')
  assert.equal(busy.role, '后端')
  assert.equal(busy.readoutText, '4/4 在跑')
  assert.equal(busy.percent, 100)
  assert.equal(busy.full, true)
  assert.match(busy.meterClass, /at-meter--full/u, '满额 → warn 色')
  assert.equal(busy.queuedText, '排队 2')

  const idle = botHeader(bot('b2', '小满', { activeTasks: 1, maxConcurrentTasks: 4, queuedTasks: 0 }))
  assert.equal(idle.full, false)
  assert.doesNotMatch(idle.meterClass, /at-meter--full/u)
  assert.equal(idle.queuedText, '', '没人排队就不挂排队徽标')
  assert.equal(idle.percent, 25)
})

test('★ M5/T5.1：一个 Bot 多条任务并列；排队中的那条显示"尚未分配会话"', { timeout: 5000 }, () => {
  const running = task('t1', '拆 token', 'in_progress', { sessionId: 'sess-1' })
  const queued = task('t2', '补测试', 'open', { sessionId: null })
  const home = renderBotHome(bot('b1', '阿岚', { activeTasks: 1, queuedTasks: 1, tasks: [running, queued] }))

  assert.equal(home.tasks.length, 2, '两条任务都在（不是只显示"当前那条"）')
  assert.equal(home.tasksTitle, '这个 Bot 的任务（2）')

  const [first, second] = home.tasks
  assert.equal(first.subject, '拆 token')
  assert.equal(first.label, '进行中')
  assert.equal(first.hasSession, true)
  assert.equal(first.sessionText, '会话 sess-1')

  assert.equal(second.subject, '补测试')
  assert.equal(second.label, '待执行')
  assert.equal(second.hasSession, false)
  assert.equal(second.sessionText, '尚未分配会话', '排队的任务**必须**说清没有会话')
  assert.equal(second.waiting, true)
  // 状态标签走的是与 `panel.js` 同一套 `at-badge--*` 色调。
  assert.equal(second.classes[0], 'at-badge at-badge--pending')
})

test('★ M5/T5.1：一个任务都没有时给空态，而不是空白', { timeout: 5000 }, () => {
  const home = renderBotHome(bot('b1', '阿岚'))
  assert.equal(home.tasks.length, 0)
  assert.equal(home.emptyTasks, true)
  assert.match(home.emptyTasksText, /没有任务/u)
  // 头卡照画（一个没活的 Bot 仍然是一个 Bot）。
  assert.equal(home.header.name, '阿岚')
})

// ===========================================================================
// 4. 并发上限（T5.2 / §5A.6）
// ===========================================================================

test('★ M5/T5.2：范围从快照 limits 读；读不到才用本地兜底', { timeout: 5000 }, () => {
  assert.deepEqual(resolveConcurrentLimits(SNAPSHOT_LIMITS), { default: 4, min: 1, max: 16, source: 'snapshot' })
  // 服务端改了默认值 → 前端跟着变（前端不硬编码）。
  const changed = resolveConcurrentLimits({ maxConcurrentPerBot: { min: 2, max: 8, default: 6 } })
  assert.deepEqual(changed, { default: 6, min: 2, max: 8, source: 'snapshot' })
  // 读不到 → 兜底 1/4/16，并如实说 source 是 fallback。
  for (const limits of [undefined, null, {}, { maxConcurrentPerBot: null }]) {
    const resolved = resolveConcurrentLimits(limits)
    assert.deepEqual(resolved, { ...FALLBACK_LIMITS, source: 'fallback' }, `limits=${JSON.stringify(limits)}`)
  }
  assert.deepEqual({ ...FALLBACK_LIMITS }, { default: 4, min: 1, max: 16 })
})

test('★ M5/T5.2：填 99 → 输入框带错误态，**值仍然是 99**（绝不静默夹紧）', { timeout: 5000 }, () => {
  const limits = resolveConcurrentLimits(SNAPSHOT_LIMITS)
  const bad = concurrentLimitField('99', limits)

  assert.equal(bad.ok, false)
  assert.equal(bad.bad, true)
  assert.equal(bad.fieldClass, 'at-field at-field--bad', '输入框进入错误态（标红）')
  assert.equal(String(bad.value), '99', '★ 值一个字符都不改 —— 夹紧会让用户以为 99 生效了')
  assert.equal(bad.parsed, 99)
  // 说明里**同时**给出实际值与范围。
  assert.match(bad.hint, /99/u, '说出用户实际填的值')
  assert.match(bad.hint, /1/u)
  assert.match(bad.hint, /16/u, '说出真实范围')

  // 数字类型也一样留着。
  assert.equal(concurrentLimitField(99, limits).value, '99')

  // 边界内：不标红，提示里给范围。
  const good = concurrentLimitField('4', limits)
  assert.equal(good.ok, true)
  assert.equal(good.fieldClass, 'at-field')
  assert.equal(good.value, '4')
  assert.match(good.hint, /1–16/u)

  // 0 / 17 / 非整数 / 空 —— 全部标红且原样保留。
  for (const input of ['0', '17', '4.5', 'abc', '']) {
    const field = concurrentLimitField(input, limits)
    assert.equal(field.bad, true, `input=${JSON.stringify(input)}`)
    assert.equal(field.value, input, `input=${JSON.stringify(input)} 原样保留`)
  }
  // 边界值本身合法。
  assert.equal(concurrentLimitField('1', limits).ok, true)
  assert.equal(concurrentLimitField('16', limits).ok, true)
})

// ===========================================================================
// 5. 无依赖 → 并行网格（T5.6 / 反思 C.4）
// ===========================================================================

test('★ M5/T5.6：usesParallelTaskGrid —— 5 条互不依赖 → true；只要 1 条依赖本批 → false', { timeout: 5000 }, () => {
  const independent = [1, 2, 3, 4, 5].map((n) => task(`t${n}`, `任务 ${n}`, 'in_progress', { dependencies: [] }))
  assert.equal(usesParallelTaskGrid(independent), true)

  const withDependency = [...independent.slice(0, 4), task('t5', '任务 5', 'open', { dependencies: ['t1'] })]
  assert.equal(usesParallelTaskGrid(withDependency), false)

  // 依赖指向**批外**（还在等别人）不算"这几条要排队"结构：仍铺网格。
  assert.equal(usesParallelTaskGrid([task('t1', 'A', 'open', { dependencies: ['outside-task'] })]), true)

  // 退化输入：空批 / 非数组 —— 网格是安全的缺省（没有东西可排）。
  assert.equal(usesParallelTaskGrid([]), true)
  assert.equal(usesParallelTaskGrid(undefined), true)
})

test('★ M5/T5.6：布局按判据切换 —— 网格铺满宽度，有依赖保持列式 DAG', { timeout: 5000 }, () => {
  const flat = taskLayout([1, 2, 3].map((n) => task(`t${n}`, `任务 ${n}`)))
  assert.equal(flat.layout, 'grid')
  assert.equal(flat.className, 'at-taskgrid')
  assert.equal(flat.columns, 3)

  const dag = taskLayout([
    task('t1', 'A', 'completed', { depth: 0 }),
    task('t2', 'B', 'open', { depth: 1, dependencies: ['t1'] }),
  ])
  assert.equal(dag.layout, 'dag')
  assert.equal(dag.className, 'at-taskdag')
  assert.equal(dag.columns, 2, 'DAG 的列数 = 最大深度 + 1')
  assert.deepEqual(dag.cells.map((cell) => cell.depth), [0, 1])

  // 网格铺满宽度（auto-fill），不是硬编码列数。
  const styles = read('lib/client/styles.js')
  assert.match(styles, /\.at-taskgrid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(\d+px,1fr\)\)/u)
})

// ===========================================================================
// 6. 侧栏进度摘要（T5.5）
// ===========================================================================

test('★ M5/T5.5：进度摘要 —— 2 条显示两条，3 条显示前两条 + `…`，0 条这一行不出现', { timeout: 5000 }, () => {
  // 2 条在跑：全显示。
  const two = botProgressSummary(bot('b1', '阿岚', {
    activeTasks: 2,
    tasks: [task('t1', '拆 token', 'in_progress'), task('t2', '补测试', 'in_progress')],
  }))
  assert.equal(two.visible, true)
  assert.equal(two.text, '在跑 2 条：拆 token、补测试')
  assert.deepEqual(two.labels, ['拆 token', '补测试'])
  assert.equal(two.more, false)
  assert.equal(SUMMARY_MAX, 2)

  // 3 条：前两条 + `…`。
  const three = botProgressSummary(bot('b1', '阿岚', {
    activeTasks: 3,
    tasks: [task('t1', '拆 token', 'in_progress'), task('t2', '补测试', 'in_progress'), task('t3', '写文档', 'in_progress')],
  }))
  assert.equal(three.visible, true)
  assert.equal(three.text, '在跑 3 条：拆 token、补测试…')
  assert.deepEqual(three.labels, ['拆 token', '补测试'])
  assert.equal(three.more, true)

  // 0 条在跑：这一行**不出现**（不是显示"空闲"）。
  const none = botProgressSummary(bot('b1', '阿岚', { activeTasks: 0, tasks: [task('t1', '做完的', 'completed')] }))
  assert.equal(none.visible, false)
  assert.equal(none.text, '')
  assert.equal(none.running, 0)

  // 只在排队：说排队，不说在跑。
  const queuedOnly = botProgressSummary(bot('b1', '阿岚', { activeTasks: 0, queuedTasks: 2 }))
  assert.equal(queuedOnly.visible, true)
  assert.equal(queuedOnly.text, '排队 2 条')
})

test('★ M5/T5.5：进度摘要挂在侧栏行上，两条都出现在同一行的数据里', { timeout: 5000 }, () => {
  const view = renderSidebar({
    bots: [
      bot('b1', '阿岚', { activeTasks: 2, maxConcurrentTasks: 4, tasks: [task('t1', '拆 token', 'in_progress'), task('t2', '补测试', 'in_progress')] }),
      bot('b2', '小满', { activeTasks: 0, tasks: [] }),
    ],
  })
  assert.equal(view.bots[0].readoutText, '2/4 在跑')
  assert.equal(view.bots[0].summary.text, '在跑 2 条：拆 token、补测试')
  assert.equal(view.bots[1].summary.visible, false, '没活的 Bot 不显示摘要行')
})

// ===========================================================================
// 7. @ 补全（T5.4 / §5A.5）
// ===========================================================================

test('★ M5/T5.4：打 `@` 列出 Bot，每个带并发读数，底部固定一句"不 @ 时默认 Bot 回话"', { timeout: 5000 }, () => {
  const bots = [
    bot('b1', '阿岚', { isDefault: true, activeTasks: 1, maxConcurrentTasks: 4 }),
    bot('b2', '祁安', { activeTasks: 3, maxConcurrentTasks: 4 }),
  ]
  const popup = mentionPopup({ bots, text: '@', caret: 1 })

  assert.equal(popup.open, true)
  assert.equal(popup.items.length, 2)
  assert.deepEqual(popup.items.map((item) => item.name), ['阿岚', '祁安'])
  // 非默认的 Bot 显示并发读数 —— 点名前就知道它忙不忙。
  assert.equal(popup.items[1].badge, '3/4 在跑')
  assert.equal(popup.items[0].badge, '默认', '默认 Bot 用一个位子放"默认"')
  assert.equal(popup.items[1].readout.running, 3)
  // 每个候选也有形象（又是唯一入口）。
  for (const item of popup.items) assert.match(item.face.props.className, /\bat-face--xs\b/u)
  // 底部那句是**固定**的。
  assert.equal(popup.hint, '不 @ 任何人时，由默认 Bot 回话')

  // 过滤：`@祁` 只剩祁安；`@z` 没人 → 关掉（但仍带 hint）。
  assert.deepEqual(mentionPopup({ bots, text: '@祁', caret: 2 }).items.map((item) => item.name), ['祁安'])
  const none = mentionPopup({ bots, text: '@z', caret: 2 })
  assert.equal(none.open, false)
  assert.equal(none.items.length, 0)
  assert.equal(none.hint, '不 @ 任何人时，由默认 Bot 回话')
})

test('★ M5/T5.4：@ 片段只在光标停在 `@` 后面时才算（打完的 @ 不再弹）', { timeout: 5000 }, () => {
  assert.deepEqual(mentionQueryOf('@祁', 2), { at: 0, fragment: '祁' })
  assert.equal(mentionQueryOf('@祁 你好', 5), null, '@ 后面已经有空白 = 已经打完了')
  assert.equal(mentionQueryOf('没有 at', 5), null)
  assert.equal(mentionQueryOf('', 0), null)
  // 只认**最后一个** @。
  const multi = mentionQueryOf('@阿 @祁', 5)
  assert.equal(multi.at, 3)
  assert.equal(multi.fragment, '祁')
})

// ===========================================================================
// 8. 文案与样式的契约
// ===========================================================================

test('★ M5：本模块用到的文案键 zh/en 全有值，且键集不漏', { timeout: 5000 }, () => {
  assert.ok(BOT_FIRST_LOCALE_KEYS.length > 20)
  for (const key of BOT_FIRST_LOCALE_KEYS) {
    assert.equal(typeof zh[key], 'string', `zh 缺 ${key}`)
    assert.equal(typeof en[key], 'string', `en 缺 ${key}`)
    assert.notEqual(zh[key].length, 0, `zh[${key}] 是空的`)
    assert.notEqual(en[key].length, 0, `en[${key}] 是空的`)
  }
  // 「模型」相关的键由 `model-settings.js` 与编辑器共用：它们也必须两边都有值。
  for (const key of [
    'bots.editor.model', 'bots.editor.modelHint',
    'bots.model.follow', 'bots.model.missing', 'bots.model.heading', 'bots.model.hint',
    'bots.model.provider', 'bots.model.model', 'bots.model.loading', 'bots.model.emptyTitle',
    'bots.model.emptyBody', 'bots.model.noModels', 'bots.model.save', 'bots.model.saving',
    'bots.model.saved', 'bots.model.pending',
  ]) {
    assert.equal(typeof zh[key], 'string', `zh 缺 ${key}`)
    assert.equal(typeof en[key], 'string', `en 缺 ${key}`)
  }
  // `face()` / 侧栏 / 摘要 / 表单 / 补全都用这些键，且只在表里取（没漏登记）。
  const source = read('lib/client/bot-first.js')
  const used = [...new Set([...source.matchAll(/'(bots\.[a-z.]+)'/gu)].map((match) => match[1]))]
  const missing = used.filter((key) => !BOT_FIRST_LOCALE_KEYS.includes(key))
  assert.deepEqual(missing, [], 't() 用到的 bots.* 键都要登记在 BOT_FIRST_LOCALE_KEYS 里')
})

test('★ M5：样式表里的每个 var() 仍然只指向宿主真有的令牌（形象位不偷偷发明令牌）', { timeout: 5000 }, () => {
  const styles = read('lib/client/styles.js')
  const used = [...new Set([...styles.matchAll(/var\((--dsw-[a-z0-9-]+)/gu)].map((match) => match[1]))]
  const unknown = used.filter((token) => !HOST_TOKENS.includes(token))
  assert.deepEqual(unknown, [], `不该出现不存在的宿主令牌：${unknown.join(', ')}`)
  // 也不许出现插件自定义令牌（`--at-h` / `--at-avatar-*`）被 `var()` 读取。
  for (const match of styles.matchAll(/var\((--[a-z0-9-]+)/gu)) {
    assert.match(match[1], /^--dsw-/u, `只有宿主令牌：${match[1]}`)
  }
})

test('★ M5：`prefers-reduced-motion` 一开，形象位的动画全停（face() 的第三条硬约束）', { timeout: 5000 }, () => {
  const styles = read('lib/client/styles.js')
  const block = /@media \(prefers-reduced-motion:reduce\)\{([^]*?)\}\s*,?\s*$/mu.exec(styles)
  assert.ok(block !== null, '有一段 prefers-reduced-motion 规则')
  assert.match(block[1], /\.at-face/u)
  assert.match(block[1], /animation:none/u)
  // face() 自己**不写**动画：它只挂类名，动画全在样式表里。
  const source = read('lib/client/bot-first.js')
  assert.doesNotMatch(source, /animation/iu, 'face() 不内联动画')
})

test('★ M5：丑陋输入不让面板挂掉（快照是 JSON，字段缺失是正常状态）', { timeout: 5000 }, () => {
  for (const value of [undefined, null, {}, [], 'x', 42, { id: 1, name: 2, tasks: 'nope', face: 7 }]) {
    assert.doesNotThrow(() => renderSidebar({ bots: [value] }), `bot=${JSON.stringify(value)}`)
    assert.doesNotThrow(() => face(value), `face(${JSON.stringify(value)})`)
    assert.doesNotThrow(() => botReadout(value))
    assert.doesNotThrow(() => botHeader(value))
    assert.doesNotThrow(() => renderBotHome(value))
    assert.doesNotThrow(() => botProgressSummary(value))
    assert.doesNotThrow(() => mentionPopup({ bots: value }))
  }
  // 数字 id / 名字也要能画（快照里 id 可能是数字）。
  assert.doesNotThrow(() => face({ id: 1, name: 2 }))
})

// ---------------------------------------------------------------------------
// 失败原因（用户 2026-12-04：进行中的任务失败了要自己停止并报错）
// ---------------------------------------------------------------------------

test('★ 失败任务带上原因：宿主的原话优先，其次原因码，没有就不显示', { timeout: 5000 }, () => {
  const withMessage = botTaskRow(
    { id: 'k_1', subject: '查会话', status: 'failed', failure: { code: 'turn-error', message: 'agent "x" has no provider/model' } },
    { locale: 'zh' },
  )
  assert.equal(withMessage.failureText, 'agent "x" has no provider/model', '面板要显示宿主的原话')
  assert.equal(withMessage.tone, 'failed')

  const codeOnly = botTaskRow({ id: 'k_2', status: 'failed', failure: { code: 'session-gone' } }, { locale: 'zh' })
  assert.match(codeOnly.failureText, /session-gone/u, '没有 message 时退回原因码，不显示一片空白')

  const reasonless = botTaskRow({ id: 'k_3', status: 'failed', failure: {} }, { locale: 'zh' })
  assert.notEqual(reasonless.failureText, '', '失败但没有原因时也要说一句人话')

  // 不是失败的任务一个字都不加（否则每条排队中的任务都挂一行"失败"）。
  for (const status of ['pending', 'claimed', 'in_progress', 'completed', 'cancelled']) {
    assert.equal(botTaskRow({ id: 'k_4', status }, { locale: 'zh' }).failureText, '', status)
  }
  assert.equal(botTaskRow({ id: 'k_5', status: 'failed', failure: 'nope' }, { locale: 'zh' }).failureText, '')
})

// ---------------------------------------------------------------------------
// 对话里的「Agent 处理状态」（用户 2026-12-04：像 DSH 子 Agent 对话一样）
// ---------------------------------------------------------------------------

test('★ botActivity：开放的 chat 任务 → 状态条（处理中 / 排队中 + 已处理秒数）', { timeout: 5000 }, () => {
  const running = botActivity(
    { id: 'b_lead', name: 'Lead', tasks: [{ id: 'k1', kind: 'chat', status: 'in_progress', createdAt: 100_000 }] },
    { now: 106_000, locale: 'zh' },
  )
  assert.ok(running !== null)
  assert.equal(running.running, true)
  assert.equal(running.elapsed, 6)
  assert.match(running.text, /Lead 正在处理/u)
  assert.match(running.detail, /6 秒/u)

  const queued = botActivity(
    { id: 'b_bob', name: 'Bob', tasks: [{ id: 'k2', kind: 'chat', status: 'pending', createdAt: 100_000 }] },
    { now: 103_000, locale: 'zh' },
  )
  assert.equal(queued.running, false)
  assert.match(queued.text, /排队/u)

  // 只认 chat：自己派的活（kind: task）不该让用户以为"我那句话还没答"。
  assert.equal(botActivity({ id: 'b', name: 'B', tasks: [{ kind: 'task', status: 'in_progress' }] }, { now: 1 }), null)
  // 终态不显示。
  assert.equal(botActivity({ id: 'b', name: 'B', tasks: [{ kind: 'chat', status: 'completed' }] }, { now: 1 }), null)
  // 没有 createdAt 时不给一个假的"N 秒"。
  const noTime = botActivity({ id: 'b', name: 'B', tasks: [{ kind: 'chat', status: 'in_progress' }] }, { now: 1 })
  assert.equal(noTime.elapsed, null)
  assert.equal(noTime.detail, '')
  // 丑输入不抛。
  for (const value of [null, undefined, 42, 'x', [], { tasks: 'nope' }]) {
    assert.doesNotThrow(() => botActivity(value, { now: 1 }))
  }
})

test('★ formatLogTime：本地 HH:MM:SS.mmm；给不出时间就是「—」，不是 NaN', { timeout: 5000 }, () => {
  const at = new Date(2026, 11, 4, 9, 5, 7, 42).getTime()
  assert.equal(formatLogTime(at), '09:05:07.042')
  for (const bad of [undefined, null, 'x', NaN, Infinity, {}]) {
    assert.equal(formatLogTime(bad), '—')
  }
})

test('★ botActivity：最近一条主对话失败 → 状态条变成「处理失败 + 原因」，不再显示正在处理', { timeout: 5000 }, () => {
  const bot = {
    id: 'b_lead',
    name: 'Lead',
    tasks: [
      { id: 'k1', kind: 'chat', status: 'completed', createdAt: 1000 },
      { id: 'k2', kind: 'chat', status: 'failed', createdAt: 2000, failure: { code: 'turn-error', message: 'agent "x" has no provider/model' } },
    ],
  }
  const row = botActivity(bot, { now: 5000, locale: 'zh' })
  assert.ok(row !== null)
  assert.equal(row.state, 'error')
  assert.equal(row.running, false)
  assert.match(row.text, /处理失败/u)
  assert.equal(row.detail, 'agent "x" has no provider/model', '原因要显示出来')
  assert.equal(row.count, 0, '没有还在跑的主对话')
})

test('★ botActivity：失败的是**旧**任务、最新那条已完成 → 不显示错误条', { timeout: 5000 }, () => {
  const bot = {
    id: 'b_lead', name: 'Lead',
    tasks: [
      { id: 'k1', kind: 'chat', status: 'failed', createdAt: 1000, failure: { message: 'boom' } },
      { id: 'k2', kind: 'chat', status: 'completed', createdAt: 2000 },
    ],
  }
  assert.equal(botActivity(bot, { now: 5000, locale: 'zh' }), null)
})

test('★ botActivity 优先读 `bot.conversations`（日常对话与任务分开，2026-12-04）', { timeout: 5000 }, () => {
  const bot = {
    id: 'b_1', name: 'Lead',
    tasks: [{ id: 'k_task', kind: 'task', status: 'in_progress', createdAt: 1000 }],
    conversations: [{ id: 'k_chat', kind: 'chat', status: 'in_progress', createdAt: 2000 }],
  }
  const row = botActivity(bot, { now: 5000, locale: 'zh' })
  assert.ok(row !== null)
  assert.equal(row.state, 'running')
  assert.equal(row.count, 1, '只数对话，不把真任务算进来')
  assert.equal(row.elapsed, 3)
})

// ---------------------------------------------------------------------------
// P2 / M5：并发读数的可视化（短会话 id / 满额徽标 / "正在处理 N 条"）
// ---------------------------------------------------------------------------

test('★ shortSessionId：本插件的长 id 截短，其它原样返回', { timeout: 5000 }, () => {
  assert.equal(shortSessionId('agent-team-task-k_1a2b3c4d-9f8e7d6c'), 'k_1a2b3c4d', '任务会话给任务号')
  assert.match(shortSessionId('agent-team-t_f1db549e-a_f37a89c1-mx8qadrn-2d7e3d401250'), /^…/u, '前台会话给末尾时间段')
  assert.equal(shortSessionId('sess-1'), 'sess-1', '★ 不是本插件的 id 不截（截了只丢信息）')
  assert.equal(shortSessionId(''), '')
  assert.equal(shortSessionId(undefined), '')
})

test('★ botTaskRow：任务会话在界面上用短 id，完整 id 仍在 sessionId 上', { timeout: 5000 }, () => {
  const row = botTaskRow({
    id: 'k_1',
    subject: '拆接口',
    state: 'running',
    sessionId: 'agent-team-task-k_1a2b3c4d-9f8e7d6c',
  })
  assert.equal(row.sessionText, '会话 k_1a2b3c4d', '★ 界面上是短的')
  assert.equal(row.sessionId, 'agent-team-task-k_1a2b3c4d-9f8e7d6c', '★ 完整 id 原样保留（工具要用）')
})

test('★ botActivity：并发多条时说"正在处理 3 条"（单条仍是原来的文案）', { timeout: 5000 }, () => {
  const bot = (n) => ({
    id: 'b1',
    name: 'Lead',
    conversations: Array.from({ length: n }, (_, i) => ({ id: `k${i}`, kind: 'chat', status: 'in_progress', createdAt: 1000 })),
  })
  assert.match(botActivity(bot(1), { now: 2000, locale: 'zh' }).text, /正在处理…/u, '一条时不加数字')
  assert.match(botActivity(bot(3), { now: 2000, locale: 'zh' }).text, /正在处理 3 条/u, '★ 三条时说清有几条')
})

test('★ botReadout：满额时 full=true（概览卡的「满」徽标读它）', { timeout: 5000 }, () => {
  assert.equal(botReadout(bot('b1', 'X', { activeTasks: 4, maxConcurrentTasks: 4 })).full, true)
  assert.equal(botReadout(bot('b1', 'X', { activeTasks: 3, maxConcurrentTasks: 4 })).full, false)
})
