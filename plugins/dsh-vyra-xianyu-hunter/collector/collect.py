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

多账号（防风控）：
  账号归档在 ~/.goofish-cli/accounts/<unb>.json，由插件「账号」页扫码产出。
  采集时默认按健康度轮换，每个关键词换一个账号，同账号之间加 8~15 秒随机间隔；
  命中风控的账号自动冷却 30 分钟并换下一个账号重试。

用法：
    uv run --with goofish-cli python collect.py 抖音下载 小红书下载
    uv run --with goofish-cli python collect.py --file keywords.txt --limit 30
    uv run --with goofish-cli python collect.py --data-dir /path/to/data 关键词
    uv run --with goofish-cli python collect.py --no-detail 关键词     # 只搜不抓详情，快
    uv run --with goofish-cli python collect.py --account 2221xxxx 关键词   # 固定单账号
    uv run --with goofish-cli python collect.py --gap 10-20 --daily-limit 30 关键词
    uv run --with goofish-cli python collect.py --no-rotate 关键词    # 关掉轮换

输出目录优先级：--data-dir 参数 > XIANYU_DATA_DIR 环境变量 > 脚本同级 data/
"""
from __future__ import annotations

import json
import os
import random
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


def split_search_title(raw: str | None) -> tuple[str, str]:
    """闲鱼搜索结果把「标题 + 简介摘要」拼在同一个 title 字段里。

    平台标题上限 30 字，搜索卡片用空格把标题和简介摘要接在一起；
    在标题可能结束的位置切开，返回 (标题, 简介摘要)，避免界面把两段混在一起。
    详情接口会返回精确标题，抓过详情的商品会在 enrich_details 里再校正一次。
    """
    text = str(raw or "").strip()
    if not text:
        return "", ""
    # 分隔空格一定落在标题之后；标题最长 30 字
    max_cut = min(30, len(text) - 1)
    cut = None
    for i in range(1, max_cut + 1):
        if text[i] == " " and len(text[:i].strip()) >= 4:
            cut = i
            break
    if cut is None:
        sp = text.rfind(" ", 1, max_cut + 1)
        if sp > 0:
            cut = sp
        elif len(text) > 30:
            return text[:30].strip(), text[30:].strip()
        else:
            return text, ""
    title = text[:cut].strip()
    summary = text[cut + 1 :].strip()
    if summary.endswith("..."):
        summary = summary[:-3].rstrip()
    return title, summary


def item_detail(item_id: str, timeout: int = 60, cookie_path: str | None = None) -> dict | None:
    """抓一次商品详情，拿完整 description。

    失败返回 None，不影响主流程——详情只是锦上添花，
    拿不到就还是用搜索结果的标题摘要。
    """
    env = {**os.environ, "NO_COLOR": "1", "PYTHONIOENCODING": "utf-8"}
    if cookie_path:
        env["GOOFISH_COOKIES_PATH"] = str(cookie_path)
    try:
        proc = subprocess.run(
            ["uv", "run", "--with", "goofish-cli", "goofish", "item", "get", str(item_id), "--format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=env,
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
        "title": str(j.get("title") or ""),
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


def enrich_details(payload: dict, keyword: str = "", top_n: int = DETAIL_TOP_N,
                   cookie_path: str | None = None) -> dict:
    """给「相关且想要数高」的前 N 条补上详情 description。

    先按 is_related 筛掉无关商品，再按想要数排序——
    否则抓回来的是微博充值、KFC 券那种 600 字的无关长文，学了反而有害。

    cookie_path 与搜索用同一个账号，保持会话一致（换账号抓详情会让
    同一轮采集在平台侧呈现成「两个账号交替访问同一批商品」，更像机器）。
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
        d = item_detail(it["item_id"], cookie_path=cookie_path)
        if not d or not d["description"]:
            failed += 1
            continue
        # 详情 description 开头内嵌了标题（titleDescSeparate=false），
        # 用详情接口返回的精确标题把标题和正文拆开，去掉开头重复的标题。
        title = str(d.get("title") or "").strip()
        desc = d["description"]
        if title:
            old_summary = str(it.get("summary") or "").strip()
            combined = " ".join(x for x in (str(it.get("title") or "").strip(), old_summary) if x)
            it["title"] = title
            if combined.startswith(title):
                rest = combined[len(title):].strip()
                if rest:
                    it["summary"] = rest
        else:
            title = str(it.get("title") or "")
        if title and desc.startswith(title):
            desc = desc[len(title):].lstrip()
        it["description"] = desc.strip()
        it["category"] = d["category"]
        it["detail_fetched"] = True
        fetched += 1

    payload["items"] = items
    return {"fetched": fetched, "failed": failed, "skipped": skipped}


