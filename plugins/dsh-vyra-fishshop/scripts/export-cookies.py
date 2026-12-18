"""把 goofish-cli 的登录态解密成 Playwright 可用的 cookie 列表。

worker.py 里用的是 `goofish_cli.core.crypto.decrypt_cookies` 与
`goofish_cli.core.session.resolve_cookie_path`，这里照抄同一套，保证和我们
其它地方读的是同一份真源。

输出：stdout 一行 JSON 数组，每项 {name, value, domain, path}。
失败时退出码非 0，stderr 给原因。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path


def main() -> int:
    try:
        from goofish_cli.core.crypto import decrypt_cookies
        from goofish_cli.core.session import resolve_cookie_path
    except Exception as e:  # noqa: BLE001
        print(f"import goofish_cli failed: {e}", file=sys.stderr)
        return 2

    path = Path(resolve_cookie_path())
    if not path.exists():
        print(f"cookie file not found: {path}", file=sys.stderr)
        return 3

    raw = path.read_bytes()
    data = None
    try:
        data = decrypt_cookies(raw)
    except Exception as e:  # noqa: BLE001
        print(f"decrypt failed: {e}", file=sys.stderr)

    if data is None:
        try:
            data = json.loads(raw)
        except Exception as e:  # noqa: BLE001
            print(f"plaintext parse failed: {e}", file=sys.stderr)
            return 4

    # 可能是 list[{name,value}] 或 dict{name: value}
    items = data if isinstance(data, list) else [{"name": k, "value": v} for k, v in data.items()]

    # 同时覆盖 goofish 和 taobao 域，卖家后台走 seller.goofish.com
    domains = [".goofish.com", ".taobao.com", ".tmall.com"]
    out = []
    for it in items:
        name = str(it.get("name") or "").strip()
        value = str(it.get("value") or "")
        if not name:
            continue
        for d in domains:
            out.append({"name": name, "value": value, "domain": d, "path": "/"})

    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
