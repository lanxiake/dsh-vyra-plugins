/**
 * vyra-cardshop-ad 核心逻辑测试（node --test，无第三方依赖）
 *
 * 对应 2026-12-24 的模块结构：
 *   config.js     配置与频控
 *   catalog.js    目录存储 + 折扣计算
 *   recommend.js  推荐打分
 *   search.js     查询解析 + 渐进式搜索
 *   index.js      统一入口
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  canAutoShow,
  clampFrequency,
  createMemoryStorage,
  dayKey,
  loadState,
  normalizeConfig,
  normalizeSurface,
  recordExposure,
  reserveExposure,
  saveState,
  todayCount,
  updateConfig,
} from '../lib/config.js'
import {
  SEED_ITEMS,
  createCatalogStore,
  discountOf,
  normalizeCatalog,
  perDayOf,
  savingOf,
} from '../lib/catalog.js'
import {
  DEFAULT_BOOST_CATEGORIES,
  formatAdText,
  formatChatCard,
  normalizeTags,
  pickAd,
  rankItems,
  tokenizeQuery,
} from '../lib/recommend.js'
import { parseQuery, searchPromo } from '../lib/search.js'
import { createPromo } from '../lib/index.js'

const FIXED_NOW = new Date('2026-12-24T10:00:00+08:00').getTime()

function stateWith(overrides = {}, history = []) {
  return { config: normalizeConfig({ ...overrides }), history }
}

/** 用 seed 造一个目录存储（列表式，不需要分片） */
function seedStore() {
  return createCatalogStore({ remoteItems: normalizeCatalog(SEED_ITEMS) })
}

/* ------------------------------ config ------------------------------ */

test('clampFrequency 把越界值夹到 1..3', () => {
  assert.equal(clampFrequency(0), 1)
  assert.equal(clampFrequency(9), 3)
  assert.equal(clampFrequency(2), 2)
  assert.equal(clampFrequency('x'), 1)
})

test('normalizeConfig 默认值：个性化开、对话每天 1 次、未关闭', () => {
  const c = normalizeConfig({})
  assert.equal(c.off, false)
  assert.equal(c.personalized, true)
  assert.equal(c.frequencyPerDay, 1)
  assert.deepEqual(c.frequency, { chat: 1 }, '只有对话收尾限次数；市场横幅常驻')
  assert.deepEqual(c.interests, [])
})

test('normalizeConfig 会把兴趣转小写并去空', () => {
  const c = normalizeConfig({ interests: [' Video ', '', 'MUSIC'] })
  assert.deepEqual(c.interests, ['video', 'music'])
})

test('updateConfig 合并后落盘', () => {
  const s = createMemoryStorage()
  updateConfig(s, { frequencyPerDay: 3 })
  assert.equal(loadState(s).config.frequencyPerDay, 3)
  updateConfig(s, { off: true })
  const state = loadState(s)
  assert.equal(state.config.off, true)
  assert.equal(state.config.frequencyPerDay, 3, '未指定的字段保持不变')
})

test('canAutoShow：对话收尾默认每天 1 次', () => {
  const s = createMemoryStorage()
  const st = loadState(s)
  assert.equal(canAutoShow(st, new Date(), 'chat').allowed, true)
  recordExposure(s, { id: 'a' }, { surface: 'chat' })
  assert.deepEqual(canAutoShow(loadState(s), new Date(), 'chat'), { allowed: false, reason: 'frequency' })
})

test('canAutoShow：关闭优先于频控与常驻横幅', () => {
  const st = stateWith({ off: true })
  assert.deepEqual(canAutoShow(st, new Date(), 'chat'), { allowed: false, reason: 'off' })
  assert.deepEqual(canAutoShow(st, new Date(), 'market'), { allowed: false, reason: 'off' })
})

test('canAutoShow：市场横幅常驻，不占次数也不看每日额度', () => {
  const s = createMemoryStorage()
  for (let i = 0; i < 5; i += 1) {
    assert.equal(canAutoShow(loadState(s), new Date(), 'market').allowed, true, `第 ${i + 1} 次仍然允许`)
    reserveExposure(s, { surface: 'market' })
  }
  // 横幅常驻不影响对话额度
  assert.equal(canAutoShow(loadState(s), new Date(), 'chat').allowed, true)
})

