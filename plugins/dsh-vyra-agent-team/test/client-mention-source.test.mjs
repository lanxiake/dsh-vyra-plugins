import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  AGENT_NAME_LIMIT,
  MENTION_LIMIT,
  MENTION_REF_SOURCE,
  MENTION_SOURCE,
  agentCandidates,
  agentPickOutcome,
  agentReferenceCodec,
  candidatesFromSnapshot,
  rememberAgentName,
  resetAgentNames,
  resolveAgentName,
} from '../lib/client/mention-source.js'

/**
 * 普通会话 `@` 里的 **agent 类目**（用户 2026-12-07）。
 *
 * ## 背景（第一版做错了）
 *
 * 我最初挂了一个自己的浮层去画下拉框 → 用户实测「输入 @ 只看到文件与文件夹和对话的列表，
 * 没有看到 agent 分类的列表数据」。
 *
 * 宿主的 `@` **本来就是** `inputTriggers` 那套系统，文件 / 文件夹 / 对话都是它的 source。
 * 正确做法是往里加**一组** source。这个文件钉的就是那一组的数据契约。
 */

const t = (key, vars) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`)

const BOTS = [
  { id: 'b_lead', name: 'Lead', isLead: true, badge: 'working' },
  { id: 'b_arch', name: '架构师', badge: 'pending' },
  { id: 'b_dev', name: '开发', badge: 'idle' },
  { id: 'b_req', name: '需求官', badge: 'idle' },
  { id: 'b_qa', name: '审核', badge: 'idle' },
]

// ---------------------------------------------------------------------------
// 注册描述：与宿主 `InputTriggerSource` 的形状对齐
// ---------------------------------------------------------------------------

test('★ 组描述：trigger 是 @、name 是 agent（`trigger+name` 是宿主的唯一键）', () => {
  assert.equal(MENTION_SOURCE.trigger, '@')
  assert.equal(MENTION_SOURCE.name, 'agent', '★ 与宿主的 `reference` 组区分开；重名会 throw')
  assert.equal(typeof MENTION_SOURCE.order, 'number')
  assert.equal(MENTION_SOURCE.showGroupTitle, true, '列里要有一行组标题，用户才知道这是 agent 类目')
})

test('★ order 必须小于 0：agent 组要排在最上面（用户 2026-12-07 明确要求）', () => {
  // 宿主的契约：`order` 升序，**lower = higher**（默认 0）。
  // 宿主的 `reference` 组（文件/文件夹、对话）用的是默认 0，
  // 所以任何 ≥ 0 的值都会把我们排到它**后面** —— 第一版填 10，就排到了最下面。
  assert.equal(MENTION_SOURCE.order < 0, true, '★ 必须是负数才会排在最前')
  assert.equal(MENTION_SOURCE.order, -10, '留出余量，不与将来的 0 附近的值挤在一起')
})

test('★ 引用 chip 的 source 与注册的组名是同一个值（只有一处真相）', () => {
  // ⚠️ 旧断言写的是 `'agent-team'` —— 那正是"发送时报 no serializer"的成因。
  //    现在两者必须相等，细节见下面的「insert.source 必须等于 source.name」。
  assert.equal(MENTION_REF_SOURCE, 'agent')
})

// ---------------------------------------------------------------------------
// 候选：宿主 `InputTriggerCandidate` 的形状
// ---------------------------------------------------------------------------

test('★ 空查询 → 列出全部（Lead 第一，其余保持名册顺序）', () => {
  const list = agentCandidates(BOTS, '', { t })
  assert.equal(list.length, BOTS.length)
  assert.equal(list[0].name, 'Lead', '★ Lead 排第一（它是默认应答者）')
  assert.deepEqual(list.slice(1).map((item) => item.name), ['架构师', '开发', '需求官', '审核'])
})

test('★ 每项都有宿主必填的 `name`，以及 `label` / `description` / `value`', () => {
  const [first] = agentCandidates(BOTS, '', { t })
  assert.equal(typeof first.name, 'string')
  assert.notEqual(first.name, '', '★ `name` 是身份 + 精确匹配键，不能空')
  assert.equal(first.label, 'Lead')
  // Lead 的副标题是"领队"，其余是 Bot 徽标（`badge.xxx`）。
  assert.equal(first.description, 'mention.lead')
  const arch = agentCandidates(BOTS, '架构', { t })[0]
  assert.match(arch.description, /^badge\./u)
  assert.equal(arch.value, 'b_arch', 'value 是 source 自己的 payload（agentId）')
})

test('★ 前缀命中优先（打 @架 时"架构师"第一）', () => {
  const bots = [
    { id: 'b1', name: '老架构' },
    { id: 'b2', name: '架构师' },
  ]
  assert.deepEqual(agentCandidates(bots, '架', { t }).map((item) => item.name), ['架构师', '老架构'])
})

test('★ 能按 id 搜到（英文 id 与中文名都算搜索键）', () => {
  const list = agentCandidates(BOTS, 'b_arch', { t })
  assert.deepEqual(list.map((item) => item.name), ['架构师'])
})

test('★ 大小写不敏感（@lea 找到 Lead）', () => {
  assert.deepEqual(agentCandidates(BOTS, 'lea', { t }).map((item) => item.name), ['Lead'])
})

test('★ 超过上限就截断（下拉框是"小"的）', () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ id: `b_${index}`, name: `成员${index}` }))
  assert.equal(agentCandidates(many, '', { t }).length, MENTION_LIMIT)
})

test('★ 没有 Bot / 畸形输入 → 空数组，**不抛**', () => {
  // ⚠️ 宿主自己的 `reference` source 会 throw（它需要 retained session）。我们不能：
  //    抛错会让整次 @ 菜单变成一条错误，连文件都选不了。附加信息不该有这种权力。
  for (const bots of [null, undefined, 42, 'x', [], [null, 1, {}], [{ name: '' }], [{ id: '' }]]) {
    assert.doesNotThrow(() => agentCandidates(bots, '', { t }))
    assert.deepEqual(agentCandidates(bots, '', { t }), [])
  }
})

test('没有命中 → 空数组（宿主会显示"没有匹配"）', () => {
  assert.deepEqual(agentCandidates(BOTS, 'zzz', { t }), [])
})

// ---------------------------------------------------------------------------
// onPick：必须返回 insert（引用 chip），不是纯文本
// ---------------------------------------------------------------------------

test('★ 选中 → 返回 insert（引用 chip），不是 text', () => {
  const outcome = agentPickOutcome({ candidate: { name: '架构师', value: 'b_arch' } })
  assert.ok(outcome !== undefined, '★ 不能返回 undefined：那等于"选中了什么也没发生"')
  assert.ok(outcome.insert !== undefined, '★ 要 insert，不要 text —— 用户要的是 @AGENT 这个语义')
  assert.equal(outcome.insert.source, MENTION_REF_SOURCE)
  assert.equal(outcome.insert.ref, 'b_arch', 'ref 带上 agentId（服务端要能用它定位人）')
  assert.equal(outcome.insert.label, '@架构师', 'chip 上显示的名字')
  assert.equal(outcome.insert.clipboardText, '@架构师', '复制出去仍然读得通')
  assert.equal(outcome.insert.appearance, 'session', 'appearance 只接受 session/file/folder')
})

// ---------------------------------------------------------------------------
// ★ 引用 chip 的序列化（2026-12-07 第五个坑：发送时报 no serializer）
// ---------------------------------------------------------------------------

test('★★ insert.source 必须等于 source.name —— 否则发送被拒', () => {
  // 宿主的 `serializeReference(source, ref)`：
  //   const owner = this.deps.roster.all().find((s) => s.name === source)
  //   if (owner?.codec === undefined) reject(`slash: no serializer for reference source "${source}"`)
  //
  // 第一版把 MENTION_REF_SOURCE 写成 'agent-team'（比 name 的 'agent' "更清楚"），
  // 于是按 name 反查永远找不到 owner → 用户一发送就报错、**发送被阻断**。
  assert.equal(MENTION_REF_SOURCE, MENTION_SOURCE.name, '★ 同一个 registry，两套名字必然对不上')
  assert.equal(MENTION_REF_SOURCE, 'agent')
})

test('★★ 有 codec，且两个方法都在（缺一个就等于没有）', () => {
  assert.equal(typeof agentReferenceCodec.clipboardText, 'function')
  assert.equal(typeof agentReferenceCodec.serialize, 'function')
})

test('★★ serialize 永远 resolve 一个 @名字（失败会阻断用户发送）', async () => {
  resetAgentNames()
  rememberAgentName('b_arch', '架构师')
  const text = await agentReferenceCodec.serialize('b_arch')
  assert.equal(text, '@架构师', '★ 发给模型的应该是名字，不是 b_arch')
  // 名字不知道时退回 id —— **不能抛**（契约原文：failure blocks the send）。
  const fallback = await agentReferenceCodec.serialize('b_unknown')
  assert.equal(fallback, '@b_unknown')
  // 空 ref 也要 resolve（给一个可读的占位，而不是空引用）。
  assert.equal(await agentReferenceCodec.serialize(''), '@(未知成员)')
  assert.equal(await agentReferenceCodec.serialize(null), '@(未知成员)')
})

test('★ clipboardText 带 `agent:` 前缀（复制到别处仍能看出是引用）', () => {
  assert.equal(agentReferenceCodec.clipboardText('b_arch'), 'agent:b_arch')
  assert.equal(agentReferenceCodec.clipboardText(''), '')
})

test('★ onPick 会记住名字（codec 只拿得到 ref，拿不到名字）', async () => {
  resetAgentNames()
  agentPickOutcome({ candidate: { name: '需求官', value: 'b_req' } })
  assert.equal(resolveAgentName('b_req'), '需求官')
  assert.equal(await agentReferenceCodec.serialize('b_req'), '@需求官')
})

test('★ 名字登记表有上限（不会随页面存活无限长大）', () => {
  resetAgentNames()
  for (let index = 0; index < AGENT_NAME_LIMIT + 20; index += 1) {
    rememberAgentName(`b_${index}`, `成员${index}`)
  }
  // 最早那些被挤掉了，最近的还在。
  assert.equal(resolveAgentName('b_0'), '', '最早那条该被淘汰')
  assert.equal(resolveAgentName(`b_${AGENT_NAME_LIMIT + 19}`), `成员${AGENT_NAME_LIMIT + 19}`)
})

test('★ 没有 value 时退回用名字当 ref（不返回空 ref）', () => {
  const outcome = agentPickOutcome({ candidate: { name: '开发' } })
  assert.equal(outcome.insert.ref, '开发')
})

test('★ 畸形 pick → undefined（宿主忽略这次选择，不崩）', () => {
  for (const pick of [null, undefined, {}, { candidate: null }, { candidate: {} }, { candidate: { name: '' } }]) {
    assert.doesNotThrow(() => agentPickOutcome(pick))
    assert.equal(agentPickOutcome(pick), undefined)
  }
})

// ---------------------------------------------------------------------------
// 从快照读
// ---------------------------------------------------------------------------

test('★ candidatesFromSnapshot 读的是 `bots`，不是 `agents`', () => {
  // 快照里 `agents` 是名册（含 sessionId 等），`bots` 是 Bot 视图（含 maxConcurrentTasks）。
  // 用户看到的是 Bot，所以这里读 `bots`。
  const snapshot = { bots: BOTS, agents: [{ id: 'a_1', name: '不该出现' }] }
  const list = candidatesFromSnapshot({ snapshot, query: '', t })
  assert.deepEqual(list.map((item) => item.name).sort(), BOTS.map((bot) => bot.name).sort())
  assert.equal(list.some((item) => item.name === '不该出现'), false, '★ 读错字段会让候选全错')
})

test('快照还没到 / 没有 bots → 空数组，不抛', () => {
  for (const snapshot of [null, undefined, {}, { bots: null }, 42]) {
    assert.doesNotThrow(() => candidatesFromSnapshot({ snapshot, query: '', t }))
    assert.deepEqual(candidatesFromSnapshot({ snapshot, query: '', t }), [])
  }
})
