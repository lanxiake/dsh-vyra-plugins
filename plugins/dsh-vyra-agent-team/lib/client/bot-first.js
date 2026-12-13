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
 * 同一条任务的两次 `dispatch` 事件在这个时间窗内算**同一件事**（见 {@link chatMessages}）。
 *
 * `group.js` 与 `scheduler.js` 会为同一次派活各写一条：前者在排队时、后者在投递成功时。
 * 两条都在账本里（一条证明任务建出来了，一条证明信投出去了），界面上却只能画一行。
 * 一次投递在秒级完成，30 秒足够宽；真正的重派（`attempt` 变了）会晚得多，不该被吞。
 */
export const DISPATCH_DEDUPE_MS = 30_000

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
  // 设置抽屉（原型 §4）
  'bots.editor.titleNew', 'bots.editor.titleEdit', 'bots.editor.name', 'bots.editor.namePlaceholder',
  'bots.editor.role', 'bots.editor.rolePlaceholder', 'bots.editor.persona', 'bots.editor.limit',
  'bots.editor.face', 'bots.editor.faceHint', 'bots.editor.newHint', 'bots.editor.errName',
  'bots.editor.errNameLong', 'bots.editor.errLimit', 'bots.editor.empty', 'bots.editor.cancel',
  'bots.editor.create', 'bots.editor.save', 'bots.editor.saving', 'bots.editor.close',
  'bots.face.initial', 'bots.face.image', 'bots.face.frames', 'bots.face.soon',
  'bots.face.planTitle', 'bots.face.planBody', 'bots.face.gotIt',
  // 侧栏视图区与页脚
  'bots.views.title', 'bots.foot.default', 'bots.foot.rule', 'bots.foot.none',
  'bots.chat.empty', 'bots.chat.placeholder',
  'bots.tasks.title', 'bots.tasks.empty', 'bots.task.session', 'bots.task.noSession', 'bots.task.blockedBy',
  'bots.task.failedReason', 'bots.task.failedReasonCode',
  'bots.activity.working', 'bots.activity.runningN', 'bots.activity.queued', 'bots.activity.elapsed', 'bots.activity.waiting',
  'bots.activity.failed',
  'bots.home.note', 'bots.model.follow',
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
 * 造一个元素。
 *
 * ## ⚠️ 必须用宿主给的真 `React.createElement`（真机事故，2026-12-03）
 *
 * 这里以前**手搓** `{ type, props }` 就当元素返回，注释写着"React 认得这个形状"。
 * **React 不认。** 真元素带着 `$$typeof: Symbol.for('react.element')` 标记，手搓的普通对象
 * 没有，React 会把它当成"非法子节点"并在渲染时抛：
 *
 *   Error #31: object with keys {type, props}
 *   slot entry crashed in 'sidebar.panellist'
 *
 * 后果是整个侧栏条目崩溃 —— **左侧菜单里那一行直接消失**（不是空白，是整条不见）。
 *
 * 为什么单元测试全绿：测试里的 `h` 是替身（`{ type, props, children }`），形状与手搓的
 * 一模一样，所以测试证明不了"React 真的能渲染它"。只有真机才能暴露。
 *
 * 所以现在**优先用调用方传进来的 `h`**（宿主注入的 `React.createElement`），
 * 拿不到才退回旧形状（保住测试替身与无 React 环境的可用性）。
 *
 * @param {string} type
 * @param {Record<string, unknown>} props
 * @param {Array<unknown>} [children]
 * @param {Function} [h] - 宿主的 `React.createElement`
 * @returns {unknown} 真 React 元素（有 `h` 时）或 `{ type, props }` 形状
 */
function el(type, props, children, h) {
  const rest = children === undefined ? [] : children.filter((child) => child !== null && child !== undefined)
  if (typeof h === 'function') {
    // `createElement(type, props, ...children)`：展开传，React 会自己处理数组 children 的 key。
    return h(type, props, ...rest)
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
 * @param {Function} [h] - 宿主的 `React.createElement`。**真机必须传**，否则返回的是形状像
 *   元素、但没有 `$$typeof` 标记的普通对象，React 渲染时会抛 Error #31 并让整条侧栏消失。
 * @returns {unknown} 真 React 元素（传了 `h`）或 `{ type, props }` 形状（没传，仅供测试替身）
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
    children.push(el('span', { className: 'at-face-initial' }, [name.slice(0, 1).toUpperCase()], h))
  }

  const props = {
    className: className.join(' '),
    style,
    role: 'img',
    'aria-label': name,
    title: name,
  }
  if (kind === 'frames') props['data-state'] = look
  return el('span', props, children, h)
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
  /**
   * ★ 两个名字都认（用户 2026-12-05）。
   *
   * 快照的正式字段是 `activeTasks` / `queuedTasks`（设计 §5.3）；`busyCount` / `queuedCount`
   * 是服务端在 M0 之前一直产出的另外两个名字。两个都要认，否则：
   * - 只认 `activeTasks` → 旧快照（或还没升级的宿主）退回前端自己数；
   * - 只认 `busyCount` → 新快照的正式字段没人读，等于白加。
   *
   * 顺序固定：正式字段优先，旧名字兜底。
   */
  const derivedRunning = firstInt(entry.activeTasks, entry.busyCount)
  const derivedQueued = firstInt(entry.queuedTasks, entry.queuedCount)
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

/** 依次取第一个是整数的值；都不是整数时 `null`（不把 `undefined` 当 0）。 */
function firstInt(...values) {
  for (const value of values) {
    const parsed = intOf(value)
    if (parsed !== null) return parsed
  }
  return null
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
    // 会话列表里要当"头像"用（用户 2026-12-05），所以尺寸可配；侧栏底栏仍用 `sm`。
    face: face(entry, FACE_SIZES.includes(options.faceSize) ? options.faceSize : 'sm', undefined, options.h),
    readout,
    // 侧栏显示的读数：`2/4 在跑`（与服务端 `activeTasks` / `maxConcurrentTasks` 同一口径）。
    readoutText: t('bots.readout', { n: readout.running, m: readout.limit }),
    full: readout.full,
    fullText: readout.full ? t('bots.full') : '',
    queuedText: readout.queued > 0 ? t('bots.queued', { n: readout.queued }) : '',
    summary,
    imBound: entry.im !== null && isObject(entry.im),
    /**
     * 状态点（原型侧栏第二行开头那一个）：`working` / `queued` / `error` / `idle`。
     *
     * 原型里它是**唯一**区分"这个 Bot 到底在不在干活"的视觉线索 —— 只写 `0/4 在跑` 时，
     * 空闲和在跑在灰底上一模一样。判据与 `face()` 的状态环同源（{@link faceStateOf}），
     * 所以侧栏的点和头卡的形象环永远说同一件事。
     */
    state: readout.state,
  }
}

