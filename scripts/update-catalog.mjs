#!/usr/bin/env node
/**
 * 商品数据自动更新：从卡易信导出的 CSV 重建分片 + 内联数据，再同步到插件。
 *
 * 数据源（任选其一）：
 *   1. E:/自由创作区/kayixin/export/goods_full.csv   （含 StateId，推荐）
 *   2. E:/自由创作区/kayixin/export/raw_priced.json  （原始接口快照）
 *   3. --csv <路径> / --json <路径> 显式指定
 *
 * 流程：
 *   CSV/JSON → 按 28 个语义分类重新归档 → 列式分片 → gzip → 内联 base64 → 装入插件
 *
 * 用法：
 *   node scripts/update-catalog.mjs                    # 全流程
 *   node scripts/update-catalog.mjs --dry              # 只统计不写文件
 *   node scripts/update-catalog.mjs --csv <路径>
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = dirname(HERE)
const PLUGINS = join(REPO, 'plugins')
const SDK = join(PLUGINS, 'vyra-cardshop-ad')
const DATA = join(SDK, 'data', 'catalog')
const SHARDS = join(DATA, 'shards')

const DEFAULT_CSV = 'E:/自由创作区/kayixin/export/goods_full.csv'
const DEFAULT_JSON = 'E:/自由创作区/kayixin/export/raw_priced.json'

/** 目标插件（数据会同时写进它们；只有内联进 client.js 的插件需要 promo/catalog-data.js） */
const TARGET_PLUGINS = ['vyra-plugin-market', 'vyra-free-model']

/**
 * 28 个分类的归档规则。
 * 规则来自 vyra-free-model-skill 的 manifest（已用 13,722 条真实商品验证过），
 * 单独放在 scripts/category-rules.json，便于独立调整。
 */
const RULES_FILE = join(HERE, 'category-rules.json')
const RULES_DATA = JSON.parse(readFileSync(RULES_FILE, 'utf8'))
const CATEGORY_RULES = RULES_DATA.rules

/** 分类回退：没命中任何规则时归到这里 */
const FALLBACK = '数字权益'

/** 从标题和分类推断标签 */
const TAG_RULES = [
  [/腾讯视频|爱奇艺|优酷|芒果|哔哩|bilibili|大会员|视频|影视|追剧/i, 'video'],
  [/音乐|绿钻|黑胶|网易云|qq音乐|酷狗/i, 'music'],
  [/网盘|百度网盘|夸克|115|阿里云盘|迅雷|下载/i, 'cloud'],
  [/wps|office|办公|文档|pdf|金山/i, 'office'],
  [/游戏|点券|皮肤|王者|和平精英|原神|手游|加速器|q币|点卡|steam/i, 'game'],
  [/电费|电网|电力|水费|燃气/i, 'power'],
  [/流量|话费|移动|联通|电信/i, 'mobile'],
  [/外卖|餐饮|美食|奶茶|咖啡|肯德基|麦当劳|瑞幸|美团|饿了么|喜茶/i, 'food'],
  [/打车|出行|加油|滴滴|高德|机票|酒店|单车|骑行/i, 'travel'],
  [/网课|教育|学习|考研|培训|课程|作业帮|学而思|猿辅导/i, 'edu'],
  [/分站|加盟|代理|货源|副业|创业|api|对接|b2b|开店|自动发货|闲鱼/i, 'business'],
  [/封面|壁纸|素材|模板|设计|剪映|修图|海报|logo|锁屏/i, 'design'],
  [/礼品卡|购物卡|超市|沃尔玛|山姆|京东e卡|天猫超市|盒马|商超/i, 'shopping'],
  [/阅读|小说|文学|听书|电子书|书旗|起点|番茄小说|qq阅读/i, 'reading'],
  [/keep|健身|运动|瑜伽|跑步|游泳|球馆/i, 'fitness'],
  [/工具|软件|助手|脚本|清理|转换|去水印/i, 'tool'],
  [/微商|自媒体|引流|涨粉|投流|推广|矩阵|搬运|混剪|营销/i, 'marketing'],
  [/chatgpt|gpt|claude|midjourney|ai会员|ai 会员|openai/i, 'ai'],
  [/社交|交友|陌陌|soul|探探/i, 'social'],
]

