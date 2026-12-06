import { createCli } from '../lib/cli.js'

const itemId = process.argv[2] || '1102185571607'
const cli = createCli()

try {
  const d = await cli.itemDetail(itemId)
  console.log('=== 基本字段 ===')
  console.log('status   :', d.status)
  console.log('price    :', d.price)
  console.log('title    :', d.title)

  const raw = d.raw?.data || {}
  console.log('\n=== 库存相关 ===')
  // 浅层扫描所有含 quantity / stock / sold / num 的键
  const seen = new Map()
  const walk = (obj, path = '') => {
    if (!obj || typeof obj !== 'object') return
    for (const [k, v] of Object.entries(obj)) {
      const p = path ? `${path}.${k}` : k
      if (/quantity|stock|sold|inventory|remain|num$/i.test(k) && (typeof v !== 'object' || v === null)) {
        seen.set(p, v)
      }
      if (typeof v === 'object' && p.split('.').length < 5) walk(v, p)
    }
  }
  walk(raw)
  if (!seen.size) console.log('（没找到库存字段）')
  for (const [k, v] of seen) console.log(`  ${k} = ${JSON.stringify(v)}`)

  console.log('\n=== itemType / 上架方式 ===')
  const pick = ['itemTypeStr', 'itemType', 'auctionType', 'simpleItem', 'itemStatus', 'itemLabelExtList']
  for (const k of pick) {
    if (raw[k] !== undefined) console.log(`  ${k} = ${JSON.stringify(raw[k]).slice(0, 200)}`)
  }
} catch (e) {
  console.log('查询失败:', e.message)
}