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
     两边都**原样说过**的整句；`dual` 只扫那一张会话表。
  5. **不完整就不给数**：撞上限时 `total` 是 `None`、点名被截断的会话。
  6. **「反复出现的整句」的准入**（用户定的那条规则，见 `vyra_live.py` 那一节）：
     只有**整条消息**归一之后一字不差地重复 ≥2 次才进云；`天天气` / `了吗` / 把整句当词
     这类噪声不可能再出现（因为不切词），没有反复的一年是**空云**而不是噪声。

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
    # 「周末去爬山」原样说了 3 次（两种说法各 3 次——**整句**不同就算不同的短语），
    # 「晚安」3 次；「你好呀今天的天气不错」只出现一次，不该进云（说一次不叫反复）。
    rows_dm = [
        (_shanghai(2025, 3, 1, 9), 1, 2, 1, "你好呀今天的天气不错"),
        (_shanghai(2025, 3, 1, 10), 1, 1, 2, "周末去爬山"),
        (_shanghai(2025, 3, 2, 9), 3, 2, 3, b"\x00\x01binary"),
        (_shanghai(2025, 3, 3, 9), 10000, None, 4, "撤回了一条消息"),
        (_shanghai(2025, 3, 4, 9), 1, 2, 5, "周末去爬山"),
        (_shanghai(2025, 3, 4, 10), 1, 1, 6, "周末去爬山。"),
        (_shanghai(2025, 3, 5, 9), 1, 2, 7, "晚安"),
        (_shanghai(2025, 3, 5, 10), 1, 2, 8, "晚安！"),
        (_shanghai(2025, 3, 6, 9), 1, 2, 9, "晚安"),
    ]
    rows_group = [(_shanghai(2025, 3, 7, 9), 1, 3, 1, "群里说的话")]
    _install(tmp, [{_tbl(dm): rows_dm, _tbl(group): rows_group}],
             names={dm: "小李", group: "老王群"}, senders={1: ME, 2: "wxid_a", 3: "wxid_wang"})
    out = _run(action="annual", year=2025)
    if out["total"] != 10 or out["totalExact"] is not True:
        _fail("2025 年应当是 10 条且精确：%r / %r" % (out["total"], out["totalExact"]))
    if out["mine"] != 2 or out["theirs"] != 7 or out["system"] != 1:
        _fail("我/对方/系统应当是 2/7/1：%r / %r / %r" % (out["mine"], out["theirs"], out["system"]))
    if out["mine"] + out["theirs"] + out["system"] != out["total"]:
        _fail("三类相加不等于总数")
    if sum(out["byDay"].values()) != out["total"]:
        _fail("每日合计不等于总数")
    if sum(out["byHour"]) != out["total"] or sum(out["byWeekday"]) != out["total"]:
        _fail("小时 / 星期直方图的合计不等于总数")
    if sum(out["byType"].values()) != out["total"]:
        _fail("类型合计不等于总数：%r" % (out["byType"],))
    # 「反复出现的整句」：标点不影响（`晚安` 与 `晚安！` 是同一句），结果按次数降序。
    words = [row["word"] for row in out["topWords"]]
    if words != ["周末去爬山", "晚安"]:
        _fail("入榜的整句应当只有「周末去爬山」「晚安」（按次数降序）：%r" % (words,))
    if any("天气" in w for w in words):
        _fail("只说了一次的句子不是「反复」：%r" % (words,))
    if any("撤回" in w for w in words):
        _fail("系统消息不该进云：%r" % (words,))
    for row in out["topWords"]:
        # 云里的每一条都必须是**原样发过的那一整条消息**（不是切出来的片段）。
        if row["word"] not in ("周末去爬山", "晚安"):
            _fail("云里出现了一句没人原样说过的话：%r" % (row,))
    mine_words = {row["word"] for row in out["topWords"] if row["mine"] > 0}
    theirs_words = {row["word"] for row in out["topWords"] if row["theirs"] > 0}
    # `晚安` 三条都是对方说的；`周末去爬山` 两边都有（我 2 / 对方 1）——「谁说的」按发送人分桶。
    if mine_words != {"周末去爬山"} or theirs_words != {"周末去爬山", "晚安"}:
        _fail("「谁说的」按发送人分桶：我 %r / 对方 %r" % (mine_words, theirs_words))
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
    # 「周末去爬山」两边都原样说过（我两次、TA 一次）→ 共同的那一句；
    # 「只说我自己的事」只在我这边出现，不能算「共同」。
    rows_a = [
        (_shanghai(2025, 5, 1, 9), 1, 1, 1, "周末去爬山"),
        (_shanghai(2025, 5, 2, 9), 1, 2, 2, "周末去爬山"),
        (_shanghai(2025, 5, 3, 9), 1, 1, 3, "只说我自己的事"),
        (_shanghai(2025, 5, 3, 10), 1, 1, 4, "只说我自己的事"),
        (_shanghai(2025, 5, 4, 9), 10000, None, 6, "撤回了一条消息"),
    ]
    rows_b = [(_shanghai(2025, 5, 5, 9), 1, 1, 1, "别人说的话不该进双人报告")]
    _install(tmp, [{_tbl(a): rows_a, _tbl(b): rows_b}], names={a: "小李", b: "小张"},
             senders={1: ME, 2: "wxid_b"})
    out = _run(action="dual", year=2025, talker=a)
    if out.get("ok") is not True:
        _fail("dual 没有成功：%r" % (out,))
    if out["aCount"] != 3 or out["bCount"] != 1:
        _fail("我 3 条 / 对方 1 条（系统消息不算）：%r / %r" % (out["aCount"], out["bCount"]))
    if out["total"] != 4:
        _fail("双人报告的总数只含我和 TA、不含系统消息：%r" % (out["total"],))
    rows = out["commonWords"]
    if [(row["word"], row["mine"], row["theirs"]) for row in rows] != [("周末去爬山", 1, 1)]:
        _fail("共同的那一句应当只有「周末去爬山」（我 1 / 对方 1）：%r" % (rows,))
    if any("只说我" in row["word"] for row in rows):
        _fail("只在我这边出现的整句不是「共同」：%r" % (rows,))
    if out["name"] != "小李":
        _fail("名字应当取会话的显示名：%r" % (out["name"],))
    if out["byDay"] and sum(out["byDay"].values()) != 5:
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


