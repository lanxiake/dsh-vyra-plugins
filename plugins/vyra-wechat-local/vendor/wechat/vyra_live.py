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

    live_contacts    { ok, self: {talker, name}, contacts: [...], counts: {...}, total }
    live_media_index { ok, items: [...], scanned: {...}, total, truncated }

Failure: `live_fail()` builds the same envelope `app._fail()` does
(`{ok: false, error_code, detail, stage, suggestion}`), so the Host surfaces
`error_code` + `suggestion` unchanged instead of guessing from Chinese text.
"""
import os
import sqlite3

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

def _media_rows(per_talker, since, until):
    """扫**全部分片的所有会话表**取图片/视频行（每会话最多 `per_talker` 条，最新在前）。

    为什么按会话表扫而不是一张大表：微信 4.x 的消息按会话分表（`Msg_<md5(talker)>`），
    没有「所有消息」表。与 WeFlow `m_get_media_stream(sid='')` 的
    `_rows_across_all_tables` 是同一套做法。

    返回 `[(talker, path, ct, lt, content, lid)]`，跨分片合并后按时间倒序。
    `packed_info_data` 一并取出：图片的**本地文件名**只在那一列里（`core._image_name`）。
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
    out = []
    for path in core._cache["msg"]:
        tables = core._cache["tables"].get(path) or ()
        if not tables:
            continue
        c = sqlite3.connect(path)
        try:
            for tbl in tables:
                talker = by_tbl.get(tbl)
                if not talker:
                    continue      # 表名反解不出会话名：资源页要按会话跳转，没名字的条目没法用
                cols = _msg_media_cols(c, tbl)
                if not cols:
                    continue
                sql = ("select create_time, local_type, message_content, local_id%s from [%s]%s"
                       " order by create_time desc, local_id desc limit ?"
                       % (", packed_info_data" if "packed_info_data" in cols else "", tbl, where))
                try:
                    rows = c.execute(sql, params + [per_talker]).fetchall()
                except Exception:
                    continue
                for row in rows:
                    ct, lt, content, lid = row[:4]
                    packed = row[4] if len(row) > 4 else None
                    out.append((talker, path, int(ct or 0), int(lt or 0) & 0xFFFFFFFF,
                                content, int(lid or 0), packed))
        finally:
            c.close()
    out.sort(key=lambda r: (r[2], r[5]), reverse=True)
    return out


def _msg_media_cols(con, tbl):
    """`Msg_*` 表里实际有哪些需要的列（老库可能没有 packed_info_data）。"""
    try:
        return {r[1] for r in con.execute("pragma table_info([%s])" % tbl)}
    except Exception:
        return set()


def _image_on_disk(md5, base):
    """图片是否已落盘 → `(是否, 路径)`。

    与 `wechat_image.image_file` 的候选顺序一致：硬链索引按 md5 换名，以及
    `packed_info_data` 给的本地文件名（原图 `_h.dat` → 中图 `.dat` → 缩略图 `_t.dat`）。
    原图没下、只落了中图的那批，只有第二条路找得到。
    """
    name = image.hardlink_map().get(md5) if md5 else None
    cands = ([name] if name else []) + ([base + "_h.dat", base + ".dat", base + "_t.dat"]
                                        if base else [])
    for cand in cands:
        hit = image.attach_path(cand)
        if hit:
            return True, hit
    return False, None


def tool_media_index(args):
    """按时间列出**本机已经落盘**的图片与视频（资源浏览页的数据源）。

    参数（都可省）：
      `since` / `until`  Unix 秒，闭区间；页面默认「今天」
      `talker`           只看某个会话
      `kind`             `image` / `video` / 不传 = 两者
      `limit` / `offset` 分页（默认一页 200）

    **只返回磁盘上真有的**：图片要能在 attach 目录里找到那份 `.dat`，视频要在
    `msg/video/<月>/` 里找到那份 mp4 且大小与消息里的 `length` 一致
    （`core.attach_video` 的同一条判据）。这是资源浏览页的意义——它显示能打开的东西。
    """
    args = args or {}
    kind = str(args.get("kind") or "").strip()
    if kind and kind not in ("image", "video"):
        return live_fail("bad_args", "kind 只能是 image / video，传的是「%s」" % kind,
                         "不传 kind 拿图片和视频。")
    pick = [t for t, k in _MEDIA_KINDS.items() if not kind or k == kind]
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

    # 每会话多取一些再筛：没落盘的会被丢掉，只取一页的量会把整页筛空。
    per_talker = min(max(limit * 4, 200), 2000)
    try:
        rows = _media_rows(per_talker, since, until)
    except Exception as e:
        return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")
    talkers_seen = core._cache.get("tables") or {}
    scanned = {"tables": sum(len(v) for v in talkers_seen.values()),
               "rows": 0, "images": 0, "videos": 0, "skipped": 0}
    items = []
    video_index = None            # 惰性：没有视频消息就不碰 hardlink.db
    for talker, _path, ct, lt, content, lid, packed in rows:
        if lt not in pick:
            continue
        if only_talker and talker != only_talker:
            continue
        scanned["rows"] += 1
        if lt == _IMAGE_TYPE:
            md5 = core._image_md5(content)
            base = core._image_name(packed)
            ok, hit = _image_on_disk(md5, base)
            if not ok:
                scanned["skipped"] += 1
                continue
            try:
                size = os.path.getsize(hit)
            except OSError:
                size = 0
            scanned["images"] += 1
            items.append({"talker": talker, "localId": lid, "time": ct, "kind": "image",
                          "md5": (md5 or "").lower(), "file": os.path.basename(hit),
                          "size": size})
        else:
            vmd5, vlen = core._video_meta(content)
            if not vmd5:
                scanned["skipped"] += 1
                continue
            if video_index is None:
                try:
                    video_index = core._video_hardlink()
                except Exception:
                    video_index = {}
            path = core.video_file_path(video_index.get(str(vmd5).lower()))
            if not path:
                scanned["skipped"] += 1
                continue
            try:
                size = os.path.getsize(path)
            except OSError:
                scanned["skipped"] += 1
                continue
            if vlen and size != vlen:
                # 名字对上了、大小不符 = 不是这条消息的那份字节（`attach_video` 同款护栏）
                scanned["skipped"] += 1
                continue
            scanned["videos"] += 1
            items.append({"talker": talker, "localId": lid, "time": ct, "kind": "video",
                          "md5": str(vmd5).lower(), "file": os.path.basename(path),
                          "size": size})

    # 图片与视频混在一个时间流里：WeFlow 的资源浏览是「按时间」而不是按类型分组。
    items.sort(key=lambda x: (x["time"], x["localId"]), reverse=True)
    page = items[offset:offset + limit]
    names = core.names()
    for it in page:
        it["name"] = names.get(it["talker"], it["talker"])
    # `truncated` 为真时 `total` 只是**扫到的这些**，不是所有历史：
    # 「这一屏之外还有」和「全部就这么多」在界面上必须分得开（与 `search_messages` 同一口径）。
    truncated = len(rows) >= per_talker
    return {"ok": True, "account": me, "items": page, "total": len(items),
            "totalExact": not truncated,
            "offset": offset, "limit": limit,
            "truncated": truncated, "scanned": scanned}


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
