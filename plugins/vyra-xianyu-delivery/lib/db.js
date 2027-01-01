// SQLite 存储。用 Node 24 内置的 node:sqlite，不引入 native 依赖。
// ponytail: 单进程假设。多实例同时跑会重复消费卡密；真要水平扩展再换服务端 DB。
import { DatabaseSync } from 'node:sqlite'
import { installSessionSchema, installSessionStore } from './db-session.js'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { normalizeGoodsType } from './goods-type.js'

/**
 * 「退出登录」用的哨兵账号：任何真实 unb 都不会等于它，所以按它查询必然 0 行。
 *
 * 这里刻意不复用空串 `''`——空串在库里是**历史迁移遗留的共享行**的 account_id，
 * 而旧 SQL 写的是 `account_id = ? OR account_id = ''`：传 '' 就等于通配符，
 * 退出后仍然把所有账号的订单/卡券/会话整片读出来（用户实测可见 4 条旧订单）。
 * 用哨兵把「退出态」和「共享行」两种语义彻底分开。
 */
export const NO_ACCOUNT = '\u0000logged-out'

/**
 * 是否已经绑定到某个真实账号。
 *
 * 空串在库里代表「历史迁移遗留的共享行」，同时又是「还没识别出账号」的默认值——
 * 两种语义重叠，旧 SQL 用 `account_id = ? OR account_id = ''` 把它当成通配符，
 * 于是退出登录后（account() 返回 ''）仍能读到所有账号的订单。这里把判断收成一个
 * 显式问题：**绑定上了吗？** 没绑定就不给数据。
 */
const bound = (accountId) => String(accountId ?? '').trim() !== ''

/**
 * 通用分页查询。表名和排序只走内部白名单（不接受外部输入），
 * 过滤条件通过参数绑定，避免拼接注入。
 * @returns {{ rows: any[], total: number, page: number, pageSize: number }}
 */
