// 对比两张图的色彩统计：平均色、饱和度、色相分布。
// 用来量化「视频不如原画鲜艳」到底差多少。
//
// 用法：node scripts/compare-color.mjs <参考图.png> <待测图.png>
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

function decodePng(buf) {
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0
  const idat = []
  while (off < buf.length) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4)
      bitDepth = data[8]; colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    off += 12 + len
  }
  if (bitDepth !== 8) throw new Error(`只支持 8 位 PNG`)
  const raw = inflateSync(Buffer.concat(idat))
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : 0
  if (!ch) throw new Error(`不支持的 PNG 类型 ${colorType}`)
  const rgba = Buffer.alloc(width * height * 4)
  const stride = width * ch
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? line[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0
      let v = line[x]
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      line[x] = v & 0xff
    }
    for (let x = 0; x < width; x++) {
      const si = x * ch, di = (y * width + x) * 4
      rgba[di] = line[si]; rgba[di + 1] = line[si + 1]; rgba[di + 2] = line[si + 2]
      rgba[di + 3] = ch === 4 ? line[si + 3] : 255
    }
    prev = line
  }
  return { width, height, rgba }
}

function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
  const d = mx - mn
  let h = 0
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6
    else if (mx === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: mx === 0 ? 0 : d / mx, v: mx }
}

function stats(file, label) {
  const { width, height, rgba } = decodePng(readFileSync(file))
  let n = 0
  let sumS = 0, sumV = 0
  const hueBins = new Array(12).fill(0)
  // 只看角色像素（跳过近白背景）
  let sumR = 0, sumG = 0, sumB = 0
  for (let i = 0; i < width * height; i++) {
    const a = rgba[i * 4 + 3]
    if (a < 200) continue
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]
    const lum = (r + g + b) / 3
    if (lum > 244) continue // 背景
    const { h, s, v } = rgb2hsv(r, g, b)
    if (v < 0.12) continue // 忽略近黑（描边）
    sumS += s; sumV += v
    sumR += r; sumG += g; sumB += b
    hueBins[Math.min(11, Math.floor(h / 30))]++
    n++
  }
  return {
    label,
    pixels: n,
    avgSaturation: sumS / n,
    avgValue: sumV / n,
    avgRGB: [sumR / n, sumG / n, sumB / n],
    hueBins: hueBins.map((c) => c / n),
  }
}

const [refFile, testFile] = process.argv.slice(2)
if (!refFile || !testFile) {
  console.error('用法: node scripts/compare-color.mjs <参考图.png> <待测图.png>')
  process.exit(1)
}

const a = stats(refFile, '参考（原画）')
const b = stats(testFile, '待测（视频）')

const pct = (x) => (x * 100).toFixed(1) + '%'
const rgb = (arr) => arr.map((x) => Math.round(x)).join(',')

console.log(`\n=== ${a.label} ===`)
console.log(`  像素 ${a.pixels}  平均饱和度 ${pct(a.avgSaturation)}  明度 ${pct(a.avgValue)}`)
console.log(`  平均色 rgb(${rgb(a.avgRGB)})`)

console.log(`\n=== ${b.label} ===`)
console.log(`  像素 ${b.pixels}  平均饱和度 ${pct(b.avgSaturation)}  明度 ${pct(b.avgValue)}`)
console.log(`  平均色 rgb(${rgb(b.avgRGB)})`)

console.log(`\n=== 差异 ===`)
console.log(`  饱和度  ${(b.avgSaturation / a.avgSaturation * 100 - 100).toFixed(1)}%`)
console.log(`  明度    ${(b.avgValue / a.avgValue * 100 - 100).toFixed(1)}%`)
console.log(`  R ${(b.avgRGB[0] - a.avgRGB[0]).toFixed(1)}  G ${(b.avgRGB[1] - a.avgRGB[1]).toFixed(1)}  B ${(b.avgRGB[2] - a.avgRGB[2]).toFixed(1)}`)

console.log(`\n色相分布（30° 一格）:`)
for (let i = 0; i < 12; i++) {
  const lo = i * 30
  const barA = '█'.repeat(Math.round(a.hueBins[i] * 60))
  const barB = '▓'.repeat(Math.round(b.hueBins[i] * 60))
  console.log(`  ${String(lo).padStart(3)}°-${String(lo + 30).padStart(3)}°  ${pct(a.hueBins[i]).padStart(6)} ${pct(b.hueBins[i]).padStart(6)}  ${barA}`)
  if (barB) console.log(`                   ${' '.repeat(13)}${barB}`)
}