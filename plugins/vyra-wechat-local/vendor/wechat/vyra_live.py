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
    live_sns_timeline  { ok, account, posts: [...], total, offset, limit, hasMore, skipped }
    live_sns_usernames { ok, account, usernames: [{username, name, posts}] }
    live_stats       { ok, account, total, totalExact, byDay, ... }

`live_sns_*` 的实现在 `vyra_sns.py`（本文件只挂惰性入口，见 `_sns_lazy`）。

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

# 每个会话表最多取多少条媒体候选。它**真的会生效**：一个刷满图的大群不该靠条数
# 挤占整个时间流（那是按会话开窗要解决的问题的同类），也不该让单表扫描无限深。
# 撞了这个上限的会话会进 `truncatedTalkers`（在 `_media_candidates` 里按会话记）。
# 本机 59 个有落盘媒体的会话里最多的一家 165 条，没撞上——所以它是护栏，不是常态。
_MEDIA_PER_TALKER_CAP = 200

# 时间流窗口最多装几个会话（见 `_media_window`）。**一个数，没有第二个窗口参数。**
# 本机实测（59 个会话 / 1258 条可解析媒体）：窗口 8 覆盖 59%，16 → 79%，40 → 98%，59 → 100%。
# 取 64：覆盖本机**全部**会话（再多也不会更全），同时给「换台更热闹的机器」留余量。
# 代价实测见报告：走盘索引 + 全窗口解析仍在一页 0.05 s 量级（旧的 30 s 是逐条 glob 造成的）。
_MEDIA_WINDOW_TALKERS = 64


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


def _sns_lazy(name):
    """朋友圈那两个工具（`vyra_sns.py`）的**惰性**入口。

    为什么不在模块顶层 `import vyra_sns`：`vyra_sns` 反过来要 `from vyra_live import
    live_fail / _int_arg`（统一失败信封、统一的取参口径），顶层互导会让「先导入谁」变成
    一个隐形的约束。改成调用时才导：模块顶层仍然零副作用，第一次真调用时两边都已就绪。
    """
    def tool(args=None):
        import vyra_sns
        return getattr(vyra_sns, name)(args)
    tool.__name__ = "tool_%s" % name.removeprefix("tool_")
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

