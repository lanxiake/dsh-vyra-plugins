// 课题采集任务编排：三步顺序、进度、并发拒绝、失败落到 job.error。
import assert from 'node:assert/strict'
import { createTopicJobs } from '../lib/topic-jobs.js'

const topic = { id: 't1', need: '小程序代上架' }
const calls = []
let release = null
const jobs = createTopicJobs({
  search: async () => {
    calls.push('search')
    await new Promise((r) => { release = r })
    return { okCount: 2, failCount: 0, results: [{ status: 'ok' }, { status: 'ok' }] }
  },
  judge: async () => {
    calls.push('judge')
    return { mode: 'rule', items: [{ itemId: '1', class: 'direct' }], counts: { direct: 1, alternative: 0, irrelevant: 0 } }
  },
  pickTargets: (_t, items) => {
    calls.push(`pick:${items.length}`)
    return { round: 'first', itemIds: ['1', '2'], fresh: ['1', '2'], recheck: [] }
  },
  fetchDetails: async (ids, onProgress) => {
    calls.push(`details:${ids.join(',')}`)
    onProgress({ fetched: 1, failed: 0, total: 2 })
    return { fetched: ['1'], failed: [{ itemId: '2', reason: '详情为空' }], lines: ['[DETAIL] 1', '[FAIL] 2'], error: null }
  },
})

/* 1. start 立即返回 running；跑的时候第二个任务被拒 */
const started = jobs.start(topic)
assert.equal(started.status, 'running')
assert.equal(started.phase, 'search')
assert.throws(() => jobs.start(topic), /采集任务进行中/)
assert.equal(jobs.latestFor('t1').id, started.id)

/* 2. 跑完：三步顺序、详情计数、部分失败标 partial */
release()
const done = await jobs.wait(started.id)
assert.deepEqual(calls, ['search', 'judge', 'pick:1', 'details:1,2'])
assert.equal(done.status, 'partial', '有一条详情失败')
assert.equal(done.phase, 'done')
assert.deepEqual(done.judge, { mode: 'rule', counts: { direct: 1, alternative: 0, irrelevant: 0 } })
assert.deepEqual([done.detail.planned, done.detail.fetched, done.detail.failed], [2, 1, 1])
assert.deepEqual(done.detail.failedIds, ['2'])
assert.ok(done.finishedAt)

/* 3. 搜索全部失败：不判定、不抓详情，记 error；锁释放后可再开 */
const failing = createTopicJobs({
  search: async () => ({ okCount: 0, failCount: 1, results: [{ status: 'fail' }] }),
  judge: async () => { throw new Error('不该被调用') },
  pickTargets: () => { throw new Error('不该被调用') },
  fetchDetails: async () => { throw new Error('不该被调用') },
})
const f = await failing.wait(failing.start(topic).id)
assert.equal(f.status, 'error')
assert.match(f.error, /搜索全部失败/)
assert.equal(failing.start(topic).status, 'running', '失败后锁已释放')

/* 4. 没有要抓的详情：直接 ok */
const quiet = createTopicJobs({
  search: async () => ({ results: [{ status: 'ok' }] }),
  judge: async () => ({ mode: 'cache', items: [], counts: {} }),
  pickTargets: () => ({ round: 'incremental', itemIds: [], fresh: [], recheck: [] }),
  fetchDetails: async () => { throw new Error('不该被调用') },
})
const q = await quiet.wait(quiet.start(topic).id)
assert.equal(q.status, 'ok')
assert.equal(q.detail.planned, 0)
assert.equal(quiet.get('nope'), null)

/* 5. onDone：成功、失败都在任务结束后调用一次；它抛错只记一行，不改任务结果 */
const finished = []
const hooked = createTopicJobs({
  search: async () => ({ results: [{ status: 'fail' }] }),
  judge: async () => ({ mode: 'cache', items: [], counts: {} }),
  pickTargets: () => ({ round: 'incremental', itemIds: [], fresh: [], recheck: [] }),
  fetchDetails: async () => ({ fetched: [], failed: [], lines: [], error: null }),
  onDone: (job, t) => {
    finished.push([job.status, t.id])
    throw new Error('IM 不可用')
  },
})
const h1 = await hooked.wait(hooked.start(topic).id)
assert.deepEqual(finished, [['error', 't1']])
assert.equal(h1.status, 'error')
assert.ok(h1.lines.includes('收尾失败：IM 不可用'))

console.log('topic-jobs-test ok')
