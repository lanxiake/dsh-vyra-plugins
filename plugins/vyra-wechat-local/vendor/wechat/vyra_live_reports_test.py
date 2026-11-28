# -*- coding: utf-8 -*-
"""`live_reports`（年度报告页，Task 12）的单元测试。

**不需要微信**：与 `vyra_live_stats_test.py` 同一套做法——`core._refresh` / `self_wxid` /
`names` / `tbl_of` / `_render` 换成假货，消息分片是临时目录里真的 sqlite 文件，
所以跑的是**真的 SQL 与真的循环**。

钉的是这一页最容易错的那几件事：

  1. **年界按 Asia/Shanghai、闭区间**：`2024-12-31 23:59:59`（上海）属于 2024，
     `2025-01-01 00:00:00`（上海）属于 2025——两端各钉一次，再各钉一条外面的邻居。
     2025 年元旦 00:00:00 上海 = UTC 2024-12-31 16:00:00，按 UTC 算年界就会把它算进 2024。
  2. **连续天数跨年不拆**：12-30 / 12-31 / 01-01 是连着的 3 天。
  3. **`years` 只按年份分**：同一条消息在 UTC 是 2024、在上海是 2025，它要算 2025。
  4. **双人报告的两个数**：我发的 / 对方发的（系统消息两边都不算）；共同话题只收
     两边都说过至少一次的词；`dual` 只扫那一张会话表。
  5. **不完整就不给数**：撞上限时 `total` 是 `None`、点名被截断的会话。

由 `test/live/sidecar-registration.test.js` spawn；也可单独跑：
    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_live_reports_test.py
"""
import calendar
import os
import shutil
import sqlite3
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import vyra_live as L  # noqa: E402

_REAL_CORE = L.core

ME = "wxid_me"

_TMP_COUNTER = []


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


def _ok(name):
    print("ok: %s" % name)


def _shanghai(y, mo, d, h=12, mi=0, s=0):
    """上海墙上时间（+8）→ unix 秒（历史夏令时那几年由调用方自己减一小时）。

    与 `statistics` 那边的写法一样：`timegm` 给的是「把这段墙上时间当成 UTC」的秒数，
    上海比它**早** 8 小时，所以减掉。
    """
    return calendar.timegm((y, mo, d, h, mi, s)) - 8 * 3600


class _FakeCore:
    """替换 `vyra_live.core`：分片是临时目录里真的 sqlite 文件。"""

    EnvError = type("EnvError", (RuntimeError,), {})

    def __init__(self, shards, names, senders):
        self._cache = {
            "msg": [path for path, _tables in shards],
            "tables": {path: set(tables) for path, tables in shards},
            "senders": {path: senders for path, _tables in shards},
            "contact": None,
        }
        self._names = dict(names)

    def _refresh(self):
        pass

    def self_wxid(self):
        return ME

    def db_root(self):
        return os.path.join(HERE, "__no_such_account__", "db_storage")

    def tbl_of(self, talker):
        return "Msg_" + talker

    def names(self):
        return dict(self._names)

    # **必须是 `_stats_connect`**：扫描走它（Task 11 留的可替换点）。漏了它就会连到
    # **真的**微信库上去（本机的报告于是混进测试数据，或者在没有微信的机器上直接失败）。
    @staticmethod
    def _stats_connect(path):
        return sqlite3.connect(path)

    @staticmethod
    def _render(_lt, content):
        """真的 `core._render` 要解压 / 剥前缀；这里直接当 UTF-8 文本（测试里没有压缩）。"""
        if content is None:
            return ""
        if isinstance(content, str):
            return content
        return bytes(content).decode("utf-8")


def _tbl(talker):
    return "Msg_" + talker


