"""闲鱼关键词快照采集器（数据层）。

每条关键词调一次 goofish-cli 搜索（沿用 ~/.goofish-cli 登录态），
把结构化结果按天追加到 snapshots 里，供后续算趋势。

前置条件（插件 README 里也写了）：
  1. 装了 uv
  2. 用 goofish-cli 扫码登录过一次闲鱼（cookie 存在 ~/.goofish-cli/cookies.json）
  3. 浏览器通道默认 msedge；没装 Edge 就设 GOOFISH_BROWSER_CHANNEL=chrome

用法：
    uv run --with goofish-cli python collect.py 抖音下载 小红书下载
    uv run --with goofish-cli python collect.py --file keywords.txt --limit 30
    uv run --with goofish-cli python collect.py --data-dir /path/to/data 关键词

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
            fh.write(json.dumps({"_kind": "search", **payload}, ensure_ascii=False) + "\n")
            row = summarize(kw, payload)
            rows.append(row)
            print(
                f"[OK] {row['keyword']:<12} 匹配 {row['match_count']} 条 | 取样 {row['sampled']} | "
                f"价 {row['price_min']}-{row['price_max']} 中位 {row['price_median']} | "
                f"想要合计 {row['want_total']} | {row['elapsed_s']}s"
            )

    print(f"\n落盘：{OUT}")
    if rows:
        print(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
