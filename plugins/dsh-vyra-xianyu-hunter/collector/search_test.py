"""跑一次闲鱼搜索，复用 goofish-cli 的登录态。

浏览器通道（channel）默认是 msedge；如果机器上没装 Edge，可以用环境变量
GOOFISH_BROWSER_CHANNEL 指定（chrome / msedge / chromium ...），
或者设成空字符串让 Playwright 用自带的 Chromium。

不修改 uv 缓存里的包，只在运行时改 BrowserType.launch_persistent_context 的 channel。

用法：
    uv run --with goofish-cli python search_test.py <关键词> [条数]
"""

import os
import sys

from playwright.async_api import BrowserType

_orig = BrowserType.launch_persistent_context
_channel = os.environ.get("GOOFISH_BROWSER_CHANNEL", "msedge").strip()


async def _patched(self, *args, **kwargs):
    # 显式给了 channel 就用它；设成空则是「用内置 Chromium」
    if _channel:
        kwargs["channel"] = _channel
    else:
        kwargs.pop("channel", None)
    return await _orig(self, *args, **kwargs)


BrowserType.launch_persistent_context = _patched

query = sys.argv[1] if len(sys.argv) > 1 else "抖音下载"
limit = sys.argv[2] if len(sys.argv) > 2 else "10"

sys.argv = ["goofish", "search", "items", query, "--limit", limit, "--format", "json"]
from goofish_cli.cli import app  # noqa: E402

app()