def _media_rows(since, until):
    """扫**全部分片的所有会话表**取图片/视频行（全局最新在前，**不裁 topk**）。

    为什么按会话表扫而不是一张大表：微信 4.x 的消息按会话分表（`Msg_<md5(talker)>`），
    没有「所有消息」表。与 WeFlow `m_get_media_stream(sid='')` 的
    `_rows_across_all_tables` 是同一套做法。

    **不再按 `topk` 裁**（review I3）：窗口要按「哪个会话真的有落盘媒体」来挑，
    只能裁到**消息行**、裁不到「已落盘」这件事——先裁行再开窗，窗口里会塞进一堆
    「没落盘」的会话，把真有图的那几家挤出去。SQL 侧每表仍有 `_MEDIA_PER_TALKER_CAP`
    兜底，全量行列数就是「有媒体消息的行数」（本机 1326 行 / 93 张表 / 0.03 s）。

    返回 `(rows, stats)`，`rows = [(talker, ct, lt, content, lid, packed)]`；
    `stats = {"tables_total", "tables_queried", "tables_failed", "capped_talkers"}`：
      * `tables_total`  —— 缓存里登记的所有 `Msg_*` 表（含根本没查到的，仅作分母参考）
      * `tables_queried`—— 真正查成功、其数据**可能进 `total`** 的表
      * `tables_failed` —— 查询抛异常 / 反解不出会话名的表。>0 时 `totalExact` 必须为假（M1）
      * `capped_talkers`—— 撞了 `_MEDIA_PER_TALKER_CAP` 的会话（要按会话报截断）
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
    return out, stats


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
                size = None          # 文件在，但读不到大小：如实记 None，调用方计入 unreadable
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


def _media_candidates(rows, pick, only_talker):
    """给每条候选行补上「它到底在不在本机」→ `(可展示的候选, 扫描计数)。

    **只解析每会话**最新的 `_MEDIA_PER_TALKER_CAP` 条（与 SQL 的上限同一个数）：
    更早的行本来就不会进窗口，解析它们只是白花时间。本机实测 1326 行全部解析也只要
    0.02 s（索引已在字典里），所以这不是性能手段，而是「别为永远用不上的行做工作」。

    候选在这里就**只含已落盘**的媒体：窗口按会话挑的时候才挑得到「真有图的那几家」。
    没落盘的计入 `skipped`，读不到的计入 `unreadable`（绝不产出 `size: 0`）。
    """
    kept, skipped, unreadable = [], 0, 0
    seen_per_talker = {}
    for row in rows:
        talker, ct, lt = row[0], row[1], row[2]
        if lt not in pick or (only_talker and talker != only_talker):
            continue
        n = seen_per_talker.get(talker, 0)
        if n >= _MEDIA_PER_TALKER_CAP:
            continue          # 更早的候选：窗口不会用到，解析它没意义
        seen_per_talker[talker] = n + 1
        kept.append(row)
    items, skipped, unreadable = _resolve_media(kept, {"images": 0, "videos": 0})
    return items, skipped, unreadable


def _media_window(items):
    """从**已落盘的候选**里挑出时间流窗口 → `(窗口内的条目, 被略去的会话集合)`。

    为什么按会话开窗：本机 1204 条图片散在 59 个会话里，多数会话只有零星几张。
    纯按时间取前 N 条 = 把「每个会话各自最新一张」都装进来，一屏几乎全是「各一张」。

    挑哪些会话：窗口大小是 `_MEDIA_WINDOW_TALKERS`，先给每个会话一票（按该会话最新一条
    的时间倒序），剩下的名额按该会话**在窗口里能贡献多少条**依次补满。这样
    「一个刷了几十张图的群」不会被「几十个各有一张图的会话」挤出去——本机实测
    纯按时间倒序取 8 个会话只覆盖 59% 的媒体，按贡献度补满 64 个会话覆盖 100%。

    语料不够就没有窗口（会话数 ≤ 上限时原样全给），`omitted` 为空。
    """
    latest = {}
    for it in items:
        t = it["talker"]
        if t not in latest or (it["time"], it["localId"]) > (latest[t][0], latest[t][1]):
            latest[t] = (it["time"], it["localId"])
    talkers = sorted(latest, key=lambda t: latest[t], reverse=True)
    if len(talkers) <= _MEDIA_WINDOW_TALKERS:
        return items, set()
    # 先按「这家有没有东西看」保底、再按「贡献多少条」排序，一次取满：
    # 只按新近排序会让「12 个各 1 条的会话」把「1 个 20 条的会话」挤出去
    # （本机实测：窗口 8、59 个会话时，纯按新近只覆盖 59% 的媒体）。
    counts = {}
    for it in items:
        counts[it["talker"]] = counts.get(it["talker"], 0) + 1
    # 排序键：条数优先（谁贡献得多），同条数再比新近；`talkers` 已按新近排好，
    # 所以同条数时自然保持新近顺序（稳定排序）。
    ranked = sorted(talkers, key=lambda t: -counts[t])
    kept = set(ranked[:_MEDIA_WINDOW_TALKERS])
    omitted = {t for t in talkers if t not in kept}
    return [it for it in items if it["talker"] in kept], omitted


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

    **代价（实测，本机 1204 张图片 / 59 个会话）**：先扫一遍媒体**消息行**（93 张表，
    约 0.03 s），用一次 `os.walk` 的结果给每个会话的最新一批候选定位到磁盘文件
    （约 0.02 s），然后**按会话开窗**、再切页。所以一次调用的开销基本是**常数**
    （约 0.05 s），与 `limit`/`offset` 无关；分页限制的是**返回多少条**，而不是
    「把整次扫描变便宜」——扫描本身已经便宜了（旧实现逐条 glob，一次 30 s）。

    **看不到什么**：会话数超过 `_MEDIA_WINDOW_TALKERS` 时，窗口外的会话整家不出现，
    它们列在 `truncatedTalkers` 里、`total` 为 `null`——**不装作看全了**。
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

    try:
        rows, row_stats = _media_rows(since, until)
    except Exception as e:
        return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")

    scanned = {"tables_total": row_stats["tables_total"],
               "tables_queried": row_stats["tables_queried"],
               "tables_failed": row_stats["tables_failed"],
               "rows": 0, "images": 0, "videos": 0,
               "skipped": 0,        # 扫到但**本机没有这份文件**
               "unreadable": 0}     # 文件在，但 stat 不到：**不进列表**，如实计数（不给 size: 0）

    # ① 只留已落盘的候选（时间倒序由本工具自己定，不依赖上游）。
    items, skipped_n, unreadable_n = _media_candidates(rows, pick, only_talker)
    scanned["skipped"], scanned["unreadable"] = skipped_n, unreadable_n
    items.sort(key=lambda it: (it["time"], it["localId"]), reverse=True)

    # ② 按会话开窗。被**略去**的会话点名报出去（review C1：原来报的是留下的那批）。
    window, omitted = _media_window(items)
    scanned["rows"] = len(window)
    scanned["images"] = sum(1 for it in window if it["kind"] == "image")
    scanned["videos"] = sum(1 for it in window if it["kind"] == "video")

    # ③ 切页，**最后**才挂显示名；窗口与 `offset+limit` 以外的条目不再做功。
    page = window[offset:offset + limit]
    names = core.names()
    for it in page:
        it["name"] = names.get(it["talker"], it["talker"])

    # 截断按**会话**记账（review M2 / C1）：
    #   * `omitted`        —— 窗口装不下的会话（它们有落盘媒体，但这一版看不到）
    #   * `capped_talkers` —— 撞了单会话上限、更早的候选没解析
    truncated_talkers = set(omitted) | set(row_stats["capped_talkers"])
    exact = not truncated_talkers and not scanned["tables_failed"]
    return {"ok": True, "account": me, "items": page,
            # `total` = 窗口内可展示的条数；没有截断时它就是**全部**，有截断时为 `null`
            # （猜一个数比给 null 糟得多，见 report I4/I5）。
            "total": len(window) if exact else None,
            "totalExact": exact,
            "offset": offset, "limit": limit,
            "truncated": bool(truncated_talkers),
            "truncatedTalkers": sorted(truncated_talkers),
            "rescan": (len(page) < limit and exact
                       and offset + len(page) >= len(window)),
            "scanned": scanned}


def _resolve_media(rows, scanned):
    """把一串候选行解析成「可展示的条目」→ `(items, 没文件的条数, 读不到的条数)`。

    由 `_media_candidates` 对每个会话最新的一批候选调用一次；查盘走 `_disk_index`
    （一次 `os.walk` 的结果在字典里），所以每条只查一次字典，不再逐条 glob。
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
# live_stats —— 聊天分析页（Task 11）的**一次扫描**
#
# 页面要四样东西：总数（含我 / 对方 / 系统）、每日曲线、类型占比、联系人排行。
# 它们全部来自**同一遍**扫表：四份数字分成四次扫，就会给出四种「这段时间一共多少条」
# （中途有人发消息、或某张表第二次恰好读不了），而页面把它们并排画在一屏上。
#
# 计数口径与 Host 侧 `lib/live/stats.js` 的 `aggregate()` **逐条对齐**（那边是纯函数、
# 有单测；这边是它在侧车里的同构实现，因为它必须边扫边算，不能把整库消息搬过 RPC）：
#   1. 唯一性按 `talker + localId`；
#   2. 我发的只认 `real_sender_id` 解出来的本人 wxid（解不出就是「对方」）；
#   3. 群里 `sender` 空的归 `unknown`，不并进群自己；单聊归 `talker`；
#   4. 系统消息（10000）进总数与 `byType`，**不进** mine / theirs；
#   5. 年 / 日 / 小时 / 星期一律按 **Asia/Shanghai**（不读进程 `TZ`）；
#   6. `topContacts` / `byDay` / `byType` 的键序与 Host 那边一样（条数降序、同数按码位
#      升序），否则同一批数据在两侧会排出不同的图。
#
# **诚实性**：某张表读不了、或某个会话撞了单会话上限时，`total` 是 `None`、
# `totalExact` 是假、`truncatedTalkers` 点名被截断的会话——不猜一个数，也不把「这一批」
# 说成「全部」。
# ---------------------------------------------------------------------------

# 系统消息。与 `wechat_core.describe_nontext` 的同一档。
_SYSTEM_TYPE = 10000

# 每个会话表最多扫多少条。它**真的会生效**：撞上它的会话进 `truncatedTalkers`，
# `total` 随之变 `None`。刻意比媒体那边（200）大得多——分析页的一个数是「这段时间
# 一共聊了多少」，少一个会话就少一大块；而一页几十万行的库在这台机器上没见过
# （实测整库 5101 条落在 93 张表里）。它是护栏，不是常态。
_STATS_PER_TALKER_CAP = 200000

# 排行与类型各给几项。`*Partial` 说明还有别的——页面据此说「还有 N 种」，
# 而不是把截掉的那部分当成不存在。
_STATS_TOP_CONTACTS = 20
_STATS_TOP_TYPES = 20

# 一次最多为几家拆细账（页面一次最多排除这么多家）。护栏，不是常态。
_STATS_MAX_EXCLUDE = 64

# Asia/Shanghai 的**历史**夏令时（1986–1991 年每年夏季 +1 小时）。`zoneinfo` 在 Windows
# 上没有系统 tzdata，所以这里自己带一张表：不做它，那些夏天的消息会落到前一个小时 /
# 前一天里。`((开始日), (结束日))`，两端都含；1992 年起东八区无夏令时。
_SHANGHAI_DST = (
    ((1986, 5, 4), (1986, 9, 14)),
    ((1987, 4, 12), (1987, 9, 13)),
    ((1988, 4, 10), (1988, 9, 11)),
    ((1989, 4, 16), (1989, 9, 17)),
    ((1990, 4, 15), (1990, 9, 16)),
    ((1991, 4, 14), (1991, 9, 15)),
)

_DAY_SECONDS = 86400


def _days_from_civil(year, month, day):
    """Proleptic Gregorian 日期 → 1970-01-01 起的天数（Howard Hinnant 的算法，不做时区换算）。"""
    year -= month <= 2
    era = (year if year >= 0 else year - 399) // 400
    yoe = year - era * 400
    doy = (153 * (month + (-3 if month > 2 else 9)) + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146097 + doe - 719468


def _civil_from_days(days):
    """>= 1970-01-01 起的天数 → `(年, 月, 日)`（上面那个算法的反函数）。"""
    days += 719468
    era = (days if days >= 0 else days - 146096) // 146097
    doe = days - era * 146097
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    y = yoe + era * 400
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    d = doy - (153 * mp + 2) // 5 + 1
    m = mp + (3 if mp < 10 else -9)
    return y + (m <= 2), m, d


def _calendar_seconds(year, month, day):
    """某个**上海日历日** 00:00:00 那一刻的 unix 秒（按 +8 的墙上时间算，不含夏令时）。"""
    return _days_from_civil(year, month, day) * _DAY_SECONDS - 8 * 3600


def _shanghai_parts(ts):
    """unix 秒 → 上海墙上时间 `(年, 月, 日, 小时, 星期)`（与 `stats.js` 的 `partsOf()` 同一输出）。

    夏令时按 `_SHANGHAI_DST` 判，简化成「整段日期 +1 小时」：那六年里只有拨表当晚的
    两个钟头会差一小时，而那两小时的消息仍落在**当天**——本插件统计的是「哪天 / 几点」。
    """
    base = ts + 8 * 3600
    for (sy, sm, sd), (ey, em, ed) in _SHANGHAI_DST:
        if _calendar_seconds(sy, sm, sd) <= ts < _calendar_seconds(ey, em, ed) + _DAY_SECONDS:
            base = ts + 9 * 3600
            break
    days, seconds = divmod(base, _DAY_SECONDS)
    year, month, day = _civil_from_days(int(days))
    # 1970-01-01 是星期四（`stats.js` 同一条口径：周日 = 0）。
    return year, month, day, int(seconds // 3600), (int(days) + 4) % 7


def _day_key(ts):
    """unix 秒 → `'YYYY-MM-DD'`（上海）。"""
    y, m, d, _hour, _weekday = _shanghai_parts(ts)
    return "%04d-%02d-%02d" % (y, m, d)


def _contact_of(talker, sender, names):
    """一条消息归给谁（与 `stats.js` 的 `contactOf()` 同一套规则）。

    单聊里对方就是会话本身；群里 `sender` 才是说话的人，拿不到就是 `unknown`——
    **绝不**回落到群号（否则排行里会出现「某个群说了 5000 句」）。
    """
    if not talker.endswith("@chatroom"):
        return talker
    who = (sender or "").strip()
    if not who:
        return "unknown"
    return names.get(who, who)


def _stats_query(tbl, where):
    """一个会话表的取数 SQL：**只要计数量**，不取正文（不必解码、不必解压）。"""
    return ("select create_time, local_type, real_sender_id, local_id from [%s]%s"
            " order by create_time desc, local_id desc limit ?" % (tbl, where))


def _stats_connect(path):
    """打开一个消息分片。单独一个函数是为了**测试可替换**（真机就是 `sqlite3.connect`）。"""
    return sqlite3.connect(path)


def _stats_scan(since, until, per_talker_cap, per_talker_detail=()):
    """扫**全部分片的所有会话表**，一次算齐四样东西。

    返回 `(agg, scanned)`：
      `agg`    = `{total, mine, theirs, system, by_type, by_day, by_hour, by_weekday,
                   contacts, sessions, detail}`
      `scanned`= `{tables_total, tables_queried, tables_failed, capped_talkers, rows}`

    截断按**会话**记账（与媒体索引同一条纪律）：某张表恰好读到 `per_talker_cap` 条时，
    分不清「正好这么多」与「还有更早的」，一律算撞上限——宁可多报一次「不全」，
    也不把截断过的结果当成全部。

    `per_talker_detail`：要给**按会话拆分**的那几家（页面排除了它们，要按会话扣）。
    不在这个集合里的会话只进汇总，不多花内存——一个几百个会话的库全拆开会是十几 MB。
    """
    me = core.self_wxid()
    nm = core.names()
    by_tbl = {core.tbl_of(u): u for u in nm}
    scanned = {"tables_total": 0, "tables_queried": 0, "tables_failed": 0,
               "capped_talkers": [], "rows": 0}
    by_type, by_day = {}, {}
    by_hour, by_weekday = [0] * 24, [0] * 7
    contacts = {}
    detail = {}
    wanted = set(per_talker_detail or ())
    talkers = set()
    seen = set()
    total = mine = theirs = system = 0

    conds, params = [], []
    if since:
        conds.append("create_time >= ?")
        params.append(since)
    if until:
        conds.append("create_time <= ?")
        params.append(until)
    where = (" where " + " and ".join(conds)) if conds else ""

    for path in core._cache["msg"]:
        tables = core._cache["tables"].get(path) or ()
        scanned["tables_total"] += len(tables)
        if not tables:
            continue
        try:
            conn = _stats_connect(path)
        except Exception:
            scanned["tables_failed"] += len(tables)
            continue
        senders = (core._cache.get("senders") or {}).get(path) or {}
        try:
            for tbl in tables:
                talker = by_tbl.get(tbl)
                if not talker:
                    scanned["tables_failed"] += 1    # 反解不出会话名：它的消息永远进不了统计
                    continue
                try:
                    rows = conn.execute(_stats_query(tbl, where),
                                        params + [per_talker_cap]).fetchall()
                except Exception:
                    scanned["tables_failed"] += 1
                    continue
                scanned["tables_queried"] += 1
                if len(rows) >= per_talker_cap:
                    scanned["capped_talkers"].append(talker)
                scanned["rows"] += len(rows)
                talkers.add(talker)
                # 要按会话拆的那一家：单独一本账，扫完原样交出去（页面据此扣）。
                mine_detail = None
                if talker in wanted:
                    mine_detail = detail.setdefault(talker, {
                        "count": 0, "mine": 0, "theirs": 0, "system": 0,
                        "byType": {}, "byDay": {}, "byHour": [0] * 24,
                        "byWeekday": [0] * 7,
                    })
                for ct, lt, sid, lid in rows:
                    ct = int(ct or 0)
                    lid = int(lid or 0)
                    # 规则 1：唯一键是 talker + localId（同一会话跨分片的重复只算一条）。
                    key = "%s\u0000%d" % (talker, lid)
                    if key in seen:
                        continue
                    seen.add(key)
                    total += 1
                    ty = int(lt or 0) & 0xFFFFFFFF
                    # 规则 4：系统消息进总数与 byType，不进 mine / theirs。
                    by_type[ty] = by_type.get(ty, 0) + 1
                    sender = senders.get(sid, "") if sid is not None else ""
                    is_system = ty == _SYSTEM_TYPE
                    is_mine = bool(sender) and sender == me and not is_system
                    if is_system:
                        system += 1
                    elif is_mine:
                        mine += 1
                    else:
                        theirs += 1
                    y, m, d, hour, weekday = _shanghai_parts(ct)
                    day = "%04d-%02d-%02d" % (y, m, d)
                    by_day[day] = by_day.get(day, 0) + 1
                    by_hour[hour] += 1
                    by_weekday[weekday] += 1
                    who = _contact_of(talker, sender, nm)
                    contacts[who] = contacts.get(who, 0) + 1
                    if mine_detail is not None:
                        mine_detail["count"] += 1
                        if is_system:
                            mine_detail["system"] += 1
                        elif is_mine:
                            mine_detail["mine"] += 1
                        else:
                            mine_detail["theirs"] += 1
                        key_ty = str(ty)
                        mine_detail["byType"][key_ty] = mine_detail["byType"].get(key_ty, 0) + 1
                        mine_detail["byDay"][day] = mine_detail["byDay"].get(day, 0) + 1
                        mine_detail["byHour"][hour] += 1
                        mine_detail["byWeekday"][weekday] += 1
        finally:
            conn.close()

    agg = {
        "total": total, "mine": mine, "theirs": theirs, "system": system,
        "by_type": sorted(by_type.items(), key=lambda kv: (kv[0], )),
        "by_day": dict(sorted(by_day.items())),
        "by_hour": by_hour, "by_weekday": by_weekday,
        "contacts": sorted(contacts.items(), key=lambda kv: (-kv[1], kv[0])),
        "sessions": len(talkers),
        # 只有被点名要拆分的那几家（见 `per_talker_detail`）；没要就是一个空字典。
        "detail": detail,
    }
    return agg, scanned


def tool_stats(args):
    """聊天分析：**一次扫表**给出总数、每日曲线、类型占比与联系人排行。

    参数（都可省）：`since` / `until`（Unix 秒，**闭区间**；页面用 `lib/live/time-range.js`
    算）、`cap`（每个会话最多扫多少条，缺省 `_STATS_PER_TALKER_CAP`——页面与测试用它把
    「撞上限」这条路走通）。

    返回：`{ok, account, since, until, total, totalExact, truncated, truncatedTalkers,
    mine, theirs, system, sessions, byType, byTypePartial, byDay, byHour, byWeekday,
    topContacts, topContactsPartial, scanned, generatedAt}`。

    **不完整时 `total` 是 `None`**（有表读不了 / 有会话撞上限）：页面据此说「这一批」，
    绝不把手上这份说成「全部」。`totalExact` 是这条规矩的显式信号（与
    `live_media_index` 同一个字段名）。
    """
    args = args or {}
    since = _int_arg(args, "since", 0)
    until = _int_arg(args, "until", 0)
    cap = _int_arg(args, "cap", _STATS_PER_TALKER_CAP)
    if None in (since, until, cap):
        return live_fail("bad_args", "since / until / cap 必须是整数",
                         "since 与 until 是 Unix 秒（闭区间）；cap 是每个会话最多扫多少条。")
    if since < 0 or until < 0:
        return live_fail("bad_args", "since / until 不能是负数",
                         "这两项是 Unix 秒；不传就是不限。")
    if cap <= 0:
        cap = _STATS_PER_TALKER_CAP
    if since and until and since > until:
        return live_fail("bad_args", "since（%d）晚于 until（%d）" % (since, until),
                         "开始时间要早于或等于结束时间；页面用的是闭区间。")

    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    except Exception as e:      # 找库本身出错（权限 / 盘不见了）也是环境问题
        return live_fail("env_not_ready", "%s: %s" % (type(e).__name__, e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()

    # `exclude`：页面要**按会话扣**的那几家（用户点了「不看他」）。只给这几家拆细账，
    # 别的不多花内存；`exclusions` 里没扫到的会话不回（页面据此说「这一家没算出来」）。
    want = args.get("exclude")
    if want is None:
        wanted = ()
    elif isinstance(want, (list, tuple)):
        wanted = tuple(t for t in want if isinstance(t, str) and t)
    else:
        return live_fail("bad_args", "exclude 必须是会话 id 的数组",
                         "页面把勾选的会话 id 交过来；别传别的东西。")
    if len(wanted) > _STATS_MAX_EXCLUDE:
        return live_fail("bad_args",
                         "一次最多排除 %d 个会话，收到 %d 个" % (_STATS_MAX_EXCLUDE, len(wanted)),
                         "先把大的那几家排除掉，分几次来。")

    try:
        agg, scanned = _stats_scan(since, until, cap, wanted)
    except Exception as e:
        return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")

    capped = sorted(scanned["capped_talkers"])
    exact = not capped and not scanned["tables_failed"]
    types = agg["by_type"]
    people = agg["contacts"]
    return {
        "ok": True, "account": me,
        "since": since, "until": until,
        # 不完整时**猜一个数比给 None 糟得多**：页面据此把「一共 N 条」说成「这一批」。
        "total": agg["total"] if exact else None,
        "totalExact": exact,
        "truncated": bool(capped),
        "truncatedTalkers": capped,
        "mine": agg["mine"], "theirs": agg["theirs"], "system": agg["system"],
        "sessions": agg["sessions"],
        "byType": {str(k): v for k, v in types[:_STATS_TOP_TYPES]},
        "byTypePartial": len(types) > _STATS_TOP_TYPES,
        "byDay": agg["by_day"],
        "byHour": agg["by_hour"], "byWeekday": agg["by_weekday"],
        "topContacts": [{"talker": t, "name": t, "count": c}
                        for t, c in people[:_STATS_TOP_CONTACTS]],
        "topContactsPartial": len(people) > _STATS_TOP_CONTACTS,
        # 被点名要拆分的那几家 → 它们各自的条数 / 分天 / 分时 / 分类型。
        # 页面用它在**不发第二次请求**的前提下把排除真的扣掉（见 `lib/live/analytics.js`）。
        "exclusions": {talker: agg["detail"][talker] for talker in wanted
                       if talker in agg["detail"]},
        "scanned": {key: scanned[key] for key in
                    ("tables_total", "tables_queried", "tables_failed", "rows")},
        "generatedAt": int(time.time()),
    }

# ---------------------------------------------------------------------------
# live_reports —— 年度报告页（Task 12）
#
# 一个工具、三种活（`action`）：
#
#   years   —— 「这台机器上有哪几年」+ 每一年的条数。**只扫时间列**（`create_time` 与
#              `local_type` 的个位），比 `live_stats` 便宜得多；页面进来先拿它画年份选择器。
#   annual  —— 某一年的一屏数字。年界是 `[ 那一年 01-01 00:00:00, 12-31 23:59:59 ]`
#              （上海），**闭区间**，由 `_year_range` 算——页面不自己拼秒数。
#   dual    —— 「我和某个人」这一年里的一屏对比。
#
# ## 年界为什么在这里算、而且必须按上海算
#
# 微信的 `create_time` 是 unix 秒，而「哪一年」是**墙上时间**的概念：`2024-12-31
# 23:59:59`（上海）那一条属于 2024，尽管它在 UTC 里已经是 2025-01-01 了。年界只要
# 按 UTC 或按进程时区算，跨年那天晚上的消息就会落错一年——这正是「差一天」的来源。
# 所以这里用 `_calendar_seconds`（与 `_shanghai_parts` 同一套 +8 / 历史夏令时规则）
# 算两端，页面拿到的 `since` / `until` 是**已经算好**的两个整数秒。
#
# ## 双人报告的「两个数字」
#
# `live_stats` 的归属是**会话**（「跟谁聊得最多」），单聊里我发的、对方发的都算在那个
# 会话头上——那是对的，但它回答不了「我和 TA 各说了多少」。所以这里单独数一份：
#   * `aCount` = 这个会话里**我发的**（`real_sender_id` 解出来的就是本人 wxid）；
#   * `bCount` = 这个会话里**对方发的**（系统消息两边都不算，与 `stats.js` 规则 4 同一条）；
#   * `commonWords` = 这一年里「我发的」与「对方发的」**都至少说过一次**的词，按两边合计
#     次数降序。只在我一个人的话里出现的词不算「共同」——那是「我说过」。
#
# 话题词只取**纯文字**消息的正文（`local_type == 1`）：图片 / 语音 / 系统提示里的
# 中文不是人说的话（`[图片]`、`撤回了一条消息`），数进去就成了噪音。
#
# ## 诚实性（与 `live_stats` 同一条）
#
# 某张会话表读不了、或这一家的行数撞了上限：`total` 是 `None`、`totalExact` 为假、
# 被截断的会话点名。**不猜一个数**，也不把「这一批」说成「这一年」。
# 消息正文解不开的那些条数单独记在 `textSkipped` 里——词云缺了哪几条要说得出来。
# ---------------------------------------------------------------------------