def _write_shard(path, tables):
    """`tables = {表名: [(ct, lt, sid, lid, content), …]}`；`bad` 开头的表名不建（查询会抛）。"""
    con = sqlite3.connect(path)
    try:
        for tbl, rows in tables.items():
            if tbl.startswith("bad"):
                continue
            con.execute("create table [%s] (create_time integer, local_type integer,"
                        " message_content blob, real_sender_id integer, local_id integer,"
                        " source blob, packed_info_data blob)" % tbl)
            con.executemany("insert into [%s] (create_time, local_type, message_content,"
                            " real_sender_id, local_id) values (?,?,?,?,?)" % tbl,
                            [(ct, lt, c.encode("utf-8") if isinstance(c, str) else c, sid, lid)
                             for ct, lt, sid, lid, c in rows])
        con.commit()
    finally:
        con.close()


def _install(tmp, shards, names=None, senders=None, unreadable=()):
    indexed = []
    for tables in shards:
        index = len(_TMP_COUNTER)
        _TMP_COUNTER.append(None)
        path = os.path.join(tmp, "report_%d.db" % index)
        _write_shard(path, tables)
        indexed.append((path, [t for t in tables if not t.startswith("bad")] + list(unreadable)))
    L.core = _FakeCore(indexed, names or {}, senders or {})
    return L.core


def _run(**args):
    return L.DISPATCH["live_reports"](args)


# ---------------------------------------------------------------------------

def test_year_boundary_is_shanghai_and_closed(tmp):
    """年界两端各钉一次，外面各钉一条邻居。

    这几个秒数**写死**，是从 `zoneinfo` 的 `Asia/Shanghai` 上读出来的
    （`2024-12-31 23:59:59` → 1735660799、`2025-01-01 00:00:00` → 1735660800）：
    用算出来的数去钉算出来的数，只会证明「两边算得一样」，证明不了「算得对」。
    """
    dm = "wxid_a"
    LAST_2024 = 1735660799          # 上海 2024-12-31 23:59:59
    FIRST_2025 = 1735660800         # 上海 2025-01-01 00:00:00（UTC 仍是 2024-12-31 16:00）
    NEXT_2026 = 1767196800          # 上海 2026-01-01 00:00:00
    if _shanghai(2024, 12, 31, 23, 59, 59) != LAST_2024:
        _fail("测试帮手自己算错了：上海 2024-12-31 23:59:59 应当是 %d" % LAST_2024)
    if _shanghai(2025, 1, 1, 0, 0, 0) != FIRST_2025:
        _fail("测试帮手自己算错了：上海 2025-01-01 00:00:00 应当是 %d" % FIRST_2025)

    rows = [
        (LAST_2024 - 1, 1, 2, 1, "前一秒"),
        (LAST_2024, 1, 2, 2, "2024 的最后一秒"),
        (FIRST_2025, 1, 2, 3, "2025 的第一秒"),
        (NEXT_2026, 1, 2, 4, "下一年"),
    ]
    _install(tmp, [{_tbl(dm): rows}], names={dm: "小李"}, senders={2: "wxid_a"})

    y24 = _run(action="annual", year=2024)
    if y24.get("ok") is not True:
        _fail("annual 2024 没有成功：%r" % (y24,))
    if y24["total"] != 2 or y24["byDay"] != {"2024-12-31": 2}:
        _fail("2024 年应当是「前一秒」与「最后一秒」两条：%r / %r"
              % (y24["total"], y24["byDay"]))
    if y24["until"] != LAST_2024:
        _fail("2024 的终点应当是上海 12-31 23:59:59（闭区间）：%r" % (y24["until"],))
    if y24["since"] != _shanghai(2024, 1, 1, 0, 0, 0):
        _fail("2024 的起点应当是上海 01-01 00:00:00：%r" % (y24["since"],))

    y25 = _run(action="annual", year=2025)
    if y25["total"] != 1 or y25["byDay"] != {"2025-01-01": 1}:
        _fail("2025 年应当只有元旦那一秒：%r / %r" % (y25["total"], y25["byDay"]))
    if y25["since"] != FIRST_2025:
        _fail("2025 的起点应当是上海 01-01 00:00:00：%r" % (y25["since"],))
    # 2025 元旦 00:00 上海 = UTC 2024-12-31 16:00：按 UTC 算年界会把它算进 2024。
    if y25["since"] != calendar.timegm((2024, 12, 31, 16, 0, 0)):
        _fail("2025 的起点在 UTC 里应当是 2024-12-31 16:00:00")
    _ok("test_year_boundary_is_shanghai_and_closed")


