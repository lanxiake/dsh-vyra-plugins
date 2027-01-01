import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { after } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVoucherStore } from '../models/store.js'
import {
  SYNC_FORMAT, collectExport, validateBundle, previewImport, applyImport, summaryCounts,
} from '../controllers/data-sync.js'

function newStore(name) {
  const dir = mkdtempSync(join(tmpdir(), `cv-sync-${name}-`))
  const store = createVoucherStore(join(dir, 'data.sqlite'))
  return { store, dir }
}

test('导出包含业务表与设置，但排除上游商品快照和机器专属设置', () => {
  const { store } = newStore('export')
  store.upsertGoods([{ gid: '1001', name: '测试商品', price: 10, stock_price: 5, state: 1 }])
  store.setSetting('markupRate', '30')
  store.setSetting('lastBalance', '88')
  store.setSetting('appSecret', 'SECRET-SHOULD-NOT-LEAK')
  store.addEvent({ kind: 'test', message: 'hello' })
  store.saveMarkupTiers([{ templateId: 472, name: 'A', rate: 5, minCost: 0, maxCost: 5 }])

  const bundle = collectExport({ store })
  assert.equal(bundle.manifest.format, SYNC_FORMAT)
  assert.equal(bundle.manifest.includesSecrets, false)
  // 上游商品快照不导出
  assert.equal(bundle.data.voucher_goods, undefined)
  // 设置里带业务值，但不含密钥与机器专属
  const keys = bundle.data.voucher_settings.map((r) => r.key)
  assert.ok(keys.includes('markupRate'))
  assert.ok(!keys.includes('lastBalance'))
  assert.ok(!keys.includes('appSecret'))
  // 业务行都在
  assert.equal(bundle.data.voucher_events.length, 1)
  assert.equal(bundle.data.voucher_markup_tiers.length, 1)
  assert.equal(bundle.manifest.totalRows > 0, true)
  assert.equal(bundle.manifest.settingsCount, keys.length)

  // includeSecrets 才带 appSecret
  const withSecret = collectExport({ store, includeSecrets: true })
  assert.ok(withSecret.data.voucher_settings.some((r) => r.key === 'appSecret'))
  assert.equal(withSecret.manifest.includesSecrets, true)
})

test('validateBundle 拒绝非本插件格式与缺失 data', () => {
  assert.equal(validateBundle(null).ok, false)
  assert.equal(validateBundle({}).ok, false)
  assert.equal(validateBundle({ format: 'other', version: 1, data: {} }).ok, false)
  assert.equal(validateBundle({ format: SYNC_FORMAT, version: 99, data: {} }).ok, false)
  assert.equal(validateBundle({ format: SYNC_FORMAT, version: 1 }).ok, false)
  assert.equal(validateBundle({ format: SYNC_FORMAT, version: 1, data: {} }).ok, true)
})

test('预览不写库，且显示表数量与匹配数', () => {
  const { store: src } = newStore('preview-src')
  src.setSetting('markupRate', '40')
  src.addEvent({ kind: 'x', message: 'm1' })
  const bundle = collectExport({ store: src })

  const { store: dst } = newStore('preview-dst')
  dst.setSetting('markupRate', '10')
  const before = dst.countTableRows('voucher_settings')
  const pv = previewImport({ store: dst, bundle })
  assert.equal(pv.ok, true)
  assert.equal(dst.countTableRows('voucher_settings'), before, '预览不应写库')
  const settingsRow = pv.tables.find((t) => t.table === 'voucher_settings')
  assert.equal(settingsRow.rows, 1)
  assert.equal(settingsRow.matches, 1)
})

test('merge 导入：按主键合并，新增写入、已有覆盖、本机独有保留', () => {
  const { store: src } = newStore('merge-src')
  src.setSetting('markupRate', '40')
  src.addEvent({ kind: 'x', message: 'from-src' })
  const bundle = collectExport({ store: src })

  const { store: dst } = newStore('merge-dst')
  dst.setSetting('markupRate', '10')          // 同 key，本机值应被导入覆盖
  dst.setSetting('minProfit', '0.5')          // 本机独有，应保留
  dst.addEvent({ kind: 'y', message: 'local-only' })
  // 预览（不写）
  assert.equal(applyImport({ store: dst, bundle, mode: 'merge', confirm: false }).confirmed, false)
  assert.equal(dst.getSetting('markupRate'), '10')

  const r = applyImport({ store: dst, bundle, mode: 'merge', confirm: true })
  assert.equal(r.ok, true)
  assert.equal(r.confirmed, true)
  assert.equal(r.mode, 'merge')
  assert.equal(dst.getSetting('markupRate'), '40')
  assert.equal(dst.getSetting('minProfit'), '0.5')
  const msgs = dst.listTableRows('voucher_events').map((r2) => r2.message)
  assert.ok(msgs.includes('from-src'))
  assert.ok(msgs.includes('local-only'))
  // 第二次导入幂等：行数不变
  const eventsAfter1 = dst.countTableRows('voucher_events')
  const r2 = applyImport({ store: dst, bundle, mode: 'merge', confirm: true })
  assert.equal(r2.ok, true)
  assert.equal(dst.countTableRows('voucher_events'), eventsAfter1)
})

