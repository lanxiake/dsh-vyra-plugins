// Host 层离线自测：用假 ctx 跑 apply()，再直接调 dispatchRpc 的等价路径（通过工具 execute）。

import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

/** 测试用的数据目录：默认 ~/.dsh/xianyu-hunter/data，可用 XIANYU_DATA_DIR 覆盖 */
const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const DATA =
  process.env.XIANYU_DATA_DIR ||
  resolve(process.env.DSH_HOME || join(homedir(), '.dsh'), 'xianyu-hunter', 'data')
// 目的：在装插件之前，先确认 index.js 的 6 个工具 + 状态文件 + 报告链路能跑通。
import { apply } from '../index.js'

const CONFIG = {
  dataDir: DATA,
  snapshotDir: DATA,
  inventoryFile: join(DATA, 'inventory.json'),
  collectScript: resolve(PLUGIN, 'collector', 'collect.py'),
  engineBaseUrl: 'http://127.0.0.1:8899',
  licenseWhitelist: ['MIT', 'Apache-2.0'],
}

const registered = []
const ctx = {
  logger: { info: () => {} },
  effect: (fn) => {
    const dispose = fn()
    return () => dispose?.()
  },
  inject: () => {},
  tools: {
    register: (def) => {
      registered.push(def)
      return () => {}
    },
  },
}

apply(ctx, CONFIG)

console.log('已注册工具:', registered.map((t) => t.name).join(', '))

const errors = []
const check = (label, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ' — ' + extra : ''}`)
  if (!cond) errors.push(label)
}

check('工具数量 = 5', registered.length === 5, String(registered.length))

const byName = Object.fromEntries(registered.map((t) => [t.name, t]))
const overview = await byName.xianyu_hunter_overview.execute({})
check('overview 成功', overview.ok === true, JSON.stringify(overview).slice(0, 120))
const subjects = overview.data?.subjects || []
check('对象数为正且结构完整', subjects.length > 0 && subjects.every((s) => s.id && s.name && s.type),
  subjects.map((s) => s.name).join(' | '))

const xhs = subjects.find((s) => s.id === 'kw-xhs')
check('小红书有 2 天数据', xhs?.days === 2, String(xhs?.days))
check('供给量为正', (xhs?.latest?.supply ?? 0) > 1000, String(xhs?.latest?.supply))
check('价格中位在合理区间', (xhs?.latest?.priceMedian ?? 0) > 0.5 && (xhs?.latest?.priceMedian ?? 0) < 30, String(xhs?.latest?.priceMedian))
check('想要密度为正', (xhs?.latest?.wantDensity ?? 0) > 0, String(xhs?.latest?.wantDensity))

const seller = subjects.find((s) => s.type === 'seller')
check('卖家对象存在', Boolean(seller), seller?.name)
check('卖家对象样本数 ≥1', (seller?.latest?.sampled ?? 0) >= 1, String(seller?.latest?.sampled))

const report = await byName.xianyu_hunter_report.execute({ id: 'kw-xhs' })
check('report 成功', report.ok === true)
check('report 有趋势点', Array.isArray(report.data?.trend) && report.data.trend.length === 2, String(report.data?.trend?.length))

const plan = await byName.xianyu_hunter_plan.execute({ id: 'kw-xhs' })
check('plan 成功', plan.ok === true, plan.ok ? '' : JSON.stringify(plan).slice(0, 160))
check('plan 状态 awaiting_assets', plan.data?.status === 'awaiting_assets', plan.data?.status)
check('plan 定价非写死 1.99', plan.data?.price?.entry !== 1.99, `entry=${plan.data?.price?.entry}`)
check('plan 缺素材被拒', plan.data?.validation?.ok === false, JSON.stringify(plan.data?.validation?.issues || []))

const watch = await byName.xianyu_hunter_watch.execute({ action: 'evaluate' })
check('告警求值成功', watch.ok === true, `created=${watch.data?.created}`)

console.log('\n=== 结果 ===')
if (errors.length) {
  console.log('失败:', errors.length, errors)
  process.exitCode = 1
} else {
  console.log('Host 层全部通过')
}
