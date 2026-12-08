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
  // 数组字面量当 children 时每一项都要有 key（否则 React 每次渲染都会 warn，真机实测）。
  const header = h('div', { key: 'h', className: 'at-cardhead' }, [
    h('span', { key: 'face', className: 'at-cardface' }, page.face),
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
    // 右边：并发读数 + 排队 + IM + **管理入口**。
    h('div', { key: 'r', className: 'at-cardright' }, [
      /**
       * 并发读数（P2 / M5）：`3/4 在跑` + 排队徽标 + **满额**徽标。
       *
       * 并发放开之后，这一行是用户判断"还能不能再派"的唯一入口：
       *
       * | 读数 | 含义 | 用户该做什么 |
       * |---|---|---|
       * | `2/4 在跑` | 还有名额 | 直接派 |
       * | `4/4 在跑` +「满」 | 名额用满 | 等一轮，或调高上限 |
       * | `排队 2` | 有两句话已经排上了 | 无需操作，它空了会自动接 |
       *
       * 数字全部来自服务端（`page.activeTasks` 等），前端不自己数。
       */
      h('div', { key: 'm', className: 'at-cardreadout' + (page.full === true ? ' at-cardreadout--full' : '') }, [
        page.readoutText,
        page.full === true
          ? h('span', { key: 'f', className: 'at-badge at-badge--warn at-badge--xs', 'data-testid': 'at-card-full-' + page.id }, t('bots.full'))
          : null,
        page.queuedText === '' ? null : h('span', { key: 'q', className: 'at-badge at-badge--warn at-badge--xs' }, page.queuedText),
      ].filter((part) => part !== null)),
      h('div', { key: 'im', className: 'at-cardim' }, page.imText),
      ctx.readOnly === true ? null : h('div', { key: 'acts', className: 'at-cardacts' }, [
        h('button', {
          key: 'pv',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm',
          'data-testid': 'at-card-preview-' + page.id,
          onClick: () => ctx.onPreview?.(page.id),
        }, t('bots.manager.preview')),
        h('button', {
          key: 'ed',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm',
          'data-testid': 'at-card-edit-' + page.id,
          onClick: () => ctx.onEdit?.(page.id),
        }, t('bots.manager.edit')),
      ]),
    ]),
  ])

  /**
   * 正在处理那一行（用户 2026-12-04）：这个 Bot 手上还有没有「没答完的那句话」。
   * 点它直接进这个 Bot 的私聊 —— 那里有同一份状态条，还看得到上下文。
   */
  const activity = page.activity === null || page.activity === undefined
    ? null
    : h('button', {
      key: 'activity',
      type: 'button',
      className: 'at-activity at-activity--card at-activity--' + String(page.activity.state ?? 'running'),
      'data-testid': 'at-card-activity-' + page.id,
      onClick: () => ctx.onActivity?.(page.id),
    }, [
      // 顺序（用户 2026-12-04）：头像 → 状态文字 → 计时 → 转圈图标最后。
      h('span', { key: 'name', className: 'at-activityname' }, page.activity.face),
      h('span', { key: 't', className: 'at-activitytext' }, page.activity.text),
      page.activity.detail === '' ? null : h('span', { key: 'd', className: 'at-activitytime' }, page.activity.detail),
      page.activity.state === 'error'
        ? null
        : h('span', { key: 'dots', className: 'at-activitydots', 'aria-hidden': 'true' }, [
          h('i', { key: '1' }), h('i', { key: '2' }), h('i', { key: '3' }),
        ]),
    ].filter((part) => part !== null))

  /** 收起态那一行：条数 + 状态分布（用户要的是"只展示任务条数和状态"）。 */
  const summary = h('div', { key: 'summary', className: 'at-cardsummary' }, [
    h('span', { key: 'n', className: 'at-cardsummaryn' }, t('bots.card.status', { n: page.taskTotal })),
    ...page.badges.map((badge) => h('span', {
      key: badge.state,
      className: 'at-badge at-badge--' + badge.tone + ' at-badge--xs',
    }, badge.label)),
  ])

  /**
   * 「待你处理」那一条横幅（P2 §12.1 / §5.3）。
   *
   * 三个来源（blocked / paused / 待核实）在 `overviewCards` 里已经合成一条，这里只画。
   * **收起与展开都显示**：这是"你不点它就不会自己好"的事，不该藏在展开之后。
   *
   * ⚠️ 只有 `blocked` / `paused` 有「解除」按钮。待核实那条**不能**一键清：它的正确处置
   * 是"去确认模型到底处理了没有"，把标记抹掉只会让问题消失而不解决。
   */
  const attention = page.attention === null || page.attention === undefined
    ? null
    : h('div', {
      key: 'attention',
      className: 'at-attention at-attention--' + String(page.attention.kind),
      'data-testid': 'at-card-attention-' + page.id,
    }, [
      h('span', { key: 'i', className: 'at-attentionicon', 'aria-hidden': 'true' }, '!'),
      h('div', { key: 'b', className: 'at-attentionbody' }, [
        h('span', { key: 't', className: 'at-attentiontext' }, page.attention.text),
        // 待核实的那句"别直接重发"是本条横幅里最重要的一句 —— 用户的默认反应就是重发。
        page.attention.note === '' ? null : h('span', { key: 'n', className: 'at-attentionnote' }, page.attention.note),
      ].filter((part) => part !== null)),
      page.attention.kind === 'unverified' || ctx.readOnly === true || typeof ctx.onClearBlock !== 'function'
        ? null
        : h('button', {
          key: 'c',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm at-attentionclear',
          'data-testid': 'at-clear-block-' + page.id,
          onClick: () => ctx.onClearBlock(page.id),
        }, page.attention.clearLabel),
    ].filter((part) => part !== null))

  /**
   * 标题栏：「Bot 名 的任务 (N)」+ 右侧分页。**整体左对齐**。
   *
   * ★ 用户 2026-12-03：有任务的 Bot **默认收起**任务列表，只留条数与状态，
   *   界面才干净统一。所以这一栏同时是一个「展开 / 收起」开关。
   */
  const bar = h('div', { key: 'bar', className: 'at-cardbar' }, [
    h('button', {
      key: 'toggle',
      type: 'button',
      className: 'at-cardtoggle',
      'aria-expanded': page.expanded === true ? 'true' : 'false',
      'data-testid': 'at-card-toggle-' + page.id,
      onClick: () => ctx.onToggle?.(page.id),
      disabled: page.taskTotal === 0,
    }, [
      h('span', { key: 'caret', className: 'at-cardcaret', 'aria-hidden': 'true' }, page.expanded === true ? '▾' : '▸'),
      h('span', { key: 'title', className: 'at-cardtitle' }, page.titleText),
    ]),
    page.pages > 1 && page.expanded === true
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

  // 收起时：只给一行状态汇总（多少条、在跑几条、失败几条），不铺任务行。
  // 「正在处理」那一行放在最上面 —— 它是"此刻在做什么"，比历史更该先看到。
  if (page.expanded !== true) {
    return h('div', { key: page.id, className: 'at-card at-botcard' }, [header, attention, activity, bar, summary].filter((part) => part !== null))
  }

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
        ].filter((part) => part !== null)),
        // ★ 元信息只放**不重复**的那一项（用户 2026-12-03：主对话的信息重复了三遍）。
        //
        //   原来这里是「任务 id + 会话/主对话说明」，而标题旁还挂了一个「主对话」徽标 ——
        //   同一件事说了三遍。现在：
        //   - 主对话：标题已经说明它是什么，元信息只留任务 id（不再重复"主对话"）；
        //   - 普通任务：留「会话 id」或「尚未分配会话」这一条真正有用的状态。
        h('div', { key: 'm', className: 'at-tmeta' }, [
          h('code', { key: 'id' }, cell.id),
          cell.isChat === true
            ? null
            : h('span', { key: 'why' }, cell.sessionText),
          cell.blockedByText === '' ? null : h('span', { key: 'dep' }, cell.blockedByText),
          cell.failureText === '' ? null : h('span', { key: 'fail', className: 'at-tfail' }, cell.failureText),
        ].filter((part) => part !== null)),
      ]),
      // 右：状态标签 + 停止
      h('div', { key: 'r', className: 'at-tact' }, [
        h('span', { key: 'status', className: 'at-badge at-badge--' + cell.tone + ' at-badge--xs' }, cell.label),
        cell.cancellable === true && ctx.readOnly !== true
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

  return h('div', { key: page.id, className: 'at-card at-botcard' }, [header, attention, activity, bar, board].filter((part) => part !== null))
}