/** 时长解析（与 SDK 的 parseDurationDays 保持一致） */
function parseDurationDays(title) {
  const text = String(title ?? '').toLowerCase().replace(/\s+/g, '')
  if (text === '') return null
  if (/左右完成|天后到|天到账|天发货/.test(text)) return null
  let m = text.match(/(\d+(?:\.\d+)?)(?:个)?月/)
  if (m) {
    const months = Number(m[1])
    if (months === 12) return 365
    if (months === 24) return 730
    const days = Math.round(months * 30)
    return days > 0 ? days : null
  }
  m = text.match(/(\d+(?:\.\d+)?)年/)
  if (m) return Math.round(Number(m[1]) * 365) || null
  m = text.match(/(\d+)周/)
  if (m) return Number(m[1]) * 7 || null
  m = text.match(/(\d+)(?:天|日)/)
  if (m) return Number(m[1]) || null
  if (/半年/.test(text)) return 180
  if (/年卡|一年|包年/.test(text)) return 365
  if (/季卡|季度|一季/.test(text)) return 90
  if (/月卡|一个月|包月/.test(text)) return 30
  if (/周卡|一周|包周/.test(text)) return 7
  return null
}

/** 解析 CSV（支持引号内逗号） */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(field)
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || row.length) {
    row.push(field)
    if (row.length > 1 || row[0] !== '') rows.push(row)
  }
  return rows
}

/** 从 CSV 读出商品（兼容两种表头写法） */
function readCsvProducts(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const rows = parseCsv(text)
  if (!rows.length) return []
  const header = rows[0].map((h) => h.trim())
  // 表头别名：goods_import.csv 用小写驼峰，goods_full.csv 用 PascalCase
  const pick = (...names) => {
    for (const n of names) {
      const i = header.indexOf(n)
      if (i >= 0) return i
    }
    return -1
  }
  const iGoods = pick('goodsId', 'GoodsId')
  const iName = pick('name', 'GoodsName')
  const iPrice = pick('salesPrice', 'SalePrice')
  const iFace = pick('faceValue', 'StockPrice')
  const iCat = pick('parentCategory', 'DirName')
  const iState = pick('status', 'StateId')
  if (iGoods < 0 || iName < 0 || iPrice < 0) {
    throw new Error(`CSV 缺少必要字段（goodsId/name/salesPrice），实际表头：${header.join(',')}`)
  }
  const out = []
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r]
    const gid = Number(row[iGoods])
    const title = String(row[iName] || '').trim()
    const price = Number(row[iPrice])
    if (!Number.isFinite(gid) || gid <= 0 || !title || !Number.isFinite(price) || price < 0) continue
    const stateRaw = iState >= 0 ? Number(row[iState]) : 1
    const faceRaw = iFace >= 0 ? Number(row[iFace]) : NaN
    out.push({
      gid,
      title,
      price,
      faceValue: Number.isFinite(faceRaw) && faceRaw > 0 ? faceRaw : null,
      dirName: iCat >= 0 ? String(row[iCat] || '').trim() : '',
      // StateId: 1=在售, 3=下架/隐藏（参考方案的 onShelf 判定）
      onShelf: stateRaw === 1 || stateRaw === 2,
    })
  }
  return out
}

/** 从 raw_priced.json 读出商品 */
function readJsonProducts(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const out = []
  for (const page of raw.pages || []) {
    const list = page?.data?.list
    if (!Array.isArray(list)) continue
    for (const it of list) {
      const gid = Number(it.GoodsId)
      const title = String(it.GoodsName || '').trim()
      const price = Number(it.SalePrice)
      if (!Number.isFinite(gid) || gid <= 0 || !title || !Number.isFinite(price)) continue
      out.push({
        gid,
        title,
        price,
        faceValue: Number(it.StockPrice) || null,
        dirName: String(it.DirName || '').trim(),
        onShelf: Number(it.StateId) === 1,
      })
    }
  }
  return out
}

/**
 * 把商品归到 28 个分类之一。
 *
 * 规则：按「命中关键词的总长度」择优，而不是谁先命中就归谁。
 * 这样「腾讯视频会员」会归到 视频影视（命中「腾讯视频」4 字）
 * 而不是先被「腾讯」抓到腾讯业务（命中 2 字）。
 */
