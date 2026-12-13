"""闲鱼关键词快照采集器（数据层）。

每条关键词调一次 goofish-cli 搜索（沿用 ~/.goofish-cli 登录态），
把结构化结果按天追加到 snapshots 里，供后续算趋势。

可选：对筛出来的高想要商品再补抓一次详情（item get），把完整 description 拿回来。
搜索结果页只给标题摘要（常见 100-150 字），详情页才有 300-1000 字的分模块介绍。
写方案时要仿写真实写法，光看摘要学不到东西，所以这个开关默认开。

前置条件（插件 README 里也写了）：
  1. 装了 uv
  2. 用 goofish-cli 扫码登录过一次闲鱼（cookie 存在 ~/.goofish-cli/cookies.json）
  3. 浏览器通道默认 msedge；没装 Edge 就设 GOOFISH_BROWSER_CHANNEL=chrome

用法：
    uv run --with goofish-cli python collect.py 抖音下载 小红书下载
    uv run --with goofish-cli python collect.py --file keywords.txt --limit 30
    uv run --with goofish-cli python collect.py --data-dir /path/to/data 关键词
    uv run --with goofish-cli python collect.py --no-detail 关键词     # 只搜不抓详情，快

输出目录优先级：--data-dir 参数 > XIANYU_DATA_DIR 环境变量 > 脚本同级 data/
"""
from __future__ import annotations

import json
import os
import re
import statistics
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEARCH_SCRIPT = HERE / "search_test.py"

# 每个关键词最多抓几条详情。抓一条要几秒，30 条全抓会把一轮拖到几分钟，
# 而写方案只需要几条最好的范本，所以只抓想要数最高的前 N 条。
DETAIL_TOP_N = 6


def _resolve_data_dir(argv: list[str]) -> Path:
    """数据目录：优先 --data-dir，其次环境变量，最后脚本同级 data/。"""
    if "--data-dir" in argv:
        i = argv.index("--data-dir")
        if i + 1 < len(argv):
            p = Path(argv[i + 1]).expanduser()
            del argv[i : i + 2]
            return p
    env = os.environ.get("XIANYU_DATA_DIR", "").strip()
    if env:
        return Path(env).expanduser()
    return HERE / "data"


_ARGS = [a for a in sys.argv[1:]]
DATA_DIR = _resolve_data_dir(_ARGS)
DATA_DIR.mkdir(parents=True, exist_ok=True)

TODAY = datetime.now().strftime("%Y-%m-%d")
OUT = DATA_DIR / f"snapshots-{TODAY}.jsonl"


def _parse(price: str | None) -> float | None:
    if not price:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)", str(price).replace(",", ""))
    return float(m.group(1)) if m else None


def _want(text: str | None) -> int | None:
    if not text:
        return None
    m = re.search(r"(\d+)\s*人想要", str(text))
    return int(m.group(1)) if m else None


