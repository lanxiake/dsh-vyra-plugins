import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isWorthRemembering, extract, extractAll, looksResolved, keywordsOf,
} from '../src/client/companion/memory/extract.js'

/* ---------------------------------------------------------- 值不值得记 */

test('寒暄不值得记', () => {
  assert.equal(isWorthRemembering('嗯'), false)
  assert.equal(isWorthRemembering('好的'), false)
  assert.equal(isWorthRemembering('哈哈哈'), false)
})

test('纯标点不值得记', () => {
  assert.equal(isWorthRemembering('。。。'), false)
  assert.equal(isWorthRemembering('👍👍👍'), false)
})

test('空值不值得记', () => {
  assert.equal(isWorthRemembering(''), false)
  assert.equal(isWorthRemembering(null), false)
  assert.equal(isWorthRemembering(undefined), false)
})

test('正常的话值得记', () => {
  assert.equal(isWorthRemembering('我在赶一个 deadline'), true)
  assert.equal(isWorthRemembering('帮我看看这个 bug'), true)
})

/* ---------------------------------------------------------- 打标 */

test('deadline 类 → 高重要性', () => {
  const e = extract('我在赶一个 deadline')
  assert.ok(e.importance >= 8, `实际 ${e.importance}`)
})

test('带时间承诺 → schedule', () => {
  const e = extract('明天要把这个上线')
  assert.equal(e.kind, 'schedule')
  assert.ok(e.importance >= 7)
})

test('普通陈述 → event，重要性 3', () => {
  const e = extract('今天天气不错')
  assert.equal(e.kind, 'event')
  assert.equal(e.importance, 3)
})

test('请求类提高重要性', () => {
  const e = extract('帮我改一下这个函数')
  assert.ok(e.importance >= 6)
})

test('不值得记的返回 null', () => {
  assert.equal(extract('嗯'), null)
})

test('超长文本被截断成一句话', () => {
  const long = '这是很长的一段话'.repeat(30)
  const e = extract(long)
  assert.ok(e.text.length <= 120, `实际 ${e.text.length}`)
  assert.ok(e.text.endsWith('…'))
})

test('批量抽取会过滤掉无价值的', () => {
  const out = extractAll(['嗯', '我在赶 deadline', '哈哈', '明天上线'])
  assert.equal(out.length, 2)
  assert.ok(out.some((e) => e.text.includes('deadline')))
  assert.ok(out.some((e) => e.kind === 'schedule'))
})

test('extractAll 对空输入不炸', () => {
  assert.deepEqual(extractAll([]), [])
  assert.deepEqual(extractAll(null), [])
})

/* ---------------------------------------------------------- 已解决判断 */

test('识别「做完了」这类回复', () => {
  assert.equal(looksResolved('搞定了'), true)
  assert.equal(looksResolved('已经提交了'), true)
  assert.equal(looksResolved('完成了！'), true)
  assert.equal(looksResolved('还在弄'), false)
})

test('空值不判断成已解决', () => {
  assert.equal(looksResolved(''), false)
  assert.equal(looksResolved(null), false)
})

/* ---------------------------------------------------------- 关键词 */

test('提取英文词', () => {
  const kw = keywordsOf('我在赶 deadline 和 review')
  assert.ok(kw.includes('deadline'))
  assert.ok(kw.includes('review'))
})

test('中文按 2~3 字滑窗切', () => {
  const kw = keywordsOf('赶截止日期')
  assert.ok(kw.length > 0)
  assert.ok(kw.some((k) => k.length === 2 || k.length === 3))
})

test('空值返回空数组', () => {
  assert.deepEqual(keywordsOf(''), [])
  assert.deepEqual(keywordsOf(null), [])
})