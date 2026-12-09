/**
 * 概览页要用的纯计算：**每 Bot 的任务分页** 与 **卡片列表**。
 *
 * 抽成纯函数是因为分页最容易出错（空列表、页数、越界、最后一页不满），
 * 而这些都能脱离 React 测干净。
 */

import { botActivity, botHeader, botTaskRow, makeT } from './bot-first.js'
import { TASK_TONE } from './bot-first.js'

/** 一页显示几个任务（用户要求：默认展示前 5 个）。 */
export const TASKS_PER_PAGE = 5

/** 一个 Bot 最多保留多少任务（与服务端 `TASKS_PER_BOT_CAP` 同值）。 */
export const TASKS_PER_BOT_MAX = 200

/**
 * 把某个 Bot 的任务切成当前页。
 *
 * **页码越界会夹回去**（删任务后页码可能超出）：夹紧而不是报错，
 * 界面上永远不会出现"当前页什么也没有"。
 *
 * @param {unknown[]} tasks - 该 Bot 的任务（按服务端给的顺序）。
 * @param {number} page - 从 1 开始的页码。
 * @param {number} [size]
 * @returns {{ items: object[], page: number, pages: number, total: number, hasPrev: boolean, hasNext: boolean }}
 */
export function paginateTasks(tasks, page, size = TASKS_PER_PAGE) {
  const list = Array.isArray(tasks) ? tasks.filter((task) => task !== null && typeof task === 'object') : []
  const per = Number.isInteger(size) && size > 0 ? size : TASKS_PER_PAGE
  const total = list.length
  const pages = Math.max(1, Math.ceil(total / per))
  const wanted = Number.isInteger(page) && page > 0 ? page : 1
  // 夹到 [1, pages]：越界回到最后一页 / 第一页，而不是给一个空列表。
  const current = Math.min(Math.max(wanted, 1), pages)
  const start = (current - 1) * per
  return {
    items: list.slice(start, start + per),
    page: current,
    pages,
    total,
    hasPrev: current > 1,
    hasNext: current < pages,
  }
}

/**
 * 概览页的卡片列表：**每个 Bot 一张卡**，卡里带它自己的任务（已分页）。
 *
 * 这是把原来的「概览（只看选中 Bot）+ 任务（跨 Bot 分组）」合成一页的结果：
 * 一屏看完所有 Bot 和它们各自在干什么。
 *
 * @param {unknown[]} bots
 * @param {object} input
 * @param {Record<string, number>} [input.pageOf] - botId → 当前页（缺省 1）。
 * @param {string} [input.locale]
 * @param {object} [input.tables]
 * @param {Function} [input.h]
 * @returns {Array<object>}
 */
