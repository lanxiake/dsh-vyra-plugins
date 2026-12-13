/**
 * `npm run test:e2e` —— 真宿主验收套件，跨 OS 接好。
 *
 * 跑的是 `test/e2e-*.mjs` 这一批**真的起宿主**的用例（其余单测不设 `DSH_PROBE=1`，
 * 所以 `node --test test/*.test.mjs` 永远不会启动宿主 —— 那个 guard 是这道分界的唯一依据）。
 *
 * ## 从 2026-12-07 起它是 `npm test` 的一部分
 *
 * 「审核」在真实团队审查里定量指出了根因：**1821 条单元用例 0 个加载真宿主**，
 * 而真正能抓住"挂错位置 / 探不到服务 / 数据源挂错组件"的那批用例不在默认门禁里。
 * 这一轮连续六次"用例全绿但真机不对"就是那个缺口的后果。
 *
 * ## 三条工程上的必需项（每条都对应一次真实的挂死/误判）
 *
 * | 需要 | 为什么 |
 * |---|---|
 * | `--test-force-exit` | 宿主留着定时器与句柄，不加这个 `node --test` 永不返回 |
 * | 每套件独立超时 | 一个套件挂死不该让整个门禁**永远**不出结论 |
 * | 缺依赖时明确跳过 | CI 上没有宿主依赖时，说清"跳过了什么"，而不是假装通过 |
 *
 * ## 逃生阀
 *
 * `DSH_SKIP_E2E=1` 显式跳过（会打印一行醒目的说明）。**不设默认跳过** ——
 * 那会让这道门禁悄悄退化成"只跑单测"，正是要修的那个问题。
 *
 * 用法：
 *   node scripts/run-e2e.mjs              # 全部
 *   node scripts/run-e2e.mjs --only multi # 只跑名字含 multi 的
 *   DSH_SKIP_E2E=1 node scripts/run-e2e.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

/** 单个套件的硬超时（毫秒）。真宿主里最慢的那套约 12 秒，给足余量。 */
const SUITE_TIMEOUT_MS = 180_000

const SUITES = [
  ['p0', 'e2e-p0.mjs', '装配 + 协议'],
  ['crud', 'e2e-crud.mjs', '面板的增删改 op 打真存储'],
  ['session-lead', 'e2e-session-lead.mjs', '认领 / 现场装工具 / 钩子兜底'],
  ['multi-bot', 'e2e-multi-bot.mjs', '建 Bot / 群聊 / @ 指定 / 并行 / 取消 / halt+resume'],
  ['model-settings', 'e2e-model-settings.mjs', '模型配置页的 op'],
  ['tool-scope', 'e2e-tool-scope.mjs', '能力工具在真宿主里的作用域'],
  ['multi-task', 'e2e-multi-task.mjs', '并发：一个 Bot 同时跑 3 条任务'],
  ['ack', 'e2e-ack.mjs', '入模确认：会话日志里的账键 → acked_at'],
]

const args = process.argv.slice(2)
const onlyIndex = args.indexOf('--only')
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : null

if (process.env.DSH_SKIP_E2E === '1') {
  console.log('')
  console.log('⚠️  DSH_SKIP_E2E=1：真宿主验收套件**被显式跳过**。')
  console.log('    这意味着"挂错位置 / 探不到服务"那一类缺陷这道门禁抓不到 ——')
  console.log('    它正是本轮六次翻车的根因。除非有明确理由，不要长期开着这个开关。')
  console.log('')
  process.exit(0)
}

const selected = SUITES.filter(([name, file]) => {
  if (only !== null && !name.includes(only) && !file.includes(only)) return false
  return existsSync(join(root, 'test', file))
})

if (selected.length === 0) {
  console.error('没有找到要跑的 e2e 套件（--only 过滤太严，或者 test/e2e-*.mjs 都不在）')
  process.exit(1)
}

console.log(`\n真宿主验收：${selected.length} 个套件（每套上限 ${SUITE_TIMEOUT_MS / 1000}s）\n`)

const failures = []
const skipped = []
for (const [name, file, purpose] of selected) {
  const path = join(root, 'test', file)
  const started = Date.now()
  process.stdout.write(`  ${name.padEnd(16)} `)
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-force-exit', path],
    {
      stdio: 'pipe',
      encoding: 'utf8',
      timeout: SUITE_TIMEOUT_MS,
      env: { ...process.env, DSH_PROBE: '1' },
    },
  )
  const elapsed = ((Date.now() - started) / 1000).toFixed(1)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`

  if (result.error !== undefined && result.error.code === 'ETIMEDOUT') {
    console.log(`✖ 超时（${SUITE_TIMEOUT_MS / 1000}s，${purpose}）`)
    failures.push({ name, reason: `超过 ${SUITE_TIMEOUT_MS / 1000}s 仍未结束` })
    continue
  }
  if (result.error !== undefined) {
    console.log(`✖ 起不来：${result.error.message}`)
    failures.push({ name, reason: result.error.message })
    continue
  }
  if ((result.status ?? 1) === 0) {
    console.log(`✔ ${elapsed}s`)
    continue
  }
  // 缺依赖（宿主没装好）与真失败要分开报：前者是环境，后者是代码。
  if (/Cannot find (module|package)|ERR_MODULE_NOT_FOUND/u.test(output)) {
    console.log(`⊘ 跳过（宿主依赖缺失）`)
    skipped.push({ name, reason: '宿主依赖缺失（Cannot find module）' })
    continue
  }
  console.log(`✖ 失败（${elapsed}s）`)
  failures.push({ name, reason: '套件内有失败用例', output })
}

console.log('')
if (skipped.length > 0) {
  console.log(`⊘ 跳过 ${skipped.length} 个套件（这些覆盖面**没有**被验证）：`)
  for (const item of skipped) console.log(`    ${item.name}：${item.reason}`)
}
if (failures.length > 0) {
  console.log(`✖ ${failures.length} 个套件失败：`)
  for (const item of failures) {
    console.log(`\n=== ${item.name}：${item.reason}`)
    if (item.output !== undefined) {
      // 只印最后 40 行：够看清断言，又不淹掉后面的套件。
      const tail = item.output.trimEnd().split(/\r?\n/u).slice(-40).join('\n')
      console.log(tail)
    }
  }
  process.exit(1)
}
console.log(`✔ 真宿主验收全部通过（${selected.length - skipped.length}/${selected.length}）`)
process.exit(0)