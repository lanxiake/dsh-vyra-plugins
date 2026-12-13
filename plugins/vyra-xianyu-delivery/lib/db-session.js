// 会话控制与回复审计：独立模块，只接收 db 句柄。
//
// 为什么单独一张表放「接管状态」：
//   setChatState 是**整行覆盖**（patch.lastOrderNo ?? '' 之类），把它塞进 chat_state
//   会和 chat-sync 的水位读写互相清空，表现为「刚接管又被 AI 抢答」或「水位莫名回退」。
//   所以接管窗口与议价轮次单独一张 chat_control，只更新传进来的字段。
//
// 为什么要有 reply_log：
//   现在的 recordEvent 是 index.js 里的 60 条内存环形缓冲，重启就没了；
//   chat_messages 只镜像**平台同步回来的**消息，有延迟且不区分「我们打算说什么」。
//   出问题时需要能回答三个问题：AI 这轮说了什么、到底发出去没有、为什么没发。

export function installSessionSchema(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS chat_control (
    cid             TEXT PRIMARY KEY,
    account_id      TEXT NOT NULL DEFAULT '',
    mode            TEXT NOT NULL DEFAULT 'auto',
    manual_until    INTEGER NOT NULL DEFAULT 0,
    manual_at       INTEGER NOT NULL DEFAULT 0,
    manual_reason   TEXT NOT NULL DEFAULT '',
    last_handoff_at INTEGER NOT NULL DEFAULT 0,
    bargain_count   INTEGER NOT NULL DEFAULT 0,
    updated_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS reply_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    cid         TEXT NOT NULL,
    account_id  TEXT NOT NULL DEFAULT '',
    item_id     TEXT NOT NULL DEFAULT '',
    mode        TEXT NOT NULL DEFAULT '',
    question    TEXT NOT NULL DEFAULT '',
    answer      TEXT NOT NULL DEFAULT '',
    reason      TEXT NOT NULL DEFAULT '',
    state       TEXT NOT NULL DEFAULT 'pending',
    error       TEXT NOT NULL DEFAULT '',
    model       TEXT NOT NULL DEFAULT '',
    ms          INTEGER NOT NULL DEFAULT 0,
    message_id  TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX IF NOT EXISTS ix_reply_log_cid ON reply_log(cid, id);
  CREATE INDEX IF NOT EXISTS ix_reply_log_state ON reply_log(state, created_at);
  `)
}

/**
 * 在 store 上挂 chat_control / reply_log 的读写。
 * 传入的 store 已经有 bound / account 的约定，这里沿用同一套「按账号隔离」规则。
 *
 * @param {object} store createStore 返回的对象
 * @param {object} db node:sqlite 的 DatabaseSync
 */
export function installSessionStore(store, db) {
  const getControl = db.prepare('SELECT * FROM chat_control WHERE cid = ?')
  const upsertControl = db.prepare(`
    INSERT INTO chat_control (cid, account_id, mode, manual_until, manual_at, manual_reason,
                              last_handoff_at, bargain_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cid) DO UPDATE SET
      account_id      = excluded.account_id,
      mode            = excluded.mode,
      manual_until    = excluded.manual_until,
      manual_at       = excluded.manual_at,
      manual_reason   = excluded.manual_reason,
      last_handoff_at = excluded.last_handoff_at,
      bargain_count   = excluded.bargain_count,
      updated_at      = datetime('now','localtime')
  `)
  const insertLog = db.prepare(`
    INSERT INTO reply_log (cid, account_id, item_id, mode, question, answer, reason, state, error, model, ms, message_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateLog = db.prepare(`
    UPDATE reply_log SET state = ?, answer = ?, error = ?, ms = ?, message_id = ?, mode = ?
    WHERE id = ?
  `)
  const recentLog = db.prepare('SELECT * FROM reply_log WHERE cid = ? ORDER BY id DESC LIMIT ?')
  const statLog = db.prepare(`
    SELECT state, COUNT(*) AS n FROM reply_log
    WHERE created_at >= datetime('now','localtime',?) GROUP BY state
  `)

  store.getChatControl = (cid) => getControl.get(String(cid)) ?? null

  /**
   * 只更新传进来的字段，其余保持原值 —— 这一点和 setChatState 不同，刻意的。
   *
   * @param {string} cid
   * @param {{ accountId?: string, mode?: string, manualUntil?: number, manualAt?: number,
   *           manualReason?: string, lastHandoffAt?: number, bargainCount?: number }} patch
   */
  store.setChatControl = (cid, patch = {}) => {
    const current = store.getChatControl(cid) ?? {
      account_id: '', mode: 'auto', manual_until: 0, manual_at: 0,
      manual_reason: '', last_handoff_at: 0, bargain_count: 0,
    }
    upsertControl.run(
      String(cid),
      String(patch.accountId ?? current.account_id ?? ''),
      String(patch.mode ?? current.mode ?? 'auto'),
      Number(patch.manualUntil ?? current.manual_until ?? 0),
      Number(patch.manualAt ?? current.manual_at ?? 0),
      String(patch.manualReason ?? current.manual_reason ?? ''),
      Number(patch.lastHandoffAt ?? current.last_handoff_at ?? 0),
      Number(patch.bargainCount ?? current.bargain_count ?? 0),
    )
    return store.getChatControl(cid)
  }

  /** 议价轮次 +1，返回新值。 */
  store.bumpBargain = (cid) => {
    const current = store.getChatControl(cid)
    const next = Number(current?.bargain_count || 0) + 1
    store.setChatControl(cid, { bargainCount: next })
    return next
  }

  /** 开一条 pending 记录，返回 id；后续用 finishReplyLog 回写。 */
  store.startReplyLog = ({ cid, accountId = '', itemId = '', mode = '', question = '' } = {}) => Number(insertLog.run(
    String(cid), String(accountId), String(itemId), String(mode),
    String(question).slice(0, 400), '', '', 'pending', '', '', 0, '',
  ).lastInsertRowid)

  store.finishReplyLog = (id, { state, answer = null, error = '', ms = 0, messageId = '', mode = null } = {}) => {
    if (!id) return
    const current = db.prepare('SELECT answer, mode FROM reply_log WHERE id = ?').get(Number(id))
    updateLog.run(
      String(state || 'failed'),
      answer === null ? String(current?.answer || '') : String(answer).slice(0, 2000),
      String(error || ''),
      Number(ms) || 0,
      String(messageId || ''),
      mode === null ? String(current?.mode || '') : String(mode),
      Number(id),
    )
  }

  store.recentReplyLog = (cid, limit = 10) => recentLog.all(String(cid), Number(limit))

  /** 面板「待人工」页顶部的 24 小时统计：哪些状态各多少。 */
  store.replyLogStats = (hours = 24) => {
    const rows = statLog.all(`-${Math.max(1, Number(hours) || 24)} hours`)
    const out = {}
    for (const row of rows) out[String(row.state)] = Number(row.n || 0)
    return out
  }
}

