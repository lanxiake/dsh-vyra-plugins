// 朋友圈媒体解密：ISAAC64 密钥流 XOR（与 `vendor/wechat/vyra_sns_crypto.py` 同一算法）。
//
// 生产解密在宿主的 Node 转发路由里；Python 那份给侧车自检用，两边有逐字节比对测试。
// 种子是媒体项上的十进制 `key`；输出从每批末尾往前取，每个 64 位字按大端展开。

const GOLDEN = 0x9E3779B97F4A7C13n

/** 视频只加密了开头 128 KiB。 */
export const VIDEO_ENCRYPTED_BYTES = 131072

/** 截成 64 位无符号数。 */
function u64(value) {
  return BigInt.asUintN(64, value)
}

/** ISAAC64 的八字混合，返回新的八个字。 */
function mix(words) {
  let [a, b, c, d, e, f, g, h] = words
  a = u64(a - e); f = u64(f ^ (h >> 9n)); h = u64(h + a)
  b = u64(b - f); g = u64(g ^ (a << 9n)); a = u64(a + b)
  c = u64(c - g); h = u64(h ^ (b >> 23n)); b = u64(b + c)
  d = u64(d - h); a = u64(a ^ (c << 15n)); c = u64(c + d)
  e = u64(e - a); b = u64(b ^ (d >> 14n)); d = u64(d + e)
  f = u64(f - b); c = u64(c ^ (e << 20n)); e = u64(e + f)
  g = u64(g - c); d = u64(d ^ (f >> 17n)); f = u64(f + g)
  h = u64(h - d); e = u64(e ^ (g << 14n)); g = u64(g + h)
  return [a, b, c, d, e, f, g, h]
}

/** 标准 ISAAC64 生成器，种子放在结果数组的第 0 格。 */
export class Isaac64 {
  constructor(seed = 0n) {
    this.memory = new BigUint64Array(256)
    this.pool = new BigUint64Array(256)
    this.accumulator = 0n
    this.previous = 0n
    this.rounds = 0n
    this.pool[0] = u64(BigInt(seed))
    let words = Array(8).fill(GOLDEN)
    for (let i = 0; i < 4; i += 1) words = mix(words)
    words = this.#absorb(words, this.pool)
    this.#absorb(words, this.memory)
    this.#refill()
  }

  /** 把 `input` 的 256 个字混入状态并写回 memory。 */
  #absorb(words, input) {
    let next = words
    for (let base = 0; base < 256; base += 8) {
      next = mix(next.map((word, offset) => u64(word + input[base + offset])))
      this.memory.set(next, base)
    }
    return next
  }

  /** 生成下一批 256 个字。 */
  #refill() {
    const { memory, pool } = this
    this.rounds = u64(this.rounds + 1n)
    let acc = this.accumulator
    let prev = u64(this.previous + this.rounds)
    for (let i = 0; i < 256; i += 1) {
      const old = memory[i]
      const phase = i & 3
      if (phase === 0) acc = u64(~(acc ^ (acc << 21n)))
      else if (phase === 1) acc ^= acc >> 5n
      else if (phase === 2) acc = u64(acc ^ (acc << 12n))
      else acc ^= acc >> 33n
      acc = u64(acc + memory[(i + 128) & 255])
      const fresh = u64(memory[Number((old >> 3n) & 0xFFn)] + acc + prev)
      memory[i] = fresh
      prev = u64(memory[Number((fresh >> 11n) & 0xFFn)] + old)
      pool[i] = prev
    }
    this.accumulator = acc
    this.previous = prev
    this.remaining = 256
  }

  /** 取下一个 64 位字。 */
  nextU64() {
    if (this.remaining === 0) this.#refill()
    this.remaining -= 1
    return this.pool[this.remaining]
  }

  /** 把 `out` 开头的 `count` 个字节原地异或上密钥流。 */
  xorInto(out, count = out.length) {
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
    for (let at = 0; at < count; at += 8) {
      const word = this.nextU64()
      if (at + 8 <= count) {
        view.setBigUint64(at, view.getBigUint64(at) ^ word)
        continue
      }
      for (let k = 0; at + k < count; k += 1) out[at + k] ^= Number((word >> BigInt(56 - k * 8)) & 0xFFn)
    }
    return out
  }

  /** 取 `count` 个密钥流字节。 */
  nextBytes(count) {
    return this.xorInto(new Uint8Array(count))
  }
}

/** 媒体 `key` → BigInt 种子；不是十进制数字就抛。 */
function seedOf(key) {
  const text = String(key ?? '').trim()
  if (!/^\d+$/u.test(text)) throw new Error('朋友圈媒体的 key 不是数字')
  return BigInt(text)
}

/**
 * 微信朋友圈媒体的密钥流。
 * @param {string|number|bigint} key 媒体项上的 `key`
 * @param {number} length 要多少字节
 */
export function keystream(key, length) {
  return new Isaac64(seedOf(key)).nextBytes(length)
}

/** 用 key 解一段字节；给定 `limit` 时只解开头那一段。 */
export function decrypt(data, key, limit = Infinity) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  if (raw.length === 0) return raw
  const out = new Uint8Array(raw)
  return new Isaac64(seedOf(key)).xorInto(out, Math.min(out.length, limit))
}

/** 取字节里的一段 ASCII。 */
function ascii(raw, from, to) {
  return String.fromCharCode(...raw.subarray(from, to))
}

/** 按文件头给出图片的 content-type；认不出就是 octet-stream。 */
export function imageMimeOf(data) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  if (raw.length < 3) return 'application/octet-stream'
  if (raw[0] === 0xFF && raw[1] === 0xD8 && raw[2] === 0xFF) return 'image/jpeg'
  if (raw[0] === 0x89 && ascii(raw, 1, 4) === 'PNG') return 'image/png'
  if (ascii(raw, 0, 4) === 'GIF8') return 'image/gif'
  if (ascii(raw, 0, 4) === 'RIFF' && ascii(raw, 8, 12) === 'WEBP') return 'image/webp'
  if (ascii(raw, 4, 8) === 'ftyp' && /^avi[fs]$/u.test(ascii(raw, 8, 12))) return 'image/avif'
  return 'application/octet-stream'
}

/** 按文件头判断是不是浏览器能显示的图片（不信 content-type）。 */
export function looksLikeImage(data) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  return raw.length >= 12 && imageMimeOf(raw).startsWith('image/')
}

/** 按文件头判断是不是 MP4 视频。 */
export function looksLikeVideo(data) {
  const raw = data instanceof Uint8Array ? data : new Uint8Array(data ?? [])
  return raw.length >= 12 && ascii(raw, 4, 8) === 'ftyp' && !looksLikeImage(raw)
}
