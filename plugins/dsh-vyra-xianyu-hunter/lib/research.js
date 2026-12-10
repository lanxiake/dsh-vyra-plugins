/**
 * AI 深度研究：用户一句自然语言需求 → AI 理解拆词 → 多轮搜索 → 去重筛选 → 汇总报告。
 *
 * 设计要点：
 *   1. 后台跑。startResearch() 立刻返回 jobId，实际流程异步执行，进度写在 job 里供轮询。
 *   2. AI 决定搜什么。搜索词不是代码拆的，是模型理解需求后给的，每个词必须带理由。
 *   3. 数据不浪费。三个词命中的商品全部保留，按 itemId 去重，记录被几个词命中。
 *   4. 没有 AI 就直接拒绝，不退回纯代码流程——用户要的就是 AI 理解能力。
 *   5. 结果落盘 markdown，关掉弹窗也能找回。
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/** 最多搜几个词（用户定的硬上限） */
export const MAX_KEYWORDS = 3
/** 单个 job 保留多久（毫秒），超过就清掉 */
export const JOB_TTL_MS = 2 * 60 * 60 * 1000

const STEPS = [
  { id: 'understand', label: '理解需求' },
  { id: 'search', label: '搜索商品' },
  { id: 'dedupe', label: '合并去重' },
  { id: 'analyze', label: '生成洞察与方案' },
]

let seq = 0

/**
 * 研究任务管理：状态放内存 + 落盘，避免刷新丢失。
 */
