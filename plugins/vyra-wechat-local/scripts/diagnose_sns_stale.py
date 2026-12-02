# 诊断：朋友圈为什么停更（最新一条是 11-30，而今天是 12-02）。
#
# ## 要回答的三个问题
#
#   1. 微信本地的 `sns.db` 里，**最新一条**到底是几号？
#   2. 我们解析出来的最新一条，和库里的一致吗？（不一致 = 我们的 bug）
#   3. 如果库里就只到 11-30，那是微信自己没往本地写（阅读范围问题，不是我们能修的）
#
# 跑法：python scripts/diagnose_sns_stale.py
import os
import sqlite3
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_core as core  # noqa: E402
import vyra_sns as sns  # noqa: E402


def stamp(seconds):
    try:
        return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(int(seconds)))
    except Exception:
        return "(无效)"


print("现在:", stamp(time.time()))
print()

# --- 1. 库里的原始行数（不解密 XML，只看有多少行）---
try:
    mirror = core._mirror(sns.SNS_DB_REL)
    path = mirror.out          # `_ShardMirror` 对象，真正的明文路径在 `.out`
except Exception as err:
    print("拿不到 sns.db 镜像:", type(err).__name__, err)
    sys.exit(1)

print("sns.db 镜像:", path)
try:
    con = sqlite3.connect(path)
    have = {r[1] for r in con.execute("pragma table_info(SnsTimeLine)")}
    total = con.execute("select count(*) from SnsTimeLine").fetchone()[0]
    print("SnsTimeLine 总行数:", total)
    print("列:", ", ".join(sorted(have)))
    con.close()
except Exception as err:
    print("读 sns.db 失败:", type(err).__name__, err)
    sys.exit(1)

# --- 2. 我们解析出来的最新几条 ---
try:
    posts, _interactions, skipped = sns.sns_posts()
except Exception as err:
    print("sns_posts() 失败:", type(err).__name__, err)
    sys.exit(1)

print("解析出的帖子数:", len(posts), "| 无法解析:", skipped)
newest = sorted(posts, key=lambda p: int(p.get("createTime") or 0), reverse=True)
print()
print("我们解析出的最新 5 条:")
for post in newest[:5]:
    print("  ", stamp(post.get("createTime")), "|", (post.get("username") or "")[:24],
          "|", (post.get("contentDesc") or "")[:24].replace("\n", " "))

if newest:
    top = int(newest[0].get("createTime") or 0)
    age_hours = (time.time() - top) / 3600
    print()
    print("最新一条距今: %.1f 小时（%.1f 天）" % (age_hours, age_hours / 24))

# --- 3. 库里是否有「比我们解析出的更新」的行（解析漏了？）---
print()
print("=== 结论 ===")
if newest and (time.time() - int(newest[0]["createTime"])) / 3600 < 24:
    print("解析结果里有 24 小时内的内容 —— 如果页面还显示旧的，那是页面/缓存问题。")
else:
    print("我们解析出的最新一条本身就超过 24 小时。")
    print("下一步要看：微信客户端里那条朋友圈是否存在（本地库只记录你刷到过的内容）。")