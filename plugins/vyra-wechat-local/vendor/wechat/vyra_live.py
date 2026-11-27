# -*- coding: utf-8 -*-
"""Local addition (not part of the Lumii snapshot): the read-only tools behind the
微信 Live panel (`live_*`).

Registered **dispatch-only** — never appended to `TOOLS`. They exist for the
panel UI (contacts page, resource browser, chat analysis …), not for the model,
so `lib/tools.js`'s Agent whitelist stays at 18 tools.

Everything here is a thin projection of `wechat_core`'s existing read primitives
(the same ones `contact_book()` / `history()` already use). Nothing in this file
touches the lumii snapshot, and **no module-level side effect runs on import** —
the smoke test imports it on a machine with no WeChat at all.

Return shapes (design doc §3.2):

    live_contacts    { ok, account, self: {talker, name}, contacts: [...], counts: {...},
                       total, offset, limit }
    live_media_index { ok, account, items: [...], total, totalExact, offset, limit,
                       truncated, truncatedTalkers, rescan, scanned: {...} }

Failure: `live_fail()` builds the same envelope `app._fail()` does
(`{ok: false, error_code, detail, stage, suggestion}`), so the Host surfaces
`error_code` + `suggestion` unchanged instead of guessing from Chinese text.

**Re-vendor checklist（M3）**：本文件只依赖 lumii 快照里的这些内部名字。整目录替换
lumii 之后先对一遍这张表——少一个就是 `AttributeError`，而它只在真机被调用时才会露出来。

    wechat_core:
        _refresh()                函数：确保各分片与 contact 的明文镜像最新
        _cache["contact"]         contact.db 明文镜像路径
        _cache["msg"]             各消息分片的明文镜像路径列表
        _cache["tables"]          {分片路径: {Msg_* 表名}}
        _SYSTEM_CONTACTS          系统号集合（排除用）
        _image_md5(content)       图片原图 md5
        _image_name(packed)       packed_info_data 里的本地文件名
        _video_meta(content)      (视频 md5, 字节数)
        _video_hardlink()         {视频 md5: 磁盘文件名}
        tbl_of(talker)            会话 → 表名
        names()                   talker → 显示名
        group_members(talker)     群成员的**显示名**列表（本文件只用它的长度）
        self_wxid()  db_root()  EnvError
    wechat_image:
        hardlink_map()            {图片 md5: 磁盘文件名}
    （名字里有下划线的都是快照的私有函数——升级时按这张表逐个核对。）
"""
import os
import sqlite3
import time

import wechat_core as core
import wechat_image as image

# 五个类目：界面上的筛选档位（设计文档 §5.5）。顺序就是 counts 里出现的顺序。
CONTACT_CLASSES = ("friend", "group", "official", "former_friend", "blocked")

# 微信自带的「公众号助手」：`gh_` 开头，但在微信里是**好友**（每组一个），不是公众号。
_OFFICIAL_HELPER = {"gh_f0a92aa7146c"}

# 拉黑时 `contact.flag` 的这一位会置起来（WeFlow `m_get_contact_type_counts` 同款判据）；
# 本机 3349 行实测 6 行命中，全是黑名单。
_FLAG_BLOCKED = 8

# `flag` 4 = 陌生人/群友的标配值（连资料页都没打开过）。「曾经的好友」要求它 != 4。
_FLAG_STRANGER_DEFAULT = 4

# 图片 / 视频消息的 local_type（与 `core.describe_nontext`、`wechat_image` 同一口径）。
_IMAGE_TYPE = 3
_VIDEO_TYPE = 43
_MEDIA_PAGE = 200
_MEDIA_KINDS = {_IMAGE_TYPE: "image", _VIDEO_TYPE: "video"}

# 每个会话表最多取多少条候选（「一个刷满图的大群」不该把时间流全占满，也不该让一条
# 查询在单表上扫无限深）。截断时**按会话**记进 `truncatedTalkers`。
_MEDIA_PER_TALKER_CAP = 200

# 候选窗口 = 需要条数 × 这个倍数：多出来的给「没落盘的行被跳过」补位。
# 再不够时 `_resolve_media` 会往后接着补，所以它只影响「一次查多少行」，不影响结果条数。
_MEDIA_OVERFETCH = 3

# 时间流窗口里最多放几个会话的候选（见 `_media_window`）。本机 90+ 个会话都有图时，
# 不设窗口就会把「每个会话最新一张」全放进一页，一页 200 条要查 200 次盘。
_MEDIA_WINDOW_TALKERS = 8


