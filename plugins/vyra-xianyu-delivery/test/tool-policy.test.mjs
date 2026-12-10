// 客服 Agent 工具白名单：纯函数。
import test from 'node:test'
import assert from 'node:assert/strict'
import { READONLY_TOOLS, WRITE_TOOLS, resolveCsTools, isWriteTool } from '../lib/tool-policy.js'

test('READONLY_TOOLS 有 8 个，且与 WRITE_TOOLS 不重叠', () => {
  assert.equal(READONLY_TOOLS.length, 8)
  for (const name of READONLY_TOOLS) {
    assert.equal(WRITE_TOOLS.includes(name), false, `${name} 不应同时在写工具里`)
  }
})

test('不传 selected → 默认给出全部 8 个只读 + replyTool + helpTool', () => {
  const r = resolveCsTools()
  const expected = [...READONLY_TOOLS, 'send_buyer_reply', 'ask_owner_for_help']
  assert.deepEqual([...r.allowed].sort(), [...expected].sort())
  assert.deepEqual(r.dropped, [])
  assert.deepEqual(r.readOnly, READONLY_TOOLS)

  // 显式空数组同理。
  const empty = resolveCsTools({ selected: [] })
  assert.deepEqual([...empty.allowed].sort(), [...expected].sort())
})

test('自定义 replyTool / helpTool 会替换默认名字', () => {
  const r = resolveCsTools({ selected: ['xianyu_list_items'], replyTool: 'reply', helpTool: 'help' })
  assert.deepEqual(r.allowed, ['xianyu_list_items', 'reply', 'help'])
  assert.deepEqual(r.dropped, [])
})

test('selected 里的写工具进入 dropped，且不在 allowed 里', () => {
  const r = resolveCsTools({ selected: ['xianyu_list_chats', 'xianyu_deliver', 'xianyu_add_card'] })
  assert.deepEqual(r.dropped, ['xianyu_deliver', 'xianyu_add_card'])
  assert.equal(r.allowed.includes('xianyu_deliver'), false)
  assert.equal(r.allowed.includes('xianyu_add_card'), false)
  assert.ok(r.allowed.includes('xianyu_list_chats'))
  assert.deepEqual(r.readOnly, ['xianyu_list_chats'])
})

test('selected 是逗号分隔字符串也能解析', () => {
  const r = resolveCsTools({ selected: 'xianyu_list_chats, xianyu_deliver，xianyu_add_card' })
  assert.ok(r.allowed.includes('xianyu_list_chats'))
  assert.deepEqual(r.dropped, ['xianyu_deliver', 'xianyu_add_card'])
})

test('xianyu_netdisk_link 被当作写工具（会产生分享副作用）', () => {
  const r = resolveCsTools({ selected: ['xianyu_netdisk_link'] })
  assert.ok(r.dropped.includes('xianyu_netdisk_link'))
  assert.equal(r.allowed.includes('xianyu_netdisk_link'), false)
  assert.equal(isWriteTool('xianyu_netdisk_link'), true)
})

test('只读工具永远不会被当成 dropped', () => {
  for (const name of READONLY_TOOLS) {
    const r = resolveCsTools({ selected: [name] })
    assert.ok(r.allowed.includes(name), `${name} 应留在 allowed`)
    assert.equal(r.dropped.includes(name), false)
    assert.equal(isWriteTool(name), false)
  }
  // 全选时也全部保留。
  const all = resolveCsTools({ selected: [...READONLY_TOOLS] })
  for (const name of READONLY_TOOLS) assert.ok(all.allowed.includes(name))
  assert.deepEqual(all.dropped, [])
})

test('replyTool / helpTool 即使出现在 selected 里也不进 dropped，且不重复', () => {
  const r = resolveCsTools({ selected: ['send_buyer_reply', 'ask_owner_for_help', 'xianyu_deliver'] })
  assert.deepEqual(r.dropped, ['xianyu_deliver'])
  assert.equal(r.allowed.filter((n) => n === 'send_buyer_reply').length, 1)
  assert.equal(r.allowed.filter((n) => n === 'ask_owner_for_help').length, 1)
})

test('重复项去重，空项忽略', () => {
  const r = resolveCsTools({ selected: ['xianyu_list_chats', 'xianyu_list_chats', '  ', ''] })
  assert.equal(r.allowed.filter((n) => n === 'xianyu_list_chats').length, 1)
  assert.deepEqual(r.dropped, [])
})

test('isWriteTool：写工具 true，只读/未知 false', () => {
  assert.equal(isWriteTool('xianyu_deliver'), true)
  assert.equal(isWriteTool('xianyu_get_item'), false)
  assert.equal(isWriteTool('xianyu_not_a_tool'), false)
  assert.equal(isWriteTool(''), false)
  assert.equal(isWriteTool(undefined), false)
  assert.equal(isWriteTool(null), false)
})

test('WRITE_TOOLS 里每个名字都被 isWriteTool 认出来', () => {
  for (const name of WRITE_TOOLS) {
    assert.equal(isWriteTool(name), true, `${name} 应算写工具`)
    const r = resolveCsTools({ selected: [name] })
    assert.ok(r.dropped.includes(name), `${name} 应被丢弃`)
  }
})
