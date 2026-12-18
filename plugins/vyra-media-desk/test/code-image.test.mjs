// 代码生图自检：不用模型和网络，用本机浏览器把 HTML 渲染成一张 PNG。
import assert from 'node:assert/strict'
import { buildHtml, findBrowser, generateCodeImage, parseSize } from '../src/code-image.js'
import { imageReady, publicSettings } from '../src/settings.js'

// 尺寸解析
assert.deepEqual(parseSize('1080x1440'), { width: 1080, height: 1440 })
assert.deepEqual(parseSize('3:4'), { width: 1080, height: 1440 })
assert.deepEqual(parseSize('16:9'), { width: 1080, height: 608 })
assert.deepEqual(parseSize(''), { width: 1080, height: 1440 })

// 纯文本提示词走通用模板
const html = buildHtml('标题\n要点一\n要点二', { size: '1080x1440' })
assert.match(html, /<h1>标题<\/h1>/)
assert.match(html, /要点一/)
assert.match(html, /width:1080px;height:1440px/)

// HTML 提示词原样使用
const raw = '<!doctype html><html><body><h1>hi</h1></body></html>'
assert.equal(buildHtml(raw), raw)

// 设置：code 来源
const settings = { image: { source: 'code', baseUrl: '', model: '', apiKey: '' } }
assert.equal(imageReady(settings, false, true), true)
assert.equal(imageReady(settings, false, false), false)
const pub = publicSettings(settings, false, true)
assert.equal(pub.codeImageAvailable, true)
assert.equal(pub.imageReady, true)

// 真实渲染：本机有浏览器才跑
const browser = findBrowser()
if (!browser) {
  console.log('media-desk code-image tests passed (no local browser, skipped render)')
} else {
  const { buffer, ext } = await generateCodeImage({ size: '360x480' }, '测试封面\n第一条要点\n第二条要点', { browser })
  assert.equal(ext, '.png')
  assert.ok(buffer.length > 1000, 'rendered png should not be empty')
  assert.equal(buffer[0], 0x89)
  assert.equal(buffer[1], 0x50)
  console.log('media-desk code-image tests passed', buffer.length, 'bytes from', browser)
}
