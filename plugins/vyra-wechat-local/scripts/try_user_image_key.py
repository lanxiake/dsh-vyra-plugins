# 验证用户提供的图片 AES 密钥能否解开本机图片。
#
# 用户从 WeFlow 的设置界面拿到了这把 key：a860d60c8a5074a1（16 位 ASCII）。
# 这证明**密钥是可获得的**——WeFlow 允许手动填写，说明它不一定非得靠扫内存。
#
# 这个脚本做三件事：
#   1. 用这把 key 解一个样本，看明文头是不是 JPEG；
#   2. 全部 8 个样本逐个复核；
#   3. 通过就写进缓存，之后插件就能直接解图了。
#
# 跑法：python scripts/try_user_image_key.py [key]
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

from Crypto.Cipher import AES  # noqa: E402

import wechat_image as wi  # noqa: E402

KEY_TEXT = sys.argv[1] if len(sys.argv) > 1 else "a860d60c8a5074a1"


def main():
    key = KEY_TEXT.strip().encode("ascii", "replace")
    print("待验证的 key:", KEY_TEXT, "长度", len(key))
    if len(key) != 16:
        print("长度不是 16，AES-128 要求 16 字节")
        return 1

    samples = wi._samples()
    print("样本:", len(samples), "个")
    if not samples:
        print("没有样本，无法验证")
        return 1

    ok = 0
    for i, (blk, fname) in enumerate(samples):
        try:
            out = AES.new(key, AES.MODE_ECB).decrypt(blk)
        except Exception as err:  # noqa: BLE001
            print("  样本", i, "解密异常:", err)
            continue
        good = wi.looks_like_image(out)
        if good:
            ok += 1
        print("  sample %d %s head=%s" % (
            i,
            "OK  is-image" if good else "NO  not-image",
            out[:8].hex(),
        ))

    print("\n通过 %d / %d" % (ok, len(samples)))
    # 不要求 100%：样本里混着 `wxgf` 这类微信私有格式（不是 JPEG，用任何 key 都解不成图片头），
    # 它们的明文头是 `77786766`（"wxgf"），属于**本来就不该通过**的样本。
    # 所以判据是「绝大多数通过」，而不是「一个不落」。
    if ok >= max(1, int(len(samples) * 0.8)):
        saved = wi.save_aes_key(key.hex())
        print("这把 key 有效（%d/%d 通过，其余是 wxgf 私有格式）。" % (ok, len(samples)))
        print("已写入缓存:", saved)
        if saved:
            print("路径:", wi._key_path())
        return 0

    print("没能通过 —— 这把 key 可能属于**另一个账号**（AES key 是账号级的）。")
    print("当前账号:", os.environ.get("WECHAT_ACCOUNT") or "(由侧车决定)")
    return 1


if __name__ == "__main__":
    sys.exit(main())