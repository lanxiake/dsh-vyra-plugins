/**
 * 概览页要用的纯计算：**每 Bot 的任务分页** 与 **卡片列表**。
 *
 * 抽成纯函数是因为分页最容易出错（空列表、页数、越界、最后一页不满），
 * 而这些都能脱离 React 测干净。
 */

import { botHeader, botTaskRow } from './bot-first.js'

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
  const rows = (Array.isArray(bots) ? bots : []).filter((bot) => bot !== null && typeof bot === 'object')
  const pageOf = input.pageOf !== null && typeof input.pageOf === 'object' ? input.pageOf : {}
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
      readoutText: header.readoutText,
      queuedText: header.queuedText,
      full: header.full,
      imText: header.imText,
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
      titleText: `${header.name} 的任务 (${paged.total})`,
    })
  }
  return out
}