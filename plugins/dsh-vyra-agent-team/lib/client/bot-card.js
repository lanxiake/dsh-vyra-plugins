/**
 * 概览页的**一张 Bot 卡**：头卡 + 「Bot 名 的任务 (N)」标题栏 + 任务行 + 分页。
 *
 * 单独一个文件是因为这块 DOM 太深，塞在 `index.js` 里既难读也难改。
 * 它是**纯渲染**：数据从 `overviewCards()` 来，事件通过 `onPage` / `onStop` 回传。
 *
 * ## 2026-12-08：收紧（用户要求"简洁美观，减少不必要的信息和操作"）
 *
 * 收紧前的头部一共塞了 **10 项**：
 *
 * ```
 * [头像] 名字 [角色徽标] [默认徽标]            3/4 在跑 [满] [排队 2]
 *        人设摘要（两行）                       IM 已绑定
 *                                              [预览] [编辑]
 * ```
 *
 * 问题不是"信息多"，而是**同一条信息说了几遍**、以及**每个操作都占一格**：
 *
 * | 以前 | 现在 | 为什么 |
 * |---|---|---|
 * | 「3/4 在跑」+「满」徽标 | 只留 `3/4`，满额时数字变 warn 色 | 徽标与数字说的是同一件事 |
 * | 「排队 2」徽标 | 并进同一行 `3/4 · 排队 2` | 两个都是"能不能再派"的读数 |
 * | 「IM 已绑定」常驻一行 | 缩成一个小图标（hover 才出文案） | 它是"偶尔关心"的信息 |
 * | 人设摘要两行 | 一行截断 | 想看全文去预览 |
 * | 「预览」「编辑」两个按钮 | 整张卡 = 预览；编辑是一个铅笔图标 | 两个按钮占一行，而预览本来就该点卡片 |
 *
 * 结果：头部从 4 行压到 **2 行**，操作从 2 个按钮压到 **1 个图标**。
 *
 * ## 布局（用户 2026-12-03 的要求，未变）
 *
 * - 一个 Bot = 一张卡，概览把它们**竖着排**；
 * - 卡里任务**一行一个**，超过 5 个分页，默认第一页；
 * - 标题写「Bot 名 的任务 (N)」，**整体向左对齐**。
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
/**
 * 拦住冒泡：卡片整张可点（= 预览），卡里的按钮各自是另一件事。
 *
 * 不做这一步的表现是"点展开先弹出预览抽屉、点停止也先弹预览" —— 一次点击触发两件事。
 *
 * @param {() => void} action
 * @returns {(event?: object) => void}
 */
function stop(action) {
  return (event) => {
    event?.stopPropagation?.()
    action()
  }
}

