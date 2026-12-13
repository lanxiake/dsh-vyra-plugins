/**
 * 回归测试：采集参数必须显式带 --data-dir。
 *
 * 背景：曾经 collect.py 不传 --data-dir 时会退回「脚本同级 data/」，
 * 而插件读的是配置里的 snapshotDir，两处错开——表现为「搜到了却读不到」，
 * 界面显示「没有搜到商品」，但命令行手动跑完全正常。这个 bug 很难从现象反推，
 * 所以用测试钉死：只要哪天有人把 --data-dir 从 argv 里删掉，这里立刻红。
 */
import { buildArgvForTest } from '../lib/collect.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

const argv = buildArgvForTest(
  { collectScript: 'C:/x/collector/collect.py', dataDir: 'C:/data' },
  ['关键词A', '关键词B'],
  30,
)

check('argv 含 --data-dir', argv.includes('--data-dir'), argv.join(' '))
check('--data-dir 后面是数据目录', argv[argv.indexOf('--data-dir') + 1] === 'C:/data')
check('关键词在 --data-dir 之后', argv.indexOf('关键词A') > argv.indexOf('--data-dir'))
check('带 --limit', argv.includes('--limit') && argv[argv.indexOf('--limit') + 1] === '30')

// 只给 snapshotDir 也要能工作
const argv2 = buildArgvForTest(
  { collectScript: 'C:/x/collect.py', snapshotDir: 'C:/snap' },
  ['kw'],
  10,
)
check('回退到 snapshotDir', argv2.includes('--data-dir') && argv2[argv2.indexOf('--data-dir') + 1] === 'C:/snap')

// 两者都缺时不塞空参数
const argv3 = buildArgvForTest({ collectScript: 'C:/x/collect.py' }, ['kw'], 10)
check('无数据目录时不塞空 --data-dir', !argv3.includes('--data-dir'), argv3.join(' '))

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