/**
 * 视图入口。**「任务」已合并进「概览」**（2026-12-03 用户要求）：
 * 两页内容大部分重复，概览现在一屏列出所有 Bot 的卡片、每张卡里带自己的任务。
 *
 * 「Bot 管理」是 2026-12-03 新增：创建 / 编辑 / 预览 / 删除是另一类动作，
 * 混在概览的任务看板里会让"看状态"与"改配置"互相挡路。
 */
// P1 / §10.2：关系图是一个独立视图（与概览并列，不是它的一个展开面板）。
export const VIEW_IDS = Object.freeze(['home', 'bots', 'graph', 'chat', 'settings', 'diag', 'archive'])

/**
 * 视图入口（侧栏下半段）。
 * @param {string} selected - 当前视图。
 * @param {object} [options]
 * @returns {Array<{ id: string, label: string, icon: string, selected: boolean }>}
 */
export function viewEntries(selected, options = {}) {
  const t = makeT(options.locale, options.tables)
  // 图标由 `icons.js` 给（内联 SVG，不用 emoji —— 理由见那个模块的注释）。
  // 调用方选了哪个图标族不改变这里的形状：仍然返回一个可渲染的节点。
  const icons = VIEW_ICONS
  return VIEW_IDS.map((id) => {
    const draw = icons[id]
    return {
      kind: 'view',
      id,
      // 没有 `h`（纯函数测试）时给 `null`：渲染层据此跳过图标，而不是塞一个字符串。
      icon: typeof options.h === 'function' && typeof draw === 'function' ? draw(options.h) : null,
      label: t(`bots.view.${id}`),
      selected: id === selected,
    }
  })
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

/** 状态 → 徽标色调（`at-badge--*` 的取值）。导出给 `overview.js` 的收起态汇总用。 */
export const TASK_TONE = Object.freeze({
  running: 'working',
  /* 与 TASK_LABEL 同序，insert-cancelable-states */  claimed: 'claimed',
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
 * 能"停止"的状态：**还在等、还在跑、被依赖卡住**这三种停下都有意义。
 *
 * 已完成 / 已失败 / 已取消的再停一次没有意义，服务端也会回 `not-cancellable`，
 * 所以按钮只在这三种状态下出现（判据只在这里写一次，渲染层读结果）。
 */
export const CANCELABLE_STATES = Object.freeze(['running', 'claimed', 'open', 'blocked'])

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
  // 只有"还在跑或还没跑完"的任务能停：已完成/已失败/已取消的状态再停一次没有意义，
  // 服务端也会回 not-cancellable。这里给出**唯一**判据，渲染层只读这个布尔。
  const cancellable = CANCELABLE_STATES.includes(key)
  return {
    kind: 'task',
    id: strOf(entry.id),
    subject: strOf(entry.subject),
    state,
    label: t(`task.${key}`),
    tone: TASK_TONE[key] ?? 'unknown',
    classes: [`at-badge at-badge--${TASK_TONE[key] ?? 'unknown'}`],
    sessionId,
    // 会话一句话：有 id 就报 **短 id**；排队中的那条**必须**说"尚未分配会话"。
    //
    // ★ 为什么是短 id（P2 / M5）：任务会话 id 是
    //   `agent-team-task-k_xxxxxxxx-1a2b3c4d`，四十多个字符，塞进任务行会把整行撑爆、
    //   挤掉标题。用户要的是"看得出这个任务在哪条会话里"，不是读完整的 id ——
    //   所以取末尾那段（区分度足够），完整 id 仍在 `sessionId` 字段里，工具与排查照常能用。
    sessionText: strOf(entry.kind) === 'chat'
      ? t('bots.task.chatReason')
      : (sessionId !== null ? t('bots.task.session', { id: shortSessionId(sessionId) }) : t('bots.task.noSession')),
    hasSession: sessionId !== null,
    waiting,
    pendingSession: !waiting && sessionId === null,
    dependencies,
    // ★ 来源：`chat` = 用户在群里说的一句话，不是派活。
    //   原型 §taskRow 靠它显示「主对话」徽标与「主对话（不 @ 时进来）」。
    isChat: strOf(entry.kind) === 'chat',
    chatBadgeText: strOf(entry.kind) === 'chat' ? t('bots.task.chatBadge') : '',

    cancellable,
    blockedByText: dependencies.length > 0 ? t('bots.task.blockedBy', { ids: dependencies.join('、') }) : '',
    /**
     * 失败原因（用户 2026-12-04：进行中的任务失败了要**报错**）。
     *
     * 任务因模型报错被自动收尾时，`failure.message` 是宿主的原话（例如
     * `agent "…" has no provider/model`）。面板把它显示出来，用户才知道"为什么它没回话"，
     * 而不是只看到一个红标签。其它路径写的 `failure` 没有 `message` 时退回原因码。
     */
    failureText: failureTextOf(entry, t),
  }
}

/**
 * 会话 id 的**短写**：只给能区分的那一小段。
 *
 * | 完整 id | 短写 |
 * |---|---|
 * | `agent-team-task-k_1a2b3c4d-9f8e7d6c` | `k_1a2b3c4d` |
 * | `agent-team-t_f1db549e-a_f37a89c1-mx8qadrn-2d7e3d401250` | `…d401250` |
 *
 * 判据是"能认出是哪条"，不是"能还原"。完整 id 仍在 `sessionId` 上，任何需要精确匹配的
 * 地方（工具、日志、对账）都用完整值 —— 这里只服务于界面。
 *
 * @param {unknown} sessionId
 * @returns {string}
 */
export function shortSessionId(sessionId) {
  const id = strOf(sessionId)
  if (id === '') return ''
  // 任务会话：`agent-team-task-<任务号>-<哈希>` —— 任务号本身就足够区分。
  const task = /^agent-team-task-(k_[0-9a-f]{8})/u.exec(id)
  if (task !== null) return task[1]
  /**
   * 本插件起的会话 id 长这样：`agent-team-t_<团队>-a_<成员>-<时间>-<哈希>`。
   * 只对**这种**做截短；其它（用户/宿主起的、测试夹具里的 `sess-1`）**原样返回** ——
   * 截一个短 id 只会弄丢信息（`sess-1` 被截成 `sess` 就是用例抓到的）。
   */
  if (!id.startsWith('agent-team-')) return id
  const parts = id.split('-')
  // 取倒数第二段（时间是可读的那一段），它比末尾的随机哈希更好认。
  const tail = parts.length > 2 ? parts[parts.length - 2] : ''
  return tail === '' ? id : `…${tail}`
}

/**
 * 一条日志行的时间：本地 `HH:MM:SS.mmm`（用户 2026-12-04：诊断页要能确认"问题出在什么时候"）。
 *
 * 只给时分秒 + 毫秒：诊断页按时间倒序看最近几百行，日期通常同一天；真跨天时日志文件里
 * 仍有完整 ISO 时间。给不出时间就返回 `—`，不显示 `NaN`。
 *
 * @param {unknown} ts
 * @returns {string}
 */
export function formatLogTime(ts) {
  const value = typeof ts === 'number' && Number.isFinite(ts) ? ts : null
  if (value === null) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n, width = 2) => String(n).padStart(width, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/** 「还在处理」的任务状态：这些状态下的 `chat` 任务就是"用户的话还没被答完"。 */
const ACTIVITY_STATES = new Set(['pending', 'claimed', 'in_progress'])

/**
 * 这一个 Bot 的"正在处理"状态（用户 2026-12-04：像 DSH 的子 Agent 对话一样，在消息里
 * 展示 Agent 处理状态）。
 *
 * @param {unknown} bot - 快照里的一个 Bot。
 * @param {object} input
 * @param {number} [input.now] - 当前时间（用于"已处理 N 秒"；调用方给，便于测试）。
 * @param {string} [input.locale]
 * @param {object} [input.tables]
 * @returns {object | null} 没有正在处理的活就是 `null`（渲染层不画空状态条）。
 */
export function botActivity(bot, input = {}) {
  if (!isObject(bot)) return null
  const t = makeT(input.locale, input.tables)
  const now = typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now()
  // ★ 快照把「日常对话」与「任务」分开了（2026-12-04）：对话在 `bot.conversations`。
  //   老快照没有这个字段时退回 `bot.tasks` 里筛 `kind: 'chat'`（向后兼容）。
  const pool = Array.isArray(bot.conversations)
    ? listOf(bot.conversations).filter(isObject)
    : listOf(bot.tasks).filter(isObject).filter((task) => strOf(task.kind) === 'chat')
  const chats = pool
  if (chats.length === 0) return null
  // 最近的一条主对话决定"现在是什么状态"：用户看的是"我最后那句话怎么样了"。
  const latest = chats.reduce((best, task) => {
    const at = intOf(task.createdAt)
    const bestAt = intOf(best.createdAt)
    if (at === null) return best
    if (bestAt === null) return task
    return at >= bestAt ? task : best
  }, chats[0])
  const status = strOf(latest.status)
  const startedAt = intOf(latest.createdAt)
  const elapsed = startedAt === null ? null : Math.max(0, Math.round((now - startedAt) / 1000))
  const faceEl = face(bot, 'xs', undefined, input.h)

  // ★ 失败也要说出来（用户 2026-12-04：对话里已经报错了，还显示"正在处理"）。
  //   最近那条主对话是 `failed` → 状态条换成红色的一句原因，而不是继续转圈。
  if (status === 'failed') {
    // `cancelled` 不是失败：用户自己停的，不该标红。
    const reason = failureTextOf(latest, t)
    return {
      id: strOf(bot.id),
      name: strOf(bot.name),
      state: 'error',
      running: false,
      count: chats.filter((task) => ACTIVITY_STATES.has(strOf(task.status))).length,
      startedAt,
      elapsed,
      text: t('bots.activity.failed', { name: strOf(bot.name) }),
      detail: reason,
      face: faceEl,
    }
  }

  const open = chats.filter((task) => ACTIVITY_STATES.has(strOf(task.status)))
  if (open.length === 0) return null
  // 最早的那条开放任务决定"从什么时候开始等"。
  const since = open.reduce((earliest, task) => {
    const at = intOf(task.createdAt)
    if (at === null) return earliest
    return earliest === null || at < earliest ? at : earliest
  }, null)
  const waited = since === null ? null : Math.max(0, Math.round((now - since) / 1000))
  const running = open.some((task) => strOf(task.status) === 'in_progress' || strOf(task.status) === 'claimed')
  /**
   * ★ 并发的那个 Bot 要说"正在处理 3 条"，不是"正在处理…"（P2 / M5）。
   *
   * 一个 Bot 只能跑一条时，"正在处理"是一个事实；能跑多条时它是**不够的**——用户要判断
   * "它还接不接得下"，得知道手上有几条。这里用 `count`（开放的对话条数）。
   *
   * 只有一条时仍用原来的文案：加个 "1 条" 是噪音。
   */
  const runningText = running
    ? (open.length > 1
      ? t('bots.activity.runningN', { name: strOf(bot.name), n: open.length })
      : t('bots.activity.working', { name: strOf(bot.name) }))
    : t('bots.activity.queued', { name: strOf(bot.name) })
  return {
    id: strOf(bot.id),
    name: strOf(bot.name),
    state: running ? 'running' : 'queued',
    running,
    count: open.length,
    startedAt: since,
    elapsed: waited,
    text: runningText,
    detail: waited === null
      ? ''
      : (running ? t('bots.activity.elapsed', { s: waited }) : t('bots.activity.waiting', { s: waited })),
    face: faceEl,
  }
}

/**
 * 一条任务的失败说明（没有失败就是空串）。
 * @param {object} task
 * @param {(key: string, params?: object) => string} t
 * @returns {string}
 */
function failureTextOf(task, t) {
  const failure = isObject(task?.failure) ? task.failure : null
  if (failure === null) return ''
  const message = strOf(failure.message).trim()
  if (message !== '') return message
  const code = strOf(failure.code).trim()
  return code === '' ? t('bots.task.failedReason') : t('bots.task.failedReasonCode', { code })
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
    face: face(entry, 'lg', undefined, options.h),
    readout,
    percent,
    readoutText: t('bots.readout', { n: readout.running, m: readout.limit }),
    queuedText: readout.queued > 0 ? t('bots.queued', { n: readout.queued }) : '',
    full: readout.full,
    meterClass: `at-meter${readout.full ? ' at-meter--full' : ''}`,
    imText: isObject(entry.im) ? t('bots.imBound', { channel: strOf(entry.im.channel) || '—' }) : t('bots.imNone'),
    // 顶栏「模型 · 并发上限 N」的模型段：服务端已经拼好 `provider/model`，
    // 客户端不再拼一次（两处拼法迟早不一致）。空串 = 跟随宿主，显示成人话。
    model: strOf(entry.model),
    modelText: strOf(entry.model) === '' ? t('bots.model.follow') : strOf(entry.model),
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
 * 聊天输入框的按键 → 一个**纯动作**，渲染层只负责执行。
 *
 * 抽成纯函数是因为键盘行为最容易在真机上悄悄坏掉（React 里 `event.key` 与
 * `event.nativeEvent` 都有值，但取值时机不同），而这里可以脱离浏览器测个透。
 *
 * 返回值 `action` 取值：
 * - `mention-prev` / `mention-next`：候选没开时返回 `null`，让 ↑↓ 老老实实待在输入框里
 * - `mention-pick`：把 `mention.items[index]` 插进文本
 * - `mention-close`：Esc，只关候选、不清输入
 * - `send`：候选没开时回车才发送（候选开着时回车是"选中"，绝不两件事一起做）
 * - `null`：不认识的键，交回浏览器
 *
 * @param {{ key: string, shiftKey?: boolean, isComposing?: boolean, keyCode?: number }} event
 * @param {{ open: boolean, items?: unknown[], active?: number }} mention
 * @returns {{ action: 'mention-prev'|'mention-next'|'mention-pick'|'mention-close'|'send', index?: number, item?: object } | null}
 */
export function chatKeyAction(event, mention) {
  const key = strOf(event?.key)
  // 输入法组字期间的回车/上下是给候选词用的，不能抢。
  if (event?.isComposing === true || intOf(event?.keyCode) === 229) return null
  const open = mention?.open === true
  const count = listOf(mention?.items).length
  const active = intOf(mention?.active) ?? 0

  if (key === 'Escape' && open) return { action: 'mention-close' }
  if (open && count > 0) {
    if (key === 'ArrowDown') return { action: 'mention-next', index: (active + 1) % count }
    if (key === 'ArrowUp') return { action: 'mention-prev', index: (active - 1 + count) % count }
    if (key === 'Enter' && event?.shiftKey !== true) {
      const item = listOf(mention.items).filter(isObject)[active]
      return item === undefined ? null : { action: 'mention-pick', index: active, item }
    }
  }
  if (key === 'Enter' && event?.shiftKey !== true) return { action: 'send' }
  return null
}

/**
 * 把一个候选插进输入框：把**这个词**替换成 `insert`，光标落在它后面。
 *
 * @param {string} text - 输入框全文。
 * @param {number} at - `@` 的位置（`mentionPopup` 给的 `at`）。
 * @param {number} caret - 当前光标（`@` 之后已打的那段就是被替换的范围）。
 * @param {string} insert - 候选的 `insert`（形如 `Lead `）。
 * @returns {{ text: string, caret: number }}
 */
export function insertMention(text, at, caret, insert) {
  const full = typeof text === 'string' ? text : ''
  const start = intOf(at) ?? -1
  const end = intOf(caret) ?? full.length
  const word = typeof insert === 'string' ? insert : ''
  if (start < 0 || start > full.length || end < start) {
    return { text: full + word, caret: full.length + word.length }
  }
  // 只替换 `@` **之后**打的那段：`@` 本身是用户打的，留着。
  const from = Math.min(start + 1, full.length)
  const stop = Math.max(from, end)
  const next = full.slice(0, from) + word + full.slice(stop)
  return { text: next, caret: from + word.length }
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
  if (query === null) return { open: false, fragment: '', at: -1, items: [], hint, active: -1 }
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
        face: face(bot, 'xs', undefined, input.h),
        // 默认 Bot 显示"默认"，其余显示并发读数 —— 一行里只放最有用的那一个徽标。
        badge: row.isDefault ? t('bots.default') : row.readoutText,
        readout: row.readout,
        // **不带 `@`**：`at` 指向那个 `@`，替换范围从它之后开始，`@` 本身要留着。
        insert: `${row.name} `,
      }
    })
  // `active` 是键盘高亮的候选序号：夹在 `[0, items.length-1]` 里，
  // 候选变短时（用户多打了一个字）不会指到已经不存在的那一行。
  const wanted = intOf(input.active) ?? 0
  const active = items.length === 0 ? -1 : Math.min(Math.max(wanted, 0), items.length - 1)
  return { open: items.length > 0, fragment: query.fragment, at: query.at, items, hint, active }
}

/* ==========================================================================
 * Bot 设置（新建 / 编辑）：表单状态与校验（原型 §4 openBotEditor）
 * ========================================================================== */

/**
 * 抽屉里那张表单的**纯函数**部分：初值、逐字段校验、提交体。
 *
 * ## 为什么表单逻辑单独抽出来
 *
 * 抽屉的渲染与 `call()` 都在 `index.js`（要 React、要数据通道）；但"名字空不空"、
 * "并发上限超没超范围"、"提交时该发哪些字段"是纯判断，可以脱离 React 测。
 * 真机已经证明过"只在替身 React 里测"不够，所以凡是能抽成纯函数的就抽出来，
 * 至少让这一半有可靠的用例。
 *
 * ## 与原型的三条一致点
 *
 * 1. **超范围标红但不夹紧**（设计 §5A.6）：`concurrentLimitField` 原样保留用户输入；
 * 2. **名字必填**，且是 `@` 的名字 —— 空名字提交会被服务端拒（`invalid`），这里先拦住；
 * 3. **形象位**现在只有 `initial` 可用；`image` / `frames` 是给数字人/宠物留的位置，
 *    选了它们**不阻止保存**（数据里存得下），只是界面提示"即将支持"。
 *
 * @param {object | null} bot - 被编辑的 Bot；`null` 表示新建。
 * @param {object} limits - `resolveConcurrentLimits()` 的结果。
 * @param {object} [options]
 * @returns {{ isNew: boolean, name: string, role: string, persona: string, limitInput: string, faceKind: string }}
 */
export function botEditorDraft(bot, limits, options = {}) {
  void options
  const entry = isObject(bot) ? bot : null
  const bounds = isObject(limits) && intOf(limits.min) !== null
    ? limits
    : { ...FALLBACK_LIMITS, source: 'fallback' }
  const configured = entry !== null && Number.isInteger(entry.maxConcurrentTasks) ? entry.maxConcurrentTasks : null
  return {
    isNew: entry === null,
    name: entry === null ? '' : strOf(entry.name),
    role: entry === null ? '' : strOf(entry.role),
    persona: entry === null ? '' : strOf(entry.persona),
    instructions: entry === null ? '' : strOf(entry.instructions),
    // 空串 = 跟随宿主（Bot 记录里 `model: null`）。服务端快照已经把 `{provider, model}`
    // 拼成 `provider/model`，这里不再拆。
    model: entry === null ? '' : strOf(entry.model),
    limitInput: String(configured !== null && configured >= 1 ? configured : bounds.default),
    faceKind: entry !== null && isObject(entry.face) && FACE_KINDS.includes(entry.face.kind) ? entry.face.kind : 'initial',
    /**
     * 能力 / 技能 / 屏蔽工具（用户 2026-12-05：不给 Bot 配这些，它和别的 Bot 没区别）。
     *
     * 前两个是**数组**（能力是勾选项、技能是名字），第三个是逗号分隔的输入框 —— 见
     * `botEditorBody` 里怎么发。快照里 `bot.capabilities` / `bot.skills` 已经由服务端给全，
     * 这里只是形状归一（缺失就是空数组，不是 undefined，免得 UI 里到处判空）。
     */
    capabilities: entry !== null && Array.isArray(entry.capabilities) ? [...entry.capabilities] : [],
    skills: entry !== null && Array.isArray(entry.skills) ? [...entry.skills] : [],
    /**
     * ★ 屏蔽的工具名 —— **数组**，不是逗号文本（2026-12-08）。
     *
     * 以前这里是 `denyToolsText`（一个逗号分隔的输入框），用户得**手打工具名**。打错了
     * 不报错：名册照样保存，到了那一轮模型才发现没这个工具。
     *
     * 现在编辑器从 `catalog.tools` / `catalog.mcpServers` 里勾选，这里是勾选结果的集合。
     * `denyToolsText` 仍然保留（输入框没了，但有的老调用方/用例在用它）—— 见
     * `botEditorBody` 里"两者择一"的那段。
     */
    deniedTools: entry !== null && Array.isArray(entry.denyTools) ? [...entry.denyTools] : [],
    denyToolsText: entry !== null && Array.isArray(entry.denyTools) ? entry.denyTools.join(', ') : '',
  }
}

/**
 * 校验一份草稿，返回**逐字段**的问题（空对象 = 可以提交）。
 *
 * 每个键都对应表单里的一个字段，这样渲染层能把红框打在对的那个框上，而不是笼统报一句
 * "表单有问题"。
 *
 * @param {{ name: string, limitInput: string }} draft
 * @param {object} limits
 * @param {object} [options]
 * @returns {Record<string, string>} `{ name?: string, limit?: string }`
 */
export function botEditorErrors(draft, limits, options = {}) {
  const t = makeT(options.locale, options.tables)
  const errors = {}
  const name = strOf(draft?.name)
  if (name.trim() === '') errors.name = t('bots.editor.errName')
  if (new String(name).length > 40) errors.name = t('bots.editor.errNameLong')

  const field = concurrentLimitField(draft?.limitInput, limits, options)
  // `concurrentLimitField` 已经把"范围 + 实际值"写进 `hint` 了，直接用它 ——
  // 自己再拼一句会让两处文案分叉（真机已经踩过：我假设有 `field.min`，实际是 `field.limits.min`）。
  if (field.bad === true) errors.limit = field.hint
  return errors
}

/**
 * 草稿 → `create-bot` / `save-bot` 的请求体。
 *
 * **只发服务端认的字段**：多发的键会被 `assertBotShape` 之外的逻辑忽略，但少发一个
 * （比如漏了 `maxConcurrentTasks`）就会让"改并发上限"静默不生效。
 *
 * @param {{ isNew: boolean, name: string, role: string, persona: string, limitInput: string }} draft
 * @param {object} limits
 * @param {{ botId?: string }} [extra]
 * @returns {object}
 */
export function botEditorBody(draft, limits, extra = {}) {
  const field = concurrentLimitField(draft?.limitInput, limits)
  const body = {
    name: strOf(draft?.name).trim(),
    role: strOf(draft?.role).trim(),
    persona: strOf(draft?.persona),
    instructions: strOf(draft?.instructions),
    // `''` → `null`：空串在记录里就是 null，服务端按「跟随宿主」处理。
    // 显式发这个字段，用户才能把"单独指定过模型"的 Bot 改回跟随。
    model: strOf(draft?.model).trim() === '' ? null : strOf(draft?.model).trim(),
    maxConcurrentTasks: Number.isInteger(field.parsed) ? field.parsed : (isObject(limits) ? limits.default : FALLBACK_LIMITS.default),
  }
  /**
   * ★ 能力 / 技能 / 屏蔽工具要**显式发**（用户 2026-12-05）。
   *
   * 以前这几个字段根本不在请求体里 —— 面板上"建 Bot"只能填名字 / 角色 / 人设，于是所有
   * Bot 的能力都是空数组，跑起来当然"和其他 Bot 没区别"。
   *
   * 三个都**无条件发**（哪怕是空数组）：用户把能力全部取消勾选，就是要清空它，
   * 不发等于"保持原样"，界面上看起来没生效。
   */
  body.capabilities = Array.isArray(draft?.capabilities) ? [...draft.capabilities] : []
  body.skills = Array.isArray(draft?.skills) ? [...draft.skills] : []
  /**
   * 屏蔽清单：**优先**用结构化的 `deniedTools`（勾选器写入），否则回落到逗号文本。
   *
   * 两条路并存是为了不破坏老的调用方与用例（它们直接喂 `denyToolsText`）。新界面只写
   * `deniedTools`，所以真实使用中走的是第一条。
   */
  body.denyTools = Array.isArray(draft?.deniedTools)
    ? [...draft.deniedTools]
    : strOf(draft?.denyToolsText)
      .split(/[,，]/u)
      .map((item) => item.trim())
      .filter((item) => item !== '')
  if (draft?.isNew !== true && strOf(extra.botId) !== '') body.botId = extra.botId
  return body
}

/**
 * 形象位可选项（原型里那三个卡片）。
 *
 * `ready: false` 的两项**不是禁用**：点了会弹一段"形象位已经留好"的说明，
 * 并把选择留在 `initial`。禁用按钮会让人以为"这个功能不存在"，而实际上接口都留好了。
 *
 * @param {object} [options]
 * @returns {Array<{ kind: string, label: string, icon: string, ready: boolean }>}
 */
export function faceOptions(options = {}) {
  const t = makeT(options.locale, options.tables)
  // 图标同 `viewEntries`：内联 SVG，没有 `h` 时给 `null`（渲染层跳过）。
  const draw = (kind) => (typeof options.h === 'function' && typeof FACE_ICONS[kind] === 'function'
    ? FACE_ICONS[kind](options.h)
    : null)
  return [
    { kind: 'initial', label: t('bots.face.initial'), icon: draw('initial'), ready: true },
    { kind: 'image', label: t('bots.face.image'), icon: draw('image'), ready: false },
    { kind: 'frames', label: t('bots.face.frames'), icon: draw('frames'), ready: false },
  ]
}

/* ==========================================================================
 * 群聊视图 / 任务视图：把快照与事件转成可渲染的行（原型 §5 / §6）
 * ========================================================================== */

/**
 * 群聊消息行。输入是事件账本的尾部（`tailEvents` 的产物），输出是气泡行。
 *
 * ## 只认三种事件
 *
 * | 事件 `kind` | 显示成 |
 * |---|---|
 * | `group` | 发言人说的话 |
 * | `dispatch` | 系统行：「X 把活派给了 Y」 |
 * | `pass` | 不显示（`[PASS]` 是"我没什么要说"，不是一条消息） |
 *
 * 其余事件（`task-update`、`settle`…）都不进群聊 —— 群聊是**人看的地方**，
 * 内部状态噪声放进去会把它变成日志流。
 *
 * @param {unknown[]} events - 事件数组（正序）。
 * @param {{ bots?: unknown[] }} [options] - 用来把 `by` 的 id 换成名字与形象。
 * @returns {Array<{ id: string, kind: 'say' | 'system', who: string, text: string, at: number | null, face: unknown }>}
 */
export function chatMessages(events, options = {}) {
  const bots = listOf(options.bots).filter(isObject)
  /**
   * 账本里的 id → 界面上的 Bot。
   *
   * ⚠️ 两套命名同时存在：名册成员是 `a_xxx`，Bot 文件是 `b_xxx`。群聊事件写的是
   * **名册 id**（`group.js` 的 `by` / `dispatch.to`），而快照 `bots` 给的是 **Bot id**。
   * 以前只按原字符串比，于是"Lead 说的每一句话"在私聊窗口里都找不到主人 —— 私聊永远空白。
   */
  const botOf = (id) => {
    if (strOf(id) === '') return undefined
    const direct = bots.find((item) => item?.id === id || item?.botId === id)
    if (direct !== undefined) return direct
    const alias = strOf(id).startsWith('a_') ? `b_${strOf(id).slice(2)}` : `a_${strOf(id)}`
    return bots.find((item) => item?.id === alias || item?.botId === alias)
  }
  /** 任意一侧的 id → 界面统一使用的 Bot id（认不出就原样返回）。 */
  const ownerId = (id) => {
    const bot = botOf(id)
    return bot !== undefined ? strOf(bot.id) : strOf(id)
  }
  const nameOf = (id) => {
    const bot = botOf(id)
    return bot !== undefined && strOf(bot.name) !== '' ? bot.name : (strOf(id) === '' ? '?' : strOf(id))
  }
  // 用户本人发的话：`by` 为 `user`（服务端账本的约定）。
  // 微信群的心智模型就是「自己说的在右边」，所以这里必须能分辨。
  const SELF_IDS = new Set(['user', 'me', 'self'])
  // 正文里 @ 了谁（按名字反查 botId）。私聊窗口靠它判断"这句话是不是给我的"。
  const mentionedIds = (text) => {
    const hits = []
    for (const bot of bots) {
      const name = strOf(bot.name)
      if (name !== '' && text.includes('@' + name)) hits.push(strOf(bot.id))
    }
    return hits
  }
  const out = []
  for (const event of listOf(events)) {
    if (!isObject(event)) continue
    const kind = strOf(event.kind)
    const at = intOf(event.at) ?? intOf(event.ts)
    // ★ 用户自己说的话（账本 `kind: 'user'`，`by: 'user'`）必须出现在群里。
    //
    //   以前只认 `group` / `dispatch`，于是用户发出的每一句都不见了 —— 他打了一句"你好"，
    //   界面上只有一条"X → Y"的系统行，看起来像消息被吞了。这是"发了没反应"最直接的成因之一。
    if (kind === 'user') {
      const text = strOf(event.text)
      if (text.trim() === '') continue
      const toId = mentionedIds(text)[0] ?? null
      out.push({
        id: `u-${at ?? out.length}`,
        kind: 'say',
        who: 'user',
        own: true,
        whoId: null,
        toId,
        text,
        at,
        face: null,
      })
    } else if (kind === 'group') {
      const text = strOf(event.text)
      // 只有空白的正文也算空：气泡里显示一行空格等于一条看不见的消息。
      if (text.trim() === '') continue
      out.push({
        id: `${strOf(event.by)}-${at ?? out.length}`,
        kind: 'say',
        who: nameOf(event.by),
        // 自己说的 → 右侧气泡；别人说的 → 左边带头像。
        own: SELF_IDS.has(strOf(event.by)),
        // ★ 归属：谁说的 + 这条给了谁。私聊窗口只看这两项。
        whoId: SELF_IDS.has(strOf(event.by)) ? null : ownerId(event.by),
        toId: SELF_IDS.has(strOf(event.by)) ? mentionedIds(text)[0] ?? null : null,
        text,
        at,
        face: SELF_IDS.has(strOf(event.by))
          ? null
          : face({ id: ownerId(event.by), name: nameOf(event.by) }, 'xs', undefined, options.h),
      })
    } else if (kind === 'dispatch') {
      /**
       * ★ 日常对话不画「已交给 X」系统行（用户 2026-12-04）。
       *
       * 用户那句话本身已经是一个气泡；紧跟着一行"已交给 Lead"只是把一个**内部状态**
       * （"这条 work 建出来了/投进去了"）画进了聊天。用户的日常对话用的是同一个会话，
       * 和 DSH 里直接说话一样 —— 不该每句话后面都跟一条系统日志。
       *
       * **只对主对话成立**：`kind: 'chat'` 是用户在群里直说的那一句。Lead 把活派给成员
       * （`kind: 'task'`）时仍要留一行 —— 那是用户唯一能看见"这件事交给了谁"的地方。
       *
       * 判断依据：主对话的 `dispatch` 永远 `from: 'user'`（`group.js` 写），或 `from`
       * 为空（`scheduler.js` 在投递成功时补的那一条，`ticket.fromAgentId === null`）。
       * Agent 之间的派活两个字段都不为空。
       */
      const fromAgent = strOf(event.from)
      if (SELF_IDS.has(fromAgent) || fromAgent === '') continue
      const taskKey = strOf(event.task)
      const at0 = at ?? out.length
      const previous = taskKey === ''
        ? undefined
        : findLastDispatch(out, taskKey, at0)
      const line = {
        id: `d-${taskKey}-${at0}`,
        kind: 'system',
        who: '',
        // ★ 归属：这条派活的目标是谁。私聊窗口只显示发给自己的那些。
        toId: strOf(event.to) === '' ? null : ownerId(event.to),
        text: strOf(event.text) !== '' ? strOf(event.text) : `${nameOf(event.from)} → ${nameOf(event.to)}`,
        // ★ 任务目标也带上归一化后的 id：`messageVisibleIn` 的 system 分支会看它。
        taskTo: strOf(event.to) === '' ? null : ownerId(event.to),
        taskId: taskKey === '' ? null : taskKey,
        at,
        face: null,
      }
      if (previous !== undefined) {
        // 后到的这一条是同一件事的"更新"：就地替换，不追加。
        out[out.indexOf(previous)] = line
        continue
      }
      out.push(line)
    }
  }
  return out
}

/**
 * 往回找同一件事的上一条系统行，**只认时间窗内的**（见 {@link chatMessages} 的 dispatch 分支）。
 *
 * 手写倒序循环而不是 `Array#findLast`：客户端 bundle 要在宿主的 Electron 里跑，而那个
 * 环境不保证有 ES2023 的 `findLast`（`lib/` 里任何一处用了它，宿主旧一点就整块渲染失败）。
 *
 * @param {object[]} rows
 * @param {string} taskKey
 * @param {number} at
 * @returns {object | undefined}
 */
function findLastDispatch(rows, taskKey, at) {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    if (row.kind !== 'system' || row.taskId !== taskKey) continue
    return at - (row.at ?? 0) <= DISPATCH_DEDUPE_MS ? row : undefined
  }
  return undefined
}

