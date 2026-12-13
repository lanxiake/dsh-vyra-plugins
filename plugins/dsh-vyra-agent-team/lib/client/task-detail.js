/**
 * **任务详情抽屉**（2026-12-09 用户要求）。
 *
 * ## 它解决什么
 *
 * 概览页每张 Bot 卡里列出了它名下的任务。以前点某一行任务，事件会**冒泡到整张卡**，
 * 于是打开的是 **Bot 的预览**（"这个 Bot 是谁"），而不是"这条任务是什么"。
 *
 * 用户的原话：「点击概览中的 BOT 卡片中的任务，应该显示任务详情，而不是 bot 本身的详情」。
 *
 * ## 这里显示什么、为什么是这些
 *
 * 一条任务在排障时真正要回答的是四个问题，所以抽屉按这个顺序排：
 *
 * | 区块 | 回答的问题 |
 * |---|---|
 * | 状态 / 结果 | 它现在怎么样了 |
 * | 谁在做、在哪个会话 | 卡住时该去找谁 |
 * | 依赖与阻塞 | 为什么还没开始 |
 * | 失败原因 / 时间线 | 出过什么事 |
 *
 * 刻意**不显示**人设、能力、模型这类 Bot 级信息 —— 那些在 Bot 预览里，混进来会让人
 * 分不清"这是任务的属性还是执行者的属性"。
 *
 * @module dsh-vyra-agent-team/client/task-detail
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const strOf = (value) => (typeof value === 'string' ? value : '')

/**
 * 一条任务 → 抽屉里的字段组。
 *
 * 抽成纯函数是为了能单测：渲染只看它返回什么，不必在测试里建 DOM。
 *
 * @param {object} input
 * @param {object} input.task - 快照里的一条任务。
 * @param {object[]} [input.agents] - 名册（用来把 `assignee` 换成名字）。
 * @param {(key: string, vars?: object) => string} [input.t]
 * @returns {{ id: string, title: string, sections: Array<{ key: string, title: string, rows: Array<{ label: string, value: string, tone?: string }> }> }}
 */
export function taskDetailOf({ task, agents = [], t } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const record = isRecord(task) ? task : {}
  const id = strOf(record.id)
  const subject = strOf(record.subject) !== '' ? strOf(record.subject) : id

  /** 成员 id → 名字（认不出来就显示 id，不编名字）。 */
  const nameOf = (agentId) => {
    const found = (Array.isArray(agents) ? agents : []).find((agent) => isRecord(agent) && agent.id === agentId)
    return isRecord(found) && strOf(found.name) !== '' ? strOf(found.name) : strOf(agentId)
  }

  const status = strOf(record.state) !== '' ? strOf(record.state) : strOf(record.status)
  const sections = []

  // ① 状态与结果
  const stateRows = [
    { label: translate('task.state'), value: status === '' ? '—' : status, tone: toneOf(status) },
  ]
  if (strOf(record.result?.summary) !== '') {
    stateRows.push({ label: translate('task.result'), value: strOf(record.result.summary) })
  }
  if (isRecord(record.failure) && strOf(record.failure.message) !== '') {
    stateRows.push({
      label: translate('task.failure'),
      value: strOf(record.failure.message),
      tone: 'danger',
    })
    if (strOf(record.failure.code) !== '') {
      stateRows.push({ label: translate('task.failureCode'), value: strOf(record.failure.code), tone: 'danger' })
    }
  }
  sections.push({ key: 'state', title: translate('task.section.state'), rows: stateRows })

  // ② 谁在做
  const whoRows = [
    { label: translate('task.assignee'), value: strOf(record.assignee) === '' ? translate('task.unassigned') : nameOf(record.assignee) },
  ]
  if (strOf(record.sessionId) !== '') whoRows.push({ label: translate('task.session'), value: strOf(record.sessionId) })
  if (Number.isInteger(record.attempt)) whoRows.push({ label: translate('task.attempt'), value: String(record.attempt) })
  sections.push({ key: 'who', title: translate('task.section.who'), rows: whoRows })

  // ③ 依赖与阻塞
  const deps = Array.isArray(record.dependencies) ? record.dependencies.filter((dep) => strOf(dep) !== '') : []
  const blockedByText = strOf(record.blockedByText)
  if (deps.length > 0 || blockedByText !== '') {
    const depRows = []
    if (deps.length > 0) depRows.push({ label: translate('task.dependencies'), value: deps.join('、') })
    if (blockedByText !== '') depRows.push({ label: translate('task.blockedBy'), value: blockedByText, tone: 'warn' })
    sections.push({ key: 'deps', title: translate('task.section.deps'), rows: depRows })
  }

  // ④ 时间线
  const timeRows = []
  if (Number.isFinite(record.createdAt)) {
    timeRows.push({ label: translate('task.createdAt'), value: formatTime(record.createdAt) })
  }
  if (Number.isFinite(record.updatedAt)) {
    timeRows.push({ label: translate('task.updatedAt'), value: formatTime(record.updatedAt) })
  }
  if (timeRows.length > 0) sections.push({ key: 'time', title: translate('task.section.time'), rows: timeRows })

  return { id, title: subject, sections }
}