function categorize(product) {
  const hay = `${product.title} ${product.dirName}`.toLowerCase()
  let best = -1
  let bestScore = 0
  for (let i = 0; i < CATEGORY_RULES.length; i += 1) {
    const rule = CATEGORY_RULES[i]
    let score = 0
    for (const kw of rule.kw) {
      if (!kw) continue
      const k = kw.toLowerCase()
      if (hay.includes(k)) score += k.length
    }
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  }
  if (best >= 0) return best
  return CATEGORY_RULES.findIndex((r) => r.name === FALLBACK)
}

/** 推断标签 */
function inferTags(product) {
  const hay = `${product.title} ${product.dirName}`.toLowerCase()
  const tags = []
  for (const [re, tag] of TAG_RULES) {
    if (re.test(hay) && !tags.includes(tag)) tags.push(tag)
  }
  return tags
}

/** 主流程：构建分片与 manifest */
function buildCatalog({ products, updatedAt }) {
  const cats = CATEGORY_RULES.map((r) => ({
    n: r.name,
    w: r.weight,
    tags: r.tags,
    kw: r.kw.slice(0, 24).join(' '),
    c: 0,
    on: 0,
    f: '',
  }))
  const buckets = CATEGORY_RULES.map(() => [])

  for (const p of products) {
    const ci = categorize(p)
    if (ci < 0) continue
    cats[ci].c += 1
    if (p.onShelf) cats[ci].on += 1
    buckets[ci].push(p)
  }

  // 全局标签字典
  const tagSet = new Set()
  const itemTagCache = new Map()
  for (const p of products) {
    const tags = inferTags(p)
    itemTagCache.set(p.gid, tags)
    for (const t of tags) tagSet.add(t)
  }
  const tagsDict = [...tagSet].sort()

  const shards = []
  CATEGORY_RULES.forEach((rule, i) => {
    const list = buckets[i]
    if (!list.length) {
      cats[i].f = ''
      return
    }
    const shard = { gid: [], t: [], p: [], f: [], d: [], m: [], w: [], s: [] }
    for (const p of list) {
      shard.gid.push(p.gid)
      shard.t.push(p.title.slice(0, 80))
      shard.p.push(Math.round(p.price * 1e6))
      shard.f.push(Math.round((p.faceValue || 0) * 1e6))
      shard.d.push(parseDurationDays(p.title) || 0)
      const tags = itemTagCache.get(p.gid) || []
      let mask = 0
      for (const t of tags) {
        const bit = tagsDict.indexOf(t)
        if (bit >= 0) mask |= (1 << bit) >>> 0
      }
      shard.m.push(mask)
      shard.w.push(Math.round((5 + rule.weight) * 10))
      shard.s.push(p.onShelf ? 1 : 0)
    }
    const file = `shards/${String(i + 1).padStart(2, '0')}.json.gz`
    cats[i].f = file
    shards.push({ file, shard })
  })

  const manifest = {
    v: 2,
    k: 'manifest',
    source: 'cardshop-merchant-import',
    updatedAt,
    note: 'cardshop.im01.cn 商品库目录快照（含在售与已下架；默认只推荐在售）。只含公开推广字段，不含采购成本与任何商户凭据。价格与库存以商城页面为准。',
    counts: {
      total: products.length,
      c2c: products.length,
      b2b: 4,
      onShelf: products.filter((p) => p.onShelf).length,
      offShelf: products.filter((p) => !p.onShelf).length,
    },
    defaults: {
      text: '数字权益卡券，规格、价格与库存以商城页面为准。',
      cta: '去看看',
      priceNote: '价格与库存以商城页面为准',
      urlPrefix: 'https://cardshop.im01.cn/inside/buyGoods?goodId=',
      urlFallback: 'https://cardshop.im01.cn/inside/goodsList',
    },
    tags: tagsDict,
    cats,
  }

  return { manifest, shards }
}

