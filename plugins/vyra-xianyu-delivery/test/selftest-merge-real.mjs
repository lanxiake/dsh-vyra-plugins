// 直接对真实 data.sqlite 跑 products 合并视图的那段逻辑。
// 不启插件、不调平台：cli 用假实现，只验证合并/健康度/孤儿识别。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createStore } from '../lib/db.js'
import { precheckItem } from '../lib/precheck.js'

const SRC = path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-merge-'))
const dst = path.join(tmpDir, 'data.sqlite')
for (const s of ['', '-wal', '-shm']) {
  if (fs.existsSync(SRC + s)) fs.copyFileSync(SRC + s, dst + s)
}

const store = createStore(dst)
const ACC = '2221917494599'
const local = store.listItems(ACC)

// 假装平台上有第一条、平台没有第二条（孤儿）
const platform = local.length ? [{ item_id: local[0].item_id, title: '平台标题', price: '1.99', image: { url: 'https://x/1.jpg' }, fishTags: { r3: { tagList: [{ data: { type: 'text', content: '212人想要' } }, { data: { type: 'img', content: '24hsIcon' } }] } } }] : []

const rows = []
const byId = new Map(local.map((it) => [String(it.item_id), it]))
const seen = new Set()
for (const it of platform) {
  seen.add(it.item_id)
  const health = precheckItem({ store, itemId: it.item_id, accountId: ACC })
  const tags = []
  for (const r of ['r3', 'r4', 'r5']) {
    for (const t of (it.fishTags?.[r]?.tagList || [])) {
      if (t?.data?.type === 'img') continue
      if (t?.data?.content) tags.push(t.data.content)
    }
  }
  rows.push({ kind: 'item', itemId: it.item_id, title: it.title, tags, missing: (health.missing || []).length })
}
for (const it of local) {
  if (seen.has(it.item_id)) continue
  rows.push({ kind: 'item', itemId: String(it.item_id), title: it.title, orphan: true })
}
for (const d of store.listDrafts({ accountId: ACC })) rows.push({ kind: 'draft', status: d.status, title: d.title })

const report = []
const say = (s) => { report.push(s); console.log(s) }
for (const r of rows) say(`${r.kind === 'draft' ? '草稿' : r.orphan ? '孤儿' : '在售'} | ${r.itemId || '-'} | ${r.title || '(无标题)'} | tags=${JSON.stringify(r.tags || [])} | 缺=${r.missing ?? '-'}`)

// 断言
const tagRow = rows.find((r) => r.tags && r.tags.length)
if (tagRow) assert.ok(!tagRow.tags.includes('24hsIcon'), 'type:img 的图标 key 不能出现在标签里')
assert.ok(rows.some((r) => r.orphan), '本地有平台没有的商品必须出现，不能丢')
say('断言：img 标签已过滤 ✓；孤儿商品已列出 ✓')

try { store.db.close() } catch { /* ignore */ }
fs.rmSync(tmpDir, { recursive: true, force: true })