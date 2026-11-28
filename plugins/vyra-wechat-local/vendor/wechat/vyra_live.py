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
# DISPATCH
# ---------------------------------------------------------------------------

DISPATCH = {
    "live_contacts": tool_contacts,
    "live_media_index": tool_media_index,
    # 朋友圈（Task 10）：实现在 `vyra_sns.py`（移植自 WeFlow `engine/sns.py`），这里只挂入口。
    "live_sns_timeline": _sns_lazy("tool_sns_timeline"),
    "live_sns_usernames": _sns_lazy("tool_sns_usernames"),
    # 以下三个由后续任务填充；在那之前如实返回 not_ready，而不是空成功。
    "live_stats": _not_ready("live_stats"),
    "live_reports": _not_ready("live_reports"),
    "live_footprint": _not_ready("live_footprint"),
    "live_sns_annual": _not_ready("live_sns_annual"),
}
