/**
 * 模型设置在面板里的那一小块（默认模型 + 每个 Bot 的模型）。
 *
 * ## 「跟随宿主」到底是什么
 *
 * Bot 的 `model` 为 `null` 时，派单会读宿主 `agentDefaultModel.currentSelection()`。
 * 所以"跟随宿主"不是一个字符串选项，而是**记录的值为空**。这一层只负责把这条规则
 * 翻译成界面：
 *
 * - 空串 → 显示「跟随宿主」；
 * - 选具体模型 → `provider/model`；
 * - 宿主默认模型 → 设置页里的两个下拉（provider、model）。
 *
 * ## 为什么要容错"目录是空的"
 *
 * provider 由别的插件注册。精简装配 / 刚启动时 `listProviders()` 可能是 `[]`：
 * 这时页面要能打开并说明"还没有可用模型"，而不是崩掉或把当前选择悄悄清空。
 *
 * @module dsh-vyra-agent-team/client/model-settings
 */

import { translator } from './locales.js'

/** 与 `panel.js` / `bot-first.js` 同一个实现：按 locale 取字典。 */
const makeT = (locale, tables) => translator(locale, tables)

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const strOf = (value) => (typeof value === 'string' ? value : '')

/** 编辑器里「跟随宿主」对应的值（也就是 Bot 记录里的 `null`）。 */
export const FOLLOW_VALUE = ''

/**
 * 一个模型选择的显示文本。
 *
 * @param {unknown} model - `provider/model`，空串表示跟随宿主。
 * @param {object} [options]
 * @returns {string}
 */
export function modelLabel(model, options = {}) {
  const t = makeT(options.locale, options.tables)
  const text = strOf(model).trim()
  return text === '' ? t('bots.model.follow') : text
}

/**
 * 把 `model-catalog` 的结果整理成下拉能直接用的形状。
 *
 * @param {unknown} catalog
 * @param {object} [options]
 * @returns {{
 *   providers: Array<{ id: string, name: string, models: Array<{ id: string, name: string }> }>,
 *   hasModels: boolean,
 *   followLabel: string,
 *   defaultSelection: { provider: string, model: string } | null,
 * }}
 */
export function modelCatalogView(catalog, options = {}) {
  const t = makeT(options.locale, options.tables)
  const source = isObject(catalog) ? catalog : {}
  const providers = (Array.isArray(source.providers) ? source.providers : [])
    .filter((provider) => isObject(provider) && strOf(provider.id) !== '')
    .map((provider) => ({
      id: strOf(provider.id),
      name: strOf(provider.name) || strOf(provider.id),
      models: (Array.isArray(provider.models) ? provider.models : [])
        .filter((model) => isObject(model) && strOf(model.id) !== '')
        .map((model) => ({ id: strOf(model.id), name: strOf(model.name) || strOf(model.id) })),
    }))
  const picked = isObject(source.defaultSelection) ? source.defaultSelection : null
  const defaultSelection = picked !== null && strOf(picked.provider) !== '' && strOf(picked.model) !== ''
    ? { provider: strOf(picked.provider), model: strOf(picked.model) }
    : null
  return {
    providers,
    hasModels: providers.some((provider) => provider.models.length > 0),
    followLabel: t('bots.model.follow'),
    defaultSelection,
  }
}

/**
 * Bot 编辑器里的模型下拉项：第一项是「跟随宿主」，后面是目录里的每个模型。
 *
 * 当前值不在目录里时**也保留它**（标一句"不在当前目录里"）：否则打开编辑器、不做任何
 * 修改就保存，会把一个仍然有效的旧选择悄悄改成"跟随宿主"。
 *
 * @param {unknown} catalog
 * @param {string} current - 当前 Bot 的 `provider/model`（空串 = 跟随宿主）。
 * @param {object} [options]
 * @returns {Array<{ value: string, label: string, missing: boolean }>}
 */
export function botModelChoices(catalog, current, options = {}) {
  const t = makeT(options.locale, options.tables)
  const view = modelCatalogView(catalog, options)
  const choices = [{ value: FOLLOW_VALUE, label: view.followLabel, missing: false }]
  const seen = new Set([FOLLOW_VALUE])
  for (const provider of view.providers) {
    for (const model of provider.models) {
      const value = `${provider.id}/${model.id}`
      if (seen.has(value)) continue
      seen.add(value)
      choices.push({ value, label: `${provider.name} · ${model.name}`, missing: false })
    }
  }
  const text = strOf(current).trim()
  if (text !== '' && !seen.has(text)) {
    choices.push({ value: text, label: t('bots.model.missing', { model: text }), missing: true })
  }
  return choices
}

