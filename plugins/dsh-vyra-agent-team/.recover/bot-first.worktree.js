/**
 * "先列 Bot"这一版面板的**纯渲染层**（M5 / 设计 §5A、§5B、§5C）。
 *
 * ## 这个文件为什么存在，而不是直接改 `panel.js`
 *
 * 旧面板的信息架构是"成员 = 一条会话"：一个成员一张卡、一个会话 id、一个状态灯。Bot 一变成
 * 多任务，那套布局没有地方放"N 条并行任务"，硬塞会让用户以为"这个 Bot 卡住了"（设计 §5A.1）。
 * 新界面要换的是**信息架构**，不是样式：先列 Bot、点开一个 Bot 看它的多条任务。
 *
 * 但旧视图（`panel.js` 的成员卡 + 任务表）并不是错的 —— 它是 fusion 的"名册/配置"视角，
 * 设计 §5A 明写"两者不冲突，fusion 的配置页保留"。所以这里**新增**一层、不复写 `panel.js`：
 * 旧视图原样留着（它的用例也原样绿），新视图走本文件。
 *
 * ## 与 `panel.js` 同一批纪律
 *
 * - **不碰 DOM、不碰 React、不发请求**：视图是纯数据，`node --test` 能直接钉。
 * - **只消费派生字段**：`activeTasks` / `queuedTasks` / `limits` 都是服务端算好的（设计 §5.3），
 *   客户端不自己数任务、不自己算上限。客户端唯一"算"的是**展示层**判断：这个读数够不够满、
 *   第二条摘要要不要省略号、任务列表该铺网格还是列式。
 * - **抛错不是选项**：快照是 `JSON.parse` 出来的纯数据，但"某个字段缺失"是**正常状态**
 *   （旧宿主、半迁移的数据）。所有入口都对畸形输入给出确定的兜底，而不是让面板整块变成错误页。
 *
 * ## `face()` 是数字人的**唯一入口**（设计 §5B.1b）
 *
 * 全站任何出现 Bot 的地方（侧栏行、Bot 头卡、任务行、@ 补全、设置抽屉）**都**调
 * {@link face}。将来接数字人/宠物时只改这一个函数，所有位置一起变。三条硬约束写进了
 * `test/client-bot-first.test.mjs`：
 *
 * 1. **只此一处**：任何地方都不许出现 `bot.name[0]` 这种"自己画个头像"的写法；
 * 2. **色相稳定**：`hueOf(bot.id)` 决定颜色，改名字不换色；
 * 3. **`prefers-reduced-motion` 时不动画** —— 由 `styles.js` 的
 *    `@media (prefers-reduced-motion:reduce)` 段兜住（`face()` 自己只挂类名，不写动画）。
 *
 * ## `face()` 为什么返回**元素描述**而不是 `HTMLElement`
 *
 * 设计原文的签名是 `function face(bot, size, state) → HTMLElement`（原型是手写 DOM）。在
 * 本插件里客户端是 React，`face()` 必须产生 `h(...)` 能吃的元素；直接 `document.createElement`
 * 既过不了 React，也不能在 `node --test` 里跑。所以签名保持一模一样
 * （`face(bot, size = 'sm', state)`），返回 `{ type, props }` —— 与 `React.createElement`
 * 的返回同形，`h('span', …)` 直接渲染。中身换成数字人时改的只是这里的 `kind` 分支。
 *
 * @module dsh-vyra-agent-team/client/bot-first
 */

import { FACE_ICONS, VIEW_ICONS } from './icons.js'
import { translator } from './locales.js'

/** `face()` 认得的尺寸（缺省与未知值都落到 `sm`）。 */
export const FACE_SIZES = Object.freeze(['xs', 'sm', 'md', 'lg', 'xl'])

/**
 * `face()` 认得的形象状态。
 *
 * `speaking` 是设计 §5B.1b 签名里的第五种（"该 Bot 的会话正在 `turn/*` 中"），但当前**没有**
 * 可靠的数据来源（快照不带 turn 状态），所以 {@link faceStateOf} 永远不会产出它 ——
 * `face()` 仍接受它，免得将来接入时要改调用方。
 */
export const FACE_STATES = Object.freeze(['idle', 'working', 'queued', 'error', 'speaking'])

/** `face()` 认得的 `bot.face.kind`（其余一律按 `initial`）。 */
export const FACE_KINDS = Object.freeze(['initial', 'image', 'frames'])

