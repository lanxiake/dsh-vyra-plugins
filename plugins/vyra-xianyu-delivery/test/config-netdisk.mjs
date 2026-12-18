// 给「闲鱼自动客服」商品配：两个网盘来源（同路径）+ generate 型卡券（每单新建链接，7 天有效）
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/db.js'

const ACC = '2221917494599'
const ITEM = '1108448472390'
const NETDISK_PATH = '开源项目资源/产品/闲鱼/DSH闲鱼客服插件-安装教程.zip'
const EXPIRE_DAYS = 7

const store = createStore(path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite'))

// ---------- 1. 两个网盘来源 ----------
const sources = {}
for (const provider of ['quark', 'baidu']) {
  const row = store.upsertCardSource({
    accountId: ACC,
    itemId: ITEM,
    specValue: '',
    provider,
    path: NETDISK_PATH,
    strategy: 'fresh',        // 每单新建分享链接
    expireDays: EXPIRE_DAYS,  // 7 天有效
  })
  sources[provider] = row
  console.log(`网盘来源 ${provider}: id=${row.id} path=${row.path} strategy=${row.strategy} expireDays=${row.expire_days}`)
}

// ---------- 2. 清掉这个商品已有的卡券（避免 ambiguous_card） ----------
const existing = (store.listCards(ACC) || []).filter((c) => String(c.item_id) === ITEM)
for (const c of existing) {
  store.deleteCard(c.id)
  console.log(`删除旧卡券 id=${c.id} name=${c.name}`)
}

// ---------- 3. generate 型卡券：内容留空，每单由网盘现生成 ----------
const cardId = store.addCard({
  accountId: ACC,
  itemId: ITEM,
  specName: '',
  specValue: '',
  name: '网盘自动发货',
  type: 'data',
  content: '',              // generate 模式内容留空
  template: '',
  delaySeconds: 0,
  mode: 'generate',         // 每单调用网盘生成
  sourceId: sources.quark.id, // 主用夸克；百度作为备用来源也登记在同一商品下
  strategy: 'fresh',
  expireDays: EXPIRE_DAYS,
})
console.log(`卡券: id=${cardId} mode=generate strategy=fresh expireDays=${EXPIRE_DAYS}`)

// ---------- 4. 复核 ----------
console.log('\n=== 复核 ===')
const cards = (store.listCards(ACC) || []).filter((c) => String(c.item_id) === ITEM)
for (const c of cards) {
  console.log('卡券:', c.id, c.name, '| mode:', c.mode, '| strategy:', c.strategy, '| expire:', c.expire_days, '| source_path:', c.source_path)
}
const srcs = (store.listCardSources(ACC) || []).filter((s) => String(s.item_id) === ITEM)
for (const s of srcs) console.log('来源:', s.provider, '|', s.path, '| strategy:', s.strategy, '| expire:', s.expire_days)

// 发货匹配自检
const hit = store.matchCard(ITEM, '', '', ACC)
console.log('\nmatchCard 结果:', hit && hit.error ? `ERR ${hit.error}` : `命中 id=${hit.id} name=${hit.name} mode=${hit.mode}`)

store.db.close()
