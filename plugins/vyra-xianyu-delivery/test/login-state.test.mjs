import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WORKER = fileURLToPath(new URL('../vendor/worker.py', import.meta.url))

/** 跑一次 worker，返回解析后的 JSON（没有 JSON 就返回原始输出）。 */
function runWorker(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn('uv', ['run', '--with', 'goofish-cli', 'python', WORKER, ...args], {
      env: { ...process.env, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8', ...env },
      windowsHide: true,
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (c) => { out += c })
    child.stderr.on('data', (c) => { err += c })
    child.on('close', () => {
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || ''
      try {
        resolve(JSON.parse(line))
      } catch {
        resolve({ __raw: out, __err: err })
      }
    })
  })
}

test('没有 cookie 时 status 报未登录，而不是假装有效', async () => {
  // 用一个空的 HOME，让 goofish-cli 找不到任何 cookies.json。
  const home = mkdtempSync(join(tmpdir(), 'xianyu-nocookie-'))
  // 真正指向一个不存在的 cookie 文件，避免读到本机真实登录态；
  // 只改 HOME 不够：goofish-cli 在 Windows 上通过 USERPROFILE / GOOFISH_COOKIES_PATH 定位。
  const r = await runWorker(['status', '{}'], {
    GOOFISH_COOKIES_PATH: join(home, 'cookies.json'),
    GOOFISH_NO_CHROME_BOOTSTRAP: '1',
  })
  if (r.__raw !== undefined) {
    assert.fail(`worker 没有返回 JSON：${r.__raw} ${r.__err}`)
  }
  assert.equal(r.ok, true, `status 命令本身必须成功：${JSON.stringify(r)}`)
  assert.equal(typeof r.data.valid, 'boolean')
  assert.ok('state' in r.data, '必须回报四态之一：ok / expired / logged_out / never')
  assert.ok(['ok', 'expired', 'logged_out', 'never'].includes(r.data.state))
  assert.equal(r.data.state, 'never', '无 cookie 时应明确是 never')
})
