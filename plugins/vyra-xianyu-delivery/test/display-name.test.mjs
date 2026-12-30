// 登录态与账号列表的展示名：cookie 里是 URL 编码，界面必须显示中文昵称。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { decodeDisplayName } from '../lib/display-name.js'

test('解码闲鱼 cookie 里 URL 编码的昵称', () => {
  assert.equal(decodeDisplayName('%E9%81%AE%E5%A4%A9%E4%B9%8B%E7%97%95'), '遮天之痕')
})

test('中文、数字、空值保持不变', () => {
  assert.equal(decodeDisplayName('遮天之痕'), '遮天之痕')
  assert.equal(decodeDisplayName('1654370219'), '1654370219')
  assert.equal(decodeDisplayName(''), '')
  assert.equal(decodeDisplayName(null), '')
  assert.equal(decodeDisplayName(undefined), '')
})

test('坏编码不抛错，原样返回', () => {
  assert.equal(decodeDisplayName('100%好评'), '100%好评')
  assert.equal(decodeDisplayName('%E9%81%AE%E5%A4'), '%E9%81%AE%E5%A4')
})

test('登录态、账号列表和归档都经过解码', () => {
  const index = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
  assert.match(index, /tracknick: decodeDisplayName\(s\?\.tracknick\)/)
  assert.match(index, /nick = decodeDisplayName\(meta\.tracknick\)/)
  assert.match(index, /tracknick: decodeDisplayName\(tracknick\)/)
})
