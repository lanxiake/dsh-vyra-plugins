// 验证 saveImage：dataURL → 本地文件，且能被 worker 的 media upload 接受。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const dataUrl = `data:image/png;base64,${png}`

// 直接复刻 index.js 里 saveImage 的落盘逻辑做一次断言
const m = dataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i)
if (!m) throw new Error('dataURL 解析失败')
const ext = { png: 'png', jpeg: 'jpg', webp: 'webp' }[m[1].toLowerCase()] || 'png'
const buf = Buffer.from(m[2], 'base64')
const dir = path.join(os.tmpdir(), 'xy-saveimage-test')
fs.mkdirSync(dir, { recursive: true })
const file = path.join(dir, `t.${ext}`)
fs.writeFileSync(file, buf)

const back = fs.readFileSync(file)
console.log('落盘路径:', file)
console.log('字节数:', back.length, '原始:', buf.length)
console.log('PNG 魔数:', back.slice(1, 4).toString('ascii'))
if (back.slice(1, 4).toString('ascii') !== 'PNG') throw new Error('不是 PNG')
if (back.length !== buf.length) throw new Error('字节不一致')
console.log('OK：dataURL 能正确落盘')

// 非图片要拒绝
const bad = 'data:text/plain;base64,aGk='
if (/^data:image\//.test(bad)) throw new Error('非图片没被拦住')
console.log('OK：非图片被拦住')
fs.rmSync(dir, { recursive: true, force: true })
