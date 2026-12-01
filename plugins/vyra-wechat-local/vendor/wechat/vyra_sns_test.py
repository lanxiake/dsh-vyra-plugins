# -*- coding: utf-8 -*-
"""`vyra_sns.py` 的单元测试：**不需要微信、不读磁盘**。

钉的是移植过来的那几条判据（WeFlow `engine/sns.py` 的 `_parse_post` / `_interactions` /
`m_get_sns_timeline`），以及本任务**额外**要求的两条：

  1. 解析不了的 XML 要被**计数**（`skipped`），不能静默消失；
  2. 媒体一律 `cached: false`（本机没有「远端 key → 本机文件」的对照表），由 `judge_media`
     这一个函数说话。

跑法（任意一个）：
    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_sns_test.py
    node --test plugins/vyra-wechat-local/test/live/sns-parse.test.js

成功时每条打印一行 `ok: <用例名>`，最后一行 `SNS TEST OK`。
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import vyra_sns as S  # noqa: E402


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


def check(cond, message):
    if not cond:
        _fail(message)


# ---------------------------------------------------------------------------
# 固定的朋友圈 XML（结构照微信 4.x 的 `SnsTimeLine.content`）
# ---------------------------------------------------------------------------

TEXT_ONLY = """<TimelineObject>
  <id>13600000000000000001</id>
  <username>wxid_friend_a</username>
  <createTime>1768478400</createTime>
  <contentDesc>今天天气不错，出去走走。</contentDesc>
  <ContentObject>
    <type>1</type>
    <contentStyle>1</contentStyle>
    <title>今天天气不错，出去走走。</title>
    <mediaList/>
  </ContentObject>
</TimelineObject>"""

THREE_IMAGES = """<TimelineObject>
  <id>13600000000000000002</id>
  <username>wxid_friend_b</username>
  <createTime>1768478401</createTime>
  <contentDesc>三张图</contentDesc>
  <ContentObject>
    <type>2</type>
    <title>三张图</title>
    <mediaList>
      <media>
        <id>m1</id>
        <type>2</type>
        <url md5="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" token="t1" key="k1" enc_idx="1">
          http://mmsns.qpic.cn/mmsns/a1.jpg</url>
        <thumb md5="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" token="t1" key="k1" enc_idx="1">
          http://mmsns.qpic.cn/mmsns/a1_t.jpg</thumb>
      </media>
      <media>
        <id>m2</id>
        <type>2</type>
        <url>http://mmsns.qpic.cn/mmsns/a2.jpg</url>
        <thumb>http://mmsns.qpic.cn/mmsns/a2_t.jpg</thumb>
      </media>
      <media>
        <id>m3</id>
        <type>2</type>
        <url>http://mmsns.qpic.cn/mmsns/a3.jpg</url>
        <thumb>http://mmsns.qpic.cn/mmsns/a3_t.jpg</thumb>
      </media>
    </mediaList>
  </ContentObject>
</TimelineObject>"""

VIDEO = """<TimelineObject>
  <id>13600000000000000003</id>
  <username>wxid_friend_b</username>
  <createTime>1768478402</createTime>
  <contentDesc>短一点</contentDesc>
  <ContentObject>
    <type>2</type>
    <mediaList>
      <media>
        <type>6</type>
        <videoMd5>cccccccccccccccccccccccccccccccc</videoMd5>
        <url>http://mmsns.qpic.cn/mmsns/v.mp4</url>
        <thumb>http://mmsns.qpic.cn/mmsns/v_t.jpg</thumb>
      </media>
    </mediaList>
  </ContentObject>
</TimelineObject>"""

VIDEO_BY_CONTENT_TYPE = """<TimelineObject>
  <id>13600000000000000004</id>
  <username>wxid_friend_c</username>
  <createTime>1768478403</createTime>
  <contentDesc>视频（按 ContentObject 的类型判）</contentDesc>
  <ContentObject>
    <type>15</type>
    <mediaList>
      <media><type>2</type><url>http://mmsns.qpic.cn/mmsns/x.jpg</url></media>
    </mediaList>
  </ContentObject>