def test_years_uses_shanghai_calendar(tmp):
    dm = "wxid_a"
    rows = [
        (_shanghai(2024, 6, 1), 1, 2, 1, "2024"),
        (_shanghai(2025, 1, 1, 0, 0, 0), 1, 2, 2, "跨年那一秒"),
        (_shanghai(2025, 3, 1), 1, 2, 3, "2025"),
        (_shanghai(2024, 12, 31, 23, 59, 59), 1, 2, 4, "2024 最后一秒"),
    ]
    _install(tmp, [{_tbl(dm): rows}], names={dm: "小李"}, senders={2: "wxid_a"})
    out = _run(action="years")
    if out.get("ok") is not True:
        _fail("years 没有成功：%r" % (out,))
    table = {row["year"]: row["count"] for row in out["years"]}
    if table != {2024: 2, 2025: 2}:
        _fail("按上海分年应当是 2024:2 / 2025:2：%r" % (table,))
    if [row["year"] for row in out["years"]] != [2024, 2025]:
        _fail("年份要按升序给：%r" % (out["years"],))
    _ok("test_years_uses_shanghai_calendar")


def test_streak_spans_year_boundary(tmp):
    """12-30 / 12-31 / 01-01 是连着的 3 天：报告不该在 12-31 与 01-01 之间断开。"""
    dm = "wxid_a"
    rows = [
        (_shanghai(2024, 12, 30, 10), 1, 2, 1, "a"),
        (_shanghai(2024, 12, 31, 10), 1, 2, 2, "b"),
        (_shanghai(2025, 1, 1, 10), 1, 2, 3, "c"),
        (_shanghai(2025, 1, 4, 10), 1, 2, 4, "d"),
    ]
    _install(tmp, [{_tbl(dm): rows}], names={dm: "小李"}, senders={2: "wxid_a"})
    out = _run(action="annual", year=2024)
    streak = out["longestStreak"]
    if streak["days"] != 2:
        _fail("2024 年里只有 12-30 与 12-31 两天（01-01 属于 2025）：%r" % (streak,))
    if streak["from"] != "2024-12-30" or streak["to"] != "2024-12-31":
        _fail("首尾应当是 12-30 至 12-31：%r" % (streak,))
    _ok("test_streak_spans_year_boundary")


