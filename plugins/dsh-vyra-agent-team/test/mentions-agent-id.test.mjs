/**
 * `@agentId` 形态的解析（2026-12-07，「需求官」审查发现的静默失败面）。
 *
 * ## 问题
 *
 * 引用 chip 的 `ref` 存 **agentId**，`codec` 决定正文里写什么。我们的 codec 写 `@名字`
 * （这条对），但宿主某些路径（剪贴板、持久化草稿恢复、markdown 化）可能让正文里出现
 * `@a_6d1fcec1`。而解析器只按**名字**匹配 → 认不出 → 整条消息**静默回退给 Lead**。
 *
 * 实测（真实名册 `t_f1db549e`）：`parseMentions('@a_6d1fcec1 在吗')` 返回 `[]`，
 * 用户看到的是"我 @ 了架构师，答话的却是 Lead"，且没有任何报错。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseMentions, registerAgentIds, resolveAudience } from '../lib/mentions.js'

const ENTRIES = [
  { id: 'a_6d1fcec1', name: '架构师' },
  { id: 'a_d2d6be6f', name: '开发' },
  { id: 'a_f37a89c1', name: 'Lead' },
]

/** 生产路径的形状：名字数组 + 条目，表挂在名字数组上。 */
function makeNames() {
  const names = ENTRIES.map((entry) => entry.name)
  registerAgentIds(names, ENTRIES)
  return names
}

test('对照：没登记 id 时，`@a_xxx` 认不出（这是原来的行为）', () => {
  assert.deepEqual(parseMentions('@a_6d1fcec1 在吗', ['架构师', '开发', 'Lead']), [])
})

test('★★ 登记之后，`@agentId` 能认出，且回的是**名册里的名字**', () => {
  const names = makeNames()
  assert.deepEqual(parseMentions('@a_6d1fcec1 在吗', names), ['架构师'])
  assert.deepEqual(parseMentions('@a_f37a89c1 你有几个队员', names), ['Lead'])
})

test('★ 名字形态照常工作（不受影响）', () => {
  const names = makeNames()
  assert.deepEqual(parseMentions('@架构师 在吗', names), ['架构师'])
  assert.deepEqual(parseMentions('@Lead 在吗', names), ['Lead'])
})

test('★ 同一个容器才有表：换一个未经登记的名字数组 → 退回只认名字', () => {
  // WeakMap 键是容器。这条钉住"用法约束"，防止调用方误以为登记是全局的。
  const registered = makeNames()
  const fresh = ['架构师', '开发', 'Lead']
  assert.deepEqual(parseMentions('@a_6d1fcec1 在吗', registered), ['架构师'])
  assert.deepEqual(parseMentions('@a_6d1fcec1 在吗', fresh), [], '没登记过的容器查不到表')
})

test('★ id 后接 Latin 词体不误命中（`a_6d1fcec10` ≠ `a_6d1fcec1`）', () => {
  const names = makeNames()
  assert.deepEqual(parseMentions('@a_6d1fcec10 在吗', names), [], '长 id 不该被短 id 吃掉')
})

test('★ 大小写不敏感（id 也一样）', () => {
  const names = makeNames()
  assert.deepEqual(parseMentions('@A_6D1FCEC1 在吗', names), ['架构师'])
})

test('★ 双形态混用：名字与 id 一起点名，两个都认、顺序按首次出现', () => {
  const names = makeNames()
  assert.deepEqual(parseMentions('@架构师 和 @a_d2d6be6f 一起看', names), ['架构师', '开发'])
})

test('★ resolveAudience 与 parseMentions 一致', () => {
  const names = makeNames()
  const audience = resolveAudience('@a_f37a89c1 你有几个队员', names)
  assert.deepEqual(audience.agents, ['Lead'])
  assert.equal(audience.everyone, false)
})

test('registerAgentIds 返回 id→名字的表，并丢掉不完整条目', () => {
  const map = registerAgentIds([...ENTRIES])
  assert.equal(map.get('a_6d1fcec1'), '架构师')
  assert.equal(map.size, 3)

  const partial = registerAgentIds([{ id: 'a_1' }, { name: '无 id' }, { id: '', name: 'x' }, null, 1])
  assert.equal(partial.size, 0, '不完整的条目一个都不进表')
})

test('registerAgentIds 对畸形输入不抛', () => {
  for (const bad of [null, undefined, 42, 'x', []]) {
    assert.doesNotThrow(() => registerAgentIds(bad))
  }
  assert.doesNotThrow(() => registerAgentIds(null, null))
})