/**
 * `npm run test:e2e` — the real-Host acceptance suite, wired for every OS.
 *
 * `test/e2e-p0.mjs` exits 0 by itself unless `DSH_PROBE=1` is set (that guard is what keeps
 * `node --test test/*.test.mjs` from ever booting a Host). Inline `DSH_PROBE=1 node …` works on
 * POSIX shells but not in cmd/PowerShell, so the variable is set here for the child process.
 *
 * `--test-force-exit` is required: the Host leaves timers and handles behind, and without it
 * `node --test` never returns from the run.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const suite = join(here, '..', 'test', 'e2e-p0.mjs')

const result = spawnSync(
  process.execPath,
  ['--test', '--test-force-exit', suite],
  { stdio: 'inherit', env: { ...process.env, DSH_PROBE: '1' } },
)

if (result.error !== undefined) {
  console.error(`无法启动 e2e：${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
