# 反向找：把缓存里每张图的**内容 md5** 算出来，看有没有与朋友圈记录对得上的。
#
# ## 为什么
#
# 缓存文件名本身就是 md5（`1a76e90729ce1585ba8409e5fcf6397c` 这种），
# 但朋友圈记录里的 md5（`f755635a8fda824d2e3b2a0efdfcbb5f`）在文件名里找不到。
#
# 两种可能：
#   a) 文件名用的不是**原图**的 md5（可能是缩略图、或加密前的密文 md5）
#   b) 这张图确实没缓存
#
# 这个脚本把缓存里所有图片文件的**内容 md5** 算出来，双向对照。
#
# 跑法：python scripts/match_sns_cache_md5.py
import hashlib
import os
import re
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_core as core  # noqa: E402
import vyra_sns as sns  # noqa: E402


def image_md5(path):
    try:
        with open(path, "rb") as handle:
            head = handle.read(16)
        # 只处理图片：PNG / JPEG / GIF / WebP
        is_png = head[:4] == b"\x89PNG"
        is_jpg = head[:2] == b"\xff\xd8"
        is_gif = head[:3] == b"GIF"
        is_webp = head[:4] == b"RIFF" and head[8:12] == b"WEBP"
        if not (is_png or is_jpg or is_gif or is_webp):
            return None
        digest = hashlib.md5()
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(1 << 20), b""):
                digest.update(chunk)
        return digest.hexdigest()
    except Exception:
        return None


# --- 1. 收集朋友圈记录里的 md5 ---
mirror = core._mirror(sns.SNS_DB_REL)
mirror.refresh()
con = sqlite3.connect(mirror.out)
rows = con.execute("select tid, user_name, content from SnsTimeLine").fetchall()
con.close()

wanted = {}          # md5 -> tid
for tid, user, content in rows:
    for match in re.finditer(r"<md5>([0-9a-fA-F]{32})</md5>", content or ""):
        wanted[match.group(1).lower()] = tid

print("朋友圈记录里的图片 md5 数:", len(wanted))

# --- 2. 扫缓存，算内容 md5 ---
base = os.path.dirname(core.db_root())
cache = os.path.join(base, "cache")
by_content = {}
scanned = 0
images = 0
for dirpath, _dirs, files in os.walk(cache):
    for name in files:
        scanned += 1
        path = os.path.join(dirpath, name)
        digest = image_md5(path)
        if digest is None:
            continue
        images += 1
        by_content[digest] = path

print("缓存扫描:", scanned, "个文件，其中图片", images, "张")
print()

# --- 3. 对照 ---
hit = [md5 for md5 in wanted if md5 in by_content]
print("命中的 md5 数:", len(hit), "/", len(wanted))
for md5 in hit[:10]:
    print("  ", md5, "→", by_content[md5])

if not hit:
    print()
    print("内容 md5 也没对上。说明缓存里存的不是这些图（或者文件名与内容 md5 都无关）。")
    # 再试一层：文件名 md5 与记录 md5 有无交集
    names = set()
    for dirpath, _dirs, files in os.walk(cache):
        for name in files:
            names.add(os.path.splitext(name)[0].lower())
    overlap = names & set(wanted)
    print("文件名与记录 md5 的交集:", len(overlap))