def test_annual_numbers_are_consistent(tmp):
    dm = "wxid_a"
    group = "123@chatroom"
    # 「天气」「不错」在语料里反复出现、左右邻字也换着来（句首 / 句中的「天气」），
    # 所以它们会被学成词；「你好呀今天」只在一条里出现，学不出来、也不该进话题。
    rows_dm = [
        (_shanghai(2025, 3, 1, 9), 1, 2, 1, "你好呀今天的天气不错"),
        (_shanghai(2025, 3, 1, 10), 1, 1, 2, "是啊今天天气真的不错呀"),
        (_shanghai(2025, 3, 2, 9), 3, 2, 3, b"\x00\x01binary"),
        (_shanghai(2025, 3, 3, 9), 10000, None, 4, "撤回了一条消息"),
    ]
    rows_group = [(_shanghai(2025, 3, 4, 9), 1, 3, 1, "群里说的话")]
    _install(tmp, [{_tbl(dm): rows_dm, _tbl(group): rows_group}],
             names={dm: "小李", group: "老王群"}, senders={1: ME, 2: "wxid_a", 3: "wxid_wang"})
    out = _run(action="annual", year=2025)
    if out["total"] != 5 or out["totalExact"] is not True:
        _fail("2025 年应当是 5 条且精确：%r / %r" % (out["total"], out["totalExact"]))
    if out["mine"] != 1 or out["theirs"] != 3 or out["system"] != 1:
        _fail("我/对方/系统应当是 1/3/1：%r / %r / %r" % (out["mine"], out["theirs"], out["system"]))
    if out["mine"] + out["theirs"] + out["system"] != out["total"]:
        _fail("三类相加不等于总数")
    if sum(out["byDay"].values()) != out["total"]:
        _fail("每日合计不等于总数")
    if sum(out["byHour"]) != out["total"] or sum(out["byWeekday"]) != out["total"]:
        _fail("小时 / 星期直方图的合计不等于总数")
    if sum(out["byType"].values()) != out["total"]:
        _fail("类型合计不等于总数：%r" % (out["byType"],))
    words = [row["word"] for row in out["topWords"]]
    if "天气" not in words or "不错" not in words:
        _fail("反复出现的「天气」「不错」应当进话题：%r" % (words,))
    if any("撤回" in w for w in words):
        _fail("系统消息的词不该进话题：%r" % (words,))
    mine_words = {row["word"] for row in out["topWords"] if row["mine"] > 0}
    theirs_words = {row["word"] for row in out["topWords"] if row["theirs"] > 0}
    if "天气" not in mine_words or "天气" not in theirs_words:
        _fail("「天气」两边都说过，两个桶里都要有：我 %r / 对方 %r" % (mine_words, theirs_words))
    if out["sessions"] != 2:
        _fail("会话数应当是 2：%r" % (out["sessions"],))
    _ok("test_annual_numbers_are_consistent")


def test_annual_is_incomplete_when_capped(tmp):
    dm = "wxid_a"
    rows = [(_shanghai(2025, 3, 1, 9) + i, 1, 2, i + 1, "字") for i in range(5)]
    _install(tmp, [{_tbl(dm): rows}], names={dm: "小李"}, senders={2: "wxid_a"})
    capped = _run(action="annual", year=2025, cap=5)
    if capped["total"] is not None or capped["totalExact"] is not False:
        _fail("撞上限时不许给总数：%r / %r" % (capped["total"], capped["totalExact"]))
    if capped["truncatedTalkers"] != [dm]:
        _fail("要点名被截断的会话：%r" % (capped["truncatedTalkers"],))
    if capped["truncated"] is not True:
        _fail("truncated 必须是 True")
    exact = _run(action="annual", year=2025, cap=100)
    if exact["total"] != 5 or exact["totalExact"] is not True:
        _fail("没撞上限时就该精确：%r" % (exact.get("total"),))
    _ok("test_annual_is_incomplete_when_capped")


