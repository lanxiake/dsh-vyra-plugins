// 朋友圈图片解密：**ISAAC64 密钥流 XOR**（与 `vendor/wechat/vyra_sns_crypto.py` 同一算法）。
//
// ## 为什么要两份实现
//
// 解密必须发生在**取到字节之后**。取字节在宿主侧的转发路由里（Node），
// 所以解密也在这里。Python 那份是给侧车/自检用的，两边算法必须一致——
// 有一条测试拿同一组输入比对两份实现的结果（`test/live/sns-crypto.test.js`）。
//
// ## 算法来源
//
// 从 WeFlow 的 `snsService.fetchAndDecryptImage` 读出来的：
//
//     const keystream = await wasmService.getKeystream(keyStr, raw.length)
//     decrypted[i] = raw[i] ^ keystream[i]
//
// 以及 `wasmService.ts` 里那句注释：「使用带 reverse 且修正了 8 字节对齐偏移的 getKeystream」。
// 即：**种子逆序**、**8 字节小端**展开。
const MASK64 = (1n << 64n) - 1n

/** ISAAC64 的混合函数（Jenkins `mix()`，64 位）。每步都模 2^64。 */
function mix(a, b, c, d, e, f, g, h) {
  a = (a - e) & MASK64
  f ^= (h >> 9n) & MASK64
  h = (h + a) & MASK64
  b = (b - f) & MASK64
  g ^= (a << 9n) & MASK64
  a = (a + b) & MASK64
  c = (c - g) & MASK64
  h ^= (b >> 23n) & MASK64
  b = (b + c) & MASK64
  d = (d - h) & MASK64
  a ^= (c << 15n) & MASK64
  c = (c + d) & MASK64
  e = (e - a) & MASK64
  b ^= (d >> 14n) & MASK64
  d = (d + e) & MASK64
  f = (f - b) & MASK64
  c ^= (e << 20n) & MASK64
  e = (e + f) & MASK64
  g = (g - c) & MASK64
  d ^= (f >> 17n) & MASK64
  f = (f + g) & MASK64
  h = (h - d) & MASK64
  e ^= (g << 14n) & MASK64
  g = (g + h) & MASK64
  return [a, b, c, d, e, f, g, h]
}

/** ISAAC64 生成器。 */
export class Isaac64 {
  constructor(seed = new Uint8Array(0)) {
    this.res = new Array(256).fill(0n)
    this.mem = new Array(256).fill(0n)
    this.a = 0n
    this.b = 0n
    this.c = 0n
    this.cnt = 0
    this.#init(seed)
  }

