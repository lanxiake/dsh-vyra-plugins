import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })
const img = new URL('../../../.tmp-e2e/test.png', import.meta.url).pathname.replace(/^\//, '')

const r = await cli.publishItem({
  title: `【自测SKU】请勿拍-${Date.now().toString(36).slice(-5)}`,
  desc: '插件多规格自测商品，测完立即下架。请勿下单。',
  images: [img],
  price: 0.01,
  delivery: '无需邮寄',
  specs: [{ name: '套餐', values: [{ name: 'A 套餐' }, { name: 'B 套餐' }] }],
  skuRows: [
    { specs: { 套餐: 'A 套餐' }, price: 0.01, stock: 10 },
    { specs: { 套餐: 'B 套餐' }, price: 0.02, stock: 10 },
  ],
})
console.log(JSON.stringify(r, null, 1))
