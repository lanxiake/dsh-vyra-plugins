"""QR login worker: open a real browser, let the person scan, hand back cookies.

The shape is deliberately small, because the browser does the hard part:

  1. launch Edge with a **dedicated profile** (never the user's own browsing
     profile: reading their daily cookies would be exactly the over-reach this
     is supposed to avoid),
  2. open the platform's login page and wait for the person to scan,
  3. poll the page until the platform signals a session, then dump the cookies
     as JSON on stdout.

It prints one JSON object and exits, so the caller treats it like any other
command instead of needing a protocol.

Usage:
    python login_worker.py '{"platform":"zhihu","timeout":180}'
"""

import asyncio
import json
import os
import sys
import time
from pathlib import Path

# Where each platform keeps the page that shows its QR code, and the cookie that
# only exists once signed in. The cookie name is the *signal* under test: a
# platform whose session cookie we cannot name cannot be verified, and a login we
# cannot verify is worse than none (we would save junk and report success).
PLATFORMS = {
    "zhihu": {
        "name": "知乎",
        "login_url": "https://www.zhihu.com/signin",
        "markers": ["z_c0"],
        "origin": "https://www.zhihu.com",
    },
    # The key is ParseHub's own platform id, not the platform's Chinese name:
    # 小红书 is `xhs` there, and asking for `xiaohongshu` silently produced a
    # cookie the settings page could never attach to a platform.
    "xhs": {
        "name": "小红书",
        "login_url": "https://www.xiaohongshu.com/explore",
        "markers": ["web_session", "a1"],
        "origin": "https://www.xiaohongshu.com",
    },
    "weibo": {
        "name": "微博",
        "login_url": "https://weibo.com/login.php",
        "markers": ["SUB"],
        "origin": "https://weibo.com",
    },
    "douyin": {
        "name": "抖音",
        "login_url": "https://www.douyin.com/",
        "markers": ["sessionid"],
        "origin": "https://www.douyin.com",
    },
    "bilibili": {
        "name": "B站",
        "login_url": "https://www.bilibili.com/",
        "markers": ["SESSDATA"],
        "origin": "https://www.bilibili.com",
    },
}


def emit(payload: dict) -> None:
    """One JSON line on stdout, which is the only thing the caller parses."""
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def signed_in(cookies: list[dict], markers: list[str]) -> bool:
    """True when every marker cookie is present and non-empty."""
    have = {c.get("name"): c.get("value") for c in cookies if c.get("value")}
    return bool(markers) and all(have.get(m) for m in markers)


async def run(platform_id: str, timeout: int, profile_dir: str) -> int:
    spec = PLATFORMS.get(platform_id)
    if not spec:
        emit({"ok": False, "error": f"不支持的平台 {platform_id}"})
        return 2

    try:
        from playwright.async_api import async_playwright
    except Exception as error:  # noqa: BLE001
        emit({"ok": False, "error": f"没有 playwright：{error}"})
        return 3

    Path(profile_dir).mkdir(parents=True, exist_ok=True)
    deadline = time.time() + timeout

    async with async_playwright() as pw:
        try:
            context = await pw.chromium.launch_persistent_context(
                profile_dir,
                channel="msedge",
                headless=False,
                locale="zh-CN",
                timezone_id="Asia/Shanghai",
                args=["--no-first-run", "--no-default-browser-check"],
            )
        except Exception as error:  # noqa: BLE001
            emit({"ok": False, "error": f"启动浏览器失败：{str(error)[:160]}"})
            return 4

        try:
            page = context.pages[0] if context.pages else await context.new_page()
            await page.goto(spec["login_url"], timeout=30000, wait_until="domcontentloaded")
            emit({"ok": True, "stage": "waiting", "platform": platform_id,
                  "name": spec["name"], "hint": "请在打开的窗口里扫码登录"})

            # Poll instead of listening for a selector: every platform builds its
            # login UI differently, and the cookie is the one signal they all
            # agree on.
            while time.time() < deadline:
                await asyncio.sleep(2)
                cookies = await context.cookies(spec["origin"])
                if signed_in(cookies, spec["markers"]):
                    # Keep only what ParseHub needs: name=value, joined the way a
                    # Cookie header looks.
                    pairs = [f"{c['name']}={c['value']}" for c in cookies if c.get("value")]
                    emit({"ok": True, "stage": "done", "platform": platform_id,
                          "name": spec["name"], "cookie": "; ".join(pairs),
                          "count": len(pairs)})
                    return 0
                # A page that was closed means the person gave up, not that we
                # should keep polling a dead context.
                if not context.pages:
                    emit({"ok": False, "error": "窗口被关掉了"})
                    return 5

            emit({"ok": False, "error": f"{timeout} 秒内没有检测到登录"})
            return 6
        finally:
            try:
                await context.close()
            except Exception:  # noqa: BLE001 - already gone
                pass


def main() -> int:
    # The argument is a JSON object. A shell on Windows rewrites its quotes
    # before Python ever sees them, so a file path is accepted as well and is
    # what the plugin uses.
    raw = sys.argv[1] if len(sys.argv) > 1 else "{}"
    if raw and os.path.isfile(raw):
        # utf-8-sig, not utf-8: a Windows shell writes a BOM in front of the
        # file and json.loads refuses the whole document over it.
        with open(raw, "r", encoding="utf-8-sig") as handle:
            raw = handle.read()
    args = json.loads(raw)
    platform = str(args.get("platform", ""))
    timeout = int(args.get("timeout", 180))
    profile = str(args.get("profile") or os.path.join(os.path.expanduser("~"), ".dsh", "media-studio-browser"))
    return asyncio.run(run(platform, timeout, profile))


if __name__ == "__main__":
    raise SystemExit(main())