/** 状态 → 色调（渲染层据此上色；认不出来用中性色）。 */
function toneOf(status) {
  switch (status) {
    case 'failed':
    case 'blocked':
      return 'danger'
    case 'in_progress':
    case 'claimed':
    case 'running':
      return 'biz'
    case 'completed':
    case 'delivered':
      return 'success'
    case 'pending':
    case 'open':
      return 'warn'
    default:
      return ''
  }
}

/** 毫秒时间戳 → `YYYY-MM-DD HH:mm:ss`（用本地时区，排障时看的是自己的钟）。 */
function formatTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * 画抽屉。
 *
 * 结构极简：标题 + 若干「区块（若干 label/value 行）」+ 底部两个动作。
 * 动作只有两个，因为排障时真正能做的就这两件：**去它的会话看**、**关掉**。
 *
 * @param {Function} h
 * @param {object} input
 * @param {object} input.detail - {@link taskDetailOf} 的返回值。
 * @param {(key: string, vars?: object) => string} input.t
 * @param {(taskId: string) => void} [input.onOpenSession]
 * @param {() => void} [input.onClose]
 * @returns {unknown}
 */
export function renderTaskDetail(h, { detail, t, onOpenSession, onClose } = {}) {
  const d = isRecord(detail) ? detail : { title: '', sections: [] }
  const sections = (Array.isArray(d.sections) ? d.sections : []).map((section) => h('section', {
    key: section.key,
    className: 'at-tdsection',
  }, [
    h('h4', { key: 'h', className: 'at-tdsectiontitle' }, section.title),
    h('dl', { key: 'dl', className: 'at-tdrows' }, section.rows.flatMap((row) => [
      h('dt', { key: 'l-' + row.label, className: 'at-tdlabel' }, row.label),
      h('dd', {
        key: 'v-' + row.label,
        className: 'at-tdvalue' + (row.tone === undefined || row.tone === '' ? '' : ' at-tdvalue--' + row.tone),
      }, row.value),
    ])),
  ]))

  return h('div', { key: 'taskdetail', className: 'at-drawer at-taskdetail', 'data-testid': 'at-task-detail' }, [
    h('div', { key: 'h', className: 'at-drawerhead' }, [
      h('div', { key: 't', className: 'at-drawertitle' }, d.title),
      h('button', {
        key: 'x',
        type: 'button',
        className: 'at-btn at-btn--ghost at-btn--sm',
        'aria-label': t('common.close'),
        'data-testid': 'at-task-detail-close',
        onClick: () => onClose?.(),
      }, '✕'),
    ]),
    h('div', { key: 'b', className: 'at-drawerbody' }, sections),
    h('div', { key: 'f', className: 'at-drawerfoot' }, [
      typeof onOpenSession === 'function'
        ? h('button', {
          key: 'go',
          type: 'button',
          className: 'at-btn at-btn--primary at-btn--sm',
          'data-testid': 'at-task-detail-session',
          onClick: () => onOpenSession(d.id),
        }, t('task.goSession'))
        : null,
      h('button', {
        key: 'c',
        type: 'button',
        className: 'at-btn at-btn--ghost at-btn--sm',
        onClick: () => onClose?.(),
      }, t('common.close')),
    ].filter((part) => part !== null)),
  ])
}
