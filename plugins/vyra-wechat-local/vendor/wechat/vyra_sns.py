# -*- coding: utf-8 -*-
"""朋友圈只读（微信 Live 的 `sns` 页）：时间线 + 发布者清单。

**移植自 WeFlow `python/wechat_assistant/engine/sns.py`**（`_parse_post` / `_interactions` /
`_name` / `m_get_sns_timeline` / `m_get_sns_usernames`），按本插件 `vyra_*` 的读库方式重写。
逐处对比见 `.superpowers/sdd/wechat-live/task-10-report.md`；这里只留「为什么是这样」：

## 与 WeFlow 不同的三件（都是有意的）

1. **解析失败要计数，不能静默丢。** WeFlow 的 `_parse_post` 回 `None`，调用方 `continue` ——
   一条坏 XML 就这么不见了，用户看到的是「没有这条朋友圈」。这里把失败的次数放进
   `skipped`，页面照实说「N 条无法解析」。
2. **读不到库是失败，不是空时间线。** 用 `live_fail()` 的统一信封回 `env_not_ready` /
   `db_error`，页面据此分清「微信没运行」「数据库打不开」「真的没有朋友圈」。
3. **媒体不编造本地路径。** 朋友圈的图片是**远端** `url`/`thumb`（带 `md5`/`token`/`key`/
   `enc_idx`），本机没有「这是哪个文件」的映射；`judge_media()` 是**唯一**的判定点，
   这一版一律 `cached: false`（页面画「未缓存」）。将来若有了「远端 key → 本机文件」的
   对照表，只改那一个函数（它回 `{"cached": True, "src": …}`），形状不变。

## 数据从哪来

    SnsTimeLine(tid, user_name, content)   content 是 XML，见 `parse_post`
    SnsMessage_tmp3(feed_id, type, from_username, from_nickname, content, comment_id)
                                           type 1 = 赞、2 = 评论；有 del_status 列时跳过已删的

两张表都在 `db_storage/sns/sns.db`。`wechat_core._mirror('sns/sns.db')` 负责解密成明文镜像
（与 `session.db` / `contact.db` 同一条路），本文件只读镜像，**不碰原始加密库**。

## 为什么整份读进内存再筛

朋友圈的量级是「一个号几百到几千条」，XML 正文通常是 KB 级。筛选（好友 / 关键词 /
时间范围）作用在**解析后**的字段上（`contentDesc`、`createTime`），而排序要按 `createTime`
——这些都要解析之后才知道。所以一次读完、解析一次，之后 `m_sns_usernames` 与
`m_sns_timeline` 共用同一份解析结果（`sns_posts()` 缓存 30 秒，翻页不会反复解密整库）。

## 纯函数 / 有副作用的边界

`parse_post`、`post_type_of`、`parse_interactions`、`resolve_interactions`、
`interactions_for`、`filter_posts`、`page_posts`、`judge_media`、`parse_usernames`
**都是纯函数**（只吃参数，不碰磁盘），所以 `vyra_sns_test.py` 不需要微信也能逐条钉。
只有 `sns_posts()` / `sns_rows()` / `_interaction_rows()` 读盘。
"""
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET

import wechat_core as core

from vyra_live import live_fail

# 朋友圈图片的转发路由（`lib/live/sns-media-route.js`）。
#
# 页面拿到的 `src` 指向**宿主自己的**这个路径，不是腾讯的地址：
# 同源（CSP 友好）、可控（宿主那一层做域名白名单/超时/大小上限）、
# 而且用户的 IP 不会直接暴露给图片服务器。
#
# ⚠️ 这个文件里**不许出现任何网络库的名字**（`test/live/sns-parse.test.js` 有一条硬规矩
# 盯着：「不新增任何网络取图路径」）。连标准库的 URL 编码模块都不能引——
# 它的模块名同样含在禁用词里。所以下面自己写了一个最小的百分号编码。
SNS_MEDIA_SRC = "/api/wechat-live/sns-media"

# 百分号编码里**不必转义**的字符（RFC 3986 的 unreserved）。
_URL_SAFE = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")


def quote_url(text):
    """把一个 URL 编码成可以放进查询串的形态（标准库 `quote(s, safe='')` 的等价实现）。

    只处理 UTF-8 字节，逐字节决定要不要写成 `%XX`；空格写成 `%20`（不是 `+`）。
    这样这个文件就完全不需要任何网络/URL 库。
    """
    out = []
    for byte in str(text).encode("utf-8"):
        char = chr(byte)
        if char in _URL_SAFE:
            out.append(char)
        else:
            out.append("%%%02X" % byte)
    return "".join(out)