def search_one(keyword: str, limit: int = 30, timeout: int = 240, cookie_path: str | None = None) -> dict:
    started = time.time()
    env = {
        **__import__("os").environ,
        "NO_COLOR": "1",
        "PYTHONIOENCODING": "utf-8",
        "GOOFISH_NO_CHROME_BOOTSTRAP": "1",
    }
    # 多账号：goofish-cli 的 resolve_cookie_path 会优先读 GOOFISH_COOKIES_PATH，
    # 指向 accounts/<unb>.json 就能用指定账号搜，不碰全局登录态。
    if cookie_path:
        env["GOOFISH_COOKIES_PATH"] = str(cookie_path)
    proc = subprocess.run(
        ["uv", "run", "--with", "goofish-cli", "python", str(SEARCH_SCRIPT), keyword, str(limit)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        env=env,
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


# ───────────────────────── 账号池与轮换 ─────────────────────────
#
# 目的：单账号连续搜 10 个词最容易触发风控。账号池把请求分散到 N 个账号，
# 每个账号的实际请求频率降到 1/N，并在同账号两次请求之间加随机间隔。
#
# 关键机制：goofish-cli 的 resolve_cookie_path 优先读 GOOFISH_COOKIES_PATH，
# 所以给子进程指一个 accounts/<unb>.json 就能用那个账号跑，不动全局登录态。

GOOFISH_HOME = Path(os.environ.get("GOOFISH_HOME", str(Path.home() / ".goofish-cli")))
ACCOUNTS_DIR = GOOFISH_HOME / "accounts"
ACTIVE_COOKIE = GOOFISH_HOME / "cookies.json"
# 账号健康度状态（冷却、当日用量）落在数据目录，跟快照同源，换机器能一起带走
ACCOUNT_STATE = DATA_DIR / "accounts-state.json"


def _load_account_state() -> dict:
    try:
        return json.loads(ACCOUNT_STATE.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {}


def _save_account_state(state: dict) -> None:
    try:
        ACCOUNT_STATE.parent.mkdir(parents=True, exist_ok=True)
        ACCOUNT_STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception as exc:  # noqa: BLE001
        print(f"[WARN] 账号状态落盘失败：{exc}", file=sys.stderr)


def list_accounts() -> list[dict]:
    """列出可用的账号。没有任何归档时，退化成「全局登录态」单个账号。

    兜底账号的 unb 取「当前全局登录态的真实 unb」：健康度按真实账号记，
    而不是记成 default —— 否则归档过一次之后，default 的用量统计就断了。
    全局 cookie 是加密的，读不出 unb 时才真正退回 default。
    """
    out: list[dict] = []
    if ACCOUNTS_DIR.is_dir():
        for f in sorted(ACCOUNTS_DIR.glob("*.json")):
            if f.name.endswith(".meta.json"):
                continue
            unb = f.stem
            nick = ""
            meta = f.with_name(f"{unb}.meta.json")
            if meta.exists():
                try:
                    nick = str(json.loads(meta.read_text(encoding="utf-8")).get("tracknick") or "")
                except Exception:  # noqa: BLE001
                    pass
            out.append({"unb": unb, "nick": nick, "cookie": str(f)})
    if not out and ACTIVE_COOKIE.exists():
        unb, nick = "default", "全局登录态"
        try:
            from goofish_cli.core.crypto import decrypt_cookies  # noqa: PLC0415
            data = decrypt_cookies(ACTIVE_COOKIE.read_bytes())
            if isinstance(data, list):
                for it in data:
                    if str(it.get("name") or "") == "unb":
                        unb = str(it.get("value") or unb)
                    elif str(it.get("name") or "") == "tracknick":
                        nick = str(it.get("value") or nick)
        except Exception:  # noqa: BLE001
            # 读不出真实 unb（没装 goofish-cli/解密失败）就保留 default
            pass
        out.append({"unb": unb, "nick": nick, "cookie": str(ACTIVE_COOKIE)})
    return out


def _pick_accounts(state: dict, daily_limit: int) -> list[dict]:
    """按健康度挑出今天还能用的账号。

    排序：约等于「预计消耗量」= 今日用量 / 成功率，最小的先上——
    既把请求均摊到各账号（轮询，降低单账号频率），又不会让刚失败过的
    账号被立刻反复使用。冷却中的、日限额用完的直接排除。
    """
    accts = list_accounts()
    now = time.time()
    today = datetime.now().strftime("%Y-%m-%d")
    usable = []
    for a in accts:
        st = state.get(a["unb"], {})
        if st.get("day") != today:
            st = {"day": today, "used": 0, "ok": 0, "fail": 0}
            state[a["unb"]] = st
        if st.get("used", 0) >= daily_limit:
            continue
        cool_until = float(st.get("coolUntil") or 0)
        if cool_until > now:
            continue
        total = st.get("ok", 0) + st.get("fail", 0)
        rate = (st.get("ok", 0) / total) if total else 1.0
        used = int(st.get("used", 0))
        usable.append({**a, "_state": st, "_rate": rate, "_score": used / max(rate, 0.2)})
    usable.sort(key=lambda x: (x["_score"], int(x["_state"].get("used", 0)), x["unb"]))
    return usable


def _next_account(state: dict, daily_limit: int, exclude: set[str] | None = None) -> dict | None:
    """动态挑下一个账号：每次基于最新的健康度/冷却重新计算。"""
    skip = exclude or set()
    for a in _pick_accounts(state, daily_limit):
        if a["unb"] not in skip:
            return a
    return None


def _wait_account_gap(state: dict, unb: str, gap_min: float, gap_max: float) -> None:
    """同账号两次采集之间至少间隔一个随机值（跨进程生效）。

    collect.js 通常一个对象起一次 collect.py，内存里的 sleep 管不到下一次，
    所以 lastUsedAt 落在 accounts-state.json 里，下一次启动也能算出该等多久。
    """
    if gap_max <= 0:
        return
    st = state.get(unb) or {}
    last = float(st.get("lastUsedAt") or 0)
    if last <= 0:
        return
    want = random.uniform(max(0.0, gap_min), max(0.0, gap_max))
    left = want - (time.time() - last)
    if left > 0:
        time.sleep(left)


def _payload_is_risk(payload) -> bool:
    """search_test.py 把错误写进 JSON 而不是抛异常时，也要认出风控。"""
    if not isinstance(payload, dict):
        return False
    err = payload.get("error")
    if err and _is_risk_control(err):
        return True
    if payload.get("ok") is False:
        return _is_risk_control(json.dumps(payload, ensure_ascii=False))
    return False


def _mark(state: dict, unb: str, ok: bool, cooldown_min: int) -> None:
    today = datetime.now().strftime("%Y-%m-%d")
    st = state.get(unb)
    if not isinstance(st, dict) or st.get("day") != today:
        st = {"day": today, "used": 0, "ok": 0, "fail": 0}
        state[unb] = st
    now = time.time()
    st["used"] = int(st.get("used", 0)) + 1
    st["lastUsedAt"] = now
    if ok:
        st["ok"] = int(st.get("ok", 0)) + 1
        st["lastOk"] = datetime.now().isoformat(timespec="seconds")
    else:
        st["fail"] = int(st.get("fail", 0)) + 1
        st["lastFail"] = datetime.now().isoformat(timespec="seconds")
        if cooldown_min > 0:
            st["coolUntil"] = now + cooldown_min * 60


def _is_risk_control(payload_or_err) -> bool:
    """判断这次失败是不是风控。命中即把账号打进冷却，别继续糟蹋它。"""
    text = str(payload_or_err or "")
    marks = ("rgv587", "滑块", "验证", "风控", "RGV587_ERROR", "FAIL_SYS", "被挤爆", "访问被拒绝")
    return any(m in text for m in marks)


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

    # 多账号轮换参数
    rotate = "--no-rotate" not in args
    if not rotate:
        args.remove("--no-rotate")
    gap_min, gap_max = 8, 15
    if "--gap" in args:
        i = args.index("--gap")
        try:
            a, b = str(args[i + 1]).split("-", 1)
            gap_min, gap_max = max(0, int(a)), max(0, int(b))
            if gap_max < gap_min:
                gap_min, gap_max = gap_max, gap_min
        except Exception:  # noqa: BLE001
            print(f"[WARN] --gap 格式应为 8-15，忽略", file=sys.stderr)
        del args[i : i + 2]
    daily_limit = 50
    if "--daily-limit" in args:
        i = args.index("--daily-limit")
        daily_limit = int(args[i + 1])
        del args[i : i + 2]
    cooldown_min = 30
    if "--cooldown" in args:
        i = args.index("--cooldown")
        cooldown_min = int(args[i + 1])
        del args[i : i + 2]
    # 强制指定单账号（调试用）
    force_unb = None
    if "--account" in args:
        i = args.index("--account")
        force_unb = str(args[i + 1])
        del args[i : i + 2]
        rotate = False

    keywords: list[str] = []
    if "--file" in args:
        path = Path(args[args.index("--file") + 1])
        keywords = [ln.strip() for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    else:
        keywords = [a for a in args if not a.startswith("--")]

    state = _load_account_state()
    pool = _pick_accounts(state, daily_limit)
    if force_unb:
        hit = [a for a in list_accounts() if a["unb"] == force_unb]
        if not hit:
            print(f"[FAIL] 找不到账号 {force_unb}", file=sys.stderr)
            return
        pool = hit
        rotate = False
    if not pool:
        print("[FAIL] 没有可用账号：可能全部冷却中/日限额用完/未登录。"
              "去「账号」页扫码添加，或等冷却结束。", file=sys.stderr)
        return

    print(f"[pool] {len(pool)} 个可用账号：{', '.join(a['unb'] for a in pool)}"
          f"{'（轮换）' if rotate else '（固定）'}", file=sys.stderr)

    rows = []
    with OUT.open("a", encoding="utf-8") as fh:
        for kw in keywords:
            # 每个关键词都重新按最新健康度挑账号（真正的轮询）；
            # 固定单账号（--account / --no-rotate）则一直用 pool[0]。
            acct = _next_account(state, daily_limit) if rotate else pool[0]
            if acct is None:
                print(f"[FAIL] {kw} · 没有可用账号（全部冷却中或日限额用完）")
                continue

            if rotate:
                _wait_account_gap(state, acct["unb"], gap_min, gap_max)

            try:
                payload = search_one(kw, limit, cookie_path=acct["cookie"])
                if _payload_is_risk(payload):
                    raise RuntimeError(str(payload.get("error") or "风控"))
            except Exception as exc:  # noqa: BLE001
                risk = _is_risk_control(exc)
                _mark(state, acct["unb"], False, cooldown_min if risk else 0)
                _save_account_state(state)
                tag = "风控，账号已冷却" if risk else "失败"
                print(f"[FAIL] {kw} @ {acct['unb']}（{tag}）：{exc}")
                # 风控后换下一个「当前仍可用」的账号重试一次（不会挑到刚冷却的）
                alt = _next_account(state, daily_limit, exclude={acct["unb"]}) if risk and rotate else None
                if alt is None:
                    continue
                _wait_account_gap(state, alt["unb"], gap_min, gap_max)
                try:
                    payload = search_one(kw, limit, cookie_path=alt["cookie"])
                    if _payload_is_risk(payload):
                        raise RuntimeError(str(payload.get("error") or "风控"))
                    acct = alt
                    print(f"[RETRY] {kw} 换成 {alt['unb']} 成功")
                except Exception as exc2:  # noqa: BLE001
                    risk2 = _is_risk_control(exc2)
                    _mark(state, alt["unb"], False, cooldown_min if risk2 else 0)
                    _save_account_state(state)
                    print(f"[FAIL] 重试也失败：{exc2}")
                    continue

            _mark(state, acct["unb"], True, cooldown_min)
            _save_account_state(state)

            # 搜索接口的 title 是「标题 + 简介摘要」拼在一起的，入库前先拆开。
            # 之后 enrich_details 抓到详情会用详情接口的精确标题覆盖 title。
            for it in payload.get("items") or []:
                title, summary = split_search_title(it.get("title"))
                it["title"] = title
                it["summary"] = summary

            detail_note = ""
            if want_detail:
                d = enrich_details(payload, kw, top_n, cookie_path=acct["cookie"])
                detail_note = f" | 详情 {d['fetched']} 条"
                if d["failed"]:
                    detail_note += f"（{d['failed']} 条失败）"

            fh.write(json.dumps({"_kind": "search", "_account": acct["unb"], **payload},
                                ensure_ascii=False) + "\n")
            row = summarize(kw, payload)
            row["account"] = acct["unb"]
            rows.append(row)
            print(
                f"[OK] {row['keyword']:<12} @ {acct['unb']:<14} 匹配 {row['match_count']} | "
                f"取样 {row['sampled']} | 价 {row['price_min']}-{row['price_max']} "
                f"中位 {row['price_median']} | 想要 {row['want_total']} | {row['elapsed_s']}s{detail_note}"
            )

    print(f"\n落盘：{OUT}")
    if rows:
        print(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