export function createResearchStore({ dataDir }) {
  const dir = join(dataDir, 'research')
  const jobsFile = join(dir, 'jobs.json')
  const jobs = new Map()

  const persist = () => {
    try {
      mkdirSync(dir, { recursive: true })
      const items = [...jobs.values()].map((j) => ({
        id: j.id,
        need: j.need,
        status: j.status,
        step: j.step,
        log: j.log,
        startedAt: j.startedAt,
        finishedAt: j.finishedAt,
        error: j.error,
        reportFile: j.reportFile,
      }))
      writeFileSync(jobsFile, `${JSON.stringify({ items }, null, 2)}\n`, 'utf8')
    } catch {
      /* 落盘失败不影响运行 */
    }
  }

  // 启动时恢复未完成/最近的任务，让刷新后还能看到
  try {
    if (existsSync(jobsFile)) {
      const saved = JSON.parse(readFileSync(jobsFile, 'utf8'))
      for (const j of saved?.items || []) {
        if (j && j.id) jobs.set(j.id, { ...j, running: false })
      }
    }
  } catch {
    /* 坏文件忽略 */
  }

  return {
    dir,
    create(need) {
      seq += 1
      const id = `r${Date.now().toString(36)}${seq}`
      const job = {
        id,
        need,
        status: 'running',
        step: 'understand',
        log: STEPS.map((s) => ({ id: s.id, label: s.label, state: 'pending', detail: '' })),
        startedAt: new Date().toISOString(),
        finishedAt: '',
        error: '',
        reportFile: '',
        data: null,
        running: true,
      }
      jobs.set(id, job)
      persist()
      return job
    },
    get(id) {
      return jobs.get(id) || null
    },
    list() {
      return [...jobs.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    },
    update(id, patch) {
      const job = jobs.get(id)
      if (!job) return null
      Object.assign(job, patch)
      persist()
      return job
    },
    setStep(id, stepId, state, detail) {
      const job = jobs.get(id)
      if (!job) return null
      job.step = stepId
      const row = job.log.find((r) => r.id === stepId)
      if (row) {
        row.state = state
        if (detail !== undefined) row.detail = detail
      }
      persist()
      return job
    },
    /** 只返回给前端的字段，不含原始 data（太大） */
    publicOf(id) {
      const job = jobs.get(id)
      if (!job) return null
      return {
        id: job.id,
        need: job.need,
        status: job.status,
        step: job.step,
        log: job.log,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        error: job.error,
        reportFile: job.reportFile,
        progress: (() => {
          const done = job.log.filter((r) => r.state === 'done' || r.state === 'fail' || r.state === 'skip').length
          return Math.round((done / job.log.length) * 100)
        })(),
      }
    },
    cleanup() {
      const now = Date.now()
      for (const [id, job] of jobs) {
        const at = Date.parse(job.startedAt || '') || 0
        if (now - at > JOB_TTL_MS && !job.running) jobs.delete(id)
      }
      persist()
    },
  }
}

/* ------------------------------------------------------------------ *
 * Prompt 构造
 * ------------------------------------------------------------------ */

/** 第一步：让 AI 理解需求并给出最多 3 个搜索词，每个词必须带理由 */
export function buildUnderstandMessages(need) {
  const system = [
    '你是闲鱼选品研究员。用户会用一句自然语言说他「想在闲鱼上卖什么」或「想找什么商品」。',
    '你的任务：把这句话拆成最多 3 个可以在闲鱼搜索框里直接输入的关键词。',
    '',
    '硬性要求：',
    `1. 关键词最多 ${MAX_KEYWORDS} 个，宁少勿多。只给 1 个也行。`,
    '2. 每个关键词必须是闲鱼真实搜索到的说法，不要造词。',
    '3. 关键词之间要有差异：可以是一个直白词、一个换个说法的词、一个相邻需求词。',
    '4. 每个词必须写清楚「为什么搜这个词」——不能只列词。',
    '5. 明确列出要排除的东西（例如搜工具时排除课程、会员充值）。',
    '',
    '只输出 JSON：',
    '{"核心需求":"一句话概括","目标买家":"谁会买","搜索词":[{"词":"...","理由":"...","优先级":1}],"排除项":["..."]}',
  ].join('\n')
  const user = `用户的需求：「${need}」`
  return { system, user }
}

/** 最后一步：拿全部去重后的数据，产出洞察与方案 */
export function buildReportMessages(need, understood, keywords, items, comparisons) {
  const compact = items.slice(0, 60).map((it) => ({
    词: it.hitKeywords.join('/'),
    标题: String(it.title || '').slice(0, 50),
    价格: it.price,
    想要: it.want,
    卖家: it.seller,
    地区: it.region,
    相关: it.relevant ? '是' : '否',
  }))

  const system = [
    '你是闲鱼选品研究员。用户给了需求，你已经有搜索结果和统计。',
    '任务：写出一份可执行的选品报告。',
    '',
    '严格规则：',
    '1. 每一条结论都必须引用具体数字（来自给你的统计），不能编造。',
    '2. 如果数据不足以下结论（例如样本太少），直接说「数据不足」，不要猜。',
    '3. 不要推荐任何违规内容（盗版、破解、账号交易、会员代充）。',
    '4. 价格建议要给出区间，并说明依据。',
    '',
    '输出格式（纯 Markdown，不要代码块包裹）：',
    '## 结论',
    '（3-5 句话，说清楚这个需求值不值得做）',
    '',
    '## 关键洞察',
    '（分条，每条一句话结论 + 括号里的数据依据）',
    '',
    '## 选品建议',
    '（建议主攻哪个关键词、定价区间、标题要点、卖点）',
    '',
    '## 风险提示',
    '（做这个赛道要注意什么）',
  ].join('\n')

  const user = [
    `用户需求：「${need}」`,
    `AI 理解：${JSON.stringify(understood)}`,
    '',
    '各搜索词的统计：',
    JSON.stringify(keywords, null, 1),
    '',
    '去重后的商品样本（最多 60 条）：',
    JSON.stringify(compact, null, 1),
    '',
    '跨词对比：',
    JSON.stringify(comparisons, null, 1),
  ].join('\n')

  return { system, user }
}

/* ------------------------------------------------------------------ *
 * 工具
 * ------------------------------------------------------------------ */

/** 从模型输出里抠 JSON，容忍 ```json 包裹和前后废话 */
export function parseJsonBlock(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1).replace(/```json|```/g, '').trim())
  } catch {
    return null
  }
}

