import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync(process.argv[2])
const tables = db.prepare("select name from sqlite_master where type='table'").all()
console.log('tables:', tables.map((r) => r.name).join(', '))

for (const { name } of tables) {
  const rows = db.prepare(`select * from "${name}" limit 20`).all()
  console.log(`\n== ${name} (${rows.length} shown) ==`)
  for (const r of rows) console.log(JSON.stringify(r).slice(0, 260))
}
