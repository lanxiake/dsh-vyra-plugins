"""闲鱼关键词快照采集器（数据层）。

每条关键词调一次 goofish-cli 搜索（沿用 ~/.goofish-cli 登录态），
把结构化结果按天追加到 snapshots 里，供后续算趋势。

采集分两步（第 2 期起）：
  1. 搜索：每个关键词搜一次，快照写 snapshots-<今天>.jsonl。这一步不做任何相关性判断。
  2. 详情：Node 侧按课题意图判完类、选好要抓的商品后，用 --details <id,id,...> 再调一次，
     逐条 item get，解析发布时间、浏览、想要、收藏、已售、卖家档案等，写 details-<今天>.jsonl。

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
    uv run --with goofish-cli python collect.py --details 1104106996350,1023456789  # 只抓详情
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
# 详情经这个包装脚本调 goofish，和搜索一样带浏览器通道补丁
GOOFISH_RUN = HERE / "goofish_run.py"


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
DETAILS_OUT = DATA_DIR / f"details-{TODAY}.jsonl"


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


def _int(value) -> int | None:
    """宽松转整数：数字 / 数字字符串；「20+」「1.2万+」取下界；转不出返回 None。"""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value)
    m = re.search(r"(\d+(?:\.\d+)?)\s*(万|w|W)?", str(value).replace(",", ""))
    if not m:
        return None
    n = float(m.group(1))
    if m.group(2):
        n *= 10000
    return int(n)


def _first_int(*values) -> int | None:
    """依次尝试，返回第一个能转成整数的值。"""
    for v in values:
        n = _int(v)
        if n is not None:
            return n
    return None


def _dig(obj, *path):
    """按路径取嵌套字段，任一层缺失返回 None。"""
    for key in path:
        if not isinstance(obj, dict):
            return None
        obj = obj.get(key)
    return obj


def _ms_to_day(ms) -> str:
    """毫秒时间戳 → YYYY-MM-DD；读不出返回空串。"""
    n = _int(ms)
    if not n or n <= 0:
        return ""
    try:
        return datetime.fromtimestamp(n / 1000).strftime("%Y-%m-%d")
    except (OverflowError, OSError, ValueError):
        return ""


def parse_ids(text: str) -> list[str]:
    """「111,222 333」→ ['111', '222', '333']：只留纯数字，去重保序。"""
    out: list[str] = []
    for part in re.split(r"[,，\s]+", str(text or "")):
        p = part.strip()
        if p.isdigit() and p not in out:
            out.append(p)
    return out


def parse_detail(j: dict, item_id: str = "") -> dict | None:
    """goofish item get 的 JSON → 拍平的详情字段（键名与 Node 侧 detail 对齐）。

    顶层字段优先，缺了再去 raw.data 里找；每个字段都可缺，缺的给 None / 空串，
    只影响依赖它的那个指标。服务类商品的「已售 / 好评 / 评价」在 skillServiceDO.itemInfoList。
    """
    if not isinstance(j, dict):
        return None
    data = _dig(j, "raw", "data") or {}
    item = data.get("itemDO") or {}
    seller = data.get("sellerDO") or {}
    skill = data.get("skillServiceDO") or {}
    info = {
        str(x.get("title") or ""): str(x.get("desc") or "")
        for x in (skill.get("itemInfoList") or [])
        if isinstance(x, dict)
    }
    sold = info.get("已售") or None
    sold_num = _int(sold)
    if sold is None:
        n = _int(item.get("soldCnt"))
        if n:
            sold, sold_num = str(n), n
    title = str(j.get("title") or "")
    desc = str(j.get("description") or "")
    # 详情正文通常以标题开头，重复部分去掉，只留正文增量
    if title and desc.startswith(title):
        desc = desc[len(title):].lstrip()
    published = str(j.get("published_at") or item.get("GMT_CREATE_DATE_KEY") or "").strip()
    return {
        "itemId": str(j.get("item_id") or item_id),
        "title": title,
        "publishedAt": published.replace(" ", "T"),
        "browse": _first_int(j.get("browse_count"), item.get("browseCnt")),
        "want": _first_int(j.get("want_count"), item.get("wantCnt")),
        "collect": _int(item.get("collectCnt")),
        "sold": sold,
        "soldNum": sold_num,
        "rating": info.get("好评") or None,
        "reviews": _int(info.get("评价")),
        "sellerNick": str(j.get("seller_nick") or ""),
        "sellerId": str(j.get("seller_id") or ""),
        "sellerItemCount": _first_int(j.get("seller_item_count"), seller.get("itemCount")),
        "sellerSoldTotal": _int(seller.get("hasSoldNumInteger")),
        "sellerRegisterAt": _ms_to_day(seller.get("registerTime")),
        "sellerRegDays": _first_int(j.get("seller_reg_days"), seller.get("userRegDay")),
        "sellerGood": _int(_dig(seller, "remarkDO", "sellerGoodRemarkCnt")),
        "sellerBad": _int(_dig(seller, "remarkDO", "sellerBadRemarkCnt")),
        "sellerCredit": str(j.get("seller_credit") or ""),
        "category": str(j.get("category") or ""),
        "skillName": str(skill.get("skillName") or ""),
        "description": desc.strip(),
        "status": str(j.get("status") or ""),
    }


def item_detail(item_id: str, timeout: int = 60, cookie_path: str | None = None) -> tuple[dict | None, str]:
    """抓一次商品详情。返回 (详情, 错误文本)：成功时错误为空串，失败时详情为 None。

    错误文本带上子进程输出尾部，调用方据此判断是不是风控。
    """
    # 与 search_one 一致：不让 goofish 拉起 Chrome 刷 cookie（没装 Chrome 时会直接失败）
    env = {**os.environ, "NO_COLOR": "1", "PYTHONIOENCODING": "utf-8", "GOOFISH_NO_CHROME_BOOTSTRAP": "1"}
    if cookie_path:
        env["GOOFISH_COOKIES_PATH"] = str(cookie_path)
    try:
        proc = subprocess.run(
            ["uv", "run", "--with", "goofish-cli", "python", str(GOOFISH_RUN), "item", "get", str(item_id), "--format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=env,
        )
    except subprocess.TimeoutExpired:
        return None, f"详情超时（{timeout}s）"
    except Exception as exc:  # noqa: BLE001
        return None, f"起不了 goofish：{exc}"

    out = (proc.stdout or "").strip()
    start = out.find("{")
    if start < 0:
        return None, (proc.stderr or out or "没有 JSON 输出")[-300:]
    try:
        j = json.loads(out[start:])
    except json.JSONDecodeError:
        return None, out[-300:]
    detail = parse_detail(j, item_id)
    if not detail:
        return None, "详情 JSON 结构不对"
    return detail, ""


def run_details(ids: list[str], state: dict, pool: list[dict], rotate: bool,
                gap: tuple[float, float], daily_limit: int, cooldown_min: int) -> None:
    """--details 模式：逐条抓详情，追加写 details-<今天>.jsonl。

    每条都按健康度重新挑账号（轮换时），同账号两次请求之间随机等待；
    命中风控的账号冷却并换下一个账号重试一次。每行输出立即 flush，Node 侧据此显示进度。
    """
    if not ids:
        print("[FAIL] --details 没有给出商品 ID", flush=True)
        return
    with DETAILS_OUT.open("a", encoding="utf-8") as fh:
        for item_id in ids:
            acct = _next_account(state, daily_limit) if rotate else pool[0]
            if acct is None:
                print(f"[FAIL] {item_id} · 没有可用账号（全部冷却中或日限额用完）", flush=True)
                continue
            _wait_account_gap(state, acct["unb"], gap[0], gap[1])
            detail, err = item_detail(item_id, cookie_path=acct["cookie"])
            risk = detail is None and _is_risk_control(err)
            _mark(state, acct["unb"], detail is not None, cooldown_min if risk else 0)
            _save_account_state(state)
            if detail is None and risk and rotate:
                alt = _next_account(state, daily_limit, exclude={acct["unb"]})
                if alt is not None:
                    _wait_account_gap(state, alt["unb"], gap[0], gap[1])
                    detail, err = item_detail(item_id, cookie_path=alt["cookie"])
                    risk2 = detail is None and _is_risk_control(err)
                    _mark(state, alt["unb"], detail is not None, cooldown_min if risk2 else 0)
                    _save_account_state(state)
                    if detail is not None:
                        acct = alt
            if detail is None:
                print(f"[FAIL] {item_id} @ {acct['unb']}：{(err or '详情为空')[:160]}", flush=True)
                continue
            row = {"_kind": "detail", "_ts": datetime.now().isoformat(timespec="seconds"),
                   "_account": acct["unb"], **detail}
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            fh.flush()
            print(f"[DETAIL] {item_id} @ {acct['unb']} | 浏览 {detail['browse']} | 想要 {detail['want']} "
                  f"| 发布 {detail['publishedAt'] or '—'}", flush=True)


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

    # --details <id,id,...>：只抓详情，不搜索
    detail_ids: list[str] | None = None
    if "--details" in args:
        i = args.index("--details")
        detail_ids = parse_ids(args[i + 1] if i + 1 < len(args) else "")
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

    if detail_ids is not None:
        run_details(detail_ids, state, pool, rotate, (gap_min, gap_max), daily_limit, cooldown_min)
        print(f"\n落盘：{DETAILS_OUT}")
        return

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
            for it in payload.get("items") or []:
                title, summary = split_search_title(it.get("title"))
                it["title"] = title
                it["summary"] = summary

            fh.write(json.dumps({"_kind": "search", "_account": acct["unb"], **payload},
                                ensure_ascii=False) + "\n")
            row = summarize(kw, payload)
            row["account"] = acct["unb"]
            rows.append(row)
            print(
                f"[OK] {row['keyword']:<12} @ {acct['unb']:<14} 匹配 {row['match_count']} | "
                f"取样 {row['sampled']} | 价 {row['price_min']}-{row['price_max']} "
                f"中位 {row['price_median']} | 想要 {row['want_total']} | {row['elapsed_s']}s"
            )

    print(f"\n落盘：{OUT}")
    if rows:
        print(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
