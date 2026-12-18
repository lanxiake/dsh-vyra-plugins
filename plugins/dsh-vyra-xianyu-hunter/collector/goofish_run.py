"""带浏览器通道补丁地运行任意 goofish 子命令（详情抓取用）。

goofish-cli 刷新账号 cookie 时会拉起 Playwright，默认通道是 chrome；没装 Chrome 的机器上
直接 `goofish item get` 会失败。这里和 search_test.py 一样，在运行时把通道改成
GOOFISH_BROWSER_CHANNEL（默认 msedge；设成空串则用 Playwright 自带的 Chromium）。

用法：
    uv run --with goofish-cli python goofish_run.py item get 1104106996350 --format json
"""

import os
import sys

from playwright.async_api import BrowserType

_orig = BrowserType.launch_persistent_context
_channel = os.environ.get("GOOFISH_BROWSER_CHANNEL", "msedge").strip()


async def _patched(self, *args, **kwargs):
    """显式给了通道就用它；设成空串则去掉通道参数，用内置 Chromium。"""
    if _channel:
        kwargs["channel"] = _channel
    else:
        kwargs.pop("channel", None)
    return await _orig(self, *args, **kwargs)


BrowserType.launch_persistent_context = _patched

sys.argv = ["goofish", *sys.argv[1:]]
from goofish_cli.cli import app  # noqa: E402

app()