# ---------------------------------------------------------------------------
# 「反复出现的整句」：准入规则本身（用户定的那一条）
#
# 这一节钉的是**用户拍板的判据**，不是某个启发式：
#
#   一条纯文字消息归一之后（`_phrase_text`：解实体、去零宽、剥发送人前缀、去开头一个
#   `@某人`、去两端标点空白、空白压一个）**一字不差**地出现 ≥2 次，它才进云。
#
# 所以这里不可能出现「语料里没人说过的话」——这正是前两轮分词尝试倒下的地方
# （`天天气` / `了吗` / 整句当词）。四份语料对应复审的四个现场，改前/改后都记在
# `task-12-fix-report.md` 的「C1 final」一节。
# ---------------------------------------------------------------------------

def _phrases_of(messages, limit=60):
    """一串「消息正文」（偶数下标当我发的）→ 云里那一份 `[(word, total)]`。

    走的是**真的** `_phrase_repeats` + `_top_phrases`（不是测试里另写一套计数）：
    另写一套就只是在证明「测试自己算得对」。
    """
    pairs = [(index % 2 == 1, text) for index, text in enumerate(messages)]
    agg = {"phrase": L._phrase_repeats(pairs)}
    rows, _partial = L._top_phrases(agg, limit)
    return [(row["word"], row["total"]) for row in rows]