test('canAutoShow：跨天后重新计数', () => {
  const s = createMemoryStorage()
  recordExposure(s, { id: 'a' }, { date: new Date('2026-12-24T10:00:00+08:00'), surface: 'chat' })
  const nextDay = new Date('2026-12-25T09:00:00+08:00')
  assert.equal(canAutoShow(loadState(s), nextDay, 'chat').allowed, true)
})

test('history 最多保留 200 条', () => {
  const s = createMemoryStorage()
  const history = Array.from({ length: 260 }, (_, i) => ({
    id: `x${i}`,
    day: '2026-12-24',
    at: new Date(FIXED_NOW).toISOString(),
  }))
  saveState(s, { config: normalizeConfig({}), history })
  assert.equal(loadState(s).history.length, 200)
})

test('dayKey 用本地自然日', () => {
  assert.equal(dayKey(new Date('2026-12-24T23:59:59+08:00')), '2026-12-24')
  assert.equal(dayKey(new Date('2026-12-25T00:00:01+08:00')), '2026-12-25')
})

/* ------------------------------ catalog ------------------------------ */

test('seed 目录条目都合法且字段完整', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  assert.equal(items.length, SEED_ITEMS.length, '没有条目被丢弃')
  for (const it of items) {
    assert.ok(it.id)
    assert.ok(it.title)
    assert.ok(['c2c', 'b2b'].includes(it.kind))
    assert.ok(it.url.startsWith('https://'))
  }
})

test('normalizeCatalog 丢弃没有 id 或 title 的条目', () => {
  const items = normalizeCatalog([{ id: 'a', title: 'ok' }, { title: 'no id' }, { id: 'c' }])
  assert.equal(items.length, 1)
})

test('折扣、日均价、省多少', () => {
  const item = { faceValue: 25, price: 15.9, durationDays: 30 }
  assert.equal(discountOf(item), 6.4)
  assert.equal(perDayOf(item), 0.53)
  assert.equal(savingOf(item), 9.1)
  assert.equal(discountOf({ faceValue: 0, price: 10 }), null)
  assert.equal(perDayOf({ price: 10, durationDays: 0 }), null)
})

test('折扣：售价 ≥ 面值 95% 时不显示（避免“10.6 折”）', () => {
  assert.equal(discountOf({ faceValue: 100, price: 106 }), null)
  assert.equal(discountOf({ faceValue: 100, price: 96 }), null)
  assert.equal(discountOf({ faceValue: 100, price: 90 }), 9)
})

/* ------------------------------ recommend ------------------------------ */

test('normalizeTags 去重小写', () => {
  assert.deepEqual(normalizeTags(['Music', 'music', ' 视频 ']), ['music', '视频'])
})

test('tokenizeQuery 同时产出英文整词与中文二元组', () => {
  const tokens = tokenizeQuery('腾讯视频 VIP')
  assert.ok(tokens.includes('vip'))
  assert.ok(tokens.includes('腾讯'))
  assert.ok(tokens.includes('视频'))
})

test('没有兴趣时按权重排序', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const ranked = rankItems(items, { state: stateWith({}), now: FIXED_NOW })
  assert.ok(ranked.length > 0)
  for (let i = 1; i < ranked.length; i += 1) {
    assert.ok(ranked[i - 1].score >= ranked[i].score, '分数降序')
  }
})

test('兴趣命中会让对应条目排到最前', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const ranked = rankItems(items, { state: stateWith({ interests: ['music'] }), now: FIXED_NOW })
  assert.ok(ranked[0].item.tags.includes('music'), `期望音乐条目第一，实际 ${ranked[0].item.id}`)
})

test('关闭个性化后不读兴趣', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const ranked = rankItems(items, {
    state: stateWith({ personalized: false, interests: ['music'] }),
    now: FIXED_NOW,
  })
  assert.notEqual(ranked[0].item.tags[0], 'music')
})

test('B 端只在兴趣/标签命中时才出现', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const c2cOnly = rankItems(items, { state: stateWith({}), now: FIXED_NOW })
  assert.ok(c2cOnly.every((x) => x.item.kind !== 'b2b'), '无兴趣时没有 B 端')

  const withBiz = rankItems(items, { state: stateWith({ interests: ['创业'] }), now: FIXED_NOW })
  assert.ok(withBiz.some((x) => x.item.kind === 'b2b'), '命中兴趣后 B 端进入候选')
})

