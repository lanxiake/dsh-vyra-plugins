// 真机自测：下架（batch.offline）之后商品还在不在、能不能被平台识别为「已下架」（= 可重新上架）。
//
// 为什么单独写一条：以前「下架」按钮走的是 com.taobao.idle.item.delete，
// 用户点一下商品就被删掉，itemStatus 变 -1，再也上架不了。这条把差别钉死。
//
// 用法：node test/e2e-offline.mjs
// 会在账号上创建一个真实在售商品，测完下架。不需要手动清理（下架后商品还在，可在 App 里删）。
import { fileURLToPath } from 'node:url'
import { createCli } from '../lib/cli.js'

const cli = createCli({
  command: 'uv',
  prefix: ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', 'vendor/worker.py'],
})

// test/ → vyra-xianyu-delivery/ → plugins/ → 仓库根/.tmp-e2e/test.png
const img = fileURLToPath(new URL('../../../.tmp-e2e/test.png', import.meta.url))
const tag = Date.now().toString(36).slice(-5)

function ok(cond, msg) {
  if (!cond) {
    console.error(`✗ ${msg}`)
    process.exitCode = 1
  } else {
    console.log(`✓ ${msg}`)
  }
}

async function status(itemId) {
  const d = await cli.itemEditDetail(itemId)
  return String(d?.itemStatus ?? '')
}

let itemId = ''
try {
  console.log('① 发布一个测试商品')
  const r = await cli.publishItem({
    title: `【自测】下架链路-${tag}`,
    desc: '这是插件自测用的临时商品，测完立即下架。请勿下单。',
    images: [img],
    price: 0.01,
    delivery: '无需邮寄',
  })
  itemId = String(r?.item_id || '')
  if (!itemId) throw new Error(`发布没有返回 itemId：${JSON.stringify(r)}`)
  console.log('   itemId =', itemId)

  // 平台写操作有 60 秒限流，发布之后等一等再去改状态。
  console.log('   等 65 秒（平台 item.write 限流）')
  await new Promise((res) => setTimeout(res, 65000))

  const before = await status(itemId)
  ok(before === '0', `下架前 itemStatus = ${before}（应为 0 在售）`)

  console.log('② 下架（batch.offline）')
  const off = await cli.itemOffline(itemId)
  console.log('   回执 =', JSON.stringify(off))
  ok(off?.ok === true, '下架接口返回成功')

  const after = await status(itemId)
  // -1 = 已删除（旧行为，就是那个 bug）；-2 / 1 = 已下架（商品还在，可在 App 重新上架）。
  // 实测 batch.offline 之后拿到的是 -2。
  ok(after === '-2' || after === '1', `下架后 itemStatus = ${after}（应为 -2 已下架）`)
  ok(after !== '-1', '商品没有被删除，仍然可以在 App 里重新上架')

  console.log('③ 再下一次（幂等性）：已下架商品重复下架不应报错到崩')
  await new Promise((res) => setTimeout(res, 65000))
  const again = await cli.itemOffline(itemId).catch((e) => ({ ok: false, error: String(e?.message || e) }))
  console.log('   回执 =', JSON.stringify(again))
  const still = await status(itemId)
  ok(still !== '-1', `重复下架后 itemStatus 仍是 ${still}（不是 -1 就算没被删）`)

  console.log(`\n结论：itemId=${itemId} 已下架未删除。可在闲鱼 App 里重新上架或删除。`)
} catch (err) {
  console.error('✗ 自测失败：', err?.message || err)
  if (itemId) console.error('   商品可能仍在售：', itemId, '请手动处理')
  process.exitCode = 1
}