# 「一年」的护栏：一个会话表最多为年度报告读多少行。撞上了就进 `truncatedTalkers`。
# 与 `_STATS_PER_TALKER_CAP` 同一个量级（一个会话一整年的消息不会比整库还多），
# 但这里要读正文、还要做词频，所以单独一个数、可以单独调（`cap` 参数，测试用）。
_REPORT_PER_TALKER_CAP = 200000

# 排行只给前几名。页面一屏放得下 5 个「聊得最多的人」；`topContactsPartial` 说明还有。
_REPORT_TOP_CONTACTS = 10

# 话题词最多给几个（词云画不下更多；`wordsPartial` 说明还有）。
_REPORT_WORDS = 80

# 一个「词」最多几个字。中文没有空格，靠的是下面 `_segment()` 的切分；最长的词给到 6 字
# （「双十一」3 字、「生日快乐呀」5 字这类口语整块出现时才有话题性）。
_REPORT_MIN_WORD = 2
_REPORT_MAX_WORD = 6

# 参与词频的字符：汉字 + 字母 + 数字。标点、表情、空白都是分隔符。
_WORD_SPLIT = None      # 惰性编译（模块顶层保持零副作用，见文件头）

# 中文停用词：单独成词时没有话题性。表刻意短——只收**高频虚词与代词**，
# 多收会把真正的话题（「今天」「真的」这种日常高频词）也一起删掉。
_STOP_WORDS = frozenset("""
的 了 是 在 我 你 他 她 它 我们 你们 他们 这 那 这个 那个 这些 那些
和 与 及 或 就 都 也 还 又 再 才 但 但是 而且 所以 因为 如果 虽然
啊 吧 呢 吗 呀 哦 嗯 啦 哈 哈哈 呵呵 么 嘛 呗 咯 哎 唉
不 没 没有 不是 不用 不要 不能 不会 可以 可能 应该 需要 觉得 知道
什么 怎么 为什么 这样 那样 多少 几点 是不是 有没有 对吧 好吧 行吧
一个 一下 一点 一些 一样 一直 已经 还是 就是 真的 其实 然后 现在 时候
今天 明天 昨天 早上 晚上 中午 下午 上午
""".split())

