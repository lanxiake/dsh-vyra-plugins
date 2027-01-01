// 卡券管理插件的本地库：站内商品快照 / 草稿 / 绑定 / 订单 / 价格历史 / 销售 / 事件 / 设置。
// 与闲鱼客服插件（data.sqlite）分开存；闲鱼侧只通过 worker.py 调，只读复用其 orders/items/item_drafts。
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { homedir } from 'node:os'
import { suggestedPrice, normalizeMarkupTiers, DEFAULT_MARKUP_TIERS } from '../shared/constants.js'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS voucher_goods (
  gid         TEXT PRIMARY KEY,
  name        TEXT NOT NULL DEFAULT '',
  price       REAL NOT NULL DEFAULT 0,
  stock_price REAL NOT NULL DEFAULT 0,
  goods_type  INTEGER NOT NULL DEFAULT 0,
  sku_type    INTEGER NOT NULL DEFAULT 0,
  state       INTEGER NOT NULL DEFAULT 0,
  img         TEXT NOT NULL DEFAULT '',
  category    TEXT NOT NULL DEFAULT '',
  sales_count INTEGER NOT NULL DEFAULT 0,
  dir_ids     TEXT NOT NULL DEFAULT '[]',
  dir_id      TEXT NOT NULL DEFAULT '',
  parent_dir_id TEXT NOT NULL DEFAULT '',
  parent_category TEXT NOT NULL DEFAULT '',
  stock_count INTEGER NOT NULL DEFAULT 0,
  face_value  REAL NOT NULL DEFAULT 0,
  goods_desc  TEXT NOT NULL DEFAULT '',
  buy_notice  TEXT NOT NULL DEFAULT '',
  detail_raw  TEXT NOT NULL DEFAULT '',
  detail_synced_at TEXT NOT NULL DEFAULT '',
  raw         TEXT NOT NULL DEFAULT '',
  fetched_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- 站内分类目录（两级：level=1 一级分类；level=2 二级分类，parent_id 指向一级）
CREATE TABLE IF NOT EXISTS voucher_categories (
  dir_id TEXT PRIMARY KEY,
  name   TEXT NOT NULL DEFAULT '',
  parent_id TEXT NOT NULL DEFAULT '',
  parent_name TEXT NOT NULL DEFAULT '',
  level  INTEGER NOT NULL DEFAULT 2,
  img    TEXT NOT NULL DEFAULT '',
  sort   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS voucher_drafts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  gid           TEXT NOT NULL,
  title         TEXT NOT NULL DEFAULT '',
  desc          TEXT NOT NULL DEFAULT '',
  images        TEXT NOT NULL DEFAULT '[]',
  price         REAL NOT NULL DEFAULT 0,
  original_price REAL NOT NULL DEFAULT 0,
  stock         INTEGER NOT NULL DEFAULT 1,
  delivery      TEXT NOT NULL DEFAULT '无需邮寄',
  post_price    REAL NOT NULL DEFAULT 0,
  location_json TEXT NOT NULL DEFAULT '',
  specs         TEXT NOT NULL DEFAULT '[]',
  sku_rows      TEXT NOT NULL DEFAULT '[]',
  delivery_template TEXT NOT NULL DEFAULT '',
  category      TEXT NOT NULL DEFAULT '',
  xianyu_category TEXT NOT NULL DEFAULT '',
  xianyu_draft_id TEXT NOT NULL DEFAULT '',
  draft_synced_at TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'draft',
  item_id       TEXT NOT NULL DEFAULT '',
  error         TEXT NOT NULL DEFAULT '',
  compliance    TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS voucher_bindings (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  xianyu_item_id TEXT NOT NULL,
  title          TEXT NOT NULL DEFAULT '',
  gid            TEXT NOT NULL,
  goods_name     TEXT NOT NULL DEFAULT '',
  cost_price     REAL NOT NULL DEFAULT 0,
  sale_price     REAL NOT NULL DEFAULT 0,
  profit         REAL NOT NULL DEFAULT 0,
  category       TEXT NOT NULL DEFAULT '',
  xianyu_category TEXT NOT NULL DEFAULT '',
  xianyu_status  TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  images         TEXT NOT NULL DEFAULT '[]',
  original_price REAL NOT NULL DEFAULT 0,
  stock          INTEGER NOT NULL DEFAULT 1,
  delivery       TEXT NOT NULL DEFAULT '无需邮寄',
  post_price     REAL NOT NULL DEFAULT 0,
  location_json  TEXT NOT NULL DEFAULT '',
  specs          TEXT NOT NULL DEFAULT '[]',
  sku_rows       TEXT NOT NULL DEFAULT '[]',
  edit_draft     TEXT NOT NULL DEFAULT '',
  sku            TEXT NOT NULL DEFAULT '',
  attach         TEXT NOT NULL DEFAULT '[]',
  template       TEXT NOT NULL DEFAULT '',
  enabled        INTEGER NOT NULL DEFAULT 1,
  on_sale        INTEGER NOT NULL DEFAULT 1,
  sales_count    INTEGER NOT NULL DEFAULT 0,
  synced_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_voucher_bind_item ON voucher_bindings(xianyu_item_id);
CREATE TABLE IF NOT EXISTS voucher_orders (
  order_no        TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL DEFAULT '',
  buyer_id        TEXT NOT NULL DEFAULT '',
  buyer_nick      TEXT NOT NULL DEFAULT '',
  item_id         TEXT NOT NULL DEFAULT '',
  quantity        INTEGER NOT NULL DEFAULT 1,
  amount          REAL NOT NULL DEFAULT 0,
  gid             TEXT NOT NULL DEFAULT '',
  cardshop_no     TEXT NOT NULL DEFAULT '',
  state           TEXT NOT NULL DEFAULT 'new',
  error           TEXT NOT NULL DEFAULT '',
  cards_json      TEXT NOT NULL DEFAULT '',
  delivery_text   TEXT NOT NULL DEFAULT '',
  order_created_at      TEXT NOT NULL DEFAULT '',
  delayed_until         TEXT NOT NULL DEFAULT '',
  arrival_notified_at   TEXT NOT NULL DEFAULT '',
  arrival_notify_text   TEXT NOT NULL DEFAULT '',
  profit          REAL NOT NULL DEFAULT 0,
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS voucher_price_history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  gid        TEXT NOT NULL DEFAULT '',
  item_id    TEXT NOT NULL DEFAULT '',
  old_cost   REAL NOT NULL DEFAULT 0,
  new_cost   REAL NOT NULL DEFAULT 0,
  old_sale   REAL NOT NULL DEFAULT 0,
  new_sale   REAL NOT NULL DEFAULT 0,
  old_profit REAL NOT NULL DEFAULT 0,
  new_profit REAL NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- 上游（卡易信）拿货价 / 状态变动记录：每次同步或「商品变更通知」发现变化时写入
CREATE TABLE IF NOT EXISTS voucher_goods_price_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  gid        TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  old_cost   REAL NOT NULL DEFAULT 0,
  new_cost   REAL NOT NULL DEFAULT 0,
  old_state  INTEGER NOT NULL DEFAULT 0,
  new_state  INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT '',
  changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- 卡易信「调价信息」（/inside/getAdjustPrice）拉取记录：上游商品调价流水，按 (gid, changed_at, old_price, new_price) 去重
CREATE TABLE IF NOT EXISTS voucher_upstream_price_changes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  gid        TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  old_price  REAL NOT NULL DEFAULT 0,
  new_price  REAL NOT NULL DEFAULT 0,
  stock_price REAL NOT NULL DEFAULT 0,
  state      INTEGER NOT NULL DEFAULT 0,
  changed_at TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL DEFAULT 'adjust-price',
  fetched_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_upstream_price_uniq ON voucher_upstream_price_changes(gid, changed_at, old_price, new_price);
CREATE INDEX IF NOT EXISTS ix_upstream_price_gid ON voucher_upstream_price_changes(gid);
-- 闲鱼社区规范文档（官方协议/规则页面抓取的最新原文）
CREATE TABLE IF NOT EXISTS voucher_compliance_docs (
  key          TEXT PRIMARY KEY,
  title        TEXT NOT NULL DEFAULT '',
  url          TEXT NOT NULL DEFAULT '',
  version      TEXT NOT NULL DEFAULT '',
  effective_at TEXT NOT NULL DEFAULT '',
  content      TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  ok           INTEGER NOT NULL DEFAULT 1,
  error        TEXT NOT NULL DEFAULT '',
  fetched_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- 闲鱼社区规范结构化规则（违禁词/要求，供合规校验与 AI 文案提示词使用）
CREATE TABLE IF NOT EXISTS voucher_compliance_rules (
  code       TEXT PRIMARY KEY,
  category   TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  content    TEXT NOT NULL DEFAULT '',
  level      TEXT NOT NULL DEFAULT 'block',
  keywords   TEXT NOT NULL DEFAULT '[]',
  source     TEXT NOT NULL DEFAULT '',
  sort       INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS voucher_sales (
  gid    TEXT NOT NULL DEFAULT '',
  item_id TEXT NOT NULL DEFAULT '',
  date   TEXT NOT NULL DEFAULT '',
  orders INTEGER NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  profit REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (date, gid)
);
CREATE TABLE IF NOT EXISTS voucher_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL DEFAULT '',
  order_no   TEXT NOT NULL DEFAULT '',
  gid        TEXT NOT NULL DEFAULT '',
  message    TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'unread',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS voucher_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
-- 分段加价模板（按拿货价区间取费率）：template_id 对应卡易信后台加价模板 ID
CREATE TABLE IF NOT EXISTS voucher_markup_tiers (
  template_id INTEGER PRIMARY KEY,
  name        TEXT NOT NULL DEFAULT '',
  rate        REAL NOT NULL DEFAULT 0,
  min_cost    REAL NOT NULL DEFAULT 0,
  max_cost    REAL,
  sort        INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS voucher_audit (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  action  TEXT NOT NULL DEFAULT '',
  target  TEXT NOT NULL DEFAULT '',
  detail  TEXT NOT NULL DEFAULT '',
  ts      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`

// 老库升级：CREATE TABLE IF NOT EXISTS 不会补列，这里按 PRAGMA 逐列补齐（幂等）。
const MIGRATIONS = {
  voucher_goods: [
    ['dir_ids', "TEXT NOT NULL DEFAULT '[]'"], ['dir_id', "TEXT NOT NULL DEFAULT ''"],
    ['parent_dir_id', "TEXT NOT NULL DEFAULT ''"], ['parent_category', "TEXT NOT NULL DEFAULT ''"],
    ['stock_count', 'INTEGER NOT NULL DEFAULT 0'], ['face_value', 'REAL NOT NULL DEFAULT 0'],
    ['goods_desc', "TEXT NOT NULL DEFAULT ''"], ['buy_notice', "TEXT NOT NULL DEFAULT ''"],
    ['detail_raw', "TEXT NOT NULL DEFAULT ''"], ['detail_synced_at', "TEXT NOT NULL DEFAULT ''"],
  ],
  voucher_categories: [
    ['parent_id', "TEXT NOT NULL DEFAULT ''"], ['parent_name', "TEXT NOT NULL DEFAULT ''"],
    ['level', 'INTEGER NOT NULL DEFAULT 2'], ['img', "TEXT NOT NULL DEFAULT ''"], ['sort', 'INTEGER NOT NULL DEFAULT 0'],
  ],
  voucher_drafts: [
    ['stock', 'INTEGER NOT NULL DEFAULT 1'], ['post_price', 'REAL NOT NULL DEFAULT 0'],
    ['location_json', "TEXT NOT NULL DEFAULT ''"], ['specs', "TEXT NOT NULL DEFAULT '[]'"],
    ['sku_rows', "TEXT NOT NULL DEFAULT '[]'"], ['xianyu_category', "TEXT NOT NULL DEFAULT ''"],
    ['delivery_template', "TEXT NOT NULL DEFAULT ''"],
    ['xianyu_draft_id', "TEXT NOT NULL DEFAULT ''"],
    ['draft_synced_at', "TEXT NOT NULL DEFAULT ''"],
  ],
  voucher_bindings: [
    ['xianyu_category', "TEXT NOT NULL DEFAULT ''"],
    ['xianyu_status', "TEXT NOT NULL DEFAULT ''"],
    ['applied_cost', 'REAL NOT NULL DEFAULT 0'],
    ['description', "TEXT NOT NULL DEFAULT ''"],
    ['images', "TEXT NOT NULL DEFAULT '[]'"],
    ['original_price', 'REAL NOT NULL DEFAULT 0'],
    ['stock', 'INTEGER NOT NULL DEFAULT 1'],
    ['delivery', "TEXT NOT NULL DEFAULT '无需邮寄'"],
    ['post_price', 'REAL NOT NULL DEFAULT 0'],
    ['location_json', "TEXT NOT NULL DEFAULT ''"],
    ['specs', "TEXT NOT NULL DEFAULT '[]'"],
    ['sku_rows', "TEXT NOT NULL DEFAULT '[]'"],
    ['edit_draft', "TEXT NOT NULL DEFAULT ''"],
  ],
  voucher_orders: [
    ['delivery_text', "TEXT NOT NULL DEFAULT ''"],
    ['order_created_at', "TEXT NOT NULL DEFAULT ''"],
    ['delayed_until', "TEXT NOT NULL DEFAULT ''"],
    ['arrival_notified_at', "TEXT NOT NULL DEFAULT ''"],
    ['arrival_notify_text', "TEXT NOT NULL DEFAULT ''"],
  ],
}

// ---- 数据同步表清单与主键（与 controllers/data-sync.js 的 SYNC_TABLES 保持一致）----
// pk 用于导出排序与旧逻辑兜底；natural 是跨设备对齐用的业务键：
// 自增 id 每台机器各自分配，不跨设备；导入时按 natural 找到本机对应行，整行更新或插入。
const SYNC_PK = {
  voucher_categories: { pk: ['dir_id'] },
  voucher_drafts: { pk: ['id'], auto: true, natural: ['gid'] },
  voucher_bindings: { pk: ['xianyu_item_id'] },
  voucher_orders: { pk: ['order_no'] },
  voucher_price_history: { pk: ['id'], auto: true, natural: ['gid', 'changed_at', 'reason', 'old_cost', 'new_cost'] },
  voucher_goods_price_log: { pk: ['id'], auto: true, natural: ['gid', 'changed_at', 'source', 'old_cost', 'new_cost'] },
  voucher_upstream_price_changes: { pk: ['gid', 'changed_at', 'old_price', 'new_price'] },
  voucher_compliance_docs: { pk: ['key'] },
  voucher_compliance_rules: { pk: ['code'] },
  voucher_sales: { pk: ['date', 'gid'] },
  voucher_events: { pk: ['id'], auto: true, natural: ['created_at', 'kind', 'order_no', 'gid', 'message'] },
  voucher_markup_tiers: { pk: ['template_id'] },
  voucher_audit: { pk: ['id'], auto: true, natural: ['ts', 'action', 'target', 'detail'] },
  voucher_settings: { pk: ['key'] },
}
const SYNC_NATURAL = Object.fromEntries(Object.entries(SYNC_PK).map(([t, info]) => [t, info.natural || info.pk]))
const SYNC_AUTO = new Set(Object.entries(SYNC_PK).filter(([, info]) => info.auto).map(([t]) => t))
const SYNC_TABLE_NAMES = Object.keys(SYNC_PK)

function migrate(db) {
  for (const [table, cols] of Object.entries(MIGRATIONS)) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name))
    for (const [name, ddl] of cols) {
      if (!have.has(name)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`)
        // 老数据回填：绑定新增 applied_cost（上次定价时的拿货价）时取当前 cost_price
        if (table === 'voucher_bindings' && name === 'applied_cost') {
          db.exec('UPDATE voucher_bindings SET applied_cost = cost_price WHERE applied_cost = 0 AND cost_price > 0')
        }
      }
    }
  }
}

/** 卡易信 goodsDetail 的 HTML → 纯文本（保留段落换行，去掉脚本/样式/标签）。 */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

export const ORDER_STATES = ['new', 'ordering', 'delivering', 'delivered', 'blocked', 'failed', 'refunded', 'cancelled']
export const DRAFT_STATUSES = ['draft', 'blocked', 'publishing', 'published', 'failed']

export function defaultDataFile() {
  const dir = process.env.DSH_HOME || `${homedir()}/.dsh`
  return `${dir.replace(/[\\/]+$/, '')}/card-voucher/data.sqlite`
}

function parseJson(text, fallback) {
  try { return JSON.parse(text ?? '') } catch { return fallback }
}

/** 统一分页参数：默认 20 条/页，pageSize 1–1000（面板可选 20/50/100）。 */
export function normPage({ page, pageSize } = {}) {
  const ps = Math.max(1, Math.min(Math.trunc(Number(pageSize)) || 20, 1000))
  const p = Math.max(1, Math.trunc(Number(page)) || 1)
  return { page: p, pageSize: ps }
}
export function pageSlice(rows, { page, pageSize } = {}) {
  const { page: p, pageSize: ps } = normPage({ page, pageSize })
  const total = rows.length
  const pages = Math.max(1, Math.ceil(total / ps))
  const cur = Math.min(p, pages)
  return { items: rows.slice((cur - 1) * ps, cur * ps), total, page: cur, pageSize: ps, pages }
}

export function createVoucherStore(file) {
  const path = file || defaultDataFile()
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA)
  migrate(db)

  const now = () => new Date().toISOString()
  const localDay = () => new Date().toLocaleDateString('sv-SE')

  const filterGoods = (rows, { q = '', category = '', dirId = '', state = '', goodsType = '', bind = '', priceMin, priceMax, costMin, costMax, salesMin } = {}) => {
    const needle = String(q || '').trim().toLowerCase()
    const cat = String(category || '').trim()
    const did = String(dirId || '').trim()
    return rows.filter((g) => {
      if (needle && !(String(g.name).toLowerCase().includes(needle) || String(g.gid).includes(needle))) return false
      // category / dirId 都支持「二级分类 id / 二级名 / 一级分类 id / 一级名」任一命中
      if (cat && !(String(g.category) === cat || String(g.parent_category) === cat || String(g.dir_id) === cat || String(g.parent_dir_id) === cat)) return false
      if (did && !(String(g.dir_id) === did || String(g.parent_dir_id) === did || String(g.category) === did || String(g.parent_category) === did)) return false
      if (state !== '' && state !== undefined && state !== null && String(g.state) !== String(state)) return false
      if (goodsType !== '' && goodsType !== undefined && goodsType !== null && String(g.goods_type) !== String(goodsType)) return false
      if (priceMin !== undefined && priceMin !== '' && Number(g.price) < Number(priceMin)) return false
      if (priceMax !== undefined && priceMax !== '' && Number(g.price) > Number(priceMax)) return false
      if (costMin !== undefined && costMin !== '' && Number(g.stock_price) < Number(costMin)) return false
      if (costMax !== undefined && costMax !== '' && Number(g.stock_price) > Number(costMax)) return false
      if (salesMin !== undefined && salesMin !== '' && Number(g.sales_count) < Number(salesMin)) return false
      return true
    })
  }

  /** 解析上游 dirIds（数组 / JSON / 逗号串）→ 统一为字符串数组 */
  const normDirIds = (v) => {
    if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean)
    if (typeof v === 'string' && v.trim()) {
      try { const a = JSON.parse(v); if (Array.isArray(a)) return a.map((x) => String(x)).filter(Boolean) } catch { /* 继续按逗号拆 */ }
      return v.split(',').map((s) => s.trim()).filter(Boolean)
    }
    return []
  }
  /** 读分类表：childId → {name,parentId,parentName}，以及按 id/name 查父级 */
  const categoryIndex = () => {
    const rows = db.prepare('SELECT dir_id, name, parent_id, parent_name, level FROM voucher_categories').all()
    const child = new Map()
    const top = new Map()
    for (const r of rows) {
      if (Number(r.level) === 1) top.set(String(r.dir_id), r)
      else child.set(String(r.dir_id), { name: r.name, parentId: String(r.parent_id || ''), parentName: r.parent_name || '' })
    }
    return { child, top, rows }
  }

  return {
    path,
    close: () => db.close(),

    // ---- 数据同步：通用表读写（导出/导入用）----
    /** 当前库里实际存在的、属于同步范围的业务表（排除内部表与上游快照 voucher_goods）。 */
    syncTables() {
      const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
      const have = new Set(rows.map((r) => String(r.name)))
      return SYNC_TABLE_NAMES.filter((name) => have.has(name))
    },
    /** 读整张表的全部行（按主键排序，导出结果稳定）。 */
    listTableRows(table) {
      if (!SYNC_TABLE_NAMES.includes(table)) throw new Error(`不支持的数据表：${table}`)
      return db.prepare(`SELECT * FROM ${table}`).all()
    },
    countTableRows(table) {
      if (!SYNC_TABLE_NAMES.includes(table)) throw new Error(`不支持的数据表：${table}`)
      return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n || 0)
    },
    /** 按主键查一行是否存在。 */
    findRow(table, pk) {
      if (!SYNC_TABLE_NAMES.includes(table)) return null
      const info = SYNC_PK[table]
      if (!info) return null
      const where = info.pk.map((k) => `${k} = ?`).join(' AND ')
      const args = info.pk.map((k) => pk?.[k])
      if (args.some((v) => v === undefined || v === null)) return null
      return db.prepare(`SELECT * FROM ${table} WHERE ${where} LIMIT 1`).get(...args) || null
    },
    /**
     * 把另一台设备导出的数据写进本库（单事务）。
     * - merge：按业务键对齐——本机已有的对应行整行更新为导入值；没有就插入；本机独有的行保留。
     * - replace：先清空被导入的表，再按导出数据重建（事务失败整体回滚）。
     * 自增主键（id）跨设备可能撞号：导入时按 SYNC_NATURAL 找到本机对应行（id 保持不变），
     * 新插入的行不采用导出 id，交给 SQLite 重新分配；没有业务键的表（如 voucher_settings）按主键 upsert。
     */
    importTables({ mode = 'merge', rowsOf = () => [], tables = [] } = {}) {
      const summary = []
      const errors = []
      const wanted = (Array.isArray(tables) && tables.length ? tables : SYNC_TABLE_NAMES)
        .filter((t) => SYNC_TABLE_NAMES.includes(t))
      const run = () => {
        try {
          if (mode === 'replace') {
            for (const table of wanted) db.exec(`DELETE FROM ${table}`)
          }
          for (const table of wanted) {
            const rows = rowsOf(table) || []
            const info = SYNC_PK[table]
            const auto = SYNC_AUTO.has(table)
            const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => String(r.name)))
            const natural = (SYNC_NATURAL[table] || []).filter((k) => cols.has(k))
            const pkCols = natural.length ? natural : (info ? info.pk.filter((k) => cols.has(k)) : [])
            const stmtCache = new Map()
            let written = 0
            let skipped = 0
            let updated = 0
            const stmtOf = (sql) => {
              let stmt = stmtCache.get(sql)
              if (!stmt) { stmt = db.prepare(sql); stmtCache.set(sql, stmt) }
              return stmt
            }
            const findExisting = (row) => {
              if (!pkCols.length) return null
              const where = pkCols.map((k) => `${k} = ?`).join(' AND ')
              return db.prepare(`SELECT * FROM ${table} WHERE ${where} LIMIT 1`).get(...pkCols.map((k) => row[k])) || null
            }
            for (const row of rows) {
              try {
                if (!row || typeof row !== 'object') { skipped += 1; continue }
                const keys = Object.keys(row).filter((k) => cols.has(k))
                if (!keys.length) { skipped += 1; continue }
                const existing = mode === 'merge' ? findExisting(row) : null
                const existed = Boolean(existing)
                if (existed && existing.id != null) {
                  // 整行更新本机已有行（自增表 id 不变；非自增表按主键 UPDATE，避免主键冲突）
                  const updCols = auto ? keys.filter((k) => k !== 'id') : keys
                  if (!updCols.length) { skipped += 1; continue }
                  const whereCol = auto ? 'id' : (info ? info.pk[0] : null)
                  if (!whereCol) { skipped += 1; continue }
                  const whereVal = auto ? existing.id : row[whereCol]
                  const sql = `UPDATE ${table} SET ${updCols.map((k) => `${k} = ?`).join(', ')} WHERE ${whereCol} = ?`
                  const changed = stmtOf(sql).run(...updCols.map((k) => row[k]), whereVal).changes
                  if (changed > 0) { written += 1; updated += 1 } else skipped += 1
                  continue
                }
                // 插入：自增 id 不采用导出值（跨设备会撞号），其余列照写
                const insertCols = auto ? keys.filter((k) => k !== 'id') : keys
                if (!insertCols.length) { skipped += 1; continue }
                let sql = `INSERT INTO ${table} (${insertCols.join(', ')}) VALUES (${insertCols.map(() => '?').join(', ')})`
                const conflictCols = (info && Array.isArray(info.pk) ? info.pk : []).filter((k) => cols.has(k) && insertCols.includes(k))
                if (conflictCols.length) {
                  const updateCols = insertCols.filter((k) => !conflictCols.includes(k))
                  if (updateCols.length) {
                    sql += ` ON CONFLICT(${conflictCols.join(', ')}) DO UPDATE SET ` +
                      updateCols.map((k) => `${k} = excluded.${k}`).join(', ')
                  } else {
                    sql += ` ON CONFLICT(${conflictCols.join(', ')}) DO NOTHING`
                  }
                }
                const changed = stmtOf(sql).run(...insertCols.map((k) => row[k])).changes
                if (changed > 0) written += 1
                else skipped += 1
              } catch (err) {
                skipped += 1
                if (errors.length < 30) errors.push(`${table}: ${String(err?.message || err)}`)
              }
            }
            summary.push({ table, total: rows.length, written, skipped, updated })
          }
          return true
        } catch (err) {
          errors.push(String(err?.message || err))
          return false
        }
      }
      db.exec('BEGIN')
      let ok = false
      try {
        ok = run()
        if (ok) db.exec('COMMIT')
        else db.exec('ROLLBACK')
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* 忽略 */ }
        errors.push(String(err?.message || err))
        ok = false
      }
      return { ok, summary, errors }
    },
    /** 把当前 sqlite 文件整库备份一份（VACUUM INTO，WAL 下也安全），返回备份路径。 */
    backupToFile(target) {
      const file = target || `${path}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
      mkdirSync(dirname(file), { recursive: true })
      db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`)
      return file
    },

    getSetting(key, fallback = '') {
      const row = db.prepare('SELECT value FROM voucher_settings WHERE key = ?').get(String(key))
      return row ? row.value : fallback
    },
    setSetting(key, value) {
      db.prepare(`INSERT INTO voucher_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(key), String(value ?? ''))
    },

    // ---- 分段加价模板（按成本区间取费率）----
    listMarkupTiers() {
      const rows = db.prepare('SELECT template_id, name, rate, min_cost, max_cost FROM voucher_markup_tiers ORDER BY sort, min_cost').all()
      if (!rows.length) return normalizeMarkupTiers(DEFAULT_MARKUP_TIERS)
      return rows.map((r) => ({
        templateId: Number(r.template_id) || 0, name: String(r.name || ''), rate: Number(r.rate) || 0,
        minCost: Number(r.min_cost) || 0, maxCost: r.max_cost === null ? null : Number(r.max_cost),
      }))
    },
    /** 覆盖保存分段模板（面板/工具修改后立即生效）。返回保存后的模板列表。 */
    saveMarkupTiers(tiers) {
      const list = normalizeMarkupTiers(tiers)
      if (!list.length) throw new Error('至少需要一个加价分段')
      const seen = new Set()
      const normalized = list.map((t, i) => {
        const id = Number(t.templateId) || (472 + i)
        if (seen.has(id)) throw new Error(`模板 ID 重复：${id}`)
        seen.add(id)
        return { ...t, templateId: id }
      })
      const stmt = db.prepare(`INSERT INTO voucher_markup_tiers (template_id, name, rate, min_cost, max_cost, sort, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime'))`)
      db.prepare('DELETE FROM voucher_markup_tiers').run()
      normalized.forEach((t, i) => stmt.run(t.templateId, t.name, t.rate, t.minCost, t.maxCost, i))
      return this.listMarkupTiers()
    },
    seedMarkupTiers(tiers = DEFAULT_MARKUP_TIERS) {
      const n = Number(db.prepare('SELECT COUNT(*) AS n FROM voucher_markup_tiers').get()?.n || 0)
      if (n > 0) return this.listMarkupTiers()
      return this.saveMarkupTiers(tiers)
    },

    // ---- 站内商品快照 ----
    /**
     * 写商品快照（来自 goods/getList，带 showDirId=1 时含 dirIds）。
     * category 由 dirIds 映射本地分类表：二级名写 category，一级名写 parent_category。
     * 已有商品且价格/状态变化时自动写 voucher_goods_price_log（上游调价记录）。
     * 详情字段（goods_desc/buy_notice/detail_raw）只在快照不带这些字段时保留原值。
     */
    upsertGoods(items, { source = 'sync', defaultDirId = '', logChanges = true } = {}) {
      const idx = categoryIndex()
      const findStmt = db.prepare('SELECT gid, stock_price, state FROM voucher_goods WHERE gid = ?')
      const stmt = db.prepare(`INSERT INTO voucher_goods
        (gid, name, price, stock_price, goods_type, sku_type, state, img, category, sales_count,
         dir_ids, dir_id, parent_dir_id, parent_category, stock_count, face_value, raw, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(gid) DO UPDATE SET
          name = excluded.name, price = excluded.price, stock_price = excluded.stock_price,
          goods_type = excluded.goods_type, sku_type = excluded.sku_type, state = excluded.state,
          img = excluded.img,
          category = CASE WHEN excluded.category != '' THEN excluded.category ELSE voucher_goods.category END,
          parent_category = CASE WHEN excluded.parent_category != '' THEN excluded.parent_category ELSE voucher_goods.parent_category END,
          dir_id = CASE WHEN excluded.dir_id != '' THEN excluded.dir_id ELSE voucher_goods.dir_id END,
          parent_dir_id = CASE WHEN excluded.parent_dir_id != '' THEN excluded.parent_dir_id ELSE voucher_goods.parent_dir_id END,
          dir_ids = CASE WHEN excluded.dir_ids != '[]' THEN excluded.dir_ids ELSE voucher_goods.dir_ids END,
          sales_count = excluded.sales_count,
          stock_count = CASE WHEN excluded.stock_count > 0 THEN excluded.stock_count ELSE voucher_goods.stock_count END,
          face_value = CASE WHEN excluded.face_value > 0 THEN excluded.face_value ELSE voucher_goods.face_value END,
          raw = excluded.raw, fetched_at = excluded.fetched_at`)
      const logStmt = db.prepare(`INSERT INTO voucher_goods_price_log
        (gid, name, old_cost, new_cost, old_state, new_state, source) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      let saved = 0
      for (const it of items || []) {
        const gid = String(it.Gid ?? it.goodsId ?? it.goods_id ?? '')
        if (!gid) continue
        const dirIds = normDirIds(it.dirIds ?? it.dir_ids)
        let dirId = '', category = String(it.category ?? it.dirName ?? '')
        const picked = dirIds.find((d) => idx.child.has(d)) || (defaultDirId && idx.child.has(String(defaultDirId)) ? String(defaultDirId) : '')
        if (picked) {
          const c = idx.child.get(picked)
          dirId = picked
          category = c.name
        } else if (category) {
          // 只有分类名（没 id）时反查本地分类表
          const hit = [...idx.child.values()].find((c) => c.name === category)
          if (hit) { dirId = [...idx.child.entries()].find(([, c]) => c === hit)?.[0] || '' }
        }
        const c = dirId ? idx.child.get(dirId) : null
        const parentDirId = c?.parentId || ''
        const parentCategory = c?.parentName || ''
        const price = Number(it.salesPrice ?? it.SalePrice ?? it.price ?? 0) || 0
        // 拿货价：卡易信 v3 的 getList/getDetail 都不返回 stockPrice，
        // 站内「售价」(salesPrice) 就是商户实际拿货要付的钱，缺字段时按它兜底，
        // 否则拿货价恒为 0、所有草稿都会被「售价计算异常」拦掉。
        const cost = Number(it.stockPrice ?? it.StockPrice ?? it.salesPrice ?? it.SalePrice ?? it.price ?? 0) || 0
        const state = Number(it.status ?? it.State ?? 0) || 0
        const prev = findStmt.get(gid)
        if (logChanges && prev) {
          const oldCost = Number(prev.stock_price) || 0
          const oldState = Number(prev.state) || 0
          if (Math.abs(oldCost - cost) > 0.0001 || oldState !== state) {
            logStmt.run(gid, String(it.Name ?? it.name ?? ''), oldCost, cost, oldState, state, String(source || 'sync'))
          }
        }
        stmt.run(
          gid,
          String(it.Name ?? it.name ?? ''),
          price,
          cost,
          Number(it.goodsType ?? it.Type ?? 0) || 0,
          Number(it.skuType ?? it.SkuType ?? 0) || 0,
          state,
          String(it.imgUrl ?? it.Img ?? it.img ?? ''),
          category,
          Number(it.salesCount ?? it.SaleCount ?? it.sales_count ?? 0) || 0,
          JSON.stringify(dirIds),
          dirId,
          parentDirId,
          parentCategory,
          Number(it.stockCount ?? it.stock_count ?? 0) || 0,
          Number(it.faceValue ?? it.FaceValue ?? 0) || 0,
          JSON.stringify(it),
          now(),
        )
        saved += 1
      }
      return saved
    },

    /**
     * 把 goods/getDetail 的完整详情写进本地（详情单独按需同步，不随列表全量拉）。
     * 同步更新价格/状态/库存/描述/买前须知/面值/类型等字段，并记录上游调价。
     */
    saveGoodsDetail(gid, detail, { source = 'detail', logChanges = true } = {}) {
      const g = String(gid || detail?.goodsId || '')
      if (!g) throw new Error('缺少 gid')
      const d = detail || {}
      const prev = this.getGoods(g)
      const price = Number(d.salesPrice ?? d.price ?? 0) || 0
      const cost = Number(d.stockPrice ?? d.salesPrice ?? d.price ?? 0) || 0
      const state = Number(d.status ?? 0) || 0
      const goodsDesc = htmlToText(d.goodsDetail || '') || htmlToText(d.goodsDescribe || '')
      const buyNotice = htmlToText(d.buyNotice || '')
      const stock = Number(d.stockCount ?? 0) || 0
      const face = Number(d.faceValue ?? 0) || 0
      const dirIds = normDirIds(d.dirIds ?? d.dir_ids)
      if (logChanges && prev) {
        const oldCost = Number(prev.stock_price) || 0
        const oldState = Number(prev.state) || 0
        if (Math.abs(oldCost - cost) > 0.0001 || oldState !== state) {
          db.prepare(`INSERT INTO voucher_goods_price_log (gid, name, old_cost, new_cost, old_state, new_state, source) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(g, String(d.name || prev.name || ''), oldCost, cost, oldState, state, String(source))
        }
      }
      const nowText = now()
      if (prev) {
        db.prepare(`UPDATE voucher_goods SET
            name = ?, price = ?, stock_price = ?, goods_type = ?, sku_type = ?, state = ?, img = ?,
            stock_count = ?, face_value = ?, goods_desc = ?, buy_notice = ?, detail_raw = ?, detail_synced_at = ?,
            dir_ids = CASE WHEN ? != '[]' THEN ? ELSE dir_ids END,
            raw = ?, fetched_at = ?
          WHERE gid = ?`).run(
          String(d.name ?? prev.name ?? ''), price, cost,
          Number(d.goodsType ?? prev.goods_type ?? 0) || 0,
          Number(d.skuType ?? prev.sku_type ?? 0) || 0,
          state, String(d.imgUrl ?? prev.img ?? ''),
          stock, face, goodsDesc, buyNotice, JSON.stringify(d), nowText,
          JSON.stringify(dirIds), JSON.stringify(dirIds),
          JSON.stringify({ ...(parseJson(prev.raw, {}) || {}), ...d }), nowText, g,
        )
      } else {
        db.prepare(`INSERT INTO voucher_goods
          (gid, name, price, stock_price, goods_type, sku_type, state, img, category, sales_count,
           dir_ids, dir_id, parent_dir_id, parent_category, stock_count, face_value,
           goods_desc, buy_notice, detail_raw, detail_synced_at, raw, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, '', '', '', ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(g, String(d.name ?? ''), price, cost, Number(d.goodsType ?? 0) || 0, Number(d.skuType ?? 0) || 0,
            state, String(d.imgUrl ?? ''), JSON.stringify(dirIds), stock, face, goodsDesc, buyNotice,
            JSON.stringify(d), nowText, JSON.stringify(d), nowText)
      }
      return this.getGoods(g)
    },

    /**
     * 上游返回「商品不存在/无商品数据」：标记为本地推导状态 4（禁售/已删除），保留原描述/图片/拿货价，
     * 仅更新状态与检测时间，并写一条调价日志和事件，方便回溯「检测到异常」的时间。
     * 注意：这是本地检测时间，不等于上游真正执行禁售/删除的时间（上游接口不返回该时间）。
     */
    markGoodsUnavailable(gid, reason = '上游商品不存在', { source = 'missing' } = {}) {
      const g = String(gid || '')
      if (!g) return null
      const prev = this.getGoods(g)
      if (!prev) return null
      const nowText = now()
      if (Number(prev.state) === 4) {
        db.prepare('UPDATE voucher_goods SET fetched_at = ? WHERE gid = ?').run(nowText, g)
        return this.getGoods(g)
      }
      db.prepare(`INSERT INTO voucher_goods_price_log (gid, name, old_cost, new_cost, old_state, new_state, source) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(g, prev.name, Number(prev.stock_price) || 0, Number(prev.stock_price) || 0, Number(prev.state) || 0, 4, String(source))
      db.prepare('UPDATE voucher_goods SET state = 4, fetched_at = ? WHERE gid = ?').run(nowText, g)
      db.prepare(`INSERT INTO voucher_events (kind, gid, message) VALUES ('upstream_missing', ?, ?)`)
        .run(g, `检测到上游商品不可用：${reason}；本地状态标记为「禁售/已删除」（${prev.name || g}）`)
      return this.getGoods(g)
    },

    /** 全量列表同步完成后，把上次仍在售、本次整站列表里完全消失的商品标记为 4（禁售/已删除）。 */
    markMissingGoods(seenGids, { source = 'full-missing' } = {}) {
      const seen = seenGids instanceof Set ? seenGids : new Set(Array.from(seenGids || []).map(String))
      if (!seen.size) return 0
      const rows = db.prepare('SELECT gid, name, state, stock_price FROM voucher_goods WHERE state = 1').all()
      let marked = 0
      for (const r of rows) {
        if (seen.has(String(r.gid))) continue
        const nowText = now()
        db.prepare(`INSERT INTO voucher_goods_price_log (gid, name, old_cost, new_cost, old_state, new_state, source) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(String(r.gid), r.name, Number(r.stock_price) || 0, Number(r.stock_price) || 0, 1, 4, String(source))
        db.prepare('UPDATE voucher_goods SET state = 4, fetched_at = ? WHERE gid = ?').run(nowText, String(r.gid))
        db.prepare(`INSERT INTO voucher_events (kind, gid, message) VALUES ('upstream_missing', ?, ?)`)
          .run(String(r.gid), `全量同步时上游列表已无此商品，本地状态标记为「禁售/已删除」（${r.name || r.gid}）`)
        marked += 1
      }
      return marked
    },

    /** 上游调价/状态变更（来自商品变更通知）：只改给定字段并记日志。 */
    patchGoodsFromNotify({ goodsId, money, status, source = 'notify' }) {
      const g = String(goodsId ?? '')
      if (!g) return null
      const prev = this.getGoods(g)
      if (!prev) return null
      const newCost = money === undefined || money === null || money === '' ? Number(prev.stock_price) : Number(money)
      const newState = status === undefined || status === null || status === '' ? Number(prev.state) : Number(status)
      if (Math.abs(newCost - Number(prev.stock_price)) < 0.0001 && newState === Number(prev.state)) return { goods: prev, changed: false }
      db.prepare(`INSERT INTO voucher_goods_price_log (gid, name, old_cost, new_cost, old_state, new_state, source) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(g, prev.name, Number(prev.stock_price) || 0, newCost, Number(prev.state) || 0, newState, String(source))
      db.prepare('UPDATE voucher_goods SET stock_price = ?, price = ?, state = ?, fetched_at = ? WHERE gid = ?')
        .run(newCost, newCost, newState, now(), g)
      return { goods: this.getGoods(g), changed: true }
    },

    listGoodsPriceLog({ limit = 100, gid = '' } = {}) {
      const n = Math.max(1, Math.min(Number(limit) || 100, 1000))
      return gid
        ? db.prepare('SELECT * FROM voucher_goods_price_log WHERE gid = ? ORDER BY id DESC LIMIT ?').all(String(gid), n)
        : db.prepare('SELECT * FROM voucher_goods_price_log ORDER BY id DESC LIMIT ?').all(n)
    },
    queryGoodsPriceLog({ page = 1, pageSize = 20, gid = '' } = {}) {
      const rows = gid
        ? db.prepare('SELECT * FROM voucher_goods_price_log WHERE gid = ? ORDER BY id DESC').all(String(gid))
        : db.prepare('SELECT * FROM voucher_goods_price_log ORDER BY id DESC').all()
      return pageSlice(rows, { page, pageSize })
    },
    lastGoodsPriceLogId() {
      return Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM voucher_goods_price_log').get()?.id || 0)
    },

    // ---- 上游「调价信息」拉取记录（/inside/getAdjustPrice）----
    /**
     * 写上游调价流水（去重）。items: [{ gid, name, oldPrice, newPrice, stockPrice, state, changedAt }]
     * 返回 { inserted, latestAt, byGid: {gid: 最新记录} }。
     * 解析到的每个 gid 取「最新一条」写回本地商品快照的拿货价/状态，并记 voucher_goods_price_log。
     */
    saveUpstreamPriceChanges(items, { source = 'adjust-price' } = {}) {
      const list = Array.isArray(items) ? items : []
      const ins = db.prepare(`INSERT OR IGNORE INTO voucher_upstream_price_changes
        (gid, name, old_price, new_price, stock_price, state, changed_at, source, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      const findGoods = db.prepare('SELECT gid, name, stock_price, state FROM voucher_goods WHERE gid = ?')
      const updGoods = db.prepare('UPDATE voucher_goods SET stock_price = ?, price = ?, state = ?, fetched_at = ? WHERE gid = ?')
      const logStmt = db.prepare(`INSERT INTO voucher_goods_price_log (gid, name, old_cost, new_cost, old_state, new_state, source) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      let inserted = 0
      let latestAt = ''
      const byGid = {}
      const nowText = now()
      for (const it of list) {
        const gid = String(it?.gid ?? it?.Gid ?? '')
        if (!gid) continue
        const name = String(it?.name ?? it?.Name ?? '')
        const oldPrice = Number(it?.oldPrice ?? it?.OldSalePrice ?? 0) || 0
        const newPrice = Number(it?.newPrice ?? it?.SalePrice ?? 0) || 0
        const stockPrice = Number(it?.stockPrice ?? it?.StockPrice ?? 0) || 0
        const rawState = Number(it?.state ?? it?.State ?? 0) || 0
        // 调价页 State：1 销售 / 2 暂停 / 3 禁售 → 本地 state：1 在售 / 0 下架
        const state = rawState === 1 ? 1 : 0
        const changedAt = String(it?.changedAt ?? it?.OldUpdateTime ?? '')
        const info = ins.run(gid, name, oldPrice, newPrice, stockPrice, rawState, changedAt, String(source), nowText)
        if (info.changes === 1) inserted += 1
        if (!byGid[gid] || String(byGid[gid].changed_at) < changedAt) {
          byGid[gid] = { gid, name, old_price: oldPrice, new_price: newPrice, stock_price: stockPrice, state: rawState, changed_at: changedAt }
        }
        if (changedAt > latestAt) latestAt = changedAt
      }
      let goodsUpdated = 0
      for (const rec of Object.values(byGid)) {
        const prev = findGoods.get(rec.gid)
        if (!prev) continue
        // 调价页 State：1 销售 / 2 暂停 / 3 禁售 → 本地 state：1 在售 / 0 下架；未知保持原值
        const targetState = rec.state === 1 ? 1 : ((rec.state === 2 || rec.state === 3) ? 0 : (Number(prev.state) || 0))
        const oldCost = Number(prev.stock_price) || 0
        if (Math.abs(oldCost - rec.new_price) > 0.0001 || targetState !== Number(prev.state)) {
          logStmt.run(rec.gid, rec.name || prev.name, oldCost, rec.new_price, Number(prev.state) || 0, targetState, String(source))
          updGoods.run(rec.new_price, rec.new_price, targetState, nowText, rec.gid)
          goodsUpdated += 1
        }
      }
      return { inserted, latestAt, goodsUpdated, byGid }
    },
    listUpstreamPriceChanges({ page = 1, pageSize = 20, gid = '' } = {}) {
      const rows = gid
        ? db.prepare('SELECT * FROM voucher_upstream_price_changes WHERE gid = ? ORDER BY changed_at DESC, id DESC').all(String(gid))
        : db.prepare('SELECT * FROM voucher_upstream_price_changes ORDER BY changed_at DESC, id DESC').all()
      return pageSlice(rows, { page, pageSize })
    },
    lastUpstreamPriceAt() {
      return String(db.prepare('SELECT MAX(changed_at) AS t FROM voucher_upstream_price_changes').get()?.t || '')
    },

    // ---- 闲鱼社区规范（文档 + 结构化规则）----
    upsertComplianceDoc({ key, title = '', url = '', version = '', effectiveAt = '', content = '', contentHash = '', ok = 1, error = '' }) {
      const fmt = (d) => d.toLocaleString('sv-SE').replace('T', ' ')
      db.prepare(`INSERT INTO voucher_compliance_docs (key, title, url, version, effective_at, content, content_hash, ok, error, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET title = excluded.title, url = excluded.url, version = excluded.version,
          effective_at = excluded.effective_at, content = excluded.content, content_hash = excluded.content_hash,
          ok = excluded.ok, error = excluded.error, fetched_at = excluded.fetched_at`)
        .run(String(key), String(title), String(url), String(version), String(effectiveAt), String(content), String(contentHash), ok ? 1 : 0, String(error), fmt(new Date()))
    },
    listComplianceDocs({ withContent = false } = {}) {
      const rows = db.prepare('SELECT * FROM voucher_compliance_docs ORDER BY key').all()
      if (withContent) return rows
      return rows.map(({ content, ...r }) => ({ ...r, content_length: String(content || '').length }))
    },
    getComplianceDoc(key) {
      return db.prepare('SELECT * FROM voucher_compliance_docs WHERE key = ?').get(String(key)) || null
    },
    /** 写入/更新结构化规则（按 code upsert）。rules: [{ code, category, title, content, level, keywords, source, sort }] */
    saveComplianceRules(rules) {
      const stmt = db.prepare(`INSERT INTO voucher_compliance_rules (code, category, title, content, level, keywords, source, sort, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(code) DO UPDATE SET category = excluded.category, title = excluded.title, content = excluded.content,
          level = excluded.level, keywords = excluded.keywords, source = excluded.source, sort = excluded.sort, updated_at = excluded.updated_at`)
      const t = new Date().toLocaleString('sv-SE').replace('T', ' ')
      let n = 0
      for (const r of rules || []) {
        if (!r?.code) continue
        const kw = Array.isArray(r.keywords) ? r.keywords : parseJson(r.keywords, [])
        stmt.run(String(r.code), String(r.category || ''), String(r.title || ''), String(r.content || ''), String(r.level || 'block'),
          JSON.stringify(kw), String(r.source || ''), Number(r.sort) || 0, t)
        n += 1
      }
      return n
    },
    listComplianceRules({ level = '' } = {}) {
      const rows = level
        ? db.prepare('SELECT * FROM voucher_compliance_rules WHERE level = ? ORDER BY sort, code').all(String(level))
        : db.prepare('SELECT * FROM voucher_compliance_rules ORDER BY sort, code').all()
      return rows.map((r) => ({ ...r, keywords: parseJson(r.keywords, []) }))
    },
    complianceMeta() {
      const ruleCount = Number(db.prepare('SELECT COUNT(*) AS n FROM voucher_compliance_rules').get()?.n || 0)
      const docCount = Number(db.prepare('SELECT COUNT(*) AS n FROM voucher_compliance_docs').get()?.n || 0)
      const last = String(db.prepare('SELECT MAX(fetched_at) AS t FROM voucher_compliance_docs').get()?.t || '')
      return { ruleCount, docCount, lastSyncAt: last }
    },

    /** 批量查已绑定/已建草稿，供「上架状态」筛选：返回 { [gid]: 'listed'|'bound'|'draft'|'none' } */
    bindingStatusMap() {
      const map = {}
      for (const b of db.prepare('SELECT gid, on_sale FROM voucher_bindings').all()) {
        map[b.gid] = b.on_sale ? 'listed' : 'bound'
      }
      for (const d of db.prepare("SELECT DISTINCT gid FROM voucher_drafts WHERE status IN ('draft','blocked','publishing','failed')").all()) {
        if (!map[d.gid]) map[d.gid] = 'draft'
      }
      return map
    },
    listGoods({ q = '', category = '', dirId = '', state = '', goodsType = '', bind = '', priceMin, priceMax, costMin, costMax, salesMin, limit = 200, offset = 0 } = {}) {
      const rows = db.prepare('SELECT * FROM voucher_goods ORDER BY name').all()
      const statusMap = this.bindingStatusMap()
      const filtered = filterGoods(rows, { q, category, dirId, state, goodsType, priceMin, priceMax, costMin, costMax, salesMin })
        .filter((g) => !bind || statusMap[g.gid] === bind || (!statusMap[g.gid] && bind === 'none'))
        .map((g) => ({ ...g, bind_status: statusMap[g.gid] || 'none' }))
      const off = Math.max(0, Math.trunc(Number(offset)) || 0)
      return filtered.slice(off, off + Math.max(1, Math.min(Number(limit) || 200, 5000)))
    },

    /**
     * 分页 + 排序查商品（面板/工具用）。返回 { items, total, page, pageSize, pages }。
     * sort: '' 默认按名称 / 'profit' 利润高→低 / 'sales' 销量高→低 / 'price' 拿货价高→低。
     * settings 用于按当前加价规则算利润排序（不影响返回字段；sale_price 由调用方补）。
     */
    queryGoods({ sort = '', settings = {}, page = 1, pageSize = 20, ...rest } = {}) {
      const rows = db.prepare('SELECT * FROM voucher_goods ORDER BY name').all()
      const statusMap = this.bindingStatusMap()
      let list = filterGoods(rows, rest)
        .filter((g) => !rest.bind || statusMap[g.gid] === rest.bind || (!statusMap[g.gid] && rest.bind === 'none'))
        .map((g) => ({ ...g, bind_status: statusMap[g.gid] || 'none' }))
      if (sort === 'profit') {
        const profitOf = (g) => suggestedPrice(g.stock_price, settings) - (Number(g.stock_price) || 0)
        list = list.slice().sort((a, b) => profitOf(b) - profitOf(a))
      } else if (sort === 'sales') {
        list = list.slice().sort((a, b) => Number(b.sales_count || 0) - Number(a.sales_count || 0))
      } else if (sort === 'price') {
        list = list.slice().sort((a, b) => Number(b.stock_price || 0) - Number(a.stock_price || 0))
      }
      return pageSlice(list, { page, pageSize })
    },
    getGoods(gid) {
      return db.prepare('SELECT * FROM voucher_goods WHERE gid = ?').get(String(gid)) || null
    },
    /** 本地快照里出现过的二级分类名（兼容旧面板下拉） */
    categories() {
      return db.prepare("SELECT DISTINCT category FROM voucher_goods WHERE category != '' ORDER BY category").all().map((r) => r.category)
    },

    /**
     * 写入站内分类目录（两级）。接受 getDirs 原始树（[{id,name,img,children:[{id,name,img}]}]），
     * 也兼容旧的扁平列表（[{dirId,name}]，按二级写入）。先清空再写，保持与上游一致。
     */
    saveCategories(list) {
      const rows = Array.isArray(list) ? list : []
      const flat = []
      let sort = 0
      for (const top of rows) {
        const topId = String(top?.id ?? top?.Id ?? top?.dirId ?? '')
        const topName = String(top?.name ?? top?.Name ?? '').trim()
        if (Array.isArray(top?.children)) {
          if (topId && topName) flat.push({ dirId: topId, name: topName, parentId: '', parentName: '', level: 1, img: String(top.img || ''), sort: sort++ })
          let childSort = 0
          for (const c of top.children) {
            const cid = String(c?.id ?? c?.dirId ?? '')
            const cname = String(c?.name ?? '').trim()
            if (!cid || !cname) continue
            flat.push({ dirId: cid, name: cname, parentId: topId, parentName: topName, level: 2, img: String(c?.img || ''), sort: childSort++ })
          }
        } else if (topId && topName) {
          flat.push({ dirId: topId, name: topName, parentId: String(top?.parentId || ''), parentName: String(top?.parentName || ''), level: Number(top?.level) || 2, img: String(top?.img || ''), sort: sort++ })
        }
      }
      db.prepare('DELETE FROM voucher_categories').run()
      const stmt = db.prepare('INSERT OR REPLACE INTO voucher_categories (dir_id, name, parent_id, parent_name, level, img, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
      for (const r of flat) stmt.run(r.dirId, r.name, r.parentId, r.parentName, r.level, r.img, r.sort)
      return flat.length
    },
    listCategories() {
      return db.prepare('SELECT dir_id, name, parent_id, parent_name, level, img, sort FROM voucher_categories ORDER BY level, sort, name').all()
    },
    /** 分类树：一级 → 二级（孤立的二级分类也挂成顶层节点，避免丢数据）。 */
    categoryTree() {
      const rows = this.listCategories()
      const tops = rows.filter((r) => Number(r.level) === 1).map((r) => ({
        id: r.dir_id, name: r.name, img: r.img, children: [],
      }))
      const byId = new Map(tops.map((t) => [t.id, t]))
      for (const r of rows) {
        if (Number(r.level) !== 2) continue
        const node = { id: r.dir_id, name: r.name, img: r.img }
        const parent = byId.get(String(r.parent_id || ''))
        if (parent) parent.children.push(node)
        else tops.push({ ...node, children: [] })
      }
      return tops
    },

    // ---- 草稿 ----
    addDraft(d) {
      const info = db.prepare(`INSERT INTO voucher_drafts
        (gid, title, desc, images, price, original_price, stock, delivery, post_price, location_json,
         specs, sku_rows, delivery_template, category, xianyu_category, status, compliance)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(String(d.gid), String(d.title || ''), String(d.desc || ''), JSON.stringify(d.images || []),
          Number(d.price) || 0, Number(d.originalPrice) || 0, Math.max(1, Math.trunc(Number(d.stock) || 1)),
          String(d.delivery || '无需邮寄'), Number(d.postPrice) || 0, String(d.locationJson || ''),
          JSON.stringify(d.specs || []), JSON.stringify(d.skuRows || []), String(d.deliveryTemplate || ''),
          String(d.category || ''), String(d.xianyuCategory || ''), String(d.status || 'draft'), JSON.stringify(d.compliance || {}))
      return this.getDraft(Number(info.lastInsertRowid))
    },
    getDraft(id) {
      const row = db.prepare(`SELECT d.*,
          (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = d.gid) AS raw_detail,
          (SELECT g.stock_count FROM voucher_goods g WHERE g.gid = d.gid) AS upstream_stock,
          (SELECT g.detail_synced_at FROM voucher_goods g WHERE g.gid = d.gid) AS detail_synced_at,
          (SELECT g.state FROM voucher_goods g WHERE g.gid = d.gid) AS upstream_state,
          (SELECT g.img FROM voucher_goods g WHERE g.gid = d.gid) AS goods_img
        FROM voucher_drafts d WHERE d.id = ?`).get(Number(id))
      return row ? this.decorateDraft(row) : null
    },
    decorateDraft(row) {
      return {
        ...row,
        images: parseJson(row.images, []),
        specs: parseJson(row.specs, []),
        sku_rows: parseJson(row.sku_rows, []),
        compliance: parseJson(row.compliance, {}),
        raw_detail: String(row.raw_detail || ''),
        upstream_stock: Number(row.upstream_stock) || 0,
      }
    },
    listDrafts({ status = '', includePublished = false } = {}) {
      // 草稿页默认不展示已发布（已归档到「已上架」）；显式传 status='published' 或 includePublished 才返回。
      const select = `SELECT d.*,
          (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = d.gid) AS raw_detail,
          (SELECT g.stock_count FROM voucher_goods g WHERE g.gid = d.gid) AS upstream_stock,
          (SELECT g.detail_synced_at FROM voucher_goods g WHERE g.gid = d.gid) AS detail_synced_at,
          (SELECT g.state FROM voucher_goods g WHERE g.gid = d.gid) AS upstream_state,
          (SELECT g.img FROM voucher_goods g WHERE g.gid = d.gid) AS goods_img
        FROM voucher_drafts d`
      const rows = status
        ? db.prepare(`${select} WHERE d.status = ? ORDER BY d.id DESC`).all(String(status))
        : (includePublished
          ? db.prepare(`${select} ORDER BY d.id DESC`).all()
          : db.prepare(`${select} WHERE d.status != 'published' ORDER BY d.id DESC`).all())
      return rows.map((r) => this.decorateDraft(r))
    },
    queryDrafts({ status = '', page = 1, pageSize = 20, includePublished = false } = {}) {
      return pageSlice(this.listDrafts({ status, includePublished }), { page, pageSize })
    },
    updateDraft(id, patch = {}) {
      const cur = db.prepare('SELECT * FROM voucher_drafts WHERE id = ?').get(Number(id))
      if (!cur) throw new Error('草稿不存在')
      const jsonFields = ['images', 'compliance', 'specs', 'sku_rows']
      const numFields = ['price', 'original_price', 'stock', 'post_price']
      const fields = ['title', 'desc', 'images', 'price', 'original_price', 'stock', 'delivery', 'post_price',
        'location_json', 'specs', 'sku_rows', 'delivery_template', 'category', 'xianyu_category', 'xianyu_draft_id', 'draft_synced_at', 'status', 'item_id', 'error', 'compliance']
      const set = [], args = []
      for (const k of fields) {
        if (patch[k] === undefined) continue
        set.push(`${k} = ?`)
        if (jsonFields.includes(k)) args.push(JSON.stringify(patch[k]))
        else if (numFields.includes(k)) args.push(Number(patch[k]) || 0)
        else args.push(String(patch[k] ?? ''))
      }
      if (!set.length) return this.getDraft(id)
      set.push("updated_at = datetime('now','localtime')")
      args.push(Number(id))
      db.prepare(`UPDATE voucher_drafts SET ${set.join(', ')} WHERE id = ?`).run(...args)
      return this.getDraft(id)
    },
    deleteDraft(id) { db.prepare('DELETE FROM voucher_drafts WHERE id = ?').run(Number(id)) },
    draftForGid(gid) {
      const row = db.prepare("SELECT * FROM voucher_drafts WHERE gid = ? AND status IN ('draft','blocked','publishing') ORDER BY id DESC LIMIT 1").get(String(gid))
      return row ? this.decorateDraft(row) : null
    },
    // 详情页展示用：返回该商品最近一条草稿（含 published/failed），用于说明「关联草稿」
    latestDraftForGid(gid) {
      const row = db.prepare('SELECT * FROM voucher_drafts WHERE gid = ? ORDER BY id DESC LIMIT 1').get(String(gid))
      return row ? this.decorateDraft(row) : null
    },

    // ---- 绑定 / 已上架 ----
    listBindings() {
      const rows = db.prepare(`SELECT b.*,
          (SELECT COUNT(*) FROM voucher_orders o WHERE o.item_id = b.xianyu_item_id AND o.state IN ('new','ordering','delivering')) AS active_orders,
          (SELECT g.img FROM voucher_goods g WHERE g.gid = b.gid) AS goods_img,
          (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = b.gid) AS goods_desc,
          (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = b.gid) AS raw_detail,
          (SELECT g.stock_count FROM voucher_goods g WHERE g.gid = b.gid) AS upstream_stock,
          (SELECT g.detail_synced_at FROM voucher_goods g WHERE g.gid = b.gid) AS detail_synced_at,
          (SELECT g.state FROM voucher_goods g WHERE g.gid = b.gid) AS upstream_state
        FROM voucher_bindings b ORDER BY b.on_sale DESC, b.id DESC`).all()
      return rows.map((r) => this.decorateBinding(r))
    },
    queryBindings({ page = 1, pageSize = 20 } = {}) {
      return pageSlice(this.listBindings(), { page, pageSize })
    },
    decorateBinding(row) {
      if (!row) return null
      return {
        ...row,
        images: parseJson(row.images, []),
        specs: parseJson(row.specs, []),
        sku_rows: parseJson(row.sku_rows, []),
        edit_draft: row.edit_draft ? parseJson(row.edit_draft, null) : null,
        raw_detail: String(row.raw_detail || row.goods_desc || ''),
        upstream_stock: Number(row.upstream_stock) || 0,
      }
    },
    getBinding(itemId) {
      const row = db.prepare(`SELECT b.*, (SELECT g.img FROM voucher_goods g WHERE g.gid = b.gid) AS goods_img,
        (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = b.gid) AS goods_desc,
        (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = b.gid) AS raw_detail,
        (SELECT g.stock_count FROM voucher_goods g WHERE g.gid = b.gid) AS upstream_stock,
        (SELECT g.detail_synced_at FROM voucher_goods g WHERE g.gid = b.gid) AS detail_synced_at,
        (SELECT g.state FROM voucher_goods g WHERE g.gid = b.gid) AS upstream_state
        FROM voucher_bindings b WHERE b.xianyu_item_id = ?`).get(String(itemId)) || null
      return this.decorateBinding(row)
    },
    getBindingByGid(gid) {
      const row = db.prepare(`SELECT b.*, (SELECT g.img FROM voucher_goods g WHERE g.gid = b.gid) AS goods_img,
        (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = b.gid) AS goods_desc,
        (SELECT g.goods_desc FROM voucher_goods g WHERE g.gid = b.gid) AS raw_detail,
        (SELECT g.stock_count FROM voucher_goods g WHERE g.gid = b.gid) AS upstream_stock,
        (SELECT g.detail_synced_at FROM voucher_goods g WHERE g.gid = b.gid) AS detail_synced_at,
        (SELECT g.state FROM voucher_goods g WHERE g.gid = b.gid) AS upstream_state
        FROM voucher_bindings b WHERE b.gid = ? LIMIT 1`).get(String(gid)) || null
      return this.decorateBinding(row)
    },
    upsertBinding({ xianyuItemId, title = '', gid, goodsName = '', costPrice = 0, salePrice = 0, profit, category = '', xianyuCategory = '', xianyuStatus = '', sku = '', attach = [], template = '', enabled = 1, onSale = 1, appliedCost, description = '', images, originalPrice = 0, stock = 1, delivery = '无需邮寄', postPrice = 0, locationJson = '', specs, skuRows, editDraft = null }) {
      const item = String(xianyuItemId || '')
      if (!item) throw new Error('缺少闲鱼商品 ID')
      const cost = Number(costPrice) || 0
      const sale = Number(salePrice) || 0
      const p = profit === undefined ? Number((sale - cost).toFixed(2)) : Number(profit) || 0
      const applied = appliedCost === undefined ? cost : (Number(appliedCost) || 0)
      // 绑定字段默认值：若调用方没传完整编辑字段（如工具 voucher_bind），保留老值（ON CONFLICT 时）由 updateBinding 合并。
      const imgs = Array.isArray(images) ? images : []
      const specsArr = Array.isArray(specs) ? specs : []
      const rowsArr = Array.isArray(skuRows) ? skuRows : []
      const draftJson = editDraft && typeof editDraft === 'object' ? JSON.stringify(editDraft) : String(editDraft || '')
      db.prepare(`INSERT INTO voucher_bindings
        (xianyu_item_id, title, gid, goods_name, cost_price, sale_price, profit, category, xianyu_category, xianyu_status, sku, attach, template, enabled, on_sale, applied_cost, description, images, original_price, stock, delivery, post_price, location_json, specs, sku_rows, edit_draft, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(xianyu_item_id) DO UPDATE SET
          title = excluded.title, gid = excluded.gid, goods_name = excluded.goods_name,
          cost_price = excluded.cost_price, sale_price = excluded.sale_price, profit = excluded.profit,
          category = excluded.category, xianyu_category = excluded.xianyu_category,
          xianyu_status = CASE WHEN excluded.xianyu_status != '' THEN excluded.xianyu_status ELSE voucher_bindings.xianyu_status END,
          sku = excluded.sku, attach = excluded.attach, template = excluded.template, enabled = excluded.enabled,
          on_sale = excluded.on_sale, applied_cost = excluded.applied_cost,
          description = CASE WHEN excluded.description != '' THEN excluded.description ELSE voucher_bindings.description END,
          images = CASE WHEN excluded.images != '[]' THEN excluded.images ELSE voucher_bindings.images END,
          original_price = excluded.original_price, stock = excluded.stock,
          delivery = excluded.delivery, post_price = excluded.post_price,
          location_json = excluded.location_json,
          specs = CASE WHEN excluded.specs != '[]' THEN excluded.specs ELSE voucher_bindings.specs END,
          sku_rows = CASE WHEN excluded.sku_rows != '[]' THEN excluded.sku_rows ELSE voucher_bindings.sku_rows END,
          edit_draft = excluded.edit_draft, synced_at = excluded.synced_at`)
        .run(item, String(title), String(gid), String(goodsName), cost, sale, p, String(category), String(xianyuCategory), String(xianyuStatus || ''),
          String(sku || ''), JSON.stringify(attach || []), String(template || ''), enabled ? 1 : 0, onSale ? 1 : 0, applied,
          String(description || ''), JSON.stringify(imgs), Number(originalPrice) || 0, Math.max(1, Math.trunc(Number(stock) || 1)),
          String(delivery || '无需邮寄'), Number(postPrice) || 0, String(locationJson || ''), JSON.stringify(specsArr),
          JSON.stringify(rowsArr), draftJson, now())
      return this.getBinding(item)
    },
    updateBinding(itemId, patch = {}) {
      const cur = this.getBinding(itemId)
      if (!cur) throw new Error('绑定不存在')
      const map = {
        title: 'title', gid: 'gid', goodsName: 'goods_name', costPrice: 'cost_price', salePrice: 'sale_price',
        profit: 'profit', category: 'category', xianyuCategory: 'xianyu_category', xianyuStatus: 'xianyu_status', sku: 'sku', template: 'template',
        appliedCost: 'applied_cost', description: 'description', delivery: 'delivery', locationJson: 'location_json',
      }
      const numMap = { originalPrice: 'original_price', postPrice: 'post_price', stock: 'stock' }
      const jsonMap = { images: 'images', specs: 'specs', skuRows: 'sku_rows' }
      const set = [], args = []
      for (const [k, col] of Object.entries(map)) {
        if (patch[k] === undefined) continue
        set.push(`${col} = ?`)
        args.push(['costPrice', 'salePrice', 'profit', 'appliedCost'].includes(k) ? (Number(patch[k]) || 0) : String(patch[k] ?? ''))
      }
      for (const [k, col] of Object.entries(numMap)) {
        if (patch[k] === undefined) continue
        set.push(`${col} = ?`)
        args.push(k === 'stock' ? Math.max(1, Math.trunc(Number(patch[k]) || 1)) : (Number(patch[k]) || 0))
      }
      for (const [k, col] of Object.entries(jsonMap)) {
        if (patch[k] === undefined) continue
        set.push(`${col} = ?`)
        args.push(JSON.stringify(Array.isArray(patch[k]) ? patch[k] : []))
      }
      if (patch.editDraft !== undefined) {
        set.push('edit_draft = ?')
        const v = patch.editDraft
        args.push(v && typeof v === 'object' ? JSON.stringify(v) : String(v || ''))
      }
      for (const k of ['enabled', 'onSale', 'salesCount']) {
        if (patch[k] === undefined) continue
        set.push(`${k === 'onSale' ? 'on_sale' : k === 'salesCount' ? 'sales_count' : k} = ?`)
        args.push(k === 'salesCount' ? (Number(patch[k]) || 0) : (patch[k] ? 1 : 0))
      }
      if (patch.attach !== undefined) { set.push('attach = ?'); args.push(JSON.stringify(patch.attach || [])) }
      if (!set.length) return cur
      set.push("synced_at = datetime('now','localtime')")
      args.push(String(itemId))
      db.prepare(`UPDATE voucher_bindings SET ${set.join(', ')} WHERE xianyu_item_id = ?`).run(...args)
      return this.getBinding(itemId)
    },
    deleteBinding(itemId) {
      db.prepare('DELETE FROM voucher_bindings WHERE xianyu_item_id = ?').run(String(itemId))
    },

    // ---- 订单 ----
    getOrder(orderNo) {
      return db.prepare('SELECT * FROM voucher_orders WHERE order_no = ?').get(String(orderNo)) || null
    },
    createOrder({ orderNo, accountId = '', buyerId = '', buyerNick = '', itemId = '', quantity = 1, amount = 0, gid = '' }) {
      const info = db.prepare(`INSERT OR IGNORE INTO voucher_orders
        (order_no, account_id, buyer_id, buyer_nick, item_id, quantity, amount, gid, state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`)
        .run(String(orderNo), String(accountId), String(buyerId), String(buyerNick), String(itemId), Number(quantity) || 1,
          Number(amount) || 0, String(gid || ''), now(), now())
      return info.changes === 1
    },
    updateOrder(orderNo, patch = {}) {
      const cur = this.getOrder(orderNo)
      if (!cur) throw new Error(`订单不存在：${orderNo}`)
      const allowed = ['account_id', 'buyer_id', 'buyer_nick', 'gid', 'cardshop_no', 'state', 'error', 'cards_json', 'delivery_text', 'attempts', 'last_attempt_at', 'order_created_at', 'delayed_until', 'arrival_notified_at', 'arrival_notify_text']
      const set = [], args = []
      for (const [k, v] of Object.entries(patch)) {
        if (!allowed.includes(k)) continue
        set.push(`${k} = ?`)
        args.push(v == null ? '' : String(v))
      }
      if (patch.profit !== undefined) { set.push('profit = ?'); args.push(Number(patch.profit) || 0) }
      set.push('updated_at = ?'); args.push(now())
      args.push(String(orderNo))
      db.prepare(`UPDATE voucher_orders SET ${set.join(', ')} WHERE order_no = ?`).run(...args)
      return this.getOrder(orderNo)
    },
    listOrders({ limit = 100, state = '' } = {}) {
      const rows = state
        ? db.prepare('SELECT * FROM voucher_orders WHERE state = ? ORDER BY created_at DESC LIMIT ?').all(String(state), Math.max(1, Math.min(Number(limit) || 100, 1000)))
        : db.prepare('SELECT * FROM voucher_orders ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.min(Number(limit) || 100, 1000)))
      return rows
    },
    queryOrders({ limit = 5000, state = '', page = 1, pageSize = 20 } = {}) {
      const rows = state
        ? db.prepare('SELECT * FROM voucher_orders WHERE state = ? ORDER BY created_at DESC LIMIT ?').all(String(state), Math.max(1, Math.min(Number(limit) || 5000, 100000)))
        : db.prepare('SELECT * FROM voucher_orders ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.min(Number(limit) || 5000, 100000)))
      return pageSlice(rows, { page, pageSize })
    },
    ordersDueForRetry(nowMs = Date.now(), maxAttempts = 3, baseMs = 60_000) {
      const rows = db.prepare("SELECT * FROM voucher_orders WHERE state IN ('failed') ORDER BY created_at").all()
      return rows.filter((r) => {
        if (Number(r.attempts) >= maxAttempts) return false
        const last = Date.parse(r.last_attempt_at || r.updated_at || '') || 0
        const wait = baseMs * Math.pow(2, Number(r.attempts) || 0)
        return !last || nowMs - last >= wait
      })
    },
    orderSummary() {
      const row = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(profit),0) AS profit FROM voucher_orders").get()
      return { orders: Number(row?.n || 0), amount: Number(row?.amount || 0), profit: Number(row?.profit || 0) }
    },

    // ---- 价格历史 ----
    addPriceHistory({ gid, itemId, oldCost, newCost, oldSale, newSale, oldProfit, newProfit, reason = '' }) {
      db.prepare(`INSERT INTO voucher_price_history
        (gid, item_id, old_cost, new_cost, old_sale, new_sale, old_profit, new_profit, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(String(gid), String(itemId || ''), Number(oldCost) || 0, Number(newCost) || 0,
          Number(oldSale) || 0, Number(newSale) || 0, Number(oldProfit) || 0, Number(newProfit) || 0, String(reason))
    },
    listPriceHistory(limit = 100) {
      return db.prepare('SELECT * FROM voucher_price_history ORDER BY id DESC LIMIT ?').all(Math.min(Number(limit) || 100, 1000))
    },
    queryPriceHistory({ page = 1, pageSize = 20 } = {}) {
      return pageSlice(db.prepare('SELECT * FROM voucher_price_history ORDER BY id DESC').all(), { page, pageSize })
    },

    // ---- 销售统计 ----
    recordSale({ gid, itemId = '', date = localDay(), amount = 0, profit = 0 }) {
      db.prepare(`INSERT INTO voucher_sales (gid, item_id, date, orders, amount, profit)
        VALUES (?, ?, ?, 1, ?, ?)
        ON CONFLICT(date, gid) DO UPDATE SET
          orders = orders + 1, amount = amount + excluded.amount, profit = profit + excluded.profit`)
        .run(String(gid), String(itemId), String(date), Number(amount) || 0, Number(profit) || 0)
    },
    salesSummary({ gid = '' } = {}) {
      if (gid) {
        return db.prepare('SELECT COALESCE(SUM(orders),0) AS orders, COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(profit),0) AS profit FROM voucher_sales WHERE gid = ?').get(String(gid))
      }
      return db.prepare('SELECT COALESCE(SUM(orders),0) AS orders, COALESCE(SUM(amount),0) AS amount, COALESCE(SUM(profit),0) AS profit FROM voucher_sales').get()
    },

    // ---- 事件 ----
    addEvent({ kind = '', orderNo = '', gid = '', message = '' }) {
      const info = db.prepare('INSERT INTO voucher_events (kind, order_no, gid, message) VALUES (?, ?, ?, ?)')
        .run(String(kind), String(orderNo), String(gid), String(message))
      return Number(info.lastInsertRowid)
    },
    listEvents({ limit = 50, state = '' } = {}) {
      return (state
        ? db.prepare('SELECT * FROM voucher_events WHERE state = ? ORDER BY id DESC LIMIT ?').all(String(state), Number(limit) || 50)
        : db.prepare('SELECT * FROM voucher_events ORDER BY id DESC LIMIT ?').all(Number(limit) || 50))
    },
    queryEvents({ page = 1, pageSize = 20, state = '' } = {}) {
      const rows = state
        ? db.prepare('SELECT * FROM voucher_events WHERE state = ? ORDER BY id DESC').all(String(state))
        : db.prepare('SELECT * FROM voucher_events ORDER BY id DESC').all()
      return pageSlice(rows, { page, pageSize })
    },
    markEventRead(id) {
      db.prepare("UPDATE voucher_events SET state = 'read' WHERE id = ?").run(Number(id))
    },
    /** 上游状态一致性通知（kind 以 upstream_ 开头的告警事件）。 */
    queryNotifications({ page = 1, pageSize = 20, state = '' } = {}) {
      const rows = state
        ? db.prepare("SELECT * FROM voucher_events WHERE kind LIKE 'upstream_%' AND state = ? ORDER BY id DESC").all(String(state))
        : db.prepare("SELECT * FROM voucher_events WHERE kind LIKE 'upstream_%' ORDER BY id DESC").all()
      return pageSlice(rows, { page, pageSize })
    },
    unreadNotificationCount() {
      return Number(db.prepare("SELECT COUNT(*) AS n FROM voucher_events WHERE kind LIKE 'upstream_%' AND state = 'unread'").get()?.n || 0)
    },
    markAllNotificationsRead() {
      const info = db.prepare("UPDATE voucher_events SET state = 'read' WHERE kind LIKE 'upstream_%' AND state = 'unread'").run()
      return Number(info.changes || 0)
    },
    /** 上游恢复在售时清理该绑定的去重/节流记录用（状态检测器写入 settings.statusNotifySeen）。 */
    clearStatusSeenForItem(itemId) {
      let map = {}
      try { map = JSON.parse(this.getSetting('statusNotifySeen', '{}') || '{}') } catch { map = {} }
      let changed = false
      for (const k of Object.keys(map)) {
        if (k.startsWith(`${itemId}:`)) { delete map[k]; changed = true }
      }
      if (changed) this.setSetting('statusNotifySeen', JSON.stringify(map))
    },

    // ---- 写操作审计 ----
    addAudit({ action = '', target = '', detail = '' }) {
      db.prepare('INSERT INTO voucher_audit (action, target, detail) VALUES (?, ?, ?)')
        .run(String(action), String(target), String(detail).slice(0, 500))
    },
    listAudit({ limit = 200 } = {}) {
      return db.prepare('SELECT * FROM voucher_audit ORDER BY id DESC LIMIT ?').all(Math.min(Number(limit) || 200, 1000))
    },
    queryAudit({ page = 1, pageSize = 20 } = {}) {
      return pageSlice(db.prepare('SELECT * FROM voucher_audit ORDER BY id DESC').all(), { page, pageSize })
    },
  }
}

/** 卡券 → 发货文案。模板支持 {card} {card_no} {card_pwd} {order_no} {gid} {goods} {quantity} {amount} {buyer}
 *  {goods_detail}（= 商品详情/使用说明全文，同 {detail} / {goods_desc} 别名）。
 *  卡号/卡密任一为空时不输出那个空字段（纯卡密商品 cardNo 常为空）。
 *  模板未放 {goods_detail} 时，useTips 非空则在卡密文案后追加【使用说明】。 */
export function formatCards(cards, { template = '', orderNo = '', gid = '', goods = '', quantity = 1, amount = 0, buyer = '', useTips = '', goodsDetail = '' } = {}) {
  const list = Array.isArray(cards) ? cards : []
  if (!list.length) return ''
  const tpl = String(template || '')
  const detail = String(goodsDetail || useTips || '').trim()
  const lines = list.map((c) => {
    const card = c.cardNo && c.cardPwd ? `${c.cardNo} / ${c.cardPwd}` : (c.cardNo || c.cardPwd || '')
    if (!tpl) return card
    const vars = {
      card, card_no: c.cardNo || '', card_pwd: c.cardPwd || '',
      order_no: orderNo, gid, goods, quantity, amount, buyer,
      goods_detail: detail, detail, goods_desc: detail,
    }
    const rendered = tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '')
    // 卡号为空时去掉「卡号：」空行；卡密为空同理。
    return rendered
      .split('\n')
      .filter((line) => !(/^\s*(卡号|卡密)[:：]\s*$/.test(line)))
      .join('\n')
  })
  const body = lines.filter((s) => String(s).trim()).join('\n')
  const tips = String(useTips || '').trim()
  if (!body) return body
  if (!tips || body.includes(tips)) return body
  return `${body}\n\n【使用说明】\n${tips}`
}
