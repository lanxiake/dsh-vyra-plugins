import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chatKeyAction, insertMention } from '../lib/client/bot-first.js'

const open = (active = 0) => ({
  open: true,
  active,
  items: [{ insert: 'Lead ' }, { insert: 'Critic ' }, { insert: 'Writer ' }],
})
const closed = { open: false, active: -1, items: [] }

test('★ @ 弹层：↓/↑ 在候选里循环，不越界', () => {
  assert.equal(chatKeyAction({ key: 'ArrowDown' }, open(0)).index, 1)
  assert.equal(chatKeyAction({ key: 'ArrowDown' }, open(2)).index, 0, '到底了绕回第一个')
  assert.equal(chatKeyAction({ key: 'ArrowUp' }, open(0)).index, 2, '到顶了绕回最后一个')
  assert.equal(chatKeyAction({ key: 'ArrowUp' }, open(2)).index, 1)
})

test('★ @ 弹层：开着时回车是"选中"，不是发送', () => {
  const act = chatKeyAction({ key: 'Enter' }, open(1))
  assert.equal(act.action, 'mention-pick')
  assert.equal(act.item.insert, 'Critic ')
})

test('★ @ 弹层：Esc 只关候选', () => {
  assert.equal(chatKeyAction({ key: 'Escape' }, open()).action, 'mention-close')
  assert.equal(chatKeyAction({ key: 'Escape' }, closed), null, '没开时 Esc 交回浏览器')
})

test('★ @ 弹层：没开时回车才是发送；Shift+Enter 换行', () => {
  assert.equal(chatKeyAction({ key: 'Enter' }, closed).action, 'send')
  assert.equal(chatKeyAction({ key: 'Enter', shiftKey: true }, closed), null)
})

test('★ @ 弹层：没开时 ↑↓ 不吞键（要能在输入框里移光标）', () => {
  assert.equal(chatKeyAction({ key: 'ArrowUp' }, closed), null)
  assert.equal(chatKeyAction({ key: 'ArrowDown' }, closed), null)
})

test('★ @ 弹层：输入法组字期间一律不抢键', () => {
  assert.equal(chatKeyAction({ key: 'Enter', isComposing: true }, open()), null)
  assert.equal(chatKeyAction({ key: 'Enter', keyCode: 229 }, open()), null)
  assert.equal(chatKeyAction({ key: 'Enter', isComposing: true }, closed), null)
})

test('★ @ 弹层：候选清空时回车不能变成"选中不存在的项"', () => {
  const act = chatKeyAction({ key: 'Enter' }, { open: true, active: 0, items: [] })
  assert.equal(act.action, 'send')
})

test('★ @ 插入：只替换 @ 之后打的那段，@ 本身留着', () => {
  const out = insertMention('你好 @Le', 3, 6, 'Lead ')
  assert.equal(out.text, '你好 @Lead ')
  assert.equal(out.caret, '你好 @Lead '.length)
})

test('★ @ 插入：光标在中间时只替换到光标处，后面的文字保留', () => {
  const out = insertMention('@Le 请接手', 0, 3, 'Lead ')
  assert.equal(out.text, '@Lead  请接手')
  assert.equal(out.caret, '@Lead '.length)
})

test('★ @ 插入：刚打了一个 @ 就直接选，得到一个干净的 @名字', () => {
  const out = insertMention('@', 0, 1, 'Lead ')
  assert.equal(out.text, '@Lead ')
})

test('★ @ 插入：越界的位置不至于把文本吃掉', () => {
  const out = insertMention('abc', 99, 99, 'Lead ')
  assert.equal(out.text, 'abcLead ')
})
