/**
 * 课题采集任务：搜索 → 判定 → 详情 三步在后台跑，前端拿 jobId 轮询进度。
 *
 * - 同一时刻只跑一个任务（采集器是浏览器自动化，串行）；第二个请求直接报错，不排队。
 * - 任务只存内存，保留最近 MAX_JOBS 个；宿主重启后丢失无妨，数据本身已落盘。
 * - 三步的具体实现由调用方注入，这里只管编排与状态，方便用假函数测试。
 */

export const MAX_JOBS = 20

/**
 * @param {object} deps
 * @param {(topic) => Promise<{results?: Array<{status:string}>, okCount?: number, failCount?: number}>} deps.search 搜索课题内启用的词
 * @param {(topic) => Promise<{mode:string, items:Array, counts:object}>} deps.judge 三分类
 * @param {(topic, items:Array) => {round:string, itemIds:string[], fresh:string[], recheck:string[]}} deps.pickTargets 选详情
 * @param {(itemIds:string[], onProgress:Function) => Promise<{fetched:string[], failed:Array, lines:string[], error:string|null}>} deps.fetchDetails 抓详情
 * @param {() => number} [deps.now]
 */
export function createTopicJobs({ search, judge, pickTargets, fetchDetails, now = () => Date.now() }) {
  const jobs = new Map()
  let seq = 0
  let active = null
  const iso = () => new Date(now()).toISOString()

  /** 对外只给拷贝，避免调用方改到内部状态 */
  const view = (job) => (job ? JSON.parse(JSON.stringify(job)) : null)

  /** 跑完三步；任何一步抛错都记到 job.error，不向外抛 */
  async function run(job, topic) {
    try {
      const searched = await search(topic)
      const results = Array.isArray(searched?.results) ? searched.results : []
      job.search = { okCount: searched?.okCount ?? 0, failCount: searched?.failCount ?? 0, results }
      if (results.length && !results.some((r) => r.status === 'ok' || r.status === 'partial')) {
        throw new Error('搜索全部失败，本轮不判定、不抓详情')
      }
      job.phase = 'judge'
      const judged = await judge(topic)
      job.judge = { mode: judged.mode, counts: judged.counts }
      job.phase = 'detail'
      const plan = pickTargets(topic, judged.items || [])
      job.detail = { round: plan.round, planned: plan.itemIds.length, fresh: plan.fresh.length, recheck: plan.recheck.length, fetched: 0, failed: 0, failedIds: [], error: null }
      if (plan.itemIds.length) {
        const res = await fetchDetails(plan.itemIds, (p) => {
          job.detail.fetched = p.fetched
          job.detail.failed = p.failed
        })
        job.detail.fetched = res.fetched.length
        job.detail.failed = res.failed.length
        job.detail.failedIds = res.failed.map((f) => f.itemId)
        job.detail.error = res.error || null
        job.lines.push(...(res.lines || []))
      }
      const searchPartial = results.some((r) => r.status !== 'ok' && r.status !== 'skipped')
      job.status = searchPartial || job.detail.failed || job.detail.error ? 'partial' : 'ok'
      job.phase = 'done'
    } catch (err) {
      job.status = 'error'
      job.error = String(err?.message || err)
    } finally {
      job.finishedAt = iso()
    }
  }

  return {
    /**
     * 开始一个任务，立即返回任务快照（status = running）。
     * @throws 已有任务在跑
     */
    start(topic) {
      if (active) throw new Error(`采集任务进行中（${active.topicName}），等它结束再试`)
      seq += 1
      const job = {
        id: `job-${now().toString(36)}-${seq}`,
        topicId: topic.id,
        topicName: topic.need,
        status: 'running',
        phase: 'search',
        startedAt: iso(),
        finishedAt: null,
        search: null,
        judge: null,
        detail: null,
        lines: [],
        error: null,
      }
      jobs.set(job.id, job)
      while (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value)
      active = job
      job.done = run(job, topic).finally(() => {
        active = null
      })
      return view({ ...job, done: undefined })
    },
    /** 按 jobId 取快照；没有返回 null */
    get(jobId) {
      const job = jobs.get(String(jobId || ''))
      return job ? view({ ...job, done: undefined }) : null
    },
    /** 某课题最近一个任务（进入采集页时恢复轮询用） */
    latestFor(topicId) {
      const list = [...jobs.values()].filter((j) => j.topicId === topicId)
      const job = list[list.length - 1]
      return job ? view({ ...job, done: undefined }) : null
    },
    /** 测试用：等某个任务跑完 */
    async wait(jobId) {
      const job = jobs.get(String(jobId || ''))
      if (job) await job.done
      return this.get(jobId)
    },
  }
}
