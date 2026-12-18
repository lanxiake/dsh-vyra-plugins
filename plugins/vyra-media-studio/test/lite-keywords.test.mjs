import { test } from 'node:test'
import assert from 'node:assert/strict'

import { keywordsOf, overlapScore, rankRelated } from '../lib/keywords.js'

test('keywordsOf · 中文切成两字词，英文保留整词，停用词去掉', () => {
  const words = keywordsOf('如何用 AI 写小红书笔记')
  assert.ok(words.has('小红'))
  assert.ok(words.has('红书'))
  assert.ok(words.has('ai'))
  assert.ok(!words.has('如何'))
})

test('overlapScore · 同主题比不相关的分数高，空输入为 0', () => {
  const near = overlapScore('AI 写小红书笔记', '小红书笔记怎么写')
  const far = overlapScore('AI 写小红书笔记', '周末去爬山')
  assert.ok(near > far)
  assert.equal(far, 0)
  assert.equal(overlapScore('', '任何东西'), 0)
})

test('rankRelated · 只保留过线的，按分数从高到低，并限量', () => {
  const items = [{ t: '周末爬山攻略' }, { t: '小红书笔记排版' }, { t: '小红书笔记标题怎么写' }]
  const ranked = rankRelated('小红书笔记标题', items, (item) => item.t, { limit: 1 })
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].item.t, '小红书笔记标题怎么写')
  const all = rankRelated('小红书笔记标题', items, (item) => item.t)
  assert.deepEqual(all.map((entry) => entry.item.t), ['小红书笔记标题怎么写', '小红书笔记排版'])
})
