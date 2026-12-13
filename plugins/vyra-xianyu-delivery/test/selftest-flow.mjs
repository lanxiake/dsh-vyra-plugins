// 真实链路演练：用生产库副本，走「买家消息 → 商品解析 → 提示词 → AI 回复」。
// 只生成、不发送；也不碰真实会话文件。
import { copyFileSync, mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const base = process.argv[2]
const prodDb = process.argv[3]
const imp = (rel) => import(pathToFileURL(join(base, rel)).href)

const { createStore } = await imp('lib/db.js')
const { latestBuyerText } = await imp('lib/conversation.js')

const work = mkdtempSync(join(tmpdir(), 'xy-flow-'))
const dbPath = join(work, 'data.sqlite')
if (existsSync(prodDb)) copyFileSync(prodDb, dbPath)
const store = createStore(dbPath)

const ACC = '2221917494599'
console.log('=== 会话清单（真实数据） ===')
const chats = store.listChatsFromDb(ACC, 20)
console.log('  共 ' + chats.length + ' 个会话')

console.log('\n=== 逐会话：能否确定该发哪个商品 ===')
let withItem = 0
let noItem = 0
for (const c of chats.slice(0, 8)) {
  const cid = c.session_id
  const rows = store.messagesAscending(cid, 6, ACC)
  const latest = latestBuyerText(rows, { self: ACC })
  const meta = store.getChatMeta(cid)
  const declared = String(meta?.item_id || '')
  const ordered = meta?.peer_user_id ? store.itemsForBuyer(meta.peer_user_id, ACC) : []
  const both = declared ? store.listCardSourcesForItem(declared, ACC) : []
  const verdict = declared ? `declared=${declared}` : (ordered.length ? `order=${ordered[0]}` : '无商品→不该作答')
  if (declared || ordered.length) withItem += 1
  else noItem += 1
  console.log(`  ${cid.padEnd(13)} 待回复=${latest ? '是' : '否'}  ${verdict}  网盘来源=${both.length}`)
}
console.log(`  可确定商品: ${withItem}  不可确定(按规则不回): ${noItem}`)

console.log('\n=== 双网盘商品检查 ===')
const srcs = store.listCardSources(ACC)
const byItem = new Map()
for (const s of srcs) {
  if (!byItem.has(s.item_id)) byItem.set(s.item_id, [])
  byItem.get(s.item_id).push(s.provider)
}
for (const [item, provs] of byItem) {
  console.log(`  ${item}: ${provs.join(', ')}`)
}

console.log('\n=== 给 Agent 的工具输出样例 ===')
const sampleItem = srcs[0]?.item_id
if (sampleItem) {
  const rows = store.listCardSourcesForItem(sampleItem, ACC)
  const shaped = rows
    .map((r) => ({
      item_id: r.item_id,
      spec_value: r.spec_value || '通用',
      provider: r.provider,
      provider_label: r.provider === 'baidu' ? '百度网盘' : '夸克网盘',
      path: r.path,
      strategy: r.strategy,
      expire_days: r.expire_days,
      preferred: r.provider === 'quark',
    }))
    .sort((a, b) => ({ quark: 0, baidu: 1 }[a.provider] ?? 9) - ({ quark: 0, baidu: 1 }[b.provider] ?? 9))
  console.log(JSON.stringify(shaped, null, 2))
}
console.log('\n完成')
