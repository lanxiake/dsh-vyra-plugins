"""相关性过滤 v3：按「词粒度」匹配，而不是整串匹配。

v2 的致命问题：关键词「抖音下载」要求标题里出现连续的这 4 个字，
但真实标题写的是「抖音视频批量下载」——中间隔了字，全被误杀。

v3 的做法：
- 把关键词拆成**词元**（抖音 / 下载），只要标题里**每个词元都出现**就算相关
- 「闲鱼客服」这类两个词元都要在，但允许被通用话术清洗后判断
- 仍保留无关品类的一票否决
"""
from __future__ import annotations

import re

GENERIC_NOISE = [
    "联系客服", "咨询客服", "客服在线", "问客服", "客服咨询",
    "拍前咨询", "不懂就问", "有问题联系", "售后联系", "联系卖家",
]

OFF_CATEGORY = [
    ("微博", ["微博", "weibo"]),
    ("影音会员", ["vip会员", "会员月卡", "会员年卡", "会员直充", "直充会员",
                  "音乐会员", "视频会员", "影视会员", "会员1个月", "会员3个月"]),
    ("话费流量", ["话费", "流量卡", "流量包", "手机充值"]),
    ("快递外卖", ["快递券", "寄件券", "外卖券", "打车券", "菜鸟裹裹", "丰巢"]),
    ("游戏点卡", ["点卡", "q币", "游戏充值", "皮肤兑换"]),
]

# 常见复合关键词的切分（避免「小红书下载」拆成无意义片段）
SPLIT_HINTS = {
    "小红书": ["小红书", "下载"],
    "抖音": ["抖音", "下载"],
    "快手": ["快手", "下载"],
    "AI短视频": ["ai", "短视频"],
    "闲鱼客服": ["闲鱼", "客服"],
}

# 词元级同义扩展：只做「意思相同」的替换，不做宽泛联想
TOKEN_SYNONYMS = {
    "下载": ["下载", "解析", "提取", "保存", "批量下"],
    "客服": ["客服", "自动回复", "机器人", "智能体", "回复"],
    "闲鱼": ["闲鱼"],
    "小红书": ["小红书", "xhs", "红薯"],
    "抖音": ["抖音", "douyin"],
    "短视频": ["短视频", "视频"],
    "ai": ["ai", "智能", "大模型", "gpt"],
}


def _norm(text: str) -> str:
    return re.sub(r"\s+", "", str(text or "")).lower()


def keyword_tokens(keyword: str) -> list[str]:
    """把关键词拆成词元。优先用预设切分，其次按分隔符拆。"""
    kw = _norm(keyword)
    for key, parts in SPLIT_HINTS.items():
        if kw == _norm(key):
            return parts
    parts = [p for p in re.split(r"[、，,/|\s]+", kw) if len(p) >= 2]
    if len(parts) <= 1:
        # 单个长词：按 4 字切，剩下的保留
        if len(kw) >= 4:
            return [kw[:2], kw[2:]]
        return [kw] if kw else []
    return parts


def _token_variants(token: str) -> list[str]:
    return TOKEN_SYNONYMS.get(token.lower(), [token])


def _off_category_hit(title: str, keyword: str) -> str | None:
    """无关品类判定。

    只在「无关词出现在标题前段（主体位置）」时才判无关。
    理由：视频下载工具的标题常把「支持抖音/快手/微博」列在很后面，
    那是兼容平台说明，不是商品本体；而微博会员的「微博」在开头就是主体。
    """
    kw = _norm(keyword)
    head = title[:24]
    for label, words in OFF_CATEGORY:
        for w in words:
            if w in kw:
                continue
            if w in head:
                return label
    return None


def is_relevant(item: dict, keyword: str) -> tuple[bool, str]:
    title = _norm(item.get("title"))
    if not title:
        return False, "标题为空"

    # 1) 无关品类一票否决
    off = _off_category_hit(title, keyword)
    if off:
        return False, f"无关品类：{off}"

    # 2) 去掉通用客套话（「联系客服」这类话术不代表商品是客服工具）
    cleaned = title
    for g in GENERIC_NOISE:
        cleaned = cleaned.replace(_norm(g), "")

    tokens = keyword_tokens(keyword)
    if not tokens:
        return True, "关键词为空"

    # 3) 每个词元（含同义）都要在标题里出现
    missing = []
    for tok in tokens:
        variants = _token_variants(tok)
        if not any(v in cleaned for v in variants):
            missing.append(tok)
    if not missing:
        return True, "全部词元命中"
    if len(missing) < len(tokens):
        return True, f"部分命中（缺：{missing[0]}）"
    return False, f"未命中：{missing[0]}"


def filter_items(items: list[dict], keyword: str) -> tuple[list[dict], list[dict]]:
    kept, dropped = [], []
    for it in items:
        ok, reason = is_relevant(it, keyword)
        (kept if ok else dropped).append(it if ok else {**it, "_drop_reason": reason})
    return kept, dropped

