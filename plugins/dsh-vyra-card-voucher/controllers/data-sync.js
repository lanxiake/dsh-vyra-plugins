// 卡券管理：数据同步（导出 / 导入）。
//
// 用途：把本机 `~/.dsh/card-voucher/data.sqlite` 里的业务数据导出成一份 JSON，
// 在另一台设备（或重装后）导入，实现跨设备同步。与闲鱼猎手一样，不引入任何外部依赖。
//
// 设计取舍：
// - 只同步「用户配置 + 平台数据 + 历史记录」，不同步「上游商品快照」（体积大、可随时重新同步）。
// - 数据按主键幂等合并，重复导入不会重复插入；两份数据的 PK 都来自上游（gid / 闲鱼商品 ID /
//   卡易信订单号 / 卡密编号 / 规则 code / 模板 id），所以两台设备天然按同一主键对齐。
// - 支持 replace 与 merge 两种导入模式；replace 会先备份当前库再清空，导入失败回滚。
// - 设置里可能带商户密钥（appSecret），由调用方显式传 includeSecrets 才导出/覆盖。
// - 单条插入失败只记录错误，不阻断其他行；导入在单个 SQLite 事务里完成，失败整体回滚。

export const SYNC_FORMAT = 'dsh-vyra-card-voucher.sync'
export const SYNC_VERSION = 1

/** 业务数据表。key = 表名，value = 说明；voucher_goods 不在此列（上游快照，不跨机同步）。 */
export const SYNC_TABLES = Object.freeze({
  voucher_categories: { label: '站内分类', pk: ['dir_id'] },
  voucher_drafts: { label: '草稿', pk: ['id'] },
  voucher_bindings: { label: '已上架绑定', pk: ['xianyu_item_id'] },
  voucher_orders: { label: '订单', pk: ['order_no'] },
  voucher_price_history: { label: '改价历史', pk: ['id'] },
  voucher_goods_price_log: { label: '上游调价记录', pk: ['id'] },
  voucher_upstream_price_changes: { label: '上游调价流水', pk: ['gid', 'changed_at', 'old_price', 'new_price'] },
  voucher_compliance_docs: { label: '规范文档', pk: ['key'] },
  voucher_compliance_rules: { label: '合规规则', pk: ['code'] },
  voucher_sales: { label: '销售统计', pk: ['date', 'gid'] },
  voucher_events: { label: '事件日志', pk: ['id'] },
  voucher_markup_tiers: { label: '加价模板', pk: ['template_id'] },
  voucher_audit: { label: '操作审计', pk: ['id'] },
  voucher_settings: { label: '设置', pk: ['key'] },
})

/** 设置表里不进导出的键：机器专属/临时状态，以及凭据（由 includeSecrets 控制）。 */
export const NON_SYNC_SETTINGS = Object.freeze([
  'lastBalance', 'lastBalanceAt', 'lastAccount', 'lastAccountAt', 'lastGoodsSyncAt', 'lastAutoSyncAt',
  'lastAdjustSyncAt', 'lastStatusCheckAt', 'lastStatusResult', 'lastComplianceSyncAt', 'lastStatusCheck',
  'lastGoodsSync', 'lastWarningsAt', 'syncAllState', 'skills.installed', 'notifyToken', 'assistantSessionId',
  'assistantHistory', 'assistantContext',
])
/** 凭据类设置：导出时默认脱敏，导入时只有显式 includeSecrets 才覆盖。 */
export const SECRET_SETTINGS = Object.freeze(['appSecret'])

/** 判断当前 store 可用的表（避免旧库/缺表时导出报错）。 */
function listTables(store) {
  try {
    if (typeof store.syncTables === 'function') return store.syncTables()
  } catch { /* 忽略 */ }
  // 兜底：逐个已知表探测（旧 store 或单测 stub 没有 syncTables 时也能工作）。
  const out = []
  for (const name of Object.keys(SYNC_TABLES)) {
    try { store.listTableRows(name); out.push(name) } catch { /* 表不存在 */ }
  }
  return out
}

function nowIso() { return new Date().toISOString() }

/**
 * 导出业务数据。
 * @param {{store: object, includeSecrets?: boolean, tables?: string[], generator?: string}} opts
 * @returns {object} 可直接 JSON.stringify 的导出对象
 */
export function collectExport({ store, includeSecrets = false, tables = null, generator = 'dsh-vyra-card-voucher' } = {}) {
  const wanted = Array.isArray(tables) && tables.length
    ? tables.filter((t) => Object.prototype.hasOwnProperty.call(SYNC_TABLES, t) && t !== 'voucher_settings')
    : Object.keys(SYNC_TABLES).filter((t) => t !== 'voucher_settings')
  const available = new Set(listTables(store))
  const data = {}
  let total = 0
  for (const table of wanted) {
    if (!available.has(table)) { data[table] = []; continue }
    const rows = store.listTableRows(table)
    data[table] = rows
    total += rows.length
  }

  // 设置：过滤机器专属/凭据；按需包含凭据
  let settings = []
  if (available.has('voucher_settings')) {
    const blocked = new Set(NON_SYNC_SETTINGS)
    if (!includeSecrets) for (const k of SECRET_SETTINGS) blocked.add(k)
    for (const r of store.listTableRows('voucher_settings')) {
      const key = String(r?.key || '')
      if (!key || blocked.has(key)) continue
      settings.push({ key, value: r.value ?? '', updated_at: r.updated_at || '' })
    }
    data.voucher_settings = settings
  }

  const manifest = {
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    exportedAt: nowIso(),
    appVersion: String(generator || ''),
    source: 'dsh-vyra-card-voucher',
    includesSecrets: includeSecrets === true,
    excludeUpstreamGoods: true,
    excludeSettings: settings.length === 0,
    counts: Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'voucher_settings').map(([k, v]) => [k, v.length])),
    settingsCount: settings.length,
    totalRows: total + settings.length,
  }
  return { manifest, data }
}