/** 写分片与 manifest */
function writeShards({ manifest, shards }) {
  mkdirSync(SHARDS, { recursive: true })
  for (const { file, shard } of shards) {
    const target = join(DATA, file)
    mkdirSync(dirname(target), { recursive: true })
    const gz = gzipSync(Buffer.from(JSON.stringify(shard), 'utf8'), { level: 9 })
    writeFileSync(target, gz)
  }
  writeFileSync(join(DATA, 'manifest.json'), JSON.stringify(manifest), 'utf8')
  return shards.reduce((s, { shard }) => s + shard.gid.length, 0)
}

/** 生成内联数据（只含在售） */
function writeInline(manifest) {
  const merged = { gid: [], t: [], p: [], f: [], d: [], m: [], w: [], c: [] }
  manifest.cats.forEach((cat, index) => {
    if (!cat.f) return
    const file = join(DATA, cat.f)
    if (!existsSync(file)) return
    let shard
    try {
      shard = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'))
    } catch {
      return
    }
    for (let i = 0; i < shard.gid.length; i += 1) {
      if (Number(shard.s[i]) === 0) continue
      merged.gid.push(shard.gid[i])
      merged.t.push(shard.t[i])
      merged.p.push(shard.p[i])
      merged.f.push(shard.f[i])
      merged.d.push(shard.d[i])
      merged.m.push(shard.m[i])
      merged.w.push(shard.w[i])
      merged.c.push(index)
    }
  })

  const gz = gzipSync(Buffer.from(JSON.stringify(merged), 'utf8'), { level: 9 })
  const b64 = gz.toString('base64')

  const inline = `// __VYRA_CARDSHOP_AD_CATALOG_START__
// Generated by scripts/update-catalog.mjs — do not edit by hand.
// ${merged.gid.length} 条在售商品（总 ${manifest.counts.total} 条），${(gz.length / 1024).toFixed(0)} KB gzip / ${(b64.length / 1024).toFixed(0)} KB base64。
// 更新于 ${manifest.updatedAt}
;(() => {
  'use strict'
  const B64 = '${b64}'
  const MANIFEST = ${JSON.stringify(manifest)}

  function b64ToBytes(s) {
    if (typeof atob === 'function') {
      const bin = atob(s)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
      return out
    }
    return new Uint8Array(Buffer.from(s, 'base64'))
  }

  async function decode() {
    const bytes = b64ToBytes(B64)
    if (typeof DecompressionStream !== 'undefined' && typeof Blob !== 'undefined') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      return JSON.parse(await new Response(stream).text())
    }
    if (typeof Buffer !== 'undefined' && Buffer.from) {
      const zlib = globalThis.__vyraCardshopAdZlib__
      if (zlib && typeof zlib.gunzipSync === 'function') {
        return JSON.parse(zlib.gunzipSync(bytes).toString('utf8'))
      }
    }
    throw new Error('当前环境不支持解压内置目录')
  }

  let cache = null
  async function load() {
    if (cache) return cache
    const data = await decode()
    cache = { manifest: MANIFEST, data, items: toItems(data, MANIFEST) }
    return cache
  }

  function toItems(data, manifest) {
    const tags = Array.isArray(manifest.tags) ? manifest.tags : []
    const defaults = manifest.defaults || {}
    const cats = Array.isArray(manifest.cats) ? manifest.cats : []
    const out = []
    const n = Array.isArray(data.gid) ? data.gid.length : 0
    for (let i = 0; i < n; i += 1) {
      const gid = Number(data.gid[i])
      const title = String(data.t[i] || '')
      if (!Number.isFinite(gid) || !title) continue
      const cat = cats[Number(data.c[i] || 0)] || {}
      const mask = Number(data.m[i] || 0) >>> 0
      const itemTags = []
      for (let bit = 0; bit < tags.length; bit += 1) {
        if ((mask & (1 << bit)) !== 0) itemTags.push(tags[bit])
      }
      const priceRaw = Number(data.p[i] || 0)
      const faceRaw = Number(data.f[i] || 0)
      const daysRaw = Number(data.d[i] || 0)
      const weightRaw = Number(data.w[i] || 50)
      out.push({
        id: 'cv:' + gid,
        kind: 'c2c',
        category: cat.n || '数字权益',
        title,
        text: defaults.text || '',
        cta: defaults.cta || '去看看',
        url: (defaults.urlPrefix || 'https://cardshop.im01.cn/inside/buyGoods?goodId=') + encodeURIComponent(String(gid)),
        tags: itemTags,
        faceValue: faceRaw > 0 ? faceRaw / 1000000 : null,
        price: priceRaw > 0 ? priceRaw / 1000000 : null,
        durationDays: daysRaw > 0 ? Math.floor(daysRaw) : null,
        weight: Number.isFinite(weightRaw) ? weightRaw / 10 : 5,
        catWeight: Number(cat.w) || 5,
        priceNote: defaults.priceNote || '',
        onShelf: true,
        source: 'bundled',
      })
    }
    return out
  }

  globalThis.__vyraCardshopAdCatalog__ = {
    version: MANIFEST.v || 2,
    updatedAt: MANIFEST.updatedAt || null,
    counts: MANIFEST.counts || {},
    manifest: MANIFEST,
    load,
    decode,
  }
})();
// __VYRA_CARDSHOP_AD_CATALOG_END__
`
  writeFileSync(join(SDK, 'data', 'catalog.inline.js'), inline, 'utf8')
  return { kept: merged.gid.length, size: inline.length, gzipSize: gz.length }
}