/**
 * 任务视图：把**所有** Bot 的任务按 Bot 分组（原型 §6）。
 *
 * 与概览页的任务区不同：概览只看**当前选中的那个 Bot**，这里一眼看全团队 ——
 * 原型把它作为独立视图，正是因为它回答的是"整个团队现在在干什么"。
 *
 * 空组**不出现**（没有任务的 Bot 不占一行），但全部为空时返回空数组，
 * 由渲染层给一句整体空态。
 *
 * @param {unknown[]} bots - 快照的 `bots`。
 * @param {object} [options]
 * @returns {Array<{ bot: object, face: unknown, readoutText: string, tasks: Array<object> }>}
 */
export function taskGroups(bots, options = {}) {
  const t = makeT(options.locale, options.tables)
  const groups = []
  for (const bot of listOf(bots).filter(isObject)) {
    const tasks = listOf(bot.tasks).filter(isObject)
    if (tasks.length === 0) continue
    const readout = botReadout(bot)
    groups.push({
      bot,
      face: face(bot, 'xs', undefined, options.h),
      readoutText: t('bots.readout', { n: readout.running, m: readout.limit }),
      tasks,
    })
  }
  return groups
}

/* ==========================================================================
 * 主界面：左侧「团队 + 成员」、右侧「对话」（2026-12-03 重做）
 * ========================================================================== */

