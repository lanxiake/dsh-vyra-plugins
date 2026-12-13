/**
 * 编辑器里的**四组选择器**：能力 / 技能 / 普通工具 / MCP 服务。
 *
 * ## 为什么单独一个文件
 *
 * 这四块是"同一件事的四种数据形状"：能力是静态目录、技能与工具是一维清单、MCP 是
 * 分组开关。它们共用一个视觉语言（可折起的复选列表 + 计数 + 一行说明），写在一起才能
 * 保持一致的间距与措辞；散在主面板里则会各自漂。
 *
 * ## 渲染函数的形状
 *
 * 每个都返回**数组**（可以 `...` 展开进 children），而不是单个 VNode —— 因为它们各自
 * 可能产出"字段 + 提示"两项。返回数组时 React 需要 key，所以每一项都自带 `key`。
 *
 * ## 一个刻意的设计：默认折起
 *
 * 全局工具可能有几十个、技能十几二十个。全部平铺会把编辑器撑成一面墙，用户找不到
 * "名字 / 人设"这些真正每次都要改的字段。所以默认只显示已选中的 + 一行"N 个可选"，
 * 点开才铺全。
 *
 * @module dsh-vyra-agent-team/client/editor-fields
 */

import {
  capabilityChoices,
  mcpChoices,
  orphanNames,
  skillChoices,
  toggleMcp,
  toolChoices,
} from './editor-choices.js'

/**
 * 一行复选（能力 / 技能 / 工具共用的行样式）。
 *
 * @param {Function} h
 * @param {object} input
 * @param {string} input.key
 * @param {boolean} input.checked
 * @param {string} input.label
 * @param {string} [input.sub] - 副标题（工具名 / 能力放出的工具）
 * @param {string} [input.testid]
 * @param {Function} input.onToggle
 * @returns {unknown}
 */
function checkRow(h, { key, checked, label, sub = '', testid, onToggle }) {
  return h('label', {
    key,
    className: 'at-choice' + (checked ? ' at-choice--on' : ''),
  }, [
    h('input', {
      key: 'c',
      type: 'checkbox',
      checked,
      ...(testid === undefined ? {} : { 'data-testid': testid }),
      onChange: onToggle,
    }),
    h('span', { key: 'body', className: 'at-choicebody' }, [
      h('span', { key: 'l', className: 'at-choicelabel' }, label),
      sub === '' ? null : h('span', { key: 's', className: 'at-choicesub' }, sub),
    ].filter((part) => part !== null)),
  ])
}

/**
 * 一个可折起的列表容器。
 *
 * @param {Function} h
 * @param {object} input
 * @param {string} input.key
 * @param {string} input.title
 * @param {string} input.summary - 折起时那一行（「已选 3 / 共 12」）
 * @param {boolean} input.open
 * @param {Function} input.onToggleOpen
 * @param {unknown[]} input.rows - 已渲染好的行
 * @param {string} [input.hint]
 * @param {string} [input.emptyText]
 * @returns {unknown}
 */
