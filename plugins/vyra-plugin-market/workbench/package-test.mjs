import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

const steps = [
  ['workbench modules', ['--test', 'workbench/api.test.mjs', 'workbench/workbench.test.mjs']],
  ['bundle and render checks', ['test.mjs']],
]

for (const [label, args] of steps) {
  const result = spawnSync(process.execPath, args, { cwd: packageRoot, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`dsh-vyra-plugin-market: ${label} failed`)
    process.exit(result.status ?? 1)
  }
}

console.log('dsh-vyra-plugin-market: workbench checks passed')