# 侧车正文里的占位（`[图片]` / `[语音]` / `[动画表情]` …）与系统提示：不是人说的话。
_WORD_NOISE = frozenset(("图片", "语音", "视频", "动画表情", "表情", "文件",
                         "链接", "位置", "名片", "撤回", "消息", "通话", "红包", "转账",
                         "小程序", "系统消息"))


def _word_pattern():
    global _WORD_SPLIT
    if _WORD_SPLIT is None:
        import re
        _WORD_SPLIT = re.compile(r"[\u4e00-\u9fffA-Za-z0-9]+")
    return _WORD_SPLIT


def _runs(text):
    """一段正文 → 若干「连着写的字块」（标点、表情、空白切开）。"""
    if not text:
        return []
    return _word_pattern().findall(text)


def _word_entropy(bag):
    """一堆字符串的**左右邻字多样性**（香农熵）。用于判断一个子串是不是「一个词」。

    只看次数会选出「周末去爬山吧」这种整句：它在语料里出现 2 次就赢了。一个真正的词
    出现在**不同**的左右邻字之间（「周末去爬山」/「周末看电影」/「周末好吗」），
    所以左右邻字越杂，越像一个词；整句的左右邻是换行 / 句末，几乎不变。
    """
    if not bag:
        return 0.0
    import math
    total = float(len(bag))
    out = 0.0
    for n in bag.values():
        p = n / total
        out -= p * math.log(p)
    return out


def _candidates(runs):
    """从这一年的正文里**自己学**候选词 → `{子串: 分数}`（只留像词的）。

    判据两条，缺一不可（中文分词里最朴素、也最有效的两条）：
      1. **够频繁**：至少出现 2 次——说一次的十二字不叫话题；
      2. **边界足够自由**：左右邻字（**含句首 / 句尾**）加起来至少 3 种。
         只看次数会选出「周末去爬山吧」这种整句：它在语料里出现 2 次就赢了，可它的右邻
         几乎总是句末——真正的词会出现在**不同**的邻居之间（「周末去爬山」/「周末看电影」，
         句首的「周末」与句中的「周末」）。
    另外长词**吃掉**它中间的那些短子串：选了「生日快乐」，就不再留「生日」「日快」。
    """
    counts = {}
    left = {}
    right = {}
    for run in runs:
        n = len(run)
        for size in range(_REPORT_MIN_WORD, min(_REPORT_MAX_WORD, n) + 1):
            for start in range(0, n - size + 1):
                piece = run[start:start + size]
                if piece in _STOP_WORDS or piece in _WORD_NOISE:
                    continue
                counts[piece] = counts.get(piece, 0) + 1
                # 句首 / 句尾各记一个哨兵：它本身也是一种「邻字」。
                left.setdefault(piece, {})[run[start - 1] if start else "\n"] = 1
                right.setdefault(piece, {})[run[start + size] if start + size < n else "\n"] = 1
    scored = {}
    for piece, n in counts.items():
        if n < 2:
            continue
        lbag = left.get(piece) or {}
        rbag = right.get(piece) or {}
        if len(lbag) + len(rbag) < 3:
            continue
        scored[piece] = (n, _word_entropy(lbag) + _word_entropy(rbag))
    # 长词优先：长的留下就剔掉被它整段包住的短子串。
    kept = {}
    for piece in sorted(scored, key=lambda p: (-len(p), p)):
        if any(piece in longer and piece != longer for longer in kept):
            continue
        kept[piece] = scored[piece]
    return kept


def _segment(run, lexicon):
    """一个字块 → 若干词：**正向最长匹配**，认不出的字直接跳过。

    `lexicon` 是 `_candidates()` 里出现**不止一次**的那些子串。没进词表的字不成词——
    它们要么是只出现一次的杂字，要么是拼接的噪声。
    """
    out = []
    i = 0
    n = len(run)
    while i < n:
        hit = ""
        for size in range(min(_REPORT_MAX_WORD, n - i), _REPORT_MIN_WORD - 1, -1):
            piece = run[i:i + size]
            if piece in lexicon:
                hit = piece
                break
        if hit:
            out.append(hit)
            i += len(hit)
        else:
            i += 1
    return out


def _tokens(text, lexicon=None):
    """一段正文 → 参与话题统计的词（去标点、去停用词、去占位）。

    `lexicon` 为 `None`（单条消息单独看）时退化成「整块字都算」——只有整条消息就是一个
    两字以上的块时才给得出词。真正的用法是先把**一年的正文**过一遍 `_candidates()`
    得到词表，再逐条 `_tokens(text, lexicon)`。
    """
    out = []
    for run in _runs(text):
        if lexicon is None:
            pieces = [run] if len(run) >= _REPORT_MIN_WORD else []
        else:
            pieces = _segment(run, lexicon)
        for piece in pieces:
            if piece in _STOP_WORDS or piece in _WORD_NOISE:
                continue
            if len(piece) < _REPORT_MIN_WORD:
                continue
            out.append(piece.lower())
    return out


