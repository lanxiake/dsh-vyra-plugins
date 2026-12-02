# 钉死「`tool_timeline` 必须先 `_refresh()`」。
#
# ## 为什么要有这条
#
# 2026-12-02 实测：`footprint.timeline` 返回 `{segments: [], scanned: 全 0}`，
# 看起来像"这段时间没有消息"——而实际上那个区间有 32 段。
#
# 根因：`tool_timeline` 是页面上**第一条**碰 `core._cache` 的调用。
# `footprint.get` 走 `live_footprint`（内部会预热），而 timeline 直接用缓存，
# 拿到空列表 → `for path in []` 循环 0 次 → 静默返回空。
#
# **最坏的地方是它不报错**：一个空数组和"真的没有数据"长得一模一样。
#
# 这条测试在**冷缓存**状态下调 `tool_timeline`，要求它自己把缓存预热起来。
#
# 跑法：python vyra_live_timeline_test.py
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import wechat_core as core  # noqa: E402
import vyra_live as live  # noqa: E402


def check(cond, message):
    if not cond:
        print("FAIL:", message)
        raise SystemExit(1)


def _clear_cache():
    """把 core 的缓存清成"从没加载过"的样子。"""
    core._cache["msg"] = None
    core._cache["tables"] = {}
    core._cache["senders"] = {}
    core._cache["contact"] = None
    core._cache["root"] = None
    core._cache["rels"] = None


def test_cold_cache_still_scans():
    """冷缓存下 `tool_timeline` 也要能扫到数据（它必须自己预热）。"""
    _clear_cache()
    check(not core._cache["msg"], "准备工作：缓存应当是冷的")

    # 用一个**有消息的区间**。取最近 90 天，几乎不可能一条都没有。
    until = int(time.time())
    since = until - 90 * 86400

    out = live.tool_timeline({"since": since, "until": until})
    check(out.get("ok") is True, "tool_timeline 应当成功")

    scanned = out.get("scanned") or {}
    check(scanned.get("tables_total", 0) > 0,
          "冷缓存下 tables_total 应当是正数——为 0 说明没预热，"
          "函数会静默返回空（这正是那个 bug 的样子）")
    check(scanned.get("tables_queried", 0) > 0,
          "应当真的查过表（tables_queried > 0）")

    segments = out.get("segments") or []
    check(len(segments) > 0,
          "最近 90 天应当有时间轴段；为 0 要么真没消息，要么又没预热")

    # 每段的字段要齐（页面按这些字段画）
    first = segments[0]
    for field in ("talker", "name", "start", "end", "mine", "theirs", "replied"):
        check(field in first, "时间轴段缺少字段：%s" % field)
    check(first["end"] >= first["start"], "段的 end 不该早于 start")

    print("ok: test_cold_cache_still_scans（%d 段）" % len(segments))


def test_segments_are_sorted_and_contiguous():
    """段要按时间升序，且每段内部的条数与起止时间自洽。"""
    _clear_cache()
    until = int(time.time())
    since = until - 30 * 86400
    out = live.tool_timeline({"since": since, "until": until})
    segments = out.get("segments") or []
    if len(segments) < 2:
        print("ok: test_segments_are_sorted_and_contiguous（段太少，跳过顺序检查）")
        return

    for prev, nxt in zip(segments, segments[1:]):
        check(prev["start"] <= nxt["start"], "段必须按 start 升序")
    for seg in segments:
        check(seg["mine"] + seg["theirs"] > 0, "每段至少有一条消息")
    print("ok: test_segments_are_sorted_and_contiguous（%d 段）" % len(segments))


def test_empty_range_is_honest():
    """真空区间返回空段 + **非零**的 scanned（证明它真的扫过）。"""
    _clear_cache()
    # 1970 年的一小时：必定没有消息
    out = live.tool_timeline({"since": 3600, "until": 7200})
    check(out.get("ok") is True, "空区间也应当成功")
    check((out.get("segments") or []) == [], "空区间不该有段")
    scanned = out.get("scanned") or {}
    check(scanned.get("tables_total", 0) > 0,
          "空区间也要扫过表（tables_total > 0）——否则分不清"
          "「真没有」与「没读库」")
    print("ok: test_empty_range_is_honest")


def main():
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
    print("\n全部通过")


if __name__ == "__main__":
    main()