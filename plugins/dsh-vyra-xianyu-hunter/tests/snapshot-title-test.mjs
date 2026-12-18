// 快照标题/简介拆分：闲鱼搜索 title 是「标题 + 简介摘要」拼在一起的，
// 读快照时必须拆开，详情商品还要去掉正文开头重复的标题。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSnapshots } from '../lib/store.js'

const dir = mkdtempSync(join(tmpdir(), 'xianyu-title-split-'))
const legacyCombined = '闲鱼自动发货源码 支持免拼发货·AI议价 【源码交付】闲鱼自动发货 & 智能回复系统完整源码'
const row = {
  _kind: 'search',
  _keyword: '闲鱼自动发货',
  _ts: '2026-12-18T10:00:00',
  items: [
    // 旧快照 · 未抓详情：按标题上限切出标题与简介摘要
    { item_id: '1', title: legacyCombined, price: 1 },
    // 旧快照 · 已抓详情：从正文开头反推出精确标题，并把正文里的标题去掉
    {
      item_id: '2',
      title: legacyCombined,
      description: '闲鱼自动发货源码 支持免拼发货·AI议价【源码交付】闲鱼自动发货 & 智能回复系统完整源码\n正文内容',
      detail_fetched: true,
      price: 1,
    },
    // 新快照：采集端已拆好，原样保留
    { item_id: '3', title: '精确标题', summary: '简介摘要', description: '正文', detail_fetched: true },
  ],
}
writeFileSync(join(dir, 'snapshots-2026-12-18.jsonl'), `${JSON.stringify(row)}\n`)

const items = createSnapshots({ dir }).forKeyword('闲鱼自动发货')[0].items
const byId = Object.fromEntries(items.map((it) => [it.itemId, it]))

assert.equal(byId['1'].title, '闲鱼自动发货源码')
assert.equal(byId['1'].summary, '支持免拼发货·AI议价 【源码交付】闲鱼自动发货 & 智能回复系统完整源码')
assert.equal(byId['1'].description, '')

assert.equal(byId['2'].title, '闲鱼自动发货源码 支持免拼发货·AI议价')
assert.equal(byId['2'].summary, '【源码交付】闲鱼自动发货 & 智能回复系统完整源码')
assert.equal(byId['2'].description, '【源码交付】闲鱼自动发货 & 智能回复系统完整源码\n正文内容')

assert.equal(byId['3'].title, '精确标题')
assert.equal(byId['3'].summary, '简介摘要')
assert.equal(byId['3'].description, '正文')

console.log('snapshot-title-test ok')