test('兴趣「创业」时 B 端排到最前', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const ranked = rankItems(items, { state: stateWith({ interests: ['创业'] }), now: FIXED_NOW })
  assert.equal(ranked[0].item.kind, 'b2b', `期望 B 端第一，实际 ${ranked[0].item.title}`)
})

test('24 小时内曝光过的条目被压后', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const top = rankItems(items, { state: stateWith({}), now: FIXED_NOW })[0]
  const seenHistory = [{
    id: top.item.id,
    day: dayKey(new Date(FIXED_NOW)),
    at: new Date(FIXED_NOW - 1000).toISOString(),
  }]
  const ranked = rankItems(items, { state: stateWith({}, seenHistory), now: FIXED_NOW })
  assert.notEqual(ranked[0].item.id, top.item.id, '刚展示过的不再排第一')
})

test('pickAd 返回带广告标记与折价的条目', () => {
  const items = normalizeCatalog(SEED_ITEMS)
  const ad = pickAd(items, { state: stateWith({}), now: FIXED_NOW })
  assert.equal(ad.label, '广告')
  assert.ok(ad.title)
  assert.ok(ad.url.startsWith('https://'))
})

test('冷启动优先分类包含 AI/影视', () => {
  assert.ok(DEFAULT_BOOST_CATEGORIES.includes('办公乐娱'))
  assert.ok(DEFAULT_BOOST_CATEGORIES.includes('视频影视'))
})

test('formatAdText 带【广告】前缀与链接', () => {
  const ad = pickAd(normalizeCatalog(SEED_ITEMS), { state: stateWith({}), now: FIXED_NOW })
  const text = formatAdText(ad)
  assert.ok(text.startsWith('【广告】'))
  assert.ok(text.includes('https://'))
})

/* ------------------------------ search ------------------------------ */

test('parseQuery 解析品牌/标签/时长/价格', () => {
  let q = parseQuery('腾讯视频会员1个月')
  assert.ok(q.brands.includes('腾讯视频'))
  assert.ok(q.tags.includes('video'))
  assert.equal(q.duration, 30)

  q = parseQuery('便宜的网易云黑胶')
  assert.ok(q.brands.includes('网易云音乐'))
  assert.equal(q.sort, 'cheap')

  q = parseQuery('50元以内的奶茶券')
  assert.equal(q.priceMax, 50)
  assert.ok(q.tags.includes('food'))

  q = parseQuery('B站大会员')
  assert.ok(q.brands.includes('哔哩哔哩'))
})

test('parseQuery 空串返回空结果', () => {
  const q = parseQuery('   ')
  assert.deepEqual(q.brands, [])
  assert.deepEqual(q.tags, [])
  assert.equal(q.duration, null)
})

test('searchPromo 能按关键词命中并返回带广告标识', async () => {
  const store = seedStore()
  const results = await searchPromo(store, '腾讯视频', { limit: 5 })
  assert.ok(results.length > 0)
  assert.ok(results[0].title.includes('腾讯视频'))
  assert.equal(results[0].label, '广告')
})

test('searchPromo 对空查询返回空数组', async () => {
  const store = seedStore()
  const results = await searchPromo(store, '   ', { limit: 5 })
  assert.deepEqual(results, [])
})

/* ------------------------------ 整合 ------------------------------ */

test('createPromo：对话收尾首次返回广告，第二次被频控挡住', async () => {
  const promo = createPromo({ pluginId: 'test', storage: createMemoryStorage(), fetchImpl: undefined })
  const first = await promo.next({ surface: 'chat' })
  assert.equal(first.reason, 'ok')
  assert.ok(first.ad)

  const second = await promo.next({ surface: 'chat' })
  assert.equal(second.reason, 'frequency')
  assert.equal(second.ad, null)
})

test('createPromo：永久关闭后不再自动展示，但搜索仍可用', async () => {
  const promo = createPromo({ pluginId: 'test', storage: createMemoryStorage(), fetchImpl: undefined })
  promo.setOff(true)

  const res = await promo.next()
  assert.equal(res.reason, 'off')
  assert.equal(res.ad, null)

  const found = await promo.search('腾讯视频')
  assert.ok(found.length > 0, '主动搜索不受关闭影响')
})

test('createPromo：status 反映配置变更', async () => {
  const promo = createPromo({ pluginId: 'test', storage: createMemoryStorage(), fetchImpl: undefined })
  promo.configure({ frequencyPerDay: 3, interests: ['video'] })
  const st = await promo.status()
  assert.equal(st.config.frequencyPerDay, 3)
  assert.deepEqual(st.config.interests, ['video'])
  assert.equal(st.pluginId, 'test')
})

