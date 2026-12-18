/**
 * 第三轮反馈回归：
 *   1. 移除截图浮层与设置里的「隐藏 DSH 界面」
 *   2. 选区之外压暗、选区保持原样（标注阶段也保持）
 *   3. 设置页真正渲染出各张卡片，并主动回到顶部
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(here, '..', 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(here, '..', 'client.js'), 'utf8')

test('截图不再有「隐藏 DSH 界面」', () => {
  assert.doesNotMatch(source, /hideDshOnShot/, '设置里仍有「隐藏 DSH」项')
  assert.doesNotMatch(source, /toggleHideDsh/, '浮层里仍有切换按钮')
  assert.doesNotMatch(source, /vsr-shot-hide/, '仍残留隐藏按钮样式')
  assert.doesNotMatch(source, /&hideDsh=1/, '抓图仍会带隐藏参数')
})

test('选区之外压暗，选区本身保持原亮度', () => {
  // 遮罩先用四条边压暗选区外面，选区那一块不动——整图变暗是错的。
  const dimAt = source.indexOf('ctx.fillStyle = \'rgba(0,0,0,\' + DIM_ALPHA + \')\'')
  assert.ok(dimAt > 0, '缺少"压暗选区之外"的绘制')
  const dimBlock = source.slice(dimAt, dimAt + 500)
  assert.match(dimBlock, /ctx\.fillRect\(0, 0, sel\.x, disp\.h\)/, '左侧没有压暗')
  assert.match(dimBlock, /ctx\.fillRect\(sel\.x \+ sel\.w, 0/, '右侧没有压暗')
  assert.match(dimBlock, /ctx\.fillRect\(sel\.x, 0, sel\.w, sel\.y\)/, '上方没有压暗')
  assert.match(dimBlock, /ctx\.fillRect\(sel\.x, sel\.y \+ sel\.h, sel\.w/, '下方没有压暗')
  // 标注要在遮罩之后画，否则笔画会被压暗。
  const strokeAt = source.indexOf('for (const stroke of strokes) drawStroke(ctx, stroke)')
  assert.ok(strokeAt > dimAt, '标注必须在遮罩之后绘制')
  // 标注阶段也要保持压暗；录屏稿（isRegion）同样要压暗——它以前被排除在
  // 外，结果框选时整块屏幕都被蒙上一层，用户看不出框的是哪一块。
  // 还没有选区（刚进浮层，用户没拖）时整屏压暗，和标准截图工具一致。
  assert.match(source, /DIM_ALPHA[\s\S]{0,300}if \(sel\) \{/, '选区外没有压暗')
  assert.match(source, /\} else \{\s*ctx\.fillRect\(0, 0, disp\.w, disp\.h\)/, '没有选区时整屏没有压暗')
})

test('设置页渲染出各张卡片', () => {
  for (const title of ['存储位置', '录制', '快捷键', '文字识别', '文件']) {
    assert.ok(source.includes("'" + title + "'"), '设置页缺少卡片：' + title)
  }
  // 已移除的截图卡片不应再作为独立卡片存在。
  assert.doesNotMatch(source, /h\('h3', null, L\('截图', 'Screenshot'\)\)/, '「截图」卡片仍存在')
})

test('设置页出现时主动回到顶部', () => {
  // 宿主面板的滚动位置会保留，停在底部时看起来像前面的卡片没了。
  assert.match(source, /scrollIntoView\(\{ block: 'start' \}\)/, '设置页没有回到顶部')
  assert.match(source, /ref: topRef/, '根节点没有挂 ref')
})

test('构建产物包含本轮改动', () => {
  assert.ok(!built.includes('hideDshOnShot'), '构建产物仍含隐藏 DSH 配置')
  assert.ok(built.includes("ctx.fillStyle = 'rgba(0,0,0,' + DIM_ALPHA + ')'"), '构建产物缺少选区压暗')
  assert.ok(built.includes("scrollIntoView({ block: 'start' })"), '构建产物缺少回顶部')
})