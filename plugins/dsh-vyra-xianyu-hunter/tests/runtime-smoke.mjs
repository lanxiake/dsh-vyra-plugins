// 运行时冒烟：告警求值 / 节流 / 证据校验 / 采集锁，全部离线可跑。
import { evaluate, dueAlerts, formatImText, dispatch } from '../lib/watch.js'
import { verifyEvidence, buildMessages, ask, resetCache, HISTORY_LIMIT } from '../lib/ai.js'
import { cooldownLeftMs, healthOf, isRunning } from '../lib/collect.js'

const errors = []
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ' — ' + extra : ''}`)
  if (!cond) errors.push(label)
}

/* ---------- watch ---------- */
const report = {
  subjectId: 'kw-xhs',
  latest: { day: '2026-12-09', supply: 5818, priceMedian: 1.88, wantDensity: 98.12, wantTotal: 2551 },
  opportunity: { score: 67 },
}

const rule = { id: 'w1', subjectId: 'kw-xhs', metric: 'wantDensity', op: '>=', threshold: 90, channels: ['panel', 'im'] }
check('evaluate 命中', evaluate(rule, report) === true)
check('evaluate 未命中', evaluate({ ...rule, threshold: 200 }, report) === false)
check('null 指标不触发', evaluate({ ...rule, metric: 'score' }, { ...report, opportunity: { score: null } }) === false)

const now = Date.now()
const fresh = [{ ...rule, lastFiredAt: '' }]
const first = dueAlerts([...fresh], new Map([['kw-xhs', report]]), now, 360)
check('首次触发 1 条', first.length === 1, JSON.stringify(first[0]?.title || ''))
const again = dueAlerts(first, new Map([['kw-xhs', report]]), now + 60 * 60 * 1000, 360)
check('1 小时后被节流', again.length === 0, `len=${again.length}`)
const after6h = dueAlerts([{ ...rule, lastFiredAt: String(now) }], new Map([['kw-xhs', report]]), now + 6 * 60 * 60 * 1000 + 1000, 360)
check('6 小时后重新触发', after6h.length === 1)

const alert = {
  id: 'a1', watchId: 'w1', subjectId: 'kw-xhs', level: 'warn',
  title: '小红书下载 · 想要密度越过阈值', detail: '密度 98.12，阈值 90',
  channels: ['panel', 'im'], firedAt: new Date().toISOString(),
}
const text = formatImText(alert, { name: '小红书下载' })
check('IM 文案四段齐全', ['【闲鱼猎手】', '指标：', '依据：', '时间：'].every((k) => text.includes(k)), text.replace(/\n/g, ' | ').slice(0, 80))

const disp = await dispatch({ alerts: [alert], sendIm: async () => {} })
check('dispatch 双通道计数', disp.panel === 1 && disp.im === 1, JSON.stringify(disp))
const dispFail = await dispatch({ alerts: [alert], sendIm: async () => { throw new Error('no im') } })
check('IM 失败不阻断', dispFail.failed === 1 && dispFail.panel === 1, JSON.stringify(dispFail))

/* ---------- ai ---------- */
check('证据校验通过', verifyEvidence([{ metric: 'wantDensity', value: 98.12 }], report) === true)
check('证据校验容差内', verifyEvidence([{ metric: 'wantDensity', value: 98.19 }], report) === true)
check('证据超差被拒', verifyEvidence([{ metric: 'wantDensity', value: 120 }], report) === false)
check('未知指标被拒', verifyEvidence([{ metric: 'madeUp', value: 1 }], report) === false)
check('历史截断到 4 轮', buildMessages({
  subject: { name: '小红书下载' }, report, question: '值不值得上？',
  history: Array.from({ length: 9 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` })),
}).length <= HISTORY_LIMIT + 2)

resetCache()
const noLlm = await ask({ get: () => null }, { subject: { name: 'x' }, report, question: 'q' })
check('无 llm 服务降级', noLlm.ok === false && noLlm.degraded === 'no_llm', JSON.stringify(noLlm).slice(0, 80))

/* ---------- collect ---------- */
check('未运行时锁空闲', isRunning() === false)
const health = healthOf({ lastOkAt: '2026-12-09T10:00:00Z', lastError: 'timeout', consecutiveFailures: 2 })
check('健康字段完整', 'lastOkAt' in health && 'lastError' in health && 'consecutiveFailures' in health)
check('冷却函数可调用', typeof cooldownLeftMs === 'function')

console.log('\n=== 结果 ===')
if (errors.length) {
  console.log('失败:', errors.length, errors)
  process.exitCode = 1
} else {
  console.log('运行时层全部通过')
}