function chooser(h, { key, title, summary, open, onToggleOpen, rows, hint = '', emptyText = '' }) {
  return h('div', { key, className: 'at-field at-chooser' }, [
    h('div', { key: 'h', className: 'at-chooserhead' }, [
      h('button', {
        key: 'toggle',
        type: 'button',
        className: 'at-choosertoggle',
        'aria-expanded': open ? 'true' : 'false',
        onClick: onToggleOpen,
      }, [
        h('span', { key: 'caret', className: 'at-cardcaret', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
        h('span', { key: 't', className: 'at-choosertitle' }, title),
      ]),
      h('span', { key: 's', className: 'at-choosersummary' }, summary),
    ]),
    open
      ? (rows.length === 0
        ? h('p', { key: 'empty', className: 'at-field-label' }, emptyText === '' ? '—' : emptyText)
        : h('div', { key: 'rows', className: 'at-choicerows' }, rows))
      : null,
    hint === '' ? null : h('p', { key: 'hint', className: 'at-field-label' }, hint),
  ].filter((part) => part !== null))
}

/**
 * 能力字段。
 *
 * @param {Function} h
 * @param {object} ctx
 * @returns {unknown[]}
 */
export function capabilityField(h, ctx) {
  const { draft, setDraft, catalog, language, t } = ctx
  const choices = capabilityChoices(catalog?.capabilities, draft?.capabilities, language)
  const picked = choices.filter((row) => row.picked).length
  const rows = choices.map((row) => checkRow(h, {
    key: row.id,
    checked: row.picked,
    label: row.label,
    sub: row.sub,
    testid: 'at-editor-cap-' + row.id,
    onToggle: () => {
      const current = Array.isArray(draft?.capabilities) ? draft.capabilities : []
      setDraft({
        capabilities: row.picked ? current.filter((item) => item !== row.id) : [...current, row.id],
      })
    },
  }))
  return [chooser(h, {
    key: 'capabilities',
    title: t('bots.editor.capabilities'),
    summary: t('bots.editor.pickedOf', { n: picked, m: choices.length }),
    open: ctx.open?.capabilities === true,
    onToggleOpen: () => ctx.setOpen({ capabilities: ctx.open?.capabilities !== true }),
    rows,
    hint: t('bots.editor.capabilitiesHint'),
    emptyText: t('bots.editor.catalogUnavailable'),
  })]
}

/**
 * 技能字段。
 *
 * ## 孤儿名字要显示出来（可取消、不可新选）
 *
 * 用户装过技能、配好了 Bot、然后卸载了那个技能。如果只列目录里有的，那个名字会**静默
 * 消失** —— 用户既看不到"它还在配置里"，也没法把它删掉。
 *
 * @param {Function} h
 * @param {object} ctx
 * @returns {unknown[]}
 */
export function skillField(h, ctx) {
  const { draft, setDraft, catalog, t } = ctx
  const choices = skillChoices(catalog?.skills, draft?.skills)
  const orphans = orphanNames(draft?.skills, choices)
  const picked = choices.filter((row) => row.picked).length
  const rows = [
    ...choices.map((row) => checkRow(h, {
      key: 'skill:' + row.name,
      checked: row.picked,
      label: row.name,
      sub: row.description,
      testid: 'at-editor-skill-' + row.name,
      onToggle: () => {
        const current = Array.isArray(draft?.skills) ? draft.skills : []
        setDraft({ skills: row.picked ? current.filter((item) => item !== row.name) : [...current, row.name] })
      },
    })),
    ...orphans.map((name) => checkRow(h, {
      key: 'orphan:' + name,
      checked: true,
      label: name,
      // 说清为什么它不在目录里 —— 否则用户会以为界面出错了。
      sub: t('bots.editor.skillMissing'),
      testid: 'at-editor-skill-orphan-' + name,
      onToggle: () => {
        const current = Array.isArray(draft?.skills) ? draft.skills : []
        setDraft({ skills: current.filter((item) => item !== name) })
      },
    })),
  ]
  return [chooser(h, {
    key: 'skills',
    title: t('bots.editor.skills'),
    summary: t('bots.editor.pickedOf', { n: picked + orphans.length, m: choices.length + orphans.length }),
    open: ctx.open?.skills === true,
    onToggleOpen: () => ctx.setOpen({ skills: ctx.open?.skills !== true }),
    rows,
    hint: catalog?.unavailable?.skills === true ? t('bots.editor.catalogUnavailable') : '',
    emptyText: t('bots.editor.noSkills'),
  })]
}

/**
 * 工具 + MCP 两个字段（一起返回，因为它们的语义耦合：MCP 工具就是普通工具的一个子集）。
 *
 * ## 普通工具是"反向"的
 *
 * 名册存的是 `denyTools`（**屏蔽**清单），而界面上用户的直觉是"勾上 = 能用"。所以这一组
 * 的 `checked` 是 `!denied`，切换时往 `deniedTools` 里加/删。
 *
 * @param {Function} h
 * @param {object} ctx
 * @returns {unknown[]}
 */
export function toolField(h, ctx) {
  const { draft, setDraft, catalog, t } = ctx
  const denied = Array.isArray(draft?.deniedTools) ? draft.deniedTools : []
  const tools = toolChoices(catalog?.tools, denied)
  const servers = mcpChoices(catalog?.mcpServers, denied)
  const allowed = tools.filter((row) => !row.denied).length

  const toolRows = tools.map((row) => checkRow(h, {
    key: 'tool:' + row.name,
    // 勾上 = 允许（`denyTools` 里没有它）。
    checked: !row.denied,
    label: row.name,
    sub: row.description,
    testid: 'at-editor-tool-' + row.name,
    onToggle: () => {
      const current = Array.isArray(draft?.deniedTools) ? draft.deniedTools : []
      setDraft({
        deniedTools: row.denied
          ? current.filter((item) => item !== row.name)
          : [...new Set([...current, row.name])].sort(),
      })
    },
  }))

  const serverRows = servers.map((row) => h('label', {
    key: 'mcp:' + row.name,
    className: 'at-choice' + (row.state === 'on' ? ' at-choice--on' : '') + (row.state === 'partial' ? ' at-choice--partial' : ''),
  }, [
    h('input', {
      key: 'c',
      type: 'checkbox',
      // 三态里只有"全关"是没勾。
      checked: row.state !== 'off',
      // 部分开着时用 indeterminate 表达"还有几个被屏蔽"——纯 checkbox 画不出三态。
      ref: (node) => {
        if (node !== null && node !== undefined) node.indeterminate = row.state === 'partial'
      },
      'data-testid': 'at-editor-mcp-' + row.name,
      onChange: () => {
        setDraft({ deniedTools: toggleMcp(denied, row.tools, row.state) })
      },
    }),
    h('span', { key: 'body', className: 'at-choicebody' }, [
      h('span', { key: 'l', className: 'at-choicelabel' }, row.name),
      h('span', { key: 's', className: 'at-choicesub' }, t('bots.editor.mcpTools', {
        n: row.total - row.denied,
        m: row.total,
      })),
    ]),
  ]))

  return [
    chooser(h, {
      key: 'tools',
      title: t('bots.editor.tools'),
      summary: t('bots.editor.pickedOf', { n: allowed, m: tools.length }),
      open: ctx.open?.tools === true,
      onToggleOpen: () => ctx.setOpen({ tools: ctx.open?.tools !== true }),
      rows: toolRows,
      hint: t('bots.editor.toolsHint'),
      emptyText: catalog?.unavailable?.tools === true
        ? t('bots.editor.catalogUnavailable')
        : t('bots.editor.noTools'),
    }),
    chooser(h, {
      key: 'mcp',
      title: t('bots.editor.mcp'),
      summary: t('bots.editor.mcpCount', { n: servers.filter((row) => row.state === 'on').length, m: servers.length }),
      open: ctx.open?.mcp === true,
      onToggleOpen: () => ctx.setOpen({ mcp: ctx.open?.mcp !== true }),
      rows: serverRows,
      hint: t('bots.editor.mcpHint'),
      emptyText: t('bots.editor.noMcp'),
    }),
  ]
}