def live_fail(error_code, detail, suggestion="", stage="live"):
    """失败的统一信封——与 `app._fail()` 同一形状，Host 侧只靠 `error_code` 决策。"""
    return {"ok": False, "error_code": error_code, "detail": detail,
            "suggestion": suggestion, "stage": stage}


def _not_ready(name):
    """后续任务填充的工具：**如实说没做**，不返回一个看起来像空结果的成功。"""
    def tool(_args=None):
        return live_fail("not_ready", "该工具尚未实现（后续任务填充）",
                         "这个页面依赖的工具还在开发中；请先用其它页，或等插件版本更新。",
                         "live:%s" % name)
    tool.__name__ = "tool_%s" % name
    return tool


def _int_arg(args, key, default=0):
    """宽松取整数参数；传了非数字就返回 None（由调用方回 bad_args，不悄悄当 0）。"""
    raw = (args or {}).get(key)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return default
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------------
# live_contacts —— 通讯录的 5 类
# ---------------------------------------------------------------------------

_CONTACT_COLS = ("username", "nick_name", "remark", "alias",
                 "local_type", "flag", "delete_flag", "quan_pin")


def _contact_rows():
    """`contact` 表的八列；老库缺哪列就少取哪列（返回 `(rows, have)`）。

    与 `contact_book()` 的取数口径一致：`_refresh()` 之后读
    `_cache["contact"]` 的明文镜像，现开现关（镜像随时会被重写）。
    区别是**不按类型提前剪掉**——通讯录页要的正是它剪掉的那些（公众号、被删的）。
    """
    con = sqlite3.connect(core._cache["contact"])
    try:
        have = {r[1] for r in con.execute("pragma table_info(contact)")}
        cols = [c for c in _CONTACT_COLS if c in have]
        if "username" not in cols:
            raise sqlite3.OperationalError("contact 表里没有 username 列")
        sql = "select %s from contact" % ", ".join("[%s]" % c for c in cols)
        rows = [{c: v for c, v in zip(cols, raw)} for raw in con.execute(sql)]
        return rows, have
    finally:
        con.close()


def _classify(u, row, have):
    """一条联系人 → `(类型 | None, 判据)`；None = 不归这五类（丢弃）。

    规则照 WeFlow `engine/contacts.py: m_get_contact_type_counts`，顺序也照它
    （群 → 公众号 → 黑名单 → 曾经的好友 → 好友）。判据字符串原样放进返回的
    `basis`，界面上「这条为什么算曾经的好友」有据可查。

    与 WeFlow 的两处有意不同，各自在本机 3349 行的实测上定：
      * **不要求 `local_type == 1` 才算公众号**：本机 220 个公众号里 13 个是
        `local_type=0`，WeFlow 那条把 207 个算公众号、13 个直接漏掉。`gh_` 前缀
        在微信里就是公众号/服务号，一个都不丢。
      * **`local_type == 0` 的行一律不归五类**：本机那 30 行全是「微信自己拉过资料
        但还没加好友」的人（没有备注/微信号，只有昵称），既不是好友也不是曾经的好友。
        WeFlow 只看 `lt==0 and quan_pin`，会把其中 1 个标成曾经的好友；那个 `quan_pin`
        其实与它**现在**是黑名单（`flag & 8`）同源，不是好友时期的痕迹。
    """
    lt = int(row.get("local_type") or 0)
    fl = int(row.get("flag") or 0)
    if u.endswith("@chatroom"):
        return "group", "username 以 @chatroom 结尾"
    if u.startswith("gh_"):
        if u in _OFFICIAL_HELPER:
            return "friend", "公众号助手（gh_ 开头但在微信里是好友）"
        if "local_type" not in have:
            return "official", "gh_ 前缀（库缺 local_type 列）"
        if lt == 1:
            return "official", "gh_ 前缀 + local_type=1"
        if lt == 0:
            return "official", "gh_ 前缀 + local_type=0（已拉过资料的服务号）"
        return None, ""
    if (fl & _FLAG_BLOCKED) and "flag" in have:
        return "blocked", "flag & 8（黑名单）"
    if "local_type" not in have:
        return "friend", "库缺 local_type 列，按好友计"
    # 曾经的好友：现在不是好友（local_type 3 = 陌生人/群友），但通讯录里还留着
    # 只有加过好友才会有的东西——备注、微信号、或全拼（加好友时微信才写拼音）。
    if lt == 3 and fl != _FLAG_STRANGER_DEFAULT and any(
            (x or "").strip() for x in (row.get("quan_pin"), row.get("alias"),
                                        row.get("remark"))):
        return "former_friend", "local_type=3 + flag!=4 + 有备注/微信号/全拼"
    if lt == 1:
        return "friend", "local_type=1"
    return None, ""


