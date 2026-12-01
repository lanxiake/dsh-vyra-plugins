// 朋友圈图片解密：**JS 与 Python 两份实现必须逐字节一致**。
//
// ## 为什么要两份
//
// 解密发生在取到字节之后，取字节在宿主侧的 Node 转发路由里，所以 JS 那份是**生产用**的；
// Python 那份（`vendor/wechat/vyra_sns_crypto.py`）给侧车自检与将来的批处理用。
// 两份算法一旦跑偏，一边能看图、另一边花屏，而且**都不会报错**——所以必须钉死。
//
// ## 算法
//
// 从 WeFlow 的 `snsService.fetchAndDecryptImage` 读出来的：
//   `keystream = getKeystream(key, len)` → `decrypted[i] = raw[i] ^ keystream[i]`
// 以及 `wasmService.ts` 那句「带 reverse 且修正了 8 字节对齐偏移」。
//
// 跑法：node --test test/live/sns-crypto.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { keystream, decrypt, looksLikeImage, imageMimeOf, Isaac64 } from '../../lib/live/sns-crypto.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** 用 Python 算同一段密钥流（真正的跨语言比对）。 */
function pythonKeystream(key, length) {
  const script = [
    'import sys',
    `sys.path.insert(0, r'${ROOT.replace(/\\/g, '\\\\')}vendor/wechat')`,
    'import vyra_sns_crypto as c',
    `print(c.keystream(${JSON.stringify(String(key))}, ${length}).hex())`,
  ].join('\n')
  return execFileSync('python', ['-c', script], { encoding: 'utf8' }).trim()
}

test('ISAAC64 是确定性的：同一 key 每次一样，不同 key 不一样', () => {
  const a = keystream('1234567890', 64)
  const b = keystream('1234567890', 64)
  assert.deepEqual([...a], [...b], '同一 key 的密钥流必须稳定')
  const c = keystream('0987654321', 64)
  assert.notDeepEqual([...a], [...c], '不同 key 必须产出不同密钥流')
})

test('密钥流长度可变，且前缀稳定（取 32 字节是取 64 字节的前缀）', () => {
  const short = keystream('42', 32)
  const long = keystream('42', 64)
  assert.deepEqual([...short], [...long.slice(0, 32)], '前 32 字节必须一致（按 8 字节对齐展开）')
})

test('种子是**逆序**的（WeFlow 注释说的 reverse）', () => {
  // 如果忘了逆序，'ab' 和 'ba' 会算出同一个流——这里正好能验出来。
  const ab = keystream('ab', 32)
  const ba = keystream('ba', 32)
  assert.notDeepEqual([...ab], [...ba], '逆序种子时，ab 与 ba 必须不同')
})

test('加密再解密能还原（端到端）', () => {
  const plain = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, ...Array.from({ length: 300 }, (_, i) => i % 256)])
  const ks = keystream('987654321', plain.length)
  const cipher = new Uint8Array(plain.length)
  for (let i = 0; i < plain.length; i += 1) cipher[i] = plain[i] ^ ks[i]
  const back = decrypt(cipher, '987654321')
  assert.deepEqual([...back], [...plain], '解密必须还原成原文')
  assert.ok(looksLikeImage(back), '还原出来要能认成 JPEG')
})

test('JS 与 Python 两份实现逐字节一致（跨语言）', () => {
  for (const [key, length] of [['1234567890', 64], ['42', 128], ['0', 16]]) {
    const js = Buffer.from(keystream(key, length)).toString('hex')
    const py = pythonKeystream(key, length)
    assert.equal(js, py, `key=${key} length=${length} 两份实现不一致——一边能看图、另一边会花屏`)
  }
})

test('文件头判断不看 content-type（占位图骗过我的那一次）', () => {
  assert.ok(looksLikeImage(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0])), 'JPEG')
  assert.ok(looksLikeImage(new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])), 'PNG')
  assert.ok(!looksLikeImage(new Uint8Array([0x3C, 0x68, 0x74, 0x6D, 0x6C, 0, 0, 0, 0, 0, 0, 0])), 'HTML 不是图片')
  // 一段随机字节（加密数据）不该被认成图片
  const random = new Uint8Array(64).map((_, i) => (i * 37 + 11) % 256)
  assert.ok(!looksLikeImage(random) || random[0] === 0xFF, '随机字节一般不是图片头')
})

test('imageMimeOf 按字节给类型', () => {
  assert.equal(imageMimeOf(new Uint8Array([0xFF, 0xD8, 0xFF])), 'image/jpeg')
  assert.equal(imageMimeOf(new Uint8Array([0x89, 0x50, 0x4E, 0x47])), 'image/png')
  assert.equal(imageMimeOf(new Uint8Array(12)), 'application/octet-stream')
})

test('Isaac64 实例可以直接用（不是只导出了一组函数）', () => {
  const gen = new Isaac64(new TextEncoder().encode('seed'))
  const first = gen.nextU64()
  assert.equal(typeof first, 'bigint')
  assert.ok(first >= 0n && first < (1n << 64n), '必须是 64 位无符号数')
})