def _year_range(year):
    """某一年在**上海**的闭区间 `(since, until)`：01-01 00:00:00 → 12-31 23:59:59。"""
    return _calendar_seconds(year, 1, 1), _calendar_seconds(year, 12, 31) + _DAY_SECONDS - 1


def _year_arg(args):
    """`year` 参数：不传 = 今年（上海）。认不出 / 越界一律 `None`（由调用方回 bad_args）。"""
    raw = (args or {}).get("year")
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return _shanghai_parts(int(time.time()))[0]
    try:
        year = int(raw)
    except (TypeError, ValueError):
        return None
    # 微信 2011 年才开始有本机库；往上限留到 2100（谁也不会把 3000 年当报告看）。
    if year < 1970 or year > 2100:
        return None
    return year


def _report_text(content):
    """一条纯文字消息的正文 → 字符串；解不开（压缩 / 加密 / 缺列）就返回 `None`。

    侧车的正文是 `message_content`：老库是裸文本，新库可能是 zstd 压缩，群里还带
    `发送者:` 前缀。`wechat_core._render()` 就是这三件事的**唯一入口**，这里复用它
    ——解压规则在两处各写一遍，解错了会静默变成空串，词频就整块没了。
    `None` = 这一条读不懂（由调用方计入 `textSkipped`），`""` = 这一条确实没有正文。
    """
    try:
        return core._render(1, content)
    except Exception:
        return None


def _report_scan(since, until, cap, only_talker=""):
    """扫这一年（或这一个会话），一次算齐年度报告要的东西。

    返回 `(agg, scanned)`：
      `agg`     = `{total, mine, theirs, system, sessions, group, by_day, by_hour,
                    by_weekday, by_type, contacts, word_a, word_b, text_skipped, a, b}`
      `scanned` = `{tables_total, tables_queried, tables_failed, capped_talkers, rows}`

    `only_talker` 给了就**只扫那一张表**（双人报告）：别的会话与这个问题无关，
    扫它们只是白花时间，还会让 `total` 变成「整年的总数」而不是「我和 TA 的总数」。

    **两遍**：第一遍只把纯文字正文收进内存、学出这一年的词表（`_candidates`）；
    第二遍才数词。写进 SQL 的词表得先有语料，所以这里没法只扫一遍——而正文只在第一遍
    读，第二遍用的是手上那批字符串（不重读库）。
    """
    me = core.self_wxid()
    nm = core.names()
    by_tbl = {core.tbl_of(u): u for u in nm}
    scanned = {"tables_total": 0, "tables_queried": 0, "tables_failed": 0,
               "capped_talkers": [], "rows": 0}
    by_type, by_day = {}, {}
    by_hour, by_weekday = [0] * 24, [0] * 7
    contacts = {}
    talkers = set()
    seen = set()
    total = mine = theirs = system = 0
    text_skipped = 0
    a_count = b_count = 0
    group = False
    # 本批的纯文字正文：`[(是不是我发的, 正文)]`。第二遍拿它数词。
    texts = []

    conds, params = ["create_time >= ?", "create_time <= ?"], [since, until]
    where = " where " + " and ".join(conds)

    for path in core._cache["msg"]:
        tables = core._cache["tables"].get(path) or ()
        if only_talker:
            # 双人报告：只要那一张表。`tables_total` 也只算它，这样「完整」说的是这件事。
            tables = [t for t in tables if by_tbl.get(t) == only_talker]
        scanned["tables_total"] += len(tables)
        if not tables:
            continue
        try:
            conn = _stats_connect(path)
        except Exception:
            scanned["tables_failed"] += len(tables)
            continue
        senders = (core._cache.get("senders") or {}).get(path) or {}
        try:
            for tbl in tables:
                talker = by_tbl.get(tbl)
                try:
                    rows = conn.execute(_report_query(tbl, where), params + [cap]).fetchall()
                except Exception:
                    scanned["tables_failed"] += 1
                    continue
                scanned["tables_queried"] += 1
                if len(rows) >= cap:
                    scanned["capped_talkers"].append(talker)
                scanned["rows"] += len(rows)
                if talker:
                    talkers.add(talker)
                    if talker.endswith("@chatroom"):
                        group = True
                for ct, lt, sid, lid, content in rows:
                    ct = int(ct or 0)
                    lid = int(lid or 0)
                    key = "%s\u0000%d" % (talker, lid)
                    if key in seen:
                        continue
                    seen.add(key)
                    total += 1
                    ty = int(lt or 0) & 0xFFFFFFFF
                    by_type[ty] = by_type.get(ty, 0) + 1
                    sender = senders.get(sid, "") if sid is not None else ""
                    is_system = ty == _SYSTEM_TYPE
                    is_mine = bool(sender) and sender == me and not is_system
                    if is_system:
                        system += 1
                    elif is_mine:
                        mine += 1
                    else:
                        theirs += 1
                    if talker:
                        y, m, d, hour, weekday = _shanghai_parts(ct)
                        day = "%04d-%02d-%02d" % (y, m, d)
                        by_day[day] = by_day.get(day, 0) + 1
                        by_hour[hour] += 1
                        by_weekday[weekday] += 1
                        who = _contact_of(talker, sender, nm)
                        contacts[who] = contacts.get(who, 0) + 1
                    # 双人报告的两个数：我发的 / 对方发的（系统消息两边都不算）。
                    if not is_system:
                        if is_mine:
                            a_count += 1
                        else:
                            b_count += 1
                    # 话题词只取纯文字的正文，系统消息不算「谁说的」。
                    if ty == 1:
                        text = _report_text(content)
                        if text is None:
                            text_skipped += 1
                        elif text and not is_system:
                            texts.append((is_mine, text))
        finally:
            conn.close()

    # 第二遍：学词表（在这一年的语料里「够频繁、边界够杂」的 2–6 字块），再逐条切词、
    # 按谁说的分开数。
    lexicon = _candidates([run for _mine, text in texts for run in _runs(text)])
    word_a, word_b = {}, {}
    for is_mine, text in texts:
        bucket = word_a if is_mine else word_b
        for word in _tokens(text, lexicon):
            bucket[word] = bucket.get(word, 0) + 1

    return {
        "total": total, "mine": mine, "theirs": theirs, "system": system,
        "sessions": len(talkers), "group": group,
        "by_type": dict(sorted(by_type.items())),
        "by_day": dict(sorted(by_day.items())),
        "by_hour": by_hour, "by_weekday": by_weekday,
        "contacts": sorted(contacts.items(), key=lambda kv: (-kv[1], kv[0])),
        "word_a": word_a, "word_b": word_b,
        "text_skipped": text_skipped,
        "a": a_count, "b": b_count,
    }, scanned


def _report_query(tbl, where):
    """一个会话表的取数 SQL：年度报告要读正文（词频），所以比 `_stats_query` 多一列。"""
    return ("select create_time, local_type, real_sender_id, local_id, message_content"
            " from [%s]%s order by create_time desc, local_id desc limit ?" % (tbl, where))


def _words_of(pairs):
    """`(词, (我, 对方))` 已排好序 → `[{word, mine, theirs, total}]`。"""
    return [{"word": w, "mine": m, "theirs": t, "total": m + t} for w, (m, t) in pairs]


def _top_words(agg, limit=_REPORT_WORDS):
    """整年的「热门话题」：两个人的词合计。"""
    merged = dict(agg["word_b"])
    for word, count in agg["word_a"].items():
        merged[word] = merged.get(word, 0) + count
    ranked = sorted(merged.items(), key=lambda kv: (-kv[1], kv[0]))
    out = [{"word": w, "mine": agg["word_a"].get(w, 0),
            "theirs": agg["word_b"].get(w, 0), "total": c} for w, c in ranked[:limit]]
    return out, len(ranked) > limit


def _common_words(agg, limit=_REPORT_WORDS):
    """双人报告的「你们都说过的话」：两边**都至少一次**的词，按合计降序。"""
    both = [(w, (agg["word_a"][w], agg["word_b"][w]))
            for w in agg["word_a"] if w in agg["word_b"]]
    ranked = sorted(both, key=lambda kv: (-(kv[1][0] + kv[1][1]), kv[0]))
    return _words_of(ranked[:limit]), len(ranked) > limit


def _streak(days):
    """`["2024-12-30", "2024-12-31", "2025-01-01"]` → 最长连续天数与它的首尾。

    与 Host 侧 `lib/live/reports.js` 的 `longestStreak()` **同一个口径**：按日历日相邻算，
    跨月、跨年都算连续（12-31 的第二天就是 01-01）。由它单独给出来，是因为不是每个
    调用方都能在页面上跑 JS（侧车自己的测试也要能验）。
    """
    from datetime import date
    best, best_from, best_to = 0, "", ""
    run, run_from = 0, None
    previous = None
    for day in sorted(set(days)):
        try:
            y, m, d = (int(p) for p in day.split("-"))
            current = date(y, m, d)
        except (ValueError, TypeError):
            continue
        if previous is not None and (current - previous).days == 1:
            run += 1
        else:
            run, run_from = 1, day
        if run > best:
            best, best_from, best_to = run, run_from, day
        previous = current
    return best, best_from, best_to