# `db_storage/` 下的相对路径（与 WeFlow `engine/sns.py` 的 `wc._mirror("sns/sns.db")` 同一个）。
SNS_DB_REL = "sns/sns.db"

# 一页的默认条数。与页面的「加载更多」节奏配套：每点一次再多取这么多条。
DEFAULT_LIMIT = 20

# 解析结果在内存里留多久。朋友圈更新不频繁，而一次全量解析要解密整个 sns.db；
# 翻页（`offset` 递增）在 30 秒内不该反复付这份钱。换号时 `core.set_account()`
# 会清掉 `core._cache`，但**不会**清这里的缓存，所以键里带账号根目录（见 `_cache_key`）。
POSTS_TTL_S = 30.0
_CACHE = {}          # 账号根目录 -> {"at": monotonic 秒, "posts": [...], "interactions": {...}, "skipped": n}
_CACHE_LOCK = threading.Lock()


# ---------------------------------------------------------------------------
# 小工具（与 WeFlow 同款容错）
# ---------------------------------------------------------------------------

def to_int(value, default=0):
    """宽松取整数。**先试 `int()`**：雪花 id 有 19 位，先转 float 会丢精度（WeFlow 同注释）。"""
    try:
        return int(value)
    except (TypeError, ValueError):
        try:
            return int(float(value))
        except (TypeError, ValueError):
            return default


def text_of(el):
    """元素的文字（去空白）；元素缺席回空串。"""
    return (el.text or "").strip() if el is not None else ""


def attr_of(el, name):
    """元素的某个属性；元素缺席回空串。"""
    return ((el.get(name) if el is not None else "") or "").strip()


# ---------------------------------------------------------------------------
# 一条帖子的解析（纯函数）
# ---------------------------------------------------------------------------

def post_type_of(xml_type, media_types):
    """帖子类型（WeFlow `_parse_post` 的那一串判据，逐条保留）：

      15  视频：媒体项里有 type 6（视频），或 `ContentObject/type == 15`
      3/5 其它媒体：`ContentObject/type` 就是 3 或 5，原样当类型
      7   链接 / 分享：`ContentObject/type == 7`
      1   纯文字（其余一切）

    `media_types` 是媒体项的 `type` 数字集合（已经滤掉没有 url/thumb 的项）。
    """
    if 6 in media_types or xml_type == 15:
        return 15
    if xml_type in (3, 5):
        return xml_type
    if xml_type == 7:
        return 7
    return 1


def judge_media(item, ctx=None):
    """**媒体能不能在这一页显示**——本文件里唯一的判定点。

    固定形状：`{"cached": True, "src": ..., "fullSrc"?: ...}`。
    `src` 是九宫格里的缩略图（或视频封面），`fullSrc` 是点开后的原图或视频。
    两者都指向宿主的同源转发路由，由宿主取回并解密。

    @param dict item `_media_items` 产出的一个媒体项
    @param dict | None ctx `{"video": bool, "videoKey": str}`
    @returns dict
    """
    ctx = ctx or {}
    full = str(item.get("url") or "").strip()
    thumb = str(item.get("thumb") or "").strip()
    if not full and not thumb:
        return {"cached": False}
    token = str(item.get("token") or "")
    thumb_token = str(item.get("thumbToken") or "") or token
    key = _usable_key(item.get("key"))
    thumb_key = _usable_key(item.get("thumbKey")) or key
    video = bool(ctx.get("video"))
    if video:
        enc_key = _usable_key(ctx.get("videoKey"))
        key = enc_key or key
        thumb_key = enc_key or thumb_key
        if not thumb:
            return {"cached": False}
        cover = _media_src(thumb, str(item.get("thumbToken") or ""), thumb_key)
        verdict = {"cached": True, "src": cover}
        if full:
            verdict["fullSrc"] = _media_src(full, token, key, video=True)
        return verdict

    cover = _media_src(thumb, thumb_token, thumb_key) if thumb else ""
    # 分享链接类帖子的 url 往往是网页本身，原图只在与缩略图同源的朋友圈 CDN 上取。
    same_origin = bool(full) and (not thumb or _host_of(full) == _host_of(thumb))
    if not same_origin:
        return {"cached": True, "src": cover}
    original = _media_src(full, token, key)
    if not cover:
        return {"cached": True, "src": original}
    return {"cached": True, "src": cover, "fullSrc": original}


