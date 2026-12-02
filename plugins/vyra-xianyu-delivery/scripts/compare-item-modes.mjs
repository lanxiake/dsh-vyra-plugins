import { createCli } from '../lib/cli.js'

const ids = process.argv.slice(2)
if (!ids.length) {
  console.error('用法：node scripts/compare-item-modes.mjs <商品ID> [更多ID...]')
  process.exit(2)
}

const cli = createCli()

for (const id of ids) {
  console.log(`\n${'='.repeat(56)}`)
  console.log(`商品 ${id}`)
  console.log('='.repeat(56))
  try {
    const d = await cli.itemDetail(id)
    console.log(`title : ${d.title}`)
    console.log(`price : ${d.price}  (kind: ${d.price_kind})`)
    console.log(`status: ${d.status}  (code: ${d.status_code})`)
    console.log(`cat   : ${d.category}`)

    const raw = d.raw?.data || {}
    console.log('\n--- 库存/数量相关字段 ---')
    const found = []
    const walk = (o, p = '') => {
      if (!o || typeof o !== 'object') return
      for (const [k, v] of Object.entries(o)) {
        const path = p ? `${p}.${k}` : k
        if (/quantity|stock|inventory|soldNum|remain|buyNum/i.test(k) && (typeof v !== 'object' || v === null)) {
          found.push(`${path} = ${JSON.stringify(v)}`)
        }
        if (typeof v === 'object' && path.split('.').length < 6) walk(v, path)
      }
    }
    walk(raw)
    console.log(found.length ? found.slice(0, 25).join('\n') : '（无）')

    console.log('\n--- 上架方式相关 ---')
    for (const k of ['itemTypeStr', 'itemType', 'auctionType', 'simpleItem', 'itemStatus', 'bizType', 'itemBizType']) {
      if (raw[k] !== undefined) console.log(`  ${k} = ${JSON.stringify(raw[k])}`)
    }
    // 类目信息
    const catDTO = raw.itemCatDTO || raw.categoryDO || {}
    if (catDTO.catId) console.log(`  catId = ${catDTO.catId}  (${catDTO.catName || ''})`)
  } catch (e) {
    console.log(`  查询失败: ${e.message.slice(0, 160)}`)
  }
  // 请求之间留间隔，避免风控
  await new Promise((r) => setTimeout(r, 4000))
}