def _contact_name(row):
    for key in ("remark", "nick_name", "alias", "username"):
        v = (row.get(key) or "").strip()
        if v:
            return v
    return (row.get("username") or "").strip()


def _fill_member_counts(contacts):
    """给群聊补 `memberCount`；读不到就是 `0` + `memberCountKnown: False`。

    `group_members()` 只返回**显示名**（没有 talker id），所以这里只拿它的长度
    数人——**不伪造成员列表**（设计文档 §5.2 的成员面板要 id，等它真需要时再加）。
    它读不到群时回 `[]`（与「群是空的」分不开），所以群表里查得到 id 才算已知。
    """
    if not any(c["type"] == "group" for c in contacts):
        return contacts
    try:
        con = sqlite3.connect(core._cache["contact"])
        try:
            known = {r[0] for r in con.execute("select username from contact")}
        finally:
            con.close()
    except Exception:
        known = set()
    for c in contacts:
        if c["type"] != "group":
            continue
        try:
            members = core.group_members(c["talker"])
            ok = c["talker"] in known and isinstance(members, list)
        except Exception:
            members, ok = [], False
        c["memberCount"] = len(members) if ok else 0
        c["memberCountKnown"] = bool(ok)
    return contacts


def tool_contacts(args):
    """通讯录全量（五类）+ 每类的条数。

    参数（都可省）：
      `type`   只回某一类（friend/group/official/former_friend/blocked）
      `query`  按名字/备注/微信号/username 模糊过滤（大小写不敏感）
      `limit` / `offset`  分页；`total` 是**过滤后**的条数，`counts` 永远是全库的
    """
    args = args or {}
    want = str(args.get("type") or "").strip()
    if want and want not in CONTACT_CLASSES:
        return live_fail("bad_args",
                         "type 只能是 %s 之一，传的是「%s」" % ("/".join(CONTACT_CLASSES), want),
                         "从页面上的五类筛选里选一个，或不传 type 拿全部。")
    limit = _int_arg(args, "limit", 0)
    offset = _int_arg(args, "offset", 0)
    if limit is None or offset is None:
        return live_fail("bad_args", "limit / offset 必须是整数",
                         "不传就是全量；传的时候给数字。")
    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()
    try:
        rows, have = _contact_rows()
    except Exception as e:
        return live_fail("db_error", "读取通讯录数据库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")

    counts = {k: 0 for k in CONTACT_CLASSES}
    contacts = []
    self_info = {"talker": me, "name": me}
    for row in rows:
        u = (row.get("username") or "").strip()
        if not u:
            continue
        if u.lower() in core._SYSTEM_CONTACTS:
            continue                                  # 服务通知 / 文件传输助手之类，不是联系人
        if u == me:
            self_info["name"] = _contact_name(row)    # 本人不占五类里的任何一格
            continue
        cls, basis = _classify(u, row, have)
        if not cls:
            continue
        counts[cls] += 1
        contacts.append({
            "talker": u,
            "name": _contact_name(row),
            "remark": (row.get("remark") or "").strip(),
            "alias": (row.get("alias") or "").strip(),
            "type": cls,
            "isFriend": cls == "friend",
            # `deleted`：微信把这条**联系人**删了（行还在，消息表还在）；
            # `blocked` 类是「拉黑了但联系人还在」——两件事，界面上分别展示。
            "deleted": bool(row.get("delete_flag")),
            "basis": basis,
            "memberCount": 0 if cls == "group" else None,
            "memberCountKnown": False if cls == "group" else None,
        })

    kw = str(args.get("query") or "").strip().lower()
    if want:
        contacts = [c for c in contacts if c["type"] == want]
    if kw:
        contacts = [c for c in contacts
                    if kw in (c["name"] + "\x08" + c["remark"] + "\x08" + c["alias"]
                              + "\x08" + c["talker"]).lower()]
    total = len(contacts)
    contacts.sort(key=lambda c: (c["name"], c["talker"]))
    offset = max(0, offset)
    page = contacts[offset:offset + limit] if limit > 0 else contacts[offset:]
    _fill_member_counts(page)     # 只数这一页的群：全量数人数是几百次 sqlite 连接

    return {"ok": True, "account": me, "self": self_info,
            "contacts": page, "counts": counts,
            "total": total, "offset": offset, "limit": limit}


