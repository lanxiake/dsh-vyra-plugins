/**
 * The model-backed filter in front of a search.
 *
 * Everything here runs against a stub `ctx` instead of a real model, because
 * what matters is not "does the model judge well" but "does a wrong or absent
 * judgement lose results". Each case is a failure mode that would be invisible
 * to the reader.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { filterByQuery } from '../lib/ai-filter.js'

/** A host context whose model replies with `text`. */
function modelSays(text) {
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      if (name === 'llm') {
        return {
          async *stream() {
            yield { type: 'text-delta', text }
          },
        }
      }
      return undefined
    },
  }
}

/** A host context with no model at all. */
const NO_MODEL = { get: () => undefined }

const RESULTS = [
  { title: '微信自动回复怎么设置', body: '公众号后台自带自动回复' },
  { title: '微信新功能对追星女很友好', body: '追星相关' },
  { title: '企业微信自动回复设置指南', body: '设置步骤' },
]

describe('AI 过滤搜索结果', () => {
  it('模型判定的 drop 不再入库', async () => {
    const ctx = modelSays(JSON.stringify({
      keep: [{ i: 0, why: '讲的就是这个' }, { i: 2, why: '讲的就是这个' }],
      drop: [{ i: 1, why: '在讲追星，和自动回复无关' }],
    }))
    const answer = await filterByQuery(ctx, '微信自动回复', RESULTS)
    assert.equal(answer.ok, true)
    assert.deepEqual(answer.items.map((item) => item.title), ['微信自动回复怎么设置', '企业微信自动回复设置指南'])
    assert.equal(answer.dropped.length, 1)
    assert.match(answer.dropped[0].why, /追星/u)
  })

  it('模型没提到的不算拒绝，留着', async () => {
    // A model that judged one of three rows should not delete the other two.
    const ctx = modelSays(JSON.stringify({ keep: [{ i: 0, why: '相关' }], drop: [] }))
    const answer = await filterByQuery(ctx, '微信自动回复', RESULTS)
    assert.equal(answer.ok, true)
    assert.equal(answer.items.length, 3)
    assert.equal(answer.dropped.length, 0)
  })

  it('没有模型时一条都不删，只说这次没筛', async () => {
    const answer = await filterByQuery(NO_MODEL, '微信自动回复', RESULTS)
    assert.equal(answer.ok, false)
    assert.match(answer.reason, /模型/u)
  })

  it('模型答一堆废话时不删东西', async () => {
    const answer = await filterByQuery(modelSays('我觉得都还行吧'), '微信自动回复', RESULTS)
    assert.equal(answer.ok, false)
  })

  it('编号越界的判断被忽略，不会误删别的行', async () => {
    const ctx = modelSays(JSON.stringify({
      keep: [{ i: 0, why: 'ok' }],
      drop: [{ i: 99, why: '不存在的一行' }, { i: -1, why: '负数' }],
    }))
    const answer = await filterByQuery(ctx, '微信自动回复', RESULTS)
    assert.equal(answer.ok, true)
    assert.equal(answer.items.length, 3)
    assert.equal(answer.dropped.length, 0)
  })

  it('超过十条时，模型没看到的部分原样保留', async () => {
    const many = Array.from({ length: 14 }, (unused, index) => ({ title: `第 ${index} 条` }))
    const ctx = modelSays(JSON.stringify({ keep: [{ i: 0, why: 'ok' }], drop: [] }))
    const answer = await filterByQuery(ctx, '随便', many)
    assert.equal(answer.ok, true)
    assert.equal(answer.items.length, 14)
  })

  it('空白关键词不调模型，原样返回', async () => {
    let called = false
    const ctx = {
      get(name) {
        if (name === 'agentReach') return undefined
        called = true
        return undefined
      },
    }
    const answer = await filterByQuery(ctx, '   ', RESULTS)
    assert.equal(answer.ok, true)
    assert.equal(answer.items.length, 3)
    assert.equal(called, false)
  })
})
