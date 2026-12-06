import assert from 'node:assert/strict'
import { test } from 'node:test'

import { managerCards, previewModel, renderBotManager, renderBotPreview, excerptOf } from '../lib/client/bot-manager.js'

const BOTS = [
  {
    id: 'b_lead',
    name: 'Lead',
    role: '队长',
    persona: '你是队长。负责汇总。',
    instructions: '回答简短。',
    isDefault: true,
    maxConcurrentTasks: 4,
    busyCount: 2,
    queuedCount: 1,
    activeTasks: 2,
    queuedTasks: 1,
    foregroundSessionId: 'agent-team-t-a-lead-1',
    teamIds: ['t_1'],
    tasks: [
      { id: 'k_1', status: 'in_progress', state: 'running' },
      { id: 'k_2', status: 'pending', state: 'open' },
    ],
  },
  { id: 'b_bob', name: 'Bob', role: '后端', persona: '', tasks: [] },
]

const fakeH = (type, props, children) => {
  const raw = Array.isArray(children) ? children : (children === undefined ? [] : [children])
  return { type, props: props ?? {}, children: raw }
}

test('★ 管理卡：一 Bot 一卡，读数是快照派生值', () => {
  const cards = managerCards(BOTS)
  assert.equal(cards.length, 2)
  assert.equal(cards[0].name, 'Lead')
  assert.equal(cards[0].isDefault, true)
  assert.equal(cards[0].taskTotal, 2)
  assert.equal(cards[0].running, 1)
  assert.equal(cards[0].readoutText, '2/4 在跑')
  assert.equal(cards[0].queuedText, '排队 1')
  assert.equal(cards[1].personaExcerpt, '')
})

test('★ 人设摘要：压成一行并截断', () => {
  assert.equal(excerptOf('a\n b'), 'a b')
  assert.equal(excerptOf('', 10), '')
  const long = excerptOf('x'.repeat(80), 10)
  assert.equal(long.length, 10)
  assert.ok(long.endsWith('…'))
})

test('★ 预览模型带全量人设 / 工作说明与运行读数', () => {
  const model = previewModel(BOTS[0])
  assert.equal(model.personaFull, '你是队长。负责汇总。')
  assert.equal(model.hasInstructions, true)
  assert.equal(model.sessionId, 'agent-team-t-a-lead-1')
  assert.equal(model.readout.limit, 4)
  assert.equal(model.hasPersona, true)
  assert.equal(previewModel(null), null)
})

function flatten(node) {
  if (node === null || node === undefined) return []
  if (typeof node !== 'object') return [node]
  const children = Array.isArray(node.children) ? node.children : []
  return [node, ...children.flatMap(flatten)]
}

test('★ 渲染：点卡片即预览；编辑 / 单聊 / 删除按钮把 id 回传（并拦住冒泡）', () => {
  const clicks = []
  const tree = renderBotManager(fakeH, managerCards(BOTS), {
    t: (key, params) => `${key}${params === undefined ? '' : JSON.stringify(params)}`,
    onCreate: () => clicks.push('new'),
    onEdit: (id) => clicks.push('edit:' + id),
    onPreview: (id) => clicks.push('preview:' + id),
    onChat: (id) => clicks.push('chat:' + id),
    onDelete: (id) => clicks.push('delete:' + id),
  })
  const nodes = flatten(tree)
  const buttons = nodes.filter((node) => node?.type === 'button')
  const byTestId = (id) => buttons.find((button) => button.props['data-testid'] === id)
  assert.ok(byTestId('at-manage-new'), '新建按钮')
  // 用户 2026-12-04：点卡片本身 = 预览，不再需要「预览」按钮。
  const card = nodes.find((node) => node?.props?.['data-testid'] === 'at-manage-card-b_lead')
  assert.ok(card !== undefined, '管理卡本身')
  assert.equal(card.props.role, 'button', '整张卡是一个可点的按钮')
  card.props.onClick()
  assert.deepEqual(clicks, ['preview:b_lead'])

  // 卡里的按钮必须 stopPropagation，否则点"编辑"会先弹预览。
  let stopped = 0
  const evt = { stopPropagation: () => { stopped += 1 } }
  byTestId('at-manage-edit-b_lead').props.onClick(evt)
  byTestId('at-manage-chat-b_lead').props.onClick(evt)
  byTestId('at-manage-delete-b_lead').props.onClick(evt)
  assert.deepEqual(clicks, ['preview:b_lead', 'edit:b_lead', 'chat:b_lead', 'delete:b_lead'])
  assert.equal(stopped, 3, '三个卡内动作都拦住冒泡')
})

test('★ 渲染：删除按钮第一次显示"确认删除？"', () => {
  const tree = renderBotManager(fakeH, managerCards(BOTS), {
    t: (key) => key,
    pendingDelete: 'b_bob',
  })
  const flat = flatten(tree)
  const texts = flat.filter((node) => typeof node === 'string')
  assert.ok(texts.includes('bots.manager.confirmDelete'))
  assert.ok(texts.includes('bots.manager.delete'))
})

test('★ 渲染：没有 Bot 时仍给新建入口（新装第一屏不是死胡同）', () => {
  const tree = renderBotManager(fakeH, [], { t: (key) => key, onCreate: () => {} })
  const buttons = flatten(tree).filter((node) => node?.type === 'button')
  assert.equal(buttons.length, 1)
  assert.equal(buttons[0].props['data-testid'], 'at-manage-new')
  assert.ok(flatten(tree).includes('bots.empty'))
})

test('★ 预览抽屉：身份 / 人设 / 工作说明三段都在，未填人设显示空态', () => {
  const empty = previewModel({ id: 'b_x', name: 'X' })
  const tree = renderBotPreview(fakeH, empty, { t: (key) => key, onClose: () => {} })
  const texts = flatten(tree).filter((node) => typeof node === 'string')
  assert.ok(texts.includes('bots.preview.identity'))
  assert.ok(texts.includes('bots.preview.persona'))
  assert.ok(texts.includes('bots.preview.instructions'))
  assert.ok(texts.includes('bots.preview.empty'))
})

test('★ 预览不再有单独按钮；卡片本身进入预览（用户 2026-12-04）', () => {
  const tree = renderBotManager(fakeH, managerCards(BOTS), { t: (key) => key })
  const nodes = flatten(tree)
  assert.equal(nodes.some((node) => node?.props?.['data-testid'] === 'at-manage-preview-b_lead'), false, '预览按钮已移除')
  const card = nodes.find((node) => node?.props?.['data-testid'] === 'at-manage-card-b_lead')
  assert.equal(card.props.role, 'button', '卡片自身是可点的预览入口')
  assert.equal(card.props.tabIndex, 0, '键盘可达')
})
