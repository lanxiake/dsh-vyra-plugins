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


def _stats_scan(since, until, per_talker_cap, per_talker_detail=(), only_talker="",
                all_talkers_detail=False):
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

    `only_talker`：**只扫这一个会话**（2026-12-02 新增，给「群聊分析」用）。
    给了它就跳过其它所有会话表——这是「只看这个群」与「全库统计」的区别。
    空串 = 扫全部（原来的行为，一字不变）。
    """
    me = core.self_wxid()
    nm = core.names()
    by_tbl = {core.tbl_of(u): u for u in nm}
    only_tbl = core.tbl_of(only_talker) if only_talker else ""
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
                # `only_talker` 给了就**只扫那一个会话**（「群聊分析」只看一个群）。
                # 放在 `talker` 反解之前：连反解都不必做，直接跳过。
                if only_tbl and tbl != only_tbl:
                    continue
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
                if talker in wanted or all_talkers_detail:
                    # `all_talkers_detail`（2026-12-02 新增）：**每个会话都记账**。
                    # 给导出页的表格用——它要给每一行显示「表情包/语音/图片/视频/文件」
                    # 各多少条，那需要按会话分类型的计数。
                    #
                    # 只记 `byType` 是不够的：下面的循环里还会写 `byDay`/`byHour`/
                    # `byWeekday`。全库几百个会话各开一本 24+7 的数组，内存大约
                    # 几百 KB——可以接受，但**只在调用方明确要时才开**。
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

    # `only`：「只看这一个会话」（2026-12-02 新增，给「群聊分析」用）。
    # 与 `exclude` 相反：`exclude` 是"全库减掉几家"，`only` 是"只要这一家"。
    # 只认一个字符串；给了它就不该同时给 exclude（语义互斥，但也不报错——
    # exclude 在 only 之下自然失去意义，因为那些表根本没被扫）。
    only_want = args.get("only")
    only = only_want.strip() if isinstance(only_want, str) and only_want.strip() else ""

    # `allTalkers`：给导出页的表格用——它要给**每一行**显示分类型计数
    # （表情包 / 语音 / 图片 / 视频 / 文件 各多少条）。
    # 只在调用方明确要时才为每个会话开册，默认关闭（几百个会话各开一本会多占几百 KB）。
    all_talkers = args.get("allTalkers") is True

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
        agg, scanned = _stats_scan(since, until, cap, wanted, only, all_talkers)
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
        # 给了 `only` 就是**单会话口径**（「群聊分析」只看一个群）。
        # 页面据此在标题上说"只看这个群"，而不是把这几百条当成全库。
        "only": only,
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
        # `allTalkers: true` 时给**每个会话**的分类型计数，形状：
        #   { talker: { count, mine, theirs, system, byType: {类型码: 条数} } }
        #
        # 导出页的表格用它填「表情包 / 语音 / 图片 / 视频 / 文件」那几列。
        # 没要就是空字典（默认关闭，见 `_stats_scan` 的注释）。
        "talkerTypes": {
            talker: {
                "count": book["count"],
                "mine": book["mine"],
                "theirs": book["theirs"],
                "system": book["system"],
                "byType": book["byType"],
            }
            for talker, book in agg["detail"].items()
        } if all_talkers else {},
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
#   * `commonWords` = 这一年里「我发的」与「对方发的」**都至少原样说过一次**的整句，按两边合计
#     次数降序。只在我一个人的话里出现的整句不是「共同」——那是「我说过」。
#     （字段名留着 `commonWords`，内容已不是词，见下面「反复出现的整句」。）
#
# 「反复出现的整句」只取**纯文字**消息的正文（`local_type == 1`）：图片 / 语音 / 系统提示里的
# 中文不是人说的话（`[图片]`、`撤回了一条消息`），数进去就成了噪音。它数的是**整句**，
# 不是词频：判据与理由见下面「反复出现的整句」那一节（这是两次分词尝试失败之后用户定的做法）。
#
# ## 诚实性（与 `live_stats` 同一条）
#
# 某张会话表读不了、或这一家的行数撞了上限：`total` 是 `None`、`totalExact` 为假、
# 被截断的会话点名。**不猜一个数**，也不把「这一批」说成「这一年」。
# 消息正文解不开的那些条数单独记在 `textSkipped` 里——云里缺了哪几条要说得出来。
# ---------------------------------------------------------------------------

# 「一年」的护栏：一个会话表最多为年度报告读多少行。撞上了就进 `truncatedTalkers`。
# 与 `_STATS_PER_TALKER_CAP` 同一个量级（一个会话一整年的消息不会比整库还多），
# 但这里要读正文、还要做词频，所以单独一个数、可以单独调（`cap` 参数，测试用）。
_REPORT_PER_TALKER_CAP = 200000

# 排行只给前几名。页面一屏放得下 5 个「聊得最多的人」；`topContactsPartial` 说明还有。
_REPORT_TOP_CONTACTS = 10

# ---------------------------------------------------------------------------
# 反复出现的整句（年度报告 / 双人报告里的「短语云」）
#
# ## 为什么不分词
#
# 这里曾经想「自己学一个词表」再切词（按频次 + 左右邻字熵）。连试两轮都倒了，原因一句话：
# **要知道词边界，就必须有分词知识，而这台机器上只有聊天记录**。同一个证据（相邻的字、
# 有没有贴着虚词）既支持 `天气` 是一个词，也支持 `天天气` 是一个词——`好的好的` 与 `好的`
# 在字面上根本分不开。换几轮启发式只会换一种噪声。
#
# ## 所以现在的判据（用户定的那一条）
#
# **只数整句**：一条消息按 `_phrase_text()` 归一成一串之后，**整串一模一样**才算同一个短语。
# 不做子串挖掘、不做字 n-gram、不切词——所以**不可能**产出语料里没人说过的话：云里的
# 每一条都是真有人原样发过的那一整条消息。
#
# 一句话的准入规则：
#
# > 一条纯文字消息先归一（解 HTML 实体、去零宽字符、剥发送人前缀、去掉开头一个 `@某人`、
# > 去掉两端的标点与空白、中间空白压成一个空格），归一之后**一字不差**地出现了 ≥2 次，
# > 它就算一个短语；同一个短语里每个人的次数按「谁发的」分开记。
#
# 归一里每一条都有理由，都写在 `_phrase_text()` / `_phrase_repeats()` 的注释里。
# 没有反复的年份 → 空云，页面就说「这一年没有反复说过的短语」——**不下调门槛凑数**。
#
# 全是口头禅（「好的」「嗯」）的语料是**合法结论**：那确实是他反复说的话。页面照实画，
# 并把「这是在数整句、不是在数词频」写进小字。
# ---------------------------------------------------------------------------

# 短语云最多给几个（`phrasesPartial` 说明还有）。整句本来就比词少得多，60 条足够铺满一屏。
_REPORT_PHRASES = 60

# 一条短于这个长度的「短语」仍然算反复，但**不画**：`好` / `嗯` / `。` 这种长度上更像
# 一次按键，不是一句话。2 = 至少两个字符（`好的`、`行吧`、`在吗` 都在）。
_REPORT_MIN_PHRASE = 2

# 放进云里的整句最多显示几个字：再长就不是「短语」了，而且会把版式撑破。
# 超出的**在入选之后**才截断（先按整句判反复，再截断显示），`{前 20 字}…` 后缀明示截断。
_REPORT_MAX_PHRASE = 40

# 归一用到的字符类（惰性编译，模块顶层保持零副作用，见文件头）：
#   * `_PHRASE_EDGE`   —— 两端要去掉的「标点与空白」（`str.strip()` 认得的那一套 Unicode）
#   * `_PHRASE_SPACE`  —— 中间要压成一个空格的空白
#   * `_PHRASE_ZERO_W` —— 零宽字符：微信正文里常带（复制粘贴 / 某些客户端），它们看着不存在，
#                         却会让两条本该相同的消息差一个字符
#   * `_PHRASE_ENTITY` —— 一层 HTML 实体（与 Host 侧 `lib/live/footprint.js` 同一张短表）
#   * `_PHRASE_MENTION`——开头那个 `@某人`
_PHRASE_EDGE = None
_PHRASE_SPACE = None
_PHRASE_ZERO_W = None
_PHRASE_ENTITY = None
_PHRASE_MENTION = None

# 「字」与「空白」的字符类，用 `chr()` 拼好（Python 3 的 `\w` 已经认汉字，但正则里
# 写 `\w` 得数反斜杠，而这个文件被好几轮工具改过，转义一多就会悄悄变成「字面的 w」；
# 拼出来的串没有转义，谁看都是同一件事）：
#   `_WORD`  —— 字母数字 + `_` + 汉字（`str.isalnum()` 认可的 ASCII 那一半 + 汉字区）
#   `_SPACE` —— Python 正则里 `\s` 认的那几个：空格、`\t\n\r\f\v`、全角空格、换行 / 分段
_WORD = "0-9A-Za-z_" + chr(0x4E00) + "-" + chr(0x9FFF)
_SPACE = " " + chr(9) + chr(10) + chr(11) + chr(12) + chr(13) + chr(0x3000) + chr(0x85) + chr(0xA0)

# 具名实体只认这些（认不出的原样留着——猜一个字符等于改写用户的话）。与 Host 侧
# `NAMED_ENTITIES` 是同一张表；多出来的 `middot` / `times` / `divide` 是复制粘贴常见的。
_PHRASE_NAMED = {
    "amp": "&", "lt": "<", "gt": ">", "quot": '"', "apos": "'",
    "nbsp": " ", "ensp": " ", "emsp": " ", "thinsp": " ",
    "mdash": "—", "ndash": "–", "middot": "·", "hellip": "…",
    "ldquo": "“", "rdquo": "”", "lsquo": "‘", "rsquo": "’",
    "copy": "©", "reg": "®", "trade": "™", "times": "×", "divide": "÷",
}


def _phrase_patterns():
    """四个正则一起编译（见上面的字符类说明）。"""
    global _PHRASE_EDGE, _PHRASE_SPACE, _PHRASE_ZERO_W, _PHRASE_ENTITY, _PHRASE_MENTION
    if _PHRASE_EDGE is None:
        import re
        # 标点与空白：Unicode 类别 P* / S*（符号）+ 空白。`\w` 在 Python 3 里认汉字，
        # 所以「字母数字汉字以外的一切」正是我们要去的那一头（`chr()` 拼出来，避开转义）。
        # ⚠️ `@` **不在**要去的那些里：开头的 `@某人` 由 `_PHRASE_MENTION` 专门处理，
        # 这条先把 `@` 剪掉，那句「去开头一个 @」就永远不会命中（真的踩过）。
        _PHRASE_EDGE = re.compile("^[^" + _WORD + "@]+|[^" + _WORD + "]+$")
        _PHRASE_SPACE = re.compile("[" + _SPACE + "]+")
        _PHRASE_ZERO_W = re.compile("[" + chr(0x200B) + "-" + chr(0x200F)
                                    + chr(0x2060) + chr(0xFEFF) + "]")
        _PHRASE_ENTITY = re.compile("&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);")
        # `@` 后面跟一段名字（字母 / 汉字 / 数字 / `_` / `-`），与 Host 侧 `mentionRun` 同一条。
        # ⚠️ 名字只吃字、**不吃标点**：`@小李！周末…` 里那个 `！` 是句子的标点，
        # 吃掉它就会把「周末去爬山」和「@小李！周末去爬山」当成两句不同的话。
        _PHRASE_MENTION = re.compile(
            "^@[" + _WORD + "]+[" + _SPACE + "]*")
    return _PHRASE_EDGE, _PHRASE_SPACE, _PHRASE_ZERO_W, _PHRASE_ENTITY, _PHRASE_MENTION


def _phrase_decode(text):
    """解**一层** HTML 实体（`&amp;lt;` → `&lt;`，二次解码会把用户打的 `&lt;` 变成 `<`）。"""
    if "&" not in text:
        return text
    _edge, _space, _zero, entity, _mention = _phrase_patterns()

    def one(match):
        body = match.group(1)
        if body[0] == "#":
            hexa = body[1] in ("x", "X")
            try:
                code = int(body[2:] if hexa else body[1:], 16 if hexa else 10)
            except ValueError:
                return match.group(0)
            # 越界 / 代理区 / 控制字符都不解：它们是坏数据，解出来是一个看不见的字符，
            # 反而会让两条本该相同的消息差一位。
            if code <= 0 or code > 0x10FFFF or 0xD800 <= code <= 0xDFFF:
                return match.group(0)
            if code < 0x20 and code not in (0x09, 0x0A, 0x0D):
                return match.group(0)
            return chr(code)
        hit = _PHRASE_NAMED.get(body.lower())
        return match.group(0) if hit is None else hit

    return entity.sub(one, text)


def _phrase_text(text):
    """一条正文 → 参与「整句」比较的那一串；不值得算的返回 `""`。

    归一（顺序是刻意的，每一步都有一个真实的形态在背后）：
      1. 去零宽字符——它们看着不存在，却让两条一样的消息差一个字符；
      2. 解一层 HTML 实体——微信正文是 XML 片段，`&amp;` `&apos;` 是常态；
      3. 剥发送人前缀——群里是 `wxid_abc:\\n你好` / `张三:\\n你好` / `张三：你好`，不剥它们
         就永远「不重复」（判据与理由见 `_strip_sender`：先认 id 形态与**汉字开头**的
         显示名，拉丁字母开头的 `note: buy milk` 不剥）；
      4. 去掉开头**一个** `@某人`：群里回话时「`@我` + 正文」与同一句不带 @ 的写法是同一句话
         （只去开头那一个；`@张三 @李四 开会` 只去 `@张三`，剩下的仍是原样，不会把不同的话并到一起）；
      5. 去掉两端的标点与空白（`吃饭。` 与 `吃饭` 是同一句）；
      6. 中间的空白（换行、全角空格、空格本身）**全去掉**：中文没有词间空格，
         `周末 去爬山` 与 `周末去爬山` 是同一句话，而把它压在中间反而会让两条一样的消息分开。
         （这一步只在**参与比较的那一串**上做；画出来的 `word` 仍是第 1 步之后的样子。）
    """
    if not isinstance(text, str) or not text:
        return ""
    _edge, _space, _zero, _entity, _mention = _phrase_patterns()
    body = _zero.sub("", text)
    body = _phrase_decode(body)
    # 两端的空白先去掉：`" wxid_abc: 你好"` 带着前导空格时，下面「发送人里不含空白」
    # 那条判据会把它当成显示名而整串不剥。
    body = _edge.sub("", body).strip()
    body = _strip_sender(body)
    # 剥完前缀可能还剩一层换行（`张三:\n\n你好`）：先在**中间**压成一个空格再找开头的 `@`
    # （`@名字` 与正文之间的那个空格要留着，正则靠它分开名字与句子）。
    body = _space.sub(" ", body).strip()
    body = _mention.sub("", body, count=1)
    # 最后：两端的标点去掉，中间的空格全去掉（中文没有词间空格）。
    body = _edge.sub("", _space.sub("", body))
    return body


def _strip_sender(text):
    """群里那条发送人前缀之后的部分；认不出返回原串（宁可多一条不同的话，也不吃掉正文）。

    形态（`wechat_core._PREFIX_RE` 与实测样本）：
      `wxid_abc:\\n你好` / `wxid_abc:\\r\\n你好` / `wxid_abc: 你好`      id + 冒号 + 空白
      `张三:\\n你好` / `张三： 你好` / `张三: 你好`                       显示名 + 冒号 + 空白
    冒号后面**必须**跟空白（换行 / 空格 / 全角空格）——`note:buy` 与 `10:30` 不是前缀。
    `张三：你好`（全角冒号后**没有**空白）也**不剥**：没有分隔符就分不清哪几个字是名字，
    这一条是有意的保守——宁可少并一条，也不把「甲：乙」这种正文吃掉。

    发送人本身认两样：`wxid_…` / `…@chatroom`（id 形态），或**以汉字开头**的显示名
    （`张三`、`小李`、`老王2`、`张 三`）。拉丁字母开头的 `note: buy milk` **不剥**：
    侧车这一侧没有发送人清单，判不出来就原样留着——多一条「不一样的话」是丑，
    吃掉用户的正文是错。

    冒号取**第一个出现的**那一个（全角也算）；认不出那个名字就原样返回，不往后再找：
    `note: 你好` 里第一个冒号后面是中文，再找第二个冒号就是贪心剥了。
    """
    if not text:
        return text
    at = -1
    for mark in (chr(0x3A), chr(0xFF1A)):
        hit = text.find(mark)
        if hit != -1 and (at == -1 or hit < at):
            at = hit
    if at <= 0 or at > 40:
        return text
    if not _is_sender_name(text[:at]):
        return text
    rest = text[at + 1:]
    if not rest[:1].isspace() and rest[:1] != chr(0x3000):
        return text
    return rest.lstrip()


def _is_sender_name(sender):
    """`sender` 像不像一个发送人：id 形态，或**以汉字开头**的一段字（空格 / 中间点也认）。

    汉字用 `chr()` 写区间端点（这个文件里不出现 `\\u` 转义，见上面 `_WORD` 的说明）。
    """
    if not sender:
        return False
    if sender.startswith("wxid_") or sender.endswith("@chatroom"):
        return all(ch.isalnum() or ch in "_-" for ch in sender)
    if not (chr(0x4E00) <= sender[0] <= chr(0x9FFF)):
        return False
    for ch in sender:
        if chr(0x4E00) <= ch <= chr(0x9FFF) or ch.isalnum():
            continue
        if ch in "_-." or ch.isspace() or ch == chr(0xB7):
            continue
        return False
    return True


def _phrase_repeats(pairs):
    """`[(是不是我发的, 正文)]` → **重复出现**的整句 `{短语: (我, 对方)}`。

    这是这套东西的全部学问：没有分词、没有子串、没有候选表——就是数整串。
      * 先按 `_phrase_text()` 归一，空的跳过；
      * 短于 `_REPORT_MIN_PHRASE` 的**不算**（`嗯` / `行` / `。`：长度上更像一次按键，
        进云只会把版面塞满，却不回答「反复说过什么」）；
      * 同一个短语 ≥2 次才留（说一次不叫「反复」）；句末那个 `@某人` 单独发的
        （归一后只剩空串）自然出局。
    返回的键是**原样的整句**（不截断），截断只发生在 `_top_phrases()` 出榜时。
    """
    counts = {}
    for is_mine, text in pairs:
        phrase = _phrase_text(text)
        if not phrase or len(phrase) < _REPORT_MIN_PHRASE:
            continue
        key = phrase.casefold()
        ent = counts.get(key)
        if ent is None:
            ent = counts[key] = [phrase, 0, 0]
        if is_mine:
            ent[1] += 1
        else:
            ent[2] += 1
    return {ent[0]: (ent[1], ent[2]) for ent in counts.values() if ent[1] + ent[2] >= 2}


def _phrase_row(phrase, mine, theirs):
    """一条入榜的短语 → `{word, mine, theirs, total}`（字面保持 `word`，见文件头「只数整句」）。

    `word` 这个字段名是页面那一侧（`lib/live/reports.js` 的 `wordRows`、`wordcloud.js`、
    `export-image.js`）一直在用的，**没改**：改成 `phrase` 只会让两边各写一套归一。
    长的整句截断到 `_REPORT_MAX_PHRASE` 个字并加 `…`——截断发生在**判完反复之后**，
    所以「是不是反复说过」永远按整句算，截断只影响画出来的样子。
    """
    shown = phrase
    if len(shown) > _REPORT_MAX_PHRASE:
        shown = shown[:_REPORT_MAX_PHRASE] + "…"
    return {"word": shown, "mine": mine, "theirs": theirs, "total": mine + theirs}


def _ranked_phrases(table):
    """`{短语: (我, 对方)}` → 按合计降序、同数按码位升序（同一批数据每次画出来顺序一样）。"""
    rows = [_phrase_row(phrase, mine, theirs) for phrase, (mine, theirs) in table.items()]
    rows.sort(key=lambda row: (-row["total"], row["word"]))
    return rows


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
                    by_weekday, by_type, contacts, phrase, text_skipped, a, b}`
      `scanned` = `{tables_total, tables_queried, tables_failed, capped_talkers, rows}`

    `only_talker` 给了就**只扫那一张表**（双人报告）：别的会话与这个问题无关，
    扫它们只是白花时间，还会让 `total` 变成「整年的总数」而不是「我和 TA 的总数」。

    **两遍**：第一遍只把纯文字正文收进内存；第二遍在内存里数整句（`_phrase_repeats`）。
    数整句本身不需要两遍，留着这两步是因为正文只在第一遍从库里读——第二遍用的是手上
    那批字符串，**不重读库**（与旧的学习型分词同一处收尾，扫表这一段一字未动）。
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
                    # 「反复的整句」只取纯文字的正文，系统消息不算「谁说的」。
                    if ty == 1:
                        text = _report_text(content)
                        if text is None:
                            text_skipped += 1
                        elif text and not is_system:
                            texts.append((is_mine, text))
        finally:
            conn.close()

    # 第二遍：数**整句**。不做词表、不切词——只把归一之后相同的整条消息并到一起，
    # 出现 ≥2 次才算（见「反复出现的整句」那一节）。按谁说的分开数。
    phrases = _phrase_repeats(texts)

    return {
        "total": total, "mine": mine, "theirs": theirs, "system": system,
        "sessions": len(talkers), "group": group,
        "by_type": dict(sorted(by_type.items())),
        "by_day": dict(sorted(by_day.items())),
        "by_hour": by_hour, "by_weekday": by_weekday,
        "contacts": sorted(contacts.items(), key=lambda kv: (-kv[1], kv[0])),
        "phrase": phrases,
        "text_skipped": text_skipped,
        "a": a_count, "b": b_count,
    }, scanned


def _report_query(tbl, where):
    """一个会话表的取数 SQL：年度报告要读正文（数整句），所以比 `_stats_query` 多一列。"""
    return ("select create_time, local_type, real_sender_id, local_id, message_content"
            " from [%s]%s order by create_time desc, local_id desc limit ?" % (tbl, where))


def _top_phrases(agg, limit=_REPORT_PHRASES):
    """整年的「反复出现的整句」：两个人的次数合计。"""
    rows = _ranked_phrases(agg["phrase"])
    return rows[:limit], len(rows) > limit


def _common_phrases(agg, limit=_REPORT_PHRASES):
    """双人报告的「你们都说过的那几句」：两边**都至少一次**的整句，按合计降序。

    语义与原来那一版一模一样（共同 = 两边都说过），只是单位从「词」换成了「整句」：
    只在我这边出现的整句不是「共同」，那是「我说过的」。反过来，「两个人都说过同一整句」
    这个判据反而是**最可靠**的共同话题——它不依赖任何分词，两边的原话就是证据。
    """
    both = [(phrase, (mine, theirs)) for phrase, (mine, theirs) in agg["phrase"].items()
            if mine > 0 and theirs > 0]
    rows = []
    for phrase, (mine, theirs) in both:
        rows.append(_phrase_row(phrase, mine, theirs))
    rows.sort(key=lambda row: (-row["total"], row["word"]))
    return rows[:limit], len(rows) > limit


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

    `topWords` / `commonWords` 里每一条的 `word` **就是原样发过的那一整句**（长过
    `_REPORT_MAX_PHRASE` 才截断并加 `…`），`mine` / `theirs` 是「我 / 对方发过几次这条」。
    字段名是为了不拆断页面那一侧而继续沿用的，**它不是词频**。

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
        phrases, phrases_partial = _top_phrases(agg)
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
                    # 字段名沿用 `topWords` / `wordsPartial`（页面与长图一直在用它们，
                    # 见 `_phrase_row` 的说明）：**内容**是反复出现的整句，不是词频。
                    topWords=phrases, wordsPartial=phrases_partial,
                    longestStreak={"days": streak_days, "from": streak_from, "to": streak_to},
                    textSkipped=agg["text_skipped"])

    common, phrases_partial = _common_phrases(agg)
    names = core.names()
    return dict(base,
                talker=only, name=names.get(only, only), isGroup=agg["group"],
                aCount=agg["a"], bCount=agg["b"],
                byDay=agg["by_day"], byHour=agg["by_hour"],
                commonWords=common, wordsPartial=phrases_partial,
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
# live_timeline —— 「我的足迹」页的时间轴明细（2026-12-01 新增）
# ---------------------------------------------------------------------------
#
# ## 为什么要新开一个 op，而不是改 `live_footprint`
#
# `live_footprint` 只统计**我发的**消息，产出的是聚合数（按天 / 按人 / 按小时）。
# 而 WeFlow 足迹页的主体是一条**时间轴**，每一段长这样：
#
#     09:00 至 09:02 · 持续 2 分钟
#     收到 1 条 / 发送 1 条 · 已回复
#
# 这需要两样 `live_footprint` 没有的东西：
#   1. **双向**（收到 + 发送），而 footprint 只看发送；
#   2. **逐条时间戳**，再由它切成「连续对话段」。
#
# 改 `live_footprint` 会动到它已有的 all-nighter 测试，也会让"我发了多少"这个
# 语义变模糊。所以新开一个 op，两者各司其职。
#
# ## 「一段」怎么切
#
# 同一会话的相邻两条消息，间隔 ≤ `_TIMELINE_GAP_SECONDS`（默认 30 分钟）就算同一段。
# 超过就断开——这与人的直觉一致："聊了一阵子，停了很久，再聊"是两件事。


_TIMELINE_GAP_SECONDS = 30 * 60
_TIMELINE_PER_TALKER_CAP = 400


def _timeline_rows(conn, tbl, where, params, cap):
    """取一个会话表在区间内的**全部**消息（不分谁发的）。列序与 footprint 一致。"""
    sql = ("select create_time, local_type, real_sender_id, local_id"
           " from [%s]%s order by create_time asc, local_id asc limit ?" % (tbl, where))
    return conn.execute(sql, params + [cap]).fetchall()


def _timeline_slice(events):
    """把一串 `(ts, from_me)` 切成连续段。

    `events` 必须按时间升序。返回 `[{start, end, mine, theirs, replied}]`：
      - `start` / `end`  这一段的起止（Unix 秒）
      - `mine`           我发的条数
      - `theirs`         对方发的条数
      - `replied`        对方说完之后我有没有回（"已回复"那个标记）
    """
    segments = []
    current = None
    for ts, from_me in events:
        if current is not None and ts - current["last"] <= _TIMELINE_GAP_SECONDS:
            current["end"] = ts
            current["last"] = ts
        else:
            if current is not None:
                segments.append(current)
            current = {"start": ts, "end": ts, "last": ts, "mine": 0, "theirs": 0, "replied": False}
        if from_me:
            current["mine"] += 1
            # 「对方说过话、随后我说了」= 已回复
            if current["theirs"] > 0:
                current["replied"] = True
        else:
            current["theirs"] += 1
    if current is not None:
        segments.append(current)
    return [
        {
            "start": seg["start"],
            "end": seg["end"],
            "mine": seg["mine"],
            "theirs": seg["theirs"],
            "replied": seg["replied"],
        }
        for seg in segments
    ]


def tool_timeline(args):
    """我的足迹的**时间轴明细**：把区间内的往来按「连续对话段」切开。

    参数：`since` / `until`（Unix 秒，闭区间）、`cap`（每个会话最多读多少行）。

    返回 `{ok, account, since, until, segments, talkers, scanned, generatedAt}`：
      `segments` = `[{talker, name, start, end, mine, theirs, replied}]`，按时间升序。

    与 `live_footprint` 的分工写在 `_timeline_slice` 上面的注释里。
    """
    since = int(args.get("since") or 0)
    until = int(args.get("until") or 0)
    if since and until and since > until:
        return live_fail("bad_args", "since 不能晚于 until", "时间范围给反了，换一下。", "live:args")
    cap = int(args.get("cap") or _TIMELINE_PER_TALKER_CAP)

    # where 片段与 `_stats_scan` / `_footprint_scan` 同一种写法（`create_time` 闭区间）。
    # 之前这里我写过 `_footprint_where(...)` —— 那个函数**不存在**，是我凭印象编的，
    # 运行时才 `NameError`。所以这里直接内联，不引入新的辅助函数。
    conds, params = [], []
    if since:
        conds.append("create_time >= ?")
        params.append(since)
    if until:
        conds.append("create_time <= ?")
        params.append(until)
    where = (" where " + " and ".join(conds)) if conds else ""

    # ⚠️ **必须先 `_refresh()`**。
    #
    # 踩过的坑（2026-12-02）：这个 op 是页面上**第一条**碰 `core._cache` 的调用——
    # `footprint.get` 走的是 `live_footprint`，它自己内部会预热；而这里直接用
    # `core._cache["msg"]` 时它是 **None / 空**，于是 `for path in ...` 循环 0 次，
    # 函数"成功"返回 `{segments: [], scanned: 全 0}`——**看起来像"这段时间没有消息"**，
    # 而实际上有 32 段。诊断时我把 footprint 与 timeline 放在同一进程里按顺序调，
    # timeline 就正常了，才定位到是缓存没预热。
    #
    # `_refresh()` 是幂等的（只有真变化才做解密），所以每次调都安全。
    core._refresh()
    me = core.self_wxid()
    nm = core.names()
    by_tbl = {core.tbl_of(u): u for u in nm}

    scanned = {"tables_total": 0, "tables_queried": 0, "tables_failed": 0, "capped": []}
    all_segments = []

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
                    scanned["tables_failed"] += 1
                    continue
                try:
                    rows = _timeline_rows(conn, tbl, where, params, cap)
                except Exception:
                    scanned["tables_failed"] += 1
                    continue
                scanned["tables_queried"] += 1
                if len(rows) >= cap and talker:
                    scanned["capped"].append(talker)
                # 只留「人与人」的消息：系统消息（10000）不进时间轴
                events = []
                for ct, lt, sid, _lid in rows:
                    ty = int(lt or 0) & 0xFFFFFFFF
                    if ty == _SYSTEM_TYPE:
                        continue
                    sender = senders.get(sid, "") if sid is not None else ""
                    events.append((int(ct or 0), sender == me))
                if not events:
                    continue
                for seg in _timeline_slice(events):
                    all_segments.append({
                        "talker": talker,
                        "name": nm.get(talker, talker),
                        "start": seg["start"],
                        "end": seg["end"],
                        "mine": seg["mine"],
                        "theirs": seg["theirs"],
                        "replied": seg["replied"],
                    })
        finally:
            conn.close()

    all_segments.sort(key=lambda s: (s["start"], s["talker"]))
    return {
        "ok": True,
        "account": me,
        "since": since,
        "until": until,
        "segments": all_segments,
        "talkers": sorted({s["talker"] for s in all_segments}),
        "scanned": scanned,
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
    # 足迹页的时间轴明细（双向 + 连续段）。与 `live_footprint` 的分工见
    # `_timeline_slice` 上面的注释。
    "live_timeline": tool_timeline,
    # 以下由后续任务填充；在那之前如实返回 not_ready，而不是空成功。
    "live_sns_annual": _not_ready("live_sns_annual"),
}