def _report_years():
    """库里每一年有多少条 → `[{"year", "count"}, …]`（升序）。

    只读 `create_time`：`select min/max` 再 `group by` 年份都在 SQL 里，但年份要按
    **上海**算，SQLite 的 `strftime(..., 'unixepoch', '+8 hours')` 又不认历史夏令时。
    所以这里只取 `create_time` 一列，用同一个 `_shanghai_parts` 分年——与 `live_stats`
    分天是同一条路径，两处不会给出不同的「这一年」。
    """
    counts = {}
    scanned = {"tables_total": 0, "tables_queried": 0, "tables_failed": 0}
    by_tbl = {core.tbl_of(u): u for u in core.names()}
    for path in core._cache["msg"]:
        tables = core._cache["tables"].get(path) or ()
        scanned["tables_total"] += len(tables)
        if not tables:
            continue
        try:
            conn = _stats_connect(path)
        except Exception:
            scanned["tables_failed"] += len(tables)
            continue
        try:
            for tbl in tables:
                if by_tbl.get(tbl) is None:
                    scanned["tables_failed"] += 1
                    continue
                try:
                    rows = conn.execute(
                        "select create_time from [%s]" % tbl).fetchall()
                except Exception:
                    scanned["tables_failed"] += 1
                    continue
                scanned["tables_queried"] += 1
                for (ct,) in rows:
                    year = _shanghai_parts(int(ct or 0))[0]
                    counts[year] = counts.get(year, 0) + 1
        finally:
            conn.close()
    return [{"year": y, "count": counts[y]} for y in sorted(counts)], scanned


