// 工具定义自检：名称、参数 schema、输出 render 都必须齐全，否则主 Agent 看不到。
// 跑法：node plugins/vyra-xianyu-delivery/test/tools-check.mjs
import assert from 'node:assert/strict'
import { createXianyuTools } from '../lib/tools.js'

const tools = createXianyuTools({
  cli: {},
  store: {},
  dispatcher: {},
  getAccount: () => 'acc',
})

// 数量跟着能力走：10 个闲鱼能力里多了 netdisk_link（新发分享）+ deliver（手动补发）。
// ask_owner_for_help 不在这一组：它只下发给客服 Agent，不进主 Agent 的工具面板。
assert.equal(tools.length, 18, '工具数量应为 18（12 个闲鱼能力 + 绑定客服 + 保存客服 + 发布/草稿 + 预检/配置更新）')

const names = new Set()
for (const tool of tools) {
  assert.match(tool.name, /^xianyu_[a-z_]+$/, `工具名不规范：${tool.name}`)
  assert.ok(!names.has(tool.name), `重复工具名：${tool.name}`)
  names.add(tool.name)
  assert.equal(typeof tool.description, 'string')
  assert.ok(tool.description.length >= 10, `${tool.name} 描述太短`)
  assert.equal(tool.parameters.type, 'object')
  assert.equal(typeof tool.output.render, 'function')
  assert.equal(typeof tool.execute, 'function')
}

for (const required of [
  'xianyu_list_chats',
  'xianyu_read_history',
  'xianyu_send_message',
  'xianyu_list_items',
  'xianyu_get_item',
  'xianyu_list_orders',
  'xianyu_order_detail',
  'xianyu_list_cards',
  'xianyu_add_card',
  'xianyu_deliver',
  'xianyu_bind_item',
  'xianyu_save_service',
  'xianyu_publish_item',
  'xianyu_draft_item',
  'xianyu_preflight_draft',
  'xianyu_update_item_config',
]) {
  assert.ok(names.has(required), `缺少工具：${required}`)
}

console.log('tools-check ok')
