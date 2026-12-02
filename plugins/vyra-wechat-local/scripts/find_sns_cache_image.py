# 在微信本地缓存里按 md5 找朋友圈图片。
#
# ## 为什么找它
#
# 朋友圈图片的 CDN 链接已经过期（带 token 也只能拿到 120×120 的「暂时无法查看」占位图）。
# 但用户在微信客户端里**能看到图**——说明图片在本地缓存里。
#
# 微信的缓存文件名规则：通常是 `{md5}.dat`、`{md5}_h.dat`（大图）、`{md5}_t.dat`（缩略），
# 也可能在子目录里。这里把 cache 目录全捞一遍按名字匹配。
#
# 跑法：python scripts/find_sns_cache_image.py [md5]
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_core as core  # noqa: E402

# 从命令行取 md5；不给就用之前测出来的那个
target = (sys.argv[1] if len(sys.argv) > 1 else "f755635a8fda824d2e3b2a0efdfcbb5f").lower()
print("要找的 md5:", target)
print()

root = core.db_root()
base = os.path.dirname(root)
cache = os.path.join(base, "cache")
print("缓存目录:", cache)
print()

found = []
scanned = 0
for dirpath, _dirs, files in os.walk(cache):
    for name in files:
        scanned += 1
        low = name.lower()
        if target in low:
            found.append(os.path.join(dirpath, name))

print("扫描文件:", scanned)
print("命中:", len(found))
for path in found[:10]:
    print("  ", path, os.path.getsize(path), "字节")

if not found:
    print()
    print("按文件名没找到。看看缓存里文件名长什么样：")
    samples = []
    for dirpath, _dirs, files in os.walk(cache):
        for name in files[:3]:
            samples.append(os.path.join(dirpath, name))
        if len(samples) >= 8:
            break
    for path in samples[:8]:
        print("  ", os.path.basename(path), os.path.getsize(path), "字节")

# 顺带看看 msg/attach 里有没有（消息里的图片缓存在那儿）
attach = os.path.join(base, "msg")
if os.path.isdir(attach):
    hits = []
    for dirpath, _dirs, files in os.walk(attach):
        for name in files:
            if target in name.lower():
                hits.append(os.path.join(dirpath, name))
    print()
    print("msg/ 下命中:", len(hits))
    for path in hits[:5]:
        print("  ", path, os.path.getsize(path), "字节")