// 商品详情：details-*.jsonl 读取、--details 参数构造、runDetails 跑假采集器。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDetails } from '../lib/store.js'
import { buildDetailArgvForTest, runDetails } from '../lib/collect.js'
import { pickDetailTargets } from '../lib/details.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FAKE = resolve(HERE, 'fixtures', 'fake-collect.mjs')
const dir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-details-'))

/* 1. 读取：同一商品取最近一次；坏行、非 detail 行跳过；缺的数字是 null */
writeFileSync(join(dir, 'details-2026-12-17.jsonl'), [
  JSON.stringify({ _kind: 'detail', _ts: '2026-12-17T10:00:00', itemId: '1', browse: 100, want: 5, publishedAt: '2026-12-01T08:00:00' }),
  '{坏行',
  JSON.stringify({ _kind: 'search', _keyword: 'x' }),
].join('\n'))
writeFileSync(join(dir, 'details-2026-12-18.jsonl'), JSON.stringify({ _kind: 'detail', _ts: '2026-12-18T09:00:00', _account: 'a1', itemId: '1', browse: 140, want: 8, collect: '' }) + '\n')
const details = createDetails({ dir })
const d1 = details.get('1')
assert.equal(d1.browse, 140, '取最近一次')
assert.equal(d1.want, 8)
assert.equal(d1.collect, null, '空串是 null 不是 0')
assert.equal(d1.account, 'a1')
assert.equal(d1.fetchedAt, '2026-12-18T09:00:00')
assert.equal(details.get('2'), null)
assert.deepEqual(details.meta().count, 1)
assert.equal(createDetails({ dir: join(dir, 'nope') }).meta().missing, true, '目录不存在不抛')

/* 2. argv：带 --data-dir、--details 与账号池参数 */
const argv = buildDetailArgvForTest({ collectScript: 'C:/x/collect.py', dataDir: 'C:/d', accountGapMin: 3, accountGapMax: 6 }, ['11', '22'])
assert.deepEqual(argv, ['run', '--with', 'goofish-cli', 'python', 'C:/x/collect.py', '--data-dir', 'C:/d', '--details', '11,22', '--gap', '3-6'])

/* 3. runDetails：成功写文件、失败单列、进度回调逐条触发 */
writeFileSync(join(dir, 'fake-details.json'), JSON.stringify({ 501: { browse: 900, want: 30, publishedAt: '2026-12-10T12:00:00' } }))
const progress = []
const res = await runDetails({
  itemIds: ['501', '502', 'abc', '501'],
  config: { collectScript: FAKE, collectCommand: process.execPath, collectPrefix: ['--no-warnings'], dataDir: dir },
  onProgress: (p) => progress.push(p),
})
assert.equal(res.error, null)
assert.equal(res.requested, 2, '去重并丢掉非数字 ID')
assert.deepEqual(res.fetched, ['501'])
assert.deepEqual(res.failed.map((f) => f.itemId), ['502'])
assert.deepEqual(progress.at(-1), { fetched: 1, failed: 1, total: 2 })
assert.equal(createDetails({ dir }).get('501').browse, 900, '详情已落盘可读')

/* 3b. 退出码 0 但没有任何逐条结果：stderr 里的原因要带进 error（账号池为空时的真实返回） */
const silent = join(dir, 'silent-collect.mjs')
writeFileSync(silent, 'console.error("[FAIL] 没有可用账号：测试原因")\n')
const silentRes = await runDetails({
  itemIds: ['901'],
  config: { collectScript: silent, collectCommand: process.execPath, collectPrefix: ['--no-warnings'], dataDir: dir },
})
assert.deepEqual(silentRes.fetched, [])
assert.deepEqual(silentRes.failed, [])
assert.match(silentRes.error || '', /没有可用账号/)

/* 4. 空列表直接返回，不起进程；缺脚本给 error 不抛 */
assert.equal((await runDetails({ itemIds: [] })).requested, 0)
assert.equal((await runDetails({ itemIds: ['1'], config: {} })).error, 'missing_collect_script')

/* 5. 选详情：首轮 Top N 直接竞品、不足用替代补；之后只抓新出现的 + 复查 Top 5 */
const pool = [
  { itemId: 'd1', class: 'direct', want: 50 },
  { itemId: 'd2', class: 'direct', want: 30 },
  { itemId: 'd3', class: 'direct', want: 10 },
  { itemId: 'a1', class: 'alternative', want: 99 },
  { itemId: 'a2', class: 'alternative', want: 5 },
  { itemId: 'x1', class: 'irrelevant', want: 500 },
]
const none = () => null
const first = pickDetailTargets(pool, none, '2026-12-18', { first: 4, fresh: 20, recheck: 5 })
assert.equal(first.round, 'first')
assert.deepEqual(first.itemIds, ['d1', 'd2', 'd3', 'a1'], '直接竞品按想要排在前，替代形态补位，无关不抓')
const known = { d1: { fetchedAt: '2026-12-17T10:00:00' }, d2: { fetchedAt: '2026-12-18T09:00:00' } }
const next = pickDetailTargets(pool, (id) => known[id] || null, '2026-12-18', { first: 20, fresh: 20, recheck: 2 })
assert.equal(next.round, 'incremental')
assert.deepEqual(next.fresh, ['d3'], '只抓没详情的直接竞品')
assert.deepEqual(next.recheck, ['d1'], '复查想要 Top 2 里今天没抓过的')
assert.deepEqual(next.itemIds, ['d3', 'd1'])
const irrelevantOnly = pickDetailTargets(pool, (id) => (id === 'x1' ? { fetchedAt: '2026-12-18T08:00:00' } : null), '2026-12-18', { first: 4, fresh: 20, recheck: 5 })
assert.equal(irrelevantOnly.round, 'first', '无关商品的旧详情不算首轮')
assert.deepEqual(irrelevantOnly.itemIds, ['d1', 'd2', 'd3', 'a1'])

console.log('details-test ok')
