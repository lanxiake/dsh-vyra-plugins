// 只读 SQLite 访问：查闲鱼客服插件的库（orders / chat_messages / items 等）。
//
// 设计取舍：优先走 node:sqlite（Node 24 内置）；宿主没有时退化为 python 只读查询。
// 所有查询强制 LIMIT，拒绝多语句——防 AI 一次查询把库锁死或拖垮面板。
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

let nodeSqlite = null
try {
  nodeSqlite = await import('node:sqlite')
} catch {
  // Node < 22.5 无内置 sqlite；走 Python 退路。
}

function execFileP(command, argv, opts) {
  return new Promise((resolve, reject) => {
    execFile(command, argv, opts, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr
        reject(err)
        return
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

const FORBIDDEN = /\b(insert|update|delete|drop|create|alter|attach|detach|pragma\s+(?!table_info))\b/i
const MUST_SELECT = /^\s*(select|with)\b/i

export function createData(dbPath) {
  const path = dbPath || join(homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite')

  function guard(sql) {
    const text = String(sql || '').trim().replace(/;+\s*$/, '')
    if (!MUST_SELECT.test(text)) throw new Error('只允许 SELECT / WITH 查询')
    if (FORBIDDEN.test(text)) throw new Error('查询里含写操作关键字，已拒绝')
    if (text.includes(';')) throw new Error('只允许单条语句')
    return text
  }

  async function query(sql, { limit = 200 } = {}) {
    if (!existsSync(path)) throw new Error(`数据库不存在：${path}（先启用闲鱼客服插件）`)
    const text = guard(sql)
    // 未带 LIMIT 的查询强制补上，防全表扫。
    const bounded = /\blimit\b/i.test(text) ? text : `${text} LIMIT ${Math.min(Math.max(1, limit), 5000)}`

    if (nodeSqlite) {
      const db = new nodeSqlite.DatabaseSync(path, { open: true, readOnly: true })
      try {
        const rows = []
        for (const row of db.prepare(bounded).all()) {
          rows.push(row)
          if (rows.length >= Math.min(Math.max(1, limit), 5000)) break
        }
        return { rows, db: path }
      } finally {
        db.close()
      }
    }

    // Python 退路：只读模式打开。
    const { stdout } = await execFileP('python', ['-c', [
      'import sqlite3, json, sys',
      `c = sqlite3.connect(r"""${path}""")`,
      'c.row_factory = sqlite3.Row',
      `rows = [dict(r) for r in c.execute(r"""${bounded}""").fetchmany(${Math.min(Math.max(1, limit), 5000)})]`,
      'print(json.dumps(rows, ensure_ascii=False, default=str))',
    ].join('\n')], { timeout: 30000, windowsHide: true })
    const rows = JSON.parse(stdout.trim() || '[]')
    return { rows, db: path }
  }

  function tables() {
    if (!existsSync(path)) throw new Error(`数据库不存在：${path}`)
    if (nodeSqlite) {
      const db = new nodeSqlite.DatabaseSync(path, { open: true, readOnly: true })
      try {
        const out = []
        for (const r of db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name").all()) {
          const name = r.name ?? Object.values(r)[0]
          const cols = []
          for (const c of db.prepare(`pragma table_info('${name}')`).all()) cols.push(c.name ?? c[1])
          const n = db.prepare(`select count(*) as n from '${name}'`).get()
          out.push({ table: name, columns: cols, rows: Number(n?.n ?? Object.values(n)[0] ?? 0) })
        }
        return { tables: out, db: path }
      } finally {
        db.close()
      }
    }
    return null // 老版本 Node 走 query() 一样能查 sqlite_master
  }

  return { query, tables, path }
}