const PAGED_TABLES = new Set(['orders', 'deliveries', 'cards', 'items'])
function makePager(db) {
  return ({ table, orderBy, page = 1, pageSize = 20, filter = null, accountId = '' }) => {
    if (!PAGED_TABLES.has(table)) throw new Error(`不支持分页的表：${table}`)
    const size = Math.min(Math.max(Number(pageSize) || 20, 1), 200)
    const current = Math.max(Number(page) || 1, 1)
    const where = []
    const values = []
    if (filter) filter(where, values)
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${whereSql}`).get(...values)?.n || 0)
    // 页号越界时夹到最后一页，避免前端停在空白页。
    const maxPage = Math.max(Math.ceil(total / size), 1)
    const safePage = Math.min(current, maxPage)
    const rows = db.prepare(`SELECT * FROM ${table} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...values, size, (safePage - 1) * size)
    return { rows, total, page: safePage, pageSize: size, maxPage, accountId }
  }
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS cards (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id    TEXT NOT NULL DEFAULT '',
  item_id       TEXT NOT NULL DEFAULT '',
  spec_name     TEXT NOT NULL DEFAULT '',
  spec_value    TEXT NOT NULL DEFAULT '',
  name          TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'data',
  content       TEXT NOT NULL DEFAULT '',
  template      TEXT NOT NULL DEFAULT '',
  delay_seconds INTEGER NOT NULL DEFAULT 0,
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_cards_item ON cards(item_id, enabled);

CREATE TABLE IF NOT EXISTS orders (
  order_no      TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL DEFAULT '',
  item_id       TEXT NOT NULL DEFAULT '',
  spec_name     TEXT NOT NULL DEFAULT '',
  spec_value    TEXT NOT NULL DEFAULT '',
  buyer_id      TEXT NOT NULL DEFAULT '',
  quantity      INTEGER NOT NULL DEFAULT 1,
  amount        TEXT NOT NULL DEFAULT '',
  state         TEXT NOT NULL,
  fail_reason   TEXT,
  delivered     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_orders_state ON orders(state, updated_at);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS items (
  item_id    TEXT NOT NULL DEFAULT '',
  account_id TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  knowledge  TEXT NOT NULL DEFAULT '',
  skills     TEXT NOT NULL DEFAULT '',
  ai_enabled INTEGER NOT NULL DEFAULT 0,
  goods_type TEXT NOT NULL DEFAULT 'physical',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (item_id, account_id)
);

CREATE TABLE IF NOT EXISTS customer_services (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT NOT NULL,
  system_prompt    TEXT NOT NULL DEFAULT '',
  skills           TEXT NOT NULL DEFAULT '',
  model            TEXT NOT NULL DEFAULT '',
  auto_deliver     INTEGER NOT NULL DEFAULT 1,
  deliver_template TEXT NOT NULL DEFAULT '',
  tools            TEXT NOT NULL DEFAULT '',
  enabled          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS deliveries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no   TEXT NOT NULL,
  account_id TEXT NOT NULL DEFAULT '',
  card_id    INTEGER,
  seq        INTEGER NOT NULL DEFAULT 1,
  content    TEXT NOT NULL DEFAULT '',
  send_state TEXT NOT NULL,
  error      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_deliveries_order ON deliveries(order_no, id);

-- ---- 0.10：会话镜像、去重、待人工、分享台账、通知 ----

-- 会话消息镜像：面板回放、断线补扫、重启后仍能恢复上下文。
CREATE TABLE IF NOT EXISTS chat_messages (
  cid            TEXT NOT NULL,
  message_id     TEXT NOT NULL,
  account_id     TEXT NOT NULL DEFAULT '',
  send_user_id   TEXT NOT NULL DEFAULT '',
  send_user_name TEXT NOT NULL DEFAULT '',
  content_type   INTEGER NOT NULL DEFAULT 0,
  text           TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL DEFAULT 0,
  raw            TEXT NOT NULL DEFAULT '',
  stored_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (cid, message_id)
);
CREATE INDEX IF NOT EXISTS ix_chat_messages_time ON chat_messages(created_at);

-- 已处理事件：替代内存里的 handledMsg / handledOrders。
CREATE TABLE IF NOT EXISTS handled_events (
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL,
  cid        TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL DEFAULT '',
  handled_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (kind, ref)
);

-- 会话水位：轮询基线 + 该会话最近处理过的订单。
CREATE TABLE IF NOT EXISTS chat_state (
  cid             TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL DEFAULT '',
  last_ts         INTEGER NOT NULL DEFAULT 0,
  last_order_no   TEXT NOT NULL DEFAULT '',
  last_message_id TEXT NOT NULL DEFAULT '',
  updated_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 会话元信息（昵称、商品、未读、最后一条）。面板列表只读这张表，不再每次开 IM 连接。
CREATE TABLE IF NOT EXISTS chat_meta (
  cid          TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL DEFAULT '',
  peer_nick    TEXT NOT NULL DEFAULT '',
  peer_user_id TEXT NOT NULL DEFAULT '',
  item_id      TEXT NOT NULL DEFAULT '',
  item_title   TEXT NOT NULL DEFAULT '',
  session_type INTEGER NOT NULL DEFAULT 0,
  unread       INTEGER NOT NULL DEFAULT 0,
  ts           INTEGER NOT NULL DEFAULT 0,
  last_msg     TEXT NOT NULL DEFAULT '',
  updated_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_chat_meta_ts ON chat_meta(ts);

-- 订单详情缓存：点开订单时先读库秒开，平台的原始 components 结构存这里。
-- 聊天正文走 chat_messages，订单详情同理不该每次都去拉接口。
CREATE TABLE IF NOT EXISTS order_detail_cache (
  order_no   TEXT PRIMARY KEY,
  account_id TEXT NOT NULL DEFAULT '',
  payload    TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 待人工队列：生成失败、发送失败、补发、可疑发货。
CREATE TABLE IF NOT EXISTS pending_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL,
  order_no   TEXT NOT NULL DEFAULT '',
  item_id    TEXT NOT NULL DEFAULT '',
  cid        TEXT NOT NULL DEFAULT '',
  buyer_nick TEXT NOT NULL DEFAULT '',
  buyer_text TEXT NOT NULL DEFAULT '',
  detail     TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_pending_state ON pending_tasks(state, created_at);

-- 分享链接台账：每次生成的分享都留痕，可追溯、可校验。
CREATE TABLE IF NOT EXISTS share_ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id   TEXT NOT NULL DEFAULT '',
  provider     TEXT NOT NULL DEFAULT 'quark',
  item_id      TEXT NOT NULL DEFAULT '',
  spec_value   TEXT NOT NULL DEFAULT '',
  source_path  TEXT NOT NULL DEFAULT '',
  fid          TEXT NOT NULL DEFAULT '',
  share_url    TEXT NOT NULL DEFAULT '',
  passcode     TEXT NOT NULL DEFAULT '',
  url_type     INTEGER NOT NULL DEFAULT 2,
  expired_at   TEXT NOT NULL DEFAULT '',
  strategy     TEXT NOT NULL DEFAULT 'reuse',
  order_no     TEXT NOT NULL DEFAULT '',
  verified     INTEGER NOT NULL DEFAULT 0,
  verify_error TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_share_item ON share_ledger(item_id, provider);

-- 商品（+规格）到网盘路径的映射。
-- 唯一键带上 provider：同一个商品可以同时在夸克和百度各配一条路径，
-- 发货时由 Agent 按买家意愿选（默认夸克，买家问百度就给百度）。
CREATE TABLE IF NOT EXISTS card_sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  TEXT NOT NULL DEFAULT '',
  item_id     TEXT NOT NULL DEFAULT '',
  spec_value  TEXT NOT NULL DEFAULT '',
  provider    TEXT NOT NULL DEFAULT 'quark',
  path        TEXT NOT NULL DEFAULT '',
  fid         TEXT NOT NULL DEFAULT '',
  strategy    TEXT NOT NULL DEFAULT 'reuse',
  expire_days INTEGER NOT NULL DEFAULT 7,
  last_check  TEXT NOT NULL DEFAULT '',
  check_error TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (item_id, spec_value, provider, account_id)
);

-- 通知出口（dsh-im 的 bot + 目标）。
CREATE TABLE IF NOT EXISTS im_channels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id     TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  channel    TEXT NOT NULL DEFAULT '',
  label      TEXT NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  last_ok_at TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  UNIQUE (bot_id, target_id)
);

-- 通知日志：sent 之外的都要能在面板上看到。
CREATE TABLE IF NOT EXISTS notify_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'pending',
  error      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  sent_at    TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS item_drafts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id     TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL DEFAULT '',
  desc           TEXT NOT NULL DEFAULT '',
  images         TEXT NOT NULL DEFAULT '[]',
  price          TEXT NOT NULL DEFAULT '0',
  original_price TEXT NOT NULL DEFAULT '',
  delivery       TEXT NOT NULL DEFAULT '无需邮寄',
  post_price     TEXT NOT NULL DEFAULT '0',
  cat_id         TEXT NOT NULL DEFAULT '',
  cat_name       TEXT NOT NULL DEFAULT '',
  channel_cat_id TEXT NOT NULL DEFAULT '',
  tb_cat_id      TEXT NOT NULL DEFAULT '',
  unique_code    TEXT NOT NULL DEFAULT '',
  location_json  TEXT NOT NULL DEFAULT '{}',
  image_receipts TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL DEFAULT 'draft',
  item_id        TEXT NOT NULL DEFAULT '',
  error          TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_item_drafts_status ON item_drafts(status, updated_at);

-- 商品平台事实快照：和 order_detail_cache 同一个模式（点开先读库秒开）。
-- 只存归一化后的摘要，不存原始 raw 报文——那里面有卖家 ID、GPS，没必要留。
CREATE TABLE IF NOT EXISTS item_detail_cache (
  item_id    TEXT PRIMARY KEY,
  account_id TEXT NOT NULL DEFAULT '',
  payload    TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`


function splitBlocks(content) {
  return String(content ?? '')
    .split(/\r?\n\s*---\s*\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
}

// 老库升级：CREATE TABLE IF NOT EXISTS 不会补列，逐列 ALTER。
function ensureColumn(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all()
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
  }
}

/**
 * 0.4.1 之前 items 的主键只有 item_id。多账号后需要 (item_id, account_id)，
 * 而 SQLite 不能改主键：升级时重建表并保留旧数据（account_id 记为空，即共享）。
 */
function migrateItems(db) {
  const cols = db.prepare('PRAGMA table_info(items)').all()
  if (!cols.length) return
  const pk = cols.filter((c) => c.pk > 0).map((c) => c.name)
  if (pk.length > 1) return
  const hasAccount = cols.some((c) => c.name === 'account_id')
  db.exec('ALTER TABLE items RENAME TO items_legacy')
  db.exec(`
    CREATE TABLE items (
      item_id    TEXT NOT NULL DEFAULT '',
      account_id TEXT NOT NULL DEFAULT '',
      title      TEXT NOT NULL DEFAULT '',
      knowledge  TEXT NOT NULL DEFAULT '',
      skills     TEXT NOT NULL DEFAULT '',
      ai_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (item_id, account_id)
    )`)
  db.exec(
    `INSERT INTO items (item_id, account_id, title, knowledge, skills, updated_at)
     SELECT item_id, ${hasAccount ? "IFNULL(account_id, '')" : "''"}, title, knowledge, skills, updated_at
     FROM items_legacy`,
  )
  db.exec('DROP TABLE items_legacy')
}

/**
 * 把旧版「商品自带 skills」迁移成一个默认客服「内置客服」，并把商品指过去。
 * 迁移只做一次：已经有 service 的商品不再处理。
 */
function migrateServices(db) {
  const legacy = db
    .prepare("SELECT item_id, account_id, skills, ai_enabled FROM items WHERE service_id = 0 AND skills <> ''")
    .all()
  if (!legacy.length) return

  const skills = new Set()
  let aiOn = false
  for (const row of legacy) {
    for (const name of String(row.skills || '').split(/[,，\s]+/)) {
      if (name) skills.add(name.trim())
    }
    if (row.ai_enabled === 1) aiOn = true
  }

  const existing = db.prepare('SELECT id FROM customer_services WHERE name = ?').get('内置客服')
  let serviceId = existing && existing.id
  if (!serviceId) {
    const info = db
      .prepare(
        `INSERT INTO customer_services (name, system_prompt, skills, model, auto_deliver, deliver_template, enabled)
         VALUES (?, '', ?, '', 1, '', ?)`,
      )
      .run('内置客服', [...skills].join(', '), aiOn ? 1 : 0)
    serviceId = info.lastInsertRowid
  }
  db.prepare('UPDATE items SET service_id = ? WHERE service_id = 0 AND skills <> \'\'').run(serviceId)
}

/**
 * 0.x 里 card_sources 的唯一键是 (item_id, spec_value, account_id)。
 * 支持双网盘后改成 (item_id, spec_value, provider, account_id)，但
 * `CREATE TABLE IF NOT EXISTS` 对已存在的表不会改结构——老库仍是旧约束，
 * 而 upsert 用的是新的 ON CONFLICT，SQLite 会直接报
 * "ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint"，
 * 整个 createStore 失败、插件起不来（现场就是这么炸的）。
 *
 * 所以这里检测实际约束：不含 provider 就重建表并原样保留数据。
 */
function migrateCardSources(db) {
  const cols = db.prepare('PRAGMA table_info(card_sources)').all()
  if (!cols.length) return // 表还没建，交给 SCHEMA
  const ddl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='card_sources'").get()
  const sql = String(ddl?.sql || '')
  // 唯一键里已经带 provider 就不用动
  if (/UNIQUE\s*\(\s*item_id\s*,\s*spec_value\s*,\s*provider/i.test(sql)) return

  db.exec('BEGIN')
  try {
    db.exec('ALTER TABLE card_sources RENAME TO card_sources_old')
    db.exec(`CREATE TABLE card_sources (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id  TEXT NOT NULL DEFAULT '',
      item_id     TEXT NOT NULL DEFAULT '',
      spec_value  TEXT NOT NULL DEFAULT '',
      provider    TEXT NOT NULL DEFAULT 'quark',
      path        TEXT NOT NULL DEFAULT '',
      fid         TEXT NOT NULL DEFAULT '',
      strategy    TEXT NOT NULL DEFAULT 'reuse',
      expire_days INTEGER NOT NULL DEFAULT 7,
      last_check  TEXT NOT NULL DEFAULT '',
      check_error TEXT NOT NULL DEFAULT '',
      updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (item_id, spec_value, provider, account_id)
    )`)
    // 老数据原样搬过来；provider 老库已有这列，缺列时兜底为 quark。
    const oldCols = db.prepare('PRAGMA table_info(card_sources_old)').all().map((c) => c.name)
    const providerExpr = oldCols.includes('provider') ? "COALESCE(NULLIF(provider,''), 'quark')" : "'quark'"
    db.exec(`INSERT INTO card_sources
      (account_id, item_id, spec_value, provider, path, fid, strategy, expire_days, last_check, check_error, updated_at)
      SELECT account_id, item_id, spec_value, ${providerExpr}, path, fid, strategy, expire_days,
             COALESCE(last_check,''), COALESCE(check_error,''), COALESCE(updated_at, datetime('now','localtime'))
      FROM card_sources_old`)
    db.exec('DROP TABLE card_sources_old')
    db.exec('COMMIT')
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* ignore */ }
    throw err
  }
}

export function createStore(file, { voucherFile } = {}) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA)
  // 必须在建 prepared statement 之前跑：老库的唯一键不含 provider 时，
  // 下面的 upsertSource 会因 ON CONFLICT 不匹配而直接抛错，整个插件起不来。
  migrateCardSources(db)
  ensureColumn(db, 'cards', 'spec_name', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'cards', 'spec_value', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'cards', 'template', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'orders', 'spec_name', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'orders', 'spec_value', "TEXT NOT NULL DEFAULT ''")
  // 平台侧字段：把平台订单也落库后，两张视图才对得上。
  // 以前平台订单只在内存合并展示（remoteOrders 现拉现用），库里永远只有
  // 「插件处理过的」那几条。
  ensureColumn(db, 'orders', 'status', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'orders', 'buyer_nick', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'orders', 'source', "TEXT NOT NULL DEFAULT 'local'")
  ensureColumn(db, 'deliveries', 'account_id', "TEXT NOT NULL DEFAULT ''")
  // 卡券模式：pool = 每条用一次；reuse = 一条链接反复发（网盘分享）；
  // generate = 每单调用网盘技能生成新链接。
  ensureColumn(db, 'cards', 'mode', "TEXT NOT NULL DEFAULT 'pool'")
  // 必须放在 SCHEMA 之后、prepare 之前：旧表主键不对会让 upsertItem 的
  // ON CONFLICT 在 prepare 时抛错，整个插件加载失败。
  migrateItems(db)
  // 先重建 items（补 account_id），再做客服迁移，否则旧表没有这两列。
  ensureColumn(db, 'items', 'ai_enabled', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(db, 'items', 'service_id', 'INTEGER NOT NULL DEFAULT 0')
  // 实物 / 虚拟。旧库只有「卡券/网盘配置」没有类型字段：有卡券或网盘来源的
  // 商品自动认定为虚拟商品，其余一律按实物处理。
  ensureColumn(db, 'items', 'goods_type', "TEXT NOT NULL DEFAULT 'physical'")
  db.exec(`UPDATE items SET goods_type = 'virtual'
    WHERE goods_type = 'physical' AND (
      EXISTS (SELECT 1 FROM cards c WHERE c.item_id = items.item_id AND c.account_id IN (items.account_id, ''))
      OR EXISTS (SELECT 1 FROM card_sources s WHERE s.item_id = items.item_id AND s.account_id IN (items.account_id, ''))
    )`)
  ensureColumn(db, 'pending_tasks', 'cid', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'pending_tasks', 'buyer_text', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'customer_services', 'tools', "TEXT NOT NULL DEFAULT ''")
  migrateServices(db)

  // ---- 0.10 迁移：只加列，不动已有数据 ----
  ensureColumn(db, 'cards', 'source_id', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(db, 'cards', 'strategy', "TEXT NOT NULL DEFAULT 'reuse'")
  ensureColumn(db, 'cards', 'expire_days', 'INTEGER NOT NULL DEFAULT 7')
  ensureColumn(db, 'items', 'netdisk_path', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'items', 'netdisk_provider', "TEXT NOT NULL DEFAULT ''")

  // 旧库的时间列是 datetime('now')（UTC），比本地少 8 小时。只迁移一次；
  // 中国无夏令时，固定 +8 是安全的。
  // 议价底线：0 = 未设，价格闸门放行。
  ensureColumn(db, 'items', 'min_price', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(db, 'items', 'max_discount', 'INTEGER NOT NULL DEFAULT 0')
  // 乐观锁：面板改着、Agent 同时在改时，靠它让后写的一方失败而不是静默覆盖。
  ensureColumn(db, 'items', 'version', 'INTEGER NOT NULL DEFAULT 1')
  // 系统会话（评价消息 / 热门活动）：要在面板上看得见，但标出来「不用回」。
  ensureColumn(db, 'chat_meta', 'system', 'INTEGER NOT NULL DEFAULT 0')

  // ---- 商品发布：item_drafts 补列 ----
  // 建表时那 17 列一直没人读写；这里把「编辑必须回传快照」需要的几块补齐。
  // post_fee/addr/rights 三列不是可选优化：没有它们，编辑一次就会冲掉卖家
  // 在 App 里配的运费模板、精确坐标、服务承诺。
  ensureColumn(db, 'item_drafts', 'leaf_id', "TEXT NOT NULL DEFAULT ''")
  // 发布前就登记好的网盘发货路径。itemId 要等平台返回才有，而路径是提前准备好的，
  // 所以草稿先存着，发布成功后由调用方转写进 card_sources。
  ensureColumn(db, 'item_drafts', 'card_source_path', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'item_drafts', 'attributes_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'item_drafts', 'quantity', 'INTEGER NOT NULL DEFAULT 1')
  ensureColumn(db, 'item_drafts', 'post_fee_json', "TEXT NOT NULL DEFAULT '{}'")
  ensureColumn(db, 'item_drafts', 'addr_json', "TEXT NOT NULL DEFAULT '{}'")
  ensureColumn(db, 'item_drafts', 'rights_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'item_drafts', 'spec_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'item_drafts', 'cat_confidence', 'REAL')
  ensureColumn(db, 'item_drafts', 'redirect_url', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'item_drafts', 'attempts', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(db, 'item_drafts', 'last_attempt_at', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'item_drafts', 'submitted_at', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(db, 'item_drafts', 'draft_key', "TEXT NOT NULL DEFAULT ''")

  // chat_control（接管窗口/议价轮次）与 reply_log（回复审计）由独立模块建表。
  installSessionSchema(db)

  const tzDone = db.prepare("SELECT value FROM settings WHERE key = 'migration.local_time'").get()
  if (!tzDone) {
    db.exec("UPDATE orders SET created_at = datetime(created_at, '+8 hours'), updated_at = datetime(updated_at, '+8 hours')")
    db.exec("UPDATE deliveries SET created_at = datetime(created_at, '+8 hours')")
    db.exec("UPDATE items SET updated_at = datetime(updated_at, '+8 hours')")
    db.exec("INSERT INTO settings (key, value) VALUES ('migration.local_time', '1')")
  }

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  // 分页器（表名走白名单，条件全部参数绑定）
  const pageQuery = makePager(db)

  const q = {
    order: db.prepare('SELECT * FROM orders WHERE order_no = ?'),
    claimPlatform: db.prepare(`
      UPDATE orders SET state = 'processing', source = 'local',
        item_id = ?, buyer_id = ?, spec_name = ?, spec_value = ?, quantity = ?, amount = ?,
        updated_at = datetime('now','localtime')
      WHERE order_no = ? AND account_id = ? AND source = 'platform'
        AND state = 'pending' AND delivered = 0 AND (item_id = '' OR item_id = ?)`),
    resetOrder: db.prepare(
      `UPDATE orders SET state = 'processing', fail_reason = NULL, updated_at = datetime('now','localtime')
       WHERE order_no = ?`,
    ),
    insertOrder: db.prepare(
      `INSERT INTO orders (order_no, account_id, item_id, spec_name, spec_value, buyer_id, quantity, amount, state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing')`,
    ),
    updateOrder: db.prepare(
      `UPDATE orders SET state = ?, fail_reason = ?, delivered = ?, updated_at = datetime('now','localtime')
       WHERE order_no = ?`,
    ),
    pendingConfirm: db.prepare(
      `SELECT * FROM orders WHERE state = 'confirm_failed'
       AND (account_id = ? OR account_id = '') ORDER BY updated_at LIMIT 20`,
    ),
    recentOrders: db.prepare(
      `SELECT * FROM orders WHERE (account_id = ? OR account_id = '')
       ORDER BY updated_at DESC LIMIT ?`,
    ),
    insertDelivery: db.prepare(
      `INSERT INTO deliveries (order_no, account_id, card_id, seq, content, send_state, error)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    recentDeliveries: db.prepare(
      `SELECT d.*, o.buyer_id, o.item_id AS delivery_item_id, o.quantity, o.amount,
              o.created_at AS order_time, i.title AS item_title
       FROM deliveries d
       LEFT JOIN orders o ON d.order_no = o.order_no AND (o.account_id = d.account_id OR o.account_id = '')
       LEFT JOIN items i ON o.item_id = i.item_id AND (i.account_id = o.account_id OR i.account_id = '')
       WHERE (d.account_id = ? OR d.account_id = '')
       ORDER BY d.id DESC LIMIT ?`,
    ),
    matchCard: db.prepare(
      `SELECT * FROM cards WHERE enabled = 1 AND item_id = ?
       AND (account_id = ? OR account_id = '')
       AND ((spec_name = ? AND spec_value = ?) OR (spec_name = '' AND spec_value = ''))
       ORDER BY CASE WHEN spec_name = '' THEN 1 ELSE 0 END, account_id DESC, id`,
    ),
    // 任意一张「带规格」的启用卡券：用来判断这个商品的卡券是不是按规格配的。
    // 按规格配了就绝不允许拿别的规格顶上，宁可不发。
    specCardsOf: db.prepare(
      `SELECT 1 AS hit FROM cards WHERE enabled = 1 AND item_id = ?
       AND (account_id = ? OR account_id = '')
       AND spec_name <> '' AND spec_value <> '' LIMIT 1`,
    ),
    cardById: db.prepare('SELECT * FROM cards WHERE id = ?'),
    usedForCard: db.prepare(
      "SELECT COUNT(*) AS n FROM deliveries WHERE card_id = ? AND send_state = 'success'",
    ),
    allEnabledCards: db.prepare(
      `SELECT * FROM cards WHERE enabled = 1 AND item_id = ?
       AND (account_id = ? OR account_id = '') ORDER BY id`,
    ),
    updateCard: db.prepare(
      `UPDATE cards SET name = ?, type = ?, content = ?, template = ?, spec_name = ?, spec_value = ?,
         enabled = ?, mode = ?, source_id = ?, strategy = ?, expire_days = ? WHERE id = ?`,
    ),
    deleteCard: db.prepare('DELETE FROM cards WHERE id = ?'),
    updateCardContent: db.prepare(
      'UPDATE cards SET content = ? WHERE id = ? AND content = ?',
    ),
    insertCard: db.prepare(
      `INSERT INTO cards (account_id, item_id, spec_name, spec_value, name, type, content, template,
         delay_seconds, mode, source_id, strategy, expire_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    listCards: db.prepare(
      `SELECT c.id, c.account_id, c.item_id, c.spec_name, c.spec_value, c.name, c.type, c.enabled,
              c.delay_seconds, c.content, c.template, c.mode, c.source_id, c.strategy, c.expire_days,
              s.path AS source_path, s.provider AS source_provider
       FROM cards c
       LEFT JOIN card_sources s ON s.id = c.source_id
       WHERE (c.account_id = ? OR c.account_id = '') ORDER BY c.id`,
    ),
    // 平台同步的订单、聊天和商品详情缓存均不代表本插件接管该商品。
    managesItem: db.prepare(`
      SELECT 1 FROM items WHERE item_id = ? AND account_id IN (?, '')
      UNION ALL SELECT 1 FROM cards WHERE item_id = ? AND account_id IN (?, '')
      UNION ALL SELECT 1 FROM item_drafts WHERE item_id = ? AND account_id = ? AND status = 'submitted'
      LIMIT 1`),
    getItem: db.prepare(
      `SELECT * FROM items WHERE item_id = ? AND (account_id = ? OR account_id = '')
       ORDER BY account_id DESC LIMIT 1`,
    ),
    // 只按精确账号取：乐观锁 CAS 不能跨共享行命中。
    getItemExact: db.prepare(
      `SELECT * FROM items WHERE item_id = ? AND (account_id = ? OR account_id = ?)
       ORDER BY CASE WHEN account_id = ? THEN 0 ELSE 1 END LIMIT 1`,
    ),
    lastItemForBuyer: db.prepare(
      `SELECT item_id FROM orders WHERE buyer_id = ? AND (account_id = ? OR account_id = '')
       ORDER BY updated_at DESC LIMIT 1`,
    ),
    upsertItem: db.prepare(
      `INSERT INTO items (item_id, account_id, title, knowledge, skills, ai_enabled, goods_type, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
       ON CONFLICT(item_id, account_id) DO UPDATE SET
         title = excluded.title, knowledge = excluded.knowledge,
         skills = excluded.skills, ai_enabled = excluded.ai_enabled,
         goods_type = excluded.goods_type,
         updated_at = datetime('now','localtime')`,
    ),
    listItems: db.prepare(
      `SELECT * FROM items WHERE (account_id = ? OR account_id = '')
       ORDER BY updated_at DESC`,
    ),
    listServices: db.prepare('SELECT * FROM customer_services ORDER BY id'),
    getService: db.prepare('SELECT * FROM customer_services WHERE id = ?'),
    insertService: db.prepare(
      `INSERT INTO customer_services (name, system_prompt, skills, model, auto_deliver, deliver_template, tools, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    updateService: db.prepare(
      `UPDATE customer_services SET name = ?, system_prompt = ?, skills = ?, model = ?,
         auto_deliver = ?, deliver_template = ?, tools = ?, enabled = ?, updated_at = datetime('now','localtime')
       WHERE id = ?`,
    ),
    deleteService: db.prepare('DELETE FROM customer_services WHERE id = ?'),
    clearServiceItems: db.prepare('UPDATE items SET service_id = 0 WHERE service_id = ?'),
    itemsOfService: db.prepare('SELECT item_id, account_id, title, service_id FROM items WHERE service_id = ?'),
    setItemService: db.prepare(
      `UPDATE items SET service_id = ? WHERE item_id = ? AND (account_id = ? OR account_id = '')`,
    ),
    ensureItem: db.prepare(
      `INSERT OR IGNORE INTO items (item_id, account_id, title) VALUES (?, ?, ?)`,
    ),
    markItemVirtual: db.prepare(
      `UPDATE items SET goods_type = 'virtual',
         title = CASE WHEN ? <> '' THEN ? ELSE title END,
         updated_at = datetime('now','localtime') WHERE item_id = ? AND account_id = ?`,
    ),
    getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
    setSetting: db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ),
    countCards: db.prepare(
      `SELECT COUNT(*) AS n FROM cards WHERE enabled = 1 AND content <> ''
       AND (account_id = ? OR account_id = '')`,
    ),

    // ---- 0.10 ----
    upsertMessage: db.prepare(
      `INSERT INTO chat_messages (cid, message_id, account_id, send_user_id, send_user_name,
         content_type, text, created_at, raw)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cid, message_id) DO UPDATE SET
         text = excluded.text, raw = excluded.raw, content_type = excluded.content_type`,
    ),
    messages: db.prepare(
      'SELECT * FROM chat_messages WHERE cid = ? ORDER BY created_at DESC, message_id DESC LIMIT ?',
    ),
    // 面板要「最近的 n 条」并按时间正序展示：直接 ASC LIMIT 取的是最旧的 n 条，
    // 长会话会只显示开头、末尾新消息全丢。先取最新 n 条再正序。
    messagesAsc: db.prepare(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE cid = ?
         ORDER BY created_at DESC, message_id DESC LIMIT ?
       ) ORDER BY created_at ASC, message_id ASC`,
    ),
    hasMessage: db.prepare('SELECT 1 AS hit FROM chat_messages WHERE cid = ? AND message_id = ?'),
    pruneMessages: db.prepare('DELETE FROM chat_messages WHERE created_at < ?'),

    handled: db.prepare('SELECT 1 AS hit FROM handled_events WHERE kind = ? AND ref = ?'),
    markHandledStmt: db.prepare(
      `INSERT INTO handled_events (kind, ref, cid, action) VALUES (?, ?, ?, ?)
       ON CONFLICT(kind, ref) DO UPDATE SET action = excluded.action`,
    ),
    pruneHandled: db.prepare("DELETE FROM handled_events WHERE handled_at < datetime('now','localtime',?)"),
    // 「标了已处理、却从没回过」的幽灵标记：那条买家消息之后再没有一条自己发的消息。
    // 只认 buy 方消息（send_user_id <> self），自己的消息被标记不算漏回。
    ghostHandled: db.prepare(
      `SELECT h.kind, h.ref, h.cid, h.handled_at, m.text, m.created_at
       FROM handled_events h
       JOIN chat_messages m ON m.message_id = h.ref AND m.cid = h.cid
       WHERE h.kind = 'message'
         AND m.send_user_id IS NOT NULL AND m.send_user_id <> ''
         AND m.send_user_id <> ?
         AND NOT EXISTS (
           SELECT 1 FROM chat_messages r
           WHERE r.cid = h.cid AND r.created_at > m.created_at AND r.send_user_id = ?
         )
       ORDER BY m.created_at DESC LIMIT ?`,
    ),
    unmarkHandled: db.prepare('DELETE FROM handled_events WHERE kind = ? AND ref = ?'),

    chatState: db.prepare('SELECT * FROM chat_state WHERE cid = ?'),
    upsertChatMeta: db.prepare(
      `INSERT INTO chat_meta (cid, account_id, peer_nick, peer_user_id, item_id, item_title,
         session_type, system, unread, ts, last_msg)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cid) DO UPDATE SET
         peer_nick = excluded.peer_nick, peer_user_id = excluded.peer_user_id,
         item_id = excluded.item_id, item_title = excluded.item_title,
         session_type = excluded.session_type, system = excluded.system, unread = excluded.unread,
         ts = excluded.ts, last_msg = excluded.last_msg,
         updated_at = datetime('now','localtime')`,
    ),
    listChatMeta: db.prepare(
      'SELECT * FROM chat_meta WHERE (account_id = ? OR account_id = \'\') ORDER BY ts DESC LIMIT ?',
    ),
    upsertChatState: db.prepare(
      `INSERT INTO chat_state (cid, account_id, last_ts, last_order_no, last_message_id)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(cid) DO UPDATE SET
         last_ts = MAX(chat_state.last_ts, excluded.last_ts),
         last_order_no = CASE WHEN excluded.last_order_no <> '' THEN excluded.last_order_no ELSE chat_state.last_order_no END,
         last_message_id = CASE WHEN excluded.last_message_id <> '' THEN excluded.last_message_id ELSE chat_state.last_message_id END,
         updated_at = datetime('now','localtime')`,
    ),

    insertPending: db.prepare(
      `INSERT INTO pending_tasks (account_id, kind, order_no, item_id, cid, buyer_nick, buyer_text, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    listPending: db.prepare('SELECT * FROM pending_tasks WHERE state = ? ORDER BY id DESC LIMIT ?'),
    listHandoffs: db.prepare(
      `SELECT * FROM pending_tasks
       WHERE state = 'open' AND kind = 'ask_owner' AND (account_id = ? OR account_id = '')
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
    ),
    countHandoffs: db.prepare(
      `SELECT COUNT(*) AS n FROM pending_tasks
       WHERE state = 'open' AND kind = 'ask_owner' AND (account_id = ? OR account_id = '')`,
    ),
    resolvePending: db.prepare(
      "UPDATE pending_tasks SET state = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    ),
    openPendingForOrder: db.prepare(
      "SELECT id FROM pending_tasks WHERE order_no = ? AND state = 'open' LIMIT 1",
    ),
    openHandoffForCid: db.prepare(
      `SELECT id FROM pending_tasks
       WHERE state = 'open' AND kind = 'ask_owner' AND cid = ? AND (account_id = ? OR account_id = '')
       ORDER BY id DESC LIMIT 1`,
    ),
    updateHandoff: db.prepare(
      `UPDATE pending_tasks SET item_id = ?, buyer_nick = ?, buyer_text = ?, detail = ?,
         updated_at = datetime('now','localtime') WHERE id = ?`,
    ),

    insertShare: db.prepare(
      `INSERT INTO share_ledger (account_id, provider, item_id, spec_value, source_path, fid,
         share_url, passcode, url_type, expired_at, strategy, order_no, verified, verify_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    lastShare: db.prepare(
      `SELECT * FROM share_ledger WHERE item_id = ? AND provider = ? AND verified = 1
       ORDER BY id DESC`,
    ),
    lastShareForSpec: db.prepare(
      `SELECT * FROM share_ledger WHERE item_id = ? AND provider = ? AND spec_value = ?
       ORDER BY id DESC`,
    ),

    insertChannel: db.prepare(
      `INSERT INTO im_channels (bot_id, target_id, channel, label) VALUES (?, ?, ?, ?)
       ON CONFLICT(bot_id, target_id) DO UPDATE SET channel = excluded.channel, label = excluded.label`,
    ),
    listChannels: db.prepare('SELECT * FROM im_channels ORDER BY id'),
    toggleChannel: db.prepare('UPDATE im_channels SET enabled = ? WHERE id = ?'),
    channelOk: db.prepare("UPDATE im_channels SET last_ok_at = datetime('now','localtime'), last_error = '' WHERE id = ?"),
    channelFail: db.prepare("UPDATE im_channels SET last_error = ? WHERE id = ?"),

    insertNotify: db.prepare(
      'INSERT INTO notify_events (kind, ref, text, state, error) VALUES (?, ?, ?, ?, ?)',
    ),
    recentNotify: db.prepare('SELECT * FROM notify_events ORDER BY id DESC LIMIT ?'),
    unsentNotify: db.prepare("SELECT COUNT(*) AS n FROM notify_events WHERE state <> 'sent'"),
    lastSentOfKind: db.prepare(
      `SELECT sent_at FROM notify_events WHERE kind = ? AND state = 'sent' ORDER BY id DESC LIMIT 1`,
    ),
    pruneNotify: db.prepare("DELETE FROM notify_events WHERE created_at < datetime('now','localtime',?)"),

    getSource: db.prepare(
      `SELECT * FROM card_sources WHERE item_id = ? AND spec_value = ? AND provider = ?
         AND (account_id = ? OR account_id = '')
       ORDER BY account_id DESC LIMIT 1`,
    ),
    // 同一 (商品,规格) 下的所有网盘来源：夸克、百度各一条时都会返回。
    listSourcesForItem: db.prepare(
      `SELECT * FROM card_sources WHERE item_id = ? AND (account_id = ? OR account_id = '')
       ORDER BY CASE WHEN spec_value = ? THEN 0 ELSE 1 END, provider, id`,
    ),
    upsertSource: db.prepare(
      `INSERT INTO card_sources (account_id, item_id, spec_value, provider, path, fid, strategy, expire_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(item_id, spec_value, provider, account_id) DO UPDATE SET
         path = excluded.path, fid = excluded.fid,
         strategy = excluded.strategy, expire_days = excluded.expire_days,
         updated_at = datetime('now','localtime')`,
    ),
    listSources: db.prepare(
      `SELECT * FROM card_sources WHERE (account_id = ? OR account_id = '') ORDER BY item_id, spec_value`,
    ),
    setSourceCheck: db.prepare(
      `UPDATE card_sources SET last_check = datetime('now','localtime'), check_error = ?, fid = ?
       WHERE id = ?`,
    ),
  }

  const store = {
    db,

    getOrder: (orderNo) => q.order.get(orderNo) ?? null,

    // 返回 { created, order }。同一订单号只会有一列，并发/重复触发都靠主键兜住。
    /**
     * 把平台订单落库（幂等）。
     *
     * 为什么需要它：以前平台订单只在前端内存里合并展示，每次进页面现拉、
     * 用完即弃，库里永远只有「插件处理过的」那几条，于是订单页看着像丢数据。
     *
     * 冲突策略很关键——平台只该补「平台侧字段」，绝不能覆盖插件的发货状态：
     *   status / buyer_nick / quantity / amount / spec / item_id  ← 平台说了算
     *   state / fail_reason / delivered / source                 ← 插件说了算，不覆盖
     * 新插入的行 source='platform'，state='pending'（还没处理过）。
     */
    upsertPlatformOrder(o, accountId = '') {
      const orderNo = String(o.order_no || '').trim()
      if (!orderNo) return false
      const acc = String(accountId || '')
      if (!bound(acc)) return false
      // 平台同步来的订单，state 必须按平台状态推导，不能一律 pending。
      //
      // 现场：15 条平台订单（3 交易关闭 / 4 已发货 / 8 交易成功）全被写成
      // state=pending，界面显示「pending」——但它们都不需要插件再发货了。
      // pending 只该表示「平台确认已付款、等插件发货」。
      const status = String(o.status || '')
      const initialState = /交易关闭|已关闭|已取消|退款/.test(status) ? 'closed'
        : /已发货|交易成功|已完成|已收货/.test(status) ? 'done'
          : 'pending'
      db.prepare(`
        INSERT INTO orders (order_no, account_id, item_id, spec_name, spec_value,
                            buyer_id, buyer_nick, quantity, amount, state, status, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'platform')
        ON CONFLICT(order_no) DO UPDATE SET
          item_id    = CASE WHEN excluded.item_id    != '' THEN excluded.item_id    ELSE orders.item_id    END,
          spec_name  = CASE WHEN excluded.spec_name  != '' THEN excluded.spec_name  ELSE orders.spec_name  END,
          spec_value = CASE WHEN excluded.spec_value != '' THEN excluded.spec_value ELSE orders.spec_value END,
          buyer_id   = CASE WHEN excluded.buyer_id   != '' THEN excluded.buyer_id   ELSE orders.buyer_id   END,
          buyer_nick = CASE WHEN excluded.buyer_nick != '' THEN excluded.buyer_nick ELSE orders.buyer_nick END,
          quantity   = CASE WHEN excluded.quantity   > 0  THEN excluded.quantity   ELSE orders.quantity   END,
          amount     = CASE WHEN excluded.amount     != '' THEN excluded.amount     ELSE orders.amount     END,
          status     = CASE WHEN excluded.status     != '' THEN excluded.status     ELSE orders.status     END,
          -- state 只允许从「还没有结论」推进到有结论，绝不能把插件已完成的退回。
          -- 否则已完成订单会被平台状态覆盖成 closed/done，丢掉发货历史。
          state      = CASE
                         WHEN orders.state IN ('completed', 'blocked', 'send_failed', 'processing', 'confirm_failed') THEN orders.state
                         WHEN orders.source = 'platform' THEN excluded.state
                         ELSE orders.state
                       END
      `).run(
        orderNo, acc,
        String(o.item_id || ''), String(o.spec_name || ''), String(o.spec_value || ''),
        String(o.buyer_id || ''), String(o.buyer_nick || ''),
        Number(o.quantity) || 1, String(o.amount || ''),
        initialState, status,
      )
      return true
    },

    beginOrder(meta) {
      const existing = q.order.get(meta.order_no)
      if (existing) {
        // 面板同步只镜像平台数据，不能抢先占用自动发货的处理权。
        if (existing.source === 'platform' && existing.state === 'pending') {
          const { changes } = q.claimPlatform.run(meta.item_id, meta.buyer_id || '', meta.spec_name || '',
            meta.spec_value || '', meta.quantity ?? 1, meta.amount ?? '', meta.order_no, meta.account_id, meta.item_id)
          return { created: changes === 1, order: q.order.get(meta.order_no) }
        }
        // 什么都没发出去（无卡券/卡密耗尽/生成失败）的订单，补好卡券后允许重试。
        // 旧版本把卡密耗尽记成了 send_failed，这里一并兼容：只要 delivered = 0 就安全。
        // 关键：delivered > 0 的订单永远不许重试——否则 retryPending 把已发货订单写成
        // blocked+delivered:0 之后，这里会把它当新单，同一张卡券再发给已经收到的买家。
        //
        // 白名单放宽到「所有没发出去的原因」：以前只认 no_card|card_exhausted|generate_，
        // 于是 path_required、invalid_content、service_auto_deliver_off、sensitive、
        // zero_amount、refund 这些同样 delivered=0 的拦截，会在补好配置后永久卡在 blocked，
        // 轮询每轮都因为 created=false 静默跳过（现场：补好网盘路径后订单再也不发货）。
        const alreadyShipped = Number(existing.delivered) > 0
        const retryable = /^(no_card|card_exhausted|ambiguous_card|generate_|invalid_content|verify_|path_|auth_|send_|service_auto_deliver_off|sensitive|zero_amount|refund)/.test(existing.fail_reason || '')
        const nothingSent = existing.state === 'blocked'
          || existing.state === 'send_failed'
          || (existing.state === 'processing' && !existing.delivered)
        if (retryable && nothingSent && !alreadyShipped) {
          q.resetOrder.run(meta.order_no)
          return { created: true, order: q.order.get(meta.order_no) }
        }
        return { created: false, order: existing }
      }
      q.insertOrder.run(
        meta.order_no,
        meta.account_id ?? '',
        meta.item_id ?? '',
        meta.spec_name ?? '',
        meta.spec_value ?? '',
        meta.buyer_id ?? '',
        meta.quantity ?? 1,
        meta.amount ?? '',
      )
      return { created: true, order: q.order.get(meta.order_no) }
    },

    finishOrder(orderNo, state, { failReason = null, delivered = 0 } = {}) {
      q.updateOrder.run(state, failReason, delivered, orderNo)
    },

    /**
     * 这一单还能不能「重新生成 / 重试」。
     *
     * 判据只有一条：**一份都没发出去**。已经 delivered > 0 的订单再走重试，
     * 买家就会收到第二份卡券——重试按钮、待人工补发、beginOrder 都应先问这一句。
     */
    canRetryOrder(orderNo) {
      const row = q.order.get(String(orderNo))
      if (!row) return true
      return Number(row.delivered || 0) === 0
    },

    pendingConfirm: (accountId = '') => (bound(accountId) ? q.pendingConfirm.all(String(accountId)) : []),
    // 账号为空 = 退出登录态：一律返回空，绝不回退成「看全部」。
    // 旧注释说「空时不要返回空表，否则登录态刷新前订单会整片消失」——那正是通配符的来源，
    // 代价是退出后能看到别人的全部订单。现在由 loginState 区分三态，刷新前短暂为空是可接受的。
    recentOrders: (limit = 50, accountId = '') => (bound(accountId)
      ? q.recentOrders.all(String(accountId), limit)
      : []),

    // ---- 分页：只给面板用，返回 { rows, total, page, pageSize } ----
    pageOrders: (page = 1, pageSize = 20, accountId = '') => pageQuery({
      table: 'orders',
      orderBy: 'updated_at DESC',
      page,
      pageSize,
      accountId,
      filter: (ident, values) => {
        ident.push('(account_id = ?)')
        values.push(String(accountId))
      },
    }),
    pageDeliveries(page = 1, pageSize = 20, accountId = '') {
      // 和 recentDeliveries 保持同一个联查口径：订单补买家/金额，商品补标题。
      // 以前这里走 pageQuery 的 SELECT *，翻页后买家/商品/金额整列都是空的。
      const acc = String(accountId || '')
      const size = Math.min(Math.max(Number(pageSize) || 20, 1), 200)
      const where = "(d.account_id = ? OR d.account_id = '')"
      const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM deliveries d WHERE ${where}`).get(acc)?.n || 0)
      const maxPage = Math.max(Math.ceil(total / size), 1)
      const safePage = Math.min(Math.max(Number(page) || 1, 1), maxPage)
      const rows = db.prepare(`
        SELECT d.*, o.buyer_id, o.item_id AS delivery_item_id, o.quantity, o.amount,
               o.created_at AS order_time, i.title AS item_title
        FROM deliveries d
        LEFT JOIN orders o ON d.order_no = o.order_no AND (o.account_id = d.account_id OR o.account_id = '')
        LEFT JOIN items i ON o.item_id = i.item_id AND (i.account_id = o.account_id OR i.account_id = '')
        WHERE ${where}
        ORDER BY d.created_at DESC, d.id DESC
        LIMIT ? OFFSET ?`).all(acc, size, (safePage - 1) * size)
      return { rows, total, page: safePage, pageSize: size, maxPage, accountId: acc }
    },
    /** 已绑定账号时按账号隔离；未绑定（登录态未就绪）时只读共享行，不跨账号。 */
    recentOrdersFor: (accountId = '', limit = 50) => (bound(accountId)
      ? q.recentOrders.all(String(accountId), limit)
      : q.recentOrders.all(NO_ACCOUNT, limit)),
    recentDeliveries: (limit = 100, accountId = '') => (bound(accountId)
      ? q.recentDeliveries.all(String(accountId), limit)
      : []),

    // 商品必须唯一匹配一张卡券；0 张或多张都算配置错误，宁可不发。
    // 规格精确匹配优先，匹配不到再退回该商品的无规格通用卡券。
    matchCard(itemId, specName = '', specValue = '', accountId = '') {
      // 发卡券必须绑定账号：没有账号就无从判断该用谁的内容。
      if (!bound(accountId)) return { error: 'no_card', count: 0 }
      const rows = q.matchCard.all(String(itemId), String(accountId), String(specName), String(specValue))
      if (rows.length) {
        const exact = rows.filter((r) => r.spec_name === specName && r.spec_value === specValue)
        if (exact.length === 1) return exact[0]
        if (exact.length > 1) return { error: 'ambiguous_card', count: exact.length }
        if (rows.length === 1) return rows[0]
        return { error: 'ambiguous_card', count: rows.length }
      }
      // 规格没对上时，该商品只有一张启用卡券就直接用——单卡券商品不需要规格。
      const all = q.allEnabledCards.all(String(itemId), String(accountId))
      // 但这个商品一旦按规格配过卡券，就不能再把别的规格的卡券发出去。
      // 现场：「安装包」的买家收到「分析版」的卡券，文件不对。
      const hasSpecCards = Boolean(q.specCardsOf.get(String(itemId), String(accountId)))
      const generic = all.filter((row) => row.spec_name === '' && row.spec_value === '')
      if (hasSpecCards) {
        if (generic.length === 1) return generic[0]
        if (generic.length > 1) return { error: 'ambiguous_card', count: generic.length }
        return { error: 'no_card', count: 0 }
      }
      if (all.length === 1) return all[0]
      if (all.length > 1) return { error: 'ambiguous_card', count: all.length }
      return { error: 'no_card', count: 0 }
    },

    // CAS 消费：只有 content 仍是读到的旧值时才更新成功，防止并发重复派发。
    // 条目之间用单独一行 `---` 分隔；条目内部可以多行（网盘链接 + 提取码 + 说明）。
    updateCard(id, data) {
      const current = q.cardById.get(Number(id))
      if (!current) throw new Error('卡券不存在')
      q.updateCard.run(
        data.name ?? current.name,
        data.type ?? current.type,
        data.content ?? current.content,
        data.template ?? current.template,
        data.specName ?? current.spec_name,
        data.specValue ?? current.spec_value,
        data.enabled === undefined ? current.enabled : (data.enabled ? 1 : 0),
        data.mode ?? current.mode ?? 'pool',
        data.sourceId === undefined ? (current.source_id ?? 0) : Number(data.sourceId) || 0,
        data.strategy ?? current.strategy ?? 'reuse',
        data.expireDays === undefined ? (current.expire_days ?? 7) : Number(data.expireDays) || 7,
        Number(id),
      )
    },
    deleteCard(id) {
      q.deleteCard.run(Number(id))
    },

    consumeCard(cardId) {
      return tx(() => {
        const row = q.cardById.get(cardId)
        if (!row) return null
        const blocks = splitBlocks(row.content)
        if (!blocks.length) return null
        // 复用型卡券（网盘分享链接）不消耗，每次发同一条。
        if (row.mode === 'reuse') return blocks[0]
        const [first, ...rest] = blocks
        const info = q.updateCardContent.run(rest.length ? rest.join('\n---\n') : '', cardId, row.content)
        return info.changes === 1 ? first : null
      })
    },

    addDelivery({ orderNo, accountId = '', cardId, seq, content, state, error = null }) {
      q.insertDelivery.run(orderNo, String(accountId), cardId ?? null, seq ?? 1, content, state, error)
    },

    addCard({
      accountId = '', itemId = '', specName = '', specValue = '',
      name, type = 'data', content, template = '', delaySeconds = 0, mode = 'pool',
      sourceId = 0, strategy = 'reuse', expireDays = 7,
    }) {
      // 卡券只服务虚拟商品：建卡即登记虚拟类型，避免实物商品被卷进自动发货。
      if (itemId && bound(accountId)) {
        q.ensureItem.run(String(itemId), String(accountId), '')
        q.markItemVirtual.run('', '', String(itemId), String(accountId))
      }
      return q.insertCard.run(
        accountId, itemId, specName, specValue, name, type, content, template, delaySeconds, mode,
        Number(sourceId) || 0, String(strategy || 'reuse'), Number(expireDays) || 7,
      ).lastInsertRowid
    },

    listCards: (accountId = '') => (bound(accountId) ? q.listCards.all(String(accountId)) : []).map((card) => {
      const remaining = splitBlocks(card.content).length
      const used = q.usedForCard.get(card.id).n
      // 复用型没有「消耗」概念：库存按 1 条算，剩余也按 1 条展示。
      const reusable = card.mode === 'reuse'
      return {
        ...card,
        total: reusable ? 1 : remaining + used,
        used,
        remaining: reusable ? (remaining ? 1 : 0) : remaining,
      }
    }),
    availableCards: (accountId = '') => (bound(accountId) ? q.countCards.get(String(accountId)).n : 0),

    managesItem(itemId, accountId) {
      const id = String(itemId || '').trim()
      const acc = String(accountId || '')
      if (!id || !bound(acc) || !q.managesItem.get(id, acc, id, acc, id, acc)) return false
      // 卡券绑定（含暂停的绑定）优先于旧客服配置。只读查询，不创建另一插件的库。
      if (!voucherFile || !existsSync(voucherFile)) return true
      const vouchers = new DatabaseSync(voucherFile, { readOnly: true })
      try {
        return !vouchers.prepare('SELECT 1 FROM voucher_bindings WHERE xianyu_item_id = ?').get(id)
      } finally {
        vouchers.close()
      }
    },
    getItem: (itemId, accountId = '') => (bound(accountId)
      ? q.getItem.get(String(itemId), String(accountId)) ?? null
      : null),
    lastItemForBuyer: (buyerId, accountId = '') => {
      if (!bound(accountId)) return ''
      const row = q.lastItemForBuyer.get(String(buyerId), String(accountId))
      return row ? row.item_id : ''
    },
    /**
     * 这位买家真实下过单的商品（最近一单在前）。
     * 用来校验会话绑定的商品是否可信：买家没买过的商品不该拿来作答。
     */
    itemsForBuyer: (buyerId, accountId = '') => {
      if (!bound(accountId) || !buyerId) return []
      return db.prepare(
        `SELECT item_id FROM orders
         WHERE buyer_id = ? AND (account_id = ? OR account_id = '')
           AND item_id IS NOT NULL AND item_id <> ''
         GROUP BY item_id ORDER BY MAX(updated_at) DESC`,
      ).all(String(buyerId), String(accountId)).map((r) => String(r.item_id))
    },
    setItem({ itemId, accountId = '', title = '', knowledge = '', skills = '', aiEnabled = 0, goodsType = null, netdiskPath = null, netdiskProvider = null, minPrice = null, maxDiscount = null }) {
      const current = q.getItem.get(String(itemId), String(accountId))
      const nextType = normalizeGoodsType(goodsType ?? current?.goods_type)
      q.upsertItem.run(
        String(itemId), String(accountId), title, knowledge, skills,
        aiEnabled ? 1 : 0, nextType,
      )
      // 网盘路径是可选字段：传了才更新，没传保持原值。
      if (minPrice !== null || maxDiscount !== null) {
        const cur = db.prepare('SELECT min_price, max_discount FROM items WHERE item_id = ? AND account_id = ?')
          .get(String(itemId), String(accountId))
        const nextMin = minPrice === null ? Number(cur?.min_price || 0) : Math.max(0, Math.trunc(Number(minPrice) || 0))
        const nextMax = maxDiscount === null ? Number(cur?.max_discount || 0) : Math.max(0, Math.trunc(Number(maxDiscount) || 0))
        db.prepare('UPDATE items SET min_price = ?, max_discount = ? WHERE item_id = ? AND account_id = ?')
          .run(nextMin, nextMax, String(itemId), String(accountId))
      }
      if (netdiskPath !== null) {
        db.prepare('UPDATE items SET netdisk_path = ?, netdisk_provider = ? WHERE item_id = ? AND account_id = ?')
          .run(String(netdiskPath), String(netdiskProvider || 'quark'), String(itemId), String(accountId))
      }
    },
    listItems: (accountId = '') => (bound(accountId) ? q.listItems.all(String(accountId)) : []),

    /**
     * 商品配置的**唯一**写入口。所有字段一律「传了才改，没传保持原值」，
     * 一个 SQL 搞定，不再分 setItem / setItemFloor / setItemService / setItemNetdisk 四条路径。
     *
     * expectVersion 给了就走乐观锁：版本对不上说明别人先改了，抛 VERSION_CONFLICT，
     * 让面板重新加载后重试，而不是把 Agent 刚写的配置静默覆盖掉。
     */
    updateItem({ itemId, accountId = '', patch = {}, expectVersion = null } = {}) {
      const id = String(itemId || '')
      const acc = String(accountId)
      if (!id || !bound(acc)) throw new Error('缺少 itemId 或账号')
      q.ensureItem.run(id, acc, String(patch.title ?? ''))
      const cols = []
      const vals = []
      const put = (col, value) => { cols.push(`${col} = ?`); vals.push(value) }
      if (patch.title !== undefined) put('title', String(patch.title ?? ''))
      if (patch.knowledge !== undefined) put('knowledge', String(patch.knowledge ?? ''))
      if (patch.skills !== undefined) put('skills', String(patch.skills ?? ''))
      if (patch.aiEnabled !== undefined) put('ai_enabled', patch.aiEnabled ? 1 : 0)
      if (patch.serviceId !== undefined) put('service_id', Number(patch.serviceId) || 0)
      if (patch.goodsType !== undefined) put('goods_type', normalizeGoodsType(patch.goodsType))
      if (patch.minPrice !== undefined) put('min_price', Math.max(0, Math.trunc(Number(patch.minPrice) || 0)))
      if (patch.maxDiscount !== undefined) put('max_discount', Math.max(0, Math.trunc(Number(patch.maxDiscount) || 0)))
      if (patch.netdiskPath !== undefined) put('netdisk_path', String(patch.netdiskPath ?? ''))
      if (patch.netdiskProvider !== undefined) put('netdisk_provider', String(patch.netdiskProvider ?? ''))
      if (!cols.length) return { changed: 0, version: Number(expectVersion) || 0 }

      cols.push("updated_at = datetime('now','localtime')")
      cols.push('version = version + 1')
      const where = expectVersion === null
        ? 'item_id = ? AND (account_id = ? OR account_id = ?)'
        : 'item_id = ? AND (account_id = ? OR account_id = ?) AND version = ?'
      const args = expectVersion === null
        ? [id, acc, acc]
        : [id, acc, acc, Number(expectVersion) || 0]
      const info = db.prepare(`UPDATE items SET ${cols.join(', ')} WHERE ${where}`).run(...vals, ...args)
      if (expectVersion !== null && Number(info.changes) === 0) {
        const err = new Error('商品配置已被其他操作更新，请重新加载后再改')
        err.code = 'VERSION_CONFLICT'
        throw err
      }
      const row = q.getItemExact.get(id, acc, acc, acc)
      return { changed: Number(info.changes), version: Number(row?.version || 0) }
    },

    /**
     * 把商品登记为虚拟商品（必要时先补一行 items）。
     * 卡券、网盘映射、AI 客服都只允许挂在虚拟商品上，所有入口必须经过这里
     * 或 updateItem({ goodsType: 'virtual' })，不能只靠前端隐藏。
     */
    ensureVirtualItem({ itemId, accountId = '', title = '' }) {
      const id = String(itemId || '')
      const acc = String(accountId || '')
      if (!id || !bound(acc)) return null
      q.ensureItem.run(id, acc, String(title || ''))
      q.markItemVirtual.run(String(title || ''), String(title || ''), id, acc)
      return q.getItemExact.get(id, acc, acc, acc) ?? null
    },

    /** 平台商品详情摘要：点开先读这里秒开，没有缓存再去拉。 */
    getItemDetail(itemId) {
      const row = db.prepare('SELECT item_id, payload, updated_at FROM item_detail_cache WHERE item_id = ?')
        .get(String(itemId))
      if (!row) return null
      try {
        return { ...JSON.parse(row.payload || '{}'), cachedAt: row.updated_at, cached: true }
      } catch {
        return null
      }
    },
    saveItemDetail({ itemId, accountId = '', payload = '{}' }) {
      db.prepare(
        `INSERT INTO item_detail_cache (item_id, account_id, payload, updated_at)
         VALUES (?, ?, ?, datetime('now','localtime'))
         ON CONFLICT(item_id) DO UPDATE SET
           account_id = excluded.account_id,
           payload = excluded.payload,
           updated_at = datetime('now','localtime')`,
      ).run(String(itemId), String(accountId), String(payload))
    },
    pruneItemDetail(itemId) {
      db.prepare('DELETE FROM item_detail_cache WHERE item_id = ?').run(String(itemId))
    },

    // ---- 商品草稿（发布账本） ----
    /**
     * 存草稿。id 为 0/空 = 新建；否则只覆盖显式传入的字段。
     * draftKey 建草稿时生成一次，之后发布时原样带给平台——它就是幂等键。
     */
    saveDraft(fields = {}) {
      const id = Number(fields.id) || 0
      let acc = String(fields.accountId ?? '')
      if (!bound(acc) && !id) throw new Error('缺少账号')
      const jsonish = (v, fallback) => (v === undefined ? fallback : (typeof v === 'string' ? v : JSON.stringify(v)))
      if (id) {
        const cur = db.prepare('SELECT * FROM item_drafts WHERE id = ?').get(id)
        if (!cur) throw new Error('草稿不存在')
        // 局部更新不带账号时继承原行的账号，否则面板改一个字段都要回传 accountId。
        if (!bound(acc)) acc = String(cur.account_id ?? '')
        const map = {
          title: 'title', desc: 'desc', images: 'images', price: 'price', original_price: 'original_price',
          delivery: 'delivery', post_price: 'post_price', cat_id: 'cat_id', cat_name: 'cat_name',
          channel_cat_id: 'channel_cat_id', tb_cat_id: 'tb_cat_id', leaf_id: 'leaf_id',
          card_source_path: 'card_source_path',
          location_json: 'location_json', image_receipts: 'image_receipts', attributes_json: 'attributes_json',
          post_fee_json: 'post_fee_json', addr_json: 'addr_json', rights_json: 'rights_json', spec_json: 'spec_json',
        }
        const sets = []
        const vals = []
        for (const [key, col] of Object.entries(map)) {
          if (fields[key] === undefined) continue
          sets.push(`${col} = ?`)
          vals.push(jsonish(fields[key], cur[col]))
        }
        if (fields.quantity !== undefined) { sets.push('quantity = ?'); vals.push(Math.max(0, Math.trunc(Number(fields.quantity) || 0))) }
        if (fields.cat_confidence !== undefined) { sets.push('cat_confidence = ?'); vals.push(fields.cat_confidence === null ? null : Number(fields.cat_confidence)) }
        if (!sets.length) return { id, status: cur.status }
        sets.push("updated_at = datetime('now','localtime')")
        db.prepare(`UPDATE item_drafts SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id)
        return { id, status: db.prepare('SELECT status FROM item_drafts WHERE id = ?').get(id)?.status }
      }
      const key = String(fields.draftKey || '') || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const info = db.prepare(
        `INSERT INTO item_drafts (account_id, title, desc, images, price, original_price, delivery, post_price,
           cat_id, cat_name, channel_cat_id, tb_cat_id, leaf_id, card_source_path, location_json, image_receipts, attributes_json,
           post_fee_json, addr_json, rights_json, spec_json, quantity, cat_confidence, unique_code, draft_key, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
      ).run(
        acc,
        String(fields.title ?? ''), String(fields.desc ?? ''),
        jsonish(fields.images, '[]'), String(fields.price ?? '0'), String(fields.original_price ?? ''),
        String(fields.delivery ?? '无需邮寄'), String(fields.post_price ?? '0'),
        String(fields.cat_id ?? ''), String(fields.cat_name ?? ''), String(fields.channel_cat_id ?? ''),
        String(fields.tb_cat_id ?? ''), String(fields.leaf_id ?? ''),
        String(fields.card_source_path ?? ''),
        jsonish(fields.location_json, '{}'), jsonish(fields.image_receipts, '[]'), jsonish(fields.attributes_json, '[]'),
        jsonish(fields.post_fee_json, '{}'), jsonish(fields.addr_json, '{}'), jsonish(fields.rights_json, '[]'),
        jsonish(fields.spec_json, '[]'),
        Math.max(0, Math.trunc(Number(fields.quantity ?? 1) || 0)),
        fields.cat_confidence === undefined || fields.cat_confidence === null ? null : Number(fields.cat_confidence),
        key, key,
      )
      return { id: Number(info.lastInsertRowid), status: 'draft' }
    },
    getDraft: (id) => db.prepare('SELECT * FROM item_drafts WHERE id = ?').get(Number(id)) ?? null,
    listDrafts({ accountId = '', status = '', limit = 200 } = {}) {
      const acc = String(accountId)
      if (!bound(acc)) return []
      const cap = Math.min(Math.max(Number(limit) || 200, 1), 500)
      const rows = status
        ? db.prepare('SELECT * FROM item_drafts WHERE account_id = ? AND status = ? ORDER BY updated_at DESC LIMIT ?').all(acc, String(status), cap)
        : db.prepare('SELECT * FROM item_drafts WHERE account_id = ? ORDER BY updated_at DESC LIMIT ?').all(acc, cap)
      return rows
    },
    /**
     * 抢锁：只有 draft / failed 能进 publishing。
     * changes === 1 才算抢到——连点两次、两个窗口同时点，第二个必然抢不到。
     * **先落库再发请求**，进程崩了也不会丢状态。
     */
    claimDraft(id) {
      const info = db.prepare(
        `UPDATE item_drafts SET status = 'publishing', attempts = attempts + 1,
           last_attempt_at = datetime('now','localtime'), updated_at = datetime('now','localtime')
         WHERE id = ? AND status IN ('draft', 'failed')`,
      ).run(Number(id))
      return Number(info.changes) === 1
    },
    markDraftSubmitted(id, { itemId = '', redirectUrl = '' } = {}) {
      db.prepare(
        `UPDATE item_drafts SET status = 'submitted', item_id = ?, redirect_url = ?, error = '',
           submitted_at = datetime('now','localtime'), updated_at = datetime('now','localtime')
         WHERE id = ?`,
      ).run(String(itemId), String(redirectUrl), Number(id))
    },
    markDraftFailed(id, { code = '', message = '' } = {}) {
      db.prepare(
        `UPDATE item_drafts SET status = 'failed', error = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
      ).run([code, message].filter(Boolean).join(': ') || 'failed', Number(id))
    },
    /** 超时/断网：可能已经发出去了，禁止自动重试，只能人工确认。 */
    markDraftUnknown(id, { code = '', message = '' } = {}) {
      db.prepare(
        `UPDATE item_drafts SET status = 'unknown', error = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
      ).run([code, message].filter(Boolean).join(': ') || 'unknown', Number(id))
    },
    /** 人工确认「其实发出去了」：把 unknown 落地成 submitted 并回填 itemId。 */
    resolveDraftUnknown(id, { itemId = '' } = {}) {
      db.prepare(
        `UPDATE item_drafts SET status = 'submitted', item_id = ?, error = '',
           submitted_at = datetime('now','localtime'), updated_at = datetime('now','localtime')
         WHERE id = ? AND status = 'unknown'`,
      ).run(String(itemId), Number(id))
    },
    archiveDraft(id) {
      db.prepare("UPDATE item_drafts SET status = 'archived', updated_at = datetime('now','localtime') WHERE id = ?")
        .run(Number(id))
    },
    deleteDraft(id) {
      // 发出去过的记录不许删，留账。
      return Number(db.prepare("DELETE FROM item_drafts WHERE id = ? AND status <> 'submitted'")
        .run(Number(id)).changes) === 1
    },
    saveDraftReceipts(id, receipts) {
      db.prepare("UPDATE item_drafts SET image_receipts = ?, updated_at = datetime('now','localtime') WHERE id = ?")
        .run(JSON.stringify(receipts || []), Number(id))
    },
    draftsOfItem(itemId, accountId = '') {
      if (!bound(accountId)) return []
      return db.prepare('SELECT * FROM item_drafts WHERE item_id = ? AND account_id = ? ORDER BY updated_at DESC')
        .all(String(itemId), String(accountId))
    },

    listServices: () => q.listServices.all(),
    getService(id) {
      const row = q.getService.get(Number(id))
      return row ?? null
    },
    saveService(data) {
      const id = Number(data.id) || 0
      if (id) {
        q.updateService.run(
          data.name, data.systemPrompt ?? '', data.skills ?? '', data.model ?? '',
          data.autoDeliver ? 1 : 0, data.deliverTemplate ?? '', data.tools ?? '', data.enabled === false ? 0 : 1,
          id,
        )
        return id
      }
      return q.insertService.run(
        data.name, data.systemPrompt ?? '', data.skills ?? '', data.model ?? '',
        data.autoDeliver ? 1 : 0, data.deliverTemplate ?? '', data.tools ?? '', data.enabled === false ? 0 : 1,
      ).lastInsertRowid
    },
    deleteService(id) {
      const serviceId = Number(id)
      q.clearServiceItems.run(serviceId)
      q.deleteService.run(serviceId)
    },
    itemsOfService(id) {
      return q.itemsOfService.all(Number(id))
    },
    setItemService(itemId, serviceId, accountId = '', title = '') {
      const id = String(itemId)
      const acc = String(accountId)
      // 商品还没登记过（没被扫描绑定过）时先建一行，否则 UPDATE 无处可改。
      q.ensureItem.run(id, acc, String(title || ''))
      q.setItemService.run(Number(serviceId) || 0, id, acc)
    },

    getSetting(key) {
      const row = q.getSetting.get(String(key))
      return row ? row.value : ''
    },
    setSetting(key, value) {
      q.setSetting.run(String(key), String(value ?? ''))
    },

    // ---- 0.10：会话镜像与去重 ----
    upsertMessage(row) {
      q.upsertMessage.run(
        String(row.cid), String(row.messageId), String(row.accountId ?? ''),
        String(row.sendUserId ?? ''), String(row.sendUserName ?? ''),
        Number(row.contentType ?? 0), String(row.text ?? ''), Number(row.createdAt ?? 0),
        String(row.raw ?? ''),
      )
    },
    messages: (cid, limit = 50) => q.messages.all(String(cid), Number(limit)),
    /** 面板从旧到新展示，库里按时间正序返回。未绑定账号（退出登录）时返回空。 */
    /**
     * 面板从旧到新展示，库里按时间正序返回。
     * 必须带 accountId：未绑定账号时返回空（退出登录后看不到聊天正文）。
     * 内部调用（AI 上下文、试运行）也必须把 account() 传进来，否则会静默拿到空历史。
     */
    messagesAscending: (cid, limit = 200, accountId = '') => {
      if (!bound(accountId)) return []
      return q.messagesAsc.all(String(cid), Number(limit))
        .filter((m) => String(m.account_id || '') === '' || String(m.account_id) === String(accountId))
    },
    hasMessage: (cid, messageId) => Boolean(q.hasMessage.get(String(cid), String(messageId))),
    /**
     * 删掉「本地占位」消息：发送时为了立刻可见先写了一条 local-*，
     * 随后从平台拉回同一条（有真实 message_id），两条都留就会重复。
     *
     * 匹配条件全部收紧：只删 local-* 前缀、同会话同账号、同发送人、正文完全一致、
     * 时间在窗口内。宁可漏删（用户能看到一次多余的本地记录）也不误删真实消息。
     */
    dropLocalPlaceholder({ cid, accountId = '', sendUserId = '', text = '', nearTs = 0, windowMs = 180000 } = {}) {
      if (!bound(accountId) || !text) return 0
      const ts = Number(nearTs) || 0
      const rows = db.prepare(
        `SELECT cid, message_id, created_at FROM chat_messages
          WHERE cid = ? AND (account_id = ? OR account_id = '')
            AND message_id LIKE 'local-%'
            AND send_user_id = ? AND text = ?`,
      ).all(String(cid), String(accountId), String(sendUserId), String(text))
      let removed = 0
      // 表主键是 (cid, message_id)，没有自增 id。
      const del = db.prepare('DELETE FROM chat_messages WHERE cid = ? AND message_id = ?')
      for (const row of rows) {
        // created_at 是毫秒；平台给的和本地的可能有几秒差，给足窗口。
        if (ts && Math.abs(Number(row.created_at || 0) - ts) > windowMs) continue
        removed += Number(del.run(row.cid, row.message_id).changes) || 0
      }
      return removed
    },

    // ---- 会话元信息（面板列表读这个，不再每次开 IM 连接）----
    upsertChatMeta(row) {
      q.upsertChatMeta.run(
        String(row.cid), String(row.accountId ?? ''),
        String(row.peerNick ?? ''), String(row.peerUserId ?? ''),
        String(row.itemId ?? ''), String(row.itemTitle ?? ''),
        Number(row.sessionType ?? 0), row.system ? 1 : 0, Number(row.unread ?? 0),
        Number(row.ts ?? 0), String(row.lastMsg ?? ''),
      )
    },
    listChatsFromDb(accountId = '', limit = 200) {
      if (!bound(accountId)) return []
      const rows = q.listChatMeta.all(String(accountId), Number(limit))
      return rows.map((r) => ({
        session_id: r.cid,
        peer_nick: r.peer_nick,
        peer_user_id: r.peer_user_id,
        item_id: r.item_id,
        item_title: r.item_title,
        session_type: r.session_type,
        unread: r.unread,
        ts: r.ts,
        last_msg: r.last_msg,
        source: 'db',
      }))
    },
    /**
     * 一次性修复：用已存的消息重建会话昵称与预览。
     * derive({ cid, selfId, messages, row }) 返回 { peerNick, preview }。
     * 返回被修正的会话数。
     */
    /** 单个会话的元信息：没有可信昵称时用它保留旧值。 */
    getChatMeta(cid) {
      return db.prepare('SELECT * FROM chat_meta WHERE cid = ?').get(String(cid)) ?? null
    },

    repairChatMeta(derive) {
      // 修复要覆盖所有账号，不走 listChatMeta 的账号过滤。
      const rows = db.prepare('SELECT * FROM chat_meta ORDER BY ts DESC LIMIT 2000').all()
      let fixed = 0
      for (const row of rows) {
        const messages = q.messagesAsc.all(row.cid, 200).map((m) => {
          let parsed = {}
          try { parsed = JSON.parse(m.raw || '{}') } catch { parsed = {} }
          return {
            send_user_id: m.send_user_id,
            send_user_name: m.send_user_name,
            message: { ...parsed, contentType: parsed.contentType ?? m.content_type },
          }
        })
        if (!messages.length) continue
        const next = derive({ cid: row.cid, selfId: row.account_id, messages, row }) || {}
        // 昵称以 derive 的结论为准（空串也是明确结论：算不出来就清掉，前端用类型名/中性名兜底）。
        // derive 没给结论时才退回「系统会话本身的名字」——那是真名，要保留。
        const isSystemSession = Number(row.session_type) !== 0 && Number(row.session_type) !== 1
        const nextNick = next.peerNick !== undefined && next.peerNick !== null
          ? String(next.peerNick)
          : (isSystemSession ? (row.peer_nick || '') : '')
        const nextPreview = next.preview || '[无文本消息]'
        const changed = nextNick !== (row.peer_nick || '') || nextPreview !== row.last_msg
        if (!changed) continue
        q.upsertChatMeta.run(
          row.cid, row.account_id,
          nextNick,
          row.peer_user_id, row.item_id, row.item_title,
          row.session_type, row.unread, row.ts,
          nextPreview,
        )
        fixed += 1
      }
      return fixed
    },
    pruneChatMessages(days = 30) {
      return q.pruneMessages.run(Date.now() - Number(days) * 86400000).changes
    },

    markHandled(kind, ref, { cid = '', action = '' } = {}) {
      q.markHandledStmt.run(String(kind), String(ref), String(cid), String(action))
    },
    isHandled: (kind, ref) => Boolean(q.handled.get(String(kind), String(ref))),
    pruneHandled(days = 30) {
      return q.pruneHandled.run(`-${Number(days)} days`).changes
    },

    /**
     * 找出「标了已处理、但那条消息之后再没发过一条自己的消息」的幽灵标记。
     *
     * 旧逻辑是先 markHandled 再尝试回复，回复链路一失败（模型报错/流控/发送失败），
     * 这条买家消息就永远不会再被处理。这里把这些标记列出来，供一次性迁移清除，
     * 让轮询重新扫到它们——买家等了一天的问话才有机会补回。
     * 返回 [{ kind, ref, cid, handled_at, text }]。
     */
    ghostHandledMessages(selfId = '', limit = 500) {
      const self = String(selfId || '')
      if (!self) return []
      const rows = q.ghostHandled.all(self, Number(limit)) || []
      return rows
    },
    /** 删除指定 kind/ref 的已处理标记，返回删除条数。 */
    unmarkHandled(kind, ref) {
      return q.unmarkHandled.run(String(kind), String(ref)).changes
    },

    /**
     * 订单详情缓存：面板点开订单时先读这里，秒开；没有缓存时再去拉平台并回写。
     * 只缓存展示用的原始 payload，不含任何登录态。
     */
    getOrderDetailCache(orderNo) {
      return db.prepare('SELECT order_no, payload, updated_at FROM order_detail_cache WHERE order_no = ?')
        .get(String(orderNo)) ?? null
    },
    saveOrderDetailCache({ orderNo, accountId = '', payload = '{}' }) {
      db.prepare(
        `INSERT INTO order_detail_cache (order_no, account_id, payload, updated_at)
         VALUES (?, ?, ?, datetime('now','localtime'))
         ON CONFLICT(order_no) DO UPDATE SET
           account_id = excluded.account_id,
           payload = excluded.payload,
           updated_at = datetime('now','localtime')`,
      ).run(String(orderNo), String(accountId), String(payload))
    },

    getChatState(cid) {
      return q.chatState.get(String(cid)) ?? null
    },
    setChatState(cid, patch = {}) {
      const current = q.chatState.get(String(cid)) ?? {
        account_id: '', last_ts: 0, last_order_no: '', last_message_id: '',
      }
      q.upsertChatState.run(
        String(cid),
        String(patch.accountId ?? current.account_id ?? ''),
        Number(patch.lastTs ?? current.last_ts ?? 0),
        String(patch.lastOrderNo ?? ''),
        String(patch.lastMessageId ?? ''),
      )
    },

    // ---- 待处理 / 发货异常 ----
    addPendingTask({
      kind, orderNo = '', itemId = '', cid = '', buyerNick = '', buyerText = '', detail = '', accountId = '',
    }) {
      // 同一单同一类失败不重复堆砌，避免每次轮询都新增一条。
      if (orderNo && q.openPendingForOrder.get(String(orderNo))) return null
      // AI 转人工按会话合并：同一会话只留一条 open，最新买家原话覆盖旧内容。
      if (kind === 'ask_owner' && cid) {
        const existing = q.openHandoffForCid.get(String(cid), String(accountId || ''))
        if (existing?.id) {
          q.updateHandoff.run(
            String(itemId), String(buyerNick), String(buyerText), String(detail), Number(existing.id),
          )
          return Number(existing.id)
        }
      }
      return Number(q.insertPending.run(
        String(accountId), String(kind), String(orderNo), String(itemId), String(cid),
        String(buyerNick), String(buyerText), String(detail),
      ).lastInsertRowid)
    },
    listPendingTasks: (state = 'open', limit = 200) => q.listPending.all(String(state), Number(limit)),
    listHandoffTasks: (accountId = '', limit = 200) => q.listHandoffs.all(String(accountId || ''), Number(limit)),
    countHandoffTasks: (accountId = '') => Number(q.countHandoffs.get(String(accountId || '')).n || 0),
    resolvePendingTask(id, state = 'resolved') {
      q.resolvePending.run(String(state), Number(id))
    },

    // ---- 分享台账 ----
    addShare(row) {
      return Number(q.insertShare.run(
        String(row.accountId ?? ''), String(row.provider ?? 'quark'),
        String(row.itemId ?? ''), String(row.specValue ?? ''),
        String(row.sourcePath ?? ''), String(row.fid ?? ''),
        String(row.shareUrl ?? ''), String(row.passcode ?? ''),
        Number(row.urlType ?? 2), String(row.expiredAt ?? ''),
        String(row.strategy ?? 'reuse'), String(row.orderNo ?? ''),
        row.verified ? 1 : 0, String(row.verifyError ?? ''),
      ).lastInsertRowid)
    },
    /**
     * 复用已有分享。优先级：同规格 → 该商品的无规格通用链接 → 任意一条。
     * 剩余有效期在 JS 里按 Date.parse 判（台账里 ISO 与 SQLite 两种时间格式混着，
     * 交给 SQLite 比字符串会差 8 小时，判断直接是错的）。
     */
    lastShare: ({ itemId, provider = 'quark', specValue = '', minRemainingDays = 2, verifiedOnly = true }) => {
      const spec = String(specValue ?? '')
      const prov = String(provider || 'quark')
      const floorMs = Date.now() + (Number(minRemainingDays) || 0) * 86400000
      // 台账里的 expired_at 混杂 ISO 与 SQLite 两种写法，
      // 交给 SQLite 按字符串比会差 8 小时，统一在 JS 里按时间戳判。
      const usable = (row) => {
        if (!row) return false
        const at = Date.parse(String(row.expired_at || '').replace(' ', 'T'))
        return Number.isFinite(at) && at > floorMs
      }
      const pick = (rows) => (rows || []).find(usable) || null
      return (spec ? pick(q.lastShareForSpec.all(String(itemId), prov, spec)) : null)
        || pick(q.lastShareForSpec.all(String(itemId), prov, ''))
        || pick(q.lastShare.all(String(itemId), prov))
    },

    // ---- 通知出口 ----
    addChannel({ botId, targetId, channel = '', label = '' }) {
      q.insertChannel.run(String(botId), String(targetId), String(channel), String(label))
      return q.listChannels.all().find((c) => c.bot_id === String(botId) && c.target_id === String(targetId)) ?? null
    },
    listChannels: () => q.listChannels.all(),
    setChannelEnabled(id, enabled) {
      q.toggleChannel.run(enabled ? 1 : 0, Number(id))
    },
    removeChannel(id) {
      db.prepare('DELETE FROM im_channels WHERE id = ?').run(Number(id))
    },
    markChannelOk(id) {
      q.channelOk.run(Number(id))
    },
    markChannelError(id, error) {
      q.channelFail.run(String(error ?? ''), Number(id))
    },

    recordNotify({ kind, ref = '', text = '', state = 'pending', error = '' }) {
      q.insertNotify.run(String(kind), String(ref), String(text), String(state), String(error))
      return Number(db.prepare('SELECT last_insert_rowid() AS id').get().id)
    },
    recentNotify: (limit = 100) => q.recentNotify.all(Number(limit)),
    unsentNotifyCount: () => Number(q.unsentNotify.get().n ?? 0),
    /** 通知日志按天清理。index.js 用 `store.pruneNotify?.(90)` 调用——不导出就永不清理。 */
    pruneNotify(days = 90) {
      return q.pruneNotify.run(`-${Number(days)} days`).changes
    },
    lastSentAtOfKind(kind) {
      const row = q.lastSentOfKind.get(String(kind))
      return row ? String(row.sent_at) : ''
    },

    // ---- 商品网盘路径 ----
    // provider 现在参与唯一键：同一商品可同时存在夸克和百度两条记录，
    // 所以取值时必须指定是哪一家，省略则默认夸克。
    getCardSource: (itemId, specValue = '', accountId = '', provider = 'quark') =>
      q.getSource.get(String(itemId), String(specValue ?? ''), String(provider || 'quark'), String(accountId ?? '')) ?? null,
    upsertCardSource({
      accountId = '', itemId = '', specValue = '', provider = 'quark',
      path = '', fid = '', strategy = 'reuse', expireDays = 7,
    }) {
      if (itemId && bound(accountId)) {
        q.ensureItem.run(String(itemId), String(accountId), '')
        q.markItemVirtual.run('', '', String(itemId), String(accountId))
      }
      q.upsertSource.run(
        String(accountId), String(itemId), String(specValue ?? ''), String(provider),
        String(path), String(fid ?? ''), String(strategy), Number(expireDays) || 7,
      )
      return q.getSource.get(String(itemId), String(specValue ?? ''), String(provider), String(accountId ?? '')) ?? null
    },
    listCardSources: (accountId = '') => (bound(accountId) ? q.listSources.all(String(accountId)) : []),
    /**
     * 按 (商品, 规格) 查已登记的网盘来源。
     * generate 型卡券的 source_id 掉了（历史数据/导入没回填）时用它兜底，
     * 否则路径就在 card_sources 里，发货却一直报 path_required。
     *
     * 规格匹配顺序跟 matchCard 一致：先按订单上的真实规格精确找，
     * 找不到再退回该商品的「无规格通用来源」——大多数商品只登记了一条
     * spec_value 为空的总路径，直接用规格查会永远查不到。
     */
    getCardSourceBySpec: (itemId, specValue = '', accountId = '', provider = 'quark') => {
      if (!bound(accountId)) return null
      const spec = String(specValue ?? '')
      const prov = String(provider || 'quark')
      if (spec) {
        const exact = q.getSource.get(String(itemId), spec, prov, String(accountId))
        if (exact) return exact
      }
      return q.getSource.get(String(itemId), '', prov, String(accountId)) ?? null
    },
    /**
     * 这个商品可用的全部网盘来源（夸克、百度各一条时都会返回）。
     * Agent 需要看到「有哪些网盘、各自路径是什么」才能自己决定发哪个。
     */
    listCardSourcesForItem: (itemId, accountId = '', specValue = '') => (
      bound(accountId)
        ? q.listSourcesForItem.all(String(itemId), String(accountId), String(specValue ?? ''))
        : []
    ),
    /**
     * 删除一条网盘来源。按 (商品, 规格, 网盘) 定位——
     * 同一商品可能同时有夸克和百度两条，必须精确到 provider 才不误删。
     * 返回删除行数。
     */
    deleteCardSource(itemId, specValue = '', accountId = '', provider = 'quark') {
      if (!bound(accountId)) return 0
      return Number(db.prepare(
        `DELETE FROM card_sources
         WHERE item_id = ? AND spec_value = ? AND provider = ? AND (account_id = ? OR account_id = '')`,
      ).run(String(itemId), String(specValue ?? ''), String(provider || 'quark'), String(accountId)).changes) || 0
    },
    getCardSourceById(id) {
      return db.prepare('SELECT * FROM card_sources WHERE id = ?').get(Number(id)) ?? null
    },
    recordSourceCheck(id, { error = '', fid = '' } = {}) {
      const row = db.prepare('SELECT fid FROM card_sources WHERE id = ?').get(Number(id))
      q.setSourceCheck.run(String(error ?? ''), String(fid || row?.fid || ''), Number(id))
    },

    // ---- 配置迁移：导出一台机器的配置，在另一台导入 ----
    /**
     * 导出可搬迁的配置：卡券、客服、网盘路径、商品绑定、发货记录。
     * 不导出账号登录态、消息镜像、分享台账（那是本机/本账号状态，搬过去只会污染）。
     * 服务端统一按「当前账号」取，卡券里带 source_path 便于目标机重建网盘映射。
     */
    exportBundle({ accountId = '' } = {}) {
      const acc = String(accountId)
      // 退出登录后不许导出：这里直接查 q.*（绕过 bound 守卫），必须自己拦。
      // 否则拿着导出按钮就能把卡券里的网盘链接和提取码整包带走。
      if (!bound(acc)) {
        return {
          version: 1, kind: 'xianyu-delivery-config',
          exportedAt: new Date().toISOString(), account: '',
          services: [], items: [], cards: [], sources: [], deliveries: [],
        }
      }
      const sources = q.listSources.all(acc).map((s) => ({
        item_id: s.item_id, spec_value: s.spec_value, provider: s.provider,
        path: s.path, strategy: s.strategy, expire_days: s.expire_days,
      }))
      // 卡券本身不一定绑 source_id（生成型卡券只按 item 走）；导出时按 (item,spec)
      // 从网盘路径兜底补 source_path，spec 对不上再退回该商品的第一条路径。
      const sourceByKey = new Map(sources.map((s) => [`${s.item_id}${s.spec_value}`, s]))
      const sourceByItem = new Map()
      for (const s of sources) if (!sourceByItem.has(s.item_id)) sourceByItem.set(s.item_id, s)
      const cards = q.listCards.all(acc).map((c) => {
        const fallback = sourceByKey.get(`${c.item_id}${c.spec_value}`) || sourceByItem.get(c.item_id)
        return {
          item_id: c.item_id, spec_name: c.spec_name, spec_value: c.spec_value,
          name: c.name, type: c.type, content: c.content, template: c.template,
          delay_seconds: c.delay_seconds, mode: c.mode || 'pool',
          strategy: c.strategy || 'reuse', expire_days: c.expire_days ?? 7,
          enabled: c.enabled,
          source_path: c.source_path || fallback?.path || '',
          source_provider: c.source_provider || fallback?.provider || '',
        }
      })
      const services = q.listServices.all().map((s) => ({
        id: s.id, name: s.name, system_prompt: s.system_prompt, skills: s.skills,
        model: s.model, auto_deliver: s.auto_deliver, deliver_template: s.deliver_template,
        tools: s.tools, enabled: s.enabled,
      }))
      const items = q.listItems.all(acc).map((i) => ({
        item_id: i.item_id, title: i.title, service_id: i.service_id,
        service_name: services.find((s) => s.id === i.service_id)?.name || '',
        knowledge: i.knowledge, skills: i.skills, ai_enabled: i.ai_enabled,
        goods_type: normalizeGoodsType(i.goods_type),
        netdisk_path: i.netdisk_path || '', netdisk_provider: i.netdisk_provider || '',
      }))
      // 发货记录只带「发出去的内容 + 状态」，用于对账；不带上游订单快照。
      const deliveries = q.recentDeliveries.all(acc, 100000).map((d) => ({
        order_no: d.order_no, card_id: d.card_id, seq: d.seq, content: d.content,
        send_state: d.send_state, error: d.error, created_at: d.created_at,
        buyer_id: d.buyer_id, quantity: d.quantity, amount: d.amount, item_title: d.item_title,
      }))
      return {
        version: 1, kind: 'xianyu-delivery-config',
        exportedAt: new Date().toISOString(), account: acc,
        services, items, cards, sources, deliveries,
      }
    },

    /**
     * 把 generate 型卡券接到它该用的那条网盘来源上。
     * 条件：卡券 mode='generate' 且 source_id 还空着 → 按 (商品, 规格) 找来源，
     * 规格没对上再退回该商品的「通用」来源。只补齐空值，不覆盖已经填好的 source_id，
     * 所以重复调用是安全的。
     */
    backfillCardSources(accountId = '') {
      if (!bound(accountId)) return 0
      const acc = String(accountId)
      const cards = db.prepare(
        `SELECT id, item_id, spec_name, spec_value FROM cards
         WHERE mode = 'generate' AND (source_id IS NULL OR source_id = 0)
           AND (account_id = ? OR account_id = '')`,
      ).all(acc)
      const upd = db.prepare('UPDATE cards SET source_id = ? WHERE id = ?')
      let fixed = 0
      for (const c of cards) {
        const spec = String(c.spec_value ?? '')
        // 优先夸克（默认发货网盘），没有夸克再退到百度。
        const hit = (spec ? q.getSource.get(String(c.item_id), spec, 'quark', acc) : null)
          || q.getSource.get(String(c.item_id), '', 'quark', acc)
          || (spec ? q.getSource.get(String(c.item_id), spec, 'baidu', acc) : null)
          || q.getSource.get(String(c.item_id), '', 'baidu', acc)
          || null
        if (!hit?.id) continue
        fixed += Number(upd.run(Number(hit.id), Number(c.id)).changes) || 0
      }
      return fixed
    },

    /**
     * 导入配置。默认 merge（按名字/键去重，不覆盖已有）；replace 会先清掉当前账号的
     * 卡券、网盘路径、服务绑定，再写入。客服按「名字」复用/新建，商品重映射 service_id，
     * 卡券按 source_path 重建 source_id。返回各类写入了多少条。
     */
    importBundle(bundle, { accountId = '', mode = 'merge' } = {}) {
      const acc = String(accountId)
      if (!bundle || bundle.kind !== 'xianyu-delivery-config') {
        throw new Error('不是闲鱼配置导出文件')
      }
      return tx(() => {
        if (mode === 'replace') {
          db.prepare("DELETE FROM cards WHERE account_id = ?").run(acc)
          db.prepare("DELETE FROM card_sources WHERE account_id = ?").run(acc)
        }
        // 1) 客服：按名字复用，缺了就新建；id 映射用于商品绑定。
        const nameToId = new Map(q.listServices.all().map((s) => [s.name, s.id]))
        let servicesAdded = 0
        for (const s of bundle.services || []) {
          if (!s.name) continue
          if (nameToId.has(s.name)) continue
          const info = q.insertService.run(
            s.name, s.system_prompt ?? '', s.skills ?? '', s.model ?? '',
            s.auto_deliver ? 1 : 0, s.deliver_template ?? '', s.tools ?? '',
            s.enabled === 0 || s.enabled === false ? 0 : 1,
          )
          nameToId.set(s.name, Number(info.lastInsertRowid))
          servicesAdded += 1
        }
        // 2) 网盘路径：按 (item, spec, provider) upsert；已存在只更新、不计新增。
        let sourcesAdded = 0
        for (const src of bundle.sources || []) {
          if (!src.item_id) continue
          const prov = String(src.provider ?? 'quark')
          const existed = Boolean(q.getSource.get(String(src.item_id), String(src.spec_value ?? ''), prov, acc))
          if (!existed) sourcesAdded += 1
          q.upsertSource.run(
            acc, String(src.item_id), String(src.spec_value ?? ''), String(src.provider ?? 'quark'),
            String(src.path ?? ''), '', String(src.strategy ?? 'reuse'), Number(src.expire_days ?? 7) || 7,
          )
        }
        // 3) 商品：建立条目 + 重映射客服绑定 + 网盘路径字段。
        // merge 模式下已存在的商品只更新、不算新增（重复导入不虚报）。
        let itemsAdded = 0
        for (const it of bundle.items || []) {
          if (!it.item_id) continue
          const existed = Boolean(q.getItem.get(String(it.item_id), acc)?.item_id)
          if (!existed) itemsAdded += 1
          const sid = it.service_name ? (nameToId.get(it.service_name) || 0) : (Number(it.service_id) || 0)
          q.ensureItem.run(String(it.item_id), acc, String(it.title || ''))
          q.upsertItem.run(
            String(it.item_id), acc, String(it.title || ''), String(it.knowledge ?? ''),
            String(it.skills ?? ''), it.ai_enabled ? 1 : 0,
            normalizeGoodsType(it.goods_type),
          )
          q.setItemService.run(Number(sid) || 0, String(it.item_id), acc)
          if (it.netdisk_path) {
            db.prepare('UPDATE items SET netdisk_path = ?, netdisk_provider = ? WHERE item_id = ? AND account_id = ?')
              .run(String(it.netdisk_path), String(it.netdisk_provider || 'quark'), String(it.item_id), acc)
          }
        }
        // 4) 卡券：merge 模式按 (item,spec,name) 去重；gen 型按 source_path 找回 source_id。
        const sourceByKey = new Map()
        for (const s of q.listSources.all(acc)) {
          sourceByKey.set(`${s.item_id}\u0000${s.spec_value}`, s.id)
        }
        const existingCards = new Set(q.listCards.all(acc).map(
          (c) => `${c.item_id}\u0000${c.spec_name}\u0000${c.spec_value}\u0000${c.name}`,
        ))
        let cardsAdded = 0
        for (const c of bundle.cards || []) {
          if (!c.item_id || !c.name) continue
          const key = `${c.item_id}\u0000${c.spec_name ?? ''}\u0000${c.spec_value ?? ''}\u0000${c.name}`
          if (mode !== 'replace' && existingCards.has(key)) continue
          const sourceId = c.source_path
            ? (sourceByKey.get(`${c.item_id}\u0000${c.spec_value ?? ''}`) || 0)
            : 0
          q.insertCard.run(
            acc, String(c.item_id), String(c.spec_name ?? ''), String(c.spec_value ?? ''),
            String(c.name), String(c.type ?? 'data'), String(c.content ?? ''),
            String(c.template ?? ''), Number(c.delay_seconds ?? 0), String(c.mode ?? 'pool'),
            Number(sourceId) || 0, String(c.strategy ?? 'reuse'), Number(c.expire_days ?? 7) || 7,
          )
          cardsAdded += 1
        }
        // 5) 发货记录：按 (order_no, seq, content) 去重后补写，供对账。
        let deliveriesAdded = 0
        const seen = db.prepare(
          'SELECT 1 AS hit FROM deliveries WHERE order_no = ? AND seq = ? AND content = ?',
        )
        for (const d of bundle.deliveries || []) {
          if (!d.order_no || seen.get(String(d.order_no), Number(d.seq ?? 1), String(d.content ?? ''))) continue
          q.insertDelivery.run(
            String(d.order_no), acc, null, Number(d.seq ?? 1), String(d.content ?? ''),
            String(d.send_state ?? 'success'), d.error ?? null,
          )
          deliveriesAdded += 1
        }
        return { services: servicesAdded, items: itemsAdded, cards: cardsAdded, sources: sourcesAdded, deliveries: deliveriesAdded }
      })
    },
  }

  installSessionStore(store, db)
  return store
}
