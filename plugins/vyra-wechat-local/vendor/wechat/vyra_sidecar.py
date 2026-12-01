# -*- coding: utf-8 -*-
"""Local addition (not part of the Lumii snapshot): the vendored sidecar plus
the avatar lookup tool.

The snapshot's `sidecar.py` is kept byte-for-byte so a future re-vendor can
replace the whole directory. This wrapper imports it and adds one dispatch
entry before entering its unchanged main loop.
"""
import functools

import app
import sidecar
import wechat_core as core
import vyra_avatar
import vyra_image
import vyra_live
import vyra_voice

sidecar.DISPATCH.update(vyra_avatar.DISPATCH)
sidecar.DISPATCH.update(vyra_image.DISPATCH)
sidecar.DISPATCH.update(vyra_live.DISPATCH)
sidecar.DISPATCH.update(vyra_voice.DISPATCH)
# The snapshot removed this tool because its dependencies were not bundled.
# They are installed by uv now, and the Host needs it to pre-transcribe voice
# messages before handing a batch to the agent.
sidecar.DISPATCH["transcribe_voice"] = app.tool_transcribe

# Tools that read the process-wide account and ignore `args["account"]` (notably
# `poll_new`, whose implementation is just `core.poll(since_ts)`). With two WeChat
# instances logged in, the Host must be able to say which one each call means.
# Same semantics as Lumii's MCP: switch before the call, the next call switches
# again; the Host restores the user's selection after its own loops.
#
# 微信 Live 的 `live_*` 也在这里：它们同样只读进程级账号（`core._refresh()` 读的是
# `_account_override` 选中的那份库），多账号切换时页面必须能把它们钉在某个号上。
_ACCOUNT_SCOPED = {
    "list_sessions", "read_history", "search_messages", "poll_new", "list_unread",
    "read_image", "transcribe_voice", "export_chat", "preview_export",
    "wechat_digest", "wechat_profile_save", "wechat_profile_get",
    "wechat_distill_state", "wechat_distill_clear",
    "wechat_avatar", "wechat_image_fetch",
    "live_contacts", "live_media_index",
    "live_stats", "live_reports", "live_footprint", "live_timeline",
    "live_sns_timeline", "live_sns_usernames",
    "live_sns_annual",
}


def _bind_account(fn):
    @functools.wraps(fn)
    def wrapped(args):
        account = (args or {}).get("account") if isinstance(args, dict) else None
        account = str(account or "").strip()
        if account:
            core.set_account(account)
        return fn(args)
    return wrapped


for _name in _ACCOUNT_SCOPED:
    if _name in sidecar.DISPATCH:
        sidecar.DISPATCH[_name] = _bind_account(sidecar.DISPATCH[_name])


def tool_profile_list(_args):
    """Distilled profiles with metadata (for the settings page, not the model)."""
    return core.profile_list()


# Dispatch-only (not in TOOLS): the settings page lists profiles through it.
sidecar.DISPATCH["wechat_profile_list"] = tool_profile_list


def tool_live_image_key(args):
    """Catch the image AES key once so chat / SNS images can be decrypted.

    WeChat encrypts chat images with an AES key that only lives in the WeChat
    process memory; without it every image request returns ``env_not_ready`` and
    the panel shows "未缓存" (the user's report for 朋友圈 images).

    ``app.cmd_image_key`` already does the scanning (it is the CLI entry
    ``wechat-mcp.exe --image-key``). This exposes the same work as a tool so the
    panel can offer a button instead of asking the user to run a command.

    Returns ``{"cached": bool, "detail": str}``; never raises for "not found" —
    scanning memory legitimately fails when WeChat is closed or has not loaded an
    image yet, and that is a fact the page must be able to state.
    """
    # 先把**能不能扫**诊断清楚，再决定要不要花那 50 秒。
    # 用户第 2 条：图片一直显示"未缓存"。真机排查发现扫了 32 秒也扫不到，
    # 而扫不到的原因只有两种，说清楚比让他干等有用得多：
    #   1. 微信没在运行（进程都找不到）；
    #   2. 微信在运行，但**没有正在看一张图**——AES 密钥是查看图片时才临时
    #      加载进进程内存的，不看图就是没有。
    try:
        import wxkey4 as _k
        pids = _k.find_wechat_pids()
    except Exception as err:  # noqa: BLE001 - 扫描器本身不可用
        return {
            "cached": bool(_image_key_cached()),
            "detail": "图片密钥模块不可用：{}: {}".format(type(err).__name__, err),
            "reason": "scanner_unavailable",
        }
    if not pids:
        return {
            "cached": False,
            "reason": "wechat_not_running",
            "detail": "没找到微信进程：先把微信打开并登录，再点这里。",
        }

    try:
        code = app.cmd_image_key([])
    except Exception as err:  # noqa: BLE001 - report any scanner failure verbatim
        return {
            "cached": False,
            "reason": "scan_failed",
            "detail": "{}: {}".format(type(err).__name__, err),
        }
    if _image_key_cached():
        return {"cached": True, "reason": "ok", "detail": "图片密钥已经抓到了。"}
    detail = (
        "没扫到图片密钥。微信图片是加密的，密钥只在**你正在看一张图**的时候才会加载进"
        "微信的内存——所以请先在微信里点开一张聊天图片（让它显示出来），再回来点这个按钮。"
        "刚才扫了约 50 秒，说明微信在运行、只是那一刻没有图在看。"
    )
    if code not in (0, None):
        detail += "（扫描器返回码 {}）".format(code)
    return {"cached": False, "reason": "no_image_viewed", "detail": detail}


def _image_key_cached():
    """True when the image AES key was already grabbed and cached.

    Uses the public helper on ``wechat_image`` rather than the private
    ``wechat_core._image_key_cached`` so this file does not depend on an
    underscore name in a vendored module.
    """
    try:
        import wechat_image
        return bool(wechat_image.cached_aes_key())
    except Exception:  # noqa: BLE001 - module missing / no key both mean "not cached"
        return False


sidecar.DISPATCH["live_image_key"] = tool_live_image_key
_ACCOUNT_SCOPED.add("live_image_key")

if __name__ == "__main__":
    raise SystemExit(sidecar.main())
