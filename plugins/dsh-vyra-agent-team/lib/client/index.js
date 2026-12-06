/**
 * 客户端包的**组装层**：把 `data.js`（数据）、`panel.js`（视图）与宿主给的 React 接成两个
 * slot 组件，在 `apply(ctx)` 里把它们**注册进宿主的 slot 表**。
 *
 * 这个文件只被 `client.js` 的 factory 用到，而且**只**通过内联的模块表取自己的模块 —— 原因见
 * task-24 报告 §3：`client.js` 是宿主直接加载的浏览器脚本，没有打包器，裸 `import` 在线上
 * 就是一个 404。
 *
 * ## 挂载点（规格 §10.1）
 *
 * | slot | 负载 |
 * |---|---|
 * | `sidebar.panellist`（`id: 'agent-team'`） | 侧栏图标 + 名字 |
 * | `main`（`key: 'agent-team'`） | 主面板 |
 *
 * ## 注册必须在这里发生（fix round 2 / task 27）
 *
 * 宿主 `dsh-client-modules` 的 `ClientEntries.create(loader, id)` 只做
 * `loader.create({ name: id })`：它调用插件的 `apply()`，**没有人接 `apply()` 的返回值**。
 * `apply()` 只"返回两个组件"= 这两个组件永远不会出现在宿主的 slot 表里 = 侧栏没有行、
 * 主面板打不开（task 26 之后真机上就是这个现象）。所以注册写在 `apply()` 里，删掉这里的
 * `ctx.slots.inject(...)` 面板就真的消失 —— `test/client-panel.test.mjs` 的 Step 1-1 就钉这件事。
 *
 * 三条宿主契约（都从装好的 asar 里核过，不是猜的）：
 *
 * 1. **`id` 与 `key` 必须相同**。侧栏行 `sidebar.panellist` 按 `id` 寻址；点它时
 *    `ctx.layout.selectPanel(id)` 把 `activePanelId` 设成那个 id，而 `AppFrame` 是
 *    `renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })` —— `main` 只能按
 *    `key === id` 找到面板。两者不同名时侧栏有行、点了什么也不出来。
 * 2. **`label` 必须是函数**。侧栏是 `resolveSlotLabel(options.label) ?? id`，而且 entry 的
 *    `locale` 一变就重新解析（`ctx.effect(() => ctx.locale.subscribe(syncPanels), …)`）；
 *    写死字符串则切语言后侧栏标题不变。
 * 3. **登记上去的必须是组件本身**，不能是 `() => h(Panel)`：宿主每帧调它，箭头函数每次是
 *    新的类型 → React 把整棵子树卸载重挂，面板的 hooks 与轮询会被反复重置。
 *
 * ## 团队从哪来（fix round 1 / C-1）
 *
 * 面板**自己不猜** teamId，也不读 URL：宿主契约里没有给插件的"当前团队"，而 `/snapshot/<id>`
 * 必须要一个。挂载时按这个顺序：
 *
 * 1. `POST /api/agent-team/list-teams` 拿列表（顺带拿到 `writable` —— 这是**服务端**给的写权
 *    信号，也是"只读窗口"徽标的唯一来源，见 I-4）；
 * 2. 列表为空 → `empty` 态（"还没有团队" + 新建按钮）。**这是真实可达的**：以前 `empty` 分支只在
 *    "快照里没有成员"时成立，而快照永远带 Lead，所以它名存实亡（I-2）；
 * 3. 列表非空 → 取第一个（列表顺序即服务端给的顺序），`poll({ teamId })` 开始取它的快照；
 * 4. 用户点"新建团队"或顶部下拉换团队 → `setTeam()`：`data.js` 的 `poll({ teamId })` 支持在
 *    跑着的时候换团队，换完立刻重读一次；
 * 5. 每 `TEAMS_REFRESH_MS` 重新列一次团队（新建 / 删除 / 改名都会体现在这里）。
 *
 * ## 语言（I-3）
 *
 * 宿主 `ctx.locale` 的真实面（asar 核实）：`getSnapshot() → { active, locales, revision }`、
 * `subscribe(fn: () => void)` —— **回调不带参数**。所以首帧与每次通知都去读
 * `getSnapshot().active`，不再假设 `language()` 存在，也不再读那个恒为 `undefined` 的参数。
 *
 * ## 只读（I-4）
 *
 * 宿主 ctx 上**没有** `readOnly` 字段（全 asar 无）。唯一可信的信号是 `list-teams` 的
 * `writable`（`web-routes.js` 的 `writable()` 与写请求的 409 `read-only` 是同一判据）。
 *
 * @module dsh-vyra-agent-team/client/index
 */

import { createTeamClient } from './data.js'
import { botCard } from './bot-card.js'
import { managerCards, previewModel, renderBotManager, renderBotPreview } from './bot-manager.js'
import { groupCards, overviewCards } from './overview.js'
import { IconChat, IconPhone, IconPlus, IconTeam } from './icons.js'
import { renderPanel } from './panel.js'
import { LOCALE_KEYS, badgeClass } from './panel.js'
import {
  botActivity,
  botHeader,
  botProgressSummary,
  concurrentLimitField,
  botEditorBody,
  botEditorDraft,
  chatMessages,
  botEditorErrors,
  face,
  faceOptions,
  faceStateOf,
  formatLogTime,
  mentionPopup,
  chatKeyAction,
  chatSidebar,
  messageVisibleIn,
  directMessageText,
  insertMention,
  renderBotHome,
  resolveConcurrentLimits,
  taskGroups,
  taskLayout,
  viewEntries,
} from './bot-first.js'
import { LOCALES, NS, dictionaryOf, normalizeLocale, translator } from './locales.js'
import { botModelChoices, defaultDraftOf, renderModelSettings } from './model-settings.js'
import { installStyles } from './styles.js'
import { CAPABILITY_IDS } from '../members/capabilities.js'

/** 挂载点常量（`client.js` 与用例都从这里取，避免两处写字面量）。 */
export const SLOT_SIDEBAR = 'sidebar.panellist'
export const SLOT_MAIN = 'main'
export const PANEL_ID = 'agent-team'
export const PANEL_KEY = 'agent-team'

// 宿主点侧栏行时把 `activePanelId` 设成这个 `id`，`main` 再拿它当 `entryKey` 找面板
// （`AppFrame`：`renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })`）。两个常量
// 分开写只为让来源可读；一旦有人只改其中一个，主面板就再也打不开 —— 在模块加载时就把它炸掉，
// 而不是等到用户点侧栏才看见一片空白。
if (PANEL_KEY !== PANEL_ID) {
  throw new Error(`agent-team client: PANEL_KEY (${PANEL_KEY}) must equal PANEL_ID (${PANEL_ID}) — the host opens the main panel by the sidebar row's id`)
}

/** 宿主需要先解析的服务。`slots` 与 `locale` 缺了面板就不该装。 */
export const inject = Object.freeze(['slots', 'locale'])

/** 多久重新列一次团队（新建 / 删除 / 改名都能在这里看到）。 */
export const TEAMS_REFRESH_MS = 15_000

/**
 * 读宿主的当前语言。**不碰不存在的成员**：没有 `getSnapshot()` 才回落 `'zh'`。
 *
 * @param {object} locale - `ctx.locale`（可能缺）。
 * @returns {string} `'zh'` 或 `'en'`
 */
export function languageOf(locale) {
  try {
    const snapshot = typeof locale?.getSnapshot === 'function' ? locale.getSnapshot() : undefined
    return normalizeLocale(snapshot?.active)
  } catch {
    return normalizeLocale(undefined)
  }
}

/**
 * 面板的数据底座（**不碰 React**）：一个团队客户端 + "当前团队 / 团队列表 / 写权"。
 *
 * @param {object} options
 * @param {Function} options.fetchImpl - `window.fetch` 的绑定版。
 * @param {string} [options.teamId] - 初始团队（没有就靠 `list-teams` 发现）。
 * @param {number} [options.intervalMs] - 覆盖轮询档位（测试用）。
 * @param {Function} [options.setTimer]
 * @param {Function} [options.clearTimer]
 * @returns {object} 见返回值的键。
 */