/**
 * 默认模型的两个下拉该显示什么。
 *
 * 目录里找不到当前默认时，回退到第一个 provider 的第一个模型，这样"保存"至少发的
 * 是目录里真实存在的组合；如果目录整个是空的，返回 `null`（页面显示空态，不显示表单）。
 *
 * @param {unknown} catalog
 * @returns {{ provider: string, model: string } | null}
 */
export function defaultDraftOf(catalog) {
  const view = modelCatalogView(catalog)
  if (view.defaultSelection !== null) {
    const hit = view.providers.find((provider) => provider.id === view.defaultSelection.provider)
    if (hit !== undefined && hit.models.some((model) => model.id === view.defaultSelection.model)) {
      return { ...view.defaultSelection }
    }
    // 默认选择本身是有效的（宿主在用），即使目录暂时列不出来也原样显示。
    return { ...view.defaultSelection }
  }
  const first = view.providers.find((provider) => provider.models.length > 0)
  if (first === undefined) return null
  return { provider: first.id, model: first.models[0].id }
}

/**
 * 渲染设置页里的「默认模型」一段。
 *
 * @param {Function} h
 * @param {object} state - `{ catalog, draft, busy, note, loading }`
 * @param {object} ctx - `{ t, onPick(provider, model), onSave() }`
 * @returns {unknown}
 */
export function renderModelSettings(h, state, ctx) {
  const t = ctx.t
  const view = modelCatalogView(state.catalog, { locale: ctx.locale, tables: ctx.tables })
  const children = [
    h('h3', { key: 't', className: 'at-form-title' }, t('bots.model.heading')),
    h('p', { key: 'hint', className: 'at-field-label' }, t('bots.model.hint')),
  ]

  if (state.loading === true) {
    children.push(h('p', { key: 'loading', className: 'at-field-label' }, t('bots.model.loading')))
    return h('div', { key: 'model', className: 'at-form' }, children)
  }

  if (view.hasModels !== true) {
    children.push(h('div', { key: 'empty', className: 'at-notice at-notice--info' }, [
      h('span', { key: 'i', 'aria-hidden': 'true' }, 'i'),
      h('div', { key: 'b' }, [
        h('b', { key: 't' }, t('bots.model.emptyTitle')),
        h('br', { key: 'br' }),
        h('span', { key: 'd', className: 'at-notedim' }, t('bots.model.emptyBody')),
      ]),
    ]))
    return h('div', { key: 'model', className: 'at-form' }, children)
  }

  const draft = isObject(state.draft) ? state.draft : defaultDraftOf(state.catalog)
  const activeProvider = draft === null
    ? view.providers[0]
    : (view.providers.find((provider) => provider.id === draft.provider) ?? view.providers[0])
  const activeModels = activeProvider === undefined ? [] : activeProvider.models
  const activeModel = draft === null
    ? (activeModels[0]?.id ?? '')
    : (activeModels.some((model) => model.id === draft.model) ? draft.model : (activeModels[0]?.id ?? ''))

  children.push(h('div', { key: 'fields', className: 'at-modelfields' }, [
    h('label', { key: 'p', className: 'at-field' }, [
      h('span', { key: 'l', className: 'at-field-label' }, t('bots.model.provider')),
      h('select', {
        key: 's',
        value: activeProvider?.id ?? '',
        'data-testid': 'at-model-provider',
        onChange: (event) => ctx.onPick?.(event.target.value, ''),
      }, view.providers.map((provider) => h('option', {
        key: provider.id,
        value: provider.id,
      }, provider.models.length === 0 ? `${provider.name}（无可用模型）` : provider.name))),
    ]),
    h('label', { key: 'm', className: 'at-field' }, [
      h('span', { key: 'l', className: 'at-field-label' }, t('bots.model.model')),
      h('select', {
        key: 's',
        value: activeModel,
        'data-testid': 'at-model-model',
        onChange: (event) => ctx.onPick?.(activeProvider?.id ?? '', event.target.value),
      }, activeModels.length === 0
        ? [h('option', { key: 'none', value: '' }, t('bots.model.noModels'))]
        : activeModels.map((model) => h('option', { key: model.id, value: model.id }, model.name))),
    ]),
  ]))

  children.push(h('div', { key: 'actions', className: 'at-form-actions' }, [
    h('button', {
      key: 's',
      type: 'button',
      className: 'at-btn at-btn--sm',
      'data-testid': 'at-model-save',
      disabled: state.busy === true || activeProvider === undefined || activeModel === '',
      onClick: () => ctx.onSave?.(activeProvider?.id ?? '', activeModel),
    }, state.busy === true ? t('bots.model.saving') : t('bots.model.save')),
    h('span', { key: 'n', className: 'at-field-label' }, state.note ?? ''),
  ]))

  return h('div', { key: 'model', className: 'at-form' }, children)
}
