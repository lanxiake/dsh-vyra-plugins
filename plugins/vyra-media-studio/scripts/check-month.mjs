/**
 * Exercise the month window through the real service, not the HTTP shell.
 *
 * The route is a thin pass-through, so if the service returns 30 days here the
 * only thing standing between the user and a month view is a host restart.
 */
import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'ms-month-'))
const backend = createSqliteBackend({ file: join(dir, 'month.db') })
const unit = await backend.kv.open(descriptor)
const store = await openStore(unit)
const service = createService(store)

const created = await service.saveAccount({
  name: '小黑',
  who: '刚工作两三年的后端程序员',
  situation: '想接私活但不知道怎么写自我介绍，投出去的活没人回',
  step: '用他做过的真实项目自动生成一页作品集',
  redLines: ['不承诺收入', '不贬低同行'],
})
const accountId = created.account.id

for (const span of [7, 30, 92, 93, 0]) {
  const answer = service.publishes.week(accountId, '2026-12-01', span)
  const count = answer.days ? answer.days.length : null
  console.log(`days=${span} -> ok=${answer.ok} count=${count ?? '-'} ${answer.errors ? JSON.stringify(answer.errors) : `${answer.days[0]}..${answer.days[answer.days.length - 1]}`}`)
}

// A publish outside the window must be reported, not silently dropped.
await service.publishes.schedule(accountId, 'nonexistent-draft', '2027-03-01')

await store.close()
backend.close()
console.log(`db at ${dir}`)
