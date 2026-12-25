// 验证新目录/搜索模块：能读分片、能搜索、能推荐
import { readFileSync, existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = join(HERE, '..', 'plugins', 'vyra-cardshop-ad', 'lib')
const DATA = join(HERE, '..', 'plugins', 'vyra-cardshop-ad', 'data')
const CATALOG = join(DATA, 'catalog')

const { decodeShard } = await import('file://' + join(LIB, 'compact.js').replace(/\\/g, '/'))
const { createCatalogStore, discountOf, perDayOf } = await import('file://' + join(LIB, 'catalog.js').replace(/\\/g, '/'))
const { parseQuery, searchPromo } = await import('file://' + join(LIB, 'search.js').replace(/\\/g, '/'))
const { rankItems, pickAd, DEFAULT_BOOST_CATEGORIES } = await import('file://' + join(LIB, 'recommend.js').replace(/\\/g, '/'))

console.log('=== 1. 读 manifest ===')
const manifest = JSON.parse(readFileSync(join(CATALOG, 'manifest.json'), 'utf8'))
console.log('  分类数:', manifest.cats.length, '| 总条数:', manifest.counts.total, '| 在售:', manifest.counts.onShelf)

console.log('=== 2. 建目录存储 + 懒加载一个分片 ===')
const store = createCatalogStore({
  manifest,
  loadShard: async (file) => {
    const p = join(CATALOG, file)
    if (!existsSync(p)) return null
    return JSON.parse(gunzipSync(readFileSync(p)).toString('utf8'))
  },
})
console.log('  分类总数:', store.categories().length)
console.log('  加载前 size:', store.size(), 'total:', store.total())

const videoItems = await store.loadCategory('视频影视')
console.log('  视频影视 条数:', videoItems.length)
console.log('  样例:', videoItems.slice(0, 3).map((x) => `${x.title} ¥${x.price}`).join(' | '))

console.log('=== 3. 查询解析 ===')
for (const q of ['腾讯视频会员1个月', 'B站大会员', '便宜的网易云黑胶', 'ChatGPT 会员', '50元以内的奶茶券']) {
  const p = parseQuery(q)
  console.log(`  "${q}" → brands=${JSON.stringify(p.brands)} tags=${JSON.stringify(p.tags)} cats=${JSON.stringify(p.cats)} dur=${p.duration} max=${p.priceMax} sort=${p.sort}`)
}

console.log('=== 4. 搜索 ===')
for (const q of ['腾讯视频', '网易云', 'B站', '爱奇艺会员']) {
  const res = await searchPromo(store, q, { limit: 3 })
  console.log(`  "${q}" → ${res.length} 条`)
  for (const r of res.slice(0, 2)) {
    console.log(`     ¥${r.price ?? '?'} ${r.title.slice(0, 40)} [${r.category}] ${r.discount != null ? r.discount + '折' : ''}`)
  }
}

console.log('=== 5. 冷启动推荐（无兴趣 → 应优先 AI/影视） ===')
const officeItems = await store.loadCategory('办公乐娱')
const gameItems = await store.loadCategory('游戏专区')
const pool = [...videoItems, ...officeItems, ...gameItems]
const state = { config: { off: false, personalized: true, frequencyPerDay: 1, interests: [] }, history: [] }
const ranked = rankItems(pool, { state })
console.log('  默认优先分类:', DEFAULT_BOOST_CATEGORIES.join(', '))
for (const { item, score } of ranked.slice(0, 8)) {
  console.log(`     ${score.toFixed(0).padStart(4)}  ${item.title.slice(0, 42)} [${item.category}] ¥${item.price}`)
}

console.log('=== 6. 有兴趣时（music） ===')
const state2 = { config: { off: false, personalized: true, frequencyPerDay: 1, interests: ['music'] }, history: [] }
const musicItems = await store.loadCategory('音乐会员')
const ranked2 = rankItems([...musicItems, ...pool], { state: state2 })
for (const { item, score, hits } of ranked2.slice(0, 5)) {
  console.log(`     ${score.toFixed(0).padStart(4)}  hits=${hits}  ${item.title.slice(0, 42)} [${item.category}]`)
}

console.log('\n=== 7. pickAd ===')
const ad = pickAd(pool, { state })
console.log('  ', ad.title, '¥' + ad.price, '| 折扣:', ad.discount, '| 日均:', ad.perDay, '| label:', ad.label)
console.log('  url:', ad.url)
