# -*- coding: utf-8 -*-
"""`live_footprint`（我的足迹页，Task 13）的单元测试。

**不需要微信**：与 `vyra_live_reports_test.py` 同一套做法——`core._refresh` / `self_wxid` /
`names` / `tbl_of` / `_render` 换成假货，消息分片是临时目录里**真的 sqlite 文件**，
所以跑的是真的 SQL 与真的循环。

夹具刻意照**真库**的形状摆（这几条都是被真数据咬出来的）：

  * 表名是 `Msg_<md5(talker)>`（`core.tbl_of` 的定义），不是 `Msg_<talker>`；
  * 每台机器都有**自己那张表** `Msg_<md5(me)>`，私聊的消息落在那里；
  * `real_sender_id` 指向 `Name2Id.rowid`（第 1 行就是 `wxid_me`）；
  * 群里正文带发送人前缀 `wxid_xxx:\\n`；正文列在旧库里是 TEXT、新库是 BLOB。

钉的是这一页最容易错的那几件事：

  1. **「我发的」的判据**：只认 `real_sender_id` 解出来的本人 wxid；系统消息（10000）
     任何时候都不算；私聊里别人说的也不算条数，但仍然提供「对方是谁」。
  2. **取数列序与解包逐位对上**：第一版 SQL 把 `message_content` 写在 `local_id` 前面，
     每条都 `ValueError`，而外面把它压成了「这次只数了最近一段」——用户看到空足迹。
  3. **TEXT 正文要能解码**：`core._render` 的 `decode()` 对 str 走 `str(b).encode()`，
     一条 TEXT 正文就让那条消息从 @ 统计里消失（条数还在，@ 全没了）。
  4. **@ 的判据与页面 `splitMentions` 同口径**：邮箱 `a@b.com` 不算、`@全体成员` 归
     `atAll` 不计个数、前缀换行之后的 `@我` 算（`\\n` 不是字母数字，不能靠它挡）。
  5. **不完整就不给数**：撞上限时 `total` 是 `None`、点名被截断的会话；
     `since` 晚于 `until` / 非整数是 `bad_args`，**`since=0`（不限）是合法输入**。

由 `test/live/sidecar-registration.test.js` spawn；也可单独跑：
    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_live_footprint_test.py
"""
import calendar
import hashlib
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
DM = "wxid_a"
GRP = "123@chatroom"


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


def _ok(name):
    print("ok: %s" % name)


def _tbl(talker):
    """与 `wechat_core.tbl_of` 同一个定义（真表名就是 md5）。"""
    return "Msg_" + hashlib.md5(talker.encode()).hexdigest()


def _shanghai(y, mo, d, h=12, mi=0, s=0):
    """上海墙上时间（+8）→ unix 秒。"""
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
        return _tbl(talker)

    def names(self):
        return dict(self._names)

    # 扫描走它（`vyra_live` 里那个可替换点）；漏了它就会连到**真的**微信库上去。
    @staticmethod
    def _stats_connect(path):
        return sqlite3.connect(path)

    @staticmethod
    def _render(_lt, content):
        """真的 `core._render` 要解压 / 剥前缀；这里直接当 UTF-8 文本。

        但**保留真货的脾气**：它按 bytes 解，str 进不来（`decode()` 会 `str(b).encode()`）。
        这一条很重要——正是它让「TEXT 正文」那一版在一个字都没数出来的情况下还显示成功。
        """
        if content is None:
            return ""
        if not isinstance(content, (bytes, bytearray)):
            raise TypeError("string argument without an encoding")
        return bytes(content).decode("utf-8")