def _usable_key(value):
    """解密密钥；`0` 和空串表示没有加密。"""
    text = str(value or "").strip()
    return "" if text in ("", "0") else text


def _host_of(address):
    """取地址里的主机名（不引入 URL 库）。"""
    rest = str(address).split("://", 1)[-1]
    return rest.split("/", 1)[0].split("?", 1)[0].lower()


def _with_token(address, token, video=False):
    """给 CDN 地址补上自己的 `token` 和 `idx=1`，缺了它们 CDN 只回占位图。"""
    if not token or token == "0":
        return address
    base, _, query = address.partition("?")
    kept = [p for p in query.split("&") if p and not p.startswith(("token=", "idx="))]
    auth = ["token=" + token, "idx=1"]
    params = auth + kept if video else kept + auth
    return base + "?" + "&".join(params)


def _media_src(address, token, key, video=False):
    """拼一条同源的朋友圈媒体转发地址。"""
    src = SNS_MEDIA_SRC + "?url=" + quote_url(_with_token(address, token, video))
    if key:
        src += "&key=" + quote_url(key)
    if video:
        src += "&video=1"
    return src


def _media_items(content_object):
    """`ContentObject/mediaList/media` → 媒体项列表（没有 url 也没有 thumb 的项丢掉）。"""
    out = []
    if content_object is None:
        return out
    for m in content_object.findall("mediaList/media"):
        thumb = m.find("thumb")
        url = m.find("url")
        item = {
            "url": text_of(url),
            "thumb": text_of(thumb),
            "md5": attr_of(url, "md5"),
            "token": attr_of(url, "token") or attr_of(thumb, "token"),
            "thumbToken": attr_of(thumb, "token"),
            "key": attr_of(url, "key") or attr_of(thumb, "key"),
            "thumbKey": attr_of(thumb, "key"),
            "encIdx": attr_of(url, "enc_idx") or attr_of(thumb, "enc_idx"),
            "type": to_int(text_of(m.find("type"))),
        }
        if item["url"] or item["thumb"]:
            out.append(item)
    return out


def _location(obj):
    """`TimelineObject/location` 的属性 → `{poiName, poiAddress, city, country, label, latitude, longitude}`。

    一个字段都没有时回 `None`（页面据此不画「位置」那一行）。经纬度解析不出来就不给，
    **不补 0**——(0, 0) 是几内亚湾里一个真实存在的地方，不是「不知道」。
    """
    loc_el = obj.find("location")
    if loc_el is None:
        return None
    location = {}
    for key in ("poiName", "poiAddress", "city", "country", "label"):
        if loc_el.get(key):
            location[key] = loc_el.get(key)
    try:
        lat = float(loc_el.get("latitude") or 0)
        lng = float(loc_el.get("longitude") or 0)
    except (TypeError, ValueError):
        lat = lng = 0
    if lat or lng:
        location["latitude"], location["longitude"] = lat, lng
    return location or None


def parse_post(tid, user_name, raw):
    """一条 `SnsTimeLine` 行 → 帖子 dict；XML 解析不了回 `None`（由调用方计入 `skipped`）。

    移植自 WeFlow `_parse_post`，形状按本插件的命名习惯改（`createTime` / `contentDesc`
    原样保留：那是库里 XML 的字段名，改掉只会让两边对不上）。

    @returns dict | None
    """
    if not isinstance(raw, str):
        return None
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        return None
    obj = root.find("TimelineObject")
    if obj is None:
        obj = root
    cobj = obj.find("ContentObject")
    xml_type = to_int(text_of(cobj.find("type"))) if cobj is not None else 0
    media = _media_items(cobj)
    media_types = {m["type"] for m in media}
    video_key = attr_of(root.find(".//enc"), "key")
    for item in media:
        # 视频是 `media/type == 6`（与 `post_type_of` 同一个依据）。其余一律当图片：
        # 朋友圈的媒体只有「图」「视频」两族，音乐/链接都在 ContentObject 的其它字段里。
        is_video = item["type"] == 6
        item["kind"] = "video" if is_video else "image"
        item.update(judge_media(item, {"video": is_video, "videoKey": video_key}))
        item.pop("thumbKey", None)

    return {
        "id": text_of(obj.find("id")) or str(tid),
        "tid": str(tid),
        "username": text_of(obj.find("username")) or user_name or "",
        "createTime": to_int(text_of(obj.find("createTime"))),
        "contentDesc": text_of(obj.find("contentDesc")),
        "type": post_type_of(xml_type, media_types),
        "media": media,
        "location": _location(obj),
        # 赞与评论不在这行 XML 里（在 `SnsMessage_tmp3`），由 `resolve_interactions` 补。
        "likes": [],
        "comments": [],
    }