/**
 * 导出对象有顶层 {manifest, data}，也有直接展开的 {format, version, data} 两种形态。
 * 这里统一取出用于校验的头部与数据体。
 */
function headOf(bundle) {
  if (!bundle || typeof bundle !== 'object') return null
  const manifest = bundle.manifest && typeof bundle.manifest === 'object' ? bundle.manifest : null
  return {
    manifest,
    format: String(manifest?.format || bundle.format || ''),
    version: Number(manifest?.version ?? bundle.version ?? 0),
    data: bundle.data && typeof bundle.data === 'object' ? bundle.data : null,
  }
}

/**
 * 读取一份导出对象并做基础校验。
 * @returns {{ok: boolean, error?: string, items?: string[]}}
 */
export function validateBundle(raw) {
  const head = headOf(raw)
  if (!head) return { ok: false, error: '导入内容不是对象' }
  if (head.format !== SYNC_FORMAT) return { ok: false, error: '不是卡券管理导出的同步文件（format 不匹配）' }
  if (head.version > SYNC_VERSION) return { ok: false, error: `同步文件版本 ${head.version} 高于当前支持的 ${SYNC_VERSION}，请升级插件` }
  if (!head.data) return { ok: false, error: '同步文件缺少 data 字段' }
  return { ok: true, items: Object.keys(head.data) }
}

/** 导入模式：replace=以导出数据为准整体替换；merge=按主键幂等合并，保留本机更新。 */
export const IMPORT_MODES = ['replace', 'merge']

/**
 * 计算导入预览（不写库）。
 */
export function previewImport({ store, bundle } = {}) {
  const v = validateBundle(bundle)
  if (!v.ok) return { ok: false, error: v.error }
  const head = headOf(bundle)
  const plan = []
  for (const [table, rows] of Object.entries(head.data || {})) {
    if (!Object.prototype.hasOwnProperty.call(SYNC_TABLES, table)) continue
    if (!Array.isArray(rows)) continue
    const pk = SYNC_TABLES[table].pk
    let existing = 0
    let matches = 0
    try {
      existing = store.countTableRows ? store.countTableRows(table) : store.listTableRows(table).length
      if (typeof store.findRow === 'function') {
        for (const row of rows) {
          if (store.findRow(table, row)) matches += 1
        }
      }
    } catch { /* 表不存在 */ }
    plan.push({ table, label: SYNC_TABLES[table].label, pk, rows: rows.length, existing, matches })
  }
  return {
    ok: true,
    manifest: head.manifest || {},
    tables: plan,
    totalRows: plan.reduce((n, p) => n + p.rows, 0),
    settingsCount: plan.find((p) => p.table === 'voucher_settings')?.rows || 0,
    includesSecrets: Boolean(head.manifest?.includesSecrets || (head.data?.voucher_settings || []).some((r) => SECRET_SETTINGS.includes(String(r?.key || '')))),
  }
}

/**
 * 执行导入。默认 merge 模式，必须 confirm=true 才真正写库。
 * replace：导入前写一份备份（backupFile），再清空目标表后写入（在事务内，失败回滚）。
 */
export function applyImport({ store, bundle, mode = 'merge', confirm = false, includeSecrets = false, backupFile = '', onBackup = null } = {}) {
  const v = validateBundle(bundle)
  if (!v.ok) return { ok: false, error: v.error }
  if (!IMPORT_MODES.includes(mode)) return { ok: false, error: `未知导入模式：${mode}` }
  const preview = previewImport({ store, bundle })
  if (!preview.ok) return preview
  const head = headOf(bundle)

  const stripSecrets = (rows) => {
    if (includeSecrets) return rows
    const blocked = new Set(SECRET_SETTINGS)
    return rows.filter((r) => !blocked.has(String(r?.key || '')))
  }
  const rowsOf = (table) => {
    const rows = Array.isArray(head.data?.[table]) ? head.data[table] : []
    return table === 'voucher_settings' ? stripSecrets(rows) : rows
  }

  if (confirm !== true) {
    return { ok: true, confirmed: false, preview, message: '预览：未写入数据库（需 confirm=true）' }
  }

  // replace 模式：先备份当前库文件（供回滚），再整表清空后写入；事务失败自动回滚
  let backup = null
  if (mode === 'replace') {
    try {
      if (typeof onBackup === 'function') backup = onBackup(backupFile)
      else if (backupFile && typeof store.backupToFile === 'function') backup = store.backupToFile(backupFile)
    } catch { backup = null }
  }

  const result = typeof store.importTables === 'function'
    ? store.importTables({ mode, rowsOf, tables: Object.keys(head.data || {}) })
    : { ok: false, error: '当前数据层不支持导入（缺少 importTables）' }

  // 把 preview 的表结构 + 导入统计合并返回（顶层带 written/skipped/updated 汇总，方便调用方直接展示）
  const sum = (key) => (Array.isArray(result?.summary) ? result.summary.reduce((n, x) => n + (Number(x[key]) || 0), 0) : undefined)
  return {
    ok: result?.ok !== false, confirmed: true, mode, backup, preview,
    ...result,
    written: sum('written') ?? result?.written ?? 0,
    skipped: sum('skipped') ?? result?.skipped ?? 0,
    updated: sum('updated') ?? result?.updated ?? 0,
  }
}

export function summaryCounts(bundle) {
  const out = {}
  const data = headOf(bundle)?.data || {}
  for (const [k, rows] of Object.entries(data)) {
    if (Array.isArray(rows)) out[k] = rows.length
  }
  return out
}