def item_detail(item_id: str, timeout: int = 60) -> dict | None:
    """抓一次商品详情，拿完整 description。

    失败返回 None，不影响主流程——详情只是锦上添花，
    拿不到就还是用搜索结果的标题摘要。
    """
    try:
        proc = subprocess.run(
            ["uv", "run", "--with", "goofish-cli", "goofish", "item", "get", str(item_id), "--format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env={**os.environ, "NO_COLOR": "1", "PYTHONIOENCODING": "utf-8"},
        )
    except subprocess.TimeoutExpired:
        return None
    except Exception:  # noqa: BLE001
        return None

    out = (proc.stdout or "").strip()
    start = out.find("{")
    if start < 0:
        return None
    try:
        j = json.loads(out[start:])
    except json.JSONDecodeError:
        return None
    if not isinstance(j, dict):
        return None
    desc = j.get("description") or ""
    return {
        "item_id": str(j.get("item_id") or item_id),
        "description": str(desc),
        "category": j.get("category") or "",
        "seller_nick": j.get("seller_nick") or "",
        "location": j.get("location") or "",
        "status": j.get("status") or "",
    }


def _want_of(item: dict) -> int:
    w = _want(item.get("extra") or "")
    return w if w is not None else 0


# 平台词：所有商品标题都可能带，不能作为「同类」依据
_PLATFORM = ("闲鱼", "淘宝", "拼多多", "抖音", "快手", "小红书")


def _keyword_cores(keyword: str) -> list[str]:
    """把关键词拆成判据词元。

    返回两类：
      - 强判据：去掉平台词后 ≥3 字的（「自动发货」「数据分析」），命中即可判同类
      - 弱判据：去掉平台词后只剩 2 字的（「闲鱼客服」→「客服」），
        必须和平台词同时出现才算——因为微博充值商品的正文里一句
        「不用联系客服」就能命中，单看 2 字词会放进一堆无关商品。
    """
    parts = [p for p in re.split(r"[、，,/\s|]+", keyword) if len(p) >= 2] or [keyword]
    cores = []
    for p in parts:
        core = p
        for w in _PLATFORM:
            core = core.replace(w, "")
        if len(core) >= 3:
            cores.append(core)
        if len(p) >= 3:
            # 原词也保留：标题确实可能写全称
            cores.append(p)
    return cores


def _weak_cores(keyword: str) -> list[str]:
    """弱判据：去掉平台词后剩 2 字的词。"""
    parts = [p for p in re.split(r"[、，,/\s|]+", keyword) if len(p) >= 2] or [keyword]
    out = []
    for p in parts:
        core = p
        for w in _PLATFORM:
            core = core.replace(w, "")
        if len(core) == 2:
            out.append(core)
    return out


def is_related(title: str, keyword: str) -> bool:
    """标题是不是真的在卖这个关键词的东西。

    搜「闲鱼客服」会搜出大量微博会员、KFC 券这种高热商品——它们的标题里
    既没有「闲鱼客服」，也没有「闲鱼」+「客服」同现，只是正文里顺带提过
    「联系客服」。如果不筛就去抓详情，抓回来的全是无关文案。
    """
    t = str(title or "")

    # 强判据：命中即可
    for term in _keyword_cores(keyword):
        if term in t:
            return True

    # 弱判据：2 字核心词必须出现在标题**前段**（商品名位置）+ 平台词同现。
    #
    # 为什么限定前段：微博充值商品的标题是
    #   「【直充秒到】新浪微博vip会员月卡30天 微博会员…填微博昵称充值！」
    # 正文里那句「不用联系客服」说的恰恰是「不用找卖家客服」，
    # 跟「闲鱼客服工具」意思相反。只看「含客服」会把整页无关商品放进来。
    # 商品名通常写在最前面，所以用前 15 字判断。
    weak = _weak_cores(keyword)
    if weak:
        head = t[:15]
        has_platform = any(w in t for w in _PLATFORM)
        has_weak = any(w in head for w in weak)
        if has_platform and has_weak:
            return True

    return False


def enrich_details(payload: dict, keyword: str = "", top_n: int = DETAIL_TOP_N) -> dict:
    """给「相关且想要数高」的前 N 条补上详情 description。

    先按 is_related 筛掉无关商品，再按想要数排序——
    否则抓回来的是微博充值、KFC 券那种 600 字的无关长文，学了反而有害。
    """
    items = payload.get("items") or []
    if not items:
        return {"fetched": 0, "failed": 0, "skipped": 0}

    pool = [i for i in items if i.get("item_id")]
    related = [i for i in pool if is_related(i.get("title") or "", keyword)]
    skipped = len(pool) - len(related)
    # 同类商品太少时退回全部，避免抓不到详情
    use = related if len(related) >= 2 else pool

    ranked = sorted(
        use,
        key=lambda i: (_want_of(i), len(str(i.get("title") or ""))),
        reverse=True,
    )[:top_n]

    fetched = failed = 0
    for it in ranked:
        d = item_detail(it["item_id"])
        if not d or not d["description"]:
            failed += 1
            continue
        # 详情描述通常以标题开头，重复的部分去掉，只留正文增量
        desc = d["description"]
        title = str(it.get("title") or "")
        if title and desc.startswith(title):
            desc = desc[len(title):].lstrip()
        it["description"] = desc.strip()
        it["category"] = d["category"]
        it["detail_fetched"] = True
        fetched += 1

    payload["items"] = items
    return {"fetched": fetched, "failed": failed, "skipped": skipped}


def search_one(keyword: str, limit: int = 30, timeout: int = 240) -> dict:
    started = time.time()
    proc = subprocess.run(
        ["uv", "run", "--with", "goofish-cli", "python", str(SEARCH_SCRIPT), keyword, str(limit)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        env={**__import__("os").environ, "NO_COLOR": "1", "PYTHONIOENCODING": "utf-8"},
    )
    out = proc.stdout or ""
    start = out.find("{")
    if start < 0:
        raise RuntimeError(f"没有拿到 JSON：{(proc.stderr or '')[-400:]}")
    # 取最后一个完整 JSON 对象
    payload = json.loads(out[start:])
    payload["_elapsed_s"] = round(time.time() - started, 1)
    payload["_keyword"] = keyword
    payload["_ts"] = datetime.now().isoformat(timespec="seconds")
    return payload


def summarize(keyword: str, payload: dict) -> dict:
    items = payload.get("items") or []
    prices = [p for p in (_parse(i.get("price")) for i in items) if p is not None]
    wants = [w for w in (_want(i.get("extra") or "") for i in items) if w is not None]
    return {
        "keyword": keyword,
        "match_count": payload.get("reported_match_count"),
        "sampled": len(items),
        "price_min": min(prices) if prices else None,
        "price_median": round(statistics.median(prices), 2) if prices else None,
        "price_max": max(prices) if prices else None,
        "want_total": sum(wants),
        "elapsed_s": payload.get("_elapsed_s"),
    }


def main() -> None:
    args = list(_ARGS)
    limit = 30
    if "--limit" in args:
        i = args.index("--limit")
        limit = int(args[i + 1])
        del args[i : i + 2]

    # 详情抓取默认开；--no-detail 关掉（只要快照趋势时用，搜一轮 8 秒）
    want_detail = True
    if "--no-detail" in args:
        args.remove("--no-detail")
        want_detail = False
    top_n = DETAIL_TOP_N
    if "--detail-top" in args:
        i = args.index("--detail-top")
        top_n = int(args[i + 1])
        del args[i : i + 2]

    keywords: list[str] = []
    if "--file" in args:
        path = Path(args[args.index("--file") + 1])
        keywords = [ln.strip() for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    else:
        keywords = [a for a in args if not a.startswith("--")]

    rows = []
    with OUT.open("a", encoding="utf-8") as fh:
        for kw in keywords:
            try:
                payload = search_one(kw, limit)
            except Exception as exc:  # noqa: BLE001
                print(f"[FAIL] {kw}: {exc}")
                continue

            detail_note = ""
            if want_detail:
                d = enrich_details(payload, kw, top_n)
                detail_note = f" | 详情 {d['fetched']} 条"
                if d["failed"]:
                    detail_note += f"（{d['failed']} 条失败）"

            fh.write(json.dumps({"_kind": "search", **payload}, ensure_ascii=False) + "\n")
            row = summarize(kw, payload)
            rows.append(row)
            print(
                f"[OK] {row['keyword']:<12} 匹配 {row['match_count']} 条 | 取样 {row['sampled']} | "
                f"价 {row['price_min']}-{row['price_max']} 中位 {row['price_median']} | "
                f"想要合计 {row['want_total']} | {row['elapsed_s']}s{detail_note}"
            )

    print(f"\n落盘：{OUT}")
    if rows:
        print(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