/** 侧栏"在跑摘要"最多列几条标题（设计 §5C / 反思 C.3：最多 2 条 + `…`）。 */
export const SUMMARY_MAX = 2

/**
 * 本模块用到的**全部**文案键。与 `panel.js` 的 `LOCALE_KEYS` 同一个用途：用例逐条核对 zh/en
 * 都有值。加一个 `t()` 却忘了加进这里，那条用例就抓不到 —— 所以这份表也是"文案面"的清单。
 * @type {ReadonlyArray<string>}
 */
export const BOT_FIRST_LOCALE_KEYS = Object.freeze([
  'bots.sidebar.title', 'bots.add', 'bots.empty', 'bots.readout', 'bots.queued', 'bots.full', 'bots.default',
  'bots.summary.running', 'bots.summary.queued', 'bots.summary.sep', 'bots.summary.ellipsis',
  'bots.view.home', 'bots.view.tasks', 'bots.view.chat', 'bots.view.settings',
  'bots.imBound', 'bots.imNone',
  'bots.tasks.title', 'bots.tasks.empty', 'bots.task.session', 'bots.task.noSession', 'bots.task.blockedBy',
  'bots.home.note',
  'bots.limit.title', 'bots.limit.hint', 'bots.limit.bad', 'bots.limit.empty',
  'bots.mention.hint',
  // 任务徽标的词与 `panel.js` 共用（同一个视觉词表，不另起一套）。
  'task.open', 'task.claimed', 'task.running', 'task.blocked', 'task.completed', 'task.failed', 'task.cancelled', 'task.unknown',
])

/**
 * 并发上限的**本地兜底**（`1 / 4 / 16`）。
 *
 * 正常情况下这些数字**从快照的 `limits.maxConcurrentPerBot` 读**（设计 §5.3：服务端给，
 * "默认值改了"只改一处）。兜底只在读不到时用 —— 旧宿主 / 老客户端缓存。它与
 * `lib/bot/store.js` 的 `DEFAULT_MAX_CONCURRENT`(4) / `HARD_CAP_CONCURRENT`(16) 同值，
 * 但**不能 import**：那是 Host 侧模块，`lib/client/**` 引用它会把 `node:fs` 拖进浏览器包
 * （`scripts/build-client.mjs` 会直接拒绝）。`test/client-bot-first.test.mjs` 有一条用例
 * 钉住这三处相等。
 *
 * @type {Readonly<{ default: number, min: number, max: number }>}
 */
export const FALLBACK_LIMITS = Object.freeze({ default: 4, min: 1, max: 16 })

/**
 * 任务状态 → 侧栏/头卡读数的四类。**服务端派生字段之外的第二层**，但仍是展示层：
 * 它只回答"这个 Bot 的形象该亮哪种环"，不改任何业务判定。
 */
const RUNNING_STATUSES = new Set(['in_progress'])

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const listOf = (value) => (Array.isArray(value) ? value : [])
const intOf = (value) => (Number.isInteger(value) ? value : null)
const strOf = (value) => (typeof value === 'string' ? value : '')

/**
 * 造一个本模块的 `t()`（与 `panel.js` 的 `makeT` 同一个实现，只是各取所需）。
 * @param {unknown} locale
 * @param {object} [tables]
 * @returns {(key: string, params?: Record<string, unknown>) => string}
 */
export function makeT(locale, tables) {
  return translator(locale, tables)
}

/**
 * 一个 Bot 的**稳定色相**（0–359）。
 *
 * 与原型同一个算法（`h * 31 + code` 逐字符滚动），只保证"同一个 id 永远同一个色相"，
 * 不保证"不同 id 一定不同色"（两个 id 撞色是可接受的，撞 id 才是事故）。
 *
 * @param {unknown} id
 * @returns {number}
 */
export function hueOf(id) {
  const text = typeof id === 'string' ? id : String(id ?? '')
  let hue = 0
  for (const ch of text) hue = (hue * 31 + ch.codePointAt(0)) % 360
  return hue
}

