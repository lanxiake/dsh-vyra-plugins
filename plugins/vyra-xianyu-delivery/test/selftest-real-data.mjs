// 真实数据端到端自测：拿用户本机的 data.sqlite 副本跑。
// 只验证本地路径（store / 预检 / 状态机），**不调用闲鱼写入接口**。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../lib/db.js'
import { preflightDraft } from '../lib/preflight.js'
import { buildPublishPayload, canPublish, newDraftKey } from '../lib/draft.js'

const SRC = path.join(os.homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-real-'))
const dst = path.join(tmpDir, 'data.sqlite')

// 复制主库 + WAL，保证读到最新数据
for (const suffix of ['', '-wal', '-shm']) {
  const from = SRC + suffix
  if (fs.existsSync(from)) fs.copyFileSync(from, dst + suffix)
}

const store = createStore(dst)
const ACC = store.getSetting?.('account.unb') || '2221917494599'
const out = []
const say = (s) => { out.push(s); console.log(s) }

try {
  say(`库路径：${dst}`)
  say(`账号：${ACC}`)

  // ① 新增的列真的在库里（迁移跑过）
  const cols = store.db.prepare('PRAGMA table_info(item_drafts)').all().map((c) => c.name)
  const need = ['leaf_id', 'attributes_json', 'quantity', 'post_fee_json', 'addr_json', 'rights_json', 'draft_key', 'submitted_at']
  const missing = need.filter((c) => !cols.includes(c))
  say(`① item_drafts 列：${missing.length === 0 ? '全部就位' : '缺 ' + missing.join(',')}`)

  const itemCols = store.db.prepare('PRAGMA table_info(items)').all().map((c) => c.name)
  say(`① items.version：${itemCols.includes('version') ? '在' : '缺'}`)

  const cacheTable = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='item_detail_cache'").get()
  say(`① item_detail_cache 表：${cacheTable ? '已建' : '缺'}`)

  // ② 真实商品配置能读
  const items = store.listItems(ACC)
  say(`② 本地商品配置：${items.length} 条`)
  for (const it of items.slice(0, 5)) {
    say(`   · ${it.item_id} | ${it.title || '(无标题)'} | 客服 ${it.service_id || 0} | 底线 ${it.min_price || 0} | v${it.version ?? 1}`)
  }

  // ③ 用真实商品做一次 updateItem（写 version，可回滚）
  if (items.length) {
    const target = items[0]
    const before = Number(target.version ?? 1)
    const r1 = store.updateItem({
      itemId: String(target.item_id), accountId: ACC,
      patch: { skills: (target.skills ? target.skills + ',' : '') + '_selftest_skill' },
      expectVersion: before,
    })
    say(`③ updateItem：changed=${r1.changed} version ${before} → ${r1.version}`)

    let conflict = ''
    try {
      store.updateItem({ itemId: String(target.item_id), accountId: ACC, patch: { skills: target.skills || '' }, expectVersion: before })
    } catch (err) { conflict = err.code || err.message }
    say(`③ 用旧版本再写一次：${conflict === 'VERSION_CONFLICT' ? '正确拒绝（VERSION_CONFLICT）' : '异常：' + conflict}`)

    // 回滚
    store.updateItem({ itemId: String(target.item_id), accountId: ACC, patch: { skills: target.skills || '' }, expectVersion: r1.version })
    const after = store.getItem(String(target.item_id), ACC)
    say(`③ 回滚后 skills：${JSON.stringify(after.skills)}（原 ${JSON.stringify(target.skills || '')}）`)
  }

  // ④ 草稿全生命周期（在临时副本里，不影响真库）
  const d = store.saveDraft({
    accountId: ACC, title: '自测草稿',
    desc: '拍下自动发货'.repeat(10),
    images: JSON.stringify(['C:/tmp/a.png']), price: '1.99',
    delivery: '无需邮寄', cat_id: '50023914', cat_name: '电子资料', channel_cat_id: '202036301',
  })
  say(`④ 草稿落库：id=${d.id} status=${d.status} key=${store.getDraft(d.id).draft_key}`)

  const pre1 = preflightDraft({ draft: store.getDraft(d.id) })
  say(`④ 预检：ok=${pre1.ok} blocking=${pre1.blocking.map((b) => b.code).join(',') || '无'} warning=${pre1.warning.map((w) => w.code).join(',') || '无'}`)

  say(`④ claimDraft 第一次：${store.claimDraft(d.id)}`)
  say(`④ claimDraft 第二次：${store.claimDraft(d.id)}（应 false）`)

  store.markDraftFailed(d.id, { code: 'IMAGE_UPLOAD_FAILED', message: '第 2 张图片上传失败' })
  say(`④ 失败落库：${store.getDraft(d.id).status} / ${store.getDraft(d.id).error}`)
  say(`④ failed 可重试：${canPublish('failed')}，unknown 不可：${canPublish('unknown')}`)

  store.markDraftUnknown(d.id, { code: 'TIMEOUT', message: '请求超时' })
  say(`④ 超时标 unknown：${store.getDraft(d.id).status}，还能 claim 吗：${store.claimDraft(d.id)}（应 false）`)

  store.resolveDraftUnknown(d.id, { itemId: '1102185571607' })
  say(`④ 人工确认已发：${store.getDraft(d.id).status} itemId=${store.getDraft(d.id).item_id}`)

  // ⑤ 载荷形态
  const payload = buildPublishPayload({
    draft: { ...store.getDraft(d.id), draft_key: newDraftKey() },
    images: ['https://cdn/1.jpg', 'https://cdn/2.jpg'],
  })
  say(`⑤ 载荷：quantity=${payload.quantity} 首图 major=${payload.imageInfoDOList[0].major} 次图 major=${payload.imageInfoDOList[1].major}`)
  say(`⑤ 无需邮寄：supportFreight=${payload.itemPostFeeDTO.supportFreight} templateId=${payload.itemPostFeeDTO.templateId ?? '未设'}（应与抓包一致）`)
  say(`⑤ 分类卡：propertyId=${payload.itemLabelExtList[0].propertyId} properties=${payload.itemLabelExtList[0].properties}`)
  say(`⑤ 服务承诺：${payload.userRightsProtocols.map((x) => x.serviceCode).join(',')}`)

  // ⑥ 自测草稿清掉（副本里，顺手验证删除）
  say(`⑥ 删 submitted 草稿：${store.deleteDraft(d.id)}（应 false，发出去过的留账）`)
} finally {
  try { store.db.close() } catch { /* ignore */ }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
}

fs.writeFileSync(path.join(os.tmpdir(), 'xy-selftest-report.txt'), out.join('\n'), 'utf8')