# ---------------------------------------------------------------------------
# live_media_index —— 本机**已落盘**的图片/视频
# ---------------------------------------------------------------------------

def _media_rows(topk, since, until):
    """扫**全部分片的所有会话表**取图片/视频行（全局最新在前）。

    为什么按会话表扫而不是一张大表：微信 4.x 的消息按会话分表（`Msg_<md5(talker)>`），
    没有「所有消息」表。与 WeFlow `m_get_media_stream(sid='')` 的
    `_rows_across_all_tables` 是同一套做法。

    每个会话表先取最新的 `_MEDIA_PER_TALKER_CAP` 条，合并后只留全局前 `topk` 条——
    「取多少」因此与 `limit` 同阶，不会因为翻页去扫全部历史。

    返回 `(rows, stats)`，`rows = [(talker, ct, lt, content, lid, packed)]`；
    `stats = {"tables_total", "tables_queried", "tables_failed", "capped_talkers"}`：
      * `tables_total`  —— 缓存里登记的所有 `Msg_*` 表（含根本没查到的，仅作分母参考）
      * `tables_queried`—— 真正查成功、其数据**可能进 `total`** 的表
      * `tables_failed` —— 查询抛异常的表。>0 时 `totalExact` 必须为假（M1）：
        一张表没读到，它的媒体就可能整片消失，而在此之前 `total` 会假装精确
      * `capped_talkers`—— 撞了单会话上限的会话（它们的时间流被截断，要按会话报）
    """
    conds, params = ["(local_type & 4294967295) in (?, ?)"], [_IMAGE_TYPE, _VIDEO_TYPE]
    if since:
        conds.append("create_time >= ?")
        params.append(since)
    if until:
        conds.append("create_time <= ?")
        params.append(until)
    where = " where " + " and ".join(conds)
    by_tbl = {core.tbl_of(u): u for u in core.names()}
    stats = {"tables_total": 0, "tables_queried": 0, "tables_failed": 0, "capped_talkers": []}
    out = []
    for path in core._cache["msg"]:
        tables = core._cache["tables"].get(path) or ()
        stats["tables_total"] += len(tables)
        if not tables:
            continue
        try:
            c = sqlite3.connect(path)
        except Exception:
            stats["tables_failed"] += len(tables)
            continue
        try:
            for tbl in tables:
                talker = by_tbl.get(tbl)
                if not talker:
                    stats["tables_failed"] += 1     # 反解不出会话名：它的媒体永远进不了列表
                    continue
                sql = ("select create_time, local_type, message_content, local_id,"
                       " packed_info_data from [%s]%s order by create_time desc,"
                       " local_id desc limit ?" % (tbl, where))
                try:
                    rows = c.execute(sql, params + [_MEDIA_PER_TALKER_CAP]).fetchall()
                except Exception:
                    # 退一步：老库可能没有 packed_info_data（图片只剩 md5 那条路）
                    try:
                        rows = c.execute(
                            "select create_time, local_type, message_content, local_id,"
                            " NULL from [%s]%s order by create_time desc, local_id desc"
                            " limit ?" % (tbl, where),
                            params + [_MEDIA_PER_TALKER_CAP]).fetchall()
                    except Exception:
                        stats["tables_failed"] += 1
                        continue
                stats["tables_queried"] += 1
                if len(rows) >= _MEDIA_PER_TALKER_CAP:
                    stats["capped_talkers"].append(talker)
                for ct, lt, content, lid, packed in rows:
                    out.append((talker, int(ct or 0), int(lt or 0) & 0xFFFFFFFF,
                                content, int(lid or 0), packed))
        finally:
            c.close()
    out.sort(key=lambda r: (r[1], r[4]), reverse=True)
    return out[:topk], stats


