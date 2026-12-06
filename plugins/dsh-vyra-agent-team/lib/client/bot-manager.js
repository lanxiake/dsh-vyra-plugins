/**
 * 「Bot 管理」视图：一排管理卡 + 预览抽屉。
 *
 * ## 与「概览」的分工
 *
 * | 视图 | 回答 | 动作 |
 * |---|---|---|
 * | 概览 `home` | 它现在在忙什么？ | 看任务、停止、去聊 |
 * | Bot 管理 `bots` | 我要怎么改它？ | 新建 / 编辑 / 预览 / 删除 / 单聊 |
 *
 * 参照 `vyra-agent-manager` 与 DS-BOT 的 Bot 卡片：身份（形象 + 名字 + 角色 + 默认标记）
 * 在前，运行读数（在跑 / 上限 / 排队）在后，操作放卡片底部 —— 不用点进去才知道能做什么。
 *
 * 这一层**只算数据、不碰数据通道**：按钮通过 `ctx.onXxx` 回传，测试能只验卡片字段。
 */

import { botHeader, botReadout, face } from './bot-first.js'

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const strOf = (value) => (typeof value === 'string' ? value : '')

/** 人设摘要在卡里最多显示多少字（再长就进预览）。 */
export const PERSONA_EXCERPT = 72

/**
 * 人设摘要：压成一行并截断。
 * @param {unknown} persona
 * @param {number} [max]
 * @returns {string}
 */