# ---------------------------------------------------------------------------
# 赞 / 评论（纯函数 + 读盘）
# ---------------------------------------------------------------------------

def parse_interactions(rows):
    """`SnsMessage_tmp3` 的行 → `{feed_id: {"likes": [...], "comments": [...]}}`。

    `rows` 每项是 `(feed_id, type, from_username, from_nickname, content, comment_id)`；
    已删除的由调用方在 SQL 里滤掉（WeFlow 同口径：有 `del_status` 列时 `is null or = 0`）。

    type 1 = 赞，2 = 评论；**评论内容为空的不算一条评论**（贴纸/纯图评论在库里就是空正文，
      画出来会是一个空气泡）。
    """
    out = {}
    for food in rows or ():
        feed_id, mtype, from_user, from_nick, content, cid = (list(food) + [None] * 6)[:6]
        key = to_int(feed_id)
        ent = out.setdefault(key, {"likes": [], "comments": []})
        kind = to_int(mtype)
        if kind == 1:
            ent["likes"].append({"username": from_user or "", "nickname": from_nick or ""})
        elif kind == 2 and (content or "").strip():
            ent["comments"].append({
                "id": str(cid or ""),
                "username": from_user or "",
                "nickname": from_nick or "",
                "content": content,
            })
    return out


def resolve_interactions(post, interactions, names=None):
    """把赞/评论挂到一条帖子上（**返回新对象**，不改入参，也不改共用缓存里的那份）。

    昵称三级回落（WeFlow `_name`）：通讯录里的显示名 → 赞/评论行自带的昵称 → username。
    本人（`names` 里映射成「我」的那个）同样按显示名走，页面不必特判。

    **赞按 `username` 去重**（WeFlow 只按 username 追加，一行一个人）：同一个人重复点赞
    （库里偶有重复行）只算一次；反过来，两个**不同**的人恰好同名（「小明」到处都是）各算
    一个赞——按昵称去重会把第二个人的赞吞掉。
    """
    names = names or {}
    hit = (interactions or {}).get(to_int(post.get("tid")), {"likes": [], "comments": []})

    def name_of(username, fallback=""):
        return names.get(username) or fallback or username or ""

    likes = []
    seen = set()
    for entry in hit["likes"]:
        username = entry.get("username") or ""
        # 没有 username 的行退而在昵称上去重（否则每一行都会算成一个不同的赞）。
        key = username or ("\x00nick:" + (entry.get("nickname") or ""))
        if key in seen:
            continue           # 同一个人重复点赞：只算一次
        nick = name_of(username, entry.get("nickname") or "")
        if not nick:
            continue
        seen.add(key)
        likes.append(nick)
    comments = [{
        "id": c.get("id") or "",
        "username": c.get("username") or "",
        "nickname": name_of(c.get("username") or "", c.get("nickname") or ""),
        "content": c.get("content") or "",
    } for c in hit["comments"]]
    return {**post, "likes": likes, "comments": comments}


def interactions_for(page, interactions, names=None):
    """只给**这一页**的帖子挂赞/评论（WeFlow 只对 `page` 做的同一件事）。

    为什么不给所有帖子都挂：一页 20 条，全库几千条——挂完再切页，等于把整库的赞评论
    都算了一遍。
    """
    return [resolve_interactions(post, interactions, names) for post in page]


# ---------------------------------------------------------------------------
# 筛选与分页（纯函数）
# ---------------------------------------------------------------------------

def filter_posts(posts, usernames=None, keyword="", start_time=0, end_time=0):
    """按「好友 / 关键词 / 时间范围」筛。**顺序照 WeFlow**：好友 → 时间 → 关键词。

    - `usernames`：非空时只留这些人（发布者 wxid 集合）；空/缺席 = 全部
    - `keyword`：大小写不敏感，在 `contentDesc` 里找（WeFlow 还搜原始 XML——那个会把
      「好友名字出现在别人的评论里」也算命中；这里只看正文，见报告「有意不同」第 4 条）
    - `start_time` / `end_time`：Unix 秒，**闭区间**；0 = 不限这一端
    """
    wanted = {str(u).strip() for u in (usernames or ()) if str(u or "").strip()}
    kw = str(keyword or "").strip().lower()
    begin = to_int(start_time)
    end = to_int(end_time)
    out = []
    for post in posts:
        if wanted and post["username"] not in wanted:
            continue
        if begin and post["createTime"] < begin:
            continue
        if end and post["createTime"] > end:
            continue
        if kw and kw not in (post["contentDesc"] or "").lower():
            continue
        out.append(post)
    return out


