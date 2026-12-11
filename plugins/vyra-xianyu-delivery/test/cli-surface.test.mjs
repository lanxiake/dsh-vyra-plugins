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
    // 商品写操作：只读时商品是一张图，改不了价、下不了架。
    itemEditDetail: 'item-edit-detail',
    itemUpdate: 'item-update',
    itemDelete: 'item-delete',
    itemPolish: 'item-polish',
    mediaUpload: 'media-upload',
    categoryRecommend: 'category-recommend',
  }
  for (const [method, command] of Object.entries(expect)) {
    assert.equal(typeof cli[method], 'function', `cli.${method} 缺失`)
    assert.ok(worker.includes(`"${command}":`), `worker.py 里没有 "${command}" 命令（对应 cli.${method}）`)
  }
})

test('worker.py 的 COMMANDS 在 publish 定义之前引用它，新增命令必须用 lambda', () => {
  const worker = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')
  const commandsAt = worker.indexOf('COMMANDS = {')
  const publishAt = worker.indexOf('def publish(')
  assert.ok(commandsAt > 0 && publishAt > 0)
  assert.ok(commandsAt < publishAt, '这个文件里 COMMANDS 就是写在函数定义之前的，靠 lambda 延迟求值')
  // 直接从 COMMANDS 里写函数名会 NameError；只允许 lambda 形式。
  const block = worker.slice(commandsAt, worker.indexOf('}', commandsAt))
  for (const line of block.split('\n')) {
    const m = line.match(/^\s*"([\w-]+)":\s*(.+?),\s*$/)
    if (!m) continue
    assert.ok(m[2].startsWith('lambda'), `COMMANDS["${m[1]}"] 必须以 lambda 开头，否则 NameError`)
  }
})

test('worker.py 的 gps 是「纬度,经度」，不是经度在前', () => {
  const worker = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')
  assert.ok(
    worker.includes('f"{_lat},{_lng}"'),
    'gps 必须纬度在前；经度在前会把商品定位到海里',
  )
  assert.ok(!worker.includes('f"{first.get(\'longitude\', \'\')},{first.get(\'latitude\', \'\')}"'), '旧的经度在前写法必须删掉')
})

test('worker.py 的「无需邮寄」不发 supportFreight:true + templateId:0', () => {
  const worker = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')
  const publishBody = worker.slice(worker.indexOf('def publish('))
  const noneBranch = publishBody.indexOf('elif delivery == "无需邮寄"')
  assert.equal(noneBranch, -1, '无需邮寄分支必须删掉，落到默认值 supportFreight:false')
})
