/**
 * 「模型」那一小块（`lib/client/model-settings.js`）的纯函数部分。
 *
 * 这几条钉的是最容易在真机上以"悄悄改错"出现的行为：
 *
 * 1. 当前值不在目录里时**保留它**（否则打开编辑器、原样保存，就把一个有效选择改成了跟随宿主）；
 * 2. 「跟随宿主」永远是第一项（它是默认，不是后备）；
 * 3. 目录整个是空的时页面仍给得出空态，而不是抛。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  FOLLOW_VALUE,
  botModelChoices,
  defaultDraftOf,
  modelCatalogView,
  modelLabel,
  renderModelSettings,
} from '../lib/client/model-settings.js'

const CATALOG = {
  defaultSelection: { provider: 'cli-claude', model: 'default' },
  providers: [
    { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'chat', name: 'Chat' }, { id: 'reasoner', name: 'Reasoner' }] },
    { id: 'empty', name: 'Empty', models: [] },
  ],
  configurable: ['deepseek'],
}

test('★ modelCatalogView：整理目录，忽略形状不对的行', () => {
  const view = modelCatalogView(CATALOG)
  assert.equal(view.hasModels, true)
  assert.deepEqual(view.defaultSelection, { provider: 'cli-claude', model: 'default' })
  assert.deepEqual(view.providers.map((provider) => provider.id), ['deepseek', 'empty'])
  assert.deepEqual(view.providers[0].models.map((model) => model.id), ['chat', 'reasoner'])
  assert.equal(view.followLabel, '跟随宿主')

  const broken = modelCatalogView({ providers: [null, 'x', { id: '' }, { id: 'ok', models: [null, { id: '' }, { id: 'm' }] }] })
  assert.deepEqual(broken.providers.map((provider) => provider.id), ['ok'])
  assert.deepEqual(broken.providers[0].models, [{ id: 'm', name: 'm' }])
  assert.equal(broken.hasModels, true)
})

test('★ modelCatalogView：没有目录 / 没有默认 → hasModels=false、defaultSelection=null（不抛）', () => {
  for (const input of [undefined, null, {}, [], 'x']) {
    const view = modelCatalogView(input)
    assert.equal(view.hasModels, false)
    assert.equal(view.defaultSelection, null)
    assert.deepEqual(view.providers, [])
  }
})

test('★ botModelChoices：第一项永远是「跟随宿主」', () => {
  const choices = botModelChoices(CATALOG, '')
  assert.equal(choices[0].value, FOLLOW_VALUE)
  assert.equal(choices[0].label, '跟随宿主')
  assert.deepEqual(choices.slice(1).map((choice) => choice.value), ['deepseek/chat', 'deepseek/reasoner'])
  assert.equal(choices[1].label, 'DeepSeek · Chat')
})

test('★ botModelChoices：当前值不在目录里 → 保留它并标 changing（不静默变成跟随宿主）', () => {
  const choices = botModelChoices(CATALOG, 'oldvendor/legacy-model')
  const kept = choices.find((choice) => choice.value === 'oldvendor/legacy-model')
  assert.ok(kept !== undefined, '不在目录里的当前选择必须还在选项里')
  assert.equal(kept.missing, true)
  assert.match(kept.label, /legacy/u)
})

test('★ botModelChoices：目录里已有的当前值不会被重复追加', () => {
  const choices = botModelChoices(CATALOG, 'deepseek/chat')
  assert.equal(choices.filter((choice) => choice.value === 'deepseek/chat').length, 1)
})

test('★ defaultDraftOf：优先宿主当前的默认；目录里查不到也照原样显示', () => {
  assert.deepEqual(defaultDraftOf(CATALOG), { provider: 'cli-claude', model: 'default' })
  const empty = defaultDraftOf({ providers: [{ id: 'p', models: [{ id: 'm' }] }] })
  assert.deepEqual(empty, { provider: 'p', model: 'm' })
  assert.equal(defaultDraftOf({ providers: [] }), null)
})

test('★ modelLabel：空串就是「跟随宿主」', () => {
  assert.equal(modelLabel(''), '跟随宿主')
  assert.equal(modelLabel('  '), '跟随宿主')
  assert.equal(modelLabel(undefined), '跟随宿主')
  assert.equal(modelLabel('deepseek/chat'), 'deepseek/chat')
})

// ---------------------------------------------------------------------------
// renderModelSettings：设置页里那一段
// ---------------------------------------------------------------------------

const fakeH = (type, props, children) => {
  const raw = Array.isArray(children) ? children : (children === undefined ? [] : [children])
  return { type, props: props ?? {}, children: raw }
}

const t = (key, params) => {
  const table = { 'bots.model.heading': '默认模型（宿主）', 'bots.model.hint': 'hint', 'bots.model.loading': '读…', 'bots.model.emptyTitle': '没模型', 'bots.model.emptyBody': 'body', 'bots.model.provider': 'Provider', 'bots.model.model': '模型', 'bots.model.noModels': '无', 'bots.model.save': '保存', 'bots.model.saving': '保存中…', 'bots.model.follow': '跟随宿主', 'bots.model.missing': '{model}（缺）' }
  const template = table[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (whole, name) => String(params[name] ?? whole))
}

const flatten = (node, out = []) => {
  if (node === null || node === undefined) return out
  if (Array.isArray(node)) { for (const item of node) flatten(item, out); return out }
  if (typeof node !== 'object') { out.push(node); return out }
  out.push(node)
  flatten(node.children, out)
  return out
}

test('★ 渲染：加载中只给一句「读…」，不画有害的表单', () => {
  const tree = renderModelSettings(fakeH, { catalog: null, loading: true }, { t })
  const text = flatten(tree).filter((node) => typeof node === 'string').join(' ')
  assert.match(text, /读…/u)
  assert.equal(flatten(tree).some((node) => node?.type === 'select'), false)
})

test('★ 渲染：目录为空 → 空态说明，且没有保存按钮（不让人点一个没东西可存的按钮）', () => {
  const tree = renderModelSettings(fakeH, { catalog: { providers: [] }, loading: false }, { t })
  const text = flatten(tree).filter((node) => typeof node === 'string').join(' ')
  assert.match(text, /没模型/u)
  assert.equal(flatten(tree).some((node) => node?.type === 'button'), false)
})

test('★ 渲染：有目录 → 两个下拉 + 保存；当前选择映射到 value 上', () => {
  let saved = null
  const tree = renderModelSettings(fakeH, {
    catalog: CATALOG,
    draft: { provider: 'deepseek', model: 'reasoner' },
    loading: false,
  }, { t, onSave: (provider, model) => { saved = [provider, model] } })
  const nodes = flatten(tree)
  const selects = nodes.filter((node) => node?.type === 'select')
  assert.equal(selects.length, 2)
  assert.equal(selects[0].props.value, 'deepseek')
  assert.equal(selects[1].props.value, 'reasoner')
  // provider 下拉里有一个无可用模型的 provider，照样列出来并写明。
  assert.ok(selects[0].children.some((option) => option.props.value === 'empty'))

  const button = nodes.find((node) => node?.type === 'button')
  assert.ok(button !== undefined)
  button.props.onClick()
  assert.deepEqual(saved, ['deepseek', 'reasoner'])
})

test('★ 渲染：目录里的模型全为空时保存按钮 disabled（不允许发一个空选择）', () => {
  const tree = renderModelSettings(fakeH, {
    catalog: { providers: [{ id: 'empty', name: 'Empty', models: [] }] },
    loading: false,
  }, { t })
  const button = flatten(tree).find((node) => node?.type === 'button')
  // 没有可用模型时整段走空态，根本没有按钮。
  assert.equal(button, undefined)
})