export function botCard(h, page, ctx) {
  const t = ctx.t
  // 数组字面量当 children 时每一项都要有 key（否则 React 每次渲染都会 warn，真机实测）。
  const header = h('div', { key: 'h', className: 'at-cardhead' }, [
    h('span', { key: 'face', className: 'at-cardface' }, page.face),
    h('div', { key: 'id', className: 'at-cardid' }, [
      h('div', { key: 't', className: 'at-cardname' }, [
        h('span', { key: 'n' }, page.name),
        // 角色与「默认」都是**身份**，留在这里（它们是"这是谁"的一部分）。
        // ⚠️ 但「满额」不是身份，它是读数 —— 见下面 right 那段。
        page.role === '' ? null : h('span', { key: 'r', className: 'at-badge at-badge--xs' }, page.role),
        page.isDefault ? h('span', { key: 'd', className: 'at-badge at-badge--biz at-badge--xs' }, page.defaultLabel) : null,
      ].filter((part) => part !== null)),
      // 人设留**一行**：想看全文点卡片进预览。两行摘要会把每张卡撑高，而概览要的是"一眼扫完"。
      page.persona === ''
        ? null
        : h('div', { key: 'p', className: 'at-cardpersona' }, page.personaLine ?? page.persona),
    ].filter((part) => part !== null)),
    /**
     * 右边：**一行读数** + 一个编辑图标。
     *
     * ## 为什么读数只有一行
     *
     * 以前是「3/4 在跑」+「满」徽标 + 「排队 2」徽标 + 「IM 已绑定」四块，各占一格。
     * 但它们回答的是**同一个问题**："还能不能再给它派活"：
     *
     * | 读数 | 含义 | 用户该做什么 |
     * |---|---|---|
     * | `2/4` | 还有名额 | 直接派 |
     * | `4/4`（warn 色） | 名额用满 | 等一轮，或调高上限 |
     * | `2/4 · 排队 2` | 有两句话排上了 | 无需操作，它空了会自动接 |
     *
     * 所以合成一行：数字 + 可选的排队数。满额不再挂徽标，而是**数字本身变 warn 色** ——
     * 同一个信息不该用两种视觉重复表达。
     */
    h('div', { key: 'r', className: 'at-cardright' }, [
      h('div', {
        key: 'm',
        className: 'at-cardreadout' + (page.full === true ? ' at-cardreadout--full' : ''),
        'data-testid': 'at-card-readout-' + page.id,
        title: page.full === true ? t('bots.full') : page.readoutText,
      }, [
        h('span', { key: 'n', className: 'at-cardreadoutnum' }, page.readoutText),
        page.queuedText === '' ? null : h('span', { key: 'q', className: 'at-cardreadoutq' }, ' · ' + page.queuedText),
      ].filter((part) => part !== null)),
      /**
       * IM：缩成一个小图标。它是"偶尔关心"的信息（这个 Bot 接到微信了吗），
       * 常驻一行会跟读数抢注意力。`title` 里给全文，hover 就能看。
       */
      page.imBound === true
        ? h('span', { key: 'im', className: 'at-cardim at-cardim--on', title: page.imText }, page.imIcon ?? null)
        : null,
      /**
       * 编辑：一个铅笔图标。
       *
       * 「预览」按钮去掉了 —— 整张卡本来就是预览（点卡片开预览抽屉，见 `index.js` 的
       * `onPreview`）。留两个按钮等于"同一件事两个入口"，还把读数挤到换行。
       */
      ctx.readOnly === true || typeof ctx.onEdit !== 'function'
        ? null
        : h('button', {
          key: 'ed',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm at-cardedit',
          title: t('bots.manager.edit'),
          'aria-label': t('bots.manager.edit'),
          'data-testid': 'at-card-edit-' + page.id,
          onClick: (event) => {
            // 卡片整张可点（= 预览），所以这个按钮必须拦住冒泡，否则"点编辑先开预览"。
            event?.stopPropagation?.()
            ctx.onEdit?.(page.id)
          },
        }, ctx.editIcon ?? t('bots.manager.editShort')),
    ].filter((part) => part !== null)),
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
      onClick: stop(() => ctx.onActivity?.(page.id)),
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
          onClick: stop(() => ctx.onClearBlock(page.id)),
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
      onClick: stop(() => ctx.onToggle?.(page.id)),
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
          onClick: stop(() => ctx.onPage?.(page.id, page.page - 1)),
        }, '‹'),
        h('span', { key: 'n', className: 'at-pagernum' }, page.page + ' / ' + page.pages),
        h('button', {
          key: 'next',
          type: 'button',
          className: 'at-btn at-btn--ghost at-btn--sm',
          disabled: page.hasNext !== true,
          'data-testid': 'at-page-next-' + page.id,
          onClick: stop(() => ctx.onPage?.(page.id, page.page + 1)),
        }, '›'),
      ])
      : null,
  ].filter((part) => part !== null))

  /**
   * 卡片根节点。
   *
   * ★ 2026-12-08：**整张卡可点 = 预览**（去掉了单独的「预览」按钮）。
   *
   * 卡里的可交互元素（展开/收起、翻页、停止、编辑、清标记）都各自 `stopPropagation`，
   * 否则点它们会先弹出预览抽屉 —— 这是真机上最容易出现的一类"点了两个东西"。
   *
   * 键盘可达（`tabIndex` + Enter/Space），与 Bot 管理页的卡一致。
   */
  const cardProps = {
    key: page.id,
    className: 'at-card at-botcard' + (typeof ctx.onPreview === 'function' ? ' at-botcard--clickable' : ''),
  }
  if (typeof ctx.onPreview === 'function') {
    cardProps.role = 'button'
    cardProps.tabIndex = 0
    cardProps['aria-label'] = page.name
    cardProps['data-testid'] = 'at-card-' + page.id
    cardProps.onClick = () => ctx.onPreview(page.id)
    cardProps.onKeyDown = (event) => {
      if (event?.key !== 'Enter' && event?.key !== ' ') return
      // 只在**卡片自己**有焦点时响应：从按钮冒泡上来的 Enter 不该开预览。
      if (event?.target !== event?.currentTarget) return
      event.preventDefault?.()
      ctx.onPreview(page.id)
    }
  }

  // 收起时：只给一行状态汇总（多少条、在跑几条、失败几条），不铺任务行。
  // 「正在处理」那一行放在最上面 —— 它是"此刻在做什么"，比历史更该先看到。
  if (page.expanded !== true) {
    return h('div', cardProps, [header, attention, activity, bar, summary].filter((part) => part !== null))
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
        onClick: stop(() => ctx.onGoChat?.()),
      }, t('bots.card.noTasksCta')),
    ])
    : h('div', { key: 'board', className: 'at-trows' }, page.columns.map((cell) => h('div', {
      key: cell.id,
      className: 'at-trow' + (typeof ctx.onOpenTask === 'function' ? ' at-trow--clickable' : ''),
      /**
       * ★ 任务行点它自己的详情，**不是** Bot 的详情（用户 2026-12-09）。
       *
       * 之前这一行没有 onClick，点上去会**冒泡到整张卡** → `onPreview(page.id)` →
       * 打开的是 Bot 的预览抽屉。用户点的是"某条任务"，看到的却是"这个 Bot 是谁"。
       *
       * 这里必须 `stop`：卡片本身是"Bot 预览"的入口，任务行是"这条任务"的入口，
       * 两个不同的目标，不能让冒泡把后者吃掉。
       */
      ...(typeof ctx.onOpenTask === 'function'
        ? {
          role: 'button',
          tabIndex: 0,
          'data-testid': 'at-open-task-' + cell.id,
          onClick: stop(() => ctx.onOpenTask?.(cell.id)),
          onKeyDown: (event) => {
            if (event?.key !== 'Enter' && event?.key !== ' ') return
            if (event?.target !== event?.currentTarget) return
            event.preventDefault?.()
            event.stopPropagation?.()
            ctx.onOpenTask?.(cell.id)
          },
        }
        : {}),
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
            onClick: stop(() => ctx.onStop?.(cell.id)),
          }, t('bots.task.stop'))
          : null,
      ].filter((part) => part !== null)),
    ])))

  return h('div', cardProps, [header, attention, activity, bar, board].filter((part) => part !== null))
}