def _write_shard(path, tables):
    """`tables = {表名: [(ct, lt, content, sender_rowid, local_id), …]}`。

    建表用**真库的列序**（`create_time, local_type, message_content, real_sender_id,
    local_id`），插入也按列名写：取数的 SELECT 自己挑列，两者互不牵连。
    """
    con = sqlite3.connect(path)
    try:
        # 同一个临时目录里每个用例各一张分片（文件名 shard_%d.db），所以表名不会撞。
        con.execute("create table Name2Id (user_name text)")
        # Name2Id 的 rowid 从 1 开始；第 1 行就是自己（与真库一致，真库也是先写自己）。
        for who in (ME, "wxid_b", "wxid_c"):
            con.execute("insert into Name2Id (user_name) values (?)", (who,))
        for tbl, rows in tables.items():
            con.execute(
                "create table [%s] (create_time integer, local_type integer,"
                " message_content blob, real_sender_id integer, local_id integer,"
                " source blob, packed_info_data blob)" % tbl)
            con.executemany(
                "insert into [%s] (create_time, local_type, message_content,"
                " real_sender_id, local_id) values (?,?,?,?,?)" % tbl,
                [(ct, lt, content, sid, lid) for ct, lt, content, sid, lid in rows])
        con.commit()
    finally:
        con.close()


def _install(tmp, shards, names=None, senders=None):
    indexed = []
    for tables in shards:
        # 每个用例各要一个新**文件名**：同一个临时目录里前一个用例的分片还在。
        handle, path = tempfile.mkstemp(prefix="shard_", suffix=".db", dir=tmp)
        os.close(handle)
        os.remove(path)
        _write_shard(path, tables)
        indexed.append((path, list(tables)))
    L.core = _FakeCore(indexed, names or {}, senders or {})
    return L.core


def _run(**args):
    return L.DISPATCH["live_footprint"](args)


# `Name2Id` 的 rowid：1 = 我，2 = 小李，3 = 老王。
SID_ME, SID_B, SID_C = 1, 2, 3


def _basic(tmp):
    """一段典型的时间：私聊（`Msg_<md5(收信人)>`）+ 群（`Msg_<md5(群号)>`）+ 系统消息 + 三类 @。

    2026-11-26 ~ 11-28，全部在上海时间。我的 7 条：私聊 3（小李 2 + 老王 1）+ 群里 4。
    """
    dm_rows = [
        # (时间, 类型, 正文, 发送人 rowid, local_id)
        (_shanghai(2026, 11, 26, 9), 1, "wxid_b:\n早".encode(), SID_B, 1),          # 对方说的
        (_shanghai(2026, 11, 26, 10), 1, "wxid_me:\n我发给小李的".encode(), SID_ME, 2),
        # TEXT 正文（旧库）：能解码才对
        (_shanghai(2026, 11, 27, 9), 1, "小王说：TEXT 正文", SID_B, 3),
        (_shanghai(2026, 11, 27, 10), 10000, b"", None, 4),                          # 系统消息
        (_shanghai(2026, 11, 28, 9), 1, "wxid_me:\n在吗".encode(), SID_ME, 5),
    ]
    dm2_rows = [
        (_shanghai(2026, 11, 28, 10), 1, "wxid_me:\n晚上见".encode(), SID_ME, 1),
    ]
    grp_rows = [
        # 群里我发的：前缀 + 换行 + @人（不能因为 `\n` 就丢掉这个 @）
        (_shanghai(2026, 11, 28, 11), 1, "wxid_me:\n@小王 明天见".encode(), SID_ME, 1),
        # @全体成员：归 atAll，不算「点人」
        (_shanghai(2026, 11, 28, 12), 1, "wxid_me:\n@全体成员 开会".encode(), SID_ME, 2),
        # 邮箱：不是 @ 人
        (_shanghai(2026, 11, 27, 12), 1, "wxid_me:\n发到 a@b.com".encode(), SID_ME, 3),
        # 别人发的：不算
        (_shanghai(2026, 11, 27, 13), 1, "wxid_b:\n@小王 你好".encode(), SID_B, 4),
        # 同一天两个 @：个数按「条里几个」累加
        (_shanghai(2026, 11, 26, 14), 1, "wxid_me:\n@小王 @老王 一起来".encode(), SID_ME, 5),
    ]
    _install(tmp, [
        {_tbl(DM): dm_rows, _tbl("wxid_c"): dm2_rows},
        {_tbl(GRP): grp_rows},
    ], names={ME: "我", DM: "小李", "wxid_c": "老王", GRP: "项目群"}, senders={SID_ME: ME, SID_B: "wxid_b", SID_C: "wxid_c"})


