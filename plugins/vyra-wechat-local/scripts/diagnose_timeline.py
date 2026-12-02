# 诊断：`live_timeline` 为什么返回空（scanned 全是 0）。
#
# 现象：`footprint.get` 能扫 95 张表，`footprint.timeline` 的 `scanned` 却是 `{}`。
# 这说明 `tool_timeline` **执行了**（否则会报错），但 `core._cache["msg"]` 是空的。
#
# 这个脚本在**同一个进程里**先调 footprint 预热、再调 timeline，逐层打印
# `core._cache` 的状态，定位到底是哪一层没拿到数据。
#
# 跑法：python scripts/diagnose_timeline.py
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_core as core  # noqa: E402
import vyra_live as live  # noqa: E402


def show_cache(label):
    cache = getattr(core, "_cache", None)
    if cache is None:
        print(f"  {label}: core._cache 不存在")
        return
    msg = cache.get("msg")
    tables = cache.get("tables") or {}
    print(f"  {label}: msg 分片 {len(msg) if msg is not None else 'None'}"
          f" | tables 条目 {len(tables)}")
    if msg:
        first = msg[0]
        print(f"    第一个分片: {first}")
        print(f"    它的表数: {len(tables.get(first) or ())}")


print("=== 1. 未预热时 ===")
show_cache("调用前")

start = int(time.mktime(time.strptime("2026-12-01", "%Y-%m-%d")))
end = start + 86400

print("\n=== 2. 预热（调 footprint）===")
foot = live.tool_footprint({"since": start, "until": end})
print("  footprint total:", foot.get("total"), " scanned:", foot.get("scanned"))
show_cache("预热后")

print("\n=== 3. 调 timeline ===")
out = live.tool_timeline({"since": start, "until": end})
print("  ok:", out.get("ok"))
print("  segments:", len(out.get("segments") or []))
print("  scanned:", out.get("scanned"))
show_cache("timeline 后")

print("\n=== 4. 直接看 _timeline_rows 能不能取到行 ===")
cache = core._cache
msg = cache.get("msg") or ()
tables = cache.get("tables") or {}
if not msg:
    print("  msg 为空 —— 这就是根因：timeline 拿不到分片清单")
else:
    first = msg[0]
    names = tables.get(first) or ()
    print(f"  第一个分片有 {len(names)} 张表")
    if names:
        where = " where create_time >= ? and create_time <= ?"
        try:
            conn = live._stats_connect(first)
            rows = live._timeline_rows(conn, names[0], where, [start, end], 10)
            print(f"  第一张表 {names[0]} 取出 {len(rows)} 行")
            conn.close()
        except Exception as err:
            print(f"  取行失败: {type(err).__name__}: {err}")