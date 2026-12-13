/**
 * The pieces of "let AI help me search" that can be wrong without anyone
 * noticing: reading a model's reply, trusting a plan that has no terms, and
 * deciding which results an unmentioned one falls into.
 *
 * The model itself is not called here. A real model is an external service with
 * its own bad days; testing the parsing and the failure paths is what makes the
 * page's honesty checkable.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { extractJson, plan, triage, SEARCHABLE } from '../lib/research.js'

/** A host context whose model answers with one fixed string. */
function hostReturning(text, { selection = { provider: 'p', model: 'm' } } = {}) {
  return {
    get(name) {
      if (name === 'llm') {
        return {
          async *stream() {
            // Split the answer, because a real stream never delivers it whole.
            for (const piece of String(text).split(/(?<=\})/u).filter(Boolean)) {
              yield { type: 'text-delta', text: piece }
            }
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return selection ? { currentSelection: () => selection } : undefined
      }
      return undefined
    },
  }
}

test('extractJson · reads a bare object', () => {
  assert.deepEqual(extractJson('{"terms":["a"]}'), { terms: ['a'] })
})

test('extractJson · reads through a fenced block', () => {
  assert.deepEqual(extractJson('好的，结果如下：\n```json\n{"terms":["a","b"]}\n```\n请查收'), { terms: ['a', 'b'] })
})

test('extractJson · reads an object with prose around it', () => {
  assert.deepEqual(extractJson('我想了想 {"terms":["x"]} 就这样'), { terms: ['x'] })
})

test('extractJson · returns nothing rather than guessing', () => {
  assert.equal(extractJson('我不知道'), undefined)
  assert.equal(extractJson(''), undefined)
  assert.equal(extractJson('{ broken json'), undefined)
})

test('plan · refuses an empty question without calling the model', async () => {
  const answer = await plan(hostReturning('{}'), { question: '   ' })
  assert.equal(answer.ok, false)
  assert.match(answer.reason, /想找什么/u)
})

test('plan · reports the missing model service instead of pretending', async () => {
  const answer = await plan({ get: () => undefined }, { question: '闲鱼插件' })
  assert.equal(answer.ok, false)
  assert.match(answer.reason, /模型服务/u)
})

test('plan · reports a host with no default model selected', async () => {
  const host = hostReturning('{"terms":["a"]}', { selection: null })
  const answer = await plan(host, { question: '闲鱼插件' })
  assert.equal(answer.ok, false)
  assert.match(answer.reason, /默认模型/u)
})

test('plan · turns a reply into terms and keeps only real sources', async () => {
  const host = hostReturning(JSON.stringify({
    terms: ['闲鱼 插件', '闲鱼 卖货工具', '闲鱼 插件'],
    sources: ['bilibili', 'douyin', 'web'],
    why: '一个宽一个窄',
  }))
  const answer = await plan(host, { question: '闲鱼卖插件怎么起标题' })
  assert.equal(answer.ok, true)
  // Duplicates collapse; `douyin` is not searchable here and is dropped.
  assert.deepEqual(answer.terms, ['闲鱼 插件', '闲鱼 卖货工具'])
  assert.deepEqual(answer.sources, ['bilibili', 'web'])
  assert.equal(answer.why, '一个宽一个窄')
})

test('plan · falls back to two sources when the model names only unknown ones', async () => {
  const host = hostReturning(JSON.stringify({ terms: ['a'], sources: ['myspace'] }))
  const answer = await plan(host, { question: 'x' })
  assert.deepEqual(answer.sources, ['bilibili', 'web'])
})

test('plan · a plan with no terms is a failure, not an empty search', async () => {
  const host = hostReturning('{"terms":[],"sources":["bilibili"]}')
  const answer = await plan(host, { question: 'x' })
  assert.equal(answer.ok, false)
  assert.match(answer.reason, /搜索词/u)
})

test('plan · a reply that is not JSON keeps what the model said', async () => {
  const host = hostReturning('我觉得应该搜「闲鱼 插件」')
  const answer = await plan(host, { question: 'x' })
  assert.equal(answer.ok, false)
  assert.match(answer.reason, /没按格式/u)
  assert.match(answer.raw, /闲鱼/u)
})

test('plan · limits a term to the asked sources', async () => {
  const host = hostReturning(JSON.stringify({ terms: ['a'], sources: ['bilibili', 'web'] }))
  const answer = await plan(host, { question: 'x', sources: ['bilibili'] })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.sources, ['bilibili'])
})

test('triage · nothing to judge is a success with no rows', async () => {
  const answer = await triage(hostReturning('{}'), { question: 'x', items: [] })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.keep, [])
})

test('triage · a result the model never mentioned is kept, not dropped', async () => {
  const host = hostReturning(JSON.stringify({
    keep: [{ i: 0, why: '讲的就是这个' }],
    drop: [{ i: 2, why: '只是同名' }],
  }))
  const answer = await triage(hostReturning(JSON.stringify({
    keep: [{ i: 0, why: '讲的就是这个' }],
    drop: [{ i: 2, why: '只是同名' }],
  })), {
    question: 'x',
    items: [{ title: 'a' }, { title: 'b' }, { title: 'c' }],
  })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.keep.map((row) => row.index), [0, 1])
  // Silence is not a rejection, and the reason says so.
  assert.match(answer.keep[1].why, /没提到/u)
  assert.deepEqual(answer.drop.map((row) => row.index), [2])
})

test('triage · refuses an index that names no result', async () => {
  const host = hostReturning(JSON.stringify({ keep: [{ i: 9, why: 'out of range' }], drop: [] }))
  const answer = await triage(host, { question: 'x', items: [{ title: 'a' }] })
  // Every index the model named is bogus, so there is no judgement at all —
  // which is a failure of the call, not a silent "all dropped".
  assert.equal(answer.ok, false)
  assert.match(answer.raw, /out of range/u)
})

test('triage · a model that answers nothing useful is a failure', async () => {
  const host = hostReturning('这些都不错')
  const answer = await triage(host, { question: 'x', items: [{ title: 'a' }] })
  assert.equal(answer.ok, false)
})

test('SEARCHABLE · names only sources the search route accepts', () => {
  assert.ok(SEARCHABLE.includes('bilibili'))
  assert.ok(SEARCHABLE.includes('web'))
  assert.ok(!SEARCHABLE.includes('douyin'))
})
