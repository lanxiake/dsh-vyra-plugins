# 验证：库里 12-02 的新帖，我们解析出来了吗？解析出的 createTime 对不对？
#
# `sns.timeline` 返回的最新只到 11-30，但库里最新是 12-02 12:28。
# 假设：新帖的 XML 结构变了、`parse_post` 解析失败 → `createTime` 为 0
#       → `sort_posts` 把它排到最后 → 页面"最新"就是旧的。
#
# 跑法：python scripts/check_sns_parse.py
import os
import re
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


# --- 1. 从库里取 5 条最新的原始 XML（按 XML 里的 createTime）---
mirror = core._mirror(sns.SNS_DB_REL)
mirror.refresh()
con = sqlite3.connect(mirror.out)
rows = con.execute("select tid, user_name, content from SnsTimeLine").fetchall()
con.close()

raw = []
for tid, user, content in rows:
    match = re.search(r"<createTime>(\d+)</createTime>", content or "")
    seconds = int(match.group(1)) if match else 0
    raw.append((seconds, tid, user, content))
raw.sort(key=lambda item: item[0], reverse=True)

print("=== 库里最新 5 条的**原始 XML** ===")
for seconds, tid, user, content in raw[:5]:
    print("  tid=%s  XML里的createTime=%s" % (tid, stamp(seconds)))

# --- 2. 我们对同样的行解析出什么 ---
print()
print("=== 我们对这 5 条的解析结果 ===")
now = time.time()
for seconds, tid, user, content in raw[:5]:
    parsed = sns.parse_post(tid, user, content) if hasattr(sns, "parse_post") else None
    if parsed is None:
        print("  tid=%s  → parse_post 返回 None（解析失败）" % tid)
        continue
    got = parsed.get("createTime")
    print("  tid=%s  createTime=%s（原文 %s）%s" % (
        tid, stamp(got),
        stamp(seconds),
        "✅" if int(got or 0) == seconds else "❌ 对不上",
    ))

# --- 3. sns_posts() 全量：有多少条 createTime 是 0 / 缺失 ---
print()
print("=== sns_posts() 全量检查 ===")
try:
    posts, _interactions, skipped = sns.sns_posts()
except Exception as err:
    print("sns_posts 失败:", err)
    sys.exit(1)

zero = [p for p in posts if not int(p.get("createTime") or 0)]
recent = [p for p in posts if now - int(p.get("createTime") or 0) < 86400]
print("解析出 %d 条，其中 createTime 为 0 的 %d 条，跳过的 %d 行" % (
    len(posts), len(zero), skipped))
print("解析结果里 24 小时内的帖子:", len(recent), "条")
print()
if zero:
    print("⚠️ 有 %d 条解析不出时间 —— 它们会被排到最后，页面就看不到。" % len(zero))
    for post in zero[:5]:
        print("   ", (post.get("username") or "")[:24], "|",
              (post.get("contentDesc") or "")[:30].replace("\n", " "))
else:
    print("createTime 全都有值。")
    print("那么问题在排序或分页，不在解析。")

# --- 4. 排序后的前 5 条（页面拿到的就是它）---
print()
print("=== 排序后前 5 条（页面看到的顺序）===")
ordered = sns.sort_posts(posts)
for post in ordered[:5]:
    print("  ", stamp(post.get("createTime")), "|",
          (post.get("username") or "")[:24], "|",
          (post.get("contentDesc") or "")[:26].replace("\n", " "))