export function createTeamSource(options) {
  const client = createTeamClient({
    fetchImpl: options.fetchImpl,
    teamId: options.teamId,
    intervalMs: options.intervalMs,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
  })
  const listeners = new Set()
  const state = {
    snap: null,
    error: null,
    notes: [],
    receivedAt: null,
    /** `list-teams` 的结果；`listed:false` 表示**还没读过**（首帧的"加载中"用它）。 */
    teams: [],
    listed: false,
    teamId: typeof options.teamId === 'string' && options.teamId !== '' ? options.teamId : null,
    writable: true,
    hot: false,
  }
  let started = false
  let teamsTimer = null
  let unsubscribeData = null

  /** 写操作失败时把错误亮到面板上（与轮询失败的通道相同，用户只看到一个"错误"位置）。 */
  const reportError = (error) => {
    state.error = error ?? null
    emit()
  }

  const emit = () => {
    const view = { ...state, notes: [...state.notes] }
    for (const listener of [...listeners]) {
      try {
        listener(view)
      } catch {
        // 一个订阅者抛错不该让其余订阅者收不到。
      }
    }
  }

  /**
   * 订阅 `data.js` 的快照通道。**每次 `start()` 都重新订阅**（fix round 1 / I-1：以前订阅在
   * 首次 `start()` 建、在 `stop()` 退，退掉之后不可逆 —— 卸载再挂载就再也不更新）。
   */
  const subscribeData = () => {
    if (unsubscribeData !== null) return
    unsubscribeData = client.subscribe((snap) => {
      state.snap = snap
      state.error = null
      state.receivedAt = Date.now()
      state.hot = client.isHot()
      if (state.teamId === null && typeof snap?.team?.id === 'string') state.teamId = snap.team.id
      emit()
    })
  }

  /** 读团队列表。失败不抛：列表读不到时面板仍可凭已有 `teamId` 工作。 */
  async function refreshTeams() {
    const result = await client.call('list-teams', {})
    state.listed = true
    if (result.ok === true) {
      const value = result.value ?? {}
      state.teams = Array.isArray(value.teams) ? value.teams : []
      state.writable = value.writable !== false
    } else if (state.snap === null) {
      state.error = result.error
    }
    emit()
    return state.teams
  }

  /** 选一个团队：换轮询目标 + 立刻重读一次（不等下一跳）。 */
  async function setTeam(teamId) {
    const next = typeof teamId === 'string' && teamId !== '' ? teamId : null
    if (next === state.teamId) return state.snap
    state.teamId = next
    state.snap = null
    state.receivedAt = null
    emit()
    if (next === null) return null
    if (started) await client.poll({ teamId: next })
    return client.bump(next)
  }

  const scheduleTeams = () => {
    if (!started || typeof options.setTimer !== 'function') return
    if (teamsTimer !== null && typeof options.clearTimer === 'function') options.clearTimer(teamsTimer)
    teamsTimer = options.setTimer(() => {
      teamsTimer = null
      void refreshTeams().finally(() => {
        scheduleTeams()
      })
    }, TEAMS_REFRESH_MS)
  }

  return {
    client,
    /** 当前状态（只读副本；订阅者拿到的是同一形状）。 */
    state: () => ({ ...state, notes: [...state.notes] }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /**
     * 开始：先列团队定下 teamId，再开始轮询。
     *
     * **可重复调用**（fix round 1 / I-1）：每次都会重新拿到 `client` 的订阅；`data.js` 侧
     * 的 `poll()` 在跑着时只会换监听器/团队，不会开第二只轮子。
     *
     * @returns {Promise<void>}
     */
    async start() {
      started = true
      subscribeData()
      if (state.teamId === null) {
        const teams = await refreshTeams()
        if (state.teamId === null && teams.length > 0 && typeof teams[0]?.id === 'string') state.teamId = teams[0].id
      }
      // 一个团队都没有 → 不轮询（轮询需要一个 teamId，而 `data.js` 会把缺它报成 `no-team`，
      // 那会把"还没有团队"这张引导页盖成错误页）。等 `setTeam()` 给了 id 再开始。
      if (state.teamId === null) return
      await client.poll({
        teamId: state.teamId,
        onError: (error) => {
          state.error = error
          emit()
        },
        onNote: (note) => {
          state.notes = [...state.notes.slice(-4), note]
          emit()
        },
      })
      state.hot = client.isHot()
      scheduleTeams()
    },
    /** 卸载：退订阅、停轮询（等那一跳收尾）。之后可以再次 `start()`。 */
    async stop() {
      started = false
      if (teamsTimer !== null) {
        if (typeof options.clearTimer === 'function') options.clearTimer(teamsTimer)
        teamsTimer = null
      }
      if (unsubscribeData !== null) {
        unsubscribeData()
        unsubscribeData = null
      }
      await client.stop()
    },
    /** 再看一次团队列表（探测 / 建完团队）。 */
    refreshTeams,
    /** 换团队。 */
    setTeam,
    /** 写操作失败时把错误亮到面板上。 */
    reportError,
    /** 底层客户端（按钮直接调 op 用）。 */
    client,
  }
}

/**
 * 一张就地展开的表单（新建 / 编辑成员、新建任务）。
 *
 * 为什么**不做浮层**：面板槽位的父级是 `static` 定位，`position:fixed/absolute` 会相对**视口**
 * 铺满，把标题栏和左侧菜单一起盖住（`styles.js` 模块注释里的第 1 条纪律）。所以表单就是列表
 * 上方的一段卡片，占自己的位置。
 *
 * 表单**自己持有输入值**（`value` 由外部状态给，`onChange` 冒泡给外部）—— 这样"填到一半的快照
 * 刷新"不会把用户敲的字冲掉：输入状态在面板组件里，与快照无关。
 *
 * @param {Function} h - `React.createElement`。
 * @param {object} form
 * @param {'agent'|'task'} form.kind
 * @param {null | { id?: string, name?: string, role?: string, persona?: string, capabilities?: string[] }} [form.editing]
 * @param {object} [form.values] - 当前输入值。
 * @param {{ field?: string, message: string } | null} [form.error] - 上一次提交的拒绝原因。
 * @param {Array<{ id: string, name: string, isLead?: boolean }>} [form.agents] - 任务的"指派给"选项。
 * @param {(key: string, params?: object) => string} t
 * @param {(patch: object) => void} onChange
 * @param {() => void} onSubmit
 * @param {() => void} onCancel
 * @returns {object}
 */
export function renderForm(h, form, t, onChange, onSubmit, onCancel) {
  const values = form.values ?? {}
  const bad = form.error !== null && form.error !== undefined ? form.error.field ?? '' : ''
  const fieldInput = (name, label, extra = {}) => {
    const isBad = bad === name
    return h('label', { key: `f-${name}`, className: `at-field${isBad ? ' at-field--bad' : ''}` },
      h('span', { className: 'at-field-label' }, label),
      h('input', { key: 'input',
        type: 'text',
        value: values[name] ?? '',
        'data-testid': `at-form-${name}`,
        // 受控：每次输入都把整份草稿冒泡上去（面板自己 setDraft），提交时直接拿它。
        onChange: (event) => onChange({ [name]: event?.target?.value ?? '' }),
        onKeyDown: (event) => {
          // 回车提交 —— 名字这类单行字段填完就想走，不该逼人挪鼠标。
          if (event?.key === 'Enter') onSubmit()
        },
        ...extra,
      }))
  }
  const fieldArea = (name, label, placeholder) => {
    const isBad = bad === name
    return h('label', { key: `f-${name}`, className: `at-field${isBad ? ' at-field--bad' : ''}` },
      h('span', { className: 'at-field-label' }, label),
      h('textarea', {
        value: values[name] ?? '',
        placeholder,
        'data-testid': `at-form-${name}`,
        onChange: (event) => onChange({ [name]: event?.target?.value ?? '' }),
      }))
  }

  const rows = []
  if (form.kind === 'agent') {
    rows.push(fieldInput('name', t('form.name'), { placeholder: t('form.nameHint'), autoFocus: true }))
    rows.push(fieldInput('role', t('form.role'), { placeholder: t('form.roleHint') }))
    rows.push(fieldArea('persona', t('form.persona')))
    // 能力：勾选式，比手打 id 稳（打错一个 id 提交就会被 `capabilities` 拒绝）。
    const picked = Array.isArray(values.capabilities) ? values.capabilities : []
    rows.push(h('div', { key: 'f-capabilities', className: 'at-field' },
      h('span', { className: 'at-field-label' }, t('form.capabilities')),
      h('span', { className: 'at-chips' }, (form.capabilityOptions ?? []).map((id) => {
        const on = picked.includes(id)
        return h('label', { key: id, className: `at-chip${on ? ' at-chip--on' : ''}` },
          h('input', {
            type: 'checkbox',
            checked: on,
            'data-testid': `at-form-cap-${id}`,
            onChange: () => {
              const next = on ? picked.filter((item) => item !== id) : [...picked, id]
              onChange({ capabilities: next })
            },
          }),
          id)
      }))))
  } else {
    rows.push(fieldInput('subject', t('form.subject'), { autoFocus: true }))
    rows.push(fieldArea('description', t('form.description')))
    const options = [{ id: '', name: t('form.assigneeAny') }, ...(form.agents ?? [])]
    rows.push(h('label', { key: 'f-assignee', className: `at-field${bad === 'assignee' ? ' at-field--bad' : ''}` },
      h('span', { className: 'at-field-label' }, t('form.assignee')),
      h('select', {
        value: values.assignee ?? '',
        'data-testid': 'at-form-assignee',
        onChange: (event) => onChange({ assignee: event?.target?.value ?? '' }),
      }, options.map((agent) => h('option', { key: agent.id, value: agent.id }, agent.name)))))
  }

  const title = form.kind === 'agent'
    ? (typeof form.editing?.id === 'string' ? t('form.agentEdit') : t('form.agentAdd'))
    : t('form.taskAdd')

  return h('form', {
    key: 'form',
    className: 'at-form',
    'data-testid': 'at-form',
    onSubmit: (event) => {
      // 表单原生提交会刷新页面 —— 一律拦下，走我们自己的提交。
      event?.preventDefault?.()
      onSubmit()
    },
  }, [
    h('h4', { key: 'title', className: 'at-form-title' }, title),
    ...rows,
    form.error !== null && form.error !== undefined
      ? h('p', { key: 'error', className: 'at-field-error', 'data-testid': 'at-form-error' }, form.error.message)
      : null,
    h('div', { key: 'actions', className: 'at-form-actions' }, [
      h('button', { key: 'cancel', type: 'button', className: 'at-btn at-btn--ghost at-btn--sm', 'data-testid': 'at-form-cancel', onClick: onCancel }, t('form.cancel')),
      h('button', {
        key: 'submit',
        type: 'submit',
        className: 'at-btn at-btn--primary at-btn--sm',
        'data-testid': 'at-form-submit',
        // 提交中的禁用由面板给（`form.busy`）：连点两次会建出两个成员。
        disabled: form.busy === true,
      }, form.submitLabel ?? t('form.submit')),
    ]),
  ])
}

/**
 * 渲染函数：视图 → React 元素树。
 *
 * 单独导出（而不是写死在组件里）是为了让"视图数据 → DOM 结构"这一层也能在不带渲染器的
 * 情况下检查：`renderTree(h, view, stubs)` 只调用 `h()`，不碰 hooks。
 *
 * @param {Function} h - `React.createElement`。
 * @param {object} view - `renderPanel()` 的结果。
 * @param {object} [options]
 * @param {(key: string, params?: object) => string} [options.t] - 文案。
 * @param {Function} [options.onAction] - `(action) => void`。
 * @param {boolean} [options.readOnly]
 * @param {Array<{ id: string, name: string }>} [options.teams]
 * @param {string | null} [options.teamId]
 * @param {Function} [options.onSelectTeam] - `(teamId) => void`
 * @returns {object} React 元素树（对用例来说是一个纯对象：`{ type, props }`）。
 */
export function renderTree(h, view, options = {}) {
  const t = options.t ?? ((key) => `{${key}}`)
  const children = []
  children.push(h('header', { key: 'head', className: 'at-head' }, h('h2', { className: 'at-title' }, view.title)))
  if (options.readOnly === true) children.push(h('span', { key: 'ro', className: 'at-readonly' }, t('app.readOnly')))
  const teams = Array.isArray(options.teams) ? options.teams : []
  if (teams.length > 1) {
    children.push(h('label', { key: 'team-select', className: 'at-team-select' },
      h('span', { className: 'at-team-select-label' }, t('app.teamPick')),
      h('select', {
        value: options.teamId ?? '',
        onChange: (event) => {
          const value = event?.target?.value
          if (typeof value === 'string' && value !== '') options.onSelectTeam?.(value)
        },
      }, teams.map((team) => h('option', { key: team.id, value: team.id }, String(team.name ?? team.id))))))
  }
  for (const notice of view.notices ?? []) {
    children.push(h('p', { key: `notice-${notice.id}`, className: `at-notice at-notice--${notice.tone}` }, notice.text))
  }
  if (view.kind === 'loading' || view.kind === 'empty' || view.kind === 'error') {
    children.push(h('p', { key: 'body', className: 'at-body' }, view.body))
  }
  if (view.kind === 'error' && view.retryable === true) {
    children.push(h('button', { key: 'retry', type: 'button', className: 'at-btn', onClick: () => options.onAction?.({ id: 'retry' }) }, view.retryLabel))
  }
  if (view.kind === 'empty') {
    for (const action of view.actions ?? []) {
      children.push(h('button', { key: action.id, type: 'button', className: 'at-btn at-btn--primary', onClick: () => options.onAction?.(action) }, action.label))
    }
  }
  if (view.kind === 'team') {
    // 表单（新建/编辑成员、新建任务）就地展开在最上面：填完不用滚到底才知道成没成。
    if (options.form !== null && options.form !== undefined) {
      children.push(renderForm(h, options.form, t, options.onChangeForm ?? (() => {}), options.onSubmitForm ?? (() => {}), options.onCancelForm ?? (() => {})))
    }
    // 成员区头部：标题 + 「添加成员」。
    children.push(h('div', { key: 'agents-head', className: 'at-section-head' },
      h('h3', { className: 'at-section-title' }, t('section.agents', { n: (view.agents ?? []).length })),
      options.readOnly !== true
        ? h('button', {
          type: 'button',
          key: 'add-agent',
          className: 'at-btn at-btn--primary at-btn--sm',
          'data-testid': 'at-add-agent',
          onClick: () => options.onAction?.({ id: 'add-agent' }),
        }, t('agent.add'))
        : null))
    children.push(h('ul', { key: 'agents', className: 'at-agents' },
      (view.agents ?? []).map((agent) => h('li', { key: agent.id, className: 'at-card' },
        h('span', { className: 'at-card-top' },
          h('span', { className: 'at-card-name' }, agent.name),
          h('span', { className: agent.classes[0] }, agent.label)),
        h('span', { className: 'at-card-sub' }, agent.subtitle),
        options.readOnly !== true
          ? h('span', { className: 'at-card-actions' },
            h('button', {
              type: 'button',
              key: 'edit',
              className: 'at-btn at-btn--ghost at-btn--sm',
              'data-testid': 'at-edit-agent-' + agent.id,
              onClick: () => options.onAction?.({ id: 'edit-agent', agentId: agent.id }),
            }, t('agent.edit')),
            agent.isLead === true
              ? null
              : h('button', {
                type: 'button',
                key: 'remove',
                className: 'at-btn at-btn--danger at-btn--sm',
                'data-testid': 'at-remove-agent-' + agent.id,
                onClick: () => options.onAction?.({ id: 'remove-agent', agentId: agent.id }),
              }, t('agent.remove')))
          : null))))
    children.push(h('section', { key: 'tasks-block', className: 'at-section' },
      h('div', { key: 'tasks-head', className: 'at-section-head' },
        h('h3', { className: 'at-section-title' }, t('section.tasks', { n: (view.tasks ?? []).length })),
        options.readOnly !== true
          ? h('button', {
            type: 'button',
            key: 'add-task',
            className: 'at-btn at-btn--primary at-btn--sm',
            'data-testid': 'at-add-task',
            onClick: () => options.onAction?.({ id: 'add-task' }),
          }, t('task.add'))
          : null),
      h('ul', { key: 'tasks', className: 'at-tasks' },
        (view.tasks ?? []).map((task) => h('li', { key: task.id, className: 'at-task' },
          h('span', { className: task.classes[0] }, task.label),
          h('span', { className: 'at-task-subject' }, task.subject),
          task.evidenceHidden > 0 ? h('span', { className: 'at-task-more' }, task.evidenceMoreText) : null,
          options.readOnly !== true && task.cancellable === true
            ? h('button', {
              type: 'button',
              key: 'cancel',
              className: 'at-btn at-btn--ghost at-btn--sm',
              'data-testid': 'at-cancel-task-' + task.id,
              onClick: () => options.onAction?.({ id: 'cancel-task', taskId: task.id }),
            }, t('task.cancel'))
            : null)))))
  }
  return h('section', { className: `at-panel at-panel--${view.kind}` }, children)
}

/**
 * 宿主 `slots` 服务必须有的两个方法（`dsh-client-ui-renderer` 的 `SlotRegistry` 面）。
 * 缺任何一个就说明宿主契约变了，装上去也只会在 `inject` 的每段声明里逐次炸。
 *
 * @param {object} slots - `ctx.slots`（可能缺）。
 * @returns {boolean}
 */
export function slotsUsable(slots) {
  if (slots === null || typeof slots !== 'object') return false
  return typeof slots.inject === 'function' && typeof slots.register === 'function'
}

/**
 * 宿主 `locale` 服务必须有的两个方法（`dsh-client-locale` 的 `Locale` 面）：
 * `bind(ns) → (key, params) => string`、`register(ns, { zh, en })`。
 *
 * `bind` 是**必需的**：侧栏标题就是 `t('app.title')`，没有它就没有可切换语言的标题。
 * `register` 是必需的：没有它 `bind` 出来的 `t` 会退化成"键名本身"。
 *
 * @param {object} locale - `ctx.locale`（可能缺）。
 * @returns {boolean}
 */
export function localeUsable(locale) {
  if (locale === null || typeof locale !== 'object') return false
  return typeof locale.bind === 'function' && typeof locale.register === 'function'
}

/**
 * 装一个面板到宿主：注册侧栏行与主面板两个 slot。
 *
 * ### 前置条件：缺服务是 **throw**，不是跳过
 *
 * `module` 级导出的 `inject` 已经声明了 `slots` / `locale`，按 Cordis 契约它们到不了 `apply()`
 * 里。真到不了就是宿主契约变了 —— 那时**跳过**的后果是"插件装上、面板没有、控制台一声不响"
 * （task 25/26 就是这样连着骗过两轮验收的）。`throw` 会让宿主把这条 client entry 记成
 * `waiting for activation` / 失败（`dsh-client-modules` 的 `reconcile()` 会把 `String(error)`
 * 放进 `failures`），用户与日志都看得见"为什么没有面板"。
 *
 * ### 幂等：同一个 ctx 只装一次（两次 `apply()` 也只声明一次）
 *
 * 宿主对同一条 entry 可能反复调 `apply()`（`dsh-client-modules` 的 `ClientEntries.create()` 在
 * `ensureId` 之后每次 `create(options)` 都调一次），而重复的 `slots.inject` 就是重复声明。
 * 守卫位是**模块级**的（`SLOT_OWNER`，按 ctx 键），而且**同步**置位 —— `ctx.effect` 的
 * `_execute` 只把**同步**返回值收作 disposer，先 `await` 再置位会让第二次 `apply()` 的 effect
 * 抢在建卫之前跑。第二次 `apply()` 直接返回，什么都不声明。**两次都不返回组件** —— 见
 * `@returns`。
 *
 * ### 返回值必须是 `undefined`（task 30 的真根因）
 *
 * cordis 把插件函数的返回值**当 effect 来校验**（`Fiber._execute`）：函数收作 disposer；
 * `undefined` / `null` 放行；有 `then` 的等它；可迭代的逐个收；**其余对象一律
 * `throw new TypeError('Invalid effect')`**。早先这里返回 `{ Panel, PanelIcon }`，于是插件当场
 * 报错、fiber 的 epoch 被打回 INACTIVE、永远不到 ACTIVE —— 宿主 `reconcile()` 最后那个循环就
 * 报 `waiting for activation`，真机控制台只有一句 `1 entry did not activate`，侧栏没有入口。
 *
 * 组件**已经**进了 slot 表（这就是宿主渲染的东西），没有任何调用方读这个返回值。所以返回
 * `undefined`。`test/client-loader.test.mjs` 用真 cordis 钉住这条。
 *
 * @param {object} ctx - 宿主给的上下文（`ctx.slots` / `ctx.locale` / `ctx.effect`）。
 * @param {object} options
 * @param {Function} options.h - `React.createElement`。
 * @param {Function} options.useState
 * @param {Function} options.useEffect
 * @param {Function} options.useRef
 * @param {Function} options.useCallback
 * @param {Function} options.useMemo
 * @param {Function} [options.fetchImpl] - `window.fetch` 的绑定版。
 * @param {Function} [options.setTimer]
 * @param {Function} [options.clearTimer]
 * @param {string} [options.teamId]
 * @param {object} [options.document] - 宿主 document（缺省取全局；用例注入替身）。样式靠它注入。
 * @returns {void} 永远是 `undefined`（见上）。
 * @throws {Error} `ctx.slots` 或 `ctx.locale` 不是本插件声明的那个服务（见上）。
 */
export function apply(ctx, options) {
  if (!slotsUsable(ctx?.slots)) {
    throw new Error(`${NS} client: ctx.slots is not the slot service (need inject() and register()); the panel cannot be registered`)
  }
  if (!localeUsable(ctx?.locale)) {
    throw new Error(`${NS} client: ctx.locale is not the locale service (need bind() and register()); the panel title cannot be localized`)
  }
  // Same ctx, second call: the declarations are already in the registry. Nothing to hand back —
  // see the `@returns` note above: a plain object return is an "Invalid effect" to cordis.
  if (SLOT_OWNER.has(ctx)) return

  const h = options.h
  const fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined)
  /**
   * 数据源**懒建**：`apply()` 跑在宿主装配阶段，那里还没有组件、也不该因为拿不到 `fetch` 就炸
   * （`client.js` 的 `require('react')` 才是它的依赖）。第一次渲染时才建。
   */
  let source = null
  const sourceOf = () => {
    if (source === null) source = createTeamSource({ fetchImpl, setTimer: options.setTimer, clearTimer: options.clearTimer, teamId: options.teamId })
    return source
  }

  /**
   * 侧栏与主面板**共享**的界面状态：当前选中哪个 Bot、当前看哪个视图。
   *
   * ## 为什么放在 `apply()` 作用域而不是各自的 `useState`
   *
   * 侧栏与主面板是**两个独立的 slot 组件**（宿主分别挂载），它们不共享 React 树，
   * 所以 `useState` 各自一份 —— 点侧栏的视图入口，主面板看不到。原型里这两块是同一棵树。
   *
   * 这里用一个极小的外部 store：订阅者（两个组件）各自 `useState` 存它的快照，
   * `select()` 时通知所有人重渲染。不用状态库，因为只有两个字段。
   *
   * @type {{ botId: string | null, view: string }}
   */
  let uiState = {
    botId: null,
    view: 'home',
    /** `null` | `'new'` | `'edit'`。 */
    editor: null,
    /** 正在编辑 / 预览的 Bot（`editor === 'edit'` 与预览抽屉用它）。 */
    editorBotId: null,
    /** 预览抽屉的 Bot id；`null` = 关。 */
    previewBotId: null,
    chatBotId: null,
  }
  const uiListeners = new Set()
  const uiSnapshot = () => ({ ...uiState })
  const uiSubscribe = (listener) => {
    uiListeners.add(listener)
    return () => uiListeners.delete(listener)
  }
  const uiSelect = (patch) => {
    const next = { ...uiState, ...patch }
    // ★ 判"变没变"必须覆盖**全部**字段。以前只比 `botId/view/chatBotId`，于是
    //   `uiSelect({ editor: 'new' })` 在视图不变时被当成 no-op —— 点「+ 新建 Bot」
    //   一点反应都没有（真机症状：按钮像坏了）。抽屉与预览也是靠这两个字段开的。
    const changed = Object.keys(next).some((key) => next[key] !== uiState[key])
    if (!changed) return
    uiState = next
    for (const listener of [...uiListeners]) {
      try {
        listener(uiSnapshot())
      } catch {
        // 一个订阅者抛错不该让另一个收不到。
      }
    }
  }

  const PanelIcon = function PanelIcon() {
    // 侧栏图标：内联 SVG（不用 emoji，理由见 icons.js）。
  return IconTeam(h, { className: 'at-icon' })
  }

  const Panel = function TeamPanel() {
    const data = sourceOf()
    const [language, setLanguage] = options.useState(() => languageOf(ctx.locale))
    const [snapshot, setSnapshot] = options.useState(() => data.state())
    /**
     * "现在"。**必须是个 state**，不能指望每次渲染重新算 `Date.now()` ——
     * `view` 的 `useMemo` 只依赖快照字段，订阅者只在新快照到达时才 setState，所以快照
     * **没有变**的那段时间（304 / 用户没操作）面板一次都不会重渲染，`Date.now()` 也就
     * 一次都不会重算：横幅会永远停在最后一次渲染时的年龄（真机实测 2026-12-02：
     * 打开一会儿后一直显示"这份快照已经 65 秒没更新了"，即使轮询本身还在跑）。
     *
     * 每秒推进一次，横幅才会如实变化；快照真的更新时，`receivedAt` 变化会让年龄回到 0。
     */
    const [now, setNow] = options.useState(() => Date.now())
    /**
     * 打开着的表单（`null` = 没开）。**与快照分开存**：快照每秒刷新一次，草稿存在这里，
     * 用户敲到一半的快照到达不会把输入冲掉。
     */
    const [form, setForm] = options.useState(() => null)
    const alive = options.useRef(null)

    options.useEffect(() => {
      alive.current = true
      const unsubscribe = data.subscribe((next) => {
        if (alive.current === true) setSnapshot(next)
      })
      void data.start()
      // 秒针：只为了让 `renderNotices` 的"已经 N 秒没更新"如实增长。
      const tick = options.setIntervalMs ?? 1000
      const timer = typeof options.setTimer === 'function'
        ? options.setTimer(() => {
          if (alive.current === true) setNow(Date.now())
        }, tick)
        : null
      return () => {
        alive.current = false
        unsubscribe()
        if (timer !== null && typeof options.clearTimer === 'function') options.clearTimer(timer)
        void data.stop()
      }
    }, [])

    options.useEffect(() => {
      if (typeof ctx.locale?.subscribe !== 'function') return undefined
      // 宿主契约：`subscribe(fn: () => void)` —— 回调**不带参数**，语言去快照里读。
      return ctx.locale.subscribe(() => {
        if (alive.current === true) setLanguage(languageOf(ctx.locale))
      })
    }, [])

    const t = options.useMemo(() => translator(normalizeLocale(language), LOCALES), [language])
    const view = options.useMemo(
      () => renderPanel({
        snap: snapshot.snap,
        error: snapshot.error,
        locale: language,
        receivedAt: snapshot.receivedAt,
        now,
        hot: snapshot.hot === true,
        // 还没读过 `list-teams` → 交给 `renderPanel` 判"加载中"；读过且为空 → "还没有团队"。
        teams: snapshot.listed === true ? snapshot.teams : null,
        teamId: snapshot.teamId,
      }),
      [snapshot.snap, snapshot.error, snapshot.receivedAt, now, snapshot.listed, snapshot.teams, snapshot.teamId, language],
    )

    const onAction = options.useCallback((action) => {
      if (action.id === 'retry') {
        void data.start()
        return
      }
      if (action.op === 'create-team') {
        void (async () => {
          const created = await data.client.call('create-team', { name: t('empty.defaultName') })
          if (created.ok !== true) return
          const teamId = created.value?.teamId
          if (typeof teamId !== 'string') return
          await data.refreshTeams()
          await data.setTeam(teamId)
        })()
        return
      }
      // ── 成员与任务（P0 增删改）。全部经 `data.client.call`，失败按 `code` 报给用户，
      // 成功后 `bump()` 立刻重读一次，不让用户对着旧快照猜。
      const teamId = snapshot.teamId
      const run = (op, body) => {
        if (typeof teamId !== 'string' || teamId === '') return
        void (async () => {
          const result = await data.client.call(op, { teamId, ...body })
          if (result.ok !== true) {
            data.reportError?.(result.error)
            return
          }
          await data.refreshTeams()
          await data.client.bump(teamId)
        })()
      }
      if (action.id === 'add-agent') {
        setForm({ kind: 'agent', editing: null, error: null, values: { name: '', role: '', persona: '', capabilities: [] } })
        return
      }
      if (action.id === 'edit-agent') {
        // 回填当前值：编辑是"改几个字"，不是"从空白重填"。
        const agent = (view.agents ?? []).find((item) => item.id === action.agentId)
        setForm({
          kind: 'agent',
          editing: { id: action.agentId },
          error: null,
          values: {
            name: agent?.name ?? '',
            role: agent?.role ?? '',
            persona: agent?.persona ?? '',
            capabilities: Array.isArray(agent?.capabilities) ? [...agent.capabilities] : [],
          },
        })
        return
      }
      if (action.id === 'remove-agent') {
        run('delete-agent', { agentId: action.agentId })
        return
      }
      if (action.id === 'add-task') {
        setForm({ kind: 'task', editing: null, error: null, values: { subject: '', description: '', assignee: '' } })
        return
      }
      if (action.id === 'cancel-task') {
        run('cancel-task', { taskId: action.taskId })
        return
      }
      options.onAction?.(action)
    }, [t, snapshot.teamId, view])

    const onSelectTeam = options.useCallback((teamId) => {
      // 换团队就把半截表单丢掉：那份草稿属于上一个团队。
      setForm(null)
      void data.setTeam(teamId)
    }, [])

    /**
     * 提交表单。失败**不关表单**：把拒绝原因按 `field` 标到对应输入框，用户改一个字就能再提交。
     * 成功后收起表单并重读一次快照。
     */
    const onSubmitForm = options.useCallback(() => {
      if (form === null || form.busy === true) return
      const teamId = snapshot.teamId
      if (typeof teamId !== 'string' || teamId === '') return
      const values = form.values ?? {}
      // 客户端先拦一次必填：省一次往返，也让"空着点保存"立刻有反馈。
      const missing = form.kind === 'agent'
        ? (String(values.name ?? '').trim() === '' ? 'name' : null)
        : (String(values.subject ?? '').trim() === '' ? 'subject' : null)
      if (missing !== null) {
        setForm({ ...form, error: { field: missing, message: t('form.required') } })
        return
      }
      const body = form.kind === 'agent'
        ? {
          ...(typeof form.editing?.id === 'string' ? { agentId: form.editing.id } : {}),
          name: String(values.name ?? '').trim(),
          role: String(values.role ?? '').trim(),
          persona: String(values.persona ?? ''),
          capabilities: Array.isArray(values.capabilities) ? values.capabilities : [],
        }
        : {
          subject: String(values.subject ?? '').trim(),
          description: String(values.description ?? ''),
          assignee: values.assignee === undefined || values.assignee === '' ? null : values.assignee,
        }
      const op = form.kind === 'agent' ? 'save-agent' : 'create-task'
      setForm({ ...form, busy: true, error: null })
      void (async () => {
        const result = await data.client.call(op, { teamId, ...body })
        if (result.ok !== true) {
          const error = result.error ?? { message: t('error.network') }
          setForm({
            ...form,
            busy: false,
            error: {
              field: typeof error.field === 'string' ? error.field : undefined,
              message: typeof error.message === 'string' && error.message !== ''
                ? error.message
                : t('form.unknownField', { field: String(error.code ?? '?') }),
            },
          })
          return
        }
        setForm(null)
        await data.refreshTeams()
        await data.client.bump(teamId)
      })()
    }, [form, snapshot.teamId, t])

    const onChangeForm = options.useCallback((patch) => {
      setForm((previous) => (previous === null ? previous : { ...previous, values: { ...previous.values, ...patch } }))
    }, [])

    const onCancelForm = options.useCallback(() => setForm(null), [])

    return renderTree(h, view, {
      t,
      onAction,
      onSelectTeam,
      readOnly: snapshot.writable === false,
      teams: snapshot.teams,
      teamId: snapshot.teamId,
      form: form === null ? null : {
        ...form,
        agents: view.agents ?? [],
        capabilityOptions: CAPABILITY_IDS,
      },
      onSubmitForm,
      onChangeForm,
      onCancelForm,
    })
  }

  /* ==========================================================================
   * "先列 Bot"（M5）：侧栏每 Bot 一行 + 视图入口，主面板看一个 Bot 的多条任务
   * ==========================================================================
   *
   * ## 与上面那对 `PanelIcon` / `Panel` 的关系
   *
   * 上面那对是 fusion 的"名册/配置"视角（成员卡 + 任务表），设计 §5A 明写它"保留"；这一对是
   * **新的一层**，把主视角换成"先列 Bot"。两者**共用一个数据源**（`sourceOf()`）：同一个
   * `createTeamSource` 实例同时喂两个视图，不会各开一条轮询、也不会出现两套互相矛盾的数字。
   *
   * ## 为什么 Bot 数据这样来
   *
   * `sourceOf().state().snap` 就是 `/snapshot/<teamId>` 的 body。设计 §5.3 要求快照带
   * `bots` / `limits` 这两个字段；**旧宿主可能没有** —— 那时 `renderBotSidebar` 拿到
   * `undefined`，会给出空态（"还没有 Bot，点 + 新建"），一次都不抛。等 M3 的快照字段落地，
   * 这两个组件不用改一行。视图层（`bot-first.js`）只读派生字段，不在客户端数任务。
   */

  /**
   * 当前该用哪一组 slot 组件。**一次 `apply()` 只注册一组**：宿主按 `id`/`key` 寻址，
   * 两组同名行会在侧栏出现两次、点哪个都开同一个主面板。
   *
   * 判据是"快照里到底有没有 Bot 行"（`bots` 是数组且至少 1 个）**或** 调用方显式点名 ——
   * 显式点名是为了让 e2e / 用例在快照字段还没落地时也能钉这一层（真实宿主不传）。
   *
   * @param {{ kind?: string }} [options]
   * @returns {'classic' | 'bots'}
   */
  /**
   * 选哪一组 slot 组件。
   *
   * **必须是同步判据**：`apply()` 里注册 slot 是同步路径（宿主等不了异步），那时还拿不到
   * 快照。所以不能"按快照里有没有 `bots` 自动切"。
   *
   * ## 参数是 `options.view`，不是 `options`
   *
   * `options` 是**宿主给的 React 桥**（`h` / `useState` / `fetchImpl` / `setTimer`…），
   * 里面没有视图概念。我第一版把 `{ kind }` 直接传进 `options`，结果读到的永远是
   * `options.kind === undefined` —— 默认值悄悄生效、开关看起来"坏了"。
   * 所以视图选择走**独立字段** `options.view`，与 React 桥分开。
   *
   * ## 缺省是 `bots`（M5 的交付形态）
   *
   * M0–M4 之后 **Bot 才是主体**：它是常驻身份，任务只是它的会话。旧视角把"成员 = 一条会话"
   * 当既定事实展示 —— 那与现在的模型相反，继续当默认会让用户看到一张对不上的界面。
   *
   * `{ view: 'classic' }` 保留旧名册视角：它的轮询、只读徽标、语言跟随都还有测试在钉，
   * 需要回退时一行就能切回去。
   *
   * @param {{ view?: 'bots'|'classic' }} [bridge] 宿主传入的 React 桥（可能带 `view`）
   * @returns {'bots'|'classic'}
   */
  const viewMode = (bridge) => (bridge?.view === 'classic' ? 'classic' : 'bots')

  /**
   * 读一个"Bot 视图"需要的全部输入：Bot 行 + limits + 当前视图 + 选中的 Bot。
   *
   * 全部从**同一个**快照对象里切，避免"侧栏读了 A 版本、主面板读了 B 版本"。
   *
   * @param {unknown} snap - `/snapshot/<teamId>` 的 body。
   * @param {{ view?: string, botId?: string | null }} state
   * @returns {{ bots: unknown[], limits: object, view: string, botId: string | null }}
   */
  const botInputsOf = (snap, state) => {
    const body = snap !== null && typeof snap === 'object' ? snap : {}
    const bots = Array.isArray(body.bots) ? body.bots : []
    return {
      bots,
      limits: resolveConcurrentLimits(body.limits),
      view: typeof state?.view === 'string' ? state.view : 'home',
      botId: typeof state?.botId === 'string' && state.botId !== '' ? state.botId : null,
      chatBotId: typeof state?.chatBotId === 'string' && state.chatBotId !== '' ? state.chatBotId : null,
    }
  }

  /**
   * 侧栏：先列 Bot（每 Bot 一行：形象 + 名字 + `N/M 在跑` + 排队数 + 在跑摘要），
   * 再列视图入口（概览 / 任务 / 群聊 / 设置）。一个 Bot 都没有 → 空态 + 新建。
   */
  const BotSidebar = function AgentTeamBotSidebar() {
    const data = sourceOf()
    const [language, setLanguage] = options.useState(() => languageOf(ctx.locale))
    const [snapshot, setSnapshot] = options.useState(() => data.state())
    const [ui, setUi] = options.useState(() => uiSnapshot())
    const alive = options.useRef(null)

    options.useEffect(() => {
      alive.current = true
      const unsubscribe = data.subscribe((next) => {
        if (alive.current === true) setSnapshot(next)
      })
      const unsubscribeUi = uiSubscribe((next) => {
        if (alive.current === true) setUi(next)
      })
      void data.start()
      return () => {
        alive.current = false
        unsubscribe()
        unsubscribeUi()
        void data.stop()
      }
    }, [])

    options.useEffect(() => {
      if (typeof ctx.locale?.subscribe !== 'function') return undefined
      return ctx.locale.subscribe(() => {
        if (alive.current === true) setLanguage(languageOf(ctx.locale))
      })
    }, [])

    const t = options.useMemo(() => translator(normalizeLocale(language), LOCALES), [language])
    const inputs = options.useMemo(
      () => botInputsOf(snapshot.snap, { view: 'home', botId: null }),
      [snapshot.snap],
    )
    const rows = options.useMemo(
      () => inputs.bots.map((bot) => ({
        bot,
        // 侧栏行的**唯一**形象来源：`face()`。这里不拼任何首字母 / 不画任何圆。
        // ★ 必须把宿主的 `h` 传进去：不传的话 `face()` 返回的是手搓的 `{type, props}`，
        //   缺少 React 元素的 `$$typeof` 标记，渲染时抛 Error #31、整条侧栏消失（真机，2026-12-03）。
        face: face(bot, 'sm', undefined, h),
        readout: botHeader(bot, { h }),
        summary: botProgressSummary(bot, { locale: language }),
      })),
      [inputs.bots, language],
    )
    // 视图入口（概览 / 任务 / 群聊 / 设置）。原型 §5A.2 把它放在 Bot 行下面 ——
    // 这一层以前从没调用过 `viewEntries`，于是原型里最重要的一段结构在真机上整块缺失。
    const views = options.useMemo(
      () => viewEntries(ui.view, { locale: language }),
      [language, ui.view],
    )

    const openBot = options.useCallback((botId) => {
      // 点侧栏行 = 选中这个 Bot + 回到概览 + 把面板拉到前台。
      // 宿主的面板切换走 `layout.selectPanel`（与 `dsh-im` 同一写法）；
      // 拿不到 `layout` 时**什么都不做**而不是抛 —— 侧栏不该因为宿主少了服务就整块挂掉。
      if (typeof botId === 'string' && botId !== '') uiSelect({ botId, view: 'home' })
      try {
        ctx.layout?.selectPanel?.(PANEL_ID)
      } catch {
        // 静默：这一步是"顺手切面板"，不是数据操作。
      }
    }, [])

    if (rows.length === 0) {
      return h('div', { className: 'at-botnav' }, [
        h('p', { key: 'empty', className: 'at-sideempty' }, t('bots.empty')),
      ])
    }

    return h('div', { className: 'at-botnav' }, [
      // 标题行：与原型一致 ——「我的 Bots」+ 右侧「+」新建入口。
      // 原型把新建放在这里而不是抽屉里：Bot 是这个面板的一等对象，加一个不该先去翻设置。
      h('div', { key: 'head', className: 'at-sidehead' }, [
        h('span', {}, t('bots.sidebar.title')),
        h('button', {
          key: 'add',
          type: 'button',
          className: 'at-sideadd',
          title: t('bots.add'),
          'aria-label': t('bots.add'),
          onClick: (event) => {
            event?.stopPropagation?.()
            // 原型：标题栏的「+」直接开**新建**抽屉（不是跳设置页）。
            uiSelect({ editor: 'new' })
            ctx.layout?.selectPanel?.(PANEL_ID)
          },
        }, IconPlus(h, { size: '13px' })),
      ]),
      ...rows.map((row) => h('button', {
        key: String(row.bot?.id ?? row.readout.readoutText),
        type: 'button',
        className: 'at-botrow' + (row.selected === true ? ' at-botrow--on' : ''),
        onClick: () => openBot(row.bot?.id),
      }, [
        row.face,
        h('span', { key: 'txt', className: 'at-botname' }, [
          h('span', {}, String(row.bot?.name ?? '')),
          row.readout.isDefault ? h('span', { key: 'def', className: 'at-badge' }, t('bots.default')) : null,
        ]),
        h('span', { key: 'read', className: 'at-botsub' }, [
          // 状态点：原型里"在不在干活"的第一眼判据（只有数字看不出空闲与在跑的区别）。
          h('span', { key: 'dot', className: 'at-dot at-dot--' + String(row.state ?? 'idle'), 'aria-hidden': 'true' }),
          row.readout.readoutText,
          row.readout.queued > 0 ? h('span', { key: 'q' }, t('bots.queued', { n: row.readout.queued })) : null,
          row.readout.imBound === true ? h('span', { key: 'im', className: 'at-imchip', title: t('bots.imBound') }, IconPhone(h)) : null,
        ]),
        row.summary.visible ? h('span', { key: 'sum', className: 'at-botsum' }, row.summary.text) : null,
      ])),
      // 页脚：说清"不 @ 任何人时谁回话"—— 这是默认 Bot 这个概念的**唯一**解释处。
      h('div', { key: 'foot', className: 'at-sidefoot' }, [
        h('div', { key: 'dflt' }, t('bots.foot.default', {
          name: (inputs.bots.find((bot) => bot?.isDefault === true) ?? inputs.bots[0])?.name ?? t('bots.foot.none'),
        })),
        h('div', {}, t('bots.foot.rule')),
      ]),
    ])
  }

  /**
   * 主面板：一个 Bot 的头卡 + 它的多条任务（无依赖铺网格，有依赖保持列式 DAG）。
   */
  const BotPanel = function AgentTeamBotPanel() {
    const data = sourceOf()
    const [language, setLanguage] = options.useState(() => languageOf(ctx.locale))
    const [snapshot, setSnapshot] = options.useState(() => data.state())
    // 选中哪个 Bot / 看哪个视图：与侧栏**共享**（同一个 `uiState`），否则点侧栏的视图入口，
    // 主面板不知道 —— 原型里这两块是同一棵树，这里用外部 store 补上。
    const [ui, setUi] = options.useState(() => uiSnapshot())
    /**
     * "现在"。与 `TeamPanel` 同一条理由：**必须是 state**。快照没变时面板不会重渲染，
     * 聊天里「正在处理 N 秒」就会停在最后一次渲染的秒数上；每秒推进一次才如实。
     *
     * ⚠️ 这是 `BotPanel` **自己的** state。`TeamPanel` 里也有一个同名变量，但它在另一个
     * 函数作用域里，这里读不到 —— 曾直接引用它，真机上就是
     * `ReferenceError: now is not defined`，整块面板崩进错误边界。
     */
    const [now, setNow] = options.useState(() => Date.now())
    // 并发上限的草稿留在本地：用户敲到一半的快照到达不该冲掉它。
    const [limitDraft, setLimitDraft] = options.useState(() => null)
    // 设置抽屉的草稿与提交中标记（`ui.editor` 只管开不开，内容在本地 —— 敲字不该惊动侧栏）
    const [editorDraft, setEditorDraft] = options.useState(() => null)
    const [editorBusy, setEditorBusy] = options.useState(() => false)
    // 模型目录、默认模型草稿与保存状态（「跟随宿主」的页面）。目录**按需拉取**：
    // 只有打开编辑器或设置页才读一次，正常看概览/群聊不多付一次请求。
    const [modelCatalog, setModelCatalog] = options.useState(() => null)
    const [modelLoading, setModelLoading] = options.useState(() => false)
    const [modelBusy, setModelBusy] = options.useState(() => false)
    const [modelNote, setModelNote] = options.useState(() => '')
    const [modelDraft, setModelDraft] = options.useState(() => null)
    const loadModelCatalog = () => {
      if (modelLoading === true) return
      setModelLoading(true)
      void (async () => {
        const result = await data.client.call('model-catalog', {})
        setModelLoading(false)
        if (result.ok !== true) {
          data.reportError?.(result.error ?? { message: t('error.network') })
          return
        }
        setModelCatalog(result.value ?? {})
        setModelDraft((current) => current ?? defaultDraftOf(result.value))
      })()
    }
    options.useEffect(() => {
      if ((ui.view === 'settings' || ui.editor !== null) && modelCatalog === null && modelLoading !== true) loadModelCatalog()
    }, [ui.view, ui.editor, modelCatalog, modelLoading])
    // 删除是**两段式**（第一次点变成「确认删除？」，4 秒内再点才真删），与 agent-manager 一致：
    // 一次误点不该把整个 Bot 连同它的历史带走。
    const [pendingDelete, setPendingDelete] = options.useState(() => null)
    // 概览里每张卡是否展开任务列表（用户 2026-12-03：默认收起）。展开一张不影响其他卡。
    const [cardExpanded, setCardExpanded] = options.useState(() => ({}))
    // 概览里每张卡的当前页码（botId → page）。翻一张卡不影响其他卡。
    const [cardPage, setCardPage] = options.useState(() => ({}))
    // 清空聊天历史的进行中状态（防连点）。
    const [clearingChat, setClearingChat] = options.useState(() => false)
    // 服务端有没有 `clear-chat`：`list-teams` 的 capabilities 里出现它才显示按钮。
    // 这样后端一上线 op，按钮**自动出现**，前端不用改动。
    const canClearChat = Array.isArray(snapshot.snap?.capabilities)
      && snapshot.snap.capabilities.includes('clear-chat')
    // 群聊输入框的草稿（同样的理由：敲字不该惊动侧栏与轮询）
    const [chatDraft, setChatDraft] = options.useState(() => '')
  // 真实光标位置：@ 补全要靠它判断"@ 后面打了什么"，不能假设光标在末尾。
  const [chatCaret, setChatCaret] = options.useState(() => 0)
  // @ 补全的键盘高亮序号 / 是否被 Esc 收起。两者都只活在聊天视图里。
  const [mentionIndex, setMentionIndex] = options.useState(() => 0)
  const [mentionClosed, setMentionClosed] = options.useState(() => false)
  // 首次使用引导：可收起，收起后记住（用户已经会用了就别再挡着）。
  const [guideOpen, setGuideOpen] = options.useState(() => {
    try {
      return options.storage?.getItem?.('at-guide-dismissed') !== '1'
    } catch {
      return true
    }
  })
    const alive = options.useRef(null)

    options.useEffect(() => {
      alive.current = true
      const unsubscribe = data.subscribe((next) => {
        if (alive.current === true) setSnapshot(next)
      })
      const unsubscribeUi = uiSubscribe((next) => {
        if (alive.current === true) setUi(next)
      })
      void data.start()
      // 秒针：聊天里的「正在处理 N 秒」要靠它增长（快照没变时面板不会重渲染）。
      const tick = options.setIntervalMs ?? 1000
      const timer = typeof options.setTimer === 'function'
        ? options.setTimer(() => {
          if (alive.current === true) setNow(Date.now())
        }, tick)
        : null
      return () => {
        alive.current = false
        unsubscribe()
        unsubscribeUi()
        if (timer !== null && typeof options.clearTimer === 'function') options.clearTimer(timer)
        void data.stop()
      }
    }, [])

    options.useEffect(() => {
      if (typeof ctx.locale?.subscribe !== 'function') return undefined
      return ctx.locale.subscribe(() => {
        if (alive.current === true) setLanguage(languageOf(ctx.locale))
      })
    }, [])

    const t = options.useMemo(() => translator(normalizeLocale(language), LOCALES), [language])
    const inputs = options.useMemo(() => botInputsOf(snapshot.snap, ui), [snapshot.snap, ui])
    /**
     * 只读窗口：**所有写按钮都要藏起来**。
     *
     * 判据是 `list-teams` 给的 `writable`（与写请求的 409 用同一个服务端判据）。以前主面板
     * 完全没读它 —— 只读窗口里「新建 / 编辑 / 删除 / 停止」全都照常显示，点了才回 409，
     * 用户看到的是"点了没反应"。
     */
    const readOnly = snapshot.writable === false
    // 选中的 Bot：点了用点的那一个，没点过用第一个（侧栏第一行与主面板一致）。
    const selected = options.useMemo(
      () => inputs.bots.find((bot) => bot?.id === inputs.botId) ?? inputs.bots[0] ?? null,
      [inputs.bots, inputs.botId],
    )
    const tasks = options.useMemo(() => (Array.isArray(selected?.tasks) ? selected.tasks : []), [selected])
    const layout = options.useMemo(() => taskLayout(tasks, { locale: language }), [tasks, language])
    // 底栏的 Bot 行（与侧栏那次渲染同形；侧栏现在只用图标，所以这是唯一一处）。
    const rows = options.useMemo(
      () => inputs.bots.map((bot) => ({
        bot,
        face: face(bot, 'sm', undefined, h),
        readout: botHeader(bot, { h }),
        summary: botProgressSummary(bot, { locale: language }),
        state: faceStateOf(bot),
        selected: bot?.id === selected?.id,
      })),
      [inputs.bots, selected, language],
    )
    // 并发上限：草稿在本地，读不到草稿时才回落到快照里的值 —— 用户敲到一半的快照到达不会冲掉它。
    const draftValue = limitDraft ?? (Number.isInteger(selected?.maxConcurrentTasks) ? selected.maxConcurrentTasks : inputs.limits.default)
    const limit = options.useMemo(
      () => concurrentLimitField(String(draftValue), inputs.limits, { locale: language }),
      [draftValue, inputs.limits, language],
    )
    const header = options.useMemo(() => (selected === null ? null : botHeader(selected, { locale: language, h })), [selected, language])
    // 概览的卡片：每个 Bot 一张，卡里带自己的任务（已分页）。
    const cardPages = options.useMemo(
      // `now` 传进去：卡片上的「正在处理 N 秒」与聊天里那条用同一个时刻（同一秒不会两个数）。
      () => overviewCards(inputs.bots, { pageOf: cardPage, expandedOf: cardExpanded, locale: language, h, now }),
      [inputs.bots, cardPage, cardExpanded, language, now],
    )
    // 按「队长 / 队员」分组（用户 2026-12-03）。
    const cardGroups = options.useMemo(
      () => groupCards(cardPages, { locale: language }),
      [cardPages, language],
    )
    // 右侧对话当前对应的对象：群聊（null）或某个成员。
  // 「群聊页」默认是群聊；在群聊页里点了某个成员就成了和他的单聊。
  //
  // ★ 必须在 `mention` **之前**声明：下面的 useMemo 会读它（判"是不是私聊"）。
  //   放在后面会撞上 `const` 的暂时性死区 —— 真机踩过：整个面板 ReferenceError。
  const chatTarget = ui.chatBotId ?? null
  const chatBot = chatTarget === null
    ? null
    : (inputs.bots.find((bot) => bot?.id === chatTarget) ?? null)
  // 候选跟着输入框真值走：打了 @Le 就只剩 Lead，打完 "@Lead " 就自然收起。
  // ★ @ 补全**只在群聊里**（用户 2026-12-03：私聊没有 @ 成员这回事 ——
  //   私聊本来就是一对一的，再点名没有意义）。
  const mention = options.useMemo(() => (chatTarget !== null
    ? { open: false, fragment: '', at: -1, items: [], hint: '', active: -1 }
    : mentionPopup({
      bots: inputs.bots, text: chatDraft, caret: chatCaret, locale: language, h, active: mentionIndex,
    })), [inputs.bots, language, chatDraft, chatCaret, mentionIndex, chatTarget])
  const sideRows = options.useMemo(
    () => chatSidebar({ bots: inputs.bots, teamName: snapshot.snap?.team?.name, botId: chatTarget, locale: language, h }),
    [inputs.bots, snapshot.snap, chatTarget, language],
  )
  const mentionOpen = mention.open === true && mentionClosed !== true

  // 输入框要能自己把光标放到"替换完那个 @词 之后"的位置，所以在渲染前建一个 ref。
  const chatInputRef = options.useRef ? options.useRef(null) : { current: null }

  const applyMention = (picked) => {
    const next = insertMention(chatDraft, mention.at, chatCaret, picked.insert)
    setChatDraft(next.text)
    setChatCaret(next.caret)
    setMentionIndex(0)
    setMentionClosed(true)
    // 光标落到插入词之后：下一帧再设，否则 React 还没把新 value 写进 DOM。
    const node = chatInputRef.current
    if (node !== null && node !== undefined && typeof node.setSelectionRange === 'function') {
      options.setTimer?.(() => node.setSelectionRange(next.caret, next.caret), 0)
    }
  }

  /**
   * 清空当前对话窗口的历史（用户要求：群聊中删除历史会话）。
   *
   * 走服务端的 `clear-chat`（真删事件账本里的那些行）：
   * - 群聊：清掉这个团队的群历史；
   * - 私聊：只清掉**和这个人**的那部分（`botId` 传过去，服务端按归属过滤）。
   *
   * 后端还没实现这个 op 时，`data.client.call` 会回 `unknown-op` —— 这里把它
   * **原样报给用户**，而不是假装成功（那会让用户以为删掉了，其实还在）。
   */
  const clearChat = () => {
    if (clearingChat === true) return
    const teamId = snapshot.teamId
    if (typeof teamId !== 'string' || teamId === '') return
    setClearingChat(true)
    void (async () => {
      try {
        const payload = chatTarget === null ? { teamId } : { teamId, botId: chatTarget }
        const result = await data.client.call('clear-chat', payload)
        if (result.ok !== true) {
          const reason = result.error?.message ?? ''
          data.reportError?.({
            message: reason === '' ? t('error.network') : t('bots.chat.clearFailed') + '：' + reason,
          })
          return
        }
        await data.client.bump(teamId)
      } finally {
        setClearingChat(false)
      }
    })()
  }

  const sendChat = () => {
    // 单聊时自动 @ 对方：服务端只认"发到群里"，点名靠正文里的 @。
    const text = directMessageText(chatDraft.trim(), chatBot === null ? null : String(chatBot.name ?? ''))
    if (text === '') return
    // 失败时草稿要还在，所以不在发之前清空。
    const sent = chatDraft
    // 幂等键：每次发送一个新键。服务端强制要求它 —— 少了直接被 400 拒掉，
    // 表现就是"发了没反应"。
    const idempotencyKey = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    void (async () => {
      const teamId = snapshot.teamId
      const payload = typeof teamId === 'string' && teamId !== ''
        ? { teamId, text, idempotencyKey }
        : { text, idempotencyKey }
      const result = await data.client.call('send-user-message', payload)
      if (result.ok !== true) {
        // 失败：草稿还回去，并明确说明为什么没发出去。
        setChatDraft(sent)
        setChatCaret(sent.length)
        const reason = result.error?.message ?? ''
        data.reportError?.({ message: reason === '' ? t('error.network') : t('bots.chat.failed') + '：' + reason })
        return
      }
      setChatDraft('')
      setChatCaret(0)
      setMentionClosed(false)
      if (typeof teamId === 'string' && teamId !== '') await data.client.bump(teamId)
    })()
  }

    /**
     * 一个写 op 的公共出口：`call` →（成功）`bump` 立刻重读一次。
     *
     * ★ 为什么必须有：概览卡的「停止」按钮曾经引用 `run`，但那个 `run` 是 **TeamPanel**
     * （经典视图）里的局部函数 —— 这个组件里根本不存在，真机上是
     * `Uncaught ReferenceError: run is not defined`，点了停止什么也不发生。
     * 与 `now` 是同一个错误：跨组件的局部变量不能"借"。
     */
    const run = (op, body) => {
      const teamId = snapshot.teamId
      if (typeof teamId !== 'string' || teamId === '') return
      void (async () => {
        const result = await data.client.call(op, { teamId, ...body })
        if (result.ok !== true) {
          data.reportError?.(result.error ?? { message: t('error.network') })
          return
        }
        await data.client.bump(teamId)
      })()
    }

    /**
     * 打开编辑器 / 预览 / 删除。三者都按 **botId**，不依赖"当前选中的那个"——
     * Bot 管理页里每张卡都能被独立操作。
     */
    const openEditor = (botId) => {
      setEditorDraft(null)
      uiSelect({ editor: 'edit', editorBotId: typeof botId === 'string' && botId !== '' ? botId : null })
    }
    const openPreview = (botId) => {
      if (typeof botId === 'string' && botId !== '') uiSelect({ previewBotId: botId })
    }
    const removeBot = (botId) => {
      if (typeof botId !== 'string' || botId === '') return
      if (pendingDelete !== botId) {
        setPendingDelete(botId)
        options.setTimer?.(() => setPendingDelete((current) => (current === botId ? null : current)), 4_000)
        return
      }
      setPendingDelete(null)
      void (async () => {
        const teamId = snapshot.teamId
        const result = await data.client.call('delete-bot', typeof teamId === 'string' && teamId !== '' ? { teamId, botId } : { botId })
        if (result.ok !== true) {
          data.reportError?.(result.error ?? { message: t('error.network') })
          return
        }
        if (ui.previewBotId === botId) uiSelect({ previewBotId: null })
        if (ui.botId === botId || ui.chatBotId === botId) uiSelect({ botId: null, chatBotId: null })
        if (typeof teamId === 'string' && teamId !== '') await data.client.bump(teamId)
      })()
    }

    const managerVnode = ui.view === 'bots'
      ? renderBotManager(h, managerCards(inputs.bots, { locale: language, h }), {
        t,
        pendingDelete,
        onCreate: () => {
          setEditorDraft(null)
          uiSelect({ editor: 'new', editorBotId: null })
        },
        onEdit: openEditor,
        onPreview: openPreview,
        onChat: (botId) => uiSelect({ view: 'chat', chatBotId: botId, botId }),
        onDelete: removeBot,
      })
      : null

    const previewVnode = (() => {
      const id = ui.previewBotId
      if (typeof id !== 'string' || id === '') return null
      const model = previewModel(inputs.bots.find((bot) => bot?.id === id), { locale: language, h })
      if (model === null) return null
      return renderBotPreview(h, model, {
        t,
        onClose: () => uiSelect({ previewBotId: null }),
        onEdit: () => {
          uiSelect({ previewBotId: null })
          openEditor(id)
        },
      })
    })()

    /**
     * 诊断视图：运行日志尾部。
     *
     * 数据走 `log-tail` op（只读）。**只在切到诊断页时才拉**，不参与 1 Hz 轮询 ——
     * 日志是排查用的，不该让正常使用多付带宽。
     */
    const [diagRows, setDiagRows] = options.useState(() => null)
    const [diagBusy, setDiagBusy] = options.useState(() => false)
    const loadDiag = () => {
      setDiagBusy(true)
      void (async () => {
        const result = await data.client.call('log-tail', { lines: 200 })
        setDiagBusy(false)
        if (result.ok !== true) {
          data.reportError?.(result.error ?? { message: t('bots.diag.failed') })
          return
        }
        setDiagRows(Array.isArray(result.value?.rows) ? result.value.rows : [])
      })()
    }
    options.useEffect(() => {
      if (ui.view === 'diag' && diagRows === null) loadDiag()
    }, [ui.view])

    const diagVnode = ui.view === 'diag'
      ? h('div', { key: 'diag', className: 'at-diag' }, [
        h('div', { key: 'h', className: 'at-diaghead' }, [
          h('span', { key: 't', className: 'at-diagtitle' }, t('bots.diag.title')),
          h('span', { key: 'hint', className: 'at-diaghint' }, t('bots.diag.hint')),
          h('button', {
            key: 'r',
            type: 'button',
            className: 'at-btn at-btn--ghost at-btn--sm',
            disabled: diagBusy === true,
            'data-testid': 'at-diag-refresh',
            onClick: loadDiag,
          }, t('bots.diag.refresh')),
        ]),
        diagRows === null
          ? h('p', { key: 'loading', className: 'at-body' }, t('bots.diag.empty'))
          : diagRows.length === 0
            ? h('p', { key: 'empty', className: 'at-body' }, t('bots.diag.empty'))
            : h('div', { key: 'rows', className: 'at-diagrows' }, diagRows.slice().reverse().map((row, index) => h('div', {
              key: `${row?.ts ?? 0}-${index}`,
              className: 'at-diagrow at-diagrow--' + String(row?.lvl ?? 'info'),
            }, [
              // 时间（用户 2026-12-04：要能确认"问题出在什么时候"）。本地时间 + 毫秒，
              // 窄面板里也放得下；`ts` 缺失时显示 `—` 而不是空一格。
              h('span', { key: 'ts', className: 'at-diagts' }, formatLogTime(row?.ts)),
              h('span', { key: 'lvl', className: 'at-diaglvl' }, String(row?.lvl ?? '')),
              h('span', { key: 'ev', className: 'at-diagev' }, String(row?.ev ?? '')),
              h('span', { key: 'ctx', className: 'at-diagctx' }, Object.entries(row ?? {})
                .filter(([field]) => !['ts', 'pid', 'lvl', 'ev'].includes(field))
                .map(([field, value]) => `${field}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
                .join(' ')),
            ]))),
      ])
      : null

    /**
     * Bot 设置抽屉（原型 §4）。`ui.editor` 为 null 时整块不出现。
     *
     * 与原型的三处对齐：
     * - **新建时**顶部一条提示：新 Bot 还没有会话，不会占用当前会话；
     * - **并发上限**超范围标红、不夹紧（`concurrentLimitField` 的判据）；
     * - **形象位**三张卡，`initial` 可选，其余两项点了给说明。
     */
    const editorVnode = (() => {
      const mode = ui.editor
      if (mode === null || mode === undefined) return null
      const isNew = mode === 'new'
      // ★ 编辑目标可以是**任意一张卡**（Bot 管理页点的那个），不只是当前选中的 Bot。
      const target = ui.editorBotId === null || ui.editorBotId === undefined
        ? selected
        : (inputs.bots.find((bot) => bot?.id === ui.editorBotId) ?? selected)
      const draft = editorDraft ?? botEditorDraft(isNew ? null : target, inputs.limits, { locale: language })
      const errors = botEditorErrors(draft, inputs.limits, { locale: language })
      const field = concurrentLimitField(draft.limitInput, inputs.limits, { locale: language })
      const canSave = Object.keys(errors).length === 0 && editorBusy !== true
      const setDraft = (patch) => setEditorDraft({ ...draft, ...patch })
      const close = () => {
        setEditorDraft(null)
        setEditorBusy(false)
        uiSelect({ editor: null, editorBotId: null })
      }
      const submit = () => {
        if (!canSave) return
        void (async () => {
          setEditorBusy(true)
          const teamId = snapshot.teamId
          const body = botEditorBody(draft, inputs.limits, { botId: isNew ? '' : target?.id })
          const op = isNew ? 'create-bot' : 'save-bot'
          const result = await data.client.call(op, typeof teamId === 'string' && teamId !== '' ? { teamId, ...body } : body)
          setEditorBusy(false)
          if (result.ok !== true) {
            data.reportError?.(result.error ?? { message: t('error.network') })
            return
          }
          const createdId = typeof result.value?.botId === 'string' ? result.value.botId : target?.id
          close()
          if (typeof teamId === 'string' && teamId !== '') await data.client.bump(teamId)
          if (typeof createdId === 'string' && createdId !== '') uiSelect({ botId: createdId })
        })()
      }

      return h('div', { key: 'editor', className: 'at-scrim', onClick: close }, [
        // 用 div 而不是 aside：既有用例（★ 28）明文禁止面板里出现 <aside> ——
        // 它把 aside 当作"脱离文档流的侧栏"这一危险结构的标记。抽屉只是个右栏，div 即可。
        h('div', {
          key: 'drawer',
          className: 'at-dialog',
          onClick: (event) => event?.stopPropagation?.(),
        }, [
          h('div', { key: 'h', className: 'at-dialog-h' }, [
            h('h3', {}, isNew ? t('bots.editor.titleNew') : t('bots.editor.titleEdit', { name: draft.name })),
            h('button', { key: 'x', type: 'button', className: 'at-btn at-btn--sm at-btn--ghost', onClick: close }, t('bots.editor.close')),
          ]),
          h('div', { key: 'b', className: 'at-dialog-b' }, [
            isNew
              ? h('div', { key: 'hint', className: 'at-notice' }, t('bots.editor.newHint'))
              : null,
            h('label', { key: 'name', className: errors.name === undefined ? 'at-field' : 'at-field at-field--bad' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.name')),
              h('input', {
                type: 'text',
                value: draft.name,
                placeholder: t('bots.editor.namePlaceholder'),
                onChange: (event) => setDraft({ name: event.target.value }),
              }),
            ]),
            errors.name === undefined ? null : h('p', { key: 'nameErr', className: 'at-field-error' }, errors.name),
            h('label', { key: 'role', className: 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.role')),
              h('input', {
                type: 'text',
                value: draft.role,
                placeholder: t('bots.editor.rolePlaceholder'),
                onChange: (event) => setDraft({ role: event.target.value }),
              }),
            ]),
            h('label', { key: 'persona', className: 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.persona')),
              h('textarea', {
                rows: 4,
                value: draft.persona,
                placeholder: t('bots.editor.personaPlaceholder'),
                onChange: (event) => setDraft({ persona: event.target.value }),
              }),
            ]),
            h('label', { key: 'instructions', className: 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.instructions')),
              h('textarea', {
                rows: 3,
                value: draft.instructions,
                placeholder: t('bots.editor.instructionsPlaceholder'),
                onChange: (event) => setDraft({ instructions: event.target.value }),
              }),
            ]),
            h('p', { key: 'instructionsHint', className: 'at-field-label' }, t('bots.editor.instructionsHint')),
            /**
             * ★ 能力（用户 2026-12-05）：勾选式，id 来自能力目录。
             *
             * 不给 Bot 配能力，它跑起来只有三个 `team_*` 工具 —— 和别的 Bot 没有任何区别。
             * 这里列的是**服务端认的**那套 id（`CAPABILITY_IDS`），打错一个就会被
             * `save-bot` 拒（报 `unknown`），所以不用手打。
             */
            h('div', { key: 'capabilities', className: 'at-field' }, [
              h('span', { className: 'at-field-label' }, t('bots.editor.capabilities')),
              h('div', { key: 'chips', className: 'at-chips' }, CAPABILITY_IDS.map((id) => {
                const picked = Array.isArray(draft.capabilities) && draft.capabilities.includes(id)
                return h('label', {
                  key: id,
                  className: 'at-chip' + (picked ? ' at-chip--on' : ''),
                }, [
                  h('input', {
                    key: 'c',
                    type: 'checkbox',
                    checked: picked,
                    'data-testid': 'at-editor-cap-' + id,
                    onChange: () => {
                      const current = Array.isArray(draft.capabilities) ? draft.capabilities : []
                      setDraft({
                        capabilities: picked ? current.filter((item) => item !== id) : [...current, id],
                      })
                    },
                  }),
                  h('span', { key: 'l' }, id),
                ])
              })),
              h('p', { key: 'hint', className: 'at-field-label' }, t('bots.editor.capabilitiesHint')),
            ]),
            h('label', { key: 'skills', className: 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.skills')),
              h('input', {
                type: 'text',
                value: Array.isArray(draft.skills) ? draft.skills.join(', ') : '',
                placeholder: t('bots.editor.skillsPlaceholder'),
                'data-testid': 'at-editor-skills',
                onChange: (event) => setDraft({
                  skills: String(event.target.value ?? '')
                    .split(/[,，]/u)
                    .map((item) => item.trim())
                    .filter((item) => item !== ''),
                }),
              }),
            ]),
            h('label', { key: 'deny', className: 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.denyTools')),
              h('input', {
                type: 'text',
                value: draft.denyToolsText ?? '',
                placeholder: t('bots.editor.denyToolsPlaceholder'),
                'data-testid': 'at-editor-deny',
                onChange: (event) => setDraft({ denyToolsText: String(event.target.value ?? '') }),
              }),
            ]),
            h('label', { key: 'model', className: 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.model')),
              h('select', {
                key: 's',
                value: draft.model,
                'data-testid': 'at-editor-model',
                onChange: (event) => setDraft({ model: event.target.value }),
              }, botModelChoices(modelCatalog, draft.model, { locale: language }).map((choice) => h('option', {
                key: choice.value,
                value: choice.value,
              }, choice.label))),
            ]),
            h('p', { key: 'modelHint', className: 'at-field-label' }, t('bots.editor.modelHint')),
            h('label', { key: 'limit', className: field.bad ? 'at-field at-field--bad' : 'at-field' }, [
              h('span', { key: 'l', className: 'at-field-label' }, t('bots.editor.limit')),
              h('input', {
                type: 'number',
                min: String(inputs.limits.min),
                max: String(inputs.limits.max),
                value: draft.limitInput,
                onChange: (event) => setDraft({ limitInput: event.target.value }),
              }),
            ]),
            h('p', { key: 'limitHint', className: field.bad ? 'at-field-error' : 'at-field-label' }, field.hint),
            h('div', { key: 'face', className: 'at-field' }, [
              h('span', { className: 'at-field-label' }, t('bots.editor.face')),
              h('div', { className: 'at-facepick' }, faceOptions({ locale: language }).map((option) => h('button', {
                key: option.kind,
                type: 'button',
                className: 'at-facepick-item' + (draft.faceKind === option.kind ? ' at-facepick-item--on' : ''),
                'aria-pressed': draft.faceKind === option.kind ? 'true' : 'false',
                onClick: () => setDraft({ faceKind: option.kind }),
              }, [
                h('span', { key: 'i', className: 'at-facepick-icon', 'aria-hidden': 'true' }, option.icon),
                h('span', { key: 'l' }, option.label),
                option.ready ? null : h('span', { key: 's', className: 'at-badge' }, t('bots.face.soon')),
              ]))),
              h('p', { className: 'at-field-label' }, t('bots.editor.faceHint')),
            ]),
          ]),
          h('div', { key: 'f', className: 'at-dialog-f' }, [
            h('button', { key: 'c', type: 'button', className: 'at-btn at-btn--sm at-btn--ghost', onClick: close }, t('bots.editor.cancel')),
            h('button', {
              key: 's',
              type: 'button',
              className: 'at-btn at-btn--sm at-btn--primary',
              disabled: !canSave,
              onClick: submit,
            }, editorBusy === true ? t('bots.editor.saving') : (isNew ? t('bots.editor.create') : t('bots.editor.save'))),
          ]),
        ]),
      ])
    })()


    if (header === null) {
      // ★ 一个 Bot 都没有时**也要能建**。以前这里只回一句空态，把「+ 新建 Bot」一起挡掉了：
      //   全新安装的用户第一屏就是死胡同。
      return h('section', { className: 'at-panel at-panel--bots' }, [
        h('div', { key: 'stack', className: 'at-stack' }, [
        h('div', { key: 'views', className: 'at-viewtabs at-viewtabs--top', role: 'tablist' }, (
          viewEntries('bots', { locale: language })
        ).map((view) => h('button', {
          key: view.id,
          type: 'button',
          role: 'tab',
          className: 'at-viewtab' + (view.id === 'bots' ? ' at-viewtab--on' : ''),
          'aria-selected': view.id === 'bots' ? 'true' : 'false',
          onClick: () => uiSelect({ view: view.id }),
        }, [
          h('span', { key: 'icon', 'aria-hidden': 'true' }, view.icon),
          h('span', { key: 'label' }, view.label),
        ]))),
        renderBotManager(h, [], {
          t,
          onCreate: () => uiSelect({ editor: 'new', editorBotId: null }),
        }),
        h('p', { key: 'empty', className: 'at-body' }, t('bots.empty')),
        ]),
        editorVnode,
      ])
    }

    return h('section', { className: 'at-panel at-panel--bots' }, [
      h('div', { key: 'stack', className: 'at-stack' }, [
      // ★ 视图 tab（概览 / 任务 / 群聊 / 设置）——**在主面板里**，不在左侧全局菜单里。
      //   左侧菜单是 DSH 的宿主导航（插件、插件市场、Agent 管理…），插件不该往里塞自己的
      //   二级导航：那会让宿主菜单变长，而且用户点它时人已经在这个面板里了。
      h('div', { key: 'views', className: 'at-viewtabs at-viewtabs--top', role: 'tablist' }, (
        viewEntries(ui.view, { locale: language })
      ).map((view) => h('button', {
        key: view.id,
        type: 'button',
        role: 'tab',
        className: 'at-viewtab' + (view.selected === true ? ' at-viewtab--on' : ''),
        'aria-selected': view.selected === true ? 'true' : 'false',
        onClick: () => uiSelect({ view: view.id }),
      }, [
        h('span', { key: 'icon', 'aria-hidden': 'true' }, view.icon),
        h('span', { key: 'label' }, view.label),
      ]))),
      // ★ 顶部头卡已移除（用户 2026-12-03：和下面的 Bot 卡片重复）。
      //   概览里每张卡自己带名字 / 角色 / 人设 / 并发读数，这里再来一块就是冗余。
      // 用法引导：只在「概览」里出现，说得**具体到能照着做**（点哪里、打什么）。
      ui.view === 'home' && guideOpen
        ? h('div', { key: 'guide', className: 'at-guide' }, [
        h('div', { key: 'h', className: 'at-guide-head' }, [
        h('span', { key: 'title', className: 'at-guide-title' }, t('bots.guide.title')),
        h('button', {
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm',
          'data-testid': 'at-guide-dismiss',
          onClick: () => {
            setGuideOpen(false)
            try {
              options.storage?.setItem?.('at-guide-dismissed', '1')
            } catch { /* 隐私模式没有 storage，忽略 */ }
          },
        }, t('bots.guide.dismiss')),
        ].filter(Boolean)),
        h('p', { key: 'lead', className: 'at-guide-lead' }, t('bots.guide.lead')),
        h('ol', { key: 'steps', className: 'at-guide-steps' }, [1, 2, 3].map((n) =>
          h('li', { key: String(n) }, t('bots.guide.step' + n)))),
        h('p', { key: 'rule', className: 'at-guide-rule' }, t('bots.guide.rule')),
      ])
        : null,
      // ★ 概览 = **每个 Bot 一张卡**（用户 2026-12-03 要求，任务页已合并进来）。
      //
      //   原来的「概览（只看选中 Bot）+ 任务（跨 Bot 分组）」两页内容大部分重复，
      //   现在一屏看完所有 Bot 和它们各自的任务。
      ui.view === 'home'
        ? h('div', { key: 'cards0', className: 'at-cardshead' }, [
          h('span', { key: 't', className: 'at-cardstitle' }, t('bots.cards.title', { n: cardPages.length })),
          readOnly ? null : h('button', {
            key: 'add',
            type: 'button',
            className: 'at-btn at-btn--ghost at-btn--sm',
            'data-testid': 'at-new-bot',
            onClick: () => uiSelect({ editor: 'new', editorBotId: null }),
          }, [h('span', { key: 'i', 'aria-hidden': 'true', className: 'at-btnicon' }, IconPlus(h, { size: '13px' })), h('span', { key: 'l' }, t('bots.add'))]),
        ])
        : null,
      ui.view === 'home'
        ? h('div', { key: 'cards', className: 'at-cards' }, cardGroups.map((group) => h('section', {
          key: group.group,
          className: 'at-cardgroup',
          'data-group': group.group,
        }, [
          h('h3', { key: 'h', className: 'at-cardgrouptitle' }, group.title),
          h('div', { key: 'g', className: 'at-cardsgrid' }, group.cards.map((card) => botCard(h, card, {
            t,
            readOnly,
            onPage: (botId, page) => setCardPage((prev) => ({ ...prev, [botId]: page })),
            onToggle: (botId) => setCardExpanded((prev) => ({ ...prev, [botId]: prev[botId] !== true })),
            // 概览卡上的「正在处理」：点一下直接进这个 Bot 的私聊看它做到哪一步。
            onActivity: (botId) => uiSelect({ view: 'chat', chatBotId: botId, botId }),
            onStop: (taskId) => run('cancel-task', { taskId }),
            onGoChat: () => uiSelect({ view: 'chat' }),
            onEdit: openEditor,
            onPreview: openPreview,
          }))),
        ])))
        : null,
      // 诊断：直接渲染运行日志尾部。用户报"发了没回复"时，这是唯一能自己看的地方
      // （控制台日志在宿主里看不到，文件日志要人去翻盘）。
      ui.view === 'diag' ? diagVnode : null,
      // ★ Bot 管理：创建 / 编辑 / 预览 / 删除 / 单聊。与概览分开，因为"看状态"与"改配置"
        //   挤在一页里，按钮会把任务看板挤得没地方。
      managerVnode,
      ui.view === 'home'
        ? h('div', { key: 'botnote', className: 'at-notice at-notice--info' }, [
          h('span', { key: 'i', 'aria-hidden': 'true' }, 'i'),
          h('div', { key: 'b' }, [
            h('b', { key: 't' }, t('bots.note.title', { name: header.name })),
            h('br', { key: 'br' }),
            h('span', { key: 'd', className: 'at-notedim' }, t('bots.note.body', { running: header.readout.running })),
          ]),
        ])
        : null,
      // 默认模型：所有「跟随宿主」的 Bot 实际跑的模型。改的是宿主设置（`agentDefaultModel`），
      // 不是某个 Bot —— 所以放在设置页最上面，与下面的"这个 Bot 的并发上限"分开。
      ui.view === 'settings'
        ? renderModelSettings(h, {
          catalog: modelCatalog,
          draft: modelDraft,
          loading: modelCatalog === null || modelLoading === true,
          busy: modelBusy,
          note: modelNote,
        }, {
          t,
          locale: language,
          onPick: (provider, model) => setModelDraft((current) => {
            const providerRow = modelCatalog?.providers?.find?.((row) => row?.id === provider)
            const first = Array.isArray(providerRow?.models) ? providerRow.models[0]?.id : ''
            return { provider, model: model === '' ? (first ?? '') : model }
          }),
          onSave: (provider, model) => {
            if (provider === '' || model === '') return
            setModelBusy(true)
            setModelNote('')
            void (async () => {
              const result = await data.client.call('save-default-model', { provider, model })
              setModelBusy(false)
              if (result.ok !== true) {
                data.reportError?.(result.error ?? { message: t('error.network') })
                return
              }
              // 宿主回读了才算真正生效；没回读时说清楚"可能要重启"。
              setModelCatalog((current) => ({
                ...(current ?? {}),
                defaultSelection: result.value?.defaultSelection ?? { provider, model },
              }))
              setModelNote(result.value?.applied === true ? t('bots.model.saved') : (result.value?.message ?? t('bots.model.pending')))
            })()
          },
        })
        : null,
      // 并发上限：**标红 + 说清范围与实际值，绝不静默夹紧**（改的是草稿，不是快照）。
      // 只在「设置」视图里出现 —— 它是配置，不该混在概览里。
      ui.view === 'settings'
        ? h('div', { key: 'limit', className: 'at-form' }, [
        // 标题要说清"改的是谁"：以前只写「并发任务上限」，而下面的字段标签又写了一遍同一句，
        // 用户看到两个一样的标题、也看不出改的是哪个 Bot（真机截图）。
        h('h3', { key: 't', className: 'at-form-title' }, t('bots.limit.heading', { name: header.name })),
        // 标题已经写了字段名与是哪个 Bot；字段标签只说明单位，避免同一句出现两次。
        h('label', { key: 'f', className: limit.fieldClass }, [
          h('span', { key: 'l', className: 'at-field-label' }, t('bots.limit.unit')),
          h('input', {
            type: 'number',
            min: String(inputs.limits.min),
            max: String(inputs.limits.max),
            value: limit.value,
            onChange: (event) => setLimitDraft(event.target.value),
          }),
        ]),
        h('p', { className: limit.bad ? 'at-field-error' : 'at-field-label' }, limit.hint),
        // 确认按钮：**只有合法值才发**。超范围时前端不夹紧、也不偷偷改成合法值 ——
        // 用户看到的是自己填的 99 + 一句"请填 1–16"，改对了再点。服务端那份校验是第二道闸。
        h('div', { className: 'at-form-actions' }, [
          h('button', {
            type: 'button',
            className: 'at-btn at-btn--sm',
            disabled: limit.bad,
            onClick: () => {
              if (limit.bad) return
              void (async () => {
                const teamId = snapshot.teamId
                const botId = typeof selected?.id === 'string' ? selected.id : ''
                if (typeof teamId !== 'string' || teamId === '' || botId === '') return
                const result = await data.client.call('save-bot', { teamId, botId, maxConcurrentTasks: limit.parsed })
                if (result.ok !== true) {
                  data.reportError?.(result.error)
                  return
                }
                setLimitDraft(null)
                await data.client.bump(teamId)
              })()
            },
          }, t('form.submit')),
        ]),
        ])
        : null,
      // 群聊视图：消息列表 + 输入框 + @ 补全（原型 §5）。
      ui.view === 'chat'
        ? (() => {
          const all = chatMessages(snapshot.snap?.chat, { bots: inputs.bots, h })
          // 单聊只留这个 Bot 说的 + 系统行；群聊全都要。
          const messages = all.filter((message) => messageVisibleIn(message, chatTarget))
          /**
           * 「谁正在处理」状态条（用户 2026-12-04：像 DSH 子 Agent 对话一样，在对话里看到
           * Agent 的处理状态）。数据来自快照里开放的 `chat` 任务 —— 也就是"我这句话还没答完"。
           * 单聊只显示那个 Bot 的；群聊显示所有还欠着回复的。
           */
          const activityRows = (Array.isArray(inputs.bots) ? inputs.bots : [])
            .map((bot) => botActivity(bot, { locale: language, h, now }))
            .filter((row) => row !== null)
            .filter((row) => chatTarget === null || chatTarget === undefined || row.id === chatTarget)
          return h('div', { key: 'chat', className: 'at-chatpane' }, [
            // ---- 左栏：团队数 → 团队群聊（每团队一条）→ 私聊（每人一条）----
            h('div', { key: 'side', className: 'at-chatside' }, [
              // 顶部：多少个团队（用户要求）。
              h('div', { key: 'tc', className: 'at-chatsideteam' }, sideRows.teamCountText),
              // ① 团队群聊
              h('div', { key: 'gh', className: 'at-chatsec' }, sideRows.groupTitle),
              h('div', { key: 'groups', className: 'at-chatsiderows' }, sideRows.groups.map((row) => h('button', {
                key: row.id,
                type: 'button',
                className: 'at-chatsiderow' + (row.selected === true ? ' at-chatsiderow--on' : ''),
                'aria-current': row.selected === true ? 'true' : undefined,
                'data-testid': 'at-chat-group',
                onClick: () => uiSelect({ chatBotId: null, botId: null }),
              }, [
                h('span', { key: 'icon', 'aria-hidden': 'true', className: 'at-btnicon' }, IconChat(h, { size: '15px' })),
                h('span', { key: 'b', className: 'at-chatsiderowbody' }, [
                  h('span', { key: 'n', className: 'at-chatsiderowname' }, row.name),
                  h('span', { key: 's', className: 'at-chatsiderowsub' }, row.sub),
                ]),
              ]))),
              // ② 私聊
              h('div', { key: 'dh', className: 'at-chatsec' }, sideRows.dmTitle),
              h('div', { key: 'dms', className: 'at-chatsiderows' }, sideRows.dms.map((row) => h('button', {
                key: row.id,
                type: 'button',
                className: 'at-chatsiderow' + (row.selected === true ? ' at-chatsiderow--on' : ''),
                'aria-current': row.selected === true ? 'true' : undefined,
                'data-testid': 'at-chat-dm',
                // 点某人 = 和他的私聊。
                onClick: () => uiSelect({ chatBotId: row.id, botId: row.id }),
              }, [
                row.face,
                h('span', { key: 'b', className: 'at-chatsiderowbody' }, [
                  h('span', { key: 'n', className: 'at-chatsiderowname' }, row.name),
                  h('span', { key: 's', className: 'at-chatsiderowsub' }, row.sub),
                ]),
                row.full === true ? h('span', { key: 'f', className: 'at-badge at-badge--warn at-badge--xs' }, t('bots.full')) : null,
              ].filter((part) => part !== null)))),
            ]),
            // ---- 右栏：消息 + 输入框 + @ 补全 ----
            h('div', { key: 'main', className: 'at-chatmain' }, [
              h('div', { key: 'title', className: 'at-chattitle' }, [
                h('span', { key: 't' }, chatBot === null
                  ? t('bots.chat.groupName')
                  : t('bots.chat.directTitle', { name: String(chatBot.name ?? '') })),
                // ★ 清空历史（用户要求：群聊中删除历史会话）。
                //
                //   ⚠️ 服务端 `clear-chat` op 尚未实现（后端由别的 Agent 接手）。
                //   服务端就绪前**不显示**这个按钮：宁可暂时没有入口，也不给一个点了必然
                //   失败的按钮 —— 那比没有更糟。`canClearChat` 由装配层在 op 存在时置 true。
                canClearChat === true
                  ? h('button', {
                    key: 'clear',
                    type: 'button',
                    className: 'at-btn at-btn--ghost at-btn--sm at-chatclear',
                    'data-testid': 'at-chat-clear',
                    disabled: clearingChat === true,
                    onClick: () => clearChat(),
                  }, clearingChat === true ? t('bots.chat.clearing') : t('bots.chat.clear'))
                  : null,
              ].filter((part) => part !== null)),
              // ★ @ 候选列表放在**顶部**（用户 2026-12-05：@ 时把 Agent 列表放在上面）。
              //
              //   以前它在输入框正上方，长对话时会被消息列表挤到很下面、还要往下找。
              //   用户要的是"一打 @，候选就在上面看得到"。所以渲染在标题下面 —— 那是
              //   `chatmain` 里最靠顶的位置，且**不覆盖**消息列表（它是流内元素，不是浮层，
              //   所以不会挡住正在看的消息）。
              mentionOpen
                ? h('div', { key: 'mention', className: 'at-mentionpop at-mentionpop--top' }, [
                  ...mention.items.map((item, index) => h('button', {
                    // 高亮与键盘共用一个来源（mention.active），"看到的"就是"回车会选的"。
                    className: 'at-mentionitem' + (index === mention.active ? ' at-mentionitem--on' : ''),
                    onMouseEnter: () => setMentionIndex(index),
                    key: item.id,
                    type: 'button',
                    onClick: () => applyMention(item),
                  }, [item.face, h('span', {}, item.name), h('span', { className: 'at-badge' }, item.badge)])),
                  h('p', { className: 'at-mentionhint' }, mention.hint),
                ])
                : null,
              messages.length === 0
                ? h('div', { key: 'empty', className: 'at-chatguide' }, [
                  h('div', { key: 't', className: 'at-chatguide-title' }, t('bots.chat.guideTitle')),
                  h('p', { key: 's', className: 'at-chatguide-sub' }, chatBot === null
                    ? t('bots.chat.guideSub')
                    : t('bots.chat.guideDirect', { name: String(chatBot.name ?? '') })),
                  h('div', { key: 'tryh', className: 'at-chatguide-trytitle' }, t('bots.chat.tryTitle')),
                  // ★ 三条用例**可点击**：点一下填进输入框（用户要求：不自动发送，让用户改完再发）。
                  h('ul', { key: 'try', className: 'at-chatguide-list' }, [1, 2, 3].map((n) => h('li', {
                    key: String(n),
                  }, h('button', {
                    type: 'button',
                    className: 'at-tryitem',
                    'data-testid': 'at-chat-try-' + n,
                    onClick: () => {
                      setChatDraft(t('bots.chat.try' + n))
                      setChatCaret(t('bots.chat.try' + n).length)
                      setMentionClosed(false)
                      // 填完把焦点交还输入框，用户可以直接接着改 / 回车发送。
                      const node = chatInputRef.current
                      if (node !== null && node !== undefined && typeof node.focus === 'function') node.focus()
                    },
                  }, t('bots.chat.try' + n))))),
                ])
                : h('div', { key: 'list', className: 'at-chatlist' }, messages.map((message) => (
                  message.kind === 'system'
                    ? h('p', { key: message.id, className: 'at-chatsys' }, message.text)
                    // ★ 左右分边（用户 2026-12-03 要求）：**Bot 在左，用户在右**。
                    //   `.at-msg--own` 负责镜像：grid 列顺序反过来 + 气泡自己那侧收角。
                    : h('div', {
                      key: message.id,
                      className: 'at-msg' + (message.own === true ? ' at-msg--own' : ''),
                    }, [
                      h('div', { key: 'a', className: 'at-msgavatar' }, message.own === true
                        ? h('span', { key: 'me', className: 'at-msgme' }, t('bots.chat.meShort'))
                        : h('span', { key: 'face', className: 'at-cardface' }, message.face)),
                      h('div', { key: 'b', className: 'at-msgbody' }, [
                        // 自己的消息：头像上已经写了「我」，再挂一行「我」就是同一个字并排出现
                        // 两次（真机渲染实测）。只留头像。
                        message.own === true ? null : h('div', { key: 'w', className: 'at-msgwho' }, message.who),
                        h('div', { key: 't', className: 'at-msgbubble' }, message.text),
                      ]),
                    ])
                )).concat(activityRows.map((row) => h('div', {
                  // 状态条不是消息：它不占「谁说了什么」，只在对话尾部说明"还在处理"。
                  key: 'activity-' + row.id,
                  className: 'at-activity at-activity--' + String(row.state ?? 'running'),
                  'data-testid': 'at-chat-activity-' + row.id,
                }, [
                  // 顺序（用户 2026-12-04）：头像 → 名字/状态 → 计时 → **转圈图标最后**。
                  h('span', { key: 'name', className: 'at-activityname' }, row.face),
                  h('span', { key: 't', className: 'at-activitytext' }, row.text),
                  row.detail === '' ? null : h('span', { key: 'd', className: 'at-activitytime' }, row.detail),
                  row.state === 'error' || row.state === 'done'
                    ? null
                    : h('span', { key: 'dots', className: 'at-activitydots', 'aria-hidden': 'true' }, [
                      h('i', { key: '1' }), h('i', { key: '2' }), h('i', { key: '3' }),
                    ]),
                ].filter((part) => part !== null))))),
              h('div', { key: 'compose', className: 'at-chatcompose' }, [
                h('input', {
                  key: 'input',
                  type: 'text',
                  ref: chatInputRef,
                  value: chatDraft,
                  placeholder: chatBot === null
                    ? t('bots.chat.placeholder')
                    : t('bots.chat.directPlaceholder', { name: String(chatBot.name ?? '') }),
                  // 每次改输入都复位：候选重新按新文本算，Esc 的收起状态失效。
                  onChange: (event) => {
                    setChatDraft(event.target.value)
                    const caret = event.target.selectionStart
                    setChatCaret(typeof caret === 'number' ? caret : event.target.value.length)
                    setMentionIndex(0)
                    setMentionClosed(false)
                  },
                  onKeyDown: (event) => {
                    const act = chatKeyAction(event, { open: mentionOpen, items: mention.items, active: mention.active })
                    if (act === null) return
                    event.preventDefault()
                    if (act.action === 'mention-next') setMentionIndex(act.index)
                    else if (act.action === 'mention-prev') setMentionIndex(act.index)
                    else if (act.action === 'mention-pick') applyMention(act.item)
                    else if (act.action === 'mention-close') setMentionClosed(true)
                    else if (act.action === 'send') sendChat()
                  },
                }),
                h('button', {
                  key: 'send',
                  type: 'button',
                  className: 'at-btn at-btn--primary at-sendbtn',
                  'data-testid': 'at-chat-send',
                  disabled: chatDraft.trim() === '',
                  onClick: () => sendChat(),
                }, t('bots.chat.send')),
              ]),
            ]),
          ])
        })()
        : null,
      // ★ 底部「我的 Bots」已移除（用户 2026-12-03：概览里每张卡就是 Bot，底部再列一遍重复）。
      //   新建 Bot 的入口移到概览页顶部（见 cards 区）。
      ]),
      // ---- Bot 设置弹窗（原型 §4 `openBotEditor`）--------------------------------------
      // 新建与编辑同一张表：`ui.editor` 为 `{ mode: 'new' | 'edit' }` 时打开。
      // 弹窗与内容叠在同一个 grid 格子里（`at-scrim`），所以它放最外层、与内容共存。
      editorVnode,
      previewVnode,
    ])
  }

  // ---- 幂等（见 `apply()` 的 JSDoc）---------------------------------------------------------
  // 守卫在这里**同步**置位：第二次 `apply()`（宿主对同一条 entry 反复 `create()`）应当在
  // 任何 effect 再跑一遍之前就拿到同一对组件，而不是再往 slot 表里声明一遍。
  const components = { Panel, PanelIcon, BotPanel, BotSidebar }
  SLOT_OWNER.set(ctx, components)
  /**
   * 语言绑定：与 `vyra-agent-manager` 的 `t = ctx.locale.bind(NS)` 同一个写法。宿主按 ns 缓存
   * 同一个 `t`，而 `label` 在宿主解析时才调用它，所以语言一变侧栏标题就跟着变。
   */
  const t = ctx.locale.bind(NS)
  /**
   * 注册**一组** slot 组件。用哪一组由 `viewMode()` 决定：一次 `apply()` 只能注册一组，因为
   * 侧栏行按 `id` 寻址、主面板按 `key` 寻址 —— 两组同名会在侧栏出现两行，且点哪个都开
   * 同一个主面板（宿主 `AppFrame` 用 `entryKey === panelId` 找面板）。
   *
   * 缺省是 `bots`（先列 Bot，`BotPanel` / `BotSidebar`，M5 的交付形态）；只有显式
   * `{ view: 'classic' }` 才换成旧名册视角（`Panel` / `PanelIcon`）。
   * `Panels` 走真机后再按快照里有没有 `bots` 字段自动切换 —— 那时只需要
   * 把 `viewMode` 判据换成"快照带 bots"，两处组件都不用动。
   */
  const mode = viewMode(options)
  const MainPanel = mode === 'bots' ? BotPanel : Panel
  /**
   * 侧栏**只用图标行**，与 DSH 其他菜单项（插件 / 插件市场 / Agent 管理…）保持一致。
   *
   * 之前 Bot 视图把整个 Bot 列表塞进侧栏，于是那一行比别的菜单高出一截、还带运行读数 ——
   * 用户的原话是"和其他左侧菜单一样只显示图标和名称即可"。Bot 列表与运行状态现在
   * 放在**主面板输入框下方的底栏**（`.at-botdock`），离操作更近。
   *
   * `BotSidebar` 仍导出给用例与将来的"侧栏展开"形态用，但真机不再注册它。
   */
  const SideIcon = PanelIcon
  const declare = () => {
    ctx.slots.inject(SLOT_SIDEBAR, () => ctx.slots.register({
      name: SLOT_SIDEBAR,
      id: PANEL_ID,
      // 侧栏顺序：agent-manager 是 5。团队面板排它后面一格，不和它抢。
      order: 6,
      // 函数，不是字符串：宿主 `resolveSlotLabel(…)` 每次都问一次，语言一变标题就变。
      label: () => t('app.title'),
    }, SideIcon))
    // `key` 与侧栏的 `id` 同值（PANEL_KEY === PANEL_ID）：宿主点侧栏行时把 `activePanelId`
    // 设成 id，再用它当 `main` 的 entryKey 找面板。两者不同名 → 点了什么都出不来。
    ctx.slots.inject(SLOT_MAIN, () => ctx.slots.register({
      name: SLOT_MAIN,
      key: PANEL_KEY,
    }, MainPanel))
  }

  // 语义同 agent-manager 的 `ctx.effect(() => ctx.locale.register(...), …)`：声明生命周期里
  // 建描述符、卸载时由 Cordis 一起撤掉。两个 inject 都在回调的同步路径里发生。
  //
  // ⚠️ **`locale.register` 对同一个 ns 的同一语言只能成功一次**：宿主 `LocaleRuntime.register`
  // 第二次会**抛** `locale namespace "…" already has locale "zh"`。而宿主对同一条 entry 会多次
  // `apply()`（预创建一次、`reconcile` 再一次，且**每次的 ctx 都是新的 fiber ctx**），所以
  // - 按 `ctx` 记忆没有用（每次都是新对象，守卫永远 miss —— 真机实测 2026-12-02）；
  // - 正确的判据是"**这个 ns 在宿主里是否已经注册过**"，与 ctx 无关。
  //
  // 两层防：① 先问宿主快照里有没有这个 ns，有就跳过；② 真注册时只吞"已经存在"这一种错误，
  // 其它（例如宿主接口变了）照抛 —— 别把真故障静默吞掉。
  ensureDictionaries(ctx)
  ctx.effect(() => declare(), 'agent-team: slots')

  /**
   * 样式（task 28）：**必须**自己注入 —— 宿主不会替客户端插件加载任何样式表。
   *
   * `installStyles()` 往 `document.head` append 一个**不带** `data-plugin` 的 `<style>`；
   * 宿主 `dsh-client-modules` 的 `claimStyles()` 会把"本 bundle 执行期间新出现的未标记
   * `<style>`"标记成 entry 自己的 id，`removeOwnedStyles(id)` 才删得掉它。所以这里不写
   * attribute。
   *
   * 放在**自己的 `ctx.effect`** 里（而不是塞进上面那个）：样式与 slot 声明的生命周期互不
   * 牵连 —— 一个是外观、一个是功能，一个失败/重建不该带走另一个。返回的 dispose 由 Cordis
   * 收起；`installStyles()` 对 Node（没有 `document`）返回 `undefined`，`ctx.effect` 接受
   * 非函数的返回值（同 cordis `_execute`：只把同步函数返回当 disposer）。
   */
  ctx.effect(() => installStyles(options.document), 'agent-team: stylesheet')

  // **Never return the component pair.** cordis reads a plugin's return value as an effect
  // (`Fiber._execute`): a function, `undefined`/`null`, a thenable or an iterable are accepted, and
  // anything else throws `TypeError: Invalid effect` — which leaves the fiber stuck at `loading`.
  // The components are in the slot registry (that is what the host renders); nobody reads this.
  return undefined
}

/**
 * 已经装过的 ctx → 它的那对组件（同一个 ctx 第二次 `apply()` 直接拿回它，不再声明一次）。
 * 按 ctx 键而不是一个全局布尔：多个 ctx（同一页面里的多份装配、用例）互不干扰。
 *
 * @type {WeakMap<object, { Panel: Function, PanelIcon: Function }>}
 */
const SLOT_OWNER = new WeakMap()

/**
 * 把面板词典注册进宿主，**幂等到"这个 ns 已经存在"为止**。
 *
 * 为什么不能用 `WeakSet<ctx>` 记（我第一版就是这么写的，真机证明它永远 miss）：宿主每次
 * `apply()` 给的 `ctx` 都是**新的 fiber ctx**，按 ctx 记忆等于没记。
 *
 * 判据与 ctx 无关，是"**这个 locale 命名空间在宿主里有没有**"：
 *
 * 1. 先问 `ctx.locale.getSnapshot()`：宿主自己跨 apply 保存 `locales`，里面有 `NS` 就跳过；
 * 2. 真要注册时，只吞"已经存在"这一类错误（宿主文案 / 重复注册），**其它照抛** ——
 *    把真故障静默吞掉比重复注册更糟。
 *
 * @param {object} ctx - 带 `locale` 服务的插件上下文。
 * @returns {'skipped' | 'registered' | 'already'}
 */
export function ensureDictionaries(ctx) {
  const locale = ctx?.locale
  if (typeof locale?.register !== 'function') return 'skipped'
  if (typeof locale.getSnapshot === 'function') {
    try {
      const snapshot = locale.getSnapshot()
      const known = Array.isArray(snapshot?.locales) ? snapshot.locales : []
      if (known.includes(NS)) return 'skipped'
    } catch {
      // 快照读不出来就退回下面那次"注册 + 只吞已存在"的路径；这里不该因此让面板不出现。
    }
  }
  try {
    locale.register(NS, { zh: LOCALES.zh, en: LOCALES.en })
    return 'registered'
  } catch (error) {
    const message = String(error?.message ?? error)
    if (/already has locale/u.test(message) || /already registered/u.test(message)) return 'already'
    throw error
  }
}

/** 面板导出的杂项（用例用；宿主不用）。 */
export const __internal = Object.freeze({
  SLOT_SIDEBAR,
  SLOT_MAIN,
  PANEL_ID,
  PANEL_KEY,
  TEAMS_REFRESH_MS,
  badgeClass,
  LOCALE_KEYS,
  dictionaryOf,
  languageOf,
  localeUsable,
  slotsUsable,
  installStyles,
})
