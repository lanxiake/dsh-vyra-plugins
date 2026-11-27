# -*- coding: utf-8 -*-
"""`live_media_index` 的分页与「读盘失败不许伪装成 size 0」的单元测试。

**不需要微信**：`core._refresh` / `_image_md5` / `_image_name` / `_video_meta` /
`_video_hardlink` 与 `wechat_image.hardlink_map` 全部换成假货，数据是内存里的一小撮行。
跑的是真代码（`_media_window` → `_resolve_media` → 返回形状），钉三件在真机上量出来的事：

  1. 翻一页只解析一页附近的候选 —— 不是全部历史（旧实现是 1204 条全解析、30 s）；
  2. 文件在但 stat 不到 → 丢掉并计入 `unreadable`，**不会**变成一个 size 0 的文件；
  3. 同名文件按消息的 md5 经硬链索引取，不按名字瞎配。

由 `test/live/sidecar-registration.test.js` spawn；也可单独跑：
    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_live_media_test.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import vyra_live as L  # noqa: E402

# 模块里被替换的那几个名字，**导入时就记下真身**：`_restore()` 靠它还原，
# 测试之间的顺序因此不影响结果（不能靠「模块里现在是什么」去猜）。
_REAL = {name: L.__dict__[name] for name in ("core", "image", "_disk_index", "_resolve_media")}


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


class _FakeCore:
    """替换 `vyra_live.core`：只提供被用到的几个函数，数据全在内存里。"""

    EnvError = type("EnvError", (RuntimeError,), {})

    def __init__(self, rows):
        # rows: [(talker, ct, lt, content, lid, packed)]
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


def _install(rows, files, hardlink=None, videos=None):
    """装好假依赖；返回一个记账器，记下 `_resolve_media` 被调了几次、共几行。"""
    L.core = _FakeCore(rows)
    L.image = _FakeImage(hardlink or {})
    L._disk_cache.clear()
    calls = {"rows": 0, "n": 0}
    real_resolve = _REAL["_resolve_media"]

    def fake_disk_index(kind):
        return files if kind == "image" else (videos or {})

    def fake_resolve(page_rows, scanned):
        calls["n"] += 1
        calls["rows"] += len(page_rows)
        return real_resolve(page_rows, scanned)

    L._disk_index = fake_disk_index
    L._media_rows = lambda topk, since, until: (
        list(rows),
        {"tables_total": 1, "tables_queried": 1, "tables_failed": 0, "capped_talkers": []})
    L._resolve_media = fake_resolve
    return calls


def _row(talker, ct, md5, lid, packed=None):
    return (talker, ct, L._IMAGE_TYPE, "md5=%s;" % md5, lid, packed)


def _restore():
    """撤掉假依赖：把导入时记下的真身放回 `vyra_live` 的模块字典里。"""
    for name, fn in _REAL.items():
        L.__dict__[name] = fn
    L.__dict__.pop("_media_rows", None)     # 这个原本是「没有」，删掉即可
    L._disk_cache.clear()


def test_page_cost_is_bounded_by_page():
    """`limit=5` 只解析一页附近的候选，不解析全部 300 条。"""
    # 同一会话 300 张图。`<img>` 的 md5 不一定能在 hardlink 索引里换到名字（真机上原图没下
    # 就换不到），所以磁盘文件名走**本地文件名**（`packed_info_data` 那份）：候选名是
    # `"<base>_h.dat"` / `"<base>.dat"` / `"<base>_t.dat"`，这里放中图那份。
    rows = [_row("t0", 1_700_000_000 - i, "m%03d" % i, i, packed="p%03d" % i)
            for i in range(300)]
    files = {"p%03d.dat" % i: ("C:/x/p%d.dat" % i, 1000 + i) for i in range(300)}
    calls = _install(rows, files)
    out = L.tool_media_index({"limit": 5})
    _restore()
    if not out.get("ok"):
        _fail("分页调用失败：%r" % out)
    if len(out["items"]) != 5:
        _fail("limit=5 却返回 %d 条" % len(out["items"]))
    # 一页 5 条 → 至多 5×_MEDIA_OVERFETCH 条候选。旧实现会把 300 条全解析一遍。
    bound = 5 * L._MEDIA_OVERFETCH
    if calls["rows"] > bound:
        _fail("limit=5 解析了 %d 条候选（上限 %d）——翻页代价没有随 limit 收敛"
              % (calls["rows"], bound))


def test_window_is_ordered_by_time_across_talkers():
    """一页是**时间流**：两个会话交错时也要按时间倒序，不能按会话分组。

    刻意给一个**乱的**输入顺序：真机的 `_media_rows` 已经排好，但这里要证明
    `tool_media_index` 自己也按时间排（不能指望上游）。
    """
    rows = [_row("a", 1699999000, "a2", 2),           # 最老的先给
            _row("a", 1700000000, "a1", 1),
            _row("b", 1699999500, "b1", 1)]
    files = {"a1": ("C:/x/1", 10), "a2": ("C:/x/2", 20), "b1": ("C:/x/3", 30)}
    _install(rows, files, {"a1": "a1", "a2": "a2", "b1": "b1"})
    out = L.tool_media_index({"limit": 10})
    _restore()
    times = [it["time"] for it in out["items"]]
    if times != sorted(times, reverse=True):
        _fail("时间流没有按时间倒序：%r" % times)
    if [it["talker"] for it in out["items"]][:2] != ["a", "b"]:
        _fail("跨会话的顺序不对：%r" % [it["talker"] for it in out["items"]])


def test_unreadable_file_is_counted_not_size_zero():
    """文件在、stat 不到 → 不进列表、计入 unreadable，绝不出现 size 0。"""
    rows = [_row("a", 1_700_000_000, "good", 1), _row("a", 1_699_999_000, "bad", 2)]
    files = {"good": ("C:/x/good", 1234), "bad": ("C:/x/bad", None)}
    _install(rows, files, {"good": "good", "bad": "bad"})
    out = L.tool_media_index({"limit": 10})
    _restore()
    if not out.get("ok"):
        _fail("调用失败：%r" % out)
    if any(it["size"] == 0 for it in out["items"]):
        _fail("读盘失败被伪装成 size 0：%r" % out["items"])
    if [it["localId"] for it in out["items"]] != [1]:
        _fail("读不到的条目应当被丢掉，只剩 localId=1：%r" % out["items"])
    if out["scanned"]["unreadable"] != 1:
        _fail("unreadable 应当为 1，实际 %r" % out["scanned"]["unreadable"])


def test_same_name_files_are_matched_by_md5():
    """同名文件在多会话间会撞：必须按消息的 md5 经硬链索引取，不能按名字瞎配。"""
    rows = [_row("a", 1_700_000_000, "AAA", 1), _row("b", 1_699_999_000, "BBB", 2)]
    files = {"shared": ("C:/y/shared", 555), "other": ("C:/y/other", 666)}
    hardlink = {"AAA": "other", "BBB": "shared"}
    _install(rows, files, hardlink)
    out = L.tool_media_index({"limit": 10})
    _restore()
    got = {it["localId"]: it["file"] for it in out["items"]}
    if got.get(1) != "other" or got.get(2) != "shared":
        _fail("md5 → 文件名 的映射错了：%r" % got)


def test_pages_do_not_repeat():
    """连续翻页不许重复上一页（`offset` 是流内偏移，不是「跳过多少条候选」）。

    旧实现把「候选窗口」与「已落盘流」混成一个数：`topk=offset+limit` 取到的候选
    从第一条开始就进了 `page`，切页时又从头切，于是每页都是同一批。
    """
    rows = [_row("t0", 1_700_000_000 - i, "m%03d" % i, i, packed="p%03d" % i)
            for i in range(120)]
    files = {"p%03d.dat" % i: ("C:/x/%d" % i, 100 + i) for i in range(120)}
    _install(rows, files)
    seen = []
    for off in (0, 10, 20):
        out = L.tool_media_index({"limit": 10, "offset": off})
        if not out.get("ok"):
            _restore()
            _fail("翻页调用失败：%r" % out)
        seen.append([(it["talker"], it["localId"]) for it in out["items"]])
    _restore()
    flat = [x for page in seen for x in page]
    if len(set(flat)) != len(flat):
        _fail("翻页出现重复条目：%d 条里只有 %d 个不同" % (len(flat), len(set(flat))))
    first_ids = [lid for _t, lid in seen[0]]
    if first_ids != list(range(10)):
        _fail("第一页应当是 localId 0..9（最新在前）：%r" % first_ids)


def main():
    tests = [test_page_cost_is_bounded_by_page,
             test_window_is_ordered_by_time_across_talkers,
             test_pages_do_not_repeat,
             test_unreadable_file_is_counted_not_size_zero,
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