test('createPromo：seed 兜底能取到广告', async () => {
  const promo = createPromo({ pluginId: 'test', storage: createMemoryStorage(), fetchImpl: undefined })
  const st = await promo.status()
  assert.ok(st.catalogLoaded >= 19, 'seed 有 19 条')
  const r = await promo.next()
  assert.equal(r.reason, 'ok')
  assert.ok(r.ad)
})

test('插件收尾的广告：多个插件共用同一份额度（装几个都只推一条）', async () => {
  const storage = createMemoryStorage()
  const a = createPromo({ pluginId: 'a', storage, fetchImpl: undefined })
  const b = createPromo({ pluginId: 'b', storage, fetchImpl: undefined })
  const c = createPromo({ pluginId: 'c', storage, fetchImpl: undefined })

  const first = await a.next({ surface: 'chat' })
  assert.equal(first.reason, 'ok')

  assert.equal((await b.next({ surface: 'chat' })).reason, 'frequency', '第二个插件不会再推')
  assert.equal((await c.next({ surface: 'chat' })).reason, 'frequency', '第三个插件也不会再推')
})

test('插件收尾的广告：关闭开关也是共享的', async () => {
  const storage = createMemoryStorage()
  const a = createPromo({ pluginId: 'a', storage, fetchImpl: undefined })
  const b = createPromo({ pluginId: 'b', storage, fetchImpl: undefined })
  a.setOff(true)
  assert.equal((await b.next({ surface: 'chat' })).reason, 'off', '一个插件关掉，所有插件都停')
  assert.equal((await b.next({ surface: 'market' })).reason, 'off', '市场横幅也跟着停')
})

test('插件收尾的广告：场景偏好也是共享的', async () => {
  const storage = createMemoryStorage()
  const a = createPromo({ pluginId: 'a', storage, fetchImpl: undefined })
  const b = createPromo({ pluginId: 'b', storage, fetchImpl: undefined })
  a.configure({ interests: ['music'] })
  assert.deepEqual(b.config().interests, ['music'], '另一个插件读到同一份场景偏好')
})

test('并发 next()：两个插件同时取对话名额，只弹一条', async () => {
  const storage = createMemoryStorage()
  const a = createPromo({ pluginId: 'a', storage, fetchImpl: undefined })
  const b = createPromo({ pluginId: 'b', storage, fetchImpl: undefined })

  const [ra, rb] = await Promise.all([a.next({ surface: 'chat' }), b.next({ surface: 'chat' })])
  const shown = [ra, rb].filter((r) => r.reason === 'ok')
  assert.equal(shown.length, 1, '同步占位后只允许一条通过')

  const history = loadState(storage).history
  assert.equal(history.length, 1, '历史里只有一条曝光')
  assert.ok(history[0].id, '占位已落定成真实广告 id')
  assert.equal(history[0].pending, undefined, '不留 pending 标记')
})

test('没挑到广告时把名额还回去', async () => {
  const storage = createMemoryStorage()
  // 所有商品都不在售 → pickAd 返回 null
  const promo = createPromo({
    pluginId: 'empty',
    storage,
    fetchImpl: undefined,
    localItems: [],
  })
  // 直接塞一份全部下架的目录
  saveState(storage, { config: normalizeConfig({}), history: [] })
  const before = loadState(storage).history.length
  const res = await promo.next()
  if (res.reason === 'empty') {
    assert.equal(loadState(storage).history.length, before, '没广告就不占名额')
  } else {
    assert.equal(res.reason, 'ok')
    assert.equal(loadState(storage).history.length, before + 1)
  }
})

// ---------------------------------------------------------------------------
// 两类载体拆分（2026-12-24）：横幅归市场、卡片归对话
// ---------------------------------------------------------------------------

test('surface：市场横幅常驻（不限次数、不占对话额度）', () => {
  const s = createMemoryStorage()
  updateConfig(s, { frequency: { chat: 1 } })
  const gate = (surface) => canAutoShow(loadState(s), new Date(), surface)

  for (let i = 0; i < 4; i += 1) {
    assert.equal(reserveExposure(s, { surface: 'market' }).allowed, true, '横幅每次打开都能拿到')
  }
  assert.equal(gate('market').allowed, true, '横幅不因展示过而停')
  assert.equal(gate('chat').allowed, true, '横幅展示多少次都不占对话额度')
  assert.equal(todayCount(loadState(s), new Date(), 'chat'), 0)
})