/**
 * 左侧那条栏要列的东西：顶部是团队名，下面第一项是**团队群聊**，再下面是每个成员。
 *
 * ## 为什么群聊与成员排在一起
 *
 * 用户的心智模型是"我可以跟这群人说话，也可以单独找某个人"—— 对应到界面就是
 * **点哪一行 = 跟谁说话**。把它做成两个不同的入口（一个页签 + 一个列表）会逼用户
 * 先理解"模式"，而这恰恰是他不知道该怎么用的原因。
 *
 * @param {object} input
 * @param {unknown} [input.bots]
 * @param {string} [input.teamName]
 * @param {string | null} [input.botId] - 当前在跟谁说话；`null` = 群聊。
 * @param {string} [input.locale]
 * @param {object} [input.tables]
 * @param {Function} [input.h]
 * @returns {{ teamName: string, rows: object[] }}
 */
export function chatSidebar(input = {}) {
  const t = makeT(input.locale, input.tables)
  const bots = listOf(input.bots).filter(isObject)
  const botId = typeof input.botId === 'string' && input.botId !== '' ? input.botId : null

  // ① 团队群聊：**每个团队一条**（用户要求：多一个团队就多一个群聊会话）。
  //    现在数据里通常只有一支，但结构按多团队留好了位置。
  const teams = listOf(input.teams).filter(isObject)
  const groupRows = (teams.length === 0
    // 拿不到团队列表时退化成一条"当前团队"，不要整块消失。
    ? [{ id: 'current', name: strOf(input.teamName) }]
    : teams
  ).map((team) => ({
    kind: 'group',
    id: 'group:' + strOf(team.id),
    teamId: strOf(team.id),
    name: strOf(team.name) === '' ? t('bots.chat.teamFallback') : team.name,
    sub: t('bots.chat.groupSub', { n: bots.length }),
    isGroup: true,
    selected: botId === null,
    face: null,
    state: 'idle',
    readoutText: '',
  }))

  // ② 私聊：每人一条（用户要求：群聊下面列各个 Bot 的私聊）。
  const dmRows = bots.map((bot) => {
    const row = botNavRow(bot, {
      locale: input.locale,
      tables: input.tables,
      selectedId: botId,
      h: input.h,
      /**
       * ★ 会话列表里的头像是**主体**（用户 2026-12-05：把 Agent 头像显示在会话前面）。
       *
       * 这里用 `md` 而不是侧栏底栏的 `sm`：在这个列表里头像就是"这个人"的唯一视觉标识，
       * `sm` 只能看清颜色、看不清是谁。具体像素由样式表的尺寸令牌决定，这里只写令牌名。
       *
       * `state` 跟着 `face()` 的推导（`working` 有状态环、`queued` 是虚线环）—— 列表里
       * 一眼能看出"谁正在干活"，不用点进去。
       */
      faceSize: 'md',
    })
    return {
      ...row,
      kind: 'bot',
      sub: row.role !== '' ? row.role : row.readoutText,
      isGroup: false,
      // 群聊行被选中时，私聊行一律不高亮（二者互斥）。
      selected: botId !== null && row.id === botId,
    }
  })

  return {
    teamName: strOf(input.teamName),
    // 顶部那句「N 个团队」。
    teamCountText: t('bots.chat.teamCount', { n: Math.max(1, teams.length) }),
    groupTitle: t('bots.chat.groupSection'),
    dmTitle: t('bots.chat.dmSection'),
    // 分段保留：渲染层要分两块画，不能混成一个列表。
    groups: groupRows,
    dms: dmRows,
    // 兼容旧调用方：拼起来的顺序仍然是"群聊在前、私下在后"。
    rows: [...groupRows, ...dmRows],
  }
}

