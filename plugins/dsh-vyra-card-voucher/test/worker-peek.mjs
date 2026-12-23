// 真机验证辅助：直接调 worker 查看某个闲鱼商品详情（价格/状态），确认插件写入是否生效。
import { createWorkerCli } from '../models/worker.js'

const cli = createWorkerCli({ command: 'uv' })
const itemId = process.argv[2]
if (!itemId) { console.error('usage: node test/worker-peek.mjs <itemId>'); process.exit(1) }
const st = await cli.status()
console.log('status:', JSON.stringify(st))
const d = await cli.itemDetail(itemId)
const item = d?.item || d
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o?.[k]]))
console.log('item-detail:', JSON.stringify(pick(item, ['itemId', 'id', 'title', 'price', 'soldPrice', 'priceText', 'itemStatus', 'status', 'soldStatus', 'isOnSale', 'quantity'])))
console.log('raw keys:', Object.keys(item || {}).join(','))
console.log('raw:', JSON.stringify(item).slice(0, 1200))