/**
 * `npm run test:e2e` — the real-Host acceptance suite, wired for every OS.
 *
 * Runs **both** real-Host files: `e2e-p0.mjs` (assembly + protocol) and `e2e-crud.mjs` (the
 * panel's create/edit/delete ops against the real store). Each exits 0 by itself unless
 * `DSH_PROBE=1` is set (that guard is what keeps `node --test test/*.test.mjs` from ever booting a
 * Host). Inline `DSH_PROBE=1 node …` works on POSIX shells but not in cmd/PowerShell, so the
 * variable is set here for the child process.
 *
 * `--test-force-exit` is required: the Host leaves timers and handles behind, and without it
 * `node --test` never returns from the run.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const suites = [
  join(here, '..', 'test', 'e2e-p0.mjs'),
  join(here, '..', 'test', 'e2e-crud.mjs'),
  join(here, '..', 'test', 'e2e-session-lead.mjs'),
  // 多 Bot 全链路：建 Bot / 群聊对话 / @ 指定 / 并行 / 取消 / halt+resume / 异常路径。
  join(here, '..', 'test', 'e2e-multi-bot.mjs'),
  // 模型配置页的 op（目录 / 默认模型 / 新建 Bot 仍是「跟随宿主」）。
  join(here, '..', 'test', 'e2e-model-settings.mjs'),
  // 能力工具在真宿主里的作用域（成员拿不拿得到 read / write / grep…）。
  join(here, '..', 'test', 'e2e-tool-scope.mjs'),
  // P2 并发：一个 Bot 同时跑 3 条任务 / 问进度 / 取消第 3 条。
  join(here, '..', 'test', 'e2e-multi-task.mjs'),
]

let status = 0
for (const suite of suites) {
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-force-exit', suite],
    { stdio: 'inherit', env: { ...process.env, DSH_PROBE: '1' } },
  )
  if (result.error !== undefined) {
    console.error(`无法启动 e2e：${result.error.message}`)
    process.exit(1)
  }
  // 两个文件都跑完再下结论：一个挂掉不该掩盖另一个的结果。
  if ((result.status ?? 1) !== 0) status = result.status ?? 1
}
process.exit(status)
