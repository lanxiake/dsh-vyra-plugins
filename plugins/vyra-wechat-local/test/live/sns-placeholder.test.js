// 钉死「占位图识别」这件事。
//
// ## 为什么这条测试重要
//
// 微信朋友圈图片地址过期后，CDN **不报错**，返回一张 120×120 的
// 「暂时无法查看」PNG。它会骗过所有"成功"的判据：
//
//     HTTP 200        ✓
//     content-type    image/png  ✓
//     looksLikeImage  ✓（它真的是 PNG）
//     字节数           5093 ≠ 0   ✓
//
// 我上次就是这样被骗了一次：脚本报告"图片能取到"，存下来打开才看见是占位图。
// 用户看到的则是一屏灰色块。
//
// 所以这里把"它是占位图"变成一条**可判定的规则**，并钉死几个边界。
//
// 跑法：node --test test/live/sns-placeholder.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { isWechatPlaceholder } from '../../lib/live/sns-media-route.js'

/**
 * 造一张假的 PNG 字节：正确的签名 + IHDR 宽高 + 填充到指定长度。
 *
 * 真占位图的像素内容不重要——我们只按"尺寸 + 字节数"判，
 * 那正是线上实际可用的判据（真照片几乎不可能恰好 120×120 且 5093 字节）。
 */
function fakePng(width, height, totalBytes) {
  const buf = Buffer.alloc(Math.max(totalBytes, 33), 0)
  buf.writeUInt8(0x89, 0)
  buf.write('PNG', 1, 'ascii')
  buf.writeUInt8(0x0d, 4)
  buf.writeUInt8(0x0a, 5)
  buf.writeUInt8(0x1a, 6)
  buf.writeUInt8(0x0a, 7)
  // IHDR 长度 + 类型
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

test('真实占位图尺寸（120×120、约 5KB）判为占位图', () => {
  // 线上实测：120×120、5093 字节
  assert.equal(isWechatPlaceholder(fakePng(120, 120, 5093)), true)
  // 同尺寸、字节数在容差区间内也算
  assert.equal(isWechatPlaceholder(fakePng(120, 120, 4200)), true)
  assert.equal(isWechatPlaceholder(fakePng(120, 120, 6200)), true)
})

test('正常照片不会被误判', () => {
  // 常见尺寸
  assert.equal(isWechatPlaceholder(fakePng(1080, 1440, 200_000)), false)
  assert.equal(isWechatPlaceholder(fakePng(800, 600, 90_000)), false)
  assert.equal(isWechatPlaceholder(fakePng(200, 200, 30_000)), false)
  // 恰好 120×120 但字节数明显不是占位图（真有一张 120px 小图）
  assert.equal(isWechatPlaceholder(fakePng(120, 120, 40_000)), false)
  assert.equal(isWechatPlaceholder(fakePng(120, 120, 1200)), false)
})

test('非 PNG 一律不判为占位图', () => {
  const jpeg = Buffer.alloc(5093, 0)
  jpeg.writeUInt8(0xff, 0)
  jpeg.writeUInt8(0xd8, 1)
  assert.equal(isWechatPlaceholder(jpeg), false)
})

test('空字节与过短字节不抛异常', () => {
  assert.equal(isWechatPlaceholder(Buffer.alloc(0)), false)
  assert.equal(isWechatPlaceholder(Buffer.alloc(10, 0)), false)
  assert.equal(isWechatPlaceholder(null), false)
  assert.equal(isWechatPlaceholder(undefined), false)
})