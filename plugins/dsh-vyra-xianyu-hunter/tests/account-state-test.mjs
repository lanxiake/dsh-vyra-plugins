// 账号健康度日期口径：本地跨日后额度应立刻重置，不能等 UTC 零点。
import assert from 'node:assert/strict'
import { decorateAccounts, localDayStr } from '../lib/account.js'

// 本地 2026-12-19 00:05：东八区已跨日，此时 toISOString() 仍是 12-18
assert.equal(localDayStr(new Date(2026, 11, 19, 0, 5, 0)), '2026-12-19')

const today = localDayStr()
const [used] = decorateAccounts([{ unb: 'u1' }], { u1: { day: today, used: 12, ok: 11, fail: 1 } })
assert.equal(used.used, 12)
assert.equal(used.rate, 92)
assert.equal(used.available, true)

const [yesterday] = decorateAccounts([{ unb: 'u1' }], { u1: { day: '2000-01-01', used: 50, ok: 50, fail: 0 } })
assert.equal(yesterday.used, 0)
assert.equal(yesterday.available, true)

const [full] = decorateAccounts([{ unb: 'u1' }], { u1: { day: today, used: 50, ok: 50, fail: 0 } })
assert.equal(full.available, false)

console.log('account-state-test ok')
