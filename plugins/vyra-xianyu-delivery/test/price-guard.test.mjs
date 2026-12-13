// 价格底线：输出侧硬校验，纯函数。
import test from 'node:test'
import assert from 'node:assert/strict'
import { extractAmounts, checkPriceFloor, priceCorrectionPrompt } from '../lib/price-guard.js'

test('原价与现价同时出现且未击穿底线 → ok', () => {
  const r = checkPriceFloor('原价100元，现在90元', { minPrice: 90 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.hits, [])
})

test('「最低给你85」击穿 90 底线 → 不 ok，hits 含 85', () => {
  const r = checkPriceFloor('最低 85 块', { minPrice: 90 })
  assert.equal(r.ok, false)
  assert.ok(r.hits.some((h) => h.amount === 85), `hits=${JSON.stringify(r.hits)}`)
})

test('等于底线不算违规（¥90 可以）', () => {
  const r = checkPriceFloor('¥90 可以', { minPrice: 90 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.hits, [])
  // 提取到的确实是 90 的报价，只是不击穿。
  assert.deepEqual(extractAmounts('¥90 可以'), [{ amount: 90, role: 'quote', raw: '¥90' }])
})

test('折扣表达（打9.0折）不被误判', () => {
  const r = checkPriceFloor('打9.0折', { minPrice: 90 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.hits, [])
})

test('minPrice 为 0 / 负数 / 非数字时永远 ok', () => {
  for (const minPrice of [0, -1, NaN, 'abc', undefined, null]) {
    const r = checkPriceFloor('只要 1 块', { minPrice })
    assert.equal(r.ok, true, `minPrice=${String(minPrice)} 应放行`)
    assert.deepEqual(r.hits, [])
  }
})

test('区间 80-100 判违规（取更低那个）', () => {
  const r = checkPriceFloor('¥80-¥100', { minPrice: 90 })
  assert.equal(r.ok, false)
  assert.equal(r.hits[0].amount, 80)
})

test('「已支付 50 元」是 neutral，不算报价违规', () => {
  const [item] = extractAmounts('已支付 50 元')
  assert.equal(item.role, 'neutral')
  const r = checkPriceFloor('已支付 50 元', { minPrice: 90 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.hits, [])
})

test('extractAmounts：role 判定（quote / original / neutral）', () => {
  const roleOf = (text) => extractAmounts(text).map((x) => [x.amount, x.role])

  // quote：我们自己的报价 / 让步。
  assert.deepEqual(roleOf('¥90'), [[90, 'quote']])
  assert.deepEqual(roleOf('85块'), [[85, 'quote']])
  assert.deepEqual(roleOf('给你 88 元'), [[88, 'quote']])

  // original：原价 / 标价 / 别处参考价。
  assert.deepEqual(roleOf('原价¥85'), [[85, 'original']])
  assert.deepEqual(roleOf('标价100元'), [[100, 'original']])
  assert.deepEqual(roleOf('京东卖120元'), [[120, 'original']])
  assert.deepEqual(roleOf('官网 99 元'), [[99, 'original']])

  // neutral：已付 / 订单 / 余额。
  assert.deepEqual(roleOf('已付 50 元'), [[50, 'neutral']])
  assert.deepEqual(roleOf('订单金额100元'), [[100, 'neutral']])
  assert.deepEqual(roleOf('余额 30 元'), [[30, 'neutral']])
  assert.deepEqual(roleOf('拍了 90 块'), [[90, 'neutral']])
})

test('extractAmounts：一段话里多个金额按出现顺序返回，命中原文保留在 raw', () => {
  const list = extractAmounts('原价100元，现在90元')
  assert.deepEqual(list.map((x) => x.amount), [100, 90])
  assert.deepEqual(list.map((x) => x.role), ['original', 'quote'])
  assert.deepEqual(list.map((x) => x.raw), ['100元', '90元'])
})

test('extractAmounts：没有金额 / 空输入返回空数组', () => {
  assert.deepEqual(extractAmounts('几天发货'), [])
  assert.deepEqual(extractAmounts(''), [])
  assert.deepEqual(extractAmounts(undefined), [])
  assert.deepEqual(extractAmounts(null), [])
})

test('checkPriceFloor 对空文本永远 ok', () => {
  assert.deepEqual(checkPriceFloor('', { minPrice: 90 }), { ok: true, hits: [] })
  assert.deepEqual(checkPriceFloor(undefined, { minPrice: 90 }), { ok: true, hits: [] })
})

test('priceCorrectionPrompt 带上违规金额去重与底线', () => {
  const prompt = priceCorrectionPrompt([{ raw: '85' }, { raw: '85' }, { raw: ' ¥80 ' }], 90)
  assert.ok(prompt.includes('85'), prompt)
  assert.ok(prompt.includes('¥80'), prompt)
  assert.ok(prompt.includes('¥90'), prompt)
  assert.equal(prompt.split('85').length - 1, 1, '重复金额应去重')

  // 空 hits 也不崩。
  assert.equal(typeof priceCorrectionPrompt([], 90), 'string')
  assert.equal(typeof priceCorrectionPrompt(undefined, 88), 'string')
})
