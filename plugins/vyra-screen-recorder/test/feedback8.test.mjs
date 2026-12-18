/**
 * 第八轮反馈回归：
 *   1. 截图翻译更快、只输出译文：收紧提示词，走 prepareCall 压低推理档位，
 *      限制 maxTokens / temperature / 超时，剥掉前缀/围栏/整段引号，并缓存结果
 *   2. 取字 / 翻译面板可拖动、可缩放（标题栏拖动、右下角缩放，限制在视口内）
 *   3. 马赛克真正盖住文字和图片：预览也做实际像素化；导出块更大、裁剪到画布内
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const source = readFileSync(path.join(root, 'src', 'client.body.js'), 'utf8')
const built = readFileSync(path.join(root, 'client.js'), 'utf8')
const host = readFileSync(path.join(root, 'index.js'), 'utf8')

test('翻译只输出译文，并压低延迟', () => {
  const start = host.indexOf('const TRANSLATE_RULES =')
  assert.ok(start > 0, '缺少翻译提示词常量')
  const end = host.indexOf('async function handleTranslate(', start)
  const section = host.slice(start, end)
  // 提示词明确禁止解释、前缀、引号。
  assert.match(section, /只输出译文本身/, '提示词没有要求只输出译文')
  assert.match(section, /不要解释/, '提示词没有禁止解释')
  // 思考模型降低推理档位，缩短首字时间。
  assert.match(section, /llm\.prepareCall\(/, '没有用 prepareCall 控制推理档位')
  assert.match(section, /reasoningEffort: effort/, '没有压低 reasoningEffort')
  // 仍保留 llm.stream 的兜底参数：限长、低温、超时。
  assert.match(section, /maxTokens/, '没有限制 maxTokens')
  assert.match(section, /temperature:\s*0\.2/, '没有设置低 temperature')
  assert.match(section, /AbortSignal\.timeout\(30000\)/, '没有翻译超时保护')
  // 输出清理：前缀、代码围栏、整段引号。
  assert.match(section, /function cleanTranslation/, '缺少译文清理')
  assert.match(section, /translationCache\.set\(text, cleaned\)/, '没有缓存译文')
  // 流式块兜底：有适配器只在 block-end 给整块文本。
  assert.match(section, /chunk\.type === 'block-end'/, '没有处理 block-end 整块响应')
  assert.match(section, /failure && !out\.trim\(\)/, '没有上报流错误')
})

test('取字 / 翻译面板可拖动和缩放', () => {
  const start = source.indexOf('function TextPanel(props)')
  const end = source.indexOf('/** 取字面板里的译文区', start)
  const panel = source.slice(start, end)
  assert.match(panel, /const panelRef = useRef\(null\)/, '面板没有 ref')
  assert.match(panel, /onMouseDown: event => beginDrag\('move', event\)/, '标题栏没有接拖动')
  assert.match(panel, /className: 'vsr-panel-resize'/, '缺少缩放手柄')
  assert.match(panel, /beginDrag\('resize', event\)/, '缩放手柄没有接缩放')
  assert.match(panel, /addEventListener\('mousemove'/, '没有监听拖动移动')
  assert.match(panel, /clamp\(start\.width \+ dx, minWidth, maxWidth\)/, '没有限制缩放宽度')
  assert.match(panel, /left: Math\.round\(frame\.left\) \+ 'px'/, '拖动后没有应用坐标')
  // 样式：标题栏可拖动、右下角可缩放。
  assert.match(source, /\.vsr-panel-head \{[^}]*cursor:\s*move/, '标题栏没有 move 光标')
  assert.match(source, /\.vsr-panel-resize \{[^}]*cursor:\s*nwse-resize/, '缩放手柄没有 resize 光标')
  assert.match(built, /vsr-panel-resize/, '构建产物缺少缩放手柄')
})

test('马赛克预览也做真正的像素化', () => {
  const drawStart = source.indexOf('function drawStroke(')
  const drawEnd = source.indexOf('// ------------------------------------------------------------- gestures', drawStart)
  const draw = source.slice(drawStart, drawEnd > drawStart ? drawEnd : source.length)
  const mosaicAt = draw.indexOf("stroke.type === 'mosaic'")
  assert.ok(mosaicAt > 0, '找不到马赛克预览分支')
  const branch = draw.slice(mosaicAt, draw.indexOf("stroke.type === 'arrow'", mosaicAt))
  // 预览不能再只画半透明灰 + 网格：要从底图取像素缩成小块再放大。
  assert.match(branch, /imgRef\.current/, '预览没有取底图')
  assert.match(branch, /document\.createElement\('canvas'\)/, '预览没有临时画布')
  assert.match(branch, /imageSmoothingEnabled = false/, '预览没有关闭平滑放大')
  assert.match(branch, /drawImage\(img,/, '预览没有从底图取样')
  assert.doesNotMatch(branch, /rgba\(120,120,125,\.55\)/, '预览仍在只盖半透明灰')
  // 底图 img 挂了 ref。
  assert.match(source, /h\('img', \{ ref: imgRef,/, '截图底图没有挂 ref')
})

test('导出的马赛克覆盖整个区域且块足够大', () => {
  const start = source.indexOf('const mosaics = strokes.filter(stroke => stroke.type === \'mosaic\')')
  const end = source.indexOf('resolve(canvas)', start)
  const section = source.slice(start, end)
  assert.ok(section.length > 0, '找不到导出马赛克代码')
  // 块大小按显示比例换算，至少 12 CSS 像素，避免字还能认出。
  assert.match(section, /Math\.max\(12, stroke\.width \* 5\) \* scaleX/, '导出马赛克块仍按旧尺寸计算')
  // 裁剪到画布内，防止越界取样偏移。
  assert.match(section, /const left = Math\.max\(0, Math\.round\(x\)\)/, '没有裁剪马赛克左边界')
  assert.match(section, /Math\.min\(canvas\.width, Math\.round\(x \+ w\)\)/, '没有裁剪马赛克右边界')
  // 采样 + 最近邻放大。
  assert.match(section, /tctx\.drawImage\(canvas, left, top, cw, ch, 0, 0, cols, rows\)/, '没有从画布区域采样')
  assert.match(section, /ctx\.imageSmoothingEnabled = false/, '没有关闭平滑放大')
  assert.match(section, /ctx\.drawImage\(tiny, 0, 0, cols, rows, left, top, cw, ch\)/, '没有把马赛克画回裁剪区域')
})