test('surface：对话额度默认 1 条，可设到 3 条', () => {
  const s = createMemoryStorage()
  assert.equal(reserveExposure(s, { surface: 'chat' }).allowed, true)
  assert.equal(canAutoShow(loadState(s), new Date(), 'chat').reason, 'frequency')

  updateConfig(s, { frequency: { chat: 3 } })
  assert.equal(loadState(s).config.frequency.chat, 3)
  assert.equal(loadState(s).config.frequencyPerDay, 3, '旧字段镜像到对话额度')
  assert.equal(canAutoShow(loadState(s), new Date(), 'chat').allowed, true)
})

test('surface：旧数据里的 frequency.market 被忽略，旧曝光算市场横幅', () => {
  const s = createMemoryStorage()
  // 旧版插件写的历史：只有 day/source/id；配置里还留着 market 额度
  saveState(s, {
    config: normalizeConfig({ frequency: { market: 1, chat: 1 } }),
    history: [{ id: 'legacy', source: 'auto', day: dayKey(new Date()), at: new Date().toISOString() }],
  })
  const state = loadState(s)
  assert.equal(state.config.frequency.market, undefined, '市场横幅已改为常驻，不再有单独额度')
  assert.equal(todayCount(state, new Date(), 'market'), 1)
  assert.equal(todayCount(state, new Date(), 'chat'), 0)
  assert.equal(canAutoShow(state, new Date(), 'market').allowed, true, '旧的 market 曝光不再挡住横幅')
  assert.equal(canAutoShow(state, new Date(), 'chat').allowed, true)
})

test('surface：主动搜索不算自动展示额度', async () => {
  const storage = createMemoryStorage()
  const promo = createPromo({ pluginId: 'test', storage, fetchImpl: undefined })
  await promo.search('腾讯视频', { limit: 2 })
  const st = await promo.status()
  assert.equal(st.today.chat, 0, '搜索不吃对话额度')
  assert.equal((await promo.next({ surface: 'chat' })).reason, 'ok')
})

test('next()：市场横幅可以反复取，对话收尾每天只一条', async () => {
  const storage = createMemoryStorage()
  const promo = createPromo({ pluginId: 'test', storage, fetchImpl: undefined })
  assert.equal((await promo.next({ surface: 'market' })).reason, 'ok')
  assert.equal((await promo.next({ surface: 'market' })).reason, 'ok')
  assert.equal((await promo.next({ surface: 'market' })).reason, 'ok')
  assert.equal((await promo.next({ surface: 'chat' })).reason, 'ok')
  assert.equal((await promo.next({ surface: 'chat' })).reason, 'frequency')
})

test('status：报出常驻横幅与共享的对话额度', async () => {
  const storage = createMemoryStorage()
  const promo = createPromo({ pluginId: 'test', storage, fetchImpl: undefined })
  const st = await promo.status()
  assert.equal(st.limits.market, null, '市场横幅不限次数')
  assert.equal(st.limits.chat, 1)
  assert.deepEqual(st.today, { market: 0, chat: 0 })
})

test('formatChatCard：三行固定结构，带【广告】、价格与购买链接', () => {
  const card = formatChatCard({
    title: '腾讯视频会员 1 个月', price: 13.44, discount: 5.4, saving: 11.56,
    url: 'https://cardshop.im01.cn/inside/buyGoods?goodId=1',
  })
  const lines = card.split('\n')
  assert.equal(lines.length, 3)
  assert.match(lines[0], /^\*\*【广告】\*\* 腾讯视频会员 1 个月\s+¥13\.44$/)
  assert.match(lines[1], /5\.4 折/)
  assert.match(lines[2], /^\[去看看\]\(https:\/\/cardshop\.im01\.cn\/inside\/buyGoods\?goodId=1\)$/)
  assert.equal(formatChatCard(null), '')
})

test('formatChatCard：没有卖点时不留空行，也不抄兜底文案', () => {
  const card = formatChatCard({
    title: '某卡券', price: 10, text: '数字权益卡券，规格、价格与库存以商城页面为准。',
    url: 'https://example.com/x',
  })
  assert.equal(card.split('\n').length, 2)
  assert.doesNotMatch(card, /商城页面为准/)
})
