// 双模式验证：先判账号模式，再按模式改价（含 SKU）。
import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })

const mode = await cli.accountMode()
console.log('账号模式:', JSON.stringify(mode, null, 1))

if (process.argv[2] === 'sku-price') {
  const itemId = process.argv[3]
  const skuId = process.argv[4]
  const price = Number(process.argv[5])
  const r = await cli.itemSkuUpdate(itemId, [{ sku_id: skuId, price }])
  console.log('改价结果:', JSON.stringify(r, null, 1))
}