# ---------------------------------------------------------------------------
# 落盘索引：一次走盘，回答「这份文件在不在、多大」
#
# 为什么必须做索引而不是逐条 glob：`wechat_image.attach_path()` 每次调用都是一遍
# `glob(<账号>/msg/attach/*/*/Img/<名字>)` —— 实测约 12 ms，而本机 1204 条图片消息
# 逐条查 3 个候选名 = 30 s。整棵 attach 树 `os.walk` 一遍只要 ~70 ms（343 目录/2248 文件），
# 所以一次建索引、之后每条只查字典。
#
# 目录口径与 `wechat_image.attach_path` / `core.video_file_path` **完全一样**
# （`os.path.dirname(core.db_root())` 下的 `msg/attach/<会话>/<月>/Img` 与 `msg/video/<月>`），
# 换盘/换号（`db_root()` 变）时索引自动作废重建。
# ---------------------------------------------------------------------------

_disk_cache = {}      # (kind, account_root) -> {"at": 单调秒, "files": {文件名: (path, size|None)}}
_DISK_TTL_S = 5.0     # 短 TTL：资源浏览页会反复翻页，但不该永远看不见刚下载的那张图


def _disk_index(kind):
    """`{文件名: (路径, 字节数 | None)}`；`kind` ∈ `image`（attach 树）/ `video`（msg/video）。

    `None` 大小 = **在目录里但 stat 不到**（读不了的条目）。调用方必须把它计入
    `unreadable` 而不是凑一个 0 —— 那是把失败伪装成值。
    """
    root = os.path.dirname(core.db_root())
    key = (kind, root)
    now = time.monotonic()
    ent = _disk_cache.get(key)
    if ent and now - ent["at"] < _DISK_TTL_S:
        return ent["files"]
    if kind == "image":
        base = os.path.join(root, "msg", "attach")
    else:
        base = os.path.join(root, "msg", "video")
    files = {}
    for dirpath, _dirs, names in os.walk(base):
        for name in names:
            path = os.path.join(dirpath, name)
            try:
                size = os.path.getsize(path)
            except OSError:
                size = None          # 在在的在，但读不到大小：如实记 None
            files[name] = (path, size)
    _disk_cache[key] = {"at": now, "files": files}
    return files


def _image_on_disk(md5, base, files, hardlink):
    """图片的落盘文件 → `(路径 | None, 字节数 | None)`。

    候选顺序与 `wechat_image.image_file` 一致：硬链索引按 md5 换名，再是
    `packed_info_data` 给的本地文件名（原图 `_h.dat` → 中图 `.dat` → 缩略图 `_t.dat`）。
    原图没下、只落了中图的那批，只有第二条路找得到。
    """
    name = hardlink.get(md5) if md5 else None
    cands = ([name] if name else []) + ([base + "_h.dat", base + ".dat", base + "_t.dat"]
                                        if base else [])
    for cand in cands:
        hit = files.get(cand)
        if hit:
            return hit
    return None, None



def _parse_kinds(kind):
    """`kind` → 要的 local_type 列表；不认识返回 None。"""
    if not kind:
        return [_IMAGE_TYPE, _VIDEO_TYPE]
    if kind in ("image", "video"):
        return [t for t, k in _MEDIA_KINDS.items() if k == kind]
    return None


def _media_window(rows, pick, only_talker):
    """把「全局候选行」换成一个**够看一页时间流**的窗口。

    问题：按时间倒序取前 `topk` 条，多数会话只有零星几张图 —— 1204 条候选散在 90+ 个会话里，
    窗口会把**每个会话各自最新那一张**都装进来。而资源浏览页要的是「一段时间里连续的图」，
    那样的一页几乎全是「每个会话各一张」，而且每张都要查盘。

    做法：先按时间取 W 个会话作为候选集（`_MEDIA_WINDOW_TALKERS`，按会话首个候选的时间倒序），
    再把**这几家的全部候选**合进来（每家最多 `_MEDIA_PER_TALKER_CAP`）。窗口里每条都是
    「这一屏真用得上的」，窗口满了就按会话如实标 `truncatedTalkers`——不装作看到了全部。
    """
    first_seen = {}
    for r in rows:
        if r[2] in pick and (not only_talker or r[0] == only_talker):
            first_seen.setdefault(r[0], r[1])       # rows 已按时间倒序：第一次见就是最新一条
    if not first_seen:
        return []
    keep = set(sorted(first_seen, key=lambda t: -first_seen[t])[:_MEDIA_WINDOW_TALKERS])
    return [r for r in rows if r[0] in keep and r[2] in pick
            and (not only_talker or r[0] == only_talker)]