/**
 * 形象状态：判据**全部来自已有数据**（设计 §5B.1c），不需要新字段。
 *
 * 顺序是有意的（error 压过 working）：一个既有失败又有在跑的 Bot，形象上先亮红 ——
 * 用户最需要知道的是"这里出过错"，而不是"它还在跑"。
 *
 * | 判据 | 状态 |
 * |---|---|
 * | 名下最近一条任务是 `failed` | `error` |
 * | 名下有 `in_progress` | `working` |
 * | 名下有 `pending`（没有在跑） | `queued` |
 * | 其余 | `idle` |
 *
 * ⚠️ **`claimed` 不算 working**：`running` / `claimed` 在旧模型里都是"占名额的活"，但
 * `claimed` 表示"已派单、模型还没回应"—— 形象上它与 `working` 没有可见区别，撞成同一个
 * 状态只会让"派了没动"这个信号消失。这里按设计的字面："有 `in_progress` → working"。
 *
 * @param {unknown} bot - 快照里的 Bot 行。
 * @returns {string} {@link FACE_STATES} 之一（`speaking` 目前不会产出）。
 */
export function faceStateOf(bot) {
  const tasks = listOf(isObject(bot) ? bot.tasks : undefined).filter(isObject)
  if (tasks.some((task) => task.state === 'failed' || task.status === 'failed')) return 'error'
  if (tasks.some((task) => RUNNING_STATUSES.has(task.state) || RUNNING_STATUSES.has(task.status))) return 'working'
  if (tasks.some((task) => task.state === 'pending' || task.status === 'pending')) return 'queued'
  return 'idle'
}

/**
 * 造一个元素描述（与 `React.createElement` 的返回同形：`{ type, props }`）。
 *
 * 本文件**不 import React**（浏览器包里 React 只能由宿主 `require('react')` 给），
 * 所以 `face()` 自己拼这个最小形状；`index.js` 把它交给 `h(type, props, …children)`
 * 渲染时 React 认得 `props.children`。
 *
 * @param {string} type
 * @param {Record<string, unknown>} props
 * @param {Array<unknown>} [children]
 * @returns {{ type: string, props: Record<string, unknown> }}
 */
function el(type, props, children, h) {
  const rest = children === undefined ? [] : children.filter((child) => child !== null && child !== undefined)
  // ★ 宿主给了 `h` 就必须用它产出**真 React 元素**。
  //
  //   手搓 `{ type, props }` 在 React 18 里会抛 Minified React error #31
  //   （"object with keys {type, props}"），整个插槽当场崩掉 —— 真机踩过两次。
  //   `h` 缺省时才退回旧形状（Node 侧单元测试与 SSR 没有 React）。
  if (typeof h === 'function') {
    return h(type, props ?? {}, rest.length === 0 ? undefined : rest)
  }
  return { type, props: { ...props, children: rest.length === 1 ? rest[0] : rest } }
}

/**
 * Bot 形象的**唯一**渲染入口（设计 §5B.1b）。
 *
 * @param {object} bot - Bot 记录。用到的字段：`id`（色相）、`name`（首字母 / 无障碍名）、
 *   `face: { kind, src, frames }`。
 * @param {'xs'|'sm'|'md'|'lg'|'xl'} [size] - 尺寸**令牌名**，不是像素：类名 `face xs` 由
 *   `styles.js` 映射到 `--at-avatar-xs` … `--at-avatar-xl`。布局里永远不写死像素，
 *   换数字人时只改令牌。
 * @param {'idle'|'working'|'queued'|'error'|'speaking'} [state] - 缺省时按 {@link faceStateOf}
 *   从 `bot.tasks` 推。
 * @returns {{ type: string, props: Record<string, unknown> }} 与 `h()` 同形的元素。
 */