export function excerptOf(persona, max = PERSONA_EXCERPT) {
  const text = strOf(persona).replace(/\s+/gu, ' ').trim()
  if (text === '') return ''
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`
}

/**
 * 管理卡的数据。**一卡一 Bot**，所有读数来自快照派生字段，客户端不重算。
 *
 * @param {unknown[]} bots
 * @param {object} [options]
 * @param {string} [options.locale]
 * @param {object} [options.tables]
 * @param {Function} [options.h]
 * @returns {Array<object>}
 */
export function managerCards(bots, options = {}) {
  const rows = (Array.isArray(bots) ? bots : []).filter((bot) => isObject(bot))
  return rows.map((bot) => {
    const header = botHeader(bot, options)
    const readout = botReadout(bot)
    const tasks = Array.isArray(bot.tasks) ? bot.tasks.filter(isObject) : []
    const running = tasks.filter((task) => task.state === 'running' || task.status === 'in_progress').length
    return {
      id: header.id,
      name: header.name,
      role: header.role,
      isDefault: header.isDefault,
      defaultLabel: header.defaultLabel,
      persona: strOf(bot.persona),
      personaExcerpt: excerptOf(bot.persona),
      instructions: strOf(bot.instructions),
      instructionsExcerpt: excerptOf(bot.instructions),
      face: face(bot, 'md', undefined, options.h),
      readout,
      readoutText: header.readoutText,
      queuedText: header.queuedText,
      full: header.full,
      taskTotal: tasks.length,
      running,
      model: header.modelText,
      imText: header.imText,
      sessionId: strOf(bot.foregroundSessionId),
      capabilities: Array.isArray(bot.capabilities) ? [...bot.capabilities] : [],
      teamIds: Array.isArray(bot.teamIds) ? [...bot.teamIds] : [],
    }
  })
}

/**
 * 预览用的完整视图（只读）。
 *
 * @param {unknown} bot - 快照里的一个 Bot。
 * @param {object} [options]
 * @returns {object | null}
 */
export function previewModel(bot, options = {}) {
  if (!isObject(bot)) return null
  const card = managerCards([bot], options)[0]
  return {
    ...card,
    personaFull: card.persona,
    instructionsFull: card.instructions,
    hasPersona: card.persona.trim() !== '',
    hasInstructions: card.instructions.trim() !== '',
    sections: [
      { key: 'identity', labelKey: 'bots.preview.identity' },
      { key: 'work', labelKey: 'bots.preview.work' },
      { key: 'persona', labelKey: 'bots.preview.persona' },
      { key: 'instructions', labelKey: 'bots.preview.instructions' },
    ],
  }
}

/**
 * 渲染管理页：标题行（新建） + 卡片网格。
 *
 * @param {Function} h
 * @param {object[]} cards - {@link managerCards} 的结果。
 * @param {object} ctx
 * @param {Function} ctx.t
 * @param {(id: string) => void} [ctx.onEdit]
 * @param {(id: string) => void} [ctx.onPreview]
 * @param {(id: string) => void} [ctx.onDelete]
 * @param {(id: string) => void} [ctx.onChat]
 * @returns {unknown}
 */
export function renderBotManager(h, cards, ctx) {
  const t = ctx.t
  const head = h('div', { key: 'head', className: 'at-cardshead' }, [
    h('span', { key: 'title', className: 'at-cardstitle' }, t('bots.manage.title', { n: cards.length })),
    ctx.readOnly === true ? null : h('button', {
      key: 'add',
      type: 'button',
      className: 'at-btn at-btn--primary at-btn--sm',
      'data-testid': 'at-manage-new',
      onClick: () => ctx.onCreate?.(),
    }, t('bots.add')),
  ])
  if (cards.length === 0) {
    return h('div', { key: 'manager', className: 'at-manager' }, [
      head,
      h('p', { key: 'empty', className: 'at-boardempty' }, t('bots.empty')),
    ])
  }
  return h('div', { key: 'manager', className: 'at-manager' }, [
    head,
    h('div', { key: 'grid', className: 'at-mgrid' }, cards.map((card) => h('div', {
      key: card.id,
      className: 'at-mcard at-mcard--clickable',
      'data-testid': 'at-manage-card-' + card.id,
      // ★ 整张卡可点 = 预览（用户 2026-12-04：不需要再点「预览」按钮）。
      //   卡里的按钮各自 `stopPropagation`，否则点「编辑」会先弹出预览、再弹出编辑框。
      role: 'button',
      tabIndex: 0,
      'aria-label': card.name,
      onClick: () => ctx.onPreview?.(card.id),
      onKeyDown: (event) => {
        if (event?.key !== 'Enter' && event?.key !== ' ') return
        event.preventDefault?.()
        ctx.onPreview?.(card.id)
      },
    }, [
      h('div', { key: 'top', className: 'at-mcardtop' }, [
        h('span', { key: 'face', className: 'at-cardface' }, card.face),
        h('div', { key: 'id', className: 'at-mcardid' }, [
          h('div', { key: 'name', className: 'at-mcardname' }, [
            h('span', {}, card.name),
            card.isDefault ? h('span', { key: 'd', className: 'at-badge at-badge--biz at-badge--xs' }, card.defaultLabel) : null,
          ].filter(Boolean)),
          h('div', { key: 'role', className: 'at-mcardrole' }, card.role === '' ? '—' : card.role),
        ]),
        h('span', { key: 'read', className: 'at-mcardread' + (card.full ? ' at-mcardread--full' : '') }, card.readoutText),
      ]),
      h('p', { key: 'persona', className: 'at-mcardpersona' }, card.personaExcerpt === '' ? t('bots.manager.noPersona') : card.personaExcerpt),
      h('div', { key: 'meta', className: 'at-mcardmeta' }, [
        h('span', { key: 'tasks' }, t('bots.manager.tasks', { n: card.taskTotal })),
        card.queuedText === '' ? null : h('span', { key: 'q', className: 'at-badge at-badge--warn at-badge--xs' }, card.queuedText),
        h('span', { key: 'im' }, card.imText),
      ].filter(Boolean)),
      // 按钮统一走 `stop(action)`：拦住冒泡，免得一次点击同时"预览 + 编辑"。
      h('div', { key: 'actions', className: 'at-mcardactions' }, [
        ctx.readOnly === true ? null : h('button', {
          key: 'edit', type: 'button', className: 'at-btn at-btn--ghost at-btn--sm',
          'data-testid': 'at-manage-edit-' + card.id,
          onClick: stop(() => ctx.onEdit?.(card.id)),
        }, t('bots.manager.edit')),
        h('button', {
          key: 'chat', type: 'button', className: 'at-btn at-btn--ghost at-btn--sm',
          'data-testid': 'at-manage-chat-' + card.id,
          onClick: stop(() => ctx.onChat?.(card.id)),
        }, t('bots.manager.chat')),
        ctx.readOnly === true ? null : h('button', {
          key: 'delete', type: 'button', className: 'at-btn at-btn--ghost at-btn--sm at-btn--danger',
          'data-testid': 'at-manage-delete-' + card.id,
          onClick: stop(() => ctx.onDelete?.(card.id)),
        }, ctx.pendingDelete === card.id ? t('bots.manager.confirmDelete') : t('bots.manager.delete')),
      ]),
    ]))),
  ])
}

/**
 * 包一层事件处理：先拦住冒泡（卡片自己的 onClick 是"预览"），再调真正的动作。
 * @param {() => void} action
 * @returns {(event?: object) => void}
 */
function stop(action) {
  return (event) => {
    event?.stopPropagation?.()
    action()
  }
}

/**
 * 渲染预览抽屉（只读）。
 *
 * @param {Function} h
 * @param {object} model - {@link previewModel} 的结果。
 * @param {{ t: Function, onClose: () => void, onEdit?: () => void }} ctx
 * @returns {unknown}
 */
export function renderBotPreview(h, model, ctx) {
  const t = ctx.t
  const row = (key, label, value) => h('div', { key, className: 'at-prow' }, [
    h('span', { key: 'l', className: 'at-prowlabel' }, label),
    h('span', { key: 'v', className: 'at-prowvalue' }, value),
  ])
  return h('div', { key: 'preview', className: 'at-scrim', onClick: ctx.onClose }, [
    h('div', {
      key: 'drawer',
      className: 'at-dialog at-preview',
      'data-testid': 'at-bot-preview',
      onClick: (event) => event?.stopPropagation?.(),
    }, [
      h('div', { key: 'h', className: 'at-dialog-h' }, [
        h('h3', {}, t('bots.preview.title', { name: model.name })),
        h('button', { key: 'x', type: 'button', className: 'at-btn at-btn--sm at-btn--ghost', onClick: ctx.onClose }, t('bots.editor.close')),
      ]),
      h('div', { key: 'b', className: 'at-dialog-b' }, [
        h('div', { key: 'hero', className: 'at-previewhero' }, [
          h('span', { key: 'face', className: 'at-cardface' }, model.face),
          h('div', { key: 'id', className: 'at-previewid' }, [
            h('div', { key: 'n', className: 'at-previewname' }, model.name),
            h('div', { key: 'r', className: 'at-previewrole' }, model.role === '' ? model.readoutText : `${model.role} · ${model.readoutText}`),
          ]),
        ]),
        h('div', { key: 'section-identity', className: 'at-psection' }, [
          h('h4', { key: 'h' }, t('bots.preview.identity')),
          row('read', t('bots.manager.readout'), model.readoutText),
          row('tasks', t('bots.manager.tasks', { n: model.taskTotal }), String(model.taskTotal)),
          row('model', t('bots.preview.model'), model.model === '' ? t('bots.model.follow') : model.model),
          row('limit', t('bots.preview.limit'), String(model.readout.limit)),
          row('im', t('bots.preview.im'), model.imText),
          row('session', t('bots.preview.session'), model.sessionId === '' ? t('bots.preview.none') : model.sessionId),
          row('teams', t('bots.preview.teams'), model.teamIds.length === 0 ? t('bots.preview.none') : model.teamIds.join('、')),
        ]),
        h('div', { key: 'section-persona', className: 'at-psection' }, [
          h('h4', { key: 'h' }, t('bots.preview.persona')),
          h('p', { key: 'p', className: 'at-previewtext' }, model.hasPersona ? model.personaFull : t('bots.preview.empty')),
        ]),
        h('div', { key: 'section-instructions', className: 'at-psection' }, [
          h('h4', { key: 'h' }, t('bots.preview.instructions')),
          h('p', { key: 'p', className: 'at-previewtext' }, model.hasInstructions ? model.instructionsFull : t('bots.preview.empty')),
        ]),
        h('div', { key: 'section-work', className: 'at-psection' }, [
          h('h4', { key: 'h' }, t('bots.preview.work')),
          h('p', { key: 'p', className: 'at-previewtext' }, t('bots.preview.workHint')),
        ]),
      ]),
      h('div', { key: 'f', className: 'at-dialog-f' }, [
        h('button', { key: 'c', type: 'button', className: 'at-btn at-btn--sm at-btn--ghost', onClick: ctx.onClose }, t('bots.editor.close')),
        ctx.readOnly === true ? null : h('button', { key: 'e', type: 'button', className: 'at-btn at-btn--sm at-btn--primary', onClick: ctx.onEdit }, t('bots.manager.edit')),
      ]),
    ]),
  ])
}