/** 校正 AI 给的搜索词：去重、限 3 个、按优先级排 */
export function normalizeKeywords(input) {
  const list = Array.isArray(input) ? input : []
  const seen = new Set()
  const out = []
  for (const raw of list) {
    const word = String(raw?.词 || raw?.word || raw || '').trim()
    if (!word || seen.has(word)) continue
    seen.add(word)
    out.push({
      word,
      reason: String(raw?.理由 || raw?.reason || '').trim(),
      priority: Number(raw?.优先级 ?? raw?.priority ?? out.length + 1) || out.length + 1,
    })
  }
  out.sort((a, b) => a.priority - b.priority)
  return out.slice(0, MAX_KEYWORDS)
}

/**
 * 合并多个搜索词的结果并去重。
 * 同一 itemId 只留一条，记录被哪些词命中——命中越多说明越靠近需求核心。
 */
export function dedupeItems(lists) {
  const map = new Map()
  for (const { keyword, items } of lists) {
    for (const it of items || []) {
      const id = String(it.itemId || it.item_id || '')
      if (!id) continue
      const exist = map.get(id)
      if (exist) {
        if (!exist.hitKeywords.includes(keyword)) exist.hitKeywords.push(keyword)
        // 保留信息更全的那份（想要数/价格可能某个词返回得全）
        if (exist.want === null && it.want != null) exist.want = it.want
        if (exist.price === null && it.price != null) exist.price = it.price
      } else {
        map.set(id, {
          itemId: id,
          title: it.title,
          price: it.price ?? null,
          want: it.want ?? null,
          seller: it.seller || '',
          region: it.region || '',
          url: it.url || '',
          rank: it.rank ?? null,
          originalPrice: it.original_price ?? null,
          badge: it.badge || '',
          hitKeywords: [keyword],
          relevant: true,
          reason: '',
        })
      }
    }
  }
  const all = [...map.values()]
  for (const it of all) it.hitCount = it.hitKeywords.length
  // 命中词多的排前面，其次按想要数
  all.sort((a, b) => b.hitCount - a.hitCount || (b.want || 0) - (a.want || 0))
  return all
}

/** 生成 markdown 报告文件内容 */
export function renderReportMarkdown({ need, understood, keywords, items, comparisons, aiText, at }) {
  const lines = []
  lines.push(`# 闲鱼深度研究：${need}`)
  lines.push('')
  lines.push(`- 生成时间：${at}`)
  lines.push(`- 搜索词：${keywords.map((k) => k.word).join(' / ')}`)
  lines.push(`- 去重后样本：${items.length} 条（相关 ${items.filter((i) => i.relevant).length} 条）`)
  lines.push('')
  if (aiText) {
    lines.push(aiText.trim())
    lines.push('')
  }
  lines.push('## 搜索词对比')
  lines.push('')
  lines.push('| 搜索词 | 供给量 | 样本 | 相关 | 价格中位 | 想要密度 |')
  lines.push('|---|---|---|---|---|---|')
  for (const c of comparisons) {
    lines.push(`| ${c.word} | ${c.supply ?? '—'} | ${c.sampled ?? '—'} | ${c.relevant ?? '—'} | ${c.priceMedian ?? '—'} | ${c.wantDensity ?? '—'} |`)
  }
  lines.push('')
  lines.push('## 样本商品（按命中词数排序）')
  lines.push('')
  lines.push('| # | 标题 | 价格 | 想要 | 卖家 | 命中词 |')
  lines.push('|---|---|---|---|---|---|')
  items.slice(0, 50).forEach((it, i) => {
    lines.push(`| ${i + 1} | ${String(it.title || '').slice(0, 40).replace(/\|/g, '/')} | ${it.price ?? '—'} | ${it.want ?? '—'} | ${it.seller || '—'} | ${it.hitCount} |`)
  })
  lines.push('')
  return lines.join('\n')
}
