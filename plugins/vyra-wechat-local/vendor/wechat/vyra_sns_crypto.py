"""朋友圈媒体解密：ISAAC64 密钥流 XOR（与 `lib/live/sns-crypto.js` 同一算法）。

种子是十进制 `key`，每批结果从末尾往前取，每个 64 位字按大端展开。
生产解密在 Node 侧，这里供侧车自检使用。
"""

MASK = (1 << 64) - 1
GOLDEN = 0x9E3779B97F4A7C13


def _mix(words):
    """ISAAC64 的八字混合，返回新的八个字。"""
    a, b, c, d, e, f, g, h = words
    a = (a - e) & MASK; f ^= h >> 9; h = (h + a) & MASK
    b = (b - f) & MASK; g ^= (a << 9) & MASK; a = (a + b) & MASK
    c = (c - g) & MASK; h ^= b >> 23; b = (b + c) & MASK
    d = (d - h) & MASK; a ^= (c << 15) & MASK; c = (c + d) & MASK
    e = (e - a) & MASK; b ^= d >> 14; d = (d + e) & MASK
    f = (f - b) & MASK; c ^= (e << 20) & MASK; e = (e + f) & MASK
    g = (g - c) & MASK; d ^= f >> 17; f = (f + g) & MASK
    h = (h - d) & MASK; e ^= (g << 14) & MASK; g = (g + h) & MASK
    return [a, b, c, d, e, f, g, h]


class Isaac64:
    """标准 ISAAC64 生成器，种子放在结果数组第 0 格。"""

    def __init__(self, seed):
        """用整数种子初始化状态。"""
        self.memory = [0] * 256
        self.pool = [0] * 256
        self.pool[0] = int(seed) & MASK
        self.acc = self.prev = self.rounds = 0
        words = [GOLDEN] * 8
        for _ in range(4):
            words = _mix(words)
        words = self._absorb(words, self.pool)
        self._absorb(words, self.memory)
        self._refill()

    def _absorb(self, words, source):
        """把 256 个字混入状态并写回 memory。"""
        for base in range(0, 256, 8):
            words = _mix([(w + s) & MASK for w, s in zip(words, source[base:base + 8])])
            self.memory[base:base + 8] = words
        return words

    def _refill(self):
        """生成下一批 256 个字。"""
        mem = self.memory
        self.rounds = (self.rounds + 1) & MASK
        acc, prev = self.acc, (self.prev + self.rounds) & MASK
        for i in range(256):
            old, phase = mem[i], i & 3
            if phase == 0:
                acc = ~(acc ^ (acc << 21)) & MASK
            elif phase == 1:
                acc ^= acc >> 5
            elif phase == 2:
                acc ^= (acc << 12) & MASK
            else:
                acc ^= acc >> 33
            acc = (acc + mem[(i + 128) & 255]) & MASK
            fresh = (mem[(old >> 3) & 255] + acc + prev) & MASK
            mem[i] = fresh
            prev = (mem[(fresh >> 11) & 255] + old) & MASK
            self.pool[i] = prev
        self.acc, self.prev, self.remaining = acc, prev, 256

    def next_u64(self):
        """从批尾往前取下一个 64 位字。"""
        if self.remaining == 0:
            self._refill()
        self.remaining -= 1
        return self.pool[self.remaining]


def keystream(key, length):
    """生成 `length` 字节的大端密钥流。"""
    text = str(key).strip()
    if not text.isdigit():
        raise ValueError("朋友圈媒体的 key 不是数字")
    gen = Isaac64(int(text))
    out = bytearray()
    while len(out) < length:
        out += gen.next_u64().to_bytes(8, "big")
    return bytes(out[:length])


def decrypt(data, key):
    """用 key 解一段朋友圈媒体字节。"""
    raw = bytes(data)
    if not raw:
        return raw
    stream = keystream(key, len(raw))
    return bytes(a ^ b for a, b in zip(raw, stream))


def looks_like_image(data):
    """按文件头判断是不是图片。"""
    if not data or len(data) < 12:
        return False
    head = bytes(data[:12])
    return (head.startswith(b"\xff\xd8\xff") or head.startswith(b"\x89PNG")
            or head[:4] == b"GIF8" or (head[:4] == b"RIFF" and head[8:12] == b"WEBP"))


def _selftest():
    """用固定向量和一次往返加解密自检。"""
    assert keystream("16606171549479941371", 16).hex() == "a8f349adb914a5ad89807503b6b5029c"
    plain = b"\xff\xd8\xff\xe0\x00\x10JFIF" + bytes(range(200))
    back = decrypt(decrypt(plain, "42"), "42")
    assert back == plain and looks_like_image(back)
    print("自检通过")
    return 0


if __name__ == "__main__":
    import sys
    if "--selftest" in sys.argv:
        sys.exit(_selftest())
    print("用法: python vyra_sns_crypto.py --selftest")