/**
 * 这条消息该不该出现在**当前**对话里。
 *
 * - 群聊（`botId === null`）：全都要
 * - 单聊：只留这个 Bot 说的 + 系统行（派活记录对他也有意义）
 *
 * @param {{ kind: string, whoId?: string }} message
 * @param {string | null} botId
 * @returns {boolean}
 */
export function messageVisibleIn(message, botId) {
  // 群聊：全都要。
  if (botId === null || botId === undefined || botId === '') return true
  if (message === null || typeof message !== 'object') return false

  // ★ 私聊是**独立窗口**（用户 2026-12-03 要求：群聊与私聊的历史不互通）。
  //
  //   一条消息进不进私聊，取决于它**是不是同时被派给了这个人**：
  //   - 他说的（`whoId === botId`）→ 进；
  //   - 用户 @ 了他 的那条 → 进（`toId === botId`）；
  //   - 派活记录（system）→ 只有目标是这个人才进；
  //   - 其他（别人的发言、广播、无关的派活）→ **不进**。
  //
  //   之前这里让所有 system 一律通过，于是私聊窗口里混进了整个团队的派活流水。
  if (message.kind === 'system') return message.toId === botId || message.taskTo === botId
  if (message.own === true) return message.toId === botId
  return message.whoId === botId
}

/**
 * 单聊时补上 @ 前缀：服务端只认"发到群里"，点名靠正文里的 @。
 *
 * 幂等：正文里已经有 `@名字` 就不再补一次（用户自己打了也不会变成两个 @）。
 *
 * @param {string} text
 * @param {string | null} botName
 * @returns {string}
 */
export function directMessageText(text, botName) {
  const body = typeof text === 'string' ? text : ''
  const name = strOf(botName)
  if (name === '') return body
  if (body.includes(`@${name}`)) return body
  return `@${name} ${body}`
}
