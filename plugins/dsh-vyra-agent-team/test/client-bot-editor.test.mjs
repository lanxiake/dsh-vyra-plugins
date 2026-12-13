/**
 * Bot 设置抽屉的**纯函数**部分（原型 §4 `openBotEditor`）。
 *
 * 为什么单独测这几个：抽屉的渲染要 React、提交要数据通道，但"名字空不空 / 并发上限超没超
 * 范围 / 提交体该包含哪些字段"是纯判断。真机已经证明过"只在替身 React 里测"不够，
 * 所以能抽成纯函数的部分单独钉死，至少这一半可靠。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { botEditorBody, botEditorDraft, botEditorErrors, faceOptions } from '../lib/client/bot-first.js'

const LIMITS = { default: 4, min: 1, max: 16, source: 'snapshot' }

test('★ 新建：空表单 + 并发上限取服务端给的默认值', () => {
  const draft = botEditorDraft(null, LIMITS)
  assert.equal(draft.isNew, true)
  assert.equal(draft.name, '')
  assert.equal(draft.role, '')
  assert.equal(draft.persona, '')
  assert.equal(draft.limitInput, '4', '默认来自快照的 limits.default，不写死')
  assert.equal(draft.faceKind, 'initial')
})

test('★ 编辑：把已有 Bot 的字段填进表单', () => {
  const bot = { id: 'b_x', name: 'Lead', role: '队长', persona: '你是队长。', maxConcurrentTasks: 6, face: { kind: 'initial' } }
  const draft = botEditorDraft(bot, LIMITS)
  assert.equal(draft.isNew, false)
  assert.equal(draft.name, 'Lead')
  assert.equal(draft.role, '队长')
  assert.equal(draft.persona, '你是队长。')
  assert.equal(draft.limitInput, '6')
})

test('★ 名字为空 → 报错（它也是 @ 的名字，服务端会拒）', () => {
  const errors = botEditorErrors({ name: '   ', limitInput: '4' }, LIMITS)
  assert.equal(typeof errors.name, 'string')
  assert.ok(errors.name.length > 0)
})

test('★ 并发上限超范围 → 报错，且**回显用户填的原值**（不夹紧）', () => {
  const errors = botEditorErrors({ name: 'X', limitInput: '99' }, LIMITS)
  assert.equal(typeof errors.limit, 'string')
  assert.match(errors.limit, /99/u, '错误里要能看见用户填的 99')
  assert.match(errors.limit, /1/u)
  assert.match(errors.limit, /16/u)
})

test('★ 合法表单 → 没有错误', () => {
  assert.deepEqual(botEditorErrors({ name: 'Bob', limitInput: '4' }, LIMITS), {})
})

test('★ 提交体：只发服务端认的字段，编辑时带 botId、新建时不带', () => {
  const draft = { isNew: false, name: ' Lead ', role: ' 队长 ', persona: '你是队长。', instructions: '回答简短。', limitInput: '6' }
  const body = botEditorBody(draft, LIMITS, { botId: 'b_x' })
  assert.deepEqual(body, {
    name: 'Lead',
    role: '队长',
    persona: '你是队长。',
    instructions: '回答简短。',
    // 显式发 `model: null` = 跟随宿主。每次都发，用户才能把单独指定过的模型改回跟随。
    model: null,
    maxConcurrentTasks: 6,
    // ★ 能力 / 技能 / 屏蔽工具无条件发（用户 2026-12-05）：取消全部勾选就是"清空"。
    capabilities: [],
    skills: [],
    denyTools: [],
    botId: 'b_x',
  })

  const created = botEditorBody({ ...draft, isNew: true }, LIMITS, { botId: '' })
  assert.equal(Object.hasOwn(created, 'botId'), false, '新建不该带 botId')
})

test('★ 提交体：选了具体模型 → 发 `provider/model` 字符串；空串 → null（跟随宿主）', () => {
  const base = { isNew: true, name: 'X', role: '', persona: '', instructions: '', limitInput: '4' }
  assert.equal(botEditorBody({ ...base, model: 'deepseek/chat' }, LIMITS).model, 'deepseek/chat')
  assert.equal(botEditorBody({ ...base, model: '' }, LIMITS).model, null)
})

test('★ 草稿：Bot 记录里的 `provider/model` 原样进 `model`；没有就是空串（跟随宿主）', () => {
  assert.equal(botEditorDraft({ name: 'X', model: 'deepseek/chat' }, LIMITS).model, 'deepseek/chat')
  assert.equal(botEditorDraft({ name: 'X' }, LIMITS).model, '')
})

test('★ 提交体：并发上限非法时回落到默认值，不把 NaN 发出去', () => {
  const body = botEditorBody({ isNew: true, name: 'X', role: '', persona: '', limitInput: 'abc' }, LIMITS)
  assert.equal(body.maxConcurrentTasks, 4)
})

test('★ 形象位三项：initial 可选，另两项标记"即将支持"但不隐藏', () => {
  const options = faceOptions()
  assert.equal(options.length, 3)
  const initial = options.find((option) => option.kind === 'initial')
  assert.equal(initial.ready, true)
  const notReady = options.filter((option) => option.ready === false)
  assert.equal(notReady.length, 2, '数字人与宠物是预留位')
  for (const option of options) {
    assert.equal(typeof option.label, 'string')
    assert.ok(option.label.length > 0)
  }
})