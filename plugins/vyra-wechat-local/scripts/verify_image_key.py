# 验证图片 AES key 的扫描修复（逐偏移滑动）。
#
# 用户第 3 条：「图片我一直都是打开的，但是一直都获取不到密钥，所有图片都无法展示。」
#
# 查到根因：`_candidates` 的第二个正则（16 字符字母数字）**只试偏移 0 和 16**，
# 而微信 4.1.x 的 key 前后粘着别的字母数字、起点完全不对齐 —— 本机因此从来没命中过。
# WeFlow 的注释里写着同一件事（「改成逐偏移滑动后才命中」）。
#
# 跑法：python scripts/verify_image_key.py
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_image as wi  # noqa: E402


def main():
    samples = wi._samples()
    print("已知明文样本:", len(samples), "个")
    if not samples:
        print("没有样本 —— 这台机器上没有可用来校验的图片，无法扫描。")
        return 1

    cached = wi.cached_aes_key()
    if cached:
        print("已有缓存密钥:", cached.hex())
        return 0

    print("开始扫描（约 30-60 秒）...")
    started = time.time()
    key = wi.scan_aes_key(timeout=120.0)
    elapsed = time.time() - started
    print("扫描耗时: %.1f 秒" % elapsed)

    if not key:
        print("仍然没扫到。")
        print("下一步：确认微信里正打开着任意一张聊天图片（显示出来的大图），再跑一次。")
        return 1

    print("找到密钥:", key.hex())
    try:
        print("（ASCII 形式）:", key.decode("ascii"))
    except UnicodeDecodeError:
        print("（非 ASCII，属正常）")

    saved = wi.save_aes_key(key.hex())
    print("已写入缓存:", saved)
    if saved:
        print("路径:", wi._key_path())
    return 0


if __name__ == "__main__":
    sys.exit(main())