// 规则闸的两个配置出口：以前 index.js 读 ai.handoffKeywords / ai.askOwnerHoldingReply，
// 但 ai.js 根本没导出这两个属性，读到的永远是 undefined。
// 这里把出口钉住：改了名字或忘了导出，测试立刻红。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createAi } from '../lib/ai.js'

const AI_SRC = readFileSync(fileURLToPath(new URL('../lib/ai.js', import.meta.url)), 'utf8')
const INDEX_SRC = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')

function makeAi(config) {
  return createAi({ config, store: {}, agent: null, logger: () => {}, toolNames: [] })
}

test('createAi 导出了 handoffKeywords 与 askOwnerHoldingReply', () => {
  // 源码里必须有这两个 getter，否则 index.js 读到的是 undefined。
  assert.match(AI_SRC, /get handoffKeywords\(\)/)
  assert.match(AI_SRC, /get askOwnerHoldingReply\(\)/)
})

test('默认：不传配置时关键词为 undefined（交给默认表），安抚开关为开', () => {
  const ai = makeAi({ ai: {} })
  assert.equal(ai.handoffKeywords, undefined)
  assert.equal(ai.askOwnerHoldingReply, true)
})

test('关键词支持数组与逗号分隔字符串', () => {
  const a = makeAi({ ai: { handoffKeywords: ['退款', '投诉'] } })
  assert.deepEqual(a.handoffKeywords, ['退款', '投诉'])

  const b = makeAi({ ai: { handoffKeywords: '退款, 投诉，维权' } })
  assert.deepEqual(b.handoffKeywords, ['退款', '投诉', '维权'])
})

test('关掉安抚回复：askOwnerHoldingReply=false', () => {
  const ai = makeAi({ ai: { askOwnerHoldingReply: false } })
  assert.equal(ai.askOwnerHoldingReply, false)
})

test('askOwnerPolicy：默认 ask，配成 log 才降级为只记日志', () => {
  assert.equal(makeAi({ ai: {} }).askOwnerPolicy, 'ask')
  assert.equal(makeAi({ ai: { askOwnerPolicy: 'log' } }).askOwnerPolicy, 'log')
  assert.equal(makeAi({ ai: { askOwnerPolicy: '乱写的' } }).askOwnerPolicy, 'ask')
  assert.match(INDEX_SRC, /ai\.askOwnerPolicy/)
})

test('index.js 走的是同一套名字（防止再对不上）', () => {
  assert.match(INDEX_SRC, /ai\.handoffKeywords/)
  assert.match(INDEX_SRC, /ai\.askOwnerHoldingReply/)
})