</TimelineObject>"""

WITH_LOCATION = """<TimelineObject>
  <id>13600000000000000005</id>
  <username>wxid_friend_c</username>
  <createTime>1768478404</createTime>
  <contentDesc>打卡</contentDesc>
  <location poiName="西湖" poiAddress="浙江省杭州市西湖区" city="杭州" country="中国"
            latitude="30.2461" longitude="120.1466" label="西湖风景名胜区"/>
  <ContentObject>
    <type>1</type>
    <mediaList/>
  </ContentObject>
</TimelineObject>"""

LOCATION_COARSE = """<TimelineObject>
  <id>13600000000000000006</id>
  <username>wxid_friend_c</username>
  <createTime>1768478405</createTime>
  <contentDesc>只标了城市</contentDesc>
  <location city="上海" latitude="" longitude=""/>
  <ContentObject><type>1</type><mediaList/></ContentObject>
</TimelineObject>"""

LINK = """<TimelineObject>
  <id>13600000000000000007</id>
  <username>wxid_friend_d</username>
  <createTime>1768478406</createTime>
  <contentDesc>一篇文章</contentDesc>
  <ContentObject>
    <type>7</type>
    <title>一篇文章</title>
    <mediaList/>
  </ContentObject>
</TimelineObject>"""

CONTENT_TYPE_3 = """<TimelineObject>
  <id>13600000000000000008</id>
  <username>wxid_friend_d</username>
  <createTime>1768478407</createTime>
  <contentDesc></contentDesc>
  <ContentObject>
    <type>3</type>
    <mediaList><media><type>2</type><url>http://mmsns.qpic.cn/mmsns/c3.jpg</url></media></mediaList>
  </ContentObject>
</TimelineObject>"""

CONTENT_TYPE_5 = """<TimelineObject>
  <id>13600000000000000009</id>
  <username>wxid_friend_d</username>
  <createTime>1768478408</createTime>
  <contentDesc>唱歌</contentDesc>
  <ContentObject><type>5</type><mediaList/></ContentObject>
</TimelineObject>"""

MALFORMED = "<TimelineObject><id>1</id><username>wxid_bad</unclosed>"

# 没有 `TimelineObject` 外壳（老格式 / 被截断的拷贝）：WeFlow 拿根节点当它
# （`obj = root.find("TimelineObject"); if obj is None: obj = root`）。
BARE_ROOT = """<sns>
  <id>13600000000000000009</id>
  <contentDesc>没有外壳</contentDesc>
  <username>wxid_bare</username>
  <createTime>1768478409</createTime>
