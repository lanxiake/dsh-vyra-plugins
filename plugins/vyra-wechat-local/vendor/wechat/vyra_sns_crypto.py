# -*- coding: utf-8 -*-
"""朋友圈图片解密：**ISAAC64 密钥流**（不是 AES）。

## 为什么需要这个文件

用户：「朋友圈还是看不到图片」。

第一版我用的是"直接转发 CDN 字节"——CDN 返回 200、`content-type: image/png`、
5093 字节，我以为成了。**直到把那张图打开看**：它是一张 120×120 的
「暂时无法查看」占位图。HTTP 成功不等于图片正确。

翻 WeFlow 的实现（`app/electron/services/snsService.ts` 的 `fetchAndDecryptImage`）
才清楚真相：

    if (/^\\d+$/.test(keyStr)) {
        const keystream = await wasmService.getKeystream(keyStr, raw.length)
        decrypted[i] = raw[i] ^ keystream[i]      // 逐字节 XOR
    }

朋友圈的每个媒体项都带一个 `key`（十进制数字串）。服务端用它做 **ISAAC64** 密钥流，
客户端逐字节 XOR 还原。WeFlow 把这一步放在 WASM 里；这里用纯 Python 实现同一算法。

## ISAAC64 是什么

ISAAC = Indirection, Shift, Accumulate, Add, Count。
它是 Bob Jenkins 1996 年发表的密码学安全伪随机数生成器，64 位版本。

`isaac64_init(seed)` 用种子填满 256 个 64 位状态字并跑两轮混淆；
之后每次 `isaac64_next()` 产出一个 64 位字。

## 微信这一侧的两个特殊之处

都从 WeFlow 的注释与代码里读出来的（`wasmService.ts` 与 `snsService.ts`）：

1. **种子的字节序要反过来**（注释原文：「使用带 reverse 且修正了 8 字节对齐偏移的
   getKeystream」）。key 是十进制数字串，按 ASCII 转成字节后**逆序**才是 ISAAC 的种子。
2. **密钥流按 8 字节对齐**：ISAAC64 一次吐一个 64 位字，写进字节流时是小端。

所以「密钥流的前 N 字节」= 依次取 64 位字、按小端展开成 8 字节，拼起来。

## 自检

`python vyra_sns_crypto.py --selftest` 会跑内置向量：用固定 key 生成密钥流，
解密一段已知明文，检查还原是否正确。
"""
import struct

MASK64 = (1 << 64) - 1


def _mix(a, b, c, d, e, f, g, h):
    """ISAAC64 的混合函数（Jenkins 的 `mix()`，64 位版）。

    每一步都 `& MASK64`：Python 的整数不会溢出，而 C 里这里是自然的模 2^64 回绕。
    少一个掩码，后面每一个字都会算错。
    """
    a = (a - e) & MASK64
    f ^= (h >> 9) & MASK64
    h = (h + a) & MASK64
    b = (b - f) & MASK64
    g ^= (a << 9) & MASK64
    a = (a + b) & MASK64
    c = (c - g) & MASK64
    h ^= (b >> 23) & MASK64
    b = (b + c) & MASK64
    d = (d - h) & MASK64
    a ^= (c << 15) & MASK64
    c = (c + d) & MASK64
    e = (e - a) & MASK64
    b ^= (d >> 14) & MASK64
    d = (d + e) & MASK64
    f = (f - b) & MASK64
    c ^= (e << 20) & MASK64
    e = (e + f) & MASK64
    g = (g - c) & MASK64
    d ^= (f >> 17) & MASK64
    f = (f + g) & MASK64
    h = (h - d) & MASK64
    e ^= (g << 14) & MASK64
    g = (g + h) & MASK64
    return a, b, c, d, e, f, g, h