WINDOW = {"since": _shanghai(2026, 11, 26, 0, 0, 0), "until": _shanghai(2026, 11, 28, 23, 59, 59)}


def test_counts_only_my_messages(tmp):
    """总数只算我发的：私聊 3 条 + 群里 4 条 = 7；对方的、系统的都不算。

    第一版在**我那张表**上把 `sender` 的自己弄混了，于是私聊一条都不算（也会把
    「对方是谁」当成会话名），页面写「我在「我」里说了 N 句」。
    """
    _basic(tmp)
    out = _run(**WINDOW)
    if out.get("ok") is not True:
        _fail("live_footprint 没有成功：%r" % (out,))
    if out["total"] != 7 or out["totalExact"] is not True:
        _fail("应当是 7 条且精确（私聊 3 + 群里 4）：%r / %r" % (out["total"], out["totalExact"]))
    if sum(out["byDay"].values()) != 7:
        _fail("每日合计不等于总数：%r" % (out["byDay"],))
    if sum(out["byHour"]) != 7:
        _fail("小时直方图合计不等于总数：%r" % (out["byHour"],))
    if out["scanned"]["tables_failed"] != 0:
        _fail("夹具里每张表都能读：%r" % (out["scanned"],))
    _ok("test_counts_only_my_messages")


def test_private_chats_are_filed_under_the_other_person(tmp):
    """「都在哪说」：私聊算在**对方**名下（小李 3 条 / 群里 4 条），不出现「我」。

    真库里私聊消息全在 `Msg_<md5(me)>` 上，把表名当会话就会出现一个叫「我」的会话。
    """
    _basic(tmp)
    out = _run(**WINDOW)
    table = {row["talker"]: row for row in out["byTalker"]}
    if ME in table:
        _fail("「我」不是会话：%r" % (out["byTalker"],))
    if table.get(GRP, {}).get("count") != 4:
        _fail("群里应当是 4 条：%r" % (out["byTalker"],))
    if table.get(DM, {}).get("count") != 2:
        _fail("私聊应当按收信人归账（小李 2 条）：%r" % (out["byTalker"],))
    if table[DM]["name"] != "小李":
        _fail("私聊要给显示名：%r" % (table[DM],))
    if [row["talker"] for row in out["byTalker"]] != [GRP, DM, "wxid_c"]:
        _fail("按条数降序（同数按 talker 升序）：%r" % ([row["talker"] for row in out["byTalker"]],))
    _ok("test_private_chats_are_filed_under_the_other_person")


def test_mentions_follow_the_page_rules(tmp):
    """@ 的口径：邮箱不算、@全员归 atAll、前缀换行后的 @我 要算、两个 @ 算两个、别人的不算。

    第一版靠「@ 前面那个字符是不是字母数字」挡邮箱，而群里正文的前缀后面是 `\\n`——
    `wxid_b:\\n@我` 会被当成真 @（消息不是我的，先被过滤，所以错在**我们**那几条上：
    `\\n` 也挡不住我们自己发的 `@...`）。
    """
    _basic(tmp)
    out = _run(**WINDOW)
    # 11-28：`@小王` 1 个；11-26：`@小王 @老王` 2 个；11-27 的邮箱 0 个。
    if out["mentions"] != {"2026-11-26": 2, "2026-11-28": 1}:
        _fail("每天被 @ 的个数不对：%r" % (out["mentions"],))
    if out["atAll"] != {"2026-11-28": 1}:
        _fail("@全体成员应当单独记在 atAll：%r" % (out["atAll"],))
    if sum(out["mentions"].values()) != 3:
        _fail("邮箱 `a@b.com` 不该算 @：%r" % (out["mentions"],))

    # 前缀里带 @ 的正文：`"@我很快"：\n@小王 看下` 只该算**正文里**那一个 @。
    # （`test_query_columns_match_the_loop` 之后会把全局 core 换掉，所以这里各跑各的夹具。）
    local = os.path.join(tmp, "prefix_only")
    os.makedirs(local, exist_ok=True)
    _install(local, [{_tbl(GRP): [
        # 前缀**本身**就带一个 @（真实网名里很常见）：不剥前缀就会多数一次。
        (_shanghai(2026, 11, 28, 9), 1, "@我很快:\n@小王 看下".encode(), SID_ME, 1),
        (_shanghai(2026, 11, 28, 10), 1, "wxid_me:\na@b.com".encode(), SID_ME, 2),
    ]}], names={ME: "我", GRP: "项目群"}, senders={SID_ME: ME})
    quiet = _run(**WINDOW)
    if quiet["mentions"] != {"2026-11-28": 1}:
        _fail("只算正文里那一个 @（前缀里的不算）：%r" % (quiet["mentions"],))
    _ok("test_mentions_follow_the_page_rules")


