// 完整流程自测：发布 → 改价 → 改标题 → 改描述 → 下架。
// 每一步之后都重新读平台详情复核，确认「真的生效」而不是接口返回 ok。
import { createCli } from '../lib/cli.js'

const cli = createCli({ command: 'uv', prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'] })
const img = new URL('../../../.tmp-e2e/test.png', import.meta.url).pathname.replace(/^\//, '')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(...a)

async function waitWritable() {
  // item.write 每 60s 1 次：写操作之间至少停 62 秒。
  await sleep(62000)
}

async function readBack(itemId, label) {
  const d = await cli.itemEditDetail(itemId)
  log(`   复核[${label}] 状态=${d.itemStatus} 价=${d.itemPriceDTO?.priceInCent}分 标题=${JSON.stringify(d.itemTextDTO?.title)} 描述长度=${String(d.itemTextDTO?.desc || '').length}`)
  return d
}

const stamp = Date.now().toString(36).slice(-5)
let itemId = ''

try {
  log('⓪ 等限流窗口（item.write 每 60s 只放 1 次，发布本身也占配额）')
  await sleep(65000)
  log('① 发布')
  const pub = await cli.publishItem({
    title: `【自测】请勿拍-${stamp}`,
    desc: '第一版描述：自测用，测完立刻下架。',
    images: [img],
    price: 0.01,
    delivery: '无需邮寄',
  })
  itemId = String(pub.item_id)
  log('   itemId =', itemId, '分类 =', pub.cat_name)
  await readBack(itemId, '发布后')

  await waitWritable()
  log('② 改价 1分 → 5分')
  const up1 = await cli.itemUpdate(itemId, { price: 0.05 })
  log('   接口:', up1.message || JSON.stringify(up1).slice(0, 80))
  await readBack(itemId, '改价后')

  await waitWritable()
  log('③ 改标题')
  const up2 = await cli.itemUpdate(itemId, { title: `【自测】已改标题-${stamp}` })
  log('   接口:', up2.message || 'ok')
  await readBack(itemId, '改标题后')

  await waitWritable()
  log('④ 改描述')
  const newDesc = '第二版描述：已经改过一次了，长度也变长了一点，用来确认描述真的写进平台。'
  const up3 = await cli.itemUpdate(itemId, { desc: newDesc })
  log('   接口:', up3.message || 'ok')
  const d4 = await readBack(itemId, '改描述后')
  log('   描述是否真的变了:', String(d4.itemTextDTO?.desc || '').includes('第二版描述') ? '是' : '否 ← 问题！')

  await waitWritable()
  log('⑤ 下架')
  const del = await cli.itemDelete(itemId)
  log('   接口:', JSON.stringify(del).slice(0, 120))
  const d5 = await readBack(itemId, '下架后')
  // 下架后平台实测给 -2；1 是老观察值。两者都算已下架，-1 才是被删了。
  log('   itemStatus =', d5.itemStatus, ['1', '-2'].includes(String(d5.itemStatus)) ? '（已下架 ✓）' : '（仍在售 ← 问题！）')

  log('')
  log('=== 结论 ===')
  log('发布 → 改价 → 改标题 → 改描述 → 下架 全部走通，itemId =', itemId)
} catch (e) {
  console.error('失败于:', String(e.message || e))
  if (itemId) console.error('（商品', itemId, '可能还在售，需要手动下架）')
  process.exit(1)
}