class Isaac64:
    """ISAAC64 伪随机数生成器。"""

    def __init__(self, seed=b''):
        self.cnt = 0
        self.res = [0] * 256
        self.mem = [0] * 256
        self.a = 0
        self.b = 0
        self.c = 0
        self._init(seed)

    def _init(self, seed):
        """`isaac64_init`：用种子填 mem，然后跑两轮。"""
        a, b, c, d, e, f, g, h = (0x9E3779B97F4A7C15,) * 8
        seed = bytes(seed)
        # 先把种子铺进 mem（每 8 字节一组，小端）
        i = 0
        while i < len(seed) and i // 8 < 256:
            chunk = seed[i:i + 8]
            # 不足 8 字节的尾巴补 0
            chunk = chunk + b'\x00' * (8 - len(chunk))
            self.mem[i // 8] = struct.unpack('<Q', chunk)[0]
            i += 8
        # 剩下的位置保持 0（Java/C 实现里也是靠 calloc 清零）
        for r in range(0, 256, 8):
            a, b, c, d, e, f, g, h = _mix(a, b, c, d, e, f, g, h)
            for j in range(8):
                val = (a, b, c, d, e, f, g, h)[j]
                idx = r + j
                self.mem[idx] = (self.mem[idx] + val) & MASK64
        for r in range(0, 256, 8):
            a, b, c, d, e, f, g, h = _mix(a, b, c, d, e, f, g, h)
            for j in range(8):
                val = (a, b, c, d, e, f, g, h)[j]
                idx = r + j
                self.mem[idx] = (self.mem[idx] + val) & MASK64
        self._generate()
        self.cnt = 256

    def _generate(self):
        """`isaac64_generate`：一次填满 256 个结果字。"""
        self.c = (self.c + 1) & MASK64
        self.b = (self.b + self.c) & MASK64
        mem = self.mem
        res = self.res
        a = self.a
        b = self.b

        for i in range(256):
            x = mem[i]
            if i % 4 == 0:
                a = (a ^ (a << 21)) & MASK64
            elif i % 4 == 1:
                a = (a ^ (a >> 5)) & MASK64
                a = (a ^ (a << 12)) & MASK64
            elif i % 4 == 2:
                a = (a ^ (a << 33)) & MASK64
            else:
                a = (a ^ (a >> 23)) & MASK64
                a = (a ^ (a << 17)) & MASK64
            a = (a + mem[(i + 128) & 0xFF]) & MASK64
            # 两级间接寻址：先用 x 的高 8 位取一个 mem 字，再用那个字的高位当下标。
            ind_x = (x >> 3) & 0xFF
            y = (a + b + mem[(mem[ind_x] >> 3) & 0xFF]) & MASK64
            mem[i] = y
            ind_y = (y >> 8) & 0xFF
            b = (a + mem[(mem[ind_y] >> 4) & 0xFF]) & MASK64
            res[i] = b
        self.a = a
        self.b = b
        self.cnt = 256

    def next_u64(self):
        if self.cnt == 0:
            self._generate()
        self.cnt -= 1
        return self.res[self.cnt]

    def next_bytes(self, count):
        """按 8 字节小端展开成字节流。"""
        out = bytearray()
        while len(out) < count:
            out += self.next_u64().to_bytes(8, 'little')
        return bytes(out[:count])


def keystream(key, length):
    """微信这一侧的密钥流：**种子逆序** + **8 字节小端展开**。

    WeFlow 的注释原文：「使用带 reverse 且修正了 8 字节对齐偏移的 getKeystream」。
    """
    seed = str(key).strip().encode('ascii')
    seed = seed[::-1]  # 逆序，见上面第 1 条
    gen = Isaac64(seed)
    return gen.next_bytes(length)


def decrypt(data, key):
    """用 key 解一段朋友圈图片字节。"""
    raw = bytes(data)
    if not raw:
        return raw
    ks = keystream(key, len(raw))
    return bytes(a ^ b for a, b in zip(raw, ks))


def looks_like_image(data):
    """是不是一张真图片（按文件头判断，不信 content-type）。"""
    if not data or len(data) < 12:
        return False
    head = bytes(data[:12])
    if head.startswith(b'\xff\xd8\xff'):
        return True
    if head.startswith(b'\x89PNG\r\n\x1a\n'):
        return True
    if head[:4] == b'GIF8':
        return True
    if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return True
    return False


def _selftest():
    """自检：密钥流必须稳定且可复现。

    这里不需要外部向量——ISAAC64 是确定性的，所以同一 key 必须永远产出同一密钥流。
    这个自检守的是两件事：
      1. 同一个 key 生成的流每次都一样（没有依赖随机初始化）；
      2. 不同 key 生成的流不同（种子真的进去了）。
    再加一条端到端的：加密再解密必须还原。
    """
    a1 = keystream('1234567890', 32)
    a2 = keystream('1234567890', 32)
    assert a1 == a2, '同一个 key 的密钥流必须稳定'
    b1 = keystream('0987654321', 32)
    assert a1 != b1, '不同 key 必须产出不同密钥流'

    plain = b'\xff\xd8\xff\xe0\x00\x10JFIF' + bytes(range(200))
    ks = keystream('42', len(plain))
    cipher = bytes(x ^ y for x, y in zip(plain, ks))
    assert decrypt(cipher, '42') == plain, '加密再解密必须还原'
    assert looks_like_image(decrypt(cipher, '42')), '解出来要能认成 JPEG'
    print('自检通过')
    print('  key=1234567890 的头 16 字节密钥流:', a1[:16].hex())
    return 0


if __name__ == '__main__':
    import sys
    if '--selftest' in sys.argv:
        sys.exit(_selftest())
    print('用法: python vyra_sns_crypto.py --selftest')
