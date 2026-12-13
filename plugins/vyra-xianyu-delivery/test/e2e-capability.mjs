// 按参考项目的方式判定账号类型：先问鱼小铺卖家后台，失败再回落个人版。
// 这一步决定改价走 PC 链路还是 backend 链路。
import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })
const r = await cli.itemEditDetail('1103927654788')
const d = r || {}
console.log('=== 商品特征 ===')
console.log('attribute_product:', d.attribute_product)
console.log('leadCard:', d.leadCard)
console.log('itemSkillDTO:', JSON.stringify(d.itemSkillDTO || {}))
console.log('itemFrom:', d.itemFrom)
console.log('itemTypeStr:', d.itemTypeStr)
console.log('itemSkuList 数量:', (d.itemSkuList || []).length)
console.log('editorVersion:', d.editorVersion)
console.log('itemCatDTO:', JSON.stringify(d.itemCatDTO || {}))