  #init(seed) {
    let [a, b, c, d, e, f, g, h] = [0x9E3779B97F4A7C15n, 0x9E3779B97F4A7C15n, 0x9E3779B97F4A7C15n, 0x9E3779B97F4A7C15n,
      0x9E3779B97F4A7C15n, 0x9E3779B97F4A7C15n, 0x9E3779B97F4A7C15n, 0x9E3779B97F4A7C15n]
    const bytes = Uint8Array.from(seed)
    // 种子铺进 mem（每 8 字节一组，小端；不足补 0）
    for (let i = 0; i < bytes.length && i / 8 < 256; i += 8) {
      let value = 0n
      for (let k = 7; k >= 0; k -= 1) {
        value = (value << 8n) | BigInt(bytes[i + k] ?? 0)
      }
      this.mem[i / 8] = value
    }
    for (let r = 0; r < 256; r += 8) {
      ;[a, b, c, d, e, f, g, h] = mix(a, b, c, d, e, f, g, h)
      const vals = [a, b, c, d, e, f, g, h]
      for (let j = 0; j < 8; j += 1) {
        this.mem[r + j] = (this.mem[r + j] + vals[j]) & MASK64
      }
    }
    for (let r = 0; r < 256; r += 8) {
      ;[a, b, c, d, e, f, g, h] = mix(a, b, c, d, e, f, g, h)
      const vals = [a, b, c, d, e, f, g, h]
      for (let j = 0; j < 8; j += 1) {
        this.mem[r + j] = (this.mem[r + j] + vals[j]) & MASK64
      }
    }
    this.#generate()
    this.cnt = 256
  }

  #generate() {
    this.c = (this.c + 1n) & MASK64
    this.b = (this.b + this.c) & MASK64
    const { mem, res } = this
    let a = this.a
    let b = this.b
    // 索引必须全是 **number**：`mem` 的下标是数组位置，不是 64 位字。
    // 第一版我把 BigInt 直接拿去当数组下标（`mem[... BigInt]`），JS 会在
    // 与 number 混算时抛 `Cannot mix BigInt and other types`。所以这里统一转成 Number。
    for (let i = 0; i < 256; i += 1) {
      const x = mem[i]
      if (i % 4 === 0) a = (a ^ ((a << 21n) & MASK64)) & MASK64
      else if (i % 4 === 1) {
        a = (a ^ (a >> 5n)) & MASK64
        a = (a ^ ((a << 12n) & MASK64)) & MASK64
      } else if (i % 4 === 2) a = (a ^ ((a << 33n) & MASK64)) & MASK64
      else {
        a = (a ^ (a >> 23n)) & MASK64
        a = (a ^ ((a << 17n) & MASK64)) & MASK64
      }
      a = (a + mem[(i + 128) % 256]) & MASK64
      // ISAAC 的两级间接寻址：先取 x 的高位当 mem 下标，取出那个字，再用它的高位当下标。
      const indX = Number((x >> 3n) & 0xFFn)
      const y = (a + b + mem[Number((mem[indX] >> 3n) & 0xFFn)]) & MASK64
      mem[i] = y
      const indY = Number((y >> 8n) & 0xFFn)
      b = (a + mem[Number((mem[indY] >> 4n) & 0xFFn)]) & MASK64
      res[i] = b
    }
    this.a = a
    this.b = b
    this.cnt = 256
  }

  nextU64() {
    if (this.cnt === 0) this.#generate()
    this.cnt -= 1
    return this.res[this.cnt]
  }

  nextBytes(count) {
    const out = new Uint8Array(count)
    let at = 0
    while (at < count) {
      let word = this.nextU64()
      for (let k = 0; k < 8 && at < count; k += 1) {
        out[at] = Number(word & 0xFFn)
        word >>= 8n
        at += 1
      }
    }
    return out
  }
}

/**
 * 微信这一侧的密钥流：**种子逆序** + **8 字节小端**。
 * @param {string|number} key 媒体项上的 `key`（十进制数字串）
 * @param {number} length 要多少字节
 */
export function keystream(key, length) {
  const seedText = String(key ?? '').trim()
  const seed = new TextEncoder().encode(seedText).reverse()
  return new Isaac64(seed).nextBytes(length)
}

/** 用 key 解一段字节。 */
export function decrypt(data, key) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  if (raw.length === 0) return raw
  const ks = keystream(key, raw.length)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw[i] ^ ks[i]
  return out
}

/** 按文件头判断是不是图片（不信 content-type）。 */
export function looksLikeImage(data) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  if (raw.length < 12) return false
  if (raw[0] === 0xFF && raw[1] === 0xD8 && raw[2] === 0xFF) return true
  const png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
  if (png.every((byte, index) => raw[index] === byte)) return true
  if (raw[0] === 0x47 && raw[1] === 0x49 && raw[2] === 0x46 && raw[3] === 0x38) return true
  if (raw[0] === 0x52 && raw[1] === 0x49 && raw[2] === 0x46 && raw[3] === 0x46
    && raw[8] === 0x57 && raw[9] === 0x45 && raw[10] === 0x42 && raw[11] === 0x50) return true
  return false
}

/** 按文件头给出 content-type。 */
export function imageMimeOf(data) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  if (raw[0] === 0xFF && raw[1] === 0xD8) return 'image/jpeg'
  if (raw[0] === 0x89 && raw[1] === 0x50) return 'image/png'
  if (raw[0] === 0x47 && raw[1] === 0x49) return 'image/gif'
  if (raw[8] === 0x57 && raw[9] === 0x45) return 'image/webp'
  return 'application/octet-stream'
}