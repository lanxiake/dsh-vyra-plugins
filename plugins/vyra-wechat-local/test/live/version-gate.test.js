// 版本门：4.2.2.13 已实测可用，工具结果不该再挂「未验证」告警；
// 真正的未知版本仍要告警，且告警里要如实列出两个已验证系列。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whichSync } from '../../lib/runtime.js'

const vendor = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor', 'wechat')
const UV_ARGS = ['run', '--quiet', '--python', '3.11', '--with', 'pycryptodome', '--with', 'zstandard']

const SCRIPT = [
  'import json',
  'import wechat_core as c',
  'c.wechat_exe_path = lambda: "C:/fake/Weixin.exe"',
  'out = {}',
  'for v in ("4.1.15.19", "4.2.2.13", "4.3.0.1"):',
  '    c._exe_version = lambda _p, v=v: v',
  '    ver = c.wechat_version()',
  '    out[v] = {"verified": ver["verified"], "hint": ver["hint"], "warning": c.version_warning()}',
  'print(json.dumps(out, ensure_ascii=False))',
].join('\n')

test('版本门：4.2.2.13 不再告警，未知版本仍告警并列出 4.1.15/4.2.2', (t) => {
  const uv = whichSync('uv')
  if (!uv) {
    t.skip('这台机器没有 uv，跳过版本门冒烟')
    return
  }
  const res = spawnSync(uv, [...UV_ARGS, 'python', '-c', SCRIPT], {
    cwd: vendor,
    encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    timeout: 180_000,
    windowsHide: true,
  })
  assert.equal(res.status, 0, `版本门 Python 冒烟失败：${res.error?.message ?? res.stderr ?? ''}`)
  const out = JSON.parse(String(res.stdout ?? '').trim().split(/\r?\n/u).pop())

  assert.deepEqual(out['4.1.15.19'], { verified: true, hint: '该版本已真机验证', warning: null })
  assert.deepEqual(out['4.2.2.13'], { verified: true, hint: '该版本已真机验证', warning: null })

  assert.equal(out['4.3.0.1'].verified, false)
  assert.match(out['4.3.0.1'].hint, /4\.1\.15\/4\.2\.2\.x/u)
  assert.equal(out['4.3.0.1'].warning, out['4.3.0.1'].hint)
})