export function overviewCards(bots, input = {}) {
  const t = makeT(input.locale, input.tables)
  const rows = (Array.isArray(bots) ? bots : []).filter((bot) => bot !== null && typeof bot === 'object')
  const pageOf = input.pageOf !== null && typeof input.pageOf === 'object' ? input.pageOf : {}
  /** botId → 是否展开任务列表（用户 2026-12-03：默认收起，只显示条数与状态）。 */
  const expandedOf = input.expandedOf !== null && typeof input.expandedOf === 'object' ? input.expandedOf : {}
  const out = []
  for (const bot of rows) {
    const header = botHeader(bot, input)
    const paged = paginateTasks(bot.tasks, pageOf[header.id] ?? 1)
    out.push({
      id: header.id,
      name: header.name,
      role: header.role,
      isDefault: header.isDefault,
      defaultLabel: header.defaultLabel,
      face: header.face,
      persona: header.persona,
      /**
       * 人设的**一行**版本（2026-12-08 收紧）。
       *
       * 概览卡上人设只留一行：想看全文点卡片进预览。以前留两行 —— 每张卡都高了一截，
       * 而"一眼扫完所有 Bot"才是概览要做的事。
       */
      personaLine: personaLineOf(header.persona),
      readoutText: header.readoutText,
      queuedText: header.queuedText,
      full: header.full,
      imText: header.imText,
      /**
       * IM 是否绑定：收紧后卡片上只画一个小图标，`true` 才画。
       *
       * 判据读 `bot.im`（服务端给的结构），不是"文案非空" —— 文案在没绑定时也常常是一句
       * "未绑定"，按文案判会**永远为真**（真机踩过：每个 Bot 都挂着一个 IM 图标）。
       */
      imBound: bot?.im?.bound === true || bot?.im?.configured === true,
      /** 编辑图标的字形（卡片上的操作从两个按钮收成一个图标）。 */
      editIcon: '✎',
      model: header.model,
      taskTotal: paged.total,
      page: paged.page,
      pages: paged.pages,
      hasPrev: paged.hasPrev,
      hasNext: paged.hasNext,
      // 看板列：每列一个任务，带**序号**（用户 2026-06-03：概览团队任务面板要加序号）。
      // 序号是本页内的位置（1 起），翻页后重新从 1 数 —— 它回答"这页第几条"，
      // 而不是"这个团队历史第几条"。
      columns: paged.items.map((task, index) => ({
        ...botTaskRow(task, input),
        seq: index + 1,
      })),
      // 标题用 Bot 名 + 任务数（用户明确要求，不再写"这个 Bot 的任务"）。
      // 走文案表：写死中文会让英文界面里出现一句中文。
      titleText: t('bots.cardtasks.title', { name: header.name, n: paged.total }),
      // ★ 角色分组（用户 2026-12-03）：概览按「队长 / 队员」分开展示，默认**收起**任务列表，
      //   只留"任务 N + 状态"。展开状态由调用方按 id 记（`expandedOf`），不在这里存。
      isLead: bot.isLead === true,
      expanded: expandedOf[header.id] === true,
      /**
       * 「待你处理」那一块（P2 §12.1 / §5.3）：被标 `blocked` / `paused`，或者有投递
       * 无法确认（`needsVerification > 0`）。
       *
       * 三个来源合成**一条**横幅：用户要做的是同一件事 —— 去看一眼并决定怎么处理。
       * 分成三条只会让屏幕上出现三个黄条、却都指向同一个动作。
       *
       * `null` = 没有任何要处理的（不占位）。`needsVerification === null`（账本读不到）
       * **不算**"有待核实"：不知道的事情不能拿来催用户。
       */
      attention: (() => {
        const blocked = bot.blocked !== null && typeof bot.blocked === 'object' ? bot.blocked : null
        const paused = bot.paused !== null && typeof bot.paused === 'object' ? bot.paused : null
        const unverified = Number.isInteger(bot.needsVerification) && bot.needsVerification > 0 ? bot.needsVerification : 0
        if (blocked === null && paused === null && unverified === 0) return null
        // 具体原因优先用服务端写的那句（它是给用户看的话）；没有就退回一句固定的。
        const reason = typeof blocked?.message === 'string' && blocked.message !== ''
          ? blocked.message
          : typeof paused?.message === 'string' && paused.message !== ''
            ? paused.message
            : ''
        const kind = blocked !== null ? 'blocked' : paused !== null ? 'paused' : 'unverified'
        return {
          kind,
          message: reason,
          // 有具体原因时那条就是标题；没有才用固定文案。
          text: reason !== ''
            ? reason
            : kind === 'unverified'
              ? t('bots.attention.unverified', { n: unverified })
              : t('bots.attention.' + kind),
          unverified,
          // 待核实那一条要说清"不重投"：用户最可能的反应就是"那就再发一次"，而那会让
          // 模型看见两遍同一句话。
          note: unverified > 0 ? t('bots.attention.unverifiedNote', { n: unverified }) : '',
          // 「我处理好了」的按钮文案。只有 blocked / paused 会用到（待核实不给按钮）。
          clearLabel: t('bots.attention.clear'),
        }
      })(),
      /**
       * 「正在处理」状态（用户 2026-12-04：像 DSH 子 Agent 对话那样，能看到 Agent 在做什么）。
       * 与聊天里的状态条同一个来源（`botActivity`），概览卡上只画一行摘要，点它进私聊。
       */
      activity: botActivity(bot, input),
      /**
       * 收起态那一行的状态分布：按状态汇总，**不**逐条列（用户要"只展示条数和状态"）。
       * 顺序固定，界面上不会因为任务顺序变化而跳动。
       */
      badges: ['running', 'claimed', 'open', 'blocked', 'failed', 'completed', 'cancelled']
        .map((state) => {
          const count = paged.items.filter((task) => botTaskRow(task, input).state === state).length
          return count === 0 ? null : {
            state,
            count,
            label: t('task.' + state) + ' ' + count,
            tone: TASK_TONE[state] ?? 'unknown',
          }
        })
        .filter((badge) => badge !== null),
    })
  }
  return out
}

/**
 * 人设 → 卡片上那一行。
 *
 * 压平成单行（人设里常有换行），超过 {@link PERSONA_LINE_MAX} 就截断。截断而不是折行：
 * 概览的每张卡高度必须一致，否则一列卡片会参差不齐。
 *
 * @param {unknown} persona
 * @returns {string}
 */
function personaLineOf(persona) {
  const text = (typeof persona === 'string' ? persona : '').replace(/\s+/gu, ' ').trim()
  if (text === '') return ''
  return text.length <= PERSONA_LINE_MAX ? text : `${text.slice(0, PERSONA_LINE_MAX - 1)}…`
}

/** 卡片上人设最多显示多少字（再长去预览）。 */
const PERSONA_LINE_MAX = 46

/**
 * 把卡片按「队长 / 队员」分成两组。
 *
 * 队长优先（它是默认应答者），队员按原来的顺序。**空组不出现** —— 一个都没有队长时
 * 不该留一个空标题占位。
 *
 * @param {object[]} cards - `overviewCards()` 的结果。
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @returns {Array<{ group: 'lead' | 'member', title: string, cards: object[] }>}
 */
export function groupCards(cards, options = {}) {
  const t = makeT(options.locale, options.tables)
  const list = Array.isArray(cards) ? cards : []
  const lead = list.filter((card) => card?.isLead === true)
  const members = list.filter((card) => card?.isLead !== true)
  const groups = []
  if (lead.length > 0) groups.push({ group: 'lead', title: t('bots.group.lead'), cards: lead })
  if (members.length > 0) groups.push({ group: 'member', title: t('bots.group.member'), cards: members })
  return groups
}