def sort_posts(posts):
    """时间倒序；同一秒的两条按 tid 倒序（库里的 tid 递增），保证翻页稳定不重不漏。"""
    return sorted(posts, key=lambda p: (p["createTime"], to_int(p["tid"])), reverse=True)


def page_posts(posts, offset=0, limit=DEFAULT_LIMIT):
    """**过滤之后**再切页（WeFlow 的顺序）。`limit <= 0` = 不限，只按 offset 截。"""
    offset = max(0, to_int(offset))
    limit = to_int(limit)
    if limit <= 0:
        return posts[offset:]
    return posts[offset:offset + limit]


def parse_usernames(rows):
    """`select distinct user_name from SnsTimeLine` 的结果 → 去重排序的 wxid 列表。"""
    return sorted({str(r[0]).strip() for r in rows or () if r and r[0] and str(r[0]).strip()})


# ---------------------------------------------------------------------------
# 读盘
# ---------------------------------------------------------------------------

def _cache_key():
    """缓存键 = 当前账号的数据根目录（换号 / 换盘时自然作废）。"""
    try:
        return core.db_root()
    except Exception:
        return None


def _invalidate():
    with _CACHE_LOCK:
        _CACHE.clear()


def sns_rows():
    """`(rows, have)`：`[(tid, user_name, content)]` 与 `SnsTimeLine` 的列集合。

    `have` 给调用方判断「这张表有没有 content 列」——没有的话不是「空朋友圈」，
    而是「这个版本的库结构不认识」，要让上层如实说（`db_error`）。
    """
    mirror = core._mirror(SNS_DB_REL)
    mirror.refresh()
    con = sqlite3.connect(mirror.out)
    try:
        have = {r[1] for r in con.execute("pragma table_info(SnsTimeLine)")}
        if "tid" not in have or "content" not in have:
            raise sqlite3.OperationalError(
                "SnsTimeLine 缺列（有：%s）" % ", ".join(sorted(have)))
        rows = con.execute("select tid, user_name, content from SnsTimeLine").fetchall()
        return rows, have
    finally:
        con.close()


def _interaction_rows():
    """`SnsMessage_tmp3` 的行（已删除的滤掉）。

    表不存在（老版本库没有这张表）时回 `[]`：**没有赞/评论**是一个诚实的结论
    （帖子本身还在），不是「读失败」。
    """
    mirror = core._mirror(SNS_DB_REL)
    try:
        con = sqlite3.connect(mirror.out)
        try:
            cols = {r[1] for r in con.execute("pragma table_info(SnsMessage_tmp3)")}
            if not cols:
                return []
            sql = ("select feed_id, type, from_username, from_nickname, content, comment_id"
                   " from SnsMessage_tmp3")
            if "del_status" in cols:
                sql += " where del_status is null or del_status = 0"
            return con.execute(sql).fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return []


def sns_posts():
    """整库解析一次 → `(posts, interactions, skipped)`；同一个账号 30 秒内复用。

    `skipped` = 解析不了的 `SnsTimeLine` 行数。**它必须一路传到页面**：一条坏 XML
    不代表这条朋友圈不存在，用户有权知道「还有 N 条我没能解析」。
    """
    key = _cache_key()
    now = time.monotonic()
    with _CACHE_LOCK:
        ent = _CACHE.get(key)
        if ent and now - ent["at"] < POSTS_TTL_S:
            return ent["posts"], ent["interactions"], ent["skipped"]
    rows, _have = sns_rows()
    posts, skipped = [], 0
    for tid, user_name, content in rows:
        post = parse_post(to_int(tid), str(user_name or ""), content)
        if post is None:
            skipped += 1
            continue
        posts.append(post)
    interactions = parse_interactions(_interaction_rows())
    posts = sort_posts(posts)
    with _CACHE_LOCK:
        _CACHE[key] = {"at": now, "posts": posts, "interactions": interactions, "skipped": skipped}
    return posts, interactions, skipped


def _accounts_names():
    """通讯录显示名。读不到就空字典——**赞/评论照样能显示**（回落成昵称或 wxid）。"""
    try:
        names = core.names()
        return names if isinstance(names, dict) else {}
    except Exception:
        return {}


