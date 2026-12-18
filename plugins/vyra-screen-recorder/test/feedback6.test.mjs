/**
 * 反馈回归：工具条贴在图片 / 选区的**右下角**。
 *   1. 录屏原生工具条（lib/Overlay.cs）：右边缘与选区右边缘对齐
 *   2. 截图 / 标注编辑器工具条（src/client.body.js）：右边缘与图片右边缘对齐
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(here, '..', 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(here, '..', 'client.js'), 'utf8')
const overlay = readFileSync(path.join(here, '..', 'lib', 'Overlay.cs'), 'utf8')

test('录屏原生工具条贴选区右下角', () => {
  const start = overlay.indexOf('private void DrawBar')
  const end = overlay.indexOf('private bool HandleBarClick')
  assert.ok(start > 0 && end > start, '找不到 DrawBar')
  const drawBar = overlay.slice(start, end)
  // 右边缘与选区右边缘对齐，而不是左边缘对齐。
  assert.match(drawBar, /int barX = hole\.Right - \(int\)total/, '工具条没有右对齐到选区')
  assert.doesNotMatch(drawBar, /int barX = hole\.Left/, '工具条仍在左对齐')
  // 贴选区下沿，放不下时留在可见区域内。
  assert.match(drawBar, /int barY = hole\.Bottom \+ 10/, '工具条没有贴选区下沿')
  assert.match(drawBar, /if \(barX < 8\) barX = 8;/, '工具条没有限制在可见区域内')
})

test('截图 / 标注编辑器工具条贴图片右下角', () => {
  assert.match(source, /const imageRight = imageLeft \+ disp\.w/, '没有算出图片右边缘')
  assert.match(source, /const barRight = Math\.max\(inset, viewW - imageRight\)/, '工具条右边缘没有对齐图片')
  // 浮层工具条用 right 定位，不再用 left。
  assert.match(source, /barStyle = \{\s*left: 'auto',\s*right: Math\.round\(barRight\)/, '工具条还在用 left 定位')
  // 贴图片下沿。
  assert.match(source, /const belowTop = imageTop \+ disp\.h \+ 10/, '工具条没有贴图片下沿')
  // 构建产物同步。
  assert.ok(built.includes('right: Math.round(barRight)'), '构建产物缺少右下角定位')
})