def test_text_column_is_decoded(tmp):
    """正文是 TEXT（旧库）时也要读得懂：条数不丢，@ 也照算。

    第一版把 TEXT 直接交给 `core._render`，`decode()` 拿 `str` 当编码名 → 抛异常 →
    那条消息**从 @ 统计里消失**（条数还在），页面显示成功却少了一次 @。
    """
    _install(tmp, [{_tbl(GRP): [
        (_shanghai(2026, 11, 28, 10), 1, "TEXT 正文 @小王 看这里", SID_ME, 1),
    ]}], names={GRP: "项目群"}, senders={SID_ME: ME})
    out = _run(**WINDOW)
    if out.get("ok") is not True or out["total"] != 1:
        _fail("TEXT 正文那条也要算进去：%r" % (out,))
    if out["textSkipped"] != 0:
        _fail("TEXT 正文读得懂，不该记成「读不懂」：%r" % (out["textSkipped"],))
    if out["mentions"] != {"2026-11-28": 1}:
        _fail("TEXT 正文里的 @ 要算：%r" % (out["mentions"],))
    _ok("test_text_column_is_decoded")


def test_query_columns_match_the_loop(tmp):
    """取数的列序与解包逐位对上（真 SQL 走一遍，不是看源码）。

    第一版 SELECT 是 `…, local_id, message_content`，解包是 `ct, lt, sid, lid, content`：
    每条都把正文当 `local_id`，`int()` 当场抛。这条用**真的列名**钉住顺序。
    """
    sql = L._footprint_query("Msg_x", "")
    want = "create_time, local_type, real_sender_id, local_id, message_content"
    if want not in sql:
        _fail("取数 SQL 的列序必须是 %r（与循环解包一致）：%r" % (want, sql))
    if " order by create_time desc, local_id desc limit ?" not in sql:
        _fail("取数要按时间倒序、撞上限就停：%r" % (sql,))
    _basic(tmp)
    out = _run(**WINDOW)
    if out.get("ok") is not True:
        _fail("列序一旦错位，整个工具就回 db_error：%r" % (out,))
    _ok("test_query_columns_match_the_loop")


def test_incomplete_is_null_not_zero(tmp):
    """撞上限：`total` 是 `None`、点名被截断的会话；没撞就是精确的数。"""
    _basic(tmp)
    capped = _run(cap=4, **WINDOW)
    if capped.get("ok") is not True:
        _fail("撞上限不是失败：%r" % (capped,))
    if capped["total"] is not None or capped["totalExact"] is not False:
        _fail("撞上限时不许给总数：%r / %r" % (capped["total"], capped["totalExact"]))
    # 「一个数都不给」是这一页的硬规矩：除了 `total` 之外也不许有总数样的字段。
    for key in ("total", "counted"):
        if capped.get(key) not in (None, 0) and not isinstance(capped.get(key), int):
            _fail("%s 不该是这种值：%r" % (key, capped.get(key)))
    if capped["truncated"] is not True or not capped["truncatedTalkers"]:
        _fail("要点名被截断的会话：%r" % (capped.get("truncatedTalkers"),))
    if ME in capped["truncatedTalkers"]:
        _fail("点名的是会话，不是「我」那张表：%r" % (capped["truncatedTalkers"],))
    exact = _run(cap=10000, **WINDOW)
    if exact["total"] != 7 or exact["totalExact"] is not True:
        _fail("没撞上限时就该精确：%r" % (exact.get("total"),))
    _ok("test_incomplete_is_null_not_zero")


