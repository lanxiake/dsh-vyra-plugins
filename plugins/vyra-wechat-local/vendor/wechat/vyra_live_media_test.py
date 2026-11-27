# -*- coding: utf-8 -*-
"""`live_media_index` 的窗口 / 截断 / 读盘失败语义的单元测试。

**不需要微信**：`core._refresh` / `_image_md5` / `_image_name` / `_video_meta` /
`_video_hardlink` 与 `wechat_image.hardlink_map` 全部换成假货，数据是内存里的一小撮行。
跑的是真代码（`_media_candidates` → `_media_window` → 返回形状），钉的是评审要的几件事：

  1. **C1**：`truncatedTalkers` 必须是**被略去**的会话，不是留下来的那批；
  2. **I2**：文件在但 stat 不到 → 丢掉并计入 `unreadable`，**不会**出现 `size: 0`；
  3. 翻页不重复；时间流按时间倒序；同名文件按 md5 取而不是按名字瞎配；
  4. 窗口按「这个会话真有多少条落盘媒体」补满，不是纯按时间取前 N 个会话。

由 `test/live/sidecar-registration.test.js` spawn；也可单独跑：
    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_live_media_test.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import vyra_live as L  # noqa: E402

# 导入时记下真身：测试之间靠它还原（不能靠「模块里现在是什么」去猜）。
_REAL = {name: L.__dict__[name] for name in ("core", "image", "_disk_index", "_resolve_media")}


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


class _FakeCore:
    """替换 `vyra_live.core`：只提供被用到的几个函数，数据全在内存里。"""

    EnvError = type("EnvError", (RuntimeError,), {})

    def __init__(self, rows):
        self.rows = rows
        self._cache = {"msg": ["fake-shard"], "tables": {"fake-shard": {"Msg_x"}},
                       "contact": None}

    def _refresh(self):
        pass

    def self_wxid(self):
        return "wxid_me"

    def db_root(self):
        return os.path.join(HERE, "__no_such_account__", "db_storage")

    def tbl_of(self, talker):
        return "Msg_" + talker

    def names(self):
        return {}

    def _image_md5(self, content):
        return content.split("md5=")[1].split(";")[0] or None

    def _image_name(self, packed):
        return packed

    def _video_meta(self, content):
        return None, 0

    def _video_hardlink(self):
        return {}


class _FakeImage:
    def __init__(self, hardlink):
        self._hardlink = hardlink

    def hardlink_map(self):
        return self._hardlink


def _install(rows, files, hardlink=None, window=None):
    """装好假依赖；`window` 临时替换 `_MEDIA_WINDOW_TALKERS`。返回记账器。"""
    L.core = _FakeCore(rows)
    L.image = _FakeImage(hardlink or {})
    L._disk_cache.clear()
    if window is not None:
        L._MEDIA_WINDOW_TALKERS = window
    calls = {"rows": 0, "n": 0}
    real_resolve = _REAL["_resolve_media"]

    def fake_disk_index(kind):
        return files if kind == "image" else {}

    def fake_resolve(page_rows, scanned):
        calls["n"] += 1
        calls["rows"] += len(page_rows)
        return real_resolve(page_rows, scanned)

    L._disk_index = fake_disk_index
    # `_media_rows` 现在不裁 topk：签名是 (since, until) → (rows, stats)
    L._media_rows = lambda since, until: (
        list(rows),
        {"tables_total": 1, "tables_queried": 1, "tables_failed": 0, "capped_talkers": []})
    L._resolve_media = fake_resolve
    return calls


def _restore():
    """撤掉假依赖：把导入时记下的真身放回模块字典，窗口大小也还原。"""
    for name, fn in _REAL.items():
        L.__dict__[name] = fn
    L.__dict__.pop("_media_rows", None)
    L._MEDIA_WINDOW_TALKERS = _WINDOW_DEFAULT
    L._disk_cache.clear()


_WINDOW_DEFAULT = L._MEDIA_WINDOW_TALKERS


def _row(talker, ct, md5, lid, packed=None):
    return (talker, ct, L._IMAGE_TYPE, "md5=%s;" % md5, lid, packed)


def test_c1_truncated_names_omitted_sessions():
    """C1：窗口略去的会话必须点名；出现在结果里的会话**一个都不能**被点名。

    固定 10 个会话、窗口 8：被略去的是时间最老的 `s08`/`s09`。窗口常量由 `_install`
    临时替换，用例不依赖线上那个数（窗口调大也不会让这条测试失去意义）。
    """
    rows, files = [], {}
    for i in range(10):
        talker = "s%02d" % i
        for k in range(3):
            ct = 1700000000 - i * 1000 - k
            md5 = "%s_%d" % (talker, k)
            rows.append(_row(talker, ct, md5, k, packed=md5))
            files[md5 + ".dat"] = ("C:/x/%s.dat" % md5, 100 + k)
    _install(rows, files, window=8)
    out = L.tool_media_index({"limit": 5000})
    _restore()
    if not out.get("ok"):
        _fail("调用失败：%r" % out)
    returned = {it["talker"] for it in out["items"]}
    named = set(out["truncatedTalkers"])
    omitted = {"s08", "s09"}
    if named != omitted:
        _fail("truncatedTalkers 应为被略去的 %r，实际 %r" % (sorted(omitted), sorted(named)))
    if named & returned:
        _fail("把**留在窗口里**的会话报成截断了：%r" % sorted(named & returned))
    if out["truncated"] is not True or out["totalExact"] is not False or out["total"] is not None:
        _fail("有截断时应当 truncated=True / totalExact=False / total=null：%r"
              % {k: out[k] for k in ("truncated", "totalExact", "total")})
    if len(returned) != 8:
        _fail("窗口 8 应当剩 8 个会话，实际 %d" % len(returned))


def test_window_is_filled_by_contribution():
    """窗口先每家一票，再按「这家有多少条」补满——刷图多的会话不该被挤出去。

    12 个会话、窗口 8：`big` 有 20 条但时间最老。纯按「谁最近」开窗会把它丢掉；
    按贡献度补满就会留下它。
    """
    rows, files = [], {}
    for i in range(11):                       # 11 家各 1 条，时间较新
        talker = "t%02d" % i
        md5 = "%s_a" % talker
        rows.append(_row(talker, 1700000000 - i, md5, 1, packed=md5))
        files[md5 + ".dat"] = ("C:/x/%s.dat" % md5, 10)
    for k in range(20):                       # 1 家 20 条，时间较老
        md5 = "big_%d" % k
        rows.append(_row("big", 1600000000 - k, md5, k, packed=md5))
        files[md5 + ".dat"] = ("C:/x/%s.dat" % md5, 50)
    _install(rows, files, window=8)
    out = L.tool_media_index({"limit": 5000})
    _restore()
    returned = {it["talker"] for it in out["items"]}
    if "big" not in returned:
        _fail("刷了 20 条图的会话被挤出了窗口：%r" % sorted(returned))
    if len(returned) != 8:
        _fail("窗口应当装 8 个会话，实际 %d：%r" % (len(returned), sorted(returned)))


def test_window_not_exceeded_is_exact():
    """会话数 ≤ 窗口时没有截断：`total` 是准确的，`rescan` 为真。"""
    rows, files = [], {}
    for i in range(3):
        md5 = "m%d" % i
        rows.append(_row("s%d" % i, 1700000000 - i, md5, i, packed=md5))
        files[md5 + ".dat"] = ("C:/x/%s.dat" % md5, 10)
    _install(rows, files, window=8)
    out = L.tool_media_index({"limit": 10})
    _restore()
    if out["total"] != 3 or out["totalExact"] is not True:
        _fail("没超窗口时 total 应为 3 且精确：%r" % {k: out[k] for k in ("total", "totalExact")})
    if out["truncatedTalkers"] or out["truncated"]:
        _fail("没超窗口不该有截断：%r" % out["truncatedTalkers"])
    if out["rescan"] is not True:
        _fail("一页就取完了，rescan 应当为真")


def test_shipped_window_covers_this_machine():
    """线上窗口（`_MEDIA_WINDOW_TALKERS = 64`）必须 ≥ 本机那 59 个有媒体的会话。

    这是「默认范围不该再丢一半媒体」的回归点：把常量调小时这条会挂。
    """
    if L._MEDIA_WINDOW_TALKERS < 59:
        _fail("窗口 %d 小于本机实测的 59 个有媒体会话——默认范围会丢媒体"
              % L._MEDIA_WINDOW_TALKERS)


def test_unreadable_file_is_counted_not_size_zero():
    """I2：文件在、stat 不到 → 不进列表、计入 unreadable，绝不出现 size 0。"""
    rows = [_row("a", 1700000000, "good", 1, packed="good"),
            _row("a", 1699999000, "bad", 2, packed="bad")]
    files = {"good.dat": ("C:/x/good.dat", 1234), "bad.dat": ("C:/x/bad.dat", None)}
    _install(rows, files)
    out = L.tool_media_index({"limit": 10})
    _restore()
    if any(it["size"] == 0 for it in out["items"]):
        _fail("读盘失败被伪装成 size 0：%r" % out["items"])
    if [it["localId"] for it in out["items"]] != [1]:
        _fail("读不到的条目应当被丢掉，只剩 localId=1：%r" % out["items"])
    if out["scanned"]["unreadable"] != 1:
        _fail("unreadable 应当为 1，实际 %r" % out["scanned"]["unreadable"])


def test_pages_do_not_repeat():
    """连续翻页不许重复上一页（`offset` 是流内偏移）。"""
    rows, files = [], {}
    for i in range(120):
        md5 = "m%03d" % i
        rows.append(_row("t0", 1700000000 - i, md5, i, packed=md5))
        files[md5 + ".dat"] = ("C:/x/%d" % i, 100 + i)
    _install(rows, files)
    seen = []
    for off in (0, 10, 20):
        out = L.tool_media_index({"limit": 10, "offset": off})
        seen.append([(it["talker"], it["localId"]) for it in out["items"]])
    _restore()
    flat = [x for page in seen for x in page]
    if len(set(flat)) != len(flat):
        _fail("翻页出现重复条目：%d 条里只有 %d 个不同" % (len(flat), len(set(flat))))
    if [lid for _t, lid in seen[0]] != list(range(10)):
        _fail("第一页应当是 localId 0..9（最新在前）：%r" % [lid for _t, lid in seen[0]])


def test_stream_is_ordered_by_time_across_talkers():
    """一页是**时间流**：输入故意乱序，输出也必须按时间倒序、跨会话交错。"""
    rows = [_row("a", 1699999000, "a2", 2, packed="a2"),      # 最老的先给
            _row("a", 1700000000, "a1", 1, packed="a1"),
            _row("b", 1699999500, "b1", 1, packed="b1")]
    files = {"a1.dat": ("C:/x/1", 10), "a2.dat": ("C:/x/2", 20), "b1.dat": ("C:/x/3", 30)}
    _install(rows, files)
    out = L.tool_media_index({"limit": 10})
    _restore()
    times = [it["time"] for it in out["items"]]
    if times != sorted(times, reverse=True):
        _fail("时间流没有按时间倒序：%r" % times)
    if [it["talker"] for it in out["items"]][:2] != ["a", "b"]:
        _fail("跨会话的顺序不对：%r" % [it["talker"] for it in out["items"]])


def test_same_name_files_are_matched_by_md5():
    """同名文件在多会话间会撞：必须按消息的 md5 经硬链索引取，不能按名字瞎配。"""
    rows = [_row("a", 1700000000, "AAA", 1), _row("b", 1699999000, "BBB", 2)]
    files = {"shared": ("C:/y/shared", 555), "other": ("C:/y/other", 666)}
    _install(rows, files, {"AAA": "other", "BBB": "shared"})
    out = L.tool_media_index({"limit": 10})
    _restore()
    got = {it["localId"]: it["file"] for it in out["items"]}
    if got.get(1) != "other" or got.get(2) != "shared":
        _fail("md5 → 文件名 的映射错了：%r" % got)


def main():
    tests = [test_c1_truncated_names_omitted_sessions,
             test_window_is_filled_by_contribution,
             test_window_not_exceeded_is_exact,
             test_shipped_window_covers_this_machine,
             test_unreadable_file_is_counted_not_size_zero,
             test_pages_do_not_repeat,
             test_stream_is_ordered_by_time_across_talkers,
             test_same_name_files_are_matched_by_md5]
    for t in tests:
        t()
        print("ok: %s" % t.__name__)
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