def test_dual_counts_both_sides_and_only_that_talker(tmp):
    a = "wxid_a"
    b = "wxid_b"
    # 「周末」「爬山」两边都反复说（左右邻字也换着来），所以会被学成共同话题；
    # 「只说我」只在我这边出现，不能算「共同」。
    rows_a = [
        (_shanghai(2025, 5, 1, 9), 1, 1, 1, "周末去爬山吗"),
        (_shanghai(2025, 5, 2, 9), 1, 2, 2, "好呀周末爬山"),
        (_shanghai(2025, 5, 3, 9), 1, 1, 3, "下周周末还爬山吗"),
        (_shanghai(2025, 5, 3, 10), 1, 1, 4, "只说我自己的事"),
        (_shanghai(2025, 5, 3, 11), 1, 1, 5, "只说我自己的事呀"),
        (_shanghai(2025, 5, 4, 9), 10000, None, 6, "撤回了一条消息"),
    ]
    rows_b = [(_shanghai(2025, 5, 5, 9), 1, 1, 1, "别人说的话不该进双人报告")]
    _install(tmp, [{_tbl(a): rows_a, _tbl(b): rows_b}], names={a: "小李", b: "小张"},
             senders={1: ME, 2: "wxid_b"})
    out = _run(action="dual", year=2025, talker=a)
    if out.get("ok") is not True:
        _fail("dual 没有成功：%r" % (out,))
    if out["aCount"] != 4 or out["bCount"] != 1:
        _fail("我 4 条 / 对方 1 条（系统消息不算）：%r / %r" % (out["aCount"], out["bCount"]))
    if out["total"] != 5:
        _fail("双人报告的总数只含我和 TA、不含系统消息：%r" % (out["total"],))
    words = {row["word"] for row in out["commonWords"]}
    if "周末" not in words and "爬山" not in words:
        _fail("两边都说过「周末」「爬山」，应当进共同话题：%r" % (out["commonWords"],))
    if any("只说我" in w for w in words) or "自己" in words:
        _fail("只在我这边出现的词不是「共同话题」：%r" % (words,))
    if out["name"] != "小李":
        _fail("名字应当取会话的显示名：%r" % (out["name"],))
    if out["byDay"] and sum(out["byDay"].values()) != 6:
        _fail("双人报告的每日合计应当只含这个会话（系统消息也占一天）：%r" % (out["byDay"],))
    missing = _run(action="dual", year=2025)
    if missing.get("error_code") != "bad_args":
        _fail("dual 不给 talker 必须是 bad_args：%r" % (missing,))
    _ok("test_dual_counts_both_sides_and_only_that_talker")


def test_bad_args_and_env_are_reported_not_swallowed(tmp):
    dm = "wxid_a"
    _install(tmp, [{_tbl(dm): [(_shanghai(2025, 1, 2), 1, 2, 1, "字")]}],
             names={dm: "小李"}, senders={2: "wxid_a"})
    if _run(action="monthly").get("error_code") != "bad_args":
        _fail("认不出 action 必须是 bad_args")
    if _run(action="annual", year="去年").get("error_code") != "bad_args":
        _fail("year 不是数字必须是 bad_args")
    if _run(action="annual", year=3000).get("error_code") != "bad_args":
        _fail("越界的 year 必须是 bad_args")
    if not str(_run(action="annual", year=3000).get("suggestion") or "").strip():
        _fail("bad_args 也要给一句怎么办")
    # 没写「今年」的一年：照样成功、总数 0——那不是失败。
    empty = _run(action="annual", year=2020)
    if empty.get("ok") is not True or empty["total"] != 0:
        _fail("空年份应当是 ok=True / total=0：%r" % (empty,))

    class _Broken:
        EnvError = type("EnvError", (RuntimeError,), {})

        def _refresh(self):
            raise self.EnvError("微信未运行")

    L.core = _Broken()
    env = _run(action="annual", year=2025)
    if env.get("error_code") != "env_not_ready":
        _fail("微信没运行时必须是 env_not_ready（不是空结果）：%r" % (env,))
    if not str(env.get("suggestion") or "").strip():
        _fail("环境失败也要给一句怎么办")
    L.core = _REAL_CORE
    _ok("test_bad_args_and_env_are_reported_not_swallowed")


def main():
    tmp = tempfile.mkdtemp(prefix="vyra-live-reports-")
    try:
        tests = [
            test_year_boundary_is_shanghai_and_closed,
            test_years_uses_shanghai_calendar,
            test_streak_spans_year_boundary,
            test_annual_numbers_are_consistent,
            test_annual_is_incomplete_when_capped,
            test_dual_counts_both_sides_and_only_that_talker,
            test_bad_args_and_env_are_reported_not_swallowed,
        ]
        for one in tests:
            one(tmp)
    finally:
        L.core = _REAL_CORE
        shutil.rmtree(tmp, ignore_errors=True)
    print("OK: %d" % len(tests))
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