test('replace 导入：整表替换，先备份，导入前校验数据存在', () => {
  const { store: src } = newStore('replace-src')
  src.setSetting('markupRate', '55')
  src.addEvent({ kind: 'x', message: 'src-event' })
  const bundle = collectExport({ store: src })

  const { store: dst, dir } = newStore('replace-dst')
  dst.setSetting('markupRate', '10')
  dst.addEvent({ kind: 'y', message: 'dst-event' })
  const backupFile = join(dir, 'before.sqlite')
  const r = applyImport({ store: dst, bundle, mode: 'replace', confirm: true, backupFile })
  assert.equal(r.ok, true)
  assert.equal(r.mode, 'replace')
  assert.ok(r.backup, '应写备份文件')
  assert.equal(existsSync(backupFile), true)
  // 替换后本机独有的设置没了（整表以导入为准）
  assert.equal(dst.getSetting('markupRate'), '55')
  assert.equal(dst.getSetting('minProfit'), '')
  const msgs = dst.listTableRows('voucher_events').map((x) => x.message)
  assert.ok(msgs.includes('src-event'))
  assert.ok(!msgs.includes('dst-event'))
})

test('导入设置时默认不带密钥；includeSecrets 才覆盖 appSecret', () => {
  const { store: src } = newStore('secret-src')
  src.setSetting('appSecret', 'SRC-SECRET')
  src.setSetting('markupRate', '20')
  const bundle = collectExport({ store: src, includeSecrets: true })
  assert.ok(bundle.data.voucher_settings.some((x) => x.key === 'appSecret'))

  const { store: dst } = newStore('secret-dst')
  dst.setSetting('appSecret', 'LOCAL-SECRET')
  applyImport({ store: dst, bundle, mode: 'merge', confirm: true })
  assert.equal(dst.getSetting('appSecret'), 'LOCAL-SECRET', '默认不覆盖密钥')
  applyImport({ store: dst, bundle, mode: 'merge', confirm: true, includeSecrets: true })
  assert.equal(dst.getSetting('appSecret'), 'SRC-SECRET')
})

test('草稿按 gid 对齐：同一商品在两台设备的草稿合并为一条，不按自增 id 冲突', () => {
  const { store: src } = newStore('draft-src')
  src.addDraft({ gid: '1001', title: 'A 标题', desc: 'A 描述', price: 12, images: ['a.png'] })
  src.addDraft({ gid: '1002', title: 'B 标题', desc: 'B 描述', price: 20 })
  const bundle = collectExport({ store: src })

  const { store: dst } = newStore('draft-dst')
  dst.addDraft({ gid: '1001', title: '本机旧标题', desc: '本机旧描述', price: 9 })
  dst.addDraft({ gid: '9999', title: '本机独有', desc: 'x', price: 5 })

  const r = applyImport({ store: dst, bundle, mode: 'merge', confirm: true })
  assert.equal(r.ok, true)
  const drafts = dst.listTableRows('voucher_drafts')
  assert.equal(drafts.length, 3, '1001 合并为一条，1002 新增，9999 保留')
  const merged = drafts.find((d) => d.gid === '1001')
  assert.equal(merged.title, 'A 标题')
  assert.equal(merged.price, 12)
  // 合并时保留本机自增 id，不因为导出 id 不同而新建一条
  const before = dst.listTableRows('voucher_drafts').find((d) => d.gid === '1001').id
  applyImport({ store: dst, bundle, mode: 'merge', confirm: true })
  const after = dst.listTableRows('voucher_drafts').find((d) => d.gid === '1001')
  assert.equal(after.id, before)
  assert.equal(dst.listTableRows('voucher_drafts').length, 3, '再次导入幂等')
})

test('工具层 voucher_data_export / voucher_data_import（默认预览不写库）', async () => {
  const { createVoucherTools } = await import('../controllers/tools.js')
  const { store: src } = newStore('tool-src')
  src.setSetting('markupRate', '33')
  src.addEvent({ kind: 'x', message: 'tool-event' })
  const { store: dst } = newStore('tool-dst')
  const tools = createVoucherTools({ store: src, shop: () => null, cli: {}, publisher: {}, fulfill: {}, sync: {}, cfg: {} })
  const by = Object.fromEntries(tools.map((t) => [t.name, t]))
  assert.ok(by.voucher_data_export, '缺少 voucher_data_export')
  assert.ok(by.voucher_data_import, '缺少 voucher_data_import')
  const exported = await by.voucher_data_export.execute({})
  assert.equal(exported.ok, true)
  assert.equal(exported.data.manifest.format, SYNC_FORMAT)

  const dstTools = createVoucherTools({ store: dst, shop: () => null, cli: {}, publisher: {}, fulfill: {}, sync: {}, cfg: {} })
  const dstBy = Object.fromEntries(dstTools.map((t) => [t.name, t]))
  const preview = await dstBy.voucher_data_import.execute({ bundle: exported.data })
  assert.equal(preview.ok, true)
  assert.equal(preview.data.ok, true)
  assert.equal(preview.data.confirmed, undefined, '默认只预览')
  assert.equal(dst.getSetting('markupRate'), '', '预览不写库')

  const applied = await dstBy.voucher_data_import.execute({ bundle: exported.data, confirm: true, mode: 'merge' })
  assert.equal(applied.ok, true)
  assert.equal(applied.data.confirmed, true)
  assert.equal(dst.getSetting('markupRate'), '33')
  assert.deepEqual(dst.listTableRows('voucher_events').map((r) => r.message), ['tool-event'])
})

test('summaryCounts 与导出结构一致', () => {
  const { store } = newStore('summary')
  store.addEvent({ kind: 'x', message: 'm' })
  const bundle = collectExport({ store })
  const counts = summaryCounts(bundle)
  assert.equal(counts.voucher_events, 1)
  assert.equal(counts.voucher_settings, bundle.manifest.settingsCount)
})
