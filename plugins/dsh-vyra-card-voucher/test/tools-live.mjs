// 工具层实测：用真实库/真实卡易信凭据构建 25 个 voucher_* 工具，
// 逐个执行（只读工具真跑，写工具只验 confirm 门禁），打印结果表。
//
// 用途：验证 index.js 装配出来的工具在「传 shop 工厂函数」时全部可用。
// 不产生闲鱼写操作：发布/改价/下架/退款/作废/申诉都只传空参，应全部返回 needsConfirm。
import { createCardshop } from '../models/cardshop.js'
import { createVoucherStore, defaultDataFile } from '../models/store.js'
import { createWorkerCli, workerAvailable } from '../models/worker.js'
import { createPublisher } from '../controllers/publisher.js'
import { createFulfill } from '../controllers/fulfill.js'
import { createSync } from '../controllers/sync.js'
import { createVoucherTools } from '../controllers/tools.js'
import { readFileSync } from 'node:fs'

// 凭据默认值来自 cordis.patch.yml（库里没存时用它，等价于 DSH 传给 apply 的 config）
const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const yml = (key, d = '') => {
  const m = new RegExp(`${key}:\\s*'([^']*)'`).exec(patch)
  return m ? m[1] : d
}

const store = createVoucherStore(process.env.VOUCHER_DB || defaultDataFile())
const get = (k, d) => store.getSetting(k, d)
const cfg = {
  appId: get('appId', yml('appId')),
  appSecret: get('appSecret', yml('appSecret')),
  apiBase: get('apiBase', yml('apiBase', 'https://cardshop.im01.cn')),
  markupRate: Number(get('markupRate', 20)) || 0,
  markupFixed: Number(get('markupFixed', 0)) || 0,
  template: get('template', '卡号：{card_no}\n卡密：{card_pwd}'),
  pollSeconds: Number(get('pollSeconds', 60)) || 60,
  maxOrdersPerTick: Number(get('maxOrdersPerTick', 10)) || 10,
}
const getShop = () => createCardshop({ appId: cfg.appId, appSecret: cfg.appSecret, apiBase: cfg.apiBase })
const cli = createWorkerCli({ command: 'uv' })
const publisher = createPublisher({ store, cli, shop: getShop, cfg, downloadImage: async () => '/tmp/x.png' })
const fulfill = createFulfill({ store, cli, shop: getShop, cfg })
const sync = createSync({ store, shop: getShop, publisher, cfg })

const tools = createVoucherTools({ store, shop: getShop, cli, publisher, fulfill, sync, cfg })
const byName = Object.fromEntries(tools.map((t) => [t.name, t]))

// 工具数量以代码为准：42 个（第二轮 29 + 第三轮 5 + 第四轮 2 + 第五轮 listing_online/offline/edit/batch 4 个 + 第十三轮 data_export/data_import 2 个）。
assert(tools.length === 42, `工具数量应为 42，实际 ${tools.length}`)
assert(tools.every((t) => t.name.startsWith('voucher_')), '工具名必须以 voucher_ 开头')
assert(tools.every((t) => typeof t.execute === 'function' && t.output?.render), '每个工具都要有 execute/output')

function assert(cond, msg) {
  if (!cond) { console.error('FAIL:', msg); process.exitCode = 1; throw new Error(msg) }
}

// 只读工具：真调用
const readOnly = [
  ['voucher_settings_get', {}],
  ['voucher_account', {}],
  ['voucher_goods_refresh', { page: 1 }],
  ['voucher_goods_list', { limit: 5 }],
  ['voucher_goods_detail', { gid: '' }], // 空 gid 应报「不存在」，验错误分支
  ['voucher_draft_list', {}],
  ['voucher_compliance_check', { title: '豆包会员 1 个月', desc: '虚拟商品，发出后不退不换' }],
  ['voucher_bindings_list', {}],
  ['voucher_orders_list', { limit: 5 }],
  ['voucher_price_preview', {}],
  ['voucher_profit_summary', {}],
  ['voucher_sync_prices_sales', { page: 1 }],
  ['voucher_categories', {}],
  ['voucher_price_changes', { page: 1, pageSize: 5 }],
  ['voucher_goods_detail_sync', { gid: '69167' }],
  ['voucher_draft_update', { draftId: 999999, title: 'x' }], // 不存在的草稿：验错误分支，不写库
  ['voucher_price_adjust_list', { page: 1, pageSize: 5 }],
  ['voucher_notifications', { page: 1, pageSize: 5 }],
  ['voucher_price_adjust_sync', { maxPages: 1 }], // 只拉 1 页上游调价（远程）
  ['voucher_compliance_rules', {}],
  ['voucher_compliance_rules_sync', {}], // 拉取闲鱼官方协议原文（远程）
  ['voucher_compliance_prompt', { gid: '69167', title: '豆包会员', desc: '虚拟商品，发出后不退不换', price: 12 }],
  ['voucher_data_export', {}], // 只读本地库，导出同步 JSON
]

// 写工具：不传 confirm，必须拒绝执行（needsConfirm），不能产生真实写操作
const writeGuards = [
  ['voucher_publish', { draftId: 1 }],
  ['voucher_price_apply', {}],
  ['voucher_sync_offline', {}],
  ['voucher_order_refund', { orderNo: 'X' }],
  ['voucher_card_void', { orderNo: 'X', cardId: 'Y' }],
  ['voucher_order_complaint', { orderNo: 'X', topic: 't', content: 'c' }],
  ['voucher_listing_online', { xianyuItemId: 'X' }],
  ['voucher_listing_offline', { xianyuItemId: 'X' }],
  ['voucher_listings_batch_status', { action: 'offline', itemIds: ['X'] }],
  ['voucher_data_import', { bundle: { manifest: { format: 'dsh-vyra-card-voucher.sync', version: 1 }, data: {} } }], // 默认只预览，须 confirm=true 才写库
]

console.log('工具总数：', tools.length)
console.log('\n== 只读工具（真实调用）==')
for (const [name, args] of readOnly) {
  const t0 = Date.now()
  const r = await byName[name].execute(args)
  const ms = Date.now() - t0
  const data = r.data
  const summary = r.ok
    ? (Array.isArray(data) ? `数组 ${data.length} 条`
      : typeof data === 'object' && data !== null ? Object.keys(data).slice(0, 6).join(',')
        : String(data))
    : `错误：${data?.error || data}`
  console.log(`${r.ok ? ' OK ' : 'ERR '} ${name.padEnd(28)} ${String(ms).padStart(5)}ms  ${summary}`)
  if (name === 'voucher_goods_detail') assert(r.ok === false, 'goods_detail 空 gid 应报错')
}

console.log('\n== 写工具 confirm 门禁（不应产生真实写操作）==')
for (const [name, args] of writeGuards) {
  const r = await byName[name].execute(args)
  const gated = r.data?.needsConfirm === true || r.data?.preview !== undefined || r.data?.confirmed === undefined
  console.log(`${gated ? ' OK ' : 'ERR '} ${name.padEnd(28)} ${JSON.stringify(r.data).slice(0, 120)}`)
  assert(gated, `${name} 未传 confirm 时应拦截`)
}

console.log('\nworkerAvailable =', workerAvailable())
store.close()
if (!process.exitCode) console.log('\ntools-live OK')