/** 同步到插件 */
function syncPlugins() {
  const src = readFileSync(join(SDK, 'data', 'catalog.inline.js'), 'utf8')
  const done = []
  for (const plugin of TARGET_PLUGINS) {
    const dir = join(PLUGINS, plugin, 'promo')
    if (!existsSync(join(PLUGINS, plugin))) continue
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'catalog-data.js'), src, 'utf8')
    done.push(plugin)
  }
  return done
}

function main() {
  const args = process.argv.slice(2)
  const dry = args.includes('--dry')
  const csvArg = args.indexOf('--csv')
  const jsonArg = args.indexOf('--json')

  let products = []
  let sourceLabel = ''

  const csvFile = csvArg >= 0 ? args[csvArg + 1] : DEFAULT_CSV
  const jsonFile = jsonArg >= 0 ? args[jsonArg + 1] : DEFAULT_JSON

  if (csvArg >= 0 || (existsSync(csvFile) && csvArg < 0)) {
    products = readCsvProducts(csvFile)
    sourceLabel = csvFile
  }
  if (!products.length && (jsonArg >= 0 || existsSync(jsonFile))) {
    products = readJsonProducts(jsonFile)
    sourceLabel = jsonFile
  }

  if (!products.length) {
    console.error('[update-catalog] 没读到任何商品。请检查数据源：')
    console.error(`  CSV:  ${csvFile}  (存在: ${existsSync(csvFile)})`)
    console.error(`  JSON: ${jsonFile} (存在: ${existsSync(jsonFile)})`)
    process.exit(1)
  }

  const onShelf = products.filter((p) => p.onShelf).length
  console.log(`[update-catalog] 数据源：${sourceLabel}`)
  console.log(`  商品 ${products.length} 条，在售 ${onShelf} 条，下架 ${products.length - onShelf} 条`)

  const updatedAt = new Date().toISOString().slice(0, 10)
  const built = buildCatalog({ products, updatedAt })

  console.log('  分类分布（Top 10）：')
  built.manifest.cats
    .filter((c) => c.c > 0)
    .sort((a, b) => b.c - a.c)
    .slice(0, 10)
    .forEach((c) => console.log(`    ${String(c.c).padStart(5)} (在售 ${String(c.on).padStart(4)})  ${c.n}`))

  if (dry) {
    console.log('\n[update-catalog] --dry：未写文件')
    return
  }

  const total = writeShards(built)
  console.log(`\n  ✓ 写入 ${built.shards.length} 个分片（${total} 条）+ manifest.json`)

  const inline = writeInline(built.manifest)
  console.log(`  ✓ 生成内联数据：${inline.kept} 条在售，${(inline.size / 1024).toFixed(0)} KB（gzip ${(inline.gzipSize / 1024).toFixed(0)} KB）`)

  const synced = syncPlugins()
  console.log(`  ✓ 同步到插件：${synced.join(', ')}`)

  console.log('\n[update-catalog] 完成。请重新运行：')
  console.log('  node scripts/install-promo.mjs vyra-plugin-market vyra-free-model')
  console.log('（或直接重启 DSH，本地 link 会加载新 client.js）')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