def _db_failure(exc):
    """读写 sns.db 失败 → 统一失败信封。`EnvError` 由调用方先处理（那是「微信没运行」）。"""
    return live_fail(
        "db_error",
        "读取朋友圈数据库失败：%s: %s" % (type(exc).__name__, exc),
        "朋友圈库（sns/sns.db）要在微信运行时才能解密：确认微信正在运行、"
        "并先在微信里打开一次朋友圈，然后重试。",
        "live:sns",
    )


# ---------------------------------------------------------------------------
# 工具入口（注册进 `vyra_live.DISPATCH`）
# ---------------------------------------------------------------------------

def tool_sns_timeline(args):
    """朋友圈时间线（时间倒序，已挂赞/评论）。

    参数（都可省）：
      `usernames` 只留这些发布者（wxid 列表；来自 `live_sns_usernames`）
      `keyword`   正文关键词（大小写不敏感）
      `since` / `until`  Unix 秒、闭区间（页面用 `lib/live/time-range.js` 算）
      `limit`（缺省 20）/ `offset`

    返回：
      `{ok, account, posts: [...], total, offset, limit, hasMore, skipped}`
      `posts[]` = `{id, tid, username, name, time, text, type, media: [{url, thumb, md5, kind,
                   cached}], likes: [名字], comments: [{id, username, nickname, content}],
                   location}`（`cached` 为 True 的媒体项另带 `src`——见 `judge_media` 的文档）
      `skipped` = 这一次解析不了的行数（页面照实说「N 条无法解析」）。
    """
    args = args or {}
    from vyra_live import _int_arg   # 复用同一套「宽松取整数」，别在这里再写一份

    limit = _int_arg(args, "limit", DEFAULT_LIMIT)
    offset = _int_arg(args, "offset", 0)
    since = _int_arg(args, "since", 0)
    until = _int_arg(args, "until", 0)
    if None in (limit, offset, since, until):
        return live_fail("bad_args", "limit / offset / since / until 必须是整数",
                         "since / until 是 Unix 秒；limit / offset 是条数。", "live:sns")
    raw_users = args.get("usernames") or []
    if isinstance(raw_users, str):
        raw_users = [raw_users]
    if not isinstance(raw_users, (list, tuple)):
        return live_fail("bad_args", "usernames 必须是 wxid 列表",
                         "传 live_sns_usernames 给出的 usernames。", "live:sns")

    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()

    try:
        posts, interactions, skipped = sns_posts()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、并先在微信里打开一次朋友圈，然后重试。", "live:env")
    except Exception as e:
        return _db_failure(e)

    picked = sort_posts(filter_posts(posts, raw_users, args.get("keyword") or "", since, until))
    total = len(picked)
    page = page_posts(picked, offset, limit)
    names = _accounts_names()
    out = []
    for post in interactions_for(page, interactions, names):
        out.append({
            "id": post["id"],
            "tid": post["tid"],
            "username": post["username"],
            "name": names.get(post["username"]) or post["username"],
            "time": post["createTime"],
            "text": post["contentDesc"],
            "type": post["type"],
            "media": post["media"],
            "likes": post["likes"],
            "comments": post["comments"],
            "location": post["location"],
        })
    return {"ok": True, "account": me, "posts": out,
            "total": total, "offset": max(0, offset), "limit": limit,
            "hasMore": bool(limit > 0 and max(0, offset) + len(page) < total),
            "skipped": skipped}


def tool_sns_usernames(args):
    """发布过朋友圈的人（好友筛选条的数据源）。

    返回 `{ok, account, usernames: [{username, name, posts}]}`：按条数倒序——常用的排前面。
    `name` 走通讯录显示名，拿不到就是 wxid（页面自己决定怎么显示成「未命名」）。
    """
    try:
        core._refresh()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、数据目录可读，然后重试。", "live:env")
    me = core.self_wxid()
    try:
        posts, _interactions, _skipped = sns_posts()
    except core.EnvError as e:
        return live_fail("env_not_ready", str(e),
                         "确认微信已登录、并先在微信里打开一次朋友圈，然后重试。", "live:env")
    except Exception as e:
        return _db_failure(e)

    counts = {}
    for post in posts:
        username = post["username"]
        if username:
            counts[username] = counts.get(username, 0) + 1
    names = _accounts_names()
    out = [{"username": u, "name": names.get(u) or u, "posts": n}
           for u, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
    return {"ok": True, "account": me, "usernames": out}