def test_time_window_is_closed_and_zero_means_unlimited(tmp):
    """闭区间两端都含；`since=0`（不限）**必须**是合法输入。

    第一版写 `if None in (since, until, cap)`：Python 的 `in` 走 `==`，而 `0 == False`
    在同一个元组里成立——于是不传时间（`since=0`）被当成参数错误，页面进来就报 `bad_args`。
    """
    edge = _shanghai(2026, 11, 28, 12)
    _install(tmp, [{_tbl(GRP): [
        (edge - 1, 1, "wxid_me:\n前".encode(), SID_ME, 1),
        (edge, 1, "wxid_me:\n正好".encode(), SID_ME, 2),
        (edge + 1, 1, "wxid_me:\n后".encode(), SID_ME, 3),
    ]}], names={GRP: "项目群"}, senders={SID_ME: ME})
    closed = _run(since=edge, until=edge)
    if closed.get("ok") is not True:
        _fail("两端相等的闭区间应当成功：%r" % (closed,))
    if closed["total"] != 1 or closed["byDay"] != {"2026-11-28": 1}:
        _fail("闭区间两端都含：%r / %r" % (closed["total"], closed["byDay"]))
    unbounded = _run()
    if unbounded.get("ok") is not True:
        _fail("不传时间（since=0）是合法输入：%r" % (unbounded,))
    if unbounded["total"] != 3:
        _fail("不限时应当三条都在：%r" % (unbounded["total"],))
    zero = _run(since=0, until=0)
    if zero.get("ok") is not True or zero["total"] != 3:
        _fail("显式给 0 也是「不限」：%r" % (zero,))
    _ok("test_time_window_is_closed_and_zero_means_unlimited")


def test_bad_args_and_env_are_reported_not_swallowed(tmp):
    """参数问题回 `bad_args` 并给一句怎么办；微信没运行回 `env_not_ready`；空范围不是失败。"""
    _basic(tmp)
    for args in ({"since": 200, "until": 100}, {"since": -1}, {"since": "昨天"}):
        bad = _run(**args)
        if bad.get("error_code") != "bad_args":
            _fail("%r 应当是 bad_args：%r" % (args, bad))
        if not str(bad.get("suggestion") or "").strip():
            _fail("bad_args 也要给一句怎么办：%r" % (bad,))
    empty = _run(since=_shanghai(2030, 1, 1), until=_shanghai(2030, 1, 2))
    if empty.get("ok") is not True or empty["total"] != 0:
        _fail("这段时间没说话是 ok=True / total=0，不是失败：%r" % (empty,))
    if empty["byTalker"] or empty["mentions"] or empty["atAll"]:
        _fail("空范围不该留下任何会话 / @：%r" % (empty,))

    class _Broken:
        EnvError = type("EnvError", (RuntimeError,), {})

        def _refresh(self):
            raise self.EnvError("微信未运行")

    L.core = _Broken()
    env = _run(**WINDOW)
    if env.get("error_code") != "env_not_ready":
        _fail("微信没运行时必须是 env_not_ready（不是空足迹）：%r" % (env,))
    if not str(env.get("suggestion") or "").strip():
        _fail("环境失败也要给一句怎么办")
    L.core = _REAL_CORE
    _ok("test_bad_args_and_env_are_reported_not_swallowed")