export function face(bot, size = 'sm', state, h) {
  const entry = isObject(bot) ? bot : {}
  const tick = FACE_SIZES.includes(size) ? size : 'sm'
  const look = state === undefined || state === null || !FACE_STATES.includes(state) ? faceStateOf(entry) : state
  const name = strOf(entry.name) === '' ? '?' : entry.name
  const faceData = isObject(entry.face) ? entry.face : {}
  const kind = FACE_KINDS.includes(faceData.kind) ? faceData.kind : 'initial'

  // 类名三段：尺寸（布局）、状态环（`at-face--working` 等）、种类（`at-face--frames`）。
  const className = ['at-face', `at-face--${tick}`, `at-face--${look}`]
  // 色相**直接算成颜色**写进内联样式，不经过 CSS 自定义属性：样式表里因此一个插件自定义的
  // `var()` 都不出现（宿主令牌白名单只认 `--dsw-*`，那条用例是防"120 处死 var()"的）。
  // 色相仍然唯一由 `hueOf(bot.id)` 决定 —— 改名字不换色，同 id 永远同色。
  const hue = hueOf(entry.id)
  const style = { background: `linear-gradient(140deg, hsl(${hue} 62% 52%), hsl(${(hue + 40) % 360} 62% 42%))` }
  const children = []

  if (kind === 'image' && strOf(faceData.src) !== '') {
    children.push(el('img', { className: 'at-face-media', src: faceData.src, alt: name, loading: 'lazy' }, undefined, h))
  } else if (kind === 'frames' && isObject(faceData.frames)) {
    // 2D 立绘 + 状态帧：帧地址作为**内联** `background-image` 直接铺在当前元素上（按状态挑帧），
    // 不经过 CSS 变量 —— 样式表里因此不出现插件自定义令牌的读取（宿主令牌白名单只认 `--dsw-*`）。
    // 没有对应状态的帧就回落到 `idle`：那一帧就是"两态"的最低要求。
    className.push('at-face--frames')
    const wanted = strOf(faceData.frames[look])
    const idle = strOf(faceData.frames.idle)
    const src = wanted !== '' ? wanted : idle
    if (src !== '') style.backgroundImage = `url(${JSON.stringify(src)})`
  } else {
    // `initial`（缺省）：画首字母。**唯一**允许从名字取首字母的地方。
    children.push(el('span', { className: 'at-face-initial' }, [name.slice(0, 1).toUpperCase()]))
  }

  const props = {
    className: className.join(' '),
    style,
    role: 'img',
    'aria-label': name,
    title: name,
  }
  if (kind === 'frames') props['data-state'] = look
  return el('span', props, children)
}

/* ==========================================================================
 * Bot 行（侧栏 / @ 补全 共用同一份读数）
 * ========================================================================== */

/**
 * 一个 Bot 的读数：三个数字 + 一个形象状态。
 *
 * 数字**一律从快照派生字段取**（`activeTasks` / `queuedTasks` / `maxConcurrentTasks`），
 * 服务端没给时才退回"按 `bot.tasks` 数" —— 那是为了让旧快照（没有派生字段）仍能画出点东西，
 * 面板会在 `bot.derived` 里如实标出用的是哪一种（`memberView` 的 `authoritative` 同款纪律）。
 *
 * @param {unknown} bot
 * @returns {{ running: number, queued: number, limit: number, full: boolean, state: string, derived: boolean }}
 */
export function botReadout(bot) {
  const entry = isObject(bot) ? bot : {}
  const tasks = listOf(entry.tasks).filter(isObject)
  const derivedRunning = intOf(entry.activeTasks)
  const derivedQueued = intOf(entry.queuedTasks)
  const derived = derivedRunning !== null || derivedQueued !== null
  const running = derivedRunning ?? tasks.filter((task) => RUNNING_STATUSES.has(task.state) || RUNNING_STATUSES.has(task.status)).length
  const queued = derivedQueued ?? tasks.filter((task) => task.state === 'pending' || task.status === 'pending').length
  const configured = intOf(entry.maxConcurrentTasks)
  const limit = configured !== null && configured >= 1 ? configured : FALLBACK_LIMITS.default
  return {
    running,
    queued,
    limit,
    // "满"= 在跑数已经顶到上限。它是并发条变 warn 色、侧栏亮"满"徽标的唯一判据。
    full: limit > 0 && running >= limit,
    state: faceStateOf(entry),
    derived,
  }
}

/**
 * 侧栏（以及 @ 补全）第二行的那句进度摘要（设计 §5C / 反思 C.3）。
 *
 * 两种形态：
 *
 * - 有在跑的：`在跑 2 条：拆 token、补测试`（最多 {@link SUMMARY_MAX} 条，多了加 `…`）
 * - 只在排队的：`排队 1 条`
 * - 都没有：`''` —— **空串表示这一行不出现**（不是"显示一句空闲"）。原型写的是"空闲"，
 *   但四个 Bot 都写着"空闲"只是噪音，而且它会让侧栏在"有活↔没活"之间来回抖动。
 *
 * @param {unknown} bot
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @returns {{ visible: boolean, running: number, queued: number, labels: string[], more: boolean, text: string }}
 */
