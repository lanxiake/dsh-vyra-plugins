/**
 * 概览页的**一张 Bot 卡**：头卡 + 「Bot 名 的任务 (N)」标题栏 + 五列看板 + 分页。
 *
 * 单独一个文件是因为这块 DOM 太深，塞在 `index.js` 里既难读也难改。
 * 它是**纯渲染**：数据从 `overviewCards()` 来，事件通过 `onPage` / `onStop` 回传。
 *
 * 布局（用户 2026-12-03 的要求）：
 * - 一个 Bot = 一张卡，概览把它们**竖着排**；
 * - 卡里任务**五列竖向看板**，列内可上下扩展；
 * - 标题写「Bot 名 的任务 (N)」，**整体向左对齐**；
 * - 超过 5 个分页，默认第一页。
 */

/**
 * 一张卡。
 *
 * @param {Function} h - 宿主的 React `h`。
 * @param {object} page - `overviewCards()` 的一项。
 * @param {object} ctx
 * @param {Function} ctx.t - 翻译函数。
 * @param {Function} [ctx.onPage] - `(botId, page) => void`
 * @param {Function} [ctx.onStop] - `(taskId) => void`
 * @returns {unknown}
 */
export function botCard(h, page, ctx) {
  const t = ctx.t
  const header = h('div', { key: 'h', className: 'at-cardhead' }, [
    page.face,
    h('div', { key: 'id', className: 'at-cardid' }, [
      h('div', { key: 't', className: 'at-cardname' }, [
        h('span', { key: 'n' }, page.name),
        page.role === '' ? null : h('span', { key: 'r', className: 'at-badge at-badge--xs' }, page.role),
        page.isDefault ? h('span', { key: 'd', className: 'at-badge at-badge--biz at-badge--xs' }, page.defaultLabel) : null,
      ].filter((part) => part !== null)),
      page.persona === ''
        ? null
        : h('div', { key: 'p', className: 'at-cardpersona' }, page.persona),
    ].filter((part) => part !== null)),
    // 右边：并发读数 + 排队 + IM。向右对齐，与左边那组信息形成对照。
    h('div', { key: 'r', className: 'at-cardright' }, [
      h('div', { key: 'm', className: 'at-cardreadout' }, [
        page.readoutText,
        page.queuedText === '' ? null : h('span', { key: 'q', className: 'at-badge at-badge--warn at-badge--xs' }, page.queuedText),
      ].filter((part) => part !== null)),
      h('div', { key: 'im', className: 'at-cardim' }, page.imText),
    ]),
  ])

  // 标题栏：「Bot 名 的任务 (N)」+ 右侧分页。**整体左对齐**。
  const bar = h('div', { key: 'bar', className: 'at-cardbar' }, [
    h('span', { key: 'title', className: 'at-cardtitle' }, page.titleText),
    page.pages > 1
      ? h('div', { key: 'pager', className: 'at-pager' }, [
        h('button', {
          key: 'prev',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm',
          disabled: page.hasPrev !== true,
          'data-testid': 'at-page-prev-' + page.id,
          onClick: () => ctx.onPage?.(page.id, page.page - 1),
        }, '‹'),
        h('span', { key: 'n', className: 'at-pagernum' }, page.page + ' / ' + page.pages),
        h('button', {
          key: 'next',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm',
          disabled: page.hasNext !== true,
          'data-testid': 'at-page-next-' + page.id,
          onClick: () => ctx.onPage?.(page.id, page.page + 1),
        }, '›'),
      ])
      : null,
  ].filter((part) => part !== null))

  // 任务列表：**一行一个**（用户 2026-12-03 更正：不是一列一个）。
  const board = page.columns.length === 0
    ? h('div', { key: 'empty', className: 'at-board at-board--empty' }, [
      h('span', { key: 'e', className: 'at-boardempty' }, t('bots.card.noTasks')),
      h('button', {
        key: 'go',
        type: 'button',
        className: 'at-btn at-btn--ghost at-btn--sm',
        'data-testid': 'at-card-goto-chat-' + page.id,
        onClick: () => ctx.onGoChat?.(),
      }, t('bots.card.noTasksCta')),
    ])
    : h('div', { key: 'board', className: 'at-trows' }, page.columns.map((cell) => h('div', {
      key: cell.id,
      className: 'at-trow',
    }, [
      // 左：序号 + 标题 + 元信息
      h('div', { key: 'l', className: 'at-trowleft' }, [
        h('div', { key: 's', className: 'at-tsub' }, [
          // ★ 序号（用户要求）：这一页里的第几条，翻页后从 1 重新数。
          h('span', { key: 'seq', className: 'at-tseq' }, String(cell.seq ?? '')),
          cell.subject === '' ? cell.id : cell.subject,
          cell.isChat === true
            ? h('span', { key: 'chat', className: 'at-badge at-badge--biz at-badge--xs' }, cell.chatBadgeText)
            : null,
        ].filter((part) => part !== null)),
        h('div', { key: 'm', className: 'at-tmeta' }, [
          h('code', { key: 'id' }, cell.id),
          h('span', { key: 'why', className: cell.isChat === true ? 'at-tmetachat' : undefined }, cell.sessionText),
          cell.blockedByText === '' ? null : h('span', { key: 'dep' }, cell.blockedByText),
        ].filter((part) => part !== null)),
      ]),
      // 右：状态标签 + 停止
      h('div', { key: 'r', className: 'at-tact' }, [
        h('span', { className: 'at-badge at-badge--' + cell.tone + ' at-badge--xs' }, cell.label),
        cell.cancellable === true
          ? h('button', {
            key: 'stop',
            type: 'button',
            className: 'at-btn at-btn--ghost at-btn--sm',
            'data-testid': 'at-stop-task-' + cell.id,
            onClick: () => ctx.onStop?.(cell.id),
          }, t('bots.task.stop'))
          : null,
      ].filter((part) => part !== null)),
    ])))

  return h('div', { key: page.id, className: 'at-card at-botcard' }, [header, bar, board])
}