def test_duplicate_local_ids_across_chats_do_not_collide(tmp):
    """同一个 `local_id` 在每张表里都有：去重键必须是「会话 + localId」。

    真库里一张表就是一个会话（`tbl_of(talker)`），私聊也是；两个不同的私聊各自从 1 编
    `local_id`，覆盖的几条都在同一段时间里。拿**表名**当键就把它们并成一个会话——
    条数与「都在哪说」同时错。
    """
    _install(tmp, [{
        _tbl(DM): [
            (_shanghai(2026, 11, 26, 9), 1, "wxid_me:\n私聊一".encode(), SID_ME, 1),
            (_shanghai(2026, 11, 27, 9), 1, "wxid_me:\n私聊二".encode(), SID_ME, 2),
        ],
        _tbl("wxid_c"): [
            (_shanghai(2026, 11, 26, 10), 1, "wxid_me:\n私聊三".encode(), SID_ME, 1),
            (_shanghai(2026, 11, 27, 10), 1, "wxid_me:\n私聊四".encode(), SID_ME, 2),
        ],
        _tbl(GRP): [
            (_shanghai(2026, 11, 26, 11), 1, "wxid_me:\n群里一".encode(), SID_ME, 1),
            (_shanghai(2026, 11, 27, 11), 1, "wxid_me:\n群里二".encode(), SID_ME, 2),
        ],
    }], names={ME: "我", GRP: "项目群", DM: "小李", "wxid_c": "老王"},
        senders={SID_ME: ME})
    out = _run(**WINDOW)
    if out["total"] != 6:
        _fail("六个会话各 2 条，一条都不该被挤掉：%r" % (out["total"],))
    counts = {row["talker"]: row["count"] for row in out["byTalker"]}
    if counts != {GRP: 2, DM: 2, "wxid_c": 2}:
        _fail("每条按自己的会话归账：%r" % (counts,))
    if sum(counts.values()) != out["total"]:
        _fail("会话合计必须等于总数：%r vs %r" % (sum(counts.values()), out["total"]))
    # 同一个会话**跨分片**同号：两个 `message_N.db` 各自从 1 编 `local_id`，
    # 那是两段不同的时间，必须各算一次（去重键按表名会把它们并成一条）。
    _install(tmp, [
        {_tbl(GRP): [(_shanghai(2026, 11, 26, 9), 1, "wxid_me:\n第一批".encode(), SID_ME, 1)]},
        {_tbl(GRP): [(_shanghai(2026, 11, 27, 9), 1, "wxid_me:\n第二批".encode(), SID_ME, 1)]},
    ], names={ME: "我", GRP: "项目群"}, senders={SID_ME: ME})
    split = _run(**WINDOW)
    if split["total"] != 2:
        _fail("跨分片同号的两条要各算一次：%r" % (split["total"],))
    _ok("test_duplicate_local_ids_across_chats_do_not_collide")

def test_messages_before_my_table_boundary(tmp):
    """真表名（`Msg_<md5>`）反解不出会话名时才记为「读不了」，不是静默跳过。"""
    _basic(tmp)
    # 多一张谁都不认识的表：它既不在通讯录里、也反解不出，必须让 total 不精确。
    path = L.core._cache["msg"][0]
    con = sqlite3.connect(path)
    try:
        con.execute("create table [Msg_unknown] (create_time integer, local_type integer,"
                    " message_content blob, real_sender_id integer, local_id integer)")
        con.execute("insert into [Msg_unknown] values (1, 1, x'00', 1, 1)")
        con.commit()
    finally:
        con.close()
    L.core._cache["tables"][path].add("Msg_unknown")
    out = _run(**WINDOW)
    if out["total"] is not None or out["totalExact"] is not False:
        _fail("有反解不出的会话时不许给总数：%r / %r" % (out["total"], out["totalExact"]))
    if out["scanned"]["tables_failed"] < 1:
        _fail("反解不出的表要记进 tables_failed：%r" % (out["scanned"],))
    _ok("test_messages_before_my_table_boundary")


def main():
    tmp = tempfile.mkdtemp(prefix="vyra-live-footprint-")
    try:
        tests = [
            test_counts_only_my_messages,
            test_private_chats_are_filed_under_the_other_person,
            test_mentions_follow_the_page_rules,
            test_text_column_is_decoded,
            test_query_columns_match_the_loop,
            test_incomplete_is_null_not_zero,
            test_time_window_is_closed_and_zero_means_unlimited,
            test_bad_args_and_env_are_reported_not_swallowed,
            test_duplicate_local_ids_across_chats_do_not_collide,
            test_messages_before_my_table_boundary,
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