export function botProgressSummary(bot, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(bot) ? bot : {}
  const tasks = listOf(entry.tasks).filter(isObject)
  const running = tasks.filter((task) => RUNNING_STATUSES.has(task.state) || RUNNING_STATUSES.has(task.status))
  const readout = botReadout(entry)
  const labels = running
    .map((task) => (strOf(task.subject) !== '' ? task.subject : strOf(task.id)))
    .filter((label) => label !== '')
  const shown = labels.slice(0, SUMMARY_MAX)
  const more = labels.length > SUMMARY_MAX
  if (shown.length > 0) {
    return {
      visible: true,
      running: running.length,
      queued: readout.queued,
      labels: shown,
      more,
      text: t('bots.summary.running', { n: running.length, names: shown.join(t('bots.summary.sep')) + (more ? t('bots.summary.ellipsis') : '') }),
    }
  }
  if (readout.queued > 0) {
    return { visible: true, running: 0, queued: readout.queued, labels: [], more: false, text: t('bots.summary.queued', { n: readout.queued }) }
  }
  return { visible: false, running: 0, queued: 0, labels: [], more: false, text: '' }
}

/**
 * 侧栏的一行 Bot。
 *
 * @param {unknown} bot
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @param {string | null} [options.selectedId] - 当前点开的 Bot。
 * @returns {object}
 */
export function botNavRow(bot, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(bot) ? bot : {}
  const readout = botReadout(entry)
  const summary = botProgressSummary(entry, options)
  const id = strOf(entry.id)
  return {
    kind: 'bot',
    id,
    name: strOf(entry.name) === '' ? id : entry.name,
    role: strOf(entry.role),
    isDefault: entry.isDefault === true,
    selected: id !== '' && id === (options.selectedId ?? null),
    face: face(entry, 'sm'),
    readout,
    // 侧栏显示的读数：`2/4 在跑`（与服务端 `activeTasks` / `maxConcurrentTasks` 同一口径）。
    readoutText: t('bots.readout', { n: readout.running, m: readout.limit }),
    full: readout.full,
    fullText: readout.full ? t('bots.full') : '',
    queuedText: readout.queued > 0 ? t('bots.queued', { n: readout.queued }) : '',
    summary,
    imBound: entry.im !== null && isObject(entry.im),
  }
}

/** "设置" / "群聊" / "任务" 三个视图入口（设计 §5A.2：Bot 行下面是视图入口）。 */
export const VIEW_IDS = Object.freeze(['home', 'tasks', 'chat', 'settings'])

/**
 * 视图入口（侧栏下半段）。
 * @param {string} selected - 当前视图。
 * @param {object} [options]
 * @returns {Array<{ id: string, label: string, icon: string, selected: boolean }>}
 */
export function viewEntries(selected, options = {}) {
  const t = makeT(options.locale, options.tables)
  const icons = Object.freeze({ home: '◱', tasks: '⛓', chat: '💬', settings: '⚙' })
  return VIEW_IDS.map((id) => ({
    kind: 'view',
    id,
    icon: icons[id],
    label: t(`bots.view.${id}`),
    selected: id === selected,
  }))
}

/**
 * 整个侧栏的视图（"先列 Bot"，再列视图；一个 Bot 都没有时给空态）。
 *
 * @param {object} input
 * @param {unknown} [input.bots] - 快照里的 `bots`（**没有这个字段 = 旧宿主**，见下）。
 * @param {string | null} [input.selectedBotId]
 * @param {string} [input.view]
 * @param {string} [input.locale]
 * @param {object} [input.tables]
 * @returns {{ bots: object[], views: object[], empty: boolean, emptyText: string, addLabel: string, title: string }}
 */
export function renderSidebar(input = {}) {
  const t = makeT(input.locale, input.tables)
  const rows = listOf(input.bots).filter(isObject).map((bot) => botNavRow(bot, {
    locale: input.locale,
    tables: input.tables,
    selectedId: input.selectedBotId ?? null,
  }))
  return {
    title: t('bots.sidebar.title'),
    addLabel: t('bots.add'),
    bots: rows,
    views: viewEntries(typeof input.view === 'string' ? input.view : 'home', input),
    // 空态：快照说"一个 Bot 都没有"才成立（`undefined` = 旧快照没有这个字段，那是"不知道"）。
    empty: rows.length === 0,
    emptyText: t('bots.empty'),
  }
}

/* ==========================================================================
 * Bot 头卡 + 任务列表（T5.1）
 * ========================================================================== */