def tool_media_index(args):
    """按时间列出**本机已经落盘**的图片与视频（资源浏览页的数据源）。

    参数（都可省）：`since` / `until`（Unix 秒，闭区间；页面默认「今天」）、`talker`、
    `kind`（`image` / `video` / 不传 = 两者）、`limit`（默认 200）/ `offset`。

    返回：`{ok, account, items: [...], total, totalExact, offset, limit, truncated,
    truncatedTalkers, rescan, scanned}`。`items[]` = `{talker, name, localId, time,
    kind, md5, file, size}`。

    **只返回磁盘上真有的**：图片要能在 attach 目录里找到那份 `.dat`，视频要在
    `msg/video/<月>/` 里找到那份 mp4 且大小与消息里的 `length` 一致
    （`core.attach_video` 的同一条判据）。这是资源浏览页的意义——它显示能打开的东西。

    **代价只跟一页有关**：全局只取「`offset + limit` 条之后还差多少」那么多候选，
    然后**先切页、再逐条查盘**，没落盘的从页尾补——翻一页的开销是 O(页 + 少量补位)，
    不是 O(全部历史)。
    """
    args = args or {}
    pick = _parse_kinds(str(args.get("kind") or "").strip())
    if pick is None:
        return live_fail("bad_args",
                         "kind 只能是 image / video，传的是「%s」" % args.get("kind"),
                         "不传 kind 拿图片和视频。")
    only_talker = str(args.get("talker") or "").strip()
    since = _int_arg(args, "since", 0)
    until = _int_arg(args, "until", 0)
    limit = _int_arg(args, "limit", _MEDIA_PAGE)
    offset = _int_arg(args, "offset", 0)
    if None in (since, until, limit, offset):
        return live_fail("bad_args", "since / until / limit / offset 必须是整数",
                         "since 与 until 是 Unix 秒；limit / offset 是条数。")
    if limit <= 0:
        limit = _MEDIA_PAGE
    offset = max(0, offset)

    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()

    # 只取到「这一页可能用到」为止：没落盘的会被跳过，所以留
    # `need * (_MEDIA_OVERFETCH - 1)` 条补位。翻页更深就多取一点，但始终 O(offset+limit)。
    need = offset + limit
    topk = need * _MEDIA_OVERFETCH
    try:
        rows, row_stats = _media_rows(topk, since, until)
    except Exception as e:
        return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")

    scanned = {"tables_total": row_stats["tables_total"],
               "tables_queried": row_stats["tables_queried"],
               "tables_failed": row_stats["tables_failed"],
               "rows": 0, "images": 0, "videos": 0,
               "skipped": 0,        # 扫到但**本机没有这份文件**
               "unreadable": 0}     # 文件在，但 stat 不到：**不进列表**，如实计数（不给 size: 0）

    # **自己按时间排一遍**：`_media_rows` 已经排过，但时间流是本工具自己的契约，
    # 不依赖上游排序（同一秒按 local_id 倒序，与 `search_messages` 同口径）。
    # 然后开窗（只留最近的若干会话）——见 `_media_window`。
    ordered = sorted(rows, key=lambda r: (r[1], r[4]), reverse=True)
    grouped = _media_window(ordered, pick, only_talker)
    window_talkers = {r[0] for r in grouped}
    scanned["rows"] = len(grouped)
    page = []
    scanned_depth = 0
    while len(page) < limit and scanned_depth < len(grouped):
        batch = grouped[scanned_depth:scanned_depth + need]
        scanned_depth += len(batch)
        resolved, skipped_n, unreadable_n = _resolve_media(batch, scanned)
        scanned["skipped"] += skipped_n
        scanned["unreadable"] += unreadable_n
        page.extend(resolved)

    # 哪些会话被截断（M2：按**会话**记，不是一个全局布尔）：
    # 它还有比「已处理的最深一条」更早的候选没扫，或者整个窗口都装不下所有会话。
    truncated_talkers = set()
    for r in grouped[scanned_depth:]:
        truncated_talkers.add(r[0])
    truncated_talkers.update(row_stats["capped_talkers"])
    all_talkers = {r[0] for r in rows
                   if r[2] in pick and (not only_talker or r[0] == only_talker)}
    if all_talkers - window_talkers:
        # 窗口外还有会话：`total` 不可能是精确的，但**不必**把它们逐个列为截断——
        # 只在窗口满员（`_MEDIA_WINDOW_TALKERS`）时这是结构性的，否则就是真装不下。
        truncated_talkers.update(window_talkers)
    # 页面最终再按时间倒序一次：`_resolve_media` 是逐批追加的，跨批时顺序靠这里定。
    # （必须在切页**之前**排，否则跨批的一页留下的是旧的那批。）
    page.sort(key=lambda it: (it["time"], it["localId"]), reverse=True)
    # `offset` 是**流内偏移**：`topk` 只取到 `offset+limit` 条候选，所以这一页之前还有
    # `offset` 条（已落盘的）没进 `page`——从排序后的一页里切掉它们，翻页才不会重复上一页。
    page = page[offset:offset + limit]
    names = core.names()
    for it in page:
        it["name"] = names.get(it["talker"], it["talker"])
    # `total` 只是**扫到的**这些（不是全部历史）：有截断或读表失败时 `totalExact` 为假，
    # 「还有更早的」和「全部就这么多」在界面上必须分得开（与 `search_messages` 同一口径）。
    exact = not truncated_talkers and not scanned["tables_failed"]
    return {"ok": True, "account": me, "items": page,
            "total": len(grouped) if exact else None,
            "totalExact": exact,
            "offset": offset, "limit": limit,
            "truncated": bool(truncated_talkers),
            "truncatedTalkers": sorted(truncated_talkers),
            "rescan": (len(page) < limit and exact),
            "scanned": scanned}


