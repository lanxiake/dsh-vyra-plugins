// 模拟浏览器环境，验证分片加载链路完整可用
import { readFileSync, existsSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const CATALOG = join(HERE, '..', 'plugins', 'vyra-cardshop-ad', 'data', 'catalog')

const { buildInlineSource } = await import('./build-promo-inline.mjs')

// 模拟浏览器全局
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ set textContent(v) {}, set id(v) {} }),
  head: { appendChild() {} },
}
globalThis.localStorage = (() => {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
})()
// 模拟 fetch：从本地目录读文件（分片是 .gz，按原样返回字节，SDK 自己解压）
globalThis.fetch = async (url) => {
  const rel = String(url).replace(/^https?:\/\/[^/]+\//, '').replace(/^.*\/promo\//, '')
  const file = join(CATALOG, rel)
  if (!existsSync(file)) return { ok: false, status: 404 }
  const buf = readFileSync(file)
  const bytes = new Uint8Array(buf)
  return {
    ok: true,
    status: 200,
    async json() {
      // manifest.json 是纯文本
      return JSON.parse(buf.toString('utf8'))
    },
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    },
  }
}

// 浏览器需提供的解压能力（Node 22 有 DecompressionStream）
console.log('DecompressionStream 可用:', typeof DecompressionStream !== 'undefined')
console.log('Blob 可用:', typeof Blob !== 'undefined')
console.log('Response 可用:', typeof Response !== 'undefined')

const src = buildInlineSource()
new Function(src)()
const sdk = globalThis.__vyraCardshopAd__
console.log('\n✓ SDK 版本:', sdk.version)

const promo = await sdk.createPromo({
  pluginId: 'shard-test',
  dataBase: 'https://example.com/api/x/promo',
})

console.log('\n=== 1. 状态（应读到 manifest 28 分类） ===')
const st = await promo.status()
console.log(JSON.stringify(st, null, 1))

console.log('\n=== 2. 分类索引 ===')
const cats = await promo.categories()
console.log('分类数:', cats.length)
console.log(cats.slice(0, 5).map((c) => `${c.name}(${c.count}/${c.onShelf})`).join(' '))

console.log('\n=== 3. 冷启动推荐（应优先 AI/影视） ===')
const r = await promo.next()
console.log('reason:', r.reason)
if (r.ad) console.log(`  ${r.ad.title} ¥${r.ad.price} [${r.ad.category}] 折扣=${r.ad.discount}`)
console.log('  加载后状态:', JSON.stringify((await promo.status()).catalogLoaded))

console.log('\n=== 4. 搜索 ===')
for (const q of ['腾讯视频会员', '爱奇艺', '网易云黑胶', 'B站大会员']) {
  const res = await promo.search(q, { limit: 3 })
  console.log(`  "${q}" → ${res.length} 条`)
  for (const x of res.slice(0, 2)) {
    console.log(`     ¥${x.price} ${x.title.slice(0, 42)} [${x.category}]${x.discount ? ' ' + x.discount + '折' : ''}`)
  }
}

console.log('\n=== 5. 浏览分类 ===')
const vid = await promo.browse('视频影视', { limit: 5 })
console.log('视频影视前 5:')
for (const x of vid) console.log(`  ¥${x.price} ${x.title.slice(0, 42)}`)

console.log('\n=== 6. picks（候选列表） ===')
const picks = await promo.picks({ limit: 5 })
console.log(picks.map((p) => `${p.title.slice(0, 26)} ¥${p.price}`).join('\n'))

console.log('\n=== 7. 频控（第二次应被挡） ===')
const again = await promo.next()
console.log('reason:', again.reason)
