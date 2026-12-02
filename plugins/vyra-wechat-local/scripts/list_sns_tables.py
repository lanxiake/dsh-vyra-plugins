# 看朋友圈镜像库里**到底有哪些表**、各多少行。
#
# 背景：`sns.db` 镜像里报 `no such table: SnsTimeLine`，
# 但 `vyra_sns.sns_posts()` 读的就是这张表。要么表名变了（微信版本更新），
# 要么镜像解出来的不是那个库。
#
# 跑法：python scripts/list_sns_tables.py
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_core as core  # noqa: E402
import vyra_sns as sns  # noqa: E402

mirror = core._mirror(sns.SNS_DB_REL)
# ⚠️ **必须 refresh()**：第一次取到的镜像对象可能还是个空壳（0 张表）。
# `sns_rows()` 里就是这么做的（第 431 行）——我第一版漏了这步，
# 于是读到「表数 0」，差点误判成"微信换了库结构"。
mirror.refresh()
print("镜像:", mirror.out)

con = sqlite3.connect(mirror.out)
tables = [row[0] for row in con.execute(
    "select name from sqlite_master where type = 'table' order by name")]
print("表数:", len(tables))
print()

for name in tables:
    try:
        count = con.execute('select count(*) from "%s"' % name).fetchone()[0]
        print("  %-32s %d 行" % (name, count))
    except Exception as err:
        print("  %-32s 读失败：%s" % (name, type(err).__name__))

con.close()

print()
print("=== 各表前几列 ===")
con = sqlite3.connect(mirror.out)
for name in tables[:8]:
    try:
        cols = [row[1] for row in con.execute('pragma table_info("%s")' % name)]
        print("  %-32s %s" % (name, ", ".join(cols[:8])))
    except Exception:
        pass
con.close()