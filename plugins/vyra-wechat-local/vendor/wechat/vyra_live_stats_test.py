# -*- coding: utf-8 -*-
"""`live_stats` 的**一次扫描**语义的单元测试。

**不需要微信**：`core._refresh` / `self_wxid` / `names` / `tbl_of` 换成假货，消息分片
是临时目录里真的 sqlite 文件（`create_time / local_type / real_sender_id / local_id`
四列，与 `wechat_core._msg_select` 取的那几列一致），所以跑的是**真的 SQL 与真的循环**。

钉的是评审最在意的几件事：

  1. 一次扫描同时给出四样数字（总数 / 每日 / 类型 / 排行），且**互相对得上**
     （`byDay` 求和 = `total`、`byHour` 求和 = `total`、`mine + theirs + system` = `total`）；
  2. **不完整就不给数**：撞单会话上限、或某张表读不了时 `total` 是 `None`、`totalExact` 是假、
     被截断的会话**点名**；
  3. 时间窗是**闭区间**，且日界按 Asia/Shanghai（含 1986 年那份历史夏令时）；
  4. 群消息 `sender` 为空归 `unknown`，单聊归 `talker`，系统消息进总数不进 mine/theirs；
  5. 跨分片 / 同会话重复的 `localId` 只算一条。

由 `test/live/analytics-sidecar.test.js` spawn；也可单独跑：
    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_live_stats_test.py
"""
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


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


def _ok(name):
    print("ok: %s" % name)


def _shanghai(y, mo, d, h=12, mi=0, s=0):
    """上海本地时刻（+8 的墙上时间）→ unix 秒。历史夏令时那几年由调用方自己减一小时。"""
    import calendar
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


def _tbl(talker):
    return "Msg_" + talker


def _write_shard(path, tables):
    """`tables = {表名: [(ct, lt, sid, lid), …]}`。

    `bad` 开头的表名**不建表**：查询它会抛 `OperationalError`，用来走「有表读不了」那条路。
    """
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
                            [(ct, lt, b"", sid, lid) for ct, lt, sid, lid in rows])
        con.commit()
    finally:
        con.close()


def _install(tmp, shards, names=None, senders=None, unreadable=()):
    """把假 core 装上去。`shards = [({表名: 行}, …), …]`，每个元素是一个消息分片。

    `unreadable`：**登记在 `_cache["tables"]` 里、但库里没有这张表**（查询会抛）——
    `wechat_core` 的 `tables()` 就是先登记、真查询时才可能失败的，所以「有表读不了」
    必须这么造，不能靠「表名不存在所以不登记」。

    分片文件名带一个递增序号：同一个临时目录会被多个用例复用，`message_0.db` 撞名会让
    `create table` 直接抛（测的就不是扫描了）。
    """
    indexed = []
    for tables in shards:
        index = len(_TMP_COUNTER)
        _TMP_COUNTER.append(None)
        path = os.path.join(tmp, "message_%d.db" % index)
        _write_shard(path, tables)
        indexed.append((path, [t for t in tables if not t.startswith("bad")] + list(unreadable)))
    L.core = _FakeCore(indexed, names or {}, senders or {})
    return L.core


_TMP_COUNTER = []


def _run(**args):
    return L.DISPATCH["live_stats"](args)


# ---------------------------------------------------------------------------

def test_one_scan_yields_every_number_consistently(tmp):
    dm = "wxid_a"
    other = "wxid_b"
    group = "123@chatroom"
    rows_dm = [
        (_shanghai(2026, 1, 15, 12), 1, 2, 1),          # 对方（单聊）
        (_shanghai(2026, 1, 15, 13), 1, 1, 2),          # 我
        (_shanghai(2026, 1, 15, 23, 30), 3, 2, 3),      # 对方发的图片，23:30 仍是当天
        (_shanghai(2026, 1, 16, 0, 10), 10000, None, 4),  # 系统消息：进总数，不进 mine/theirs
    ]
    rows_group = [
        (_shanghai(2026, 1, 15, 12), 1, 3, 1),          # 群里 王五 说的（sid 3）
        (_shanghai(2026, 1, 15, 12), 1, None, 2),       # 群里拿不到 sender → unknown
    ]
    # ① 每个会话都要能在 `names()` 里反解出来（`wechat_core.tbl_of` 的逆关系）。
    names = {dm: "小李", other: "小张", group: "老王群"}
    _install(tmp, [{_tbl(dm): rows_dm,
                    _tbl(other): [(_shanghai(2026, 1, 15, 9), 1, 2, 1)],
                    _tbl(group): rows_group}],
             names=names, senders={1: ME, 2: "wxid_a", 3: "wxid_wang"})

    out = _run(cap=100)
    if out.get("ok") is not True:
        _fail("live_stats 没有成功：%r" % (out,))
    if out["total"] != 7 or out["totalExact"] is not True:
        _fail("总数应当是 7 且精确（7 = 4 单聊 + 1 会话 + 2 群聊）：%r / %r"
              % (out["total"], out["totalExact"]))
    if out["mine"] != 1 or out["theirs"] != 5 or out["system"] != 1:
        _fail("我/对方/系统应当是 1/5/1：%r / %r / %r"
              % (out["mine"], out["theirs"], out["system"]))
    if out["mine"] + out["theirs"] + out["system"] != out["total"]:
        _fail("三类相加不等于总数")
    if sum(out["byHour"]) != out["total"] or sum(out["byWeekday"]) != out["total"]:
        _fail("小时 / 星期直方图的合计不等于总数（四样数字必须来自同一遍扫描）")
    if sum(out["byDay"].values()) != out["total"]:
        _fail("每日曲线的合计不等于总数")
    if out["byDay"] != {"2026-01-15": 6, "2026-01-16": 1}:
        _fail("日界应当是上海时间（23:30 与次日 00:10 不能同一天）：%r" % (out["byDay"],))
    if out["byHour"][12] != 3 or out["byHour"][23] != 1 or out["byHour"][0] != 1:
        _fail("小时桶不对：%r" % (out["byHour"],))
    if out["byType"] != {"1": 5, "3": 1, "10000": 1}:
        _fail("类型占比不对：%r" % (out["byType"],))

    top = {row["talker"]: row["count"] for row in out["topContacts"]}
    # 统计的归属是**会话**（与 `stats.js` 一致），不是「谁发的」：单聊里我发的、对方发的、
    # 系统消息都算在这个会话头上——那正是「谁跟我聊得最多」要回答的问题。
    if top.get("wxid_a") != 4:
        _fail("单聊消息应当归给会话本身（含我发的与系统消息）：%r" % (top,))
    if top.get(other) != 1:
        _fail("另一个单聊会话也要出现：%r" % (top,))
    if top.get("wxid_wang") != 1 or top.get("unknown") != 1:
        _fail("群里拿不到 sender 必须归 unknown、不能并进群号：%r" % (top,))
    if group in top:
        _fail("群号自己不许出现在联系人排行里")
    if [row["count"] for row in out["topContacts"]] != sorted(
            [row["count"] for row in out["topContacts"]], reverse=True):
        _fail("排行必须按条数降序")
    if out["sessions"] != 3:
        _fail("会话数应当是 3：%r" % (out["sessions"],))
    _ok("test_one_scan_yields_every_number_consistently")


def test_incomplete_never_returns_a_number(tmp):
    """撞单会话上限 → `total` 是 None、点名被截断的会话。"""
    a, b = "wxid_a", "wxid_b"
    names = {a: "小李", b: "小张"}
    base = _shanghai(2026, 1, 15, 12)
    _install(tmp, [{_tbl(a): [(base - i, 1, 2, i + 1) for i in range(5)],
                    _tbl(b): [(base - 10, 1, 2, 1)]}], names=names, senders={2: "wxid_a"})

    capped = _run(cap=5)
    if capped["total"] is not None or capped["totalExact"] is not False:
        _fail("撞上限时不许给总数：%r / %r" % (capped["total"], capped["totalExact"]))
    if capped["truncatedTalkers"] != [a]:
        _fail("要点名被截断的会话（不是留下来的那些）：%r" % (capped["truncatedTalkers"],))
    if capped["truncated"] is not True:
        _fail("truncated 必须是 True")
    if sum(capped["byDay"].values()) != 6:
        _fail("仍然要给出**这一批**的曲线（只是不许把它说成全部）")

    exact = _run(cap=100)
    if exact["total"] != 6 or exact["totalExact"] is not True or exact["truncatedTalkers"]:
        _fail("没撞上限时就该是精确的：%r" % (exact,))

    # 有一张表读不了同样算不完整（这张表**登记了但库里没有**，查询会抛）。
    _install(tmp, [{_tbl(a): [(base, 1, 2, 1)]}],
             names={a: "小李"}, senders={2: "wxid_a"}, unreadable=["Msg_chatter"])
    partial = _run()
    if partial["total"] is not None or partial["totalExact"] is not False:
        _fail("有表读不了时不许给总数：%r" % (partial.get("total"),))
    if partial["scanned"]["tables_failed"] != 1:
        _fail("读不了的表要计数：%r" % (partial["scanned"],))
    _ok("test_incomplete_never_returns_a_number")


def test_window_is_closed_and_timezone_is_shanghai(tmp):
    dm = "wxid_a"
    first = _shanghai(2026, 1, 15, 0, 0, 0)          # 今天 00:00:00
    last = _shanghai(2026, 1, 15, 23, 59, 59)        # 今天 23:59:59
    rows = [
        (first - 1, 1, 2, 1),
        (first, 1, 2, 2),
        (last, 1, 2, 3),
        (last + 1, 1, 2, 4),
    ]
    _install(tmp, [{_tbl(dm): rows}], names={dm: "小李"}, senders={2: "wxid_a"})
    out = _run(since=first, until=last)
    if out["total"] != 2:
        _fail("闭区间：两端都含、两端外面都不含（应当 2 条）：%r" % (out["total"],))
    if out["byDay"] != {"2026-01-15": 2}:
        _fail("日界不对：%r" % (out["byDay"],))
    _ok("test_window_is_closed_and_timezone_is_shanghai")


