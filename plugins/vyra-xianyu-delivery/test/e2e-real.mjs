// 用插件自己的 cli.js 调 worker，保证和用户操作走完全相同的链路。
import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })

const step = process.argv[2]
const img = new URL('../../../.tmp-e2e/test.png', import.meta.url).pathname.replace(/^\//, '')

try {
  if (step === 'publish') {
    const r = await cli.publishItem({
      title: `【自测】请勿拍-${Date.now().toString(36).slice(-5)}`,
      desc: '这是插件自测用的临时商品，测完立即下架。请勿下单。',
      images: [img],
      price: 0.01,
      delivery: '无需邮寄',
    })
    console.log(JSON.stringify(r, null, 1))
  } else if (step === 'detail') {
    const r = await cli.itemEditDetail(process.argv[3])
    const d = r || {}
    console.log('itemId:', d.itemId)
    console.log('itemStatus:', d.itemStatus)
    console.log('priceInCent:', d.itemPriceDTO && d.itemPriceDTO.priceInCent)
    console.log('quantity:', d.quantity)
    const skus = d.itemSkuList || []
    console.log('SKU:', skus.length)
    for (const k of skus) {
      console.log('  ', k.skuId, k.priceInCent, 'x', k.quantity, (k.propertyList || []).map((p) => p.valueText).join('/') || '(无规格)')
    }
    console.log('图片:', (d.imageInfoDOList || []).length)
    console.log('标题:', d.itemTextDTO && d.itemTextDTO.title)
  } else if (step === 'update') {
    const r = await cli.itemUpdate(process.argv[3], JSON.parse(process.argv[4]))
    console.log(JSON.stringify(r, null, 1))
  } else if (step === 'delist') {
    const r = await cli.itemDelete(process.argv[3])
    console.log(JSON.stringify(r, null, 1))
  } else if (step === 'items') {
    const r = await cli.items(20)
    for (const it of (r.items || r)) console.log(it.item_id, it.status, it.price, it.title)
  }
} catch (e) {
  console.error('ERR:', String(e.message || e))
  process.exit(1)
}