/** 任务状态的展示标签键（与 `panel.js` 的 `task.*` 同一套词）。 */
const TASK_LABEL = Object.freeze({
  in_progress: 'running',
  running: 'running',
  claimed: 'claimed',
  pending: 'open',
  open: 'open',
  blocked: 'blocked',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
})

/** 状态 → 徽标色调（`at-badge--*` 的取值）。 */
const TASK_TONE = Object.freeze({
  running: 'working',
  claimed: 'claimed',
  open: 'pending',
  blocked: 'blocked',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
})

/**
 * 一条任务的**视觉状态**：优先服务端给的 `state`，没有才退回磁盘 `status`。
 *
 * 两者名字不完全一致（`pending` 对 `open`、`in_progress` 对 `running`），所以不能混用 ——
 * 面板判徽标前都要过这一道。
 *
 * @param {unknown} task
 * @returns {string} `open|blocked|claimed|running|completed|failed|cancelled`
 */
export function taskStateOf(task) {
  const entry = isObject(task) ? task : {}
  const state = strOf(entry.state)
  if (state !== '') return state === 'pending' ? 'open' : state
  const status = strOf(entry.status)
  if (status === 'pending') return 'open'
  if (status === 'in_progress') return 'running'
  return status
}

/**
 * 一条任务行（一个 Bot 多条）。
 *
 * **排队中的任务显示"尚未分配会话"**：排队**不建会话**（设计 §B.5），把它说出来能证明
 * "排队不占资源"，而不是让用户以为它只是慢。
 *
 * @param {unknown} task
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @returns {object}
 */
export function botTaskRow(task, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(task) ? task : {}
  const state = taskStateOf(entry)
  const key = TASK_LABEL[state] ?? 'unknown'
  const sessionId = strOf(entry.sessionId) !== '' ? entry.sessionId : null
  const dependencies = listOf(entry.dependencies).filter((dep) => typeof dep === 'string')
  const waiting = key === 'open' || key === 'blocked'
  return {
    kind: 'task',
    id: strOf(entry.id),
    subject: strOf(entry.subject),
    state,
    label: t(`task.${key}`),
    tone: TASK_TONE[key] ?? 'unknown',
    classes: [`at-badge at-badge--${TASK_TONE[key] ?? 'unknown'}`],
    sessionId,
    // 会话一句话：有 id 就报 id；排队中的那条**必须**说"尚未分配会话"。
    sessionText: sessionId !== null ? t('bots.task.session', { id: sessionId }) : t('bots.task.noSession'),
    hasSession: sessionId !== null,
    waiting,
    pendingSession: !waiting && sessionId === null,
    dependencies,
    blockedByText: dependencies.length > 0 ? t('bots.task.blockedBy', { ids: dependencies.join('、') }) : '',
  }
}

/**
 * Bot 头卡：`face(lg)` + 名字 + 角色 + 并发条。
 *
 * 并发条是**唯一**解释"派了活没动"的地方（设计 §5A.3）：满额时变 warn 色并挂一个
 * `排队 N` 徽标。
 *
 * @param {unknown} bot
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @returns {object}
 */
export function botHeader(bot, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(bot) ? bot : {}
  const readout = botReadout(entry)
  const percent = readout.limit === 0 ? 0 : Math.min(100, Math.round((readout.running / readout.limit) * 100))
  return {
    id: strOf(entry.id),
    name: strOf(entry.name),
    role: strOf(entry.role),
    isDefault: entry.isDefault === true,
    defaultLabel: entry.isDefault === true ? t('bots.default') : '',
    persona: strOf(entry.persona),
    face: face(entry, 'lg'),
    readout,
    percent,
    readoutText: t('bots.readout', { n: readout.running, m: readout.limit }),
    queuedText: readout.queued > 0 ? t('bots.queued', { n: readout.queued }) : '',
    full: readout.full,
    meterClass: `at-meter${readout.full ? ' at-meter--full' : ''}`,
    imText: isObject(entry.im) ? t('bots.imBound', { channel: strOf(entry.im.channel) || '—' }) : t('bots.imNone'),
  }
}

/**
 * 一个 Bot 的"主页"：头卡 + 它的全部任务（设计 §5A.3 / §5A.4）。
 *
 * @param {unknown} bot
 * @param {object} [options]
 * @returns {object}
 */