def test_duplicate_local_id_counts_once(tmp):
    dm = "wxid_a"
    base = _shanghai(2026, 1, 15, 12)
    rows = [(base, 1, 2, 7), (base + 1, 1, 2, 7), (base + 2, 1, 2, 8)]
    _install(tmp, [{_tbl(dm): rows}], names={dm: "小李"}, senders={2: "wxid_a"})
    out = _run()
    if out["total"] != 2:
        _fail("同一会话里同一个 localId 只算一条：%r" % (out["total"],))
    _ok("test_duplicate_local_id_counts_once")


def test_historical_dst_matches_intl_when_available(tmp):
    """1988 年夏天（上海夏令时 +9）：本地 00:30 仍算**当天**，不能落到前一天。"""
    dm = "wxid_a"
    # 1988-07-01 00:30 上海（夏令时）= UTC 6 月 30 日 15:30
    import calendar
    stamp = calendar.timegm((1988, 7, 1, 0, 30, 0)) - 9 * 3600
    _install(tmp, [{_tbl(dm): [(stamp, 1, 2, 1)]}], names={dm: "小李"}, senders={2: "wxid_a"})
    out = _run()
    if out["byDay"] != {"1988-07-01": 1}:
        _fail("夏令时那年的日界不对：%r" % (out["byDay"],))
    _ok("test_historical_dst_matches_intl_when_available")


def test_exclusion_detail_is_per_talker_and_real(tmp):
    """`exclude=[…]` 只给点名的那几家拆细账，且拆出来的数与汇总**对得上**。"""
    a, b = "wxid_a", "wxid_b"
    names = {a: "小李", b: "小张"}
    base = _shanghai(2026, 1, 15, 12)
    rows_a = [(base, 1, 2, 1), (base + 60, 3, 1, 2), (base + 120, 10000, None, 3)]
    rows_b = [(base + 30, 1, 2, 1), (base + 90, 49, 1, 2)]   # 第二行是我发的（sid 1）
    _install(tmp, [{_tbl(a): rows_a, _tbl(b): rows_b}], names=names,
             senders={1: ME, 2: "wxid_b"})

    out = _run(exclude=[b])
    if list(out["exclusions"]) != [b]:
        _fail("只该给点名的那一家：%r" % (list(out["exclusions"]),))
    one = out["exclusions"][b]
    if one["count"] != 2:
        _fail("那一家的条数应当是 2：%r" % (one["count"],))
    if one["mine"] != 1 or one["theirs"] != 1 or one["system"] != 0:
        _fail("按会话的我/对方不对：%r" % (one,))
    if one["byType"] != {"1": 1, "49": 1}:
        _fail("按会话的类型不对：%r" % (one["byType"],))
    if sum(one["byDay"].values()) != one["count"] or sum(one["byHour"]) != one["count"]:
        _fail("按会话的分天/分时要合得上：%r" % (one,))
    # 汇总仍然是**全部**（页面自己扣，侧车不替它扣——两处各扣一遍就会扣两次）。
    if out["total"] != 5:
        _fail("汇总不该因为 exclude 变小：%r" % (out["total"],))

    # 不传 exclude 时一个细账都不给（也就不会有谁误以为拿得到）。
    if _run()["exclusions"] != {}:
        _fail("没点名就没有细账")
    bad = _run(exclude="filehelper")
    if bad.get("error_code") != "bad_args":
        _fail("exclude 传字符串必须是 bad_args：%r" % (bad,))
    _ok("test_exclusion_detail_is_per_talker_and_real")


def test_bad_args_and_env_are_reported_not_swallowed(tmp):
    bad = _run(since=200, until=100)
    if bad.get("error_code") != "bad_args":
        _fail("since > until 必须是 bad_args：%r" % (bad,))
    weird = _run(cap="abc")
    if weird.get("error_code") != "bad_args":
        _fail("cap 不是数字必须是 bad_args：%r" % (weird,))

    class _Broken:
        EnvError = type("EnvError", (RuntimeError,), {})

        def _refresh(self):
            raise self.EnvError("微信未运行")

    L.core = _Broken()
    env = _run()
    if env.get("error_code") != "env_not_ready":
        _fail("微信没运行时必须是 env_not_ready（不是空结果）：%r" % (env,))
    if not str(env.get("suggestion") or "").strip():
        _fail("环境失败也要给一句怎么办")
    L.core = _REAL_CORE
    _ok("test_bad_args_and_env_are_reported_not_swallowed")


def main():
    tmp = tempfile.mkdtemp(prefix="vyra-live-stats-")
    try:
        tests = [
            test_one_scan_yields_every_number_consistently,
            test_incomplete_never_returns_a_number,
            test_window_is_closed_and_timezone_is_shanghai,
            test_duplicate_local_id_counts_once,
            test_historical_dst_matches_intl_when_available,
            test_exclusion_detail_is_per_talker_and_real,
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