def tool_reports(args):
    """年度报告页的三种活。

    参数：
      `action`  `years`（缺省）/ `annual` / `dual`
      `year`    哪一年（缺省 = 今年，上海）；`annual` / `dual` 用它算闭区间的年界
      `talker`  只给 `dual`：和谁比（会话 id）。群也行——那时「对方」是群里除我以外的所有人
      `cap`     每个会话最多读多少行（护栏，缺省 `_REPORT_PER_TALKER_CAP`）

    返回：
      `years`  → `{ok, account, years: [{year, count}], scanned, generatedAt}`
      `annual` → `{ok, account, year, since, until, total, totalExact, truncated,
                  truncatedTalkers, mine, theirs, system, sessions, byType, byDay,
                  byHour, byWeekday, topContacts, topContactsPartial, topWords,
                  wordsPartial, longestStreak: {days, from, to}, textSkipped, scanned}`
      `dual`   → `{ok, account, year, since, until, talker, name, isGroup, aCount,
                  bCount, total, totalExact, truncated, truncatedTalkers, byDay,
                  byHour, commonWords, wordsPartial, longestStreak, textSkipped, scanned}`

    「总和为 0 的一年」照样返回 `ok: True`：那不是失败，页面要说「这一年没有消息」。
    失败只给真正的失败（环境 / 库 / 参数），并且**绝不**用一份空结果顶上。
    """
    args = args or {}
    action = str(args.get("action") or "years").strip().lower()
    if action not in ("years", "annual", "dual"):
        return live_fail("bad_args",
                         "action 只能是 years / annual / dual，传的是「%s」" % (args.get("action"),),
                         "页面按这三种用法调用它；别传别的。")
    cap = _int_arg(args, "cap", _REPORT_PER_TALKER_CAP)
    if cap is None:
        return live_fail("bad_args", "cap 必须是整数", "cap 是每个会话最多读多少行；不传用缺省。")
    if cap <= 0:
        cap = _REPORT_PER_TALKER_CAP

    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    except Exception as e:      # 找库本身出错（权限 / 盘不见了）也是环境问题
        return live_fail("env_not_ready", "%s: %s" % (type(e).__name__, e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()

    if action == "years":
        try:
            years, scanned = _report_years()
        except Exception as e:
            return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                             "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")
        return {"ok": True, "account": me, "years": years,
                "scanned": scanned, "generatedAt": int(time.time())}

    year = _year_arg(args)
    if year is None:
        return live_fail("bad_args", "year 认不出：%r" % (args.get("year"),),
                         "year 传四位年份（如 2025）；不传 = 今年。")
    since, until = _year_range(year)

    only = ""
    if action == "dual":
        only = str(args.get("talker") or "").strip()
        if not only:
            return live_fail("bad_args", "dual 需要 talker（和谁比）",
                             "从会话列表里选一个人，把它的 talker 传过来。")

    try:
        agg, scanned = _report_scan(since, until, cap, only)
    except Exception as e:
        return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")

    capped = sorted(t for t in scanned["capped_talkers"] if t)
    exact = not capped and not scanned["tables_failed"]
    days = list(agg["by_day"])
    streak_days, streak_from, streak_to = _streak(days)
    # 双人报告的总数是**我和 TA 两个人的**，系统消息不算（与 `aCount + bCount` 同口径）。
    # 年度报告的 `total` 是这一年所有会话的总数，系统消息也算在里面（那是「这一年聊了多少」）。
    total = (agg["a"] + agg["b"]) if action == "dual" else agg["total"]
    base = {
        "ok": True, "account": me, "year": year,
        # 页面把这两个整数原样拿去显示 / 复算，不再自己拼秒数（见文件头的「年界」）。
        "since": since, "until": until,
        "total": total if exact else None,
        "totalExact": exact,
        "truncated": bool(capped),
        "truncatedTalkers": capped,
        "scanned": {"tables_total": scanned["tables_total"],
                    "tables_queried": scanned["tables_queried"],
                    "tables_failed": scanned["tables_failed"],
                    "rows": scanned["rows"]},
        "generatedAt": int(time.time()),
    }

    if action == "annual":
        words, words_partial = _top_words(agg)
        people = agg["contacts"]
        return dict(base,
                    mine=agg["mine"], theirs=agg["theirs"], system=agg["system"],
                    sessions=agg["sessions"],
                    byType={str(k): v for k, v in agg["by_type"].items()},
                    byDay=agg["by_day"],
                    byHour=agg["by_hour"], byWeekday=agg["by_weekday"],
                    topContacts=[{"talker": t, "name": t, "count": c}
                                 for t, c in people[:_REPORT_TOP_CONTACTS]],
                    topContactsPartial=len(people) > _REPORT_TOP_CONTACTS,
                    topWords=words, wordsPartial=words_partial,
                    longestStreak={"days": streak_days, "from": streak_from, "to": streak_to},
                    textSkipped=agg["text_skipped"])

    common, words_partial = _common_words(agg)
    names = core.names()
    return dict(base,
                talker=only, name=names.get(only, only), isGroup=agg["group"],
                aCount=agg["a"], bCount=agg["b"],
                byDay=agg["by_day"], byHour=agg["by_hour"],
                commonWords=common, wordsPartial=words_partial,
                longestStreak={"days": streak_days, "from": streak_from, "to": streak_to},
                textSkipped=agg["text_skipped"])


# ---------------------------------------------------------------------------
# live_footprint —— 我的足迹页（Task 13）
#
# 一句话：**这段时间里「我」发了什么、发在哪、在群里被谁 @ 了**。
#
# 它只回答一件事，但这件事必须从**一遍扫描**里数出来：
#   * `total`       我发的条数（页面那句「这段时间你一共发了 N 条」）；
#   * `byDay`       每天我发了多少（页面画一条小柱：哪天最活跃）；
#   * `byTalker`    我在哪些会话里发过、各多少（「都在哪说」）；
#   * `mentions`    我发的群消息里带 `@某人` 的条数（页面按天列出来，让人一眼看到「这一周我点了几次人」）；
#   * `atAll`       其中 @ 全员的有几条（那不是「点人」，单独说）。
#
# ## 为什么「我发的」只能在侧车判定
#
# `real_sender_id` 指向那张分片的 `Name2Id.rowid`（`_sender_map`）。解出来的 user_name 等于
# `self_wxid()` 才算我发的——这与 `live_stats` 的 `mine` 是**同一个判据**，两页的数字才可能对得上。
# 系统消息（10000）不进：它们没有 sender，任何时候都不是「我发的」。
#
# ## 正文只读**我自己的**那几条
#
# 要判「@ 了谁」「是不是 @ 全员」就得读正文，而读正文要解压（`core._render`）比只数条数贵。
# 所以正文**只在我发的那几行上读**：整库扫一遍、但只为「我发的」这一段掏正文——足迹页要的
# 正好就是它，别人的正文一句都不需要。读不懂的（`_render` 抛）单独记在 `textSkipped` 里，
# 不猜、也不让它把一条消息从计数里抹掉（计数不看正文）。
#
# ## @ 的判据与 Host 侧逐条对齐
#
# `lib/live/footprint.js` 的 `splitMentions()` 决定页面上怎么高亮；这里决定「这一条算不算 @」。
# 两边必须给同一个答案，否则会出现「按天列表说这条 @ 了人、正文里却一个黄块都没有」。
# 口径（都来自真实的误判）：
#   * `@` 后面紧跟名字（汉字 / 字母 / 数字 / `_` / `-`），且以**汉字或字母**开头；
#   * `@` **紧贴**在字母数字后面的是邮箱（`a@b.com`），不是 @ 人（汉字不算：`你好@我` 是真 @）；
#   * `@全体成员` / `@所有人` 是叫全员，归 `atAll`，不算「点人」。
#
# ## 诚实性（与其它页面同一条）
#
# 某张表读不了 / 某会话撞了上限：`total` 是 `None`、`totalExact` 为假、被截断的会话点名。
# **不猜一个数**，也不把「这一批」说成「这段时间」。
# ---------------------------------------------------------------------------

# 每个会话表最多读多少行（护栏）。与 `_STATS_PER_TALKER_CAP` 同一个量级：足迹页的语料是
# 「一个人在一段时间里说的话」，撞到它说明这台机器的库形态异常，那时如实报「没扫全」。
_FOOTPRINT_PER_TALKER_CAP = 200000

# 「都在哪说」最多给几家（页面一屏；`talkersPartial` 说明还有）。
_FOOTPRINT_TOP_TALKERS = 30

# 「叫全员」的那两种写法。与 Host 侧 `lib/live/footprint.js` 的 `MENTION_ALL` 同一个表：
# 判据是「`@` 后那段名字以它**开头**」，不是整串相等（`@全体成员们` / `@所有人吗` 也叫全员）。
_MENTION_ALL_WORDS = ("全体成员", "所有人")
# 同一个表的正则形态（名字 run 见 `_FOOTPRINT_MENTION`）。**贪心吃到名字结束**是有意的：
# `@所有人@全体成员` 的第一段名字是「所有人」，切在四个字上会把 `@全体成员` 再数一遍。
_MENTION_ALL_ALT = "|".join(_MENTION_ALL_WORDS) + r"[A-Za-z0-9_\-\u4e00-\u9fff]*"


def _footprint_patterns():
    """`(@名字)` 与 `(@全员)` 两个正则。惰性编译（模块顶层保持零副作用，见文件头）。

    ⚠️ 两个正则必须**一起用**（`_footprint_match` 里先看 `@全员`，再看 `@名字`）：
    `@全体成员` 的「名字」本身也是一段名字，只看 `@名字` 就会把它算成「点人」。
    """
    global _FOOTPRINT_MENTION, _FOOTPRINT_ALL
    if _FOOTPRINT_MENTION is None:
        import re
        # 名字以汉字或字母开头：`@100 元` 是价签不是人。
        _FOOTPRINT_MENTION = re.compile(r"@[A-Za-z\u4e00-\u9fff][A-Za-z0-9_\-\u4e00-\u9fff]*")
        _FOOTPRINT_ALL = re.compile(r"@(?:" + _MENTION_ALL_ALT + r")")
    return _FOOTPRINT_MENTION, _FOOTPRINT_ALL


_FOOTPRINT_MENTION = None
_FOOTPRINT_ALL = None

# `@` 紧贴在这个字符后面就是邮箱（`a@b.com`、`wxid_abc@chatroom`）。汉字**不在**里面：
# 「你好@我」是微信里最常见的群内回话写法，把它判成邮箱，整页的 @ 就一个都不亮了。
_FOOTPRINT_EMAIL_BEFORE = None

# 群里正文的发送人前缀。**只剥 id 形态**——与 Host 侧 `stripSenderPrefix` 同一份判据
# （`lib/live/footprint.js` 的 `ID_PREFIX_SOURCE`，那边有一组用例逐字比对这一个串）：
#   `wxid_abc:\n你好` / `wxid_abc:\r\n你好` / `wxid_abc: 你好`
# 显示名（`张三:\n你好`）**不剥**：侧车这一侧没有「谁是谁」的清单（`core.names()` 管的是
# 会话名，不是发言人），贪心剥会把「`note: buy milk`」这种原文吃掉。判不出来就原样留着。
# 分隔认 `\n`、`\r\n` 与「冒号后接空白」三种（与 Host 侧 `[ \t]*\r?\n` / `[ \t]+` 同一条）。
_SENDER_PREFIX = None

# 侧车这一侧能认的前缀：id 形态（与 `ID_PREFIX_SOURCE` 逐字相同）。
_SENDER_ID_RE = r"wxid_[A-Za-z0-9_-]+|[A-Za-z0-9_-]+@chatroom"


def _sender_prefix_re():
    global _SENDER_PREFIX
    if _SENDER_PREFIX is None:
        import re
        _SENDER_PREFIX = re.compile(
            r"\A(?P<sender>(?:" + _SENDER_ID_RE + r"))(?P<body>:(?:[ \t]*\r?\n|[ \t]+))")
    return _SENDER_PREFIX


def _footprint_email_before():
    global _FOOTPRINT_EMAIL_BEFORE
    if _FOOTPRINT_EMAIL_BEFORE is None:
        import re
        _FOOTPRINT_EMAIL_BEFORE = re.compile(r"[A-Za-z0-9]")
    return _FOOTPRINT_EMAIL_BEFORE


def _footprint_match(text):
    """一条正文 → `(page 上高亮的 @ 个数, 是否 @ 全员)`（与 `splitMentions` 同口径）。

    `@全员` 的命中**不**计入个数：页面上它是单独一句「这条 @ 了全体成员」，不是黄块。

    ⚠️ 群里正文是 `wxid_b:\\n@我 一下`（发送人前缀 + 换行）。`@` 紧贴的前一个字符是
    `\\n`，而邮箱判据（字母数字）对 `\\n` **不成立**，于是「前缀 + 换行 + @」会被当成真 @。
    前缀那一行必须先剥掉（与页面 `normalizeContent` 的 `stripSenderPrefix` 同一条）。
    """
    if not text or "@" not in text:
        return 0, False
    body = _sender_prefix_re().sub("", text, count=1) if text[:1] else text
    mention_re, all_re = _footprint_patterns()
    email = _footprint_email_before()

    def _is_own_prefix(m):
        """`m` 是不是落在本次正文**自己的发送人前缀**的「发送人」那一段里。

        前缀在 `message_content` 里是「`<发送人 id>:` + 分隔」，`sender` 组只占冒号前那几位。

        为什么**不能**先把 `前缀 + 分隔` 整段切掉再数：群里最常见的一种前缀本身就是个 @
        （`@我很快:\\n@小王 看下`——网名以 @ 开头），而显示名不在 id 形态里、本来就不该剥。
        整段切掉之后第二个 @ 顶到了第 0 位，「@ 前面紧贴字母数字就是邮箱」那条判据无从判断，
        那个真 @ 反而丢了；所以前缀留在原地，由这一条只认「冒号之前」那几位。
        """
        m_prefix = _sender_prefix_re().match(m.string)
        if not m_prefix:
            return False
        return m.start() < m_prefix.end("sender")

    at_all = False
    for m in all_re.finditer(body):
        if _is_own_prefix(m):
            continue                       # 发送人前缀里带的 @全员：不是正文
        # `match.group(0)` 已经是「`@` + 整段名字」：前缀判定与 Host 侧 `isMentionAllName` 同一条。
        before = body[m.start() - 1] if m.start() > 0 else ""
        if not before or not email.match(before):
            at_all = True
            break
    count = 0
    for m in mention_re.finditer(body):
        if _is_own_prefix(m):
            continue                       # 发送人前缀里带的 @：不剥它会多数一次
        before = body[m.start() - 1] if m.start() > 0 else ""
        if before and email.match(before):
            continue                       # 邮箱：`a@b.com` 的 `@b`
        if any(m.group(0).startswith("@" + word) for word in _MENTION_ALL_WORDS):
            continue                       # 叫全员：归 atAll（前缀判定，与 `isMentionAll` 同一条）
        count += 1
    return count, at_all


def _footprint_query(tbl, where):
    """一个会话表的取数 SQL：要判「我发的」+ 判 @，所以带发送人与正文两列。

    ⚠️ 列序与 `_report_query` 一致（`ct, lt, sid, lid, content`），必须与下面循环的解包逐位对上。
    第一版把 `message_content` 写在 `local_id` 前面，于是每一条的 `local_id` 都拿到了正文，
    `int(lid)` 当场 `ValueError`——整个工具回 `db_error`，足迹页一条也画不出来
    （`vyra_live_footprint_test.py` 用真 sqlite 钉住了这一条，它在那之前是绿的假象）。
    """
    return ("select create_time, local_type, real_sender_id, local_id, message_content"
            " from [%s]%s order by create_time desc, local_id desc limit ?" % (tbl, where))


def _footprint_scan(since, until, cap):
    """扫**全部分片的所有会话表**，只记「我发的」那几条 → `(agg, scanned)`。

    `agg` = `{total, by_day: {日: 条数}, by_talker: {talker: 条数}, by_talker_name: {talker: 名},
              by_hour: [24], mentions: {日: 个数}, at_all: {日: 条数}, text_skipped: 条数}`
    `scanned` = `{tables_total, tables_queried, tables_failed, capped_talkers, rows, error}`

    截断按**会话**记账（与 `live_stats` 同一条）：某张表恰好读到 `cap` 行，就分不清「正好这么多」
    与「还有更早的」，一律算撞上限——宁可多报一次「不全」。

    **读不了**（分片打不开 / 整张表查询失败）不是「那一批」，是「不知道」：把原因放进
    `scanned["error"]` 交给调用方，让它回 `db_error`。这一条是被真实数据打出来的——
    第一版把四列的取数结果按五列解包，每条都 `ValueError`，而外面 `except Exception: continue`
    把它压成了「这次只数了每个会话最近的一段」：用户看到的是**空足迹**加一句错话。
    """
    me = core.self_wxid()
    nm = core.names()
    by_tbl = {core.tbl_of(u): u for u in nm}
    scanned = {"tables_total": 0, "tables_queried": 0, "tables_failed": 0,
               "capped_talkers": [], "rows": 0, "error": ""}
    by_day, by_talker, by_talker_name = {}, {}, {}
    mentions_day, atall_day = {}, {}
    by_hour = [0] * 24
    seen = set()
    total = 0
    text_skipped = 0

    conds, params = [], []
    if since:
        conds.append("create_time >= ?")
        params.append(since)
    if until:
        conds.append("create_time <= ?")
        params.append(until)
    where = (" where " + " and ".join(conds)) if conds else ""

    for path in core._cache["msg"]:
        tables = core._cache["tables"].get(path) or ()
        scanned["tables_total"] += len(tables)
        if not tables:
            continue
        try:
            conn = _stats_connect(path)
        except Exception as e:
            scanned["tables_failed"] += len(tables)
            scanned["error"] = "打开分片失败：%s: %s" % (type(e).__name__, e)
            continue
        senders = (core._cache.get("senders") or {}).get(path) or {}
        try:
            for tbl in tables:
                talker = by_tbl.get(tbl)
                if not talker:
                    # 反解不出会话名（不在通讯录里的历史会话）：它的消息不进来，但要说「没扫全」。
                    scanned["tables_failed"] += 1
                    continue
                try:
                    rows = conn.execute(_footprint_query(tbl, where),
                                        params + [cap]).fetchall()
                except Exception as e:
                    scanned["tables_failed"] += 1
                    scanned["error"] = "读 %s 失败：%s: %s" % (tbl, type(e).__name__, e)
                    continue
                scanned["tables_queried"] += 1
                if len(rows) >= cap:
                    scanned["capped_talkers"].append(talker)
                scanned["rows"] += len(rows)
                for ct, lt, sid, lid, content in rows:
                    ct = int(ct or 0)
                    lid = int(lid or 0)
                    # 唯一键是（会话 talker, localId）：每个会话各自从 1 编 `local_id`，
                    # 两个会话撞号是常态（与 `stats.js` 规则 1 同一条）。
                    sender = senders.get(sid, "") if sid is not None else ""
                    ty = int(lt or 0) & 0xFFFFFFFF
                    if ty == _SYSTEM_TYPE or not sender or sender != me:
                        continue          # 只看我发的；系统消息任何时候都不是「我发的」
                    # 「都在哪说」按**会话**归账（真库里一张表就是一个会话）。不能拿 `sender` 当键：
                    # 走到这一行时 `sender` 恒等于 `me`（上面刚过滤过），所有私聊会并成「我」。
                    where_key = talker  # 一张表就是一个会话：私聊的表名已经是对收信人取的 md5
                    where_name = nm.get(where_key, where_key)
                    key = "%s\u0000%s\u0000%d" % (where_key, path, lid)
                    if key in seen:
                        continue
                    seen.add(key)
                    total += 1
                    y, m, d, hour, _weekday = _shanghai_parts(ct)
                    day = "%04d-%02d-%02d" % (y, m, d)
                    days0 = day
                    by_day[day] = by_day.get(day, 0) + 1
                    by_hour[hour] += 1
                    by_talker[where_key] = by_talker.get(where_key, 0) + 1
                    by_talker_name.setdefault(where_key, where_name)
                    try:
                        # 正文列在**旧库**里是 TEXT、新库是 BLOB：`core._render` 的 `decode()`
                        # 对非 bytes 走 `str(b).encode()`，于是 `wxid_me` 会被当成编码名——
                        # 一条 TEXT 正文就让整条消息从 @ 统计里消失。先规整成 bytes。
                        text = core._render(ty, content.encode("utf-8")
                                            if isinstance(content, str) else content)
                    except Exception:
                        # 解不开就**只**少一次 @ 判定：计数已经算上了，这条不会凭空消失。
                        text_skipped += 1
                        continue
                    count, at_all = _footprint_match(text)
                    if count:
                        mentions_day[days0] = mentions_day.get(days0, 0) + count
                    if at_all:
                        atall_day[days0] = atall_day.get(days0, 0) + 1
        finally:
            conn.close()

    return {
        "total": total,
        "by_day": dict(sorted(by_day.items())),
        "by_talker": sorted(by_talker.items(), key=lambda kv: (-kv[1], kv[0])),
        "by_talker_name": by_talker_name,
        "by_hour": by_hour,
        "mentions": dict(sorted(mentions_day.items())),
        "at_all": dict(sorted(atall_day.items())),
        "text_skipped": text_skipped,
    }, scanned


def tool_footprint(args):
    """我的足迹：**一次扫描**给出我在这段时间里发了多少、发在哪、被谁 @ 了。

    参数（都可省）：`since` / `until`（Unix 秒，**闭区间**；页面用 `lib/live/time-range.js`
    算）、`cap`（每个会话最多读多少行，缺省 `_FOOTPRINT_PER_TALKER_CAP`——测试用它把
    「撞上限」这条路走通）。

    返回：`{ok, account, since, until, total, totalExact, truncated, truncatedTalkers,
    scanned, generatedAt}`，外加：`byDay`（我只在哪几天说了话）、`byHour`（24 桶）、
    `byTalker`（`[{talker, name, count}]`，条数降序）、`talkersPartial`、`mentions`
    （每天我被 @ 的个数）、`atAll`（每天 @ 全员几条）、`textSkipped`（正文读不懂的条数）。

    **不完整时 `total` 是 `None`**：页面据此说「这一批」，绝不把手上这份说成「这段时间」。
    「一条都没发」照样返回 `ok: True`：那不是失败。
    """
    args = args or {}
    since = _int_arg(args, "since", 0)
    until = _int_arg(args, "until", 0)
    cap = _int_arg(args, "cap", _FOOTPRINT_PER_TALKER_CAP)
    # 逐个判而不是 `None in (...)`：`since=0` 是**合法输入**（不限），这一行要一眼就能看出
    # 「只挡 None、不挡 0」——被误判成参数错误时，页面进来就报 bad_args。
    if since is None or until is None or cap is None:
        return live_fail("bad_args", "since / until / cap 必须是整数",
                         "since 与 until 是 Unix 秒（闭区间）；cap 是每个会话最多读多少行。")
    if since < 0 or until < 0:
        return live_fail("bad_args", "since / until 不能是负数", "这两项是 Unix 秒；不传就是不限。")
    if cap <= 0:
        cap = _FOOTPRINT_PER_TALKER_CAP
    if since and until and since > until:
        return live_fail("bad_args", "since（%d）晚于 until（%d）" % (since, until),
                         "开始时间要早于或等于结束时间；页面用的是闭区间。")

    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    except Exception as e:      # 找库本身出错（权限 / 盘不见了）也是环境问题
        return live_fail("env_not_ready", "%s: %s" % (type(e).__name__, e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()

    try:
        agg, scanned = _footprint_scan(since, until, cap)
    except Exception as e:
        return live_fail("db_error", "扫描消息库失败：%s: %s" % (type(e).__name__, e),
                         "确认微信正在运行；若一直失败，重启微信后再试。", "live:db")

    capped = sorted(t for t in scanned["capped_talkers"] if t)
    exact = not capped and not scanned["tables_failed"]
    names = core.names()
    talkers = agg["by_talker"]
    return {
        "ok": True, "account": me,
        "since": since, "until": until,
        # 不完整时**猜一个数比给 None 糟得多**：页面据此把「一共 N 条」说成「这一批」。
        "total": agg["total"] if exact else None,
        "totalExact": exact,
        "truncated": bool(capped),
        "truncatedTalkers": capped,
        "byDay": agg["by_day"],
        "byHour": agg["by_hour"],
        "byTalker": [{"talker": t, "name": names.get(t, t), "count": c}
                     for t, c in talkers[:_FOOTPRINT_TOP_TALKERS]],
        "talkersPartial": len(talkers) > _FOOTPRINT_TOP_TALKERS,
        "mentions": agg["mentions"],
        "atAll": agg["at_all"],
        "textSkipped": agg["text_skipped"],
        "scanned": {key: scanned[key] for key in
                    ("tables_total", "tables_queried", "tables_failed", "rows")},
        "generatedAt": int(time.time()),
    }


# ---------------------------------------------------------------------------
# DISPATCH
# ---------------------------------------------------------------------------

DISPATCH = {
    "live_contacts": tool_contacts,
    "live_media_index": tool_media_index,
    # 朋友圈（Task 10）：实现在 `vyra_sns.py`（移植自 WeFlow `engine/sns.py`），这里只挂入口。
    "live_sns_timeline": _sns_lazy("tool_sns_timeline"),
    "live_sns_usernames": _sns_lazy("tool_sns_usernames"),
    # 聊天分析（Task 11）：**一次扫表**给出总数 / 每日曲线 / 类型占比 / 联系人排行。
    "live_stats": tool_stats,
    # 年度报告（Task 12）：可用年份 / 某一年的一屏数字 / 双人对比。
    "live_reports": tool_reports,
    # 我的足迹（Task 13）：一次扫描给出我发的那些消息 + 被 @ 的个数。
    "live_footprint": tool_footprint,
    # 以下由后续任务填充；在那之前如实返回 not_ready，而不是空成功。
    "live_sns_annual": _not_ready("live_sns_annual"),
}