</sns>"""


# ---------------------------------------------------------------------------
# 用例
# ---------------------------------------------------------------------------

def test_text_only():
    post = S.parse_post(101, "wxid_fallback", TEXT_ONLY)
    check(post is not None, "纯文字帖必须解析出来")
    check(post["tid"] == "101", "tid 用行里的值")
    check(post["id"] == "13600000000000000001", "id 取 XML 里的 id")
    check(post["username"] == "wxid_friend_a", "username 来自 XML")
    check(S.parse_post(101, "", TEXT_ONLY)["tid"] == "101", "tid 是行里的值（字符串）")
    check(post["createTime"] == 1768478400, "createTime 转成整数秒")
    check(post["contentDesc"] == "今天天气不错，出去走走。", "正文")
    check(post["type"] == 1, "纯文字 = 类型 1")
    check(post["media"] == [], "没有媒体")
    check(post["location"] is None, "没有位置时是 None（页面据此不画那一行）")
    print("ok: test_text_only")


def test_three_images():
    post = S.parse_post(102, "", THREE_IMAGES)
    check(post["type"] == 1 or post["type"] == 2, "图片帖不是视频")
    media = post["media"]
    check(len(media) == 3, "三张图都要留下（实际 %d）" % len(media))
    first = media[0]
    check(first["url"] == "http://mmsns.qpic.cn/mmsns/a1.jpg", "url 原样保留")
    check(first["thumb"].endswith("a1_t.jpg"), "thumb 原样保留")
    check(first["md5"] == "a" * 32, "url 上的 md5 属性")
    check(first["token"] == "t1" and first["key"] == "k1" and first["encIdx"] == "1",
          "token / key / enc_idx 取 url 优先")
    check(first["kind"] == "image", "type 2 是图片")
    # 2026-12-01 起：有远端地址的媒体是**可显示**的（走宿主转发去 CDN 取）。
    # 以前这条断言是 `cached is False`（那时只能画「未缓存」）。
    check(first["cached"] is True, "有 url 的图片应当可显示（%r）" % (first,))
    check(first["src"].startswith(S.SNS_MEDIA_SRC), "src 指向宿主转发路由（%r）" % (first["src"],))
    check(media[1]["token"] == "", "没有属性时给空串，不给 None")
    print("ok: test_three_images")


def test_video():
    post = S.parse_post(103, "", VIDEO)
    check(post["type"] == 15, "媒体里有 type 6 → 帖子类型 15（视频）")
    check(post["media"][0]["kind"] == "video", "那个媒体项是视频")
    # 视频同样走转发（封面图能显示；点开播放在页面侧还没做，这里只管"有没有地址可给"）。
    check(post["media"][0]["cached"] is True, "视频也应给出可取地址（%r）" % (post["media"][0],))
    check(post["media"][0]["src"].startswith(S.SNS_MEDIA_SRC), "视频的 src 同样指向转发路由")
    by_type = S.parse_post(104, "", VIDEO_BY_CONTENT_TYPE)
    check(by_type["type"] == 15, "ContentObject/type == 15 也是视频")
    print("ok: test_video")


def test_post_type_inference():
    check(S.post_type_of(1, set()) == 1, "文字 → 1")
    check(S.post_type_of(7, set()) == 7, "链接 → 7")
    check(S.post_type_of(3, {2}) == 3, "ContentObject/type 3 → 3")
    check(S.post_type_of(5, set()) == 5, "ContentObject/type 5 → 5")
    check(S.post_type_of(15, set()) == 15, "15 → 15")
    check(S.post_type_of(2, {6}) == 15, "媒体里有 type 6 → 15（压过其它分支）")
    check(S.post_type_of(2, {2}) == 1, "有图但既不是 3/5/7/15 → 1（WeFlow 同口径）")
    check(S.parse_post(105, "", LINK)["type"] == 7, "分享链接帖解析出类型 7")
    check(S.parse_post(106, "", CONTENT_TYPE_3)["type"] == 3, "type 3 的帖原样是 3")
    check(S.parse_post(107, "", CONTENT_TYPE_5)["type"] == 5, "type 5 的帖原样是 5")
    print("ok: test_post_type_inference")


def test_location():
    post = S.parse_post(105, "", WITH_LOCATION)
    loc = post["location"]
    check(loc is not None, "有 location 元素就要有位置")
    check(loc["poiName"] == "西湖", "poiName")
    check(loc["city"] == "杭州" and loc["country"] == "中国", "城市 / 国家")
    check(loc["latitude"] == 30.2461 and loc["longitude"] == 120.1466, "经纬度")
    coarse = S.parse_post(106, "", LOCATION_COARSE)
    check(coarse["location"] == {"city": "上海"}, "只有城市时不给 0,0（那是几内亚湾，不是「不知道」）")
    print("ok: test_location")


def test_malformed_is_none():
    check(S.parse_post(201, "", MALFORMED) is None, "坏 XML 必须回 None（由调用方计数）")
    check(S.parse_post(202, "", "") is None, "空正文也解析不出东西")
    check(S.parse_post(203, "", None) is None, "非字符串（NULL 列）也不能炸")
    bare = S.parse_post(204, "", BARE_ROOT)
    check(bare is not None and bare["username"] == "wxid_bare", "没有外壳时拿根节点当它")
    check(bare["contentDesc"] == "没有外壳", "裸根的正文")
    print("ok: test_malformed_is_none")


def test_fallback_values():
    post = S.parse_post(300, "wxid_from_row", TEXT_ONLY)
    check(post["username"] == "wxid_friend_a", "XML 里的 username 优先")
    empty_user = S.parse_post(
        301, "wxid_from_row", "<TimelineObject><createTime>1</createTime></TimelineObject>")
    check(empty_user["username"] == "wxid_from_row", "XML 没给 username 时用行里的 user_name")
    check(empty_user["id"] == "301", "没有 id 元素时 id 回落成 tid")
    print("ok: test_fallback_values")


INTERACTION_ROWS = [
    # feed_id, type, from_username, from_nickname, content, comment_id
    (101, 1, "wxid_friend_e", "小李", "", 0),
    (101, 2, "wxid_friend_f", "小王", "好看！", 9001),
    (101, 2, "wxid_friend_g", "", "", 9002),          # 空的评论（贴纸）不算一条
    (102, 1, "wxid_friend_e", "", "", 0),
    ("101", "2", "wxid_friend_h", "小周", "在哪儿拍的？", 9003),   # 字符串型 feed_id / type
]


def test_parse_interactions():
    inter = S.parse_interactions(INTERACTION_ROWS)
    check(set(inter) == {101, 102}, "按 feed_id 分组（字符串数字归一）")
    check(len(inter[101]["likes"]) == 1, "一个赞")
    check(len(inter[101]["comments"]) == 2, "空正文的评论不算（实际 %d）" % len(inter[101]["comments"]))
    check(inter[101]["comments"][0]["content"] == "好看！", "评论正文")
    check(inter[101]["comments"][0]["id"] == "9001", "评论 id")
    print("ok: test_parse_interactions")


def test_resolve_interactions():
    posts = [S.parse_post(101, "", TEXT_ONLY), S.parse_post(102, "", THREE_IMAGES)]
    inter = S.parse_interactions(INTERACTION_ROWS)
    names = {"wxid_friend_e": "老李", "wxid_friend_h": "周周"}
    page = S.interactions_for(posts, inter, names)
    check(page[0]["likes"] == ["老李"], "赞用通讯录显示名（实际 %r）" % page[0]["likes"])
    check([c["nickname"] for c in page[0]["comments"]] == ["小王", "周周"], "评论昵称：行内昵称 / 通讯录显示名")
    check(page[1]["likes"] == ["老李"] and page[1]["likes"] is not page[0]["likes"], "每帖自己的列表")
    check(posts[0]["likes"] == [], "不改入参（缓存里的那份不能被污染）")
    # 昵称拿不到时回落到 wxid，但**不编一个人名**
    bare = S.interactions_for([posts[1]], inter, {})
    check(bare[0]["likes"] == ["wxid_friend_e"], "没有通讯录名字时回落到 username")
    # 重复点赞只算一次（按 username）
    dup = S.parse_interactions([(101, 1, "wxid_x", "甲", "", 0), (101, 1, "wxid_x", "甲", "", 0)])
    check(S.resolve_interactions(posts[0], dup)["likes"] == ["甲"], "同一个人重复点赞只算一次")
    # 两个**不同的人**同名：一个人的赞不能被另一个人的名字吞掉（去重键是 username，不是昵称）。
    same_nick = S.parse_interactions([
        (101, 1, "wxid_m1", "小明", "", 0),
        (101, 1, "wxid_m2", "小明", "", 0),
    ])
    check(S.resolve_interactions(posts[0], same_nick)["likes"] == ["小明", "小明"],
          "同名不同人各算一个赞（实际 %r）" % S.resolve_interactions(posts[0], same_nick)["likes"])
    # 同一个人的两行（昵称与通讯录名都可能变），仍然只算一次
    one_person = S.parse_interactions([
        (101, 1, "wxid_m1", "小明", "", 0),
        (101, 1, "wxid_m1", "小明（新）", "", 0),
    ])
    check(S.resolve_interactions(posts[0], one_person)["likes"] == ["小明"],
          "同一个 username 的两行只算一次（按 username 去重）")
    print("ok: test_resolve_interactions")


def test_filter_and_page():
    posts = [S.parse_post(t, "", raw) for t, raw in (
        (1, TEXT_ONLY), (2, THREE_IMAGES), (3, VIDEO), (4, WITH_LOCATION))]
    by_user = S.filter_posts(posts, ["wxid_friend_b"])
    check(len(by_user) == 2 and all(p["username"] == "wxid_friend_b" for p in by_user), "按发布者筛")
    by_kw = S.filter_posts(posts, None, "天气")
    check(len(by_kw) == 1 and by_kw[0]["tid"] == "1", "关键词只看正文")
    case = S.parse_post(108, "", TEXT_ONLY.replace("今天天气不错", "Hello World"))
    check(S.filter_posts([case], None, "hello") == [case], "关键词大小写不敏感")
    check(S.filter_posts([case], None, "天气") == [], "换掉正文之后原来那个词就不该命中")
    ranged = S.filter_posts(posts, None, "", 1768478402, 1768478404)
    check([p["tid"] for p in ranged] == ["3", "4"], "时间范围是闭区间")
    ordered = S.sort_posts(posts)
    check([p["tid"] for p in ordered] == ["4", "3", "2", "1"], "时间倒序")
    # 分页在过滤之后
    page = S.page_posts(ordered, 1, 2)
    check([p["tid"] for p in page] == ["3", "2"], "offset / limit 作用在排好序的那份上")
    check(S.page_posts(ordered, 3, 20) == [ordered[3]], "最后一页")
    check(S.page_posts(ordered, 9, 20) == [], "越界是空页，不是错误")
    print("ok: test_filter_and_page")


def test_usernames():
    names = S.parse_usernames([("wxid_b",), ("wxid_a",), ("wxid_a",), ("",), (None,)])
    check(names == ["wxid_a", "wxid_b"], "去重、排序、丢空值（实际 %r）" % names)
    print("ok: test_usernames")


def test_judge_media_is_the_upgrade_point():
    """`judge_media` 是本文件里**唯一**的「媒体能不能显示」判定。

    2026-12-01 升级：它不再一律 `cached: False`，而是给出一条 **转发地址**
    （`/api/wechat-live/sns-media?url=<腾讯 CDN 地址>`）——朋友圈的图不在本机，
    但那个 CDN 地址不用鉴权就能取，由宿主侧的转发路由去取。

    这条用例守的是**当初那条升级约定**，它仍然成立：
      - 字段名必须是 `src`（写 `file` 不会报错，但页面会拿到 `cached: true` 却没有地址，
        每一块砖照样「未缓存」——「一处升级」就静默失效了）；
      - **不许编造本地文件路径**：`src` 必须指向宿主自己的转发路由（同源），
        不能是 `file://`，也不能直接把腾讯的地址丢给页面。
    """
    item = {"url": "http://szmmsns.qpic.cn/mmsns/abc/0", "thumb": "http://szmmsns.qpic.cn/mmsns/abc/150", "md5": "a" * 32}
    verdict = S.judge_media(item)
    check(verdict.get("cached") is True, "有远端地址时应当说可显示（实际 %r）" % (verdict,))
    check("src" in verdict, "必须给 src（页面只认这个字段名）")
    src_value = verdict["src"]
    check(src_value.startswith(S.SNS_MEDIA_SRC + "?url="),
          "src 必须指向宿主自己的转发路由（实际 %r）" % (src_value,))
    check("file://" not in src_value, "不许编造本地文件路径")
    # 同源：地址必须以宿主的路径开头（编码后 qpic.cn 仍会出现在查询串里，那是**数据**，
    # 不是页面的目标地址——所以判据是「开头是不是我们的路径」，而不是「里面有没有腾讯域名」）。
    check(not src_value.startswith("http"),
          "页面拿到的必须是同源地址，不能以 http(s) 开头（实际 %r）" % (src_value,))
    # 编码要正确：原始地址被百分号编码后整段塞进查询串。
    check("%3A%2F%2F" in src_value, "远端地址要整体编码（%r）" % (src_value,))

    # 什么地址都没有：照实说不能显示。
    check(S.judge_media({}) == {"cached": False}, "没有任何地址时如实说没有")
    # 只有缩略图也能看（退一步用 thumb）。
    thumb_only = S.judge_media({"thumb": "http://x.qpic.cn/t/1"})
    check(thumb_only.get("cached") is True, "只有 thumb 时也应可显示")

    src = open(os.path.join(HERE, "vyra_sns.py"), encoding="utf-8").read()
    check("def judge_media(" in src, "升级点必须在（后续任务只改这一个函数）")
    doc = src[src.index("def judge_media("):src.index("def _media_items")]
    check('"src"' in doc, "judge_media 的文档必须写升级后的字段名 src")
    check('"file"' not in doc, "文档里不该再出现 file（页面只认 src，写 file 等于悄悄不生效）")
    print("ok: test_judge_media_is_the_upgrade_point")


def main():
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
    print("SNS TEST OK")
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
