/**
 * 群聊视图与任务视图的**纯函数**部分。
 *
 * 这两个视图在真机上曾经整块缺失（对照表 4-x / 5-x）。把"事件 → 气泡行"与
 * "Bot 列表 → 分组"抽成纯函数，至少让"哪些事件该显示、哪些不该"这一半有可靠用例。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { chatMessages, taskGroups } from '../lib/client/bot-first.js'

const BOTS = [
  { id: 'b_lead', name: 'Lead', isDefault: true, maxConcurrentTasks: 4 },
  { id: 'b_bob', name: 'Bob', maxConcurrentTasks: 2 },
]

test('★ 群聊：group 事件变成一条 say，发言人 id 换成名字', () => {
  const rows = chatMessages([
    { kind: 'group', by: 'b_lead', text: '大家好', at: 1000 },
  ], { bots: BOTS })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'say')
  assert.equal(rows[0].who, 'Lead', 'id 换成名字')
  assert.equal(rows[0].text, '大家好')
  assert.equal(rows[0].at, 1000)
})

test('★ 群聊：dispatch 变成系统行（不是气泡）', () => {
  const rows = chatMessages([
    { kind: 'dispatch', from: 'b_lead', to: 'b_bob', task: 'k_1', at: 1001 },
  ], { bots: BOTS })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'system')
  assert.match(rows[0].text, /Lead/u)
  assert.match(rows[0].text, /Bob/u)
})

test('★ 群聊：[PASS] 不进群聊（它不是一条消息）', () => {
  const rows = chatMessages([
    { kind: 'pass', by: 'b_bob', at: 1002 },
  ], { bots: BOTS })
  assert.deepEqual(rows, [])
})

test('★ 群聊：内部事件（task-update / settle）不进群聊', () => {
  const rows = chatMessages([
    { kind: 'task-update', task: 'k_1', at: 1003 },
    { kind: 'settle', work: 'w_1', at: 1004 },
    { kind: 'group', by: 'b_bob', text: '做完了', at: 1005 },
  ], { bots: BOTS })
  assert.equal(rows.length, 1, '只有那条 group 进来')
  assert.equal(rows[0].text, '做完了')
})

test('★ 群聊：空正文的 group 跳过；认不出的发言人回退成原始 id', () => {
  const rows = chatMessages([
    { kind: 'group', by: 'b_lead', text: '   ', at: 1 },
    { kind: 'group', by: 'unknown-id', text: '我是谁', at: 2 },
  ], { bots: BOTS })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].who, 'unknown-id', '对不上名字就用 id，不编一个')
})

test('★ 群聊：非对象 / 空输入不抛', () => {
  assert.deepEqual(chatMessages(undefined, {}), [])
  assert.deepEqual(chatMessages([null, 1, 'x'], {}), [])
})

test('★ 任务视图：按 Bot 分组，没有任务的 Bot 不出现', () => {
  const bots = [
    { id: 'b_lead', name: 'Lead', maxConcurrentTasks: 4, tasks: [
      { id: 'k_1', subject: '拆接口', state: 'running' },
      { id: 'k_2', subject: '补测试', state: 'waiting' },
    ] },
    { id: 'b_bob', name: 'Bob', maxConcurrentTasks: 2, tasks: [] },
    { id: 'b_carol', name: 'Carol', maxConcurrentTasks: 1, tasks: [{ id: 'k_3', subject: '写文档', state: 'pending' }] },
  ]
  const groups = taskGroups(bots, {})
  assert.equal(groups.length, 2, 'Bob 没有任务，不占一组')
  const lead = groups.find((group) => group.bot.id === 'b_lead')
  assert.equal(lead.tasks.length, 2)
  assert.match(lead.readoutText, /\/4/u, '读数带上限')
  assert.equal(groups.find((group) => group.bot.id === 'b_carol').tasks.length, 1)
})

test('★ 任务视图：全都没任务 → 空数组（渲染层给整体空态）', () => {
  assert.deepEqual(taskGroups([{ id: 'b_x', name: 'X', tasks: [] }], {}), [])
  assert.deepEqual(taskGroups(undefined, {}), [])
})
test('★ 跨命名空间：事件写名册 id（a_）也能认出 Bot id（b_）', () => {
  // 群聊事件由 `group.js` 写，`by` 是名册 id（`a_xxx`）；快照 `bots` 给的是 Bot id（`b_xxx`）。
  // 以前只按原字符串比，私聊窗口永远匹配不上 —— "和他单独说过的话"一条也看不见。
  const bots = [{ id: 'b_0aaa', name: 'Alice' }, { id: 'b_lead', name: 'Lead' }]
  const rows = chatMessages([
    { kind: 'group', by: 'a_0aaa', text: '我在', at: 1 },
    // 成员之间的派活（`from` 是 Agent）才会画系统行；用户直说的那一句不画（见下一条）。
    { kind: 'dispatch', from: 'a_lead', to: 'a_0aaa', task: 'k_1', at: 2 },
  ], { bots })
  assert.equal(rows[0].who, 'Alice')
  assert.equal(rows[0].whoId, 'b_0aaa', 'whoId 归一化成 Bot id')
  assert.equal(rows[1].toId, 'b_0aaa', '派活目标也归一化')
  assert.equal(rows[1].taskTo, 'b_0aaa')
})

test('★ 主对话 kind=chat 的私聊归属：把发给这个人的对话归到他名下', () => {
  const bots = [{ id: 'b_a', name: 'A' }]
  const rows = chatMessages([{ kind: 'group', by: 'user', text: '@A 你好', at: 1 }], { bots })
  assert.equal(rows[0].own, true)
  assert.equal(rows[0].toId, 'b_a')
  assert.equal(messageMatches(rows[0], 'b_a'), true)
})

function messageMatches(row, botId) {
  return row.own === true ? row.toId === botId : row.whoId === botId
}

test('★ 用户自己的话要出现，但**不**再跟一行「已交给 X」（日常对话共用会话，用户 2026-12-04）', () => {
  const rows = chatMessages([
    { kind: 'user', by: 'user', text: '你好', at: 10 },
    { kind: 'dispatch', from: 'user', to: 'b_lead', task: 'k_1', text: '你好', at: 11 },
  ], { bots: BOTS })
  assert.equal(rows.length, 1, '用户那句话本身就是一个气泡；派活系统行是内部状态，不画进聊天')
  assert.equal(rows[0].kind, 'say')
  assert.equal(rows[0].own, true, '自己说的在右侧')
  assert.equal(rows[0].text, '你好')
})

test('★ 同一次派活的两次 dispatch 事件只画一行（排队时一条、投递成功后一条）', () => {
  const rows = chatMessages([
    // `group.js` 在排队那一刻写（from: 'user'）；`scheduler.js` 在投递成功再写（from: null）。
    // 后者被上面那条规则吞掉；换成成员之间的派活，两条也应并成一行。
    { kind: 'dispatch', from: 'b_lead', to: 'b_bob', task: 'k_1', at: 1001 },
    { kind: 'dispatch', from: 'b_lead', to: 'b_bob', task: 'k_1', at: 1400, delivered: true },
  ], { bots: BOTS })
  assert.equal(rows.length, 1, '同一条任务的两次派活是同一件事')
  assert.equal(rows[0].kind, 'system')
})

test('★ 不同任务的派活各占一行（去重只看 task，不吞掉别的活）', () => {
  const rows = chatMessages([
    { kind: 'dispatch', from: 'b_lead', to: 'b_bob', task: 'k_1', at: 1001 },
    { kind: 'dispatch', from: 'b_lead', to: 'b_bob', task: 'k_2', at: 1400 },
  ], { bots: BOTS })
  assert.equal(rows.length, 2)
})