export function renderBotHome(bot, options = {}) {
  const t = makeT(options.locale, options.tables)
  const entry = isObject(bot) ? bot : {}
  const tasks = listOf(entry.tasks).filter(isObject).map((task) => botTaskRow(task, options))
  return {
    kind: 'bot-home',
    header: botHeader(entry, options),
    tasks,
    taskCount: tasks.length,
    emptyTasks: tasks.length === 0,
    emptyTasksText: t('bots.tasks.empty'),
    tasksTitle: t('bots.tasks.title', { n: tasks.length }),
    note: t('bots.home.note', { name: strOf(entry.name) }),
  }
}

/* ==========================================================================
 * 无依赖 → 并行网格；有依赖 → 列式 DAG（T5.6 / 反思 C.4）
 * ========================================================================== */

/**
 * 这一批任务该不该铺成**并行网格**（而不是画成 DAG 列）。
 *
 * 判据照反思 C.4 的原文：**这批任务里没有任何一条依赖另一条本批任务**。一个 Bot 同时跑 5 条
 * 互不依赖的活时，DAG 会把它们全堆在第 0 列 —— 既丑，又看不出"它们是并行的"。
 *
 * 依赖指向**批外**的任务（还在等别人）不算"有依赖"结构：那是"这条在等"，不是"这几条要排队"。
 *
 * @param {unknown} tasks
 * @returns {boolean} `true` = 铺网格；`false` = 保持列式 DAG。
 */
export function usesParallelTaskGrid(tasks) {
  const list = listOf(tasks).filter(isObject)
  const ids = new Set(list.map((task) => task.id))
  return list.every((task) => listOf(task.dependencies).every((dep) => !ids.has(dep)))
}

/**
 * 任务视图的布局：`grid` 或 `dag`。
 *
 * @param {unknown} tasks
 * @param {object} [options]
 * @returns {{ layout: 'grid' | 'dag', className: string, columns: number, cells: object[] }}
 */
export function taskLayout(tasks, options = {}) {
  const list = listOf(tasks).filter(isObject)
  const grid = usesParallelTaskGrid(list)
  const cells = list.map((task) => {
    const row = botTaskRow(task, options)
    return {
      ...row,
      // 网格按"列号"占位；DAG 用服务端给的 `depth`（客户端不重算）。
      depth: grid ? 0 : (intOf(task.depth) ?? 0),
    }
  })
  return {
    layout: grid ? 'grid' : 'dag',
    className: grid ? 'at-taskgrid' : 'at-taskdag',
    // 网格铺满宽度（列数由 CSS 的 auto-fill 决定，这里只给一个建议值；DAG 的列数 = 最大深度 + 1）。
    columns: grid ? Math.max(1, cells.length) : Math.max(1, ...cells.map((cell) => cell.depth + 1)),
    cells,
  }
}

/* ==========================================================================
 * 并发上限配置（T5.2 / 设计 §5A.6）
 * ========================================================================== */

/**
 * 从快照读并发上限的区间。
 *
 * **服务端给就用服务端的**（设计 §5.3：`limits.maxConcurrentPerBot`），读不到才回落
 * {@link FALLBACK_LIMITS}，并在 `source` 里如实说用的是哪一份。
 *
 * @param {unknown} limits - 快照的 `limits`。
 * @returns {{ default: number, min: number, max: number, source: 'snapshot' | 'fallback' }}
 */
export function resolveConcurrentLimits(limits) {
  const raw = isObject(limits) && isObject(limits.maxConcurrentPerBot) ? limits.maxConcurrentPerBot : null
  const min = raw === null ? null : intOf(raw.min)
  const max = raw === null ? null : intOf(raw.max)
  const fallbackDefault = raw === null ? null : intOf(raw.default)
  if (min === null || max === null || fallbackDefault === null || min > max) {
    return { ...FALLBACK_LIMITS, source: 'fallback' }
  }
  return { default: fallbackDefault, min, max, source: 'snapshot' }
}

/**
 * 并发上限输入框的校验。
 *
 * **超范围：标红 + 说明实际值与范围，绝不静默夹紧**（设计 §5A.6）。夹紧（把 99 悄悄改成 16）
 * 会让用户以为"我设成 99 了、它生效了"；标红 + 说清边界，才是如实 —— 所以这里返回的
 * `value` 永远是**用户填的那个**（原样的字符串），一个字符都不改。
 *
 * @param {string | number} input - 输入框里的原始值。
 * @param {{ min: number, max: number, default: number, source?: string }} limits - {@link resolveConcurrentLimits} 的结果。
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @returns {{ value: string, parsed: number | null, ok: boolean, bad: boolean, fieldClass: string, hint: string, limits: object }}
 */
