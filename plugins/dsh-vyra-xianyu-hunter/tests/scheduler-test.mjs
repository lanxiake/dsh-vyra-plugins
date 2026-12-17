// 自动采集判定自测：dueSubjects 只挑「到点的 daily/6h 对象」，manual 与非到点不碰；
// 连续失败达到上限的对象跳过。
import { cadenceMsOf, dueSubjects } from '../lib/collect.js'

const errors = []
const check = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`)
  if (!cond) errors.push(label)
}

const now = Date.now()
const DAY = 24 * 3600 * 1000
const HOUR = 3600 * 1000
const ago = (ms) => new Date(now - ms).toISOString()

check('cadence daily = 24h', cadenceMsOf('daily') === DAY)
check('cadence 6h = 6h', cadenceMsOf('6h') === 6 * HOUR)
check('cadence manual = null', cadenceMsOf('manual') === null)
check('cadence 未知 = null', cadenceMsOf('weekly') === null)

const subjects = [
  { id: 'overdue-daily', name: '到点日报', cadence: 'daily' },
  { id: 'fresh-daily', name: '刚采日报', cadence: 'daily' },
  { id: 'manual-only', name: '手动词', cadence: 'manual' },
  { id: 'overdue-6h', name: '到点六小时', cadence: '6h' },
  { id: 'fresh-6h', name: '刚采六小时', cadence: '6h' },
  { id: 'broken', name: '连续失败', cadence: 'daily' },
  { id: 'never', name: '从没采过', cadence: 'daily' },
  { id: 'disabled', name: '停用', cadence: 'daily', enabled: false },
]
const health = {
  'overdue-daily': { lastOkAt: ago(DAY + 1000), consecutiveFailures: 0 },
  'fresh-daily': { lastOkAt: ago(HOUR), consecutiveFailures: 0 },
  'overdue-6h': { lastOkAt: ago(6 * HOUR + 1000), consecutiveFailures: 0 },
  'fresh-6h': { lastOkAt: ago(HOUR), consecutiveFailures: 0 },
  broken: { lastOkAt: ago(DAY + 1000), consecutiveFailures: 3 },
}
const due = dueSubjects(subjects, now, health).map((s) => s.id)
check('只选到点的三个对象', JSON.stringify(due) === JSON.stringify(['overdue-daily', 'overdue-6h', 'never']), JSON.stringify(due))
check('manual 永不进自动采集', !due.includes('manual-only'))
check('未到点不重复采', !due.includes('fresh-daily') && !due.includes('fresh-6h'))
check('连续失败达到上限跳过', !due.includes('broken'))
check('停用对象跳过', !due.includes('disabled'))
check('从没采过视为到点', due.includes('never'))

// 空输入 / 坏输入不抛
check('空对象返回空', dueSubjects([], now, {}).length === 0)
check('非数组返回空', dueSubjects(null, now, {}).length === 0)

console.log('\n=== 结果 ===')
if (errors.length) {
  console.log('失败:', errors)
  process.exitCode = 1
} else {
  console.log('自动采集判定全部通过')
}
