// 集成冒烟：用真实快照跑一遍指标 → 报告 → 方案，验证契约是否真的对齐。
import { createSnapshots } from '../lib/store.js'
import { summarizeSnapshot, buildReport } from '../lib/metrics.js'
import { normalizeSubject, subjectDataQuality } from '../lib/subject.js'
import { buildPlan, validateDraft } from '../lib/plan.js'

import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

/** 测试用的数据目录：默认 ~/.dsh/xianyu-hunter/data，可用 XIANYU_DATA_DIR 覆盖 */
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const DATA =
  process.env.XIANYU_DATA_DIR ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'xianyu-hunter', 'data')
const snaps = createSnapshots({ dir: DATA })

const meta = snaps.meta()
console.log('快照目录:', meta.dir, '| 文件数:', meta.files, '| 天数:', meta.days)

const keyword = '小红书下载'
const payloads = snaps.forKeyword(keyword)
console.log('payloads:', payloads.length, '天')

const summaries = payloads.map((p) => summarizeSnapshot(p))
const subject = normalizeSubject({ id: 'kw-xhs', type: 'keyword', name: keyword })

const inventory = [
  { package: '01_XHS-Downloader_13k', license: '待核', risk: 'low' },
  { package: '11_Auto-Redbook-Skills_2k', license: 'MIT', risk: 'low' }
]

const report = buildReport(subject.id, summaries, inventory)
report.dataQuality = subjectDataQuality(report, subject)

console.log('\n=== 报告 ===')
console.log('days:', report.days)
console.log('latest:', JSON.stringify(report.latest))
console.log('changes:', JSON.stringify(report.changes))
console.log('opportunity:', JSON.stringify(report.opportunity))
console.log('dataQuality:', JSON.stringify(report.dataQuality))

const plan = buildPlan({ subject, report, inventory, licenseWhitelist: ['MIT', 'Apache-2.0'] })
console.log('\n=== 方案 ===')
console.log('status:', plan.status, '| missingAssets:', JSON.stringify(plan.missingAssets))
console.log('price:', JSON.stringify(plan.price))
console.log('titles:', JSON.stringify(plan.titles))
console.log('compliance:', JSON.stringify(plan.compliance))
console.log('draft:', JSON.stringify(plan.draft, null, 0))

const v1 = validateDraft(plan, (p) => Boolean(p) && !String(p).includes('<'))
console.log('validate(占位符):', JSON.stringify(v1))
const v2 = validateDraft({ ...plan, draft: { ...plan.draft, images: ['C:/tmp/a.png'] } }, () => true)
console.log('validate(真实路径):', JSON.stringify(v2))

/* ---------------- 断言 ---------------- */
const errors = []
const eq = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) errors.push(`${label}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
  console.log(`${ok ? '✓' : '✗'} ${label} = ${JSON.stringify(actual)}`)
}
const checkRange = (label, actual, lo, hi) => {
  const ok = typeof actual === 'number' && actual >= lo && actual <= hi
  if (!ok) errors.push(`${label}: 期望 ${lo}-${hi}，实际 ${actual}`)
  console.log(`${ok ? 'OK ' : 'XX '} ${label} = ${actual}`)
}

const near = (label, actual, expected, tol = 0.02) => {
  const ok = typeof actual === 'number' && Math.abs(actual - expected) <= tol
  if (!ok) errors.push(`${label}: 期望 ≈${expected}，实际 ${actual}`)
  console.log(`${ok ? '✓' : '✗'} ${label} = ${actual}`)
}

// 断言用「区间」而不是写死数值：快照每天在更新，钉死 5818 会让测试在数据刷新后误报
eq('天数', report.days, 2)
checkRange('供给量为正且合理', report.latest?.supply, 1000, 200000)
checkRange('价格中位在 0.5–30 之间', report.latest?.priceMedian, 0.5, 30)
checkRange('想要密度为正', report.latest?.wantDensity, 1, 500)
eq('status', plan.status, 'awaiting_assets')
eq('validate 占位符被拒', v1.ok, false)
eq('validate 真实路径通过', v2.ok, true)
eq('draft 无缺字段', Object.keys(plan.draft).filter((k) => !['title','desc','images','price','original_price','delivery','post_price','cat_id'].includes(k)).length, 0)

console.log('\n=== 结果 ===')
if (errors.length) {
  console.log('失败项:', errors.length)
  for (const e of errors) console.log(' -', e)
  process.exitCode = 1
} else {
  console.log('全部通过')
}
