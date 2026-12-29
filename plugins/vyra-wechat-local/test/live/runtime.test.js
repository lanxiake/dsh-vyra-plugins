// 侧车解释器选择：默认 uv 运行时必须避开「Python 3.12 + pilk 需要 MSVC 编译」的坑。
// Windows 上 pilk 只发布到 cp311 的 wheel；3.12 会在 uv 安装依赖阶段就失败，
// 整个侧车起不来（在 DSH 0.4 安装验证时实际踩到）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveRuntime, whichSync } from '../../lib/runtime.js'

const uv = whichSync('uv')
const skip = !uv ? '这台机器没有 uv（装好后才跑默认运行时检查）' : false

test('默认 uv 运行时固定 Python 3.11，并带齐读取与语音依赖', { skip }, () => {
  const runtime = resolveRuntime()
  assert.equal(runtime.source, 'uv')
  const pythonIndex = runtime.args.indexOf('--python')
  assert.ok(pythonIndex >= 0, '要显式指定 Python 版本')
  assert.equal(runtime.args[pythonIndex + 1], '3.11')
  for (const name of ['pycryptodome', 'zstandard', 'pilk', 'sherpa-onnx', 'numpy']) {
    assert.ok(runtime.args.includes(name), `缺少依赖 ${name}`)
  }
})

test('配置了 pythonPath：完全交给调用方，不再拼 uv 参数', () => {
  const runtime = resolveRuntime({ pythonPath: 'C:/Python311/python.exe', pythonArgs: ['-X', 'utf8'] })
  assert.equal(runtime.source, 'config')
  assert.equal(runtime.command, 'C:/Python311/python.exe')
  assert.deepEqual(runtime.args, ['-X', 'utf8', '-u', 'vyra_sidecar.py'])
})
