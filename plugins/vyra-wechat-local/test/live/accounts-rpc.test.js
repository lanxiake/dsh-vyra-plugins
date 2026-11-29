// `accounts` op —— 面板里**每一条读 op 之前**都要先过的那一条。
//
// ## 为什么必须有这组测试
//
// 真机现象（0.9.2 装进 DSH 客户端之后）：左栏那一行有了、点进去**没有数据**，日志里是
// `未知的 op：「accounts」`。原因是 `src/live/api.js` 的 `accounts()` 一直在调
// `liveRpc('accounts')`，而 Host 的 op 表（`lib/live/rpc.js` 的 `handlers`）里**没有**这一条——
// 于是每个页面都在 `useAccount()` 那一步失败，整屏显示「读不到账号」。
//
// 这一组钉两件事：
//   1. op 表里有 `accounts`，形状是 `{ active, accounts: [...], instances }`（侧车原样透传）；
//   2. 侧车没起来 / 答复认不出来时**如实失败**（`not_running` / `bad_response`），
//      不把一个失败画成「一个号都没有」——那是设计文档 §8 禁止的「失败伪装成空结果」。
//
// 顺带一条**静态**断言：`src/live/api.js` 调的每个 op 名，Host 的 op 表里都得有。
// 这一类「两边的字符串各写一遍」的漏，只有把两边真比一次才拦得住（这次就是这么漏的）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createLiveRpc } from '../../lib/live/rpc.js'

/** 走真的 `handle`，拿到页面会看到的那个信封。 */
async function callOp(rpc, op, args) {
  const body = JSON.stringify({ op, args })
  const req = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(body)
    },
  }
  let payload
  const res = { writeHead() {}, end(text) { payload = JSON.parse(text) } }
  await rpc.handle(req, res)
  return payload
}

const ACCOUNTS = {
  active: 'wxid_me',
  accounts: [
    { wxid: 'wxid_me', dir: 'C:\\x\\wxid_me', root: 'C:\\x', running: true, pid: 1234, hwnd: 42, source: 'registry' },
    { wxid: 'wxid_other', dir: 'C:\\x\\wxid_other', root: 'C:\\x', running: false, pid: null, hwnd: null, source: 'scan' },
  ],
  instances: [{ wxid: 'wxid_me', pid: 1234 }],
}

test('accounts：侧车清单原样透传（页面靠 { active, accounts } 选号）', async () => {
  const calls = []
  const rpc = createLiveRpc({
    sidecar: { rawCall: async () => [] },
    callJson: async (tool, args) => {
      calls.push({ tool, args })
      return ACCOUNTS
    },
  })
  const payload = await callOp(rpc, 'accounts')
  assert.equal(payload.ok, true, `不该失败：${JSON.stringify(payload)}`)
  assert.deepEqual(payload.data, ACCOUNTS)
  assert.deepEqual(calls, [{ tool: 'list_accounts', args: undefined }], '要真的问侧车的 list_accounts')
})

test('accounts：侧车没起来时如实失败（not_running），不是空清单', async () => {
  // 不给 callJson：`profileStore()` 那一道同款判断——没侧车就说没侧车。
  const rpc = createLiveRpc({ sidecar: null })
  const payload = await callOp(rpc, 'accounts')
  assert.equal(payload.ok, false, `没侧车不该回成功：${JSON.stringify(payload)}`)
  assert.equal(payload.error_code, 'not_running')
  assert.match(String(payload.detail), /侧车/u)
  assert.equal(payload.data, undefined, '失败不许带一份假数据')
})

test('accounts：答复认不出来时是 bad_response，不是「一个号都没有」', async () => {
  const rpc = createLiveRpc({
    sidecar: { rawCall: async () => [] },
    callJson: async () => ({ raw: 'not json' }),
  })
  const payload = await callOp(rpc, 'accounts')
  assert.equal(payload.ok, false, `形状不对不该回成功：${JSON.stringify(payload)}`)
  assert.equal(payload.error_code, 'bad_response')
})

test('侧车的错误原样上抛（不被吞成空清单）', async () => {
  const err = new Error('找不到微信数据目录')
  err.code = 'env_not_ready'
  const rpc = createLiveRpc({
    sidecar: { rawCall: async () => [] },
    callJson: async () => { throw err },
  })
  const payload = await callOp(rpc, 'accounts')
  assert.equal(payload.ok, false)
  assert.match(String(payload.detail), /找不到微信数据目录/u)
})

test('页面调的每个 op，Host 的 op 表里都得有（这次漏的就是 accounts）', () => {
  const host = readFileSync(new URL('../../lib/live/rpc.js', import.meta.url), 'utf8')
  const client = readFileSync(new URL('../../src/live/api.js', import.meta.url), 'utf8')

  // Host：op 表的键（`'x.y': async` 或 `accounts: async`；表在 `const handlers = {` 之后）。
  const start = host.indexOf('const handlers = {')
  assert.ok(start > 0, '找不到 op 表（`const handlers = {`）——这条断言就白做了')
  const end = host.indexOf('\n  }\n', start)
  const block = host.slice(start, end)
  const hostOps = new Set(
    [...block.matchAll(/^ {4}'?([a-zA-Z][\w.]*)'?:\s*async/gm)].map((match) => match[1]),
  )
  assert.ok(hostOps.size > 20, `只扫到 ${hostOps.size} 个 op，扫法可能坏了`)

  // 页面：`liveRpc('op', …)` 的第一参。
  const clientOps = new Set(
    [...client.matchAll(/liveRpc\('([a-zA-Z][\w.]*)'/g)].map((match) => match[1]),
  )
  assert.ok(clientOps.size > 20, `只扫到 ${clientOps.size} 个 op，扫法可能坏了`)

  const missing = [...clientOps].filter((op) => !hostOps.has(op)).sort()
  assert.deepEqual(missing, [], `页面在调、Host 却没有这些 op：${missing.join(', ')}`)
})
