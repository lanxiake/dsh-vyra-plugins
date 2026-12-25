// 最终验证：注入后的插件 bundle 里广告功能是否真的可用
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const PLUGIN = process.argv[2] || 'vyra-plugin-market'
/** 广告只装在试点里的市场插件；其余插件（如 vyra-free-model）反过来断言"不该有广告代码" */
const EXPECT_AD = !process.argv.includes('--no-ad')
const file = `plugins/${PLUGIN}/client.js`
const code = readFileSync(file, 'utf8')
console.log(`=== ${PLUGIN} (${(code.length / 1024).toFixed(0)} KB) ===`)

// 模拟浏览器
globalThis.window = globalThis
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ set textContent(v) {}, set id(v) {} }),
  head: { appendChild() {} },
  querySelector: () => null,
  addEventListener: () => {},
}
globalThis.localStorage = (() => {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
})()
globalThis.fetch = async () => {
  throw new Error('offline')
}

let moduleFactory = null
globalThis.window.__ModuleLoader__ = {
  load({ id, factory }) {
    moduleFactory = { id, factory }
  },
}

// 执行 bundle
try {
  new vm.Script(code, { filename: file }).runInThisContext()
  console.log('✓ bundle 执行成功，id =', moduleFactory?.id)
} catch (e) {
  console.log('✗ 执行失败:', e.message)
  console.log(e.stack.split('\n').slice(0, 5).join('\n'))
  process.exit(1)
}

const sdk = globalThis.__vyraCardshopAd__
const catalog = globalThis.__vyraCardshopAdCatalog__

if (!EXPECT_AD) {
  // 剥离广告后的插件：不该再有 SDK / 目录 / 挂载痕迹
  const leak = code.match(/__VYRA_CARDSHOP_AD|vyraCardshopAd|__vyraCardshopAdMounted__/g) || []
  console.log(`${sdk ? '✗' : '✓'} 不带广告 SDK:`, sdk?.version ?? '无（符合预期）')
  console.log(`${catalog ? '✗' : '✓'} 不带商品目录:`, catalog ? '仍挂着' : '无（符合预期）')
  console.log(`${leak.length ? '✗' : '✓'} 广告代码残留:`, leak.length ? `${leak.length} 处 ${[...new Set(leak)].join(',')}` : '0 处')
  process.exit(sdk || catalog || leak.length ? 1 : 0)
}

console.log(`${sdk ? '✓' : '✗'} 广告 SDK:`, sdk?.version)
console.log(`${catalog ? '✓' : '✗'} 商品目录:`, catalog ? `${catalog.counts?.onShelf} 条在售 / 更新于 ${catalog.updatedAt}` : '未挂载')

if (!sdk || !catalog) process.exit(1)

// 加载目录
console.log('\n=== 目录加载 ===')
const t0 = Date.now()
const loaded = await catalog.load()
console.log(`  加载 ${loaded.items.length} 条，耗时 ${Date.now() - t0}ms`)
console.log('  前 3 条:', loaded.items.slice(0, 3).map((x) => `${x.title} ¥${x.price}`).join(' | '))

// 验证 createPromo
console.log('\n=== 广告推荐（冷启动应优先 AI/影视） ===')
const promo = sdk.createPromo({ pluginId: 'verify' })
const st = await promo.status()
console.log('  status:', JSON.stringify({ source: st.catalogSource, loaded: st.catalogLoaded, cats: st.categories }))

const r = await promo.next()
console.log('  next:', r.reason, '→', r.ad?.title, '¥' + r.ad?.price, r.ad?.discount ? r.ad.discount + '折' : '')

console.log('\n=== 搜索 ===')
for (const q of ['腾讯视频', '爱奇艺会员', '网易云黑胶', 'B站', 'WPS AI']) {
  const res = await promo.search(q, { limit: 2 })
  const first = res[0]
  console.log(`  "${q}" → ${res.length} 条 ${first ? `| ${first.title.slice(0, 34)} ¥${first.price}` : ''}`)
}

console.log('\n=== 兴趣推荐（music） ===')
const promo2 = sdk.createPromo({ pluginId: 'verify', storage: (await import('node:module')).createRequire(import.meta.url) ? undefined : undefined })
promo2.configure({ interests: ['music'], frequencyPerDay: 3 })
promo2.resetHistory()
const r2 = await promo2.next()
console.log('  next:', r2.ad?.title, '¥' + r2.ad?.price)

console.log('\n=== 频控 ===')
const r3 = await promo2.next()
console.log('  第二次:', r3.reason)

console.log('\n全部验证完成 ✓')