def _resolve_media(rows, scanned):
    """给一串候选行查盘 → `(可展示的 items, 没文件的条数, 读不到的条数)`。

    **只被页附近的那一小串调用**，这就是分页真正省钱的地方。
    文件在但 `stat` 不到（索引里 size 为 None）的条目：**丢掉并计入 `unreadable`**，
    绝不给 `size: 0` —— 那会把一次读盘失败伪装成一个 0 字节的文件。
    """
    items, skipped, unreadable = [], 0, 0
    files = _disk_index("image") if any(r[2] == _IMAGE_TYPE for r in rows) else {}
    videos = _disk_index("video") if any(r[2] == _VIDEO_TYPE for r in rows) else {}
    # 硬链索引**一次**取好再逐条查：`hardlink_map()` 有自己的 30 s 缓存，但走的是
    # `_mirror().refresh()`（每次 stat 一遍 hardlink.db），逐条调就是逐条 stat。
    hl = image.hardlink_map() if files else {}
    video_index = None
    for talker, ct, lt, content, lid, packed in rows:
        if lt == _IMAGE_TYPE:
            md5 = core._image_md5(content)
            path, size = _image_on_disk(md5, core._image_name(packed), files, hl)
            if not path:
                skipped += 1
                continue
            if size is None:
                unreadable += 1
                continue
            scanned["images"] += 1
            items.append({"talker": talker, "localId": lid, "time": ct, "kind": "image",
                          "md5": (md5 or "").lower(), "file": os.path.basename(path),
                          "size": size})
        else:
            vmd5, vlen = core._video_meta(content)
            if not vmd5:
                skipped += 1
                continue
            if video_index is None:
                try:
                    video_index = core._video_hardlink()
                except Exception:
                    video_index = {}
            name = video_index.get(str(vmd5).lower())
            hit = videos.get(os.path.basename(name)) if name else None
            if not hit:
                skipped += 1
                continue
            path, size = hit
            if size is None:
                unreadable += 1
                continue
            if vlen and size != vlen:
                # 名字对上了、大小不符 = 不是这条消息的那份字节（`attach_video` 同款护栏）
                skipped += 1
                continue
            scanned["videos"] += 1
            items.append({"talker": talker, "localId": lid, "time": ct, "kind": "video",
                          "md5": str(vmd5).lower(), "file": os.path.basename(path),
                          "size": size})
    return items, skipped, unreadable


# ---------------------------------------------------------------------------
# DISPATCH
# ---------------------------------------------------------------------------

DISPATCH = {
    "live_contacts": tool_contacts,
    "live_media_index": tool_media_index,
    # 以下五个由后续任务填充；在那之前如实返回 not_ready，而不是空成功。
    "live_stats": _not_ready("live_stats"),
    "live_reports": _not_ready("live_reports"),
    "live_footprint": _not_ready("live_footprint"),
    "live_sns_timeline": _not_ready("live_sns_timeline"),
    "live_sns_annual": _not_ready("live_sns_annual"),
}