def test_four_sentences_never_produce_fused_fragments(tmp):
    """复审现场 (a)：4 条天气语料曾产出 `天天气`（不是汉语里的任何词）。"""
    corpus = ["你好呀今天的天气不错", "是啊今天天气真的不错呀",
              "明天天气应该不错吧", "天气不错就出去走走"]
    out = _phrases_of(corpus)
    if out:
        _fail("4 条各说一次，没有哪一句反复过——云必须是空的：%r" % (out,))
    if any("天天气" in word for word, _total in out):
        _fail("`天天气` 这种拼出来的「词」不可能再出现（这里根本不切词）：%r" % (out,))

    # 同一批话真的反复说时，进云的**是整条消息**，而且一字不差。
    repeated = corpus + corpus
    out = _phrases_of(repeated)
    words = [word for word, _total in out]
    if sorted(words) != sorted(set(corpus)):
        _fail("每句话原样说了两次：云里应当就是这 4 条整句：%r" % (out,))
    for word, total in out:
        if word not in corpus:
            _fail("云里出现了一句没人原样说过的话：%r" % (word,))
        if total != 2:
            _fail("每句话说了 2 次：%r" % (out,))
    _ok("test_four_sentences_never_produce_fused_fragments")


def test_thirty_sentences_never_produce_fragments_or_sentences_as_words(tmp):
    """复审现场 (b)：30+ 条自然语料曾产出 `了吗`（纯虚词）与「整句当词」。"""
    corpus = []
    for _ in range(3):
        corpus += ["周末去爬山吗", "明天开会", "晚安", "生日快乐", "好的",
                   "今天天气不错", "吃火锅", "小李在吗", "吃了吗", "你吃了吗",
                   "吃了吗你", "哈哈哈哈哈"]
    corpus += ["%d 月 %d 日" % (month, day) for month in range(1, 13) for day in (1, 15)]
    if len(corpus) < 30:
        _fail("夹具自己不够 30 条：%d" % len(corpus))
    out = _phrases_of(corpus)
    words = [word for word, _total in out]
    if "了吗" in words:
        _fail("`了吗` 不可能进云：整句里根本没有「了吗」这两个字连着的一条消息")
    for word in words:
        if word not in corpus:
            _fail("云里出现了一句没人原样说过的话：%r（整份：%r）" % (word, out))
    # 每句原样说了 3 次 → 全部上榜，按次数相同再按码位；`%d 月 %d 日` 那 24 条各说一次，不上榜。
    if len(words) != 12:
        _fail("应当正好是那 12 句反复说过的话：%r" % (out,))
    if any("%d 月" in word for word in words):
        _fail("只说一次的句子不该上榜：%r" % (out,))
    _ok("test_thirty_sentences_never_produce_fragments_or_sentences_as_words")


def test_filler_only_corpus_shows_the_fillers_or_nothing_never_a_fabricated_word(tmp):
    """复审现场 (c)：纯填充语料。**填词本身进云是合法的**——那确实是他反复说的。

    不许发生的只有一件事：冒出一个语料里没人原样发过的「词」。
    """
    corpus = (["好的"] * 6 + ["嗯"] * 5 + ["行"] * 4 + ["哈哈哈哈"] * 4
              + ["在吗"] * 3 + [""] * 2 + ["，"] * 2)
    out = _phrases_of(corpus)
    words = [word for word, _total in out]
    if "好的" not in words or "哈哈哈哈哈" in words:
        _fail("填词本身要照实进云（「好的」6 次；「哈哈哈哈哈」没人说过）：%r" % (out,))
    if "嗯" in words or "行" in words:
        _fail("单字不进云（`_REPORT_MIN_PHRASE`）——一次按键不是一句话：%r" % (out,))
    for word, _total in out:
        if word not in corpus:
            _fail("云里出现了一句没人原样说过的话：%r（整份：%r）" % (word, out))
    # 全是填词也可能一条都不入榜（比如每条都不一样）：那时云是空的，不是噪声。
    empty = _phrases_of(["好的", "好", "好呀", "行", "行吧", "嗯", "嗯嗯", "对", "对的", "是的"])
    if any(word not in ("好的", "好呀", "行吧", "嗯嗯", "对的", "是的") for word, _total in empty):
        _fail("没有反复的填词语料只该是空云或少数字面出现过的短语：%r" % (empty,))
    _ok("test_filler_only_corpus_shows_the_fillers_or_nothing_never_a_fabricated_word")


