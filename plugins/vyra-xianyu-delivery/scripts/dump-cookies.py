"""导出当前登录态的明文 cookie，供 Playwright 抓包注入用。

不自己复现加密算法，直接用 goofish-cli 的 Session.load()——
这样无论上游怎么改加密方式，这里都不用跟着改。

用法：
    uv run --with goofish-cli python scripts/dump-cookies.py <输出路径>
输出：JSON 数组 [{name, value, domain, path}, ...]
"""
from __future__ import annotations

import json
import sys


def main() -> int:
    out_path = sys.argv[1] if len(sys.argv) > 1 else ""
    if not out_path:
        print("usage: dump-cookies.py <output.json>", file=sys.stderr)
        return 2

    from goofish_cli.core import Session

    session = Session.load()

    records = []
    # 优先用 cookie_records：它带 domain/path，Playwright 的 addCookies 需要。
    for rec in getattr(session, "cookie_records", None) or []:
        if isinstance(rec, dict):
            name, value = rec.get("name"), rec.get("value")
            domain, path = rec.get("domain"), rec.get("path")
        else:
            name, value = getattr(rec, "name", None), getattr(rec, "value", None)
            domain, path = getattr(rec, "domain", None), getattr(rec, "path", None)
        if name and value:
            records.append({
                "name": str(name),
                "value": str(value),
                "domain": str(domain or ".goofish.com"),
                "path": str(path or "/"),
            })

    if not records:
        # 兜底：直接读 requests 的 cookie jar
        for c in session.http.cookies:
            records.append({
                "name": c.name,
                "value": c.value,
                "domain": c.domain or ".goofish.com",
                "path": c.path or "/",
            })

    if not records:
        print("没有可导出的 cookie（未登录？先在面板扫码登录）", file=sys.stderr)
        return 1

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False, indent=2)

    # 只报告数量与关键字段是否存在，不打印 cookie 值本身。
    names = {r["name"] for r in records}
    key = [k for k in ("unb", "_m_h5_tk", "cookie2") if k in names]
    print(f"导出 {len(records)} 个 cookie，关键字段：{', '.join(key) or '无'}")
    print(f"写入 {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
