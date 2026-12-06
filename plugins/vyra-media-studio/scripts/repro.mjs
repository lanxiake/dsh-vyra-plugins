/**
 * Reproduce a failing route in-process so the real exception surfaces,
 * instead of the browser-safe 「内部错误」 the fence returns.
 */
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { routesFor } from '../lib/api.js'
import * as reach from '../lib/bridge/agent-reach.js'

const here = dirname(fileURLToPath(import.meta.url))

const memoryUnit = {
  rows: {},
  async loadAll() {
    const tables = {}
    for (const [key, value] of Object.entries(this.rows)) {
      const [table, id] = key.split('\n')
      tables[table] ??= {}
      tables[table][id] = value
    }
    return { tables, version: 1 }
  },
  async putRecord(table, id, value) {
    this.rows[`${table}\n${id}`] = value
  },
  async deleteRecord(table, id) {
    delete this.rows[`${table}\n${id}`]
  },
  async deleteRecords(table, ids) {
    for (const id of ids) delete this.rows[`${table}\n${id}`]
  },
  async setGlobal(value) {
    this.global = value
  },
  async close() {},
}

const store = await openStore(memoryUnit)
const service = createService(store)
const routes = routesFor(service, reach)

async function hit(method, path, body) {
  const key = `${method} ${path}`
  const route = routes.find(([m, p]) => `${m} ${p}` === key)
  if (!route) {
    console.log(`?? ${key} — 没有这条路由`)
    return null
  }
  try {
    const out = await route[2]({ params: {}, query: {}, body })
    console.log(`ok  ${key}`)
    return out
  } catch (error) {
    console.log(`ERR ${key}\n    ${error?.code ? `[${error.code}] ` : ''}${error?.message}`)
    if (error?.stack) console.log(error.stack.split('\n').slice(1, 4).join('\n'))
    return null
  }
}

console.log('可用路由：')
for (const [mth, pth] of routes) console.log(`  ${mth} ${pth}`)

console.log('\n—— 复现 ——')
const acct = await hit('POST', '/accounts', {
  name: '小黑',
  who: '刚工作两三年的后端程序员',
  situation: '想接私活但不知道怎么写自我介绍，投出去的活没人回',
  step: '用他做过的真实项目自动生成一页作品集',
  redLines: ['不承诺收入', '不贬低同行'],
})
const accountId = acct?.account?.id ?? acct?.id
console.log('accountId =', accountId)

await hit('GET', '/assets/persona')
await hit('GET', '/assets/personas')
await hit('GET', '/assets')
const persona = await hit('POST', '/assets/personas', {
  accountId,
  name: '接私活的后端',
  pain: '投了十家没一家回',
  desire: '一周内能发出去',
  where: '接单群',
})
console.log('persona =', JSON.stringify(persona)?.slice(0, 200))

await hit('POST', '/discoveries', { accountId, url: 'https://example.com/a', title: '样例' })
await hit('POST', '/ideas', { accountId, title: '一个想法' })

await store.close()