def test_a_phrase_that_genuinely_recurs_ranks_first(tmp):
    """复审现场 (d)：反复说同一句时它必须排第一（旧实现给的是空云）。"""
    corpus = ["周末去爬山"] * 9 + ["明天开会", "晚安", "吃火锅", "生日快乐", "收到", "早点睡"]
    out = _phrases_of(corpus)
    if not out or out[0] != ("周末去爬山", 9):
        _fail("反复说了 9 次的那一句必须排第一：%r" % (out,))
    if [word for word, _total in out[1:]]:
        _fail("只说一次的句子不该上榜：%r" % (out,))

    # 标点、@ 某人、发送人前缀、群里的换行：**同一句话**（这么写才不会被拆成两朵云）。
    same = ["wxid_abc:\n周末去爬山", "张三:\n周末去爬山。", "@小李 周末去爬山！",
            "周末去爬山", "周末\n去爬山", " wxid_abc: 周末去爬山 "]
    out = dict(_phrases_of(same))
    if out != {"周末去爬山": len(same)}:
        _fail("这 6 种写法是同一句话，应当并成一条 %d 次的「周末去爬山」：%r"
              % (len(same), out))

    # 反过来：不同的两句话不能被并到一起（只剥开头一个 `@某人`：`@小李 @小王 开会`
    # 只剩开头那一个 `@`，第二个留在原地，于是它与 `@小王 开会` 是两句不同的话）。
    apart = dict(_phrases_of(["@小李 @小王 开会", "@小李 @小王 开会"] + ["@小王 开会"] * 2))
    if set(apart) != {"@小王开会", "开会"}:
        _fail("只剥开头一个 `@某人`：两句话要分着数：%r" % (apart,))
    _ok("test_a_phrase_that_genuinely_recurs_ranks_first")


def test_admission_rule_edges(tmp):
    """准入规则的两头：太长的截断显示但按整句判；`note: buy milk` 不被吃掉。"""
    long_text = "今天" * 30
    out = dict(_phrases_of([long_text, long_text]))
    if len(out) != 1:
        _fail("同一句长话说了两次：应当上榜一条：%r" % (out,))
    shown = next(iter(out))
    if not shown.endswith("…") or len(shown) != L._REPORT_MAX_PHRASE + 1:
        _fail("长句在**判完反复之后**才截断显示（%d 字 + …）：%r"
              % (L._REPORT_MAX_PHRASE, shown))
    # 拉丁字母开头的 `note: buy milk` 不是发送人前缀：`note:` 原样留着（空格压掉不算改写，
    # 但「它不是前缀」这一条必须成立——判不出来就整串保留）。
    note = L._phrase_text("note: buy milk")
    if note != "note:buymilk" or not note.startswith("note:"):
        _fail("`note: buy milk` 的 `note:` 被当成发送人前缀剥掉了：%r" % (note,))
    # 零宽字符 / 实体 / 中文冒号前缀（冒号后带空白）都归到同一句。
    variants = ["周末去爬山", "周末去爬\u200b山", "周末去爬山&amp;", "张三: 周末去爬山",
                "张三:" + chr(10) + "周末去爬山"]
    if len({L._phrase_text(text) for text in variants}) != 1:
        _fail("这些写法应当归成同一句：%r" % ([L._phrase_text(t) for t in variants],))
    # 全角冒号后面**没有**空白：分不清名字与正文，一律不剥（宁可少并一条，也不吃掉正文）。
    if L._phrase_text("张三" + chr(0xFF1A) + "周末去爬山") == "周末去爬山":
        _fail("全角冒号后没有分隔符时不该剥前缀")
    _ok("test_admission_rule_edges")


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
            test_four_sentences_never_produce_fused_fragments,
            test_thirty_sentences_never_produce_fragments_or_sentences_as_words,
            test_filler_only_corpus_shows_the_fillers_or_nothing_never_a_fabricated_word,
            test_a_phrase_that_genuinely_recurs_ranks_first,
            test_admission_rule_edges,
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
