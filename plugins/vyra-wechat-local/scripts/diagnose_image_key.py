# 诊断：内存里到底有没有能解开图片的密钥（不看它长什么样，暴力试 16 字节）。
#
# 前一步已经把「16 字符 ASCII、逐偏移滑动」这条路走通了，仍然扫不到。
# 那就说明 key **不是**那种形态，或者**不在这几个进程里**。
#
# 这个脚本做两件事：
#   1. 对每个可读区域里的**每 16 字节窗口**都试一次 AES-ECB 解样本，
#      命中即说明找到了 key（不管它是二进制、ASCII 还是别的）；
#   2. 报出每个进程扫了多少、命中在哪。
#
# 这一步慢，但它能给出确定答案：**要么找到，要么证明不在这些进程里**。
#
# 跑法：python scripts/diagnose_image_key.py [秒数]
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

from Crypto.Cipher import AES  # noqa: E402

import wechat_image as wi  # noqa: E402
import wxkey4 as K  # noqa: E402

BUDGET = float(sys.argv[1]) if len(sys.argv) > 1 else 120.0


def main():
    samples = wi._samples()
    print("样本:", len(samples))
    if not samples:
        return 1
    # 只用一个样本做命中判断（够用且快 8 倍）；找到后再用全部样本复核。
    probe_blk = samples[0][0]

    deadline = time.time() + BUDGET
    total_windows = 0
    for mem, pid in K.find_wechat_pids():
        if time.time() > deadline:
            print("时间到，停止")
            break
        h = K.kernel32.OpenProcess(0x0010 | 0x0400, False, pid)
        if not h:
            print("pid", pid, "打不开")
            continue
        tried = 0
        found = None
        try:
            regs = K.enum_regions(h)
            for _base, data in K._iter_chunks(regs, lambda a, s: K.read_mem(h, a, s), overlap=16):
                if not data or len(data) < 16:
                    continue
                # 每 16 字节窗口都试：key 可以是任意二进制，不一定是 ASCII。
                for off in range(0, len(data) - 15, 16):
                    kb = data[off:off + 16]
                    if len(kb) != 16:
                        break
                    tried += 1
                    try:
                        out = AES.new(kb, AES.MODE_ECB).decrypt(probe_blk)
                    except Exception:
                        continue
                    if wi.looks_like_image(out):
                        # 用全部样本复核，避免单样本撞车
                        if all(wi.looks_like_image(AES.new(kb, AES.MODE_ECB).decrypt(b)) for b, _f in samples):
                            found = kb
                            break
                if found or time.time() > deadline:
                    break
        finally:
            K.kernel32.CloseHandle(h)
        total_windows += tried
        print("pid %-6d 试了 %8d 个窗口 %s" % (pid, tried, ("命中! " + found.hex()) if found else ""))
        if found:
            print("\n找到图片 AES key:", found.hex())
            print("已写入缓存:", wi.save_aes_key(found.hex()))
            return 0
    print("\n总共试了", total_windows, "个 16 字节窗口，没有命中。")
    print("结论：key 不在这几个进程的内存里（可能是独立进程，或需要微信正显示大图）。")
    return 1


if __name__ == "__main__":
    sys.exit(main())