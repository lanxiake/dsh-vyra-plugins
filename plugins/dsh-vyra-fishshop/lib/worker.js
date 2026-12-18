// 复用闲鱼客服插件的 vendor/worker.py（不复制）。
//
// 为什么不复制 worker.py：它是 2400 行登录/签名/风控敏感代码，复制两份必然漂移
// （登录保活、冷却、cookie 落盘都只有一份真源）。这里按相对路径引用同仓库
// vyra-xianyu-delivery 的 worker，登录态、保活、签名全部借它。
// shortcut: 若 xianyu-delivery 插件未安装/被卸载，本插件所有平台工具都会报
// 「找不到 worker」；用时先装 dsh-vyra-xianyu-delivery。
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
// plugins/dsh-vyra-fishshop/lib -> plugins/vyra-xianyu-delivery/vendor/worker.py
export const WORKER_PATH = join(here, '..', '..', 'vyra-xianyu-delivery', 'vendor', 'worker.py')

export function workerAvailable() {
  return existsSync(WORKER_PATH)
}

function execFileP(command, argv, opts) {
  return new Promise((resolve, reject) => {
    execFile(command, argv, opts, (err, stdout) => {
      if (err) {
        err.stdout = stdout
        reject(err)
        return
      }
      resolve({ stdout: String(stdout) })
    })
  })
}

export function createWorkerCli({ command = 'uv', prefix, cwd, timeout = 120000 } = {}) {
  const argvPrefix = prefix || ['run', '--with', 'goofish-cli', '--with', 'portalocker', 'python', WORKER_PATH]

  async function run(op, args = {}) {
    if (!workerAvailable()) {
      throw new Error(`找不到 worker：${WORKER_PATH}。请先安装并启用 dsh-vyra-xianyu-delivery 插件。`)
    }
    const argv = [...argvPrefix, op, JSON.stringify(args ?? {})]
    const { stdout } = await execFileP(command, argv, {
      cwd,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8', GOOFISH_NO_CHROME_BOOTSTRAP: '1' },
    })
    const text = String(stdout).trim()
    if (!text) throw new Error(`worker 无输出：${op}`)
    // worker 只打印一行 JSON，前面的日志（如果有）走 stderr。
    const line = text.split(/\r?\n/).filter(Boolean).pop()
    const json = JSON.parse(line)
    if (!json.ok) throw new Error(json.error || `worker ${op} failed`)
    return json.data
  }

  return { run }
}