export function concurrentLimitField(input, limits, options = {}) {
  const t = makeT(options.locale, options.tables)
  // 传进来的既可能是 `resolveConcurrentLimits()` 的结果（正常路径），也可能是一份裸的
  // `{ min, max, default }`。两者都认，认不出的字段回落到兜底区间 —— 但**绝不**去改 `input`。
  const bounds = isObject(limits) && intOf(limits.min) !== null && intOf(limits.max) !== null
    ? { default: intOf(limits.default) ?? FALLBACK_LIMITS.default, min: limits.min, max: limits.max, source: strOf(limits.source) || 'fallback' }
    : { ...FALLBACK_LIMITS, source: 'fallback' }
  // **原样**保留用户输入：`99`、`4.5`、`abc`、`''` 都不改写成别的值。
  const value = input === undefined || input === null ? '' : String(input)
  const trimmed = value.trim()
  const parsed = trimmed === '' ? null : Number(trimmed)
  const valid = parsed !== null && Number.isInteger(parsed) && parsed >= bounds.min && parsed <= bounds.max
  return {
    value,
    parsed: parsed !== null && Number.isFinite(parsed) ? parsed : null,
    ok: valid,
    bad: !valid,
    fieldClass: valid ? 'at-field' : 'at-field at-field--bad',
    hint: valid
      ? t('bots.limit.hint', { min: bounds.min, max: bounds.max })
      : t('bots.limit.bad', { min: bounds.min, max: bounds.max, value: trimmed === '' ? t('bots.limit.empty') : trimmed }),
    limits: bounds,
  }
}

/* ==========================================================================
 * @ 补全（T5.4 / 设计 §5A.5）
 * ========================================================================== */

/**
 * 输入框里"正在打的那个 @"：取最后一个 `@` 到光标之间那段（含 `@`）。
 *
 * 什么都不做（没有 `@` / `@` 后面已经有空白 / `@` 在行首之外的地方）时返回 `null`。
 *
 * @param {unknown} text - 输入框全文。
 * @param {number} [caret] - 光标位置（缺省 = 末尾）。
 * @returns {{ at: number, fragment: string } | null}
 */
export function mentionQueryOf(text, caret) {
  const full = typeof text === 'string' ? text : ''
  const at = full.lastIndexOf('@', (intOf(caret) ?? full.length) - 1)
  if (at < 0) return null
  const tail = full.slice(at + 1, caret ?? undefined)
  // `@` 之后出现空白 = 这个 @ 已经打完了，不再补全。
  if (/\s/u.test(tail)) return null
  return { at, fragment: tail }
}

/**
 * @ 补全的候选列表。
 *
 * 每个候选都带**并发读数**（`2/4`）—— 你点名前就知道它忙不忙（设计 §5A.5）。底部那行提示
 * 是固定的：「不 @ 任何人时，由默认 Bot 回话」。
 *
 * @param {object} input
 * @param {unknown} [input.bots]
 * @param {string} [input.text] - 输入框全文。
 * @param {number} [input.caret]
 * @param {string} [input.locale]
 * @param {object} [input.tables]
 * @returns {{ open: boolean, fragment: string, at: number, items: object[], hint: string }}
 */
export function mentionPopup(input = {}) {
  const t = makeT(input.locale, input.tables)
  const hint = t('bots.mention.hint')
  const query = mentionQueryOf(input.text, input.caret)
  if (query === null) return { open: false, fragment: '', at: -1, items: [], hint }
  const needle = query.fragment.toLowerCase()
  const items = listOf(input.bots).filter(isObject)
    .filter((bot) => strOf(bot.name).toLowerCase().startsWith(needle))
    .map((bot) => {
      const row = botNavRow(bot, { locale: input.locale, tables: input.tables })
      return {
        kind: 'mention',
        id: row.id,
        name: row.name,
        role: row.role,
        isDefault: row.isDefault,
        face: face(bot, 'xs'),
        // 默认 Bot 显示"默认"，其余显示并发读数 —— 一行里只放最有用的那一个徽标。
        badge: row.isDefault ? t('bots.default') : row.readoutText,
        readout: row.readout,
        insert: `${row.name} `,
      }
    })
  return { open: items.length > 0, fragment: query.fragment, at: query.at, items, hint }
}
