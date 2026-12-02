# 查 `SnsTimeLine` 里**最新一条**的真实时间。
#
# 要回答：是「库里就只到 11-30」（微信没往本地写新内容，刷朋友圈才会写），
# 还是「库里有更新的、我们没解析出来」。
#
# 跑法：python scripts/probe_sns_newest.py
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


mirror = core._mirror(sns.SNS_DB_REL)
mirror.refresh()          # 不 refresh 会拿到空壳（见 list_sns_tables.py 的注释）
con = sqlite3.connect(mirror.out)

cols = [r[1] for r in con.execute("pragma table_info(SnsTimeLine)")]
print("SnsTimeLine 列:", ", ".join(cols))
has_time = "create_time" in cols

rows = con.execute("select tid, user_name, content from SnsTimeLine").fetchall()
print("总行数:", len(rows))
print()

# 时间在 content 的 XML 里（<createTime>…</createTime>）。
# `create_time` 列若存在则更可靠，优先用它。
found = []
for tid, user, content in rows:
    seconds = 0
    if has_time:
        try:
            got = con.execute(
                "select create_time from SnsTimeLine where tid = ?", (tid,)).fetchone()
            seconds = int(got[0] or 0) if got else 0
        except Exception:
            seconds = 0
    if not seconds and content:
        match = re.search(r"<createTime>(\d+)</createTime>", content)
        if match:
            seconds = int(match.group(1))
    found.append((seconds, user, content))

found.sort(key=lambda item: item[0], reverse=True)
print("最新 8 条（按时间）：")
for seconds, user, content in found[:8]:
    text = ""
    match = re.search(r"<contentDesc>(.*?)</contentDesc>", content or "", re.S)
    if match:
        text = re.sub(r"<[^>]+>", "", match.group(1))[:28].replace("\n", " ")
    print("  %s | %-24s | %s" % (stamp(seconds), (user or "")[:24], text))

print()
now = time.time()
newest = found[0][0] if found else 0
print("现在:", stamp(now))
print("库里最新:", stamp(newest))
if newest:
    print("距今: %.1f 小时（%.1f 天）" % ((now - newest) / 3600, (now - newest) / 86400))

# 有没有 24 小时内的
recent = [item for item in found if now - item[0] < 86400]
print()
print("24 小时内的帖子数（库里）:", len(recent))
if recent:
    print("  说明微信确实写了新内容，是我们没取到/没解析。")
else:
    print("  库里就没有 24 小时内的内容 —— 微信只在【你刷朋友圈】时才把新帖写进本地库。")

con.close()