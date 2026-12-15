import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { createCli } from '../lib/cli.js'

/**
 * 现场问题（2026-12-02）：自动发货报 `cli.orderDetail is not a function`。
 *
 * 根因：worker.py 支持 order-detail / item-detail，代码里也调用了
 * cli.orderDetail() / cli.itemDetail()，但 lib/cli.js 的返回对象里没有这两个方法。
 * （2026-12-01 恢复 worker.py 时连带丢了 cli.js 的对应封装。）
 */

const cli = createCli({ command: 'uv' })

test('cli 暴露订单详情方法', () => {
  assert.equal(typeof cli.orderDetail, 'function', 'cli.orderDetail 必须是函数，否则订单详情/发货链路直接抛错')
})

test('cli 暴露商品详情方法', () => {
  assert.equal(typeof cli.itemDetail, 'function', 'cli.itemDetail 必须是函数')
})

test('cli 暴露登录刷新方法', () => {
  // worker 有 refresh 命令，refresh 链路上会用到。
  assert.equal(typeof cli.refresh, 'function', 'cli.refresh 必须是函数')
})

test('cli 的每个方法都能在 worker.py 里找到对应的命令', () => {
  const worker = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')
  // 方法名 → worker 命令名
  const expect = {
    soldList: 'sold-list',
    confirm: 'confirm',
    send: 'send',
    status: 'status',
    history: 'history',
    items: 'items',
    chats: 'chats',
    userInfo: 'user-info',
    itemDetail: 'item-detail',
    orderDetail: 'order-detail',
    refresh: 'refresh',
    publishItem: 'publish',
  }
  for (const [method, command] of Object.entries(expect)) {
    assert.equal(typeof cli[method], 'function', `cli.${method} 缺失`)
    assert.ok(worker.includes(`"${command}":`), `worker.py 里没有 "${command}" 命令（对应 cli.${method}）`)
  }
})
