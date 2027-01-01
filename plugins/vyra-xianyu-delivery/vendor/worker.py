"""JSON bridge for vyra-xianyu-delivery.

Borrows goofish-cli's shipped core (login state, mtop signing, IM send) from
PyPI, and implements the two seller endpoints the CLI does not ship yet:
`mtop.taobao.idle.trade.merchant.sold.get` and
`mtop.taobao.idle.logistic.consign.dummy`.

Usage:
    uv run --with goofish-cli python worker.py <command> '<json args>'

Commands: sold-list, confirm, send, status
Output: one JSON object on stdout. Never raises past the process boundary.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

SELLER_HEADERS = {"origin": "https://seller.goofish.com", "referer": "https://seller.goofish.com/"}


def _patch_browser_channel() -> None:
    """让 goofish-cli 找得到浏览器。

    `goofish_cli/core/browser.py` 把 `channel="chrome"` 写死了，没有环境变量开关。
    本机没装 Chrome 时，扫码和续期都会抛
    `BrowserType.launch_persistent_context: Chromium distribution 'chrome' is not found`，
    于是 `_m_h5_tk`（仅 10 分钟）一到期，登录态就永久失效。

    不能改 venv / uv 缓存里的包：`uv run` 重新解析依赖时会还原，改了个寂寞。
    所以在 worker 启动时把 launch_persistent_context 包一层，把 channel 换成
    配置的浏览器。扫码和续期走的是同一个 goofish_page()，换一次两处都生效。

    GOOFISH_BROWSER_CHANNEL: msedge / chrome / 留空=不干预。
    """
    channel = (os.environ.get("GOOFISH_BROWSER_CHANNEL") or "").strip()
    if not channel:
        return
    try:
        from playwright.async_api import BrowserType

        if getattr(BrowserType, "_vyra_patched", False):
            return
        original = BrowserType.launch_persistent_context

        async def patched(self, *args, **kwargs):
            kwargs["channel"] = channel
            return await original(self, *args, **kwargs)

        BrowserType.launch_persistent_context = patched
        BrowserType._vyra_patched = True
    except Exception:  # noqa: BLE001
        # 补丁失败不影响主流程：没装 playwright 的命令根本不碰浏览器
        pass


_patch_browser_channel()


def _cookie_path() -> Path:
    try:
        from goofish_cli.core.session import resolve_cookie_path

        return Path(resolve_cookie_path())
    except Exception:  # noqa: BLE001
        return Path.home() / ".goofish-cli" / "cookies.json"


def _decode_cookie_records(raw: bytes) -> list[dict[str, str]]:
    """cookies.json 可能是密文也可能是明文 JSON，两种都认。"""
    data: Any = None
    try:
        from goofish_cli.core.crypto import decrypt_cookies

        data = decrypt_cookies(raw)
    except Exception:  # noqa: BLE001
        data = None
    if data is None:
        try:
            data = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return []
    items = data if isinstance(data, list) else [
        {"name": k, "value": v} for k, v in (data or {}).items()
    ]
    return [
        {
            "name": str(it.get("name") or ""),
            "value": str(it.get("value") or ""),
            "domain": str(it.get("domain") or ""),
            "path": str(it.get("path") or "/"),
        }
        for it in items
        if isinstance(it, dict) and it.get("value")
    ]


def _read_cookie_state(path: Path | None = None) -> tuple[dict[str, str], str]:
    """读盘上登录态的 (unb, cookie2) 与文件指纹，用来判断「是否还是同一个登录」。"""
    target = path or _cookie_path()
    try:
        raw = target.read_bytes()
    except OSError:
        return {}, ""
    flat = {r["name"]: r["value"] for r in _decode_cookie_records(raw)}
    return flat, hashlib.sha256(raw).hexdigest()


def _cookie_identity(flat: dict[str, str]) -> tuple[str, str]:
    """(unb, cookie2) 就是一次登录的身份：

    - 重新扫码 → cookie2（服务端下发的 session）一定换新，所以旧进程认得出「这不是我」；
    - 只有 `_m_h5_tk` 轮换 → cookie2 不变，同一个登录，写回是安全的。
    """
    return str(flat.get("unb") or ""), str(flat.get("cookie2") or "")


def _prefer_goofish(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """同名 cookie 出现多份时，让 .goofish.com 的那份赢。

    浏览器上下文里会同时有 .taobao.com / .alibaba.com / .goofish.com 的同名
    cookie（cookie2、_m_h5_tk 都有）。goofish-cli 把它摊平成 {name: value}，
    谁排在后面谁生效——排错了就会拿着一份别的域名的 session 去打 mtop，
    表现为「刚扫码登录，状态却说过期」。
    """
    def rank(record: dict[str, Any]) -> int:
        domain = str(record.get("domain") or "")
        if domain.endswith("goofish.com"):
            return 2
        if domain.endswith("taobao.com"):
            return 1
        return 0

    return sorted(records, key=rank)


def _session_from_records(
    records: list[dict[str, Any]],
    unb: str,
    tracknick: str,
    device_id: str,
) -> Any:
    """用一批 cookie 记录临时构造一个 Session，用来在写盘前验证登录态。"""
    import requests

    from goofish_cli.core.session import Session

    flat = {str(r["name"]): str(r["value"]) for r in records if r.get("name") and r.get("value")}
    http = requests.Session()
    http.cookies.update(flat)
    session = Session(
        http=http,
        unb=str(unb or flat.get("unb") or ""),
        tracknick=str(tracknick or ""),
        device_id=str(device_id or ""),
        cookie_records=[r for r in records if r.get("name") and r.get("value")],
    )
    session._dsh_probe_only = True
    return session


def _persist_cookies(session: Any) -> None:
    """把 requests 的 cookie jar 写回 cookies.json。

    mtop 每次响应都会轮换 `_m_h5_tk`，但 goofish-cli 只把它留在内存里，
    下一条命令又从磁盘读旧值——这就是「登录十分钟就过期」的根因。

    **但写回必须先确认「盘上还是我这个登录」**：现场故障（2026-12-03）是
    用户扫码登录成功后，一个更早启动的 worker 用旧会话写回 cookies.json，
    把刚拿到的登录态覆盖掉，面板就永远停在「登录已过期、无法刷新」。
    所以这里比对 (unb, cookie2)：不是同一个登录就一个字都不写。
    """
    try:
        from goofish_cli.core.session import save_cookies_if_unchanged

        path = Path(getattr(session, "_dsh_cookie_path", "") or _cookie_path())
        disk_flat, disk_digest = _read_cookie_state(path)
        if not disk_digest:
            # 文件不在：可能是刚退出登录（或正在扫码）。旧进程不能把登录态「复活」。
            print("[cookies] cookies.json 不存在，跳过写回", file=sys.stderr)
            return
        loaded = getattr(session, "cookie_digest", None)
        if loaded and loaded != disk_digest:
            return  # Another worker already rotated this login.
        mine = getattr(session, "_dsh_cookie_identity", None)
        if not mine:
            mine = _cookie_identity({
                "unb": str(session.http.cookies.get("unb", "") or ""),
                "cookie2": str(session.http.cookies.get("cookie2", "") or ""),
            })
        if mine != _cookie_identity(disk_flat):
            print(
                "[cookies] cookies.json 已被新的登录替换，跳过写回（避免覆盖新登录）",
                file=sys.stderr,
            )
            return

        records = _cookie_records(session)
        if not records:
            return
        # CAS：读盘到写盘之间若又发生一次扫码，这里会失败而不是覆盖。
        if not save_cookies_if_unchanged(path, records, disk_digest):
            print("[cookies] 写回时登录态已被替换，放弃本次写回", file=sys.stderr)
            return
        written = {r["name"]: r["value"] for r in records}
        flat, digest = _read_cookie_state(path)
        if flat == written:
            session.cookie_digest = digest
            session._dsh_cookie_identity = _cookie_identity(written)
    except Exception:  # noqa: BLE001 — 写盘失败不能影响命令结果
        pass


def _cookie_records(session: Any) -> list[dict[str, str]]:
    # Session.load flattens the jar. Preserve other domains for browser renewal,
    # and let scoped Set-Cookie values override the original unscoped copies.
    records = {(r["name"], r.get("domain", ""), r.get("path", "/")): r
               for r in session.cookie_records}
    defaults = {r["name"]: key for key, r in records.items()}
    for c in sorted(session.http.cookies, key=lambda c: bool(c.domain)):
        key = (c.name, c.domain or ".goofish.com", c.path or "/")
        if not c.domain:
            key = defaults.get(c.name, key)
        records[key] = dict(name=c.name, value=c.value, domain=key[1], path=key[2])
    return _prefer_goofish(list(records.values()))


def _h5_token(session: Any) -> str:
    try:
        return str(session.http.cookies.get("_m_h5_tk", "") or "")
    except Exception:  # noqa: BLE001
        return ""


def _session_load_with_identity(cls: Any, *args: Any, **kwargs: Any) -> Any:
    """Session.load() 的包装：把「这次加载对应哪个登录」记在会话对象上。"""
    cookie_path = args[0] if args else kwargs.get("cookie_path")
    session = _ORIGINAL_SESSION_LOAD(cls, *args, **kwargs)
    try:
        path = _cookie_path()
        if cookie_path:
            from goofish_cli.core.session import resolve_cookie_path

            path = Path(resolve_cookie_path(cookie_path))
        flat = {r["name"]: r["value"] for r in session.cookie_records}
        session._dsh_cookie_identity = _cookie_identity(flat)
        session._dsh_cookie_path = str(path)
    except Exception:  # noqa: BLE001
        session._dsh_cookie_identity = None
    return session


_ORIGINAL_SESSION_LOAD: Any = None


def _install_cookie_persist() -> None:
    """每次 mtop 调用后都写回 cookie，让 token 自己续上，不靠浏览器。

    同时给 Session.load 记上登录身份，否则写回时无从判断「盘上这份还是不是我」。
    """
    global _ORIGINAL_SESSION_LOAD
    try:
        from goofish_cli.core.session import Session

        if _ORIGINAL_SESSION_LOAD is None:
            _ORIGINAL_SESSION_LOAD = Session.load.__func__
            Session.load = classmethod(_session_load_with_identity)  # type: ignore[assignment]
    except Exception:  # noqa: BLE001
        pass
    try:
        import goofish_cli.core.mtop as mtop

        if getattr(mtop.call, "_persists_cookies", False):
            return
        original = mtop.call

        def call_with_persist(session, *args, **kwargs):  # type: ignore[no-untyped-def]
            from goofish_cli.core.errors import AuthRequiredError

            def once():
                before = _h5_token(session)
                jar = session.http.cookies
                old_session = jar.get("cookie2")
                succeeded = False
                try:
                    result = original(session, *args, **kwargs)
                    succeeded = True
                    return result
                finally:
                    # A scoped Set-Cookie alongside a flat cookie breaks jar.get().
                    if hasattr(session, "cookie_records") and any(c.domain for c in jar):
                        records = _cookie_records(session)
                        jar.clear()
                        jar.update({r["name"]: r["value"] for r in records})
                        session.cookie_records = records
                    rotated = succeeded and old_session and jar.get("cookie2") != old_session
                    if not getattr(session, "_dsh_probe_only", False) and (rotated or _h5_token(session) != before):
                        _persist_cookies(session)

            if _can_silent_renew(session):
                _silent_renew(session)

            def once_with_renewal():
                """会话过期时先用长期凭证静默续登一次，续不上才把错误交给上层。"""
                try:
                    return once()
                except AuthRequiredError as exc:
                    if "FAIL_SYS_SESSION_EXPIRED" not in str(exc) or not _can_silent_renew(session):
                        raise
                    if not _silent_renew(session, force=True):
                        raise
                return once()

            try:
                return once_with_renewal()
            except AuthRequiredError as exc:
                if not any(k in str(exc) for k in ("TOKEN_EXOIRED", "TOKEN_EXPIRED", "TOKEN_EMPTY", "令牌过期")):
                    raise
                # Retry the original callable once, without private wrapper kwargs.
                return once_with_renewal()

        call_with_persist._persists_cookies = True  # type: ignore[attr-defined]
        mtop.call = call_with_persist
    except Exception:  # noqa: BLE001
        pass


def _spec_of(item: dict[str, Any]) -> tuple[str, str]:
    for line in ((item.get("itemVO") or {}).get("itemInfoLines")) or []:
        k = str((line or {}).get("key") or "").strip()
        v = str((line or {}).get("value") or "").strip()
        if k and v:
            return k, v
    return "", ""


def _ret_of(raw: dict[str, Any] | None) -> str:
    ret = (raw or {}).get("ret") or []
    return ret[0] if isinstance(ret, list) and ret else str(ret)


def _already(ret: str) -> bool:
    return "ORDER_ALREADY_DELIVERY" in ret or "已发货成功" in ret


def sold_list(page_number: int = 1, query_code: str = "NOT_SHIP") -> dict[str, Any]:
    from goofish_cli.core import Session
    from goofish_cli.core.mtop import call, default_headers

    session = Session.load()
    headers = default_headers()
    headers.update(SELLER_HEADERS)

    raw = call(
        session,
        api="mtop.taobao.idle.trade.merchant.sold.get",
        data={
            "pageNumber": int(page_number),
            "orderIds": "",
            "queryCode": str(query_code),
            "orderSearchParam": "{}",
        },
        spm_cnt="a21107h.42826273.0.0",
        extra_params={"valueType": "string"},
        headers=headers,
    )

    data = raw.get("data") or {}
    module = data.get("module") or {}
    orders = []
    for it in module.get("items") or []:
        common = it.get("commonData") or {}
        buyer = it.get("buyerInfoVO") or {}
        price = it.get("priceVO") or {}
        spec_name, spec_value = _spec_of(it)
        orders.append(
            {
                # 19-digit order ids overflow JS safe integers; keep them as strings.
                "order_no": str(common.get("orderId") or ""),
                "item_id": str(common.get("itemId") or ""),
                "status": common.get("orderStatus") or "",
                "in_refund": common.get("inRefund") == "true",
                "buyer_id": str(buyer.get("buyerId") or ""),
                "buyer_nick": str(buyer.get("userNick") or ""),
                "amount": str(price.get("totalPrice") or "0"),
                "quantity": int(price.get("buyNum") or 1),
                "spec_name": spec_name,
                "spec_value": spec_value,
                "is_bargain": any(
                    b.get("tradeAction") == "SKIP_PIN"
                    for b in ((it.get("rightVO") or {}).get("btnList") or [])
                ),
            }
        )

    return {
        "page": int(page_number),
        "query_code": str(query_code),
        "next_page": str(module.get("nextPage", "false")).lower() == "true",
        "total": int(module.get("totalCount") or 0),
        "orders": orders,
    }


def confirm(order_id: str, trade_text: str = "") -> dict[str, Any]:
    from goofish_cli.core import GoofishError, Session
    from goofish_cli.core.mtop import call
    from goofish_cli.core.write_operation import write_operation

    session = Session.load()
    data = {
        "orderId": str(order_id),
        "tradeText": (trade_text or "").strip(),
        "picList": [],
        "newUnconsign": True,
    }

    try:
        with write_operation(session, "order.write"):
            raw = call(
                session,
                api="mtop.taobao.idle.logistic.consign.dummy",
                data=data,
                spm_cnt="a21ybx.order.0.0",
            )
    except GoofishError as e:
        ret = _ret_of(e.raw) or str(e)
        if _already(ret):
            return {"order_id": str(order_id), "ok": True, "already": True, "message": ret}
        raise

    ret = _ret_of(raw)
    return {"order_id": str(order_id), "ok": "SUCCESS" in ret, "already": _already(ret), "message": ret}


def send(cid: str, toid: str, text: str, item_id: str = "") -> dict[str, Any]:
    from goofish_cli.commands.message.send import send as cli_send

    return cli_send(cid, toid, text=text, item_id=item_id)


# 判定为「登录已失效」的错误码/文案。命中这些才敢让用户去重新扫码。
# 分两层：
#   session 层（cookie2 被平台作废）→ 先试无头续期，续不上才需要重新扫码；
#   token 层（_m_h5_tk 十分钟一换）→ 刷新一下就能续，不该让用户白扫一次码。
_SESSION_EXPIRED_MARKERS = (
    "FAIL_SYS_SESSION_EXPIRED", "SESSION_EXPIRED",
    "AuthRequired", "请先登录", "未登录",
)
_TOKEN_EXPIRED_MARKERS = (
    "FAIL_SYS_TOKEN_EXOIRED", "FAIL_SYS_TOKEN_EMPTY", "TOKEN_EXOIRED", "TOKEN_EXPIRED", "TOKEN_EMPTY",
    "令牌过期", "FAIL_SYS_ILLEGAL_ACCESS",
    # IM accessToken 走的是 mtop.taobao.idlemessage.pc.login.token：它的 30 分钟
    # 文件缓存在 /reg 之前就过期时，goofish-cli 直接抛「accessToken 获取失败」，
    # 根本没打 mtop，所以拿不到 TOKEN_EXOIRED 那个码。归到 token 层续一次即可。
    "accessToken 获取失败", "accessToken",
)
_EXPIRED_MARKERS = _SESSION_EXPIRED_MARKERS + _TOKEN_EXPIRED_MARKERS


def _probe_login(session: Any, timeout: float = 8.0) -> dict[str, Any]:
    """打一次很轻的 mtop 接口判断 cookie 是否仍然有效。

    返回 {ok, expired, reason}：
      ok=True         → 登录有效
      expired=True    → 平台明确说登录失效（该重新扫码）
      ok/expired 都 False → 说不清（网络/超时/业务码），不要让用户重扫

    用 loginuser.get：goofish-cli 自己判定登录态就是这个接口，返回 SUCCESS 即有效。
    早前用 user.query(sessionId:0) 会撞 FAIL_BIZ_SESSION_NOT_FOUND（「会话不存在」），
    那是业务码不是登录失效，被误判成「登录态无法确认」。
    """
    from goofish_cli.core.mtop import call

    box: dict[str, Any] = {}

    def _run() -> None:
        try:
            raw = call(
                session,
                api="mtop.taobao.idlemessage.pc.loginuser.get",
                data={},
                version="1.0",
                spm_cnt="a21ybx.im.0.0",
                _auto_refresh=False,
            )
            ret = (raw or {}).get("ret") or []
            ok = any(str(v).partition("::")[0] == "SUCCESS" for v in ret)
            box["ok"] = ok
            if not ok:
                box["error"] = " | ".join(str(v) for v in ret) or "loginuser.get 未返回 SUCCESS"
        except Exception as exc:  # noqa: BLE001 — 交给调用方分类
            box["error"] = exc

    if _can_silent_renew(session):
        # 探测过程中可能触发静默续登，给它留出请求和复核的时间。
        timeout += 20.0
    worker = threading.Thread(target=_run, daemon=True)
    worker.start()
    worker.join(timeout)
    if worker.is_alive():
        return {"ok": False, "expired": False, "token": False, "reason": f"登录态探测超时（{int(timeout)}s）"}
    if box.get("ok"):
        return {"ok": True, "expired": False, "token": False, "reason": ""}
    text = str(box.get("error") or "")
    expired = any(marker in text for marker in _SESSION_EXPIRED_MARKERS)
    token_level = any(marker in text for marker in _TOKEN_EXPIRED_MARKERS)
    return {"ok": False, "expired": expired, "token": token_level and not expired, "reason": text[:300]}


# ---- 静默续登：复刻闲鱼网页 goofish-auto-login/plugin.js ----
SILENT_LOGIN_URL = "https://passport.goofish.com/newlogin/silentHasLogin.do"
SITE_HOME_URL = "https://www.goofish.com/"
_LONG_LOGIN_COOKIES = ("havana_lgc2_77", "_hvn_lgc_", "havana_lgc_exp", "cookie3_bak_exp")
SILENT_RETRY_SECS = 900  # 续登失败后的冷却
SILENT_MIN_GAP_SECS = 3600  # 服务端没下发 sdkSilent 时，日常续登的最小间隔
SILENT_FORCE_GAP_SECS = 300  # 会话过期时强制续登的最小间隔


def _cookie_deadline(flat: dict[str, str], name: str) -> int:
    """读取 cookie 里以毫秒时间戳保存的截止时间；缺失或非法返回 0。"""
    raw = str(flat.get(name) or "").strip()
    return int(raw) if raw.isdigit() else 0


def _silent_login_params(flat: dict[str, str], now_ms: int | None = None) -> dict[str, str] | None:
    """按官方插件的规则选择续登分支；没有有效长期凭证时返回 None。"""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    params = {
        "documentReferer": SITE_HOME_URL,
        "appName": "xianyu",
        "appEntrance": "xianyu_sdkSilent",
        "fromSite": "0",
    }
    if _cookie_deadline(flat, "havana_lgc_exp") > now_ms:
        return {**params, "ltl": "true"}
    if _cookie_deadline(flat, "cookie3_bak_exp") > now_ms:
        return {**params, "skipSessionFilter": "true", "c2r": "true"}
    return None


def _silent_login_due(flat: dict[str, str], now_ms: int | None = None) -> bool:
    """日常续登是否到期：有长期凭证，且 sdkSilent 疲劳窗口已经过去。"""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    return _silent_login_params(flat, now_ms) is not None and _cookie_deadline(flat, "sdkSilent") <= now_ms


def _has_long_login(flat: dict[str, str]) -> bool:
    """这批 cookie 是否带有长期登录凭证。"""
    return any(flat.get(name) for name in ("havana_lgc2_77", "havana_lgc_exp", "cookie3_bak_exp"))


def _can_silent_renew(session: Any) -> bool:
    """只有从磁盘加载、且带有效长期凭证的真实会话才参与静默续登。"""
    if getattr(session, "_dsh_probe_only", False) or not getattr(session, "_dsh_cookie_path", ""):
        return False
    records = getattr(session, "cookie_records", None) or []
    return _silent_login_params(_cookie_value_map(records)) is not None


def _silent_state_path(path: Path, unb: str) -> Path:
    """静默续登的调度状态，按账号分文件，放在登录态旁边。"""
    return path.with_name(f"silent-login.{unb}.json")


def _read_silent_state(path: Path, unb: str) -> dict[str, Any]:
    """读取静默续登状态；没有或损坏时返回空字典。"""
    try:
        state = json.loads(_silent_state_path(path, unb).read_text(encoding="utf-8"))
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_silent_state(path: Path, unb: str, state: dict[str, Any]) -> None:
    """写入静默续登状态；写失败不影响登录本身。"""
    try:
        _silent_state_path(path, unb).write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def _silent_blocked(state: dict[str, Any], force: bool, now: float) -> bool:
    """根据上次续登结果判断现在是否该跳过。"""
    last = float(state.get("attemptedAt") or 0)
    if not last:
        return False
    if not state.get("ok"):
        return now - last < SILENT_RETRY_SECS
    return now - last < (SILENT_FORCE_GAP_SECS if force else SILENT_MIN_GAP_SECS)


def _merge_cookie_jar(records: list[dict[str, Any]], jar: Any) -> list[dict[str, Any]]:
    """把响应后的 cookie jar 合并回原记录，保留原有域名归属。"""
    merged = {}
    for r in records:
        key = (r["name"], r.get("domain") or ".goofish.com", r.get("path") or "/")
        merged[key] = {"name": key[0], "value": r["value"], "domain": key[1], "path": key[2]}
    alive = {(c.name, c.domain or ".goofish.com", c.path or "/"): c.value for c in jar if c.value}
    for key in list(merged):
        # 服务端清掉的 cookie 同步移除；登录必需项和长期凭证不在这里丢。
        if key not in alive and key[0] not in ("unb", "cookie2", "_m_h5_tk", *_LONG_LOGIN_COOKIES):
            del merged[key]
    for key, value in alive.items():
        merged[key] = {"name": key[0], "value": value, "domain": key[1], "path": key[2]}
    return _prefer_goofish(list(merged.values()))


def _request_silent_login(records: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
    """调用 silentHasLogin.do，成功返回合并后的 cookie，失败返回空列表和原因。"""
    import requests

    from goofish_cli.core.mtop import default_headers

    params = _silent_login_params(_cookie_value_map(_prefer_goofish(records)))
    if params is None:
        return [], "没有可用的长期登录凭证"
    http = requests.Session()
    for r in records:
        http.cookies.set(r["name"], r["value"], domain=r.get("domain") or ".goofish.com", path=r.get("path") or "/")
    headers = default_headers()
    headers.pop("content-type", None)
    resp = http.post(SILENT_LOGIN_URL, params=params, headers=headers, timeout=8, allow_redirects=False)
    if resp.status_code != 200:
        return [], f"silentHasLogin HTTP {resp.status_code}"
    try:
        body = resp.json() or {}
    except ValueError:
        return [], "silentHasLogin 返回的不是 JSON"
    content = ((body.get("data") or {}).get("content")) or body.get("content") or {}
    data = content.get("data") or {}
    if data.get("processFinished") is not True or data.get("resultCode") != 100:
        return [], f"silentHasLogin 未成功：resultCode={data.get('resultCode')}"
    return _merge_cookie_jar(records, http.cookies), ""


def _adopt_cookie_records(session: Any, records: list[dict[str, Any]], digest: str) -> None:
    """把一份新的登录态装回当前会话对象。"""
    records = _prefer_goofish(list(records))
    flat = _cookie_value_map(records)
    session.http.cookies.clear()
    session.http.cookies.update(flat)
    session.cookie_records = records
    session.cookie_digest = digest
    session._dsh_cookie_identity = _cookie_identity(flat)


def _save_renewed_cookies(path: Path, records: list[dict[str, Any]], digest: str, identity: tuple[str, str]) -> bool:
    """CAS 写回续登结果；期间只发生了同一登录的令牌轮换时再试一次。"""
    from goofish_cli.core.session import save_cookies_if_unchanged

    if save_cookies_if_unchanged(path, records, digest):
        return True
    disk, current = _read_cookie_state(path)
    return bool(current) and _cookie_identity(disk) == identity and save_cookies_if_unchanged(path, records, current)


def _sync_account_archive(path: Path, unb: str, records: list[dict[str, Any]]) -> None:
    """同步更新已有的账号归档，避免切回账号时用回旧凭证。"""
    from goofish_cli.core.session import write_cookies_json

    archive = path.parent / "accounts" / f"{unb}.json"
    if path.name == "cookies.json" and archive.exists():
        try:
            write_cookies_json(archive, records)
        except OSError:
            pass


def _silent_renew(session: Any, force: bool = False) -> bool:
    """用长期凭证静默续登并写盘。返回当前会话是否换上了可用的新登录态。

    日常调用遵守 sdkSilent 疲劳窗口；force=True 用于会话已过期，跳过疲劳窗口，
    但仍受冷却限制。跨进程用文件锁串行，避免多个插件同时续登。
    """
    path = Path(session._dsh_cookie_path)
    mine = _cookie_value_map(_prefer_goofish(list(session.cookie_records)))
    unb = str(mine.get("unb") or "")
    if not unb:
        return False
    if not force and (not _silent_login_due(mine) or _silent_blocked(_read_silent_state(path, unb), False, time.time())):
        return False
    try:
        from filelock import FileLock

        with FileLock(str(path.with_name("silent-login.lock")), timeout=15):
            return _silent_renew_locked(session, path, unb, force)
    except Exception as exc:  # noqa: BLE001 — 续登失败不能打断原命令
        print(f"[silent-login] 续登异常：{exc}", file=sys.stderr)
        return False


def _silent_renew_locked(session: Any, path: Path, unb: str, force: bool) -> bool:
    """在文件锁内完成一次静默续登：复核磁盘、请求、验证、写回。"""
    try:
        raw = path.read_bytes()
    except OSError:
        return False
    records = _prefer_goofish(_decode_cookie_records(raw))
    digest = hashlib.sha256(raw).hexdigest()
    disk = _cookie_value_map(records)
    if disk.get("unb") != unb:
        return False
    identity = _cookie_identity(disk)
    if identity != getattr(session, "_dsh_cookie_identity", identity):
        # 别的进程已经续登，或用户重新扫了同一个账号：直接用盘上这份。
        _adopt_cookie_records(session, records, digest)
        return True

    state = _read_silent_state(path, unb)
    now = time.time()
    if _silent_blocked(state, force, now) or (not force and not _silent_login_due(disk)):
        if digest != getattr(session, "cookie_digest", digest):
            _adopt_cookie_records(session, records, digest)
            return force
        return False

    try:
        fresh, reason = _request_silent_login(records)
        if fresh:
            flat = _cookie_value_map(fresh)
            if flat.get("unb") != unb or not flat.get("cookie2") or not flat.get("_m_h5_tk"):
                fresh, reason = [], "续登后登录 cookie 不完整"
            else:
                candidate = _session_from_records(
                    fresh, unb, getattr(session, "tracknick", ""), getattr(session, "device_id", ""),
                )
                probe = _probe_login(candidate, timeout=8.0)
                if probe["ok"]:
                    fresh = candidate.cookie_records
                else:
                    fresh, reason = [], f"续登后登录态仍无效：{probe['reason'][:160]}"
    except Exception as exc:  # noqa: BLE001
        fresh, reason = [], f"silentHasLogin 请求失败：{exc}"

    if fresh and not _save_renewed_cookies(path, fresh, digest, identity):
        fresh, reason = [], "续登期间登录态已被替换"
    if not fresh:
        _write_silent_state(path, unb, {**state, "attemptedAt": now, "ok": False, "error": reason[:300]})
        print(f"[silent-login] {reason}", file=sys.stderr)
        return False

    written, new_digest = _read_cookie_state(path)
    _adopt_cookie_records(session, fresh, new_digest)
    _sync_account_archive(path, unb, fresh)
    rotated = _cookie_identity(written) != identity
    _write_silent_state(path, unb, {
        "attemptedAt": now,
        "ok": True,
        "rotatedAt": int(now * 1000) if rotated else int(state.get("rotatedAt") or 0),
    })
    print("[silent-login] 已用长期凭证续登", file=sys.stderr)
    return True


def status() -> dict[str, Any]:
    """登录态四态：ok / expired / never / unknown。

    以前这里写死 valid: True——只要 cookies.json 能解析就报「已登录」，
    哪怕 cookie 早被平台作废，面板因此永远显示已登录、看不到过期。
    现在真的打一次接口验一下；但网络故障绝不能当成过期。

    另外：token 层过期（_m_h5_tk 每十分钟轮换）**不算**「登录已过期」。
    那种情况下重新扫码是错的处置——用户扫完照样过期，就变成 2026-12-03 的
    现场：「扫码完成后还显示登录已过期」。token 层归到 unknown，由插件原地续期。
    """
    from goofish_cli.core import Session

    try:
        session = Session.load()
    except Exception as e:  # noqa: BLE001 — AuthRequiredError 等：没有可用 cookie
        return {
            "unb": "", "tracknick": "", "valid": False, "state": "never",
            "reason": str(e)[:200],
        }

    unb = str(getattr(session, "unb", "") or "")
    tracknick = str(getattr(session, "tracknick", "") or "")
    probe = _probe_login(session)
    if probe["ok"]:
        state = "ok"
    elif probe["expired"]:
        state = "expired"
    else:
        state = "unknown"
    return {
        "unb": unb,
        "tracknick": tracknick,
        "valid": state == "ok",
        "state": state,
        "token_expired": bool(probe.get("token")),
        "reason": probe["reason"],
    }


def items(limit: int = 50) -> dict[str, Any]:
    """当前账号在售商品。"""
    from goofish_cli.commands.item.list import list_items

    return list_items(int(limit))


async def _list_conversations(limit: int = 200) -> list[dict[str, Any]]:
    """网页版 IM 用的会话分页接口，比 HTTP session.sync 全得多。

    `/r/Conversation/listNewestPagination` 返回 userConvs；每页最多 50，
    hasMore/nextCursor 翻页。
    """
    from goofish_cli.core.message_history import history_connection
    from goofish_cli.core.session import Session
    from goofish_cli.core.sign import generate_mid
    from goofish_cli.core.ws import recv_ack

    session = Session.load()
    myid = session.unb
    out: list[dict[str, Any]] = []
    cursor: Any = 9007199254740991

    async with history_connection(session) as ws:
        while len(out) < limit:
            mid = generate_mid()
            await ws.send(
                json.dumps(
                    {
                        "lwp": "/r/Conversation/listNewestPagination",
                        "headers": {"mid": mid},
                        "body": [cursor, min(50, limit - len(out))],
                    },
                    ensure_ascii=False,
                )
            )
            ack = await recv_ack(ws, mid, timeout=10)
            body = (ack or {}).get("body") or {}
            items = body.get("userConvs") or []
            for raw in items:
                conv = raw.get("singleChatUserConversation") or raw
                row = _conversation_row(conv, myid)
                if row is None:
                    continue
                out.append(row)
                if body.get("hasMore") not in (1, "1", True) or not items:
                    break
                nxt = body.get("nextCursor")
                if nxt is None:
                    break
                cursor = nxt
    return out


def chats(fetch_num: int = 200) -> dict[str, Any]:
    """全量会话列表：先走 IM 分页接口，失败回退到 HTTP + WS 补帧。

    回退**必须带 watch_secs > 0**：watch_secs=0 时 list_chats 只回 HTTP baseline
    的几条系统会话（闲鱼精选/卖家小助手/通知/交易消息），真实买家会话一条都没有。
    现场症状就是「手机发了消息，插件里连会话都看不到」。
    """
    fallback_reason = ""
    try:
        rows = asyncio.run(_list_conversations(int(fetch_num)))
        if rows:
            return {"sessions": rows, "total": len(rows), "degraded": False}
        fallback_reason = "IM 分页接口返回空列表"
    except Exception as e:  # noqa: BLE001 — 回退到有界版本，但要把原因带上去
        fallback_reason = f"{type(e).__name__}: {str(e)[:200]}"
        # 走 stderr：stdout 是 JSON 契约，不能混日志。
        print(f"[chats] IM 分页接口失败，回退到 HTTP+WS 补帧：{fallback_reason}", file=sys.stderr)

    from goofish_cli.commands.message.list_chats import list_chats

    result = list_chats(fetch_num=int(fetch_num), watch_secs=8)
    if isinstance(result, dict):
        result["degraded"] = True
        result["fallback_reason"] = fallback_reason
    return result


async def _refresh_session_once(headless: bool) -> dict[str, Any]:
    from playwright.async_api import async_playwright

    from goofish_cli.core.refresh import AUTH_PROBE_URL, _try_quick_enter
    from goofish_cli.core.session import Session, resolve_cookie_path, save_cookies_if_unchanged

    session = Session.load()
    path = resolve_cookie_path()
    # 刷新是「用旧 cookie 让服务端续期」。记录此刻盘上的指纹：写回时如果盘上
    # 已经不是这一份（用户扫码换了新登录），就必须放弃，否则又把新登录覆盖回旧态。
    startup_digest = getattr(session, "cookie_digest", None) or _read_cookie_state(path)[1]
    if not startup_digest:
        raise RuntimeError("没有可刷新的登录态")

    async with async_playwright() as pw:
        browser = await _launch_browser(pw, headless=headless)
        context = await browser.new_context(locale="zh-CN", timezone_id="Asia/Shanghai")
        try:
            # 用 cookie_records 而不是 http.cookies：前者保留了 domain/path，
            # 否则 add_cookies 会报 "Cookie should have a url or a domain/path pair"。
            # 记录可能是 dict 也可能是 CookieRecord，两种都兼容。
            def _pick(record: Any, key: str) -> str:
                if isinstance(record, dict):
                    return str(record.get(key) or "")
                return str(getattr(record, key, "") or "")

            records = getattr(session, "cookie_records", None) or []
            current = []
            for r in records:
                name = _pick(r, "name")
                value = _pick(r, "value")
                if not name or not value:
                    continue
                current.append({
                    "name": name,
                    "value": value,
                    "domain": _pick(r, "domain") or ".goofish.com",
                    "path": _pick(r, "path") or "/",
                })
            if not current:
                current = [
                    {"name": c.name, "value": c.value, "domain": c.domain or ".goofish.com", "path": "/"}
                    for c in session.http.cookies
                ]
            long_login = _silent_login_params(_cookie_value_map(_prefer_goofish(current))) is not None
            if long_login:
                # 去掉疲劳标记，让网页自带的静默续登在这次刷新里真正执行。
                current = [c for c in current if c["name"] != "sdkSilent"]
            await context.add_cookies(current)
            page = await context.new_page()
            await page.goto("https://www.goofish.com", wait_until="domcontentloaded")
            await page.wait_for_timeout(1500)
            if long_login:
                await _wait_for_cookie(context, "sdkSilent", timeout=6.0)
            await _try_quick_enter(page)
            await page.goto(AUTH_PROBE_URL, wait_until="domcontentloaded")
            await page.wait_for_timeout(2500)

            fresh = _prefer_goofish(
                [
                    {"name": c["name"], "value": c["value"], "domain": c.get("domain", ""), "path": c.get("path", "/")}
                    for c in await context.cookies()
                    if c.get("name") and c.get("value")
                ]
            )
            flat = {r["name"]: r["value"] for r in fresh}
            missing = [k for k in ("_m_h5_tk", "unb", "cookie2") if not flat.get(k)]
            if missing:
                raise RuntimeError(f"刷新后仍缺少关键 cookie：{', '.join(missing)}")
            # 换账号了不能静默写回：那会把 A 的号切成 B。
            if flat.get("unb") and flat.get("unb") != session.unb:
                raise RuntimeError(f"刷新后账号变了（{session.unb} → {flat.get('unb')}），放弃写回")

            # 只有真的能用才算刷新成功——否则就是把一份同样失效的 cookie 写回去，
            # 面板照样「登录已过期」，用户还得多扫一次码。
            probe_session = _session_from_records(fresh, session.unb, session.tracknick, session.device_id)
            probe = _probe_login(probe_session, timeout=10.0)
            if not probe["ok"]:
                raise RuntimeError(f"刷新后登录态仍无效：{probe['reason'][:160]}")

            # CAS 写回：浏览器启动期间若用户扫码登录过，这里绝不能覆盖新登录。
            fresh = probe_session.cookie_records
            if not save_cookies_if_unchanged(path, fresh, startup_digest):
                raise RuntimeError("刷新期间登录态已被新的扫码替换，已放弃覆盖")
            _clear_refresh_failure()
            return {
                "ok": True,
                "unb": flat.get("unb", ""),
                "headless": headless,
            }
        finally:
            try:
                await asyncio.wait_for(context.close(), timeout=8)
            except Exception:  # noqa: BLE001
                pass
            try:
                await asyncio.wait_for(browser.close(), timeout=8)
            except Exception:  # noqa: BLE001
                pass


REFRESH_STATE = Path.home() / ".goofish-cli" / "refresh-state.json"
REFRESH_COOLDOWN_SECS = 900  # 15 分钟：失败后别再反复弹浏览器


def _refresh_state_path() -> Path:
    """冷却状态按账号分文件。

    以前是全局一份 refresh-state.json：账号 A 刷新失败，账号 B 也跟着被封 15 分钟；
    换号之后旧冷却还挂在新号身上，第一次续期就被判「冷却中」。
    unb 读不出来（比如刚退出登录 / 文件正在被写）时退回全局文件。
    """
    try:
        flat, _ = _read_cookie_state()
        unb = str(flat.get("unb") or "").strip()
    except Exception:  # noqa: BLE001
        unb = ""
    if not unb:
        return REFRESH_STATE
    return REFRESH_STATE.with_name(f"refresh-state.{unb}.json")


def _mark_refresh_failure(error: str) -> None:
    try:
        target = _refresh_state_path()
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            json.dumps({"failedAt": int(time.time()), "error": str(error)[:300]}, ensure_ascii=False),
            encoding="utf-8",
        )
    except Exception:  # noqa: BLE001
        pass


def _refresh_cooldown_left() -> int:
    try:
        state = json.loads(_refresh_state_path().read_text(encoding="utf-8"))
        failed_at = int(state.get("failedAt") or 0)
    except Exception:  # noqa: BLE001
        return 0
    left = failed_at + REFRESH_COOLDOWN_SECS - int(time.time())
    return max(0, left)


def _clear_refresh_failure() -> None:
    # 两处都清：本账号那份，以及可能残留的全局那份。
    for target in {_refresh_state_path(), REFRESH_STATE}:
        try:
            target.unlink()
        except Exception:  # noqa: BLE001
            pass


def _has_cookies() -> bool:
    """没登录（没有 cookie）时不要尝试刷新：刷新只会打开浏览器要扫码。"""
    try:
        from goofish_cli.core.session import resolve_cookie_path

        path = Path(resolve_cookie_path())
    except Exception:  # noqa: BLE001
        path = Path.home() / ".goofish-cli" / "cookies.json"
    try:
        return path.exists() and path.stat().st_size > 2
    except Exception:  # noqa: BLE001
        return False


async def _refresh_session(headful: bool = False) -> dict[str, Any]:
    """默认只跑无头刷新；headful 只有用户明确要求时才回退。

    无头失败说明 cookie 已经救不回来，再弹一个浏览器窗口要求扫码只会打扰人。
    """
    errors: list[str] = []
    modes = (True, False) if headful else (True,)
    for headless in modes:
        try:
            return await _refresh_session_once(headless)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{'headless' if headless else 'headful'}: {e}")
    raise RuntimeError("；".join(errors))


def _renew_before_browser() -> dict[str, Any] | None:
    """开浏览器之前，先尝试用长期凭证静默续登。"""
    from goofish_cli.core import Session

    try:
        session = Session.load()
    except Exception:  # noqa: BLE001
        return None
    if not _can_silent_renew(session):
        return None

    def verify() -> dict[str, Any]:
        """只验证、不触发续登地探测当前会话。"""
        session._dsh_probe_only = True
        try:
            return _probe_login(session, timeout=8.0)
        finally:
            session._dsh_probe_only = False

    before = verify()
    if not _silent_renew(session, force=bool(before["expired"])):
        return None
    if not verify()["ok"]:
        return None
    return {"ok": True, "unb": str(session.unb or ""), "headless": True, "silent": True}


def refresh_session(headful: bool = False) -> dict[str, Any]:
    if not _has_cookies():
        raise RuntimeError("未登录：没有 cookie，不做自动刷新")
    renewed = _renew_before_browser()
    if renewed:
        _clear_refresh_failure()
        return renewed
    left = _refresh_cooldown_left()
    if left:
        raise RuntimeError(f"自动刷新冷却中（还剩 {left // 60} 分钟），需要重新扫码请点面板的扫码登录")
    try:
        result = asyncio.run(_refresh_session(headful))
    except Exception as e:
        # 「期间有人扫码登录了」不是刷新失败：盘上已经是更新的登录态，
        # 不该因此进冷却（否则刚登录完的 15 分钟内一次续期都做不了）。
        if "已被新的扫码替换" not in str(e):
            _mark_refresh_failure(str(e))
        raise
    _clear_refresh_failure()
    return result


def keepalive() -> dict[str, Any]:
    """静默保活：打一次 loginuser.get，让 `_m_h5_tk` 记不住的那次轮换落盘。

    `_m_h5_tk` 只有约十分钟有效期，服务端在每次 mtop 响应里轮换它。空闲超过
    十分钟（夜里没人来问、插件刚重启），盘上那份就过期了，下一次真正干活的
    命令必然先吃一个 EXOIRED 再靠刷新续——那一步要开浏览器，慢且脆弱。
    每 8 分钟打一次这个最轻的接口，配合 `_install_cookie_persist` 的写回，
    就等于让登录态一直热着，用户永远感觉不到「过期」。

    **失败不弹浏览器**：保活只负责续 token，cookie2 真失效了那是要扫码的事，
    由 status() 去报，别在后台把浏览器拉起来吓人。
    """
    from goofish_cli.core import Session

    try:
        session = Session.load()
    except Exception as e:  # noqa: BLE001 — 没有 cookie：没东西可续
        return {"ok": False, "skipped": "no_cookie", "reason": str(e)[:200]}

    # 探测本身会经过 call_with_persist：到期的静默续登和过期后的强制续登都在那里完成。
    probe = _probe_login(session, timeout=10.0)
    if probe["ok"]:
        unb = str(getattr(session, "unb", "") or "")
        path = Path(getattr(session, "_dsh_cookie_path", "") or _cookie_path())
        return {
            "ok": True,
            "unb": unb,
            "at": int(time.time()),
            "rotatedAt": int(_read_silent_state(path, unb).get("rotatedAt") or 0),
        }
    return {
        "ok": False,
        "skipped": "token" if probe.get("token") else ("session" if probe.get("expired") else "unknown"),
        "reason": str(probe.get("reason") or "")[:300],
    }


def user_info(cid: str, owner: bool = False) -> dict[str, Any]:
    """会话对方的头像与昵称（网页版 IM 用的 user.query 接口）。"""
    from goofish_cli.core import Session
    from goofish_cli.core.mtop import call

    session = Session.load()
    raw = call(
        session,
        api="mtop.taobao.idlemessage.pc.user.query",
        data={"type": 0, "sessionType": 1, "sessionId": str(cid), "isOwner": bool(owner)},
        version="4.0",
        spm_cnt="a21ybx.im.0.0",
    )
    info = (raw.get("data") or {}).get("userInfo") or {}
    return {"avatar": str(info.get("logo") or ""), "nick": str(info.get("nick") or "")}


def item_detail(item_id: str) -> dict[str, Any]:
    from goofish_cli.commands.item.get import get as get_item

    return get_item(str(item_id))


def order_detail(order_id: str) -> dict[str, Any]:
    from goofish_cli.core import Session
    from goofish_cli.core.mtop import call

    session = Session.load()
    raw = call(
        session,
        api="mtop.idle.web.trade.order.detail",
        data={"tid": str(order_id)},
        version="1.0",
        spm_cnt="a21ybx.order-detail.0.0",
    )
    return raw.get("data") or {}


def history(cid: str, limit: int = 10) -> list[dict[str, Any]]:
    from goofish_cli.commands.message.history import history as cli_history

    # 每页 50 条，整体最多 90 秒：网页版的会话历史常常几百条，30 秒不够。
    return cli_history(cid, limit_per_page=50, limit=int(limit), timeout=90.0)


WATCH_PID = Path.home() / ".goofish-cli" / "watch.pid"
WATCH_LOCK = Path.home() / ".goofish-cli" / "watch.lock"
# serve 也要单实例：一份插件装了两个副本时，会有两个 serve 同时连 IM，
# 互相把连接踢掉 → 平台判定异常抓取 → 会话列表被流控 400，只剩 HTTP 兜底的
# 几条系统会话（2026-11-28 现场：4 个 serve 进程，列表只回 6 条系统通知）。
SERVE_PID = Path.home() / ".goofish-cli" / "serve.pid"
SERVE_LOCK = Path.home() / ".goofish-cli" / "serve.lock"


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes

        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)  # QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        ctypes.windll.kernel32.CloseHandle(handle)
        return True
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _read_watch_pid() -> tuple[int, int]:
    try:
        parts = WATCH_PID.read_text(encoding="utf-8").strip().split("|")
        return int(parts[0]), int(parts[1])
    except Exception:  # noqa: BLE001 — 没有文件 / 格式坏了都当没有
        return 0, 0


def _kill_watch(pid: int) -> None:
    """强杀遗留的 watch。Windows 上 SIGTERM 不一定生效，直接 taskkill /F。"""
    if not pid or pid == os.getpid():
        return
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/T", "/F"],
                capture_output=True, timeout=10,
            )
        else:
            os.kill(pid, signal.SIGKILL)
    except Exception:  # noqa: BLE001 — 已经退出 / 没有权限
        pass


def _claim_watch_slot(token: int) -> bool:
    """同一时间只留一个 watch，返回 False 表示自己该退出。

    插件热重载/多开会留下没人管的旧 watch；多个实例同时连 IM 会互相把连接
    踢掉，表现就是"买家发了消息但插件收不到事件"。

    单例分两层：
    1. 文件锁（portalocker）保证"读 pid → 判活 → 写 pid"是原子的。
       必须用 r+ 从偏移 0 加锁：Windows 上 msvcrt 锁的是当前偏移处的字节，
       a+ 会随写长度变化锁到不同位置，等于没锁。
    2. 拿不到锁说明别人在操作，或它已经跑起来了：杀掉 pid 文件里的进程再重试。
    无论插件实例先后，最后只有最后一个启动的 watch 存活。
    """
    try:
        from portalocker import Lock, LockException
    except ImportError:
        return _claim_watch_slot_nolock(token)

    WATCH_LOCK.parent.mkdir(parents=True, exist_ok=True)
    if not WATCH_LOCK.exists() or WATCH_LOCK.stat().st_size == 0:
        WATCH_LOCK.write_text("0", encoding="utf-8")

    for _ in range(3):
        lock = Lock(str(WATCH_LOCK), mode="r+", timeout=0)
        try:
            lock.acquire()
        except (LockException, TimeoutError, OSError):
            # 锁被占着：对方要么正在写，要么已经跑起来了。
            # 更新（或同代）的实例拥有它，让位；更旧的才杀。
            cur_token, cur_pid = _read_watch_pid()
            if cur_pid and cur_pid != os.getpid() and _pid_alive(cur_pid):
                if cur_token >= token:
                    return False
                _kill_watch(cur_pid)
            time.sleep(1.0)
            continue

        try:
            cur_token, cur_pid = _read_watch_pid()
            if cur_pid and cur_pid != os.getpid() and _pid_alive(cur_pid):
                if cur_token >= token:
                    return False  # 本代或更新的一直在跑，别再杀来杀去
                _kill_watch(cur_pid)
                time.sleep(0.5)
            WATCH_PID.write_text(f"{token}|{os.getpid()}", encoding="utf-8")
            return True
        finally:
            try:
                lock.release()
            except Exception:  # noqa: BLE001
                pass

    return False


def _claim_watch_slot_nolock(token: int) -> bool:
    """无 portalocker 时的回退版本（有窗口期，尽量不走这里）。"""
    _, cur_pid = _read_watch_pid()
    if cur_pid and cur_pid != os.getpid() and _pid_alive(cur_pid):
        _kill_watch(cur_pid)
        time.sleep(0.6)

    WATCH_PID.parent.mkdir(parents=True, exist_ok=True)
    WATCH_PID.write_text(f"{token}|{os.getpid()}", encoding="utf-8")
    return True


def watch() -> None:
    """常驻 IM 监听，事件以 JSONL 写到 stdout（每行一个 JSON）。"""
    from goofish_cli.commands.message.watch import watch as cli_watch

    # cli_watch 内部自己写 stdout；不要外层再包 JSON。
    cli_watch()


def _release_watch_slot() -> None:
    try:
        _, pid = WATCH_PID.read_text(encoding="utf-8").strip().split("|")
        if int(pid) == os.getpid():
            WATCH_PID.unlink()
    except Exception:  # noqa: BLE001
        pass


def _claim_serve_slot() -> bool:
    """同一时间只留一个 serve 连 IM；返回 False 表示自己该让位退出。

    和 watch 的「杀旧留新」不同：这里**先到者胜**。多个 serve 同时连 IM 会被
    平台判定异常抓取（会话分页直接 400 flow controled），所以宁可让后来的
    实例退场、由已有的那一个继续跑，也不要两边互相杀来杀去。
    已有的 serve 心跳过期（进程已死）才接管。
    """
    def _read() -> tuple[float, int]:
        try:
            beat, pid = SERVE_PID.read_text(encoding="utf-8").strip().split("|")
            return float(beat), int(pid)
        except Exception:  # noqa: BLE001 — 没文件 / 格式坏都当没有
            return 0.0, 0

    try:
        from portalocker import Lock, LockException
    except ImportError:
        beat, pid = _read()
        if pid and pid != os.getpid() and _pid_alive(pid) and time.time() - beat < 120:
            return False
        SERVE_PID.write_text(f"{time.time()}|{os.getpid()}", encoding="utf-8")
        return True

    SERVE_LOCK.parent.mkdir(parents=True, exist_ok=True)
    if not SERVE_LOCK.exists() or SERVE_LOCK.stat().st_size == 0:
        SERVE_LOCK.write_text("0", encoding="utf-8")

    for _ in range(3):
        lock = Lock(str(SERVE_LOCK), mode="r+", timeout=0)
        try:
            lock.acquire()
        except (LockException, TimeoutError, OSError):
            time.sleep(0.5)
            continue
        try:
            beat, pid = _read()
            if pid and pid != os.getpid() and _pid_alive(pid):
                # 对方刚心跳过（<120s）→ 它在正常跑，自己让位。
                if time.time() - beat < 120:
                    return False
                # 心跳过期但进程还在：可能是卡死，杀掉接管。
                _kill_watch(pid)
                time.sleep(0.5)
            SERVE_PID.write_text(f"{time.time()}|{os.getpid()}", encoding="utf-8")
            return True
        finally:
            try:
                lock.release()
            except Exception:  # noqa: BLE001
                pass
    return False


def _touch_serve_slot() -> None:
    """续心跳：长时间运行的 serve 要定期刷新，否则会被误判为卡死而被接管。"""
    try:
        beat, pid = SERVE_PID.read_text(encoding="utf-8").strip().split("|")
        if int(pid) == os.getpid():
            SERVE_PID.write_text(f"{time.time()}|{os.getpid()}", encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass


def _release_serve_slot() -> None:
    try:
        _, pid = SERVE_PID.read_text(encoding="utf-8").strip().split("|")
        if int(pid) == os.getpid():
            SERVE_PID.unlink()
    except Exception:  # noqa: BLE001
        pass


def _emit(obj: dict[str, Any]) -> None:
    print(json.dumps(obj, ensure_ascii=False), flush=True)


# ---------------------------------------------------------------------------
# serve：常驻 IM 进程。
#
# 每条短命令都要重新 `uv run` 起一个 Python（1~2 秒），而 chats/history/send
# 每次还新开一条 IM 连接、把常驻监听踢下线。serve 只建一条连接，stdin 读命令、
# stdout 写结果，收发的推送也走同一条连接。
#
# 协议（每行一个 JSON）：
#   请求  {"id":1,"op":"chats"|"history"|"send","args":{...}}
#   结果  {"id":1,"ok":true,"data":...} / {"id":1,"ok":false,"error":"..."}
#   事件  {"event":"message",...} / {"event":"read",...}  （服务端推送）
# ---------------------------------------------------------------------------
def logger_serve(message: str) -> None:
    """serve 进程的诊断日志走 stderr，不污染 stdout 的 JSON 协议。"""
    try:
        sys.stderr.write(f"[serve] {message}\n")
        sys.stderr.flush()
    except Exception:  # noqa: BLE001
        pass


def _http_chats(limit: int, timeout: float = 15.0) -> dict[str, Any]:
    """HTTP 版会话列表（IM 分页被流控时的兜底）。

    必须带超时：这里是同步调用，一旦卡住会堵死 serve 的主循环，
    宿主看到的就是「请求永远不返回」（2026-11-27 晚实测卡了 8 分钟）。
    """
    from goofish_cli.commands.message.list_chats import list_chats

    box: dict[str, Any] = {}

    def _run() -> None:
        try:
            box["data"] = list_chats(fetch_num=int(limit), watch_secs=0)
        except Exception as exc:  # noqa: BLE001 — 交给调用方判断
            box["error"] = exc

    worker = threading.Thread(target=_run, daemon=True)
    worker.start()
    worker.join(timeout)
    if worker.is_alive():
        # 线程还活着：不要等它，直接按超时处理（daemon 线程不会阻止退出）。
        raise GoofishError(f"HTTP 会话列表超时（{int(timeout)}s）")
    if "error" in box:
        raise box["error"]
    data = box.get("data") or {}
    sessions = data.get("sessions") if isinstance(data, dict) else data
    return {"sessions": sessions or [], "total": len(sessions or []), "source": "http"}


def _is_flow_control(exc: Any) -> bool:
    """识别闲鱼流控。IM 与服务端措辞可能不同，统一在这里判断。"""
    text = str(exc or "")
    lowered = text.lower()
    return (
        "flow control" in lowered
        or "flowcontroled" in lowered
        or "流控" in text
        or "too many request" in lowered
        or "请求过于频繁" in text
    )


def _conversation_row(conv: dict[str, Any], self_unb: str) -> dict[str, Any] | None:
    """把一条 userConvs 条目解析成插件内部统一的会话结构。

    CLI 的 chats() 与 serve 的 _chats() 共用这一份：以前各写一份，
    修一处另一处照旧出问题（2026-12-01 只修了 CLI，插件实际走的 serve 没受益）。
    解析不出有效 peer 时返回 None。
    """
    single = conv.get("singleChatConversation") or {}
    cid = str(single.get("cid") or "").split("@")[0]
    if not cid:
        return None
    first = str(single.get("pairFirst") or "").split("@")[0]
    second = str(single.get("pairSecond") or "").split("@")[0]
    peer = second if first == self_unb else first
    if not peer or peer == "0":
        return None

    ext = single.get("extension") or {}
    if isinstance(ext, str):
        try:
            ext = json.loads(ext)
        except (ValueError, TypeError):
            ext = {}
    last = (conv.get("lastMessage") or {}).get("message") or {}
    last_ext = last.get("extension") or {}
    if isinstance(last_ext, str):
        try:
            last_ext = json.loads(last_ext)
        except (ValueError, TypeError):
            last_ext = {}
    sender = str((last_ext or {}).get("senderUserId") or "").split("@")[0]
    nick = str((last_ext or {}).get("reminderTitle") or "")
    # 昵称只认「最后一条确实是这个人发的」的 reminderTitle。
    # squadName_<peer> 不能当昵称：闲鱼往里塞的是**商品类目**（实测同一个买家
    # 会话里出现「软件/网站开发」「其他闲置」），面板就会把不同买家显示成同一个名字。
    # 拿不到时留空，交给 chat-sync 从消息里反查 / user.query 补真实昵称。
    peer_nick = nick if sender == peer and nick else ""
    item_title = str((ext or {}).get("itemTitle") or "") if isinstance(ext, dict) else ""
    # 平台偶尔把商品标题塞进 reminderTitle（买家从商品页发起会话时），当昵称会误导。
    if peer_nick and item_title and peer_nick.strip() == item_title.strip():
        peer_nick = ""

    content = last.get("content") or {}
    custom = content.get("custom") or {}
    text = str(custom.get("summary") or "")
    if not text and custom.get("data"):
        try:
            payload = json.loads(base64.b64decode(custom["data"]))
            text_obj = payload.get("text") or {}
            text = text_obj.get("text", "") if isinstance(text_obj, dict) else str(text_obj)
        except (ValueError, TypeError, UnicodeDecodeError):
            text = ""

    return {
        "session_id": cid,
        "peer_user_id": peer,
        "peer_nick": peer_nick,
        "last_msg": text[:60],
        "ts": int(conv.get("modifyTime") or 0) or None,
        "unread": int(conv.get("redPoint") or 0),
        "item_id": str((ext or {}).get("itemId") or "") if isinstance(ext, dict) else "",
        "item_title": str((ext or {}).get("itemTitle") or "") if isinstance(ext, dict) else "",
        "source": "im",
    }


async def _serve() -> None:
    from goofish_cli.core import Session
    from goofish_cli.core.errors import GoofishError
    from goofish_cli.core.message_history import parse_message
    from goofish_cli.core.sign import generate_mid
    from goofish_cli.core.token import get_access_token
    from goofish_cli.core.ws import (
        build_ack, cid_from_create_ack, connect, create_chat,
        extract_incoming_text, extract_meta_event, extract_push_messages,
        heartbeat_loop, register, send_text, wait_ready,
    )

    session = Session.load()
    # 单实例：多个 serve 同时连 IM 会被平台判定异常抓取，会话分页直接流控。
    # 抢不到槽（已有活跃 serve）就安静退出，让宿主自己重连已有的那条连接。
    if not _claim_serve_slot():
        logger_serve("已有 serve 在运行，本实例让位退出（避免多个 IM 连接互踢）")
        _emit({"event": "error", "message": "superseded: another serve is running"})
        return
    token = get_access_token(session)
    loop = asyncio.get_running_loop()
    pending: dict[str, asyncio.Future[dict[str, Any]]] = {}

    def _emit_event(obj: dict[str, Any]) -> None:
        _emit(obj)

    async def _reader(ws: Any) -> None:
        async for raw in ws:
            try:
                frame = json.loads(raw)
            except (ValueError, TypeError):
                continue
            mid = (frame.get("headers") or {}).get("mid")
            waiter = pending.pop(mid, None) if mid else None
            if waiter is not None:
                if not waiter.done():
                    waiter.set_result(frame)
                continue
            # 没有等待者的帧都是服务端推送：回 ack，再把消息抛给宿主。
            try:
                await ws.send(json.dumps(build_ack(frame)))
            except Exception:  # noqa: BLE001
                pass
            if frame.get("lwp") != "/s/vulcan":
                continue
            for decoded in extract_push_messages(frame):
                meta = extract_meta_event(decoded)
                if meta is not None:
                    _emit_event(meta)
                    continue
                item = extract_incoming_text(decoded)
                if item is not None and (item.get("send_message") or item.get("content_type") == 1):
                    _emit_event(item)

    async def _call(ws: Any, lwp: str, body: Any, timeout: float = 20.0) -> dict[str, Any]:
        mid = generate_mid()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        pending[mid] = fut
        await ws.send(json.dumps({"lwp": lwp, "headers": {"mid": mid}, "body": body}, ensure_ascii=False))
        try:
            return await asyncio.wait_for(fut, timeout)
        finally:
            pending.pop(mid, None)

    im_chats_blocked_until = 0.0

    async def _chats(ws: Any, limit: int) -> dict[str, Any]:
        nonlocal im_chats_blocked_until
        # 被流控后先冷却一分钟，期间直接走 HTTP，别反复撞限流。
        if im_chats_blocked_until and time.time() < im_chats_blocked_until:
            raise GoofishError("会话列表冷却中（上一步被流控）")
        out: list[dict[str, Any]] = []
        cursor: Any = 9007199254740991
        try:
            while len(out) < limit:
                ack = await _call(
                    ws, "/r/Conversation/listNewestPagination",
                    [cursor, min(50, limit - len(out))],
                )
                code = (ack or {}).get("code")
                if code not in (200, None):
                    # 闲鱼会流控（400 The request has been flow controled）；
                    # 抛出去交给 HTTP 兜底，别把「被限流」当成「没有会话」。
                    reason = ((ack or {}).get("body") or {}).get("reason") or f"code={code}"
                    raise GoofishError(f"会话列表被拒绝：{reason}")
                body = (ack or {}).get("body") or {}
                items = body.get("userConvs") or []
                for raw in items:
                    conv = raw.get("singleChatUserConversation") or raw
                    row = _conversation_row(conv, session.unb)
                    if row is not None:
                        out.append(row)
                if body.get("hasMore") not in (1, "1", True) or not items:
                    break
                nxt = body.get("nextCursor")
                if nxt is None:
                    break
                cursor = nxt
        except Exception as exc:  # noqa: BLE001 — 流控/协议异常都退回 HTTP，别当空列表
            logger_serve(f"IM 会话列表失败，改用 HTTP：{exc}")
            # 把原因带出去：上层要据此判断是「被流控」还是「真的没会话」，
            # 否则流控会被当成空列表，水位照样推进，买家消息永远补不回来。
            return {
                "sessions": [],
                "total": 0,
                "im_error": str(exc),
                "flow_controlled": _is_flow_control(exc),
            }
        return {"sessions": out, "total": len(out)}

    async def _history(ws: Any, cid: str, limit: int) -> list[dict[str, Any]]:
        messages: dict[Any, dict[str, Any]] = {}
        cursor: Any = 9007199254740991
        page = 50
        while len(messages) < limit:
            ack = await _call(
                ws, "/r/MessageManager/listUserMessages",
                [f"{cid}@goofish", False, cursor, min(page, limit - len(messages)), False],
            )
            body = (ack or {}).get("body") or {}
            models = body.get("userMessageModels") or []
            for model in models:
                item = parse_message(model, cid)
                messages[item["message_id"] or len(messages)] = item
            if len(messages) >= limit or body.get("hasMore") not in (1, "1", True):
                break
            cursor = body.get("nextCursor")
            if cursor is None or not models:
                break
        ordered = sorted(messages.values(), key=lambda m: m.get("created_at") or 0)
        return ordered[-limit:]

    async def _send(ws: Any, args: dict[str, Any]) -> dict[str, Any]:
        from goofish_cli.core.ws import send_image

        cid = str(args.get("cid") or "")
        toid = str(args.get("toid") or "")
        item_id = str(args.get("itemId") or "")
        text = str(args.get("text") or "")
        kind = str(args.get("kind") or "text")
        url = str(args.get("url") or "")
        width = int(args.get("width") or 0)
        height = int(args.get("height") or 0)
        if not toid:
            raise GoofishError("缺少 toid")
        # 已有会话就按 cid 直接发。
        # 以前只要 item_id 非空就无条件 create_chat，等于每一轮回复都重新建立会话：
        # 平台若按 (买家, 商品) 命中了别的会话，消息就落到了不相干的地方；
        # 而且回包里拿不到 cid 时会直接失败（"创建会话失败：回包里没有 cid"）。
        has_cid = cid not in ("", "0")
        if item_id and not has_cid:
            create_mid = await create_chat(ws, myid=session.unb, toid=toid, item_id=item_id)
            fut: asyncio.Future[dict[str, Any]] = loop.create_future()
            pending[create_mid] = fut
            try:
                create_ack = await asyncio.wait_for(fut, 15)
            finally:
                pending.pop(create_mid, None)
            created = cid_from_create_ack(create_ack)
            if not created:
                raise GoofishError("创建会话失败：回包里没有 cid，未发送")
            cid = created
        elif not has_cid:
            raise GoofishError("未知会话 cid；新会话请传 itemId 先创建单聊")
        if kind == "image":
            if not url:
                raise GoofishError("发送图片需要 url")
            mid = await send_image(
                ws, myid=session.unb, cid=cid, toid=toid, url=url,
                width=width or 600, height=height or 600,
            )
        else:
            mid = await send_text(ws, myid=session.unb, cid=cid, toid=toid, text=text)
        fut = loop.create_future()
        pending[mid] = fut
        try:
            ack = await asyncio.wait_for(fut, 15)
        finally:
            pending.pop(mid, None)
        if (ack or {}).get("code") != 200:
            raise GoofishError(f"发送未被服务端接受：code={(ack or {}).get('code')}")
        body = (ack or {}).get("body") or {}
        # 帧成功（code=200）不等于「买家真的收到了」：风控/限流时服务端会在
        # body 里给出 rejectReason，或者干脆标记为被 flow control 拦下。
        # 把这两个都透传给上位，让发送方自己决定「这条到底算不算发出去了」。
        reject = str(body.get("rejectReason") or body.get("reason") or "")
        flow = _is_flow_control(reject)
        return {
            "cid": cid, "toid": toid, "kind": "text", "ok": True,
            "mid": mid, "message_id": str(body.get("messageId", "")),
            "ack": {"code": (ack or {}).get("code"), "reject": reject, "flow": flow},
        }

    async with connect(session) as ws:
        mids = await register(ws, session, token)
        # 握手要先独占连接：wait_ready 自己读帧，和 reader 并发读会冲突。
        if not await wait_ready(ws, mids=mids):
            raise GoofishError("IM 连接未就绪")
        heartbeat = asyncio.create_task(heartbeat_loop(ws))
        reader = asyncio.create_task(_reader(ws))
        # 连接 watchdog 与心跳：
        # - 心跳只在「WS 连接还活着」时续；WS 断开后不再续，等 120s 后被新 serve 接管，
        #   而不是让一个 WS 已死但进程还在的 serve 永远占着 serve.pid（2027-01-01 现场）。
        # - reader 结束（WS 关闭）时从内部取消主循环（不等下一行 stdin），
        #   让进程干净退出、释放槽位，宿主侧 im.js 会自动重连并接管。
        stop_event = asyncio.Event()
        reader_task = reader
        pending_lines: list[str] = []

        def _on_reader_done(_task: asyncio.Task) -> None:
            if not _task.cancelled() and _task.exception() is not None:
                logger_serve(f"IM reader 异常退出：{_task.exception()}")
            stop_event.set()
            try:
                _release_serve_slot()
            except Exception:  # noqa: BLE001
                pass

        reader_task.add_done_callback(_on_reader_done)
        beat_done = asyncio.Event()

        async def _serve_beat() -> None:
            """独立心跳任务：只在 WS 还活着时续 serve.pid。

            WS 断开后 reader 结束 → 不再续心跳 → 120s 后新 serve 可接管，
            避免「进程活着但 WS 已死」的 serve 永远占着 serve.pid。
            """
            while not beat_done.is_set() and not stop_event.is_set() and not reader.done():
                await asyncio.sleep(30)
                if beat_done.is_set() or stop_event.is_set() or reader.done():
                    break
                _touch_serve_slot()

        beat_task = asyncio.create_task(_serve_beat())

        async def _wait_stdin() -> None:
            while True:
                line = await asyncio.to_thread(sys.stdin.readline)
                if not line:
                    stop_event.set()
                    return
                if stop_event.is_set():
                    return
                pending_lines.append(line)

        stdin_task = asyncio.create_task(_wait_stdin())
        try:
            _emit({"event": "ready", "unb": session.unb, "tracknick": session.tracknick})
            while not stop_event.is_set():
                if not pending_lines:
                    try:
                        await asyncio.wait_for(stop_event.wait(), 0.2)
                    except asyncio.TimeoutError:
                        pass
                    if stop_event.is_set():
                        break
                if pending_lines:
                    line = pending_lines.pop(0)
                else:
                    continue
                line = line.strip()
                if not line:
                    continue
                try:
                    cmd = json.loads(line)
                except ValueError:
                    continue
                req_id = cmd.get("id")
                op = str(cmd.get("op") or "")
                args = cmd.get("args") or {}
                try:
                    if op == "chats":
                        limit = int(args.get("limit") or 60)
                        flow = False
                        im_error = ""
                        try:
                            data = await _chats(ws, limit)
                            flow = bool(data.get("flow_controlled"))
                            im_error = str(data.get("im_error") or "")
                        except Exception as exc:  # noqa: BLE001
                            logger_serve(f"IM 会话列表失败：{exc}")
                            flow = _is_flow_control(exc)
                            im_error = str(exc)
                            im_chats_blocked_until = time.time() + 60
                            data = {"sessions": []}
                        if not data.get("sessions"):
                            # IM 分页被流控时用 HTTP 会话列表兜底（短命令一直是这么做的）。
                            # 兜底必须带超时，否则会堵死主循环。
                            try:
                                data = await asyncio.to_thread(_http_chats, limit, 15.0)
                            except Exception as exc:  # noqa: BLE001
                                logger_serve(f"HTTP 会话列表兜底失败：{exc}")
                                data = {"sessions": [], "total": 0}
                                flow = flow or _is_flow_control(exc)
                                im_error = im_error or str(exc)
                        # 把「是否被流控」显式告诉宿主：它决定要不要推进水位。
                        data["flow_controlled"] = bool(flow) or bool(data.get("flow_controlled"))
                        if im_error:
                            data["im_error"] = im_error
                        # HTTP 兜底只回系统通知会话（通知/精选/交易消息…），没有真实买家。
                        # 这种情况不能当成「全量」，否则宿主会把 6 条系统会话固化下来，
                        # 真实买家会话永远补不回来。IM 分页成功时才算可能完整。
                        used_http_fallback = bool(data.get("source") == "http")
                        data["partial"] = used_http_fallback or bool(data.get("flow_controlled"))
                        data["source"] = str(data.get("source") or "im")
                    elif op == "history":
                        data = await _history(ws, str(args.get("cid") or ""), int(args.get("limit") or 30))
                    elif op == "send":
                        data = await _send(ws, args)
                    elif op == "ping":
                        data = {"ok": True}
                    else:
                        raise GoofishError(f"unknown op: {op}")
                    _emit({"id": req_id, "ok": True, "data": data})
                except Exception as exc:  # noqa: BLE001
                    _emit({"id": req_id, "ok": False, "error": str(exc)})
        finally:
            beat_done.set()
            reader.cancel()
            heartbeat.cancel()
            beat_task.cancel()
            stdin_task.cancel()
            _release_serve_slot()


async def _launch_browser(pw: Any, headless: bool = False) -> Any:
    """优先系统 Edge，其次 bundled Chromium，最后系统 Chrome。

    扫码登录必须 headful（headless 指纹会让 passport 二维码不渲染）；
    令牌续期先试 headless，失败由调用方回退 headful。
    """
    args = ["--window-position=1200,600", "--window-size=520,700"]
    for kwargs in ({"channel": "msedge"}, {}, {"channel": "chrome"}):
        try:
            return await pw.chromium.launch(headless=headless, args=args, **kwargs)
        except Exception:  # noqa: BLE001 — 逐个降级
            continue
    raise RuntimeError("没有可用的浏览器：请安装 Edge，或运行 playwright install chromium")


def _cookie_value_map(cookies: list[dict[str, Any]]) -> dict[str, str]:
    """cookie 列表 → {name: value}，只保留有值的。"""
    return {c["name"]: c["value"] for c in cookies if c.get("name") and c.get("value")}


def _login_cookies_ready(
    cookies: list[dict[str, Any]],
    baseline: dict[str, str] | None = None,
) -> tuple[bool, str]:
    """判断这批 cookie 是否已构成有效登录态。

    实测游客访问登录页时：cookie2 ✔、_m_h5_tk ✔、unb ✘、lgc ✘。
    所以 cookie2/_m_h5_tk 游客也有，**只有 unb 是登录后才出现的**，主判据用 unb。
    不能把 lgc 当必需：闲鱼不保证下发它，加了会导致「扫了码窗口也不关」。
    """
    now = _cookie_value_map(cookies)
    unb = now.get("unb", "")
    if not unb:
        return False, "尚未登录（没有 unb）"
    if baseline:
        old_unb = baseline.get("unb", "")
        if old_unb and unb == old_unb:
            return False, "unb 未变化（扫码尚未在手机上确认）"
    missing = [k for k in ("_m_h5_tk", "cookie2") if not now.get(k)]
    if missing:
        return False, f"缺少登录 cookie {','.join(missing)}"
    return True, ""


async def _wait_for_cookie(context: Any, name: str, timeout: float) -> bool:
    """等浏览器上下文里出现指定 cookie，超时返回 False。"""
    deadline = time.monotonic() + timeout
    while True:
        if _cookie_value_map(await context.cookies()).get(name):
            return True
        if time.monotonic() >= deadline:
            return False
        await asyncio.sleep(0.3)


# 直接在 DOM 上点击：扫码窗口比登录 iframe 窄，按钮可能在可视区外。
_CLICK_KEEP_LOGIN_JS = """() => {
  for (const box of document.querySelectorAll('.keep-login-confirm.show')) {
    const buttons = [...box.querySelectorAll('button.keep-login-confirm-btn')];
    const label = (b) => (b.textContent || '').trim();
    const btn = buttons.find((b) => b.classList.contains('primary') && !label(b).startsWith('不'))
      || buttons.find((b) => label(b).startsWith('保持'));
    if (btn) { btn.click(); return true; }
  }
  return false;
}"""


async def _click_keep_login(page: Any) -> bool:
    """在 passport 登录框里点「保持登录状态」的「保持」按钮。"""
    for frame in list(page.frames):
        if "passport" not in (frame.url or ""):
            continue
        try:
            if await frame.evaluate(_CLICK_KEEP_LOGIN_JS):
                return True
        except Exception:  # noqa: BLE001 — 页面正在跳转时 frame 会失效
            continue
    return False


async def _confirm_keep_login(page: Any, context: Any, timeout: float = 15.0) -> bool:
    """扫码确认后留在原页面，完成「保持登录」并等长期凭证下发。

    手机确认后闲鱼先下发 unb，再弹出保持登录确认框；havana_lgc2_77 等长期凭证
    要点了「保持」才会下发。确认框 8 秒不操作会自动选「不保持」。
    平台没有要求确认时，等页面自己跳走或短暂等待后返回。
    """
    started = time.monotonic()
    clicked_at = 0.0
    clicks = 0
    while time.monotonic() - started < timeout:
        flat = _cookie_value_map(await context.cookies())
        if _has_long_login(flat):
            # 让站点自己完成跳转，避免打断刚发出的确认请求。
            for _ in range(12):
                if "/login" not in (page.url or ""):
                    break
                await asyncio.sleep(0.25)
            return True
        if "/login" not in (page.url or ""):
            return False
        now = time.monotonic()
        if clicks < 2 and now - clicked_at > 4.0 and await _click_keep_login(page):
            clicked_at = now
            clicks += 1
        if not clicks and not flat.get("KLNotice") and now - started > 3.0:
            return False
        await asyncio.sleep(0.25)
    print("[login] 等待保持登录确认超时，按当前登录态继续", file=sys.stderr)
    return _has_long_login(_cookie_value_map(await context.cookies()))


async def _wait_login_effective(
    page: Any,
    context: Any,
    unb: str,
    timeout: float = 45.0,
) -> tuple[list[dict[str, Any]], bool, str]:
    """扫码确认后，等闲鱼站点自己把登录态落定，并用接口验证一次。

    为什么不能「看到 unb 就写盘」：游客态本来就有 cookie2 / _m_h5_tk，
    unb 一冒出来就截图存盘时，cookie2 很可能还是游客那份 session。
    于是 cookies.json 里 unb 有了、session 没换，probe 回 FAIL_SYS_SESSION_EXPIRED，
    面板就成了「扫码完成后仍然显示登录已过期」（2026-12-03 现场）。

    做法：重新访问首页让 passport 完成跳转 → 每轮收集 cookie 并**在内存里**
    验证（不写盘）→ 验证通过才算成功。超时则把最后一轮 cookie 交回去，
    由调用方带 verified=False 汇报。
    """
    try:
        kept = await _confirm_keep_login(page, context)
    except Exception as e:  # noqa: BLE001 — 拿不到长期凭证也要保住这次登录
        kept = False
        print(f"[login] 保持登录确认失败：{e}", file=sys.stderr)

    deadline = time.monotonic() + timeout
    last_reason = "等待站点刷新登录态"
    last_records: list[dict[str, Any]] = []
    attempt = 0
    while time.monotonic() < deadline:
        attempt += 1
        try:
            if attempt > 1 or "/login" in (page.url or ""):
                await page.goto(SITE_HOME_URL, wait_until="domcontentloaded", timeout=20000)
            await page.wait_for_timeout(1500)
            if kept and attempt == 1:
                # 首页会自动做一次静默续登并写入 sdkSilent，等它落定再保存。
                await _wait_for_cookie(context, "sdkSilent", timeout=5.0)
        except Exception as e:  # noqa: BLE001 — 跳转失败不算致命，继续验证
            last_reason = f"首页跳转失败：{e}"
        records = _prefer_goofish([
            {
                "name": c["name"],
                "value": c["value"],
                "domain": c.get("domain", ""),
                "path": c.get("path", "/"),
            }
            for c in await context.cookies()
            if c.get("name") and c.get("value")
        ])
        flat = {r["name"]: r["value"] for r in records}
        last_records = records
        if flat.get("unb") and unb and flat["unb"] != unb:
            last_reason = f"登录账号不一致（{flat['unb']} ≠ {unb}）"
        else:
            try:
                candidate = _session_from_records(records, unb, flat.get("tracknick", ""), "")
                probe = _probe_login(candidate, timeout=10.0)
            except Exception as e:  # noqa: BLE001 — 验证本身出错不能中断扫码流程
                probe = {"ok": False, "reason": f"验证出错：{e}"}
            if probe.get("ok"):
                return candidate.cookie_records, True, ""
            last_reason = probe.get("reason") or last_reason
        await asyncio.sleep(2)
    print(f"[login] 登录态未在 {int(timeout)}s 内生效（尝试 {attempt} 次）：{last_reason}", file=sys.stderr)
    return last_records, False, last_reason


async def _login_qr(timeout: int = 180) -> None:
    """扫码登录：把二维码以 PNG base64 打到 stdout，成功后写回 cookies.json。

    事件行（每行一个 JSON）：
      {"event":"qr","image":"data:image/png;base64,..."}
      {"event":"done","unb":"...","tracknick":"...","verified":true}
      {"event":"error","message":"..."}
    """
    from playwright.async_api import async_playwright

    from goofish_cli.core.qr_login import HOME_URL, _find_passport_frame
    from goofish_cli.core.session import resolve_cookie_path, write_cookies_json

    async with async_playwright() as pw:
        browser = await _launch_browser(pw)
        context = await browser.new_context(locale="zh-CN", timezone_id="Asia/Shanghai")
        try:
            page = await context.new_page()
            await page.goto(HOME_URL, wait_until="domcontentloaded")
            await page.wait_for_timeout(1500)

            frame = await _find_passport_frame(page)
            if frame is None:
                _emit({"event": "error", "message": "登录页没有出现 passport 二维码区域"})
                return

            try:
                await frame.wait_for_selector(".qrcode-login", timeout=30000)
            except Exception as e:  # noqa: BLE001
                _emit({"event": "error", "message": f"二维码未渲染：{e}"})
                return

            png = await frame.locator(".qrcode-login").screenshot()
            _emit({
                "event": "qr",
                "image": "data:image/png;base64," + base64.b64encode(png).decode("ascii"),
            })

            # 进登录页那一刻就存在的 cookie 是游客态，之后才下发的是登录态。
            # 实测游客也有 cookie2 / _m_h5_tk，只有 unb 是登录后才出现的，
            # 所以判定要落到 unb 上；不能用 lgc（闲鱼不保证下发，会导致窗口永不关闭）。
            baseline = _cookie_value_map(await context.cookies())

            deadline = time.monotonic() + timeout
            last_reason = "等待扫码"
            while time.monotonic() < deadline:
                cookies = await context.cookies()
                ok, reason = _login_cookies_ready(cookies, baseline)
                if not ok:
                    last_reason = reason
                if ok:
                    unb = next((c["value"] for c in cookies if c["name"] == "unb"), "")
                    # 先让站点把 session 落定并验证，再把 cookie 交给上层；
                    # 否则面板会拿到一份「有 unb、session 却还是游客」的登录态。
                    try:
                        records, verified, why = await _wait_login_effective(page, context, unb)
                    except Exception as e:  # noqa: BLE001 — 验证环节炸了也不能让这次扫码白扫
                        records = _prefer_goofish([
                            {
                                "name": c["name"],
                                "value": c["value"],
                                "domain": c.get("domain", ""),
                                "path": c.get("path", "/"),
                            }
                            for c in await context.cookies()
                            if c.get("name") and c.get("value")
                        ])
                        verified, why = False, f"验证出错：{e}"
                    if not records:
                        _emit({"event": "error", "message": f"扫码成功但拿不到登录 cookie：{why}"})
                        return
                    flat = {r["name"]: r["value"] for r in records}
                    cookie_path = Path(resolve_cookie_path())
                    write_cookies_json(cookie_path, records)
                    try:
                        _silent_state_path(cookie_path, unb).unlink()
                    except OSError:
                        pass
                    # 扫码换了登录，旧的 IM accessToken 对不上，必须丢掉重签。
                    try:
                        (Path.home() / ".goofish-cli" / "im_token.json").unlink()
                    except OSError:
                        pass
                    _emit({
                        "event": "done",
                        "unb": unb,
                        "tracknick": flat.get("tracknick", ""),
                        "verified": bool(verified),
                        "keepLogin": _has_long_login(flat),
                        "reason": "" if verified else why,
                    })
                    return
                await asyncio.sleep(1)
            _emit({
                "event": "error",
                "message": f"{timeout}s 内未完成扫码（最后状态：{last_reason}）",
            })
        finally:
            # 扫码完成后一定要把浏览器窗口关掉：先 context 再 browser，
            # 各限时 8 秒，避免 Playwright 在 Windows 上卡住留下窗口。
            try:
                await asyncio.wait_for(context.close(), timeout=8)
            except Exception:  # noqa: BLE001
                pass
            try:
                await asyncio.wait_for(browser.close(), timeout=8)
            except Exception:  # noqa: BLE001
                pass


COMMANDS = {
    "sold-list": lambda a: sold_list(a.get("pageNumber", 1), a.get("queryCode", "NOT_SHIP")),
    "confirm": lambda a: confirm(a["orderId"], a.get("tradeText", "")),
    "send": lambda a: send(a.get("cid", "0"), a["toid"], a["text"], a.get("itemId", "")),
    "status": lambda a: status(),
    "history": lambda a: history(a["cid"], int(a.get("limit", 10))),
    "items": lambda a: items(int(a.get("limit", 50))),
    "chats": lambda a: chats(int(a.get("fetchNum", 200))),
    "user-info": lambda a: user_info(a["cid"], bool(a.get("owner"))),
    "item-detail": lambda a: item_detail(a["itemId"]),
    "order-detail": lambda a: order_detail(a["orderId"]),
    "publish": lambda a: publish(
        a["title"], a["desc"], a.get("images", []),
        float(a.get("price", 0)),
        a.get("originalPrice"), a.get("delivery", "无需邮寄"),
        float(a.get("postPrice", 0)), a.get("locationJson", ""),
        a.get("specs"), a.get("skuRows"), a.get("quantity", 1),
    ),
    "draft-publish": lambda a: draft_publish(
        a["title"], a["desc"], a.get("images", []),
        float(a.get("price", 0)),
        a.get("originalPrice"), a.get("delivery", "无需邮寄"),
        float(a.get("postPrice", 0)), a.get("locationJson", ""),
        a.get("specs"), a.get("skuRows"), a.get("quantity", 1),
        draft_id=a.get("draftId", ""),
    ),
    "refresh": lambda a: refresh_session(bool(a.get("headful"))),
    "keepalive": lambda a: keepalive(),
    # 商品写操作。注意 COMMANDS 在函数定义之前求值，必须用 lambda 延迟——
    # 直接写 item_update 会 NameError（这个文件里 publish 也是这么摆的）。
    "item-edit-detail": lambda a: item_edit_detail(a["itemId"], a.get("mode", "")),
    "item-status": lambda a: check_web_editable(a["itemId"]),
    "account-mode": lambda a: detect_account_mode(),
    "item-update": lambda a: item_update(a["itemId"], a.get("patch") or {}),
    "item-sku-detail": lambda a: item_sku_detail(a["itemId"]),
    "item-sku-update": lambda a: item_sku_update(a["itemId"], a.get("updates") or []),
    "item-delete": lambda a: item_delete(a["itemId"]),
    "item-online": lambda a: item_online(a["itemId"]),
    "item-offline": lambda a: item_offline(a["itemId"]),
    "item-polish": lambda a: item_polish(a["itemId"]),
    "media-upload": lambda a: media_upload(a["path"]),
    "category-recommend": lambda a: category_recommend(a["title"], a.get("imagesJson", "[]")),
}


# 平台商品状态：0 = 在售，1 = 已下架。
_ITEM_ONLINE = "0"


# ---- 鱼小铺卖家后台链路（参考 xianyu-auto-reply 的抓包结论）----
# 个人版：mtop.idle.pc.idleitem.*     （Origin www.goofish.com）
# 鱼小铺：mtop.idle.pc.backend.idleitem.*（Origin seller.goofish.com + COMMONPRO）
# 实测：鱼小铺账号调个人版编辑会返回 FAIL_BIZ_PC_NOT_SUPPORT_PUBLISH_OR_EDIT，
# 换成 backend 链路就 SUCCESS。所以两种模式都要支持，按 preget 的判定分流。
_SELLER_ORIGIN = "https://seller.goofish.com"
_SELLER_REFERER = "https://seller.goofish.com/?site=COMMONPRO"
_SELLER_SPM = "a21107h.42826273.0.0"
_SELLER_EXTRA_PARAMS = {"idle_site_biz_code": "COMMONPRO"}
_SELLER_EXTRA_HEADERS = {"idle_site_biz_code": "COMMONPRO", "idle_user_group_member_id": ""}


def _seller_call(session: Any, api: str, data: dict[str, Any], version: str = "1.0") -> dict[str, Any]:
    """调鱼小铺卖家后台接口（Origin/Referer/站点标识都指向 seller.goofish.com）。"""
    from goofish_cli.core.mtop import call

    return call(
        session, api=api, data=data, version=version,
        spm_cnt=_SELLER_SPM,
        extra_params=dict(_SELLER_EXTRA_PARAMS),
        headers={"Origin": _SELLER_ORIGIN, "Referer": _SELLER_REFERER, **_SELLER_EXTRA_HEADERS},
    )


def _specs_from_sku_list(detail: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """从 itemSkuList 反推 itemProperties / 完整的 itemSkuList 载荷。

    editdetail **不返回 itemProperties**，而 edit 是全量覆盖提交——不带它平台就认为
    规格定义没了。参考项目 xianyu-auto-reply 的 _map_specifications 正是这么反推的：
    靠 propertySortOrder / valueSortOrder 还原顺序，缺失时退化为首次出现顺序。
    """
    skus = detail.get("itemSkuList") or []
    if not skus:
        return [], []

    spec_values: dict[str, list[str]] = {}
    spec_order: dict[str, int] = {}
    value_order: dict[tuple[str, str], int] = {}
    rows: list[dict[str, Any]] = []
    for sku in skus:
        if not isinstance(sku, dict):
            continue
        specs: dict[str, str] = {}
        for prop in sku.get("propertyList") or []:
            if not isinstance(prop, dict):
                continue
            name = str(prop.get("propertyText") or "").strip()
            value = str(prop.get("valueText") or prop.get("actualValueText") or "").strip()
            if not name or not value:
                continue
            specs[name] = value
            values = spec_values.setdefault(name, [])
            spec_order.setdefault(name, int(prop.get("propertySortOrder") or 0))
            value_order.setdefault((name, value), int(prop.get("valueSortOrder") or 0))
            if value not in values:
                values.append(value)
        if not specs:
            continue
        rows.append({"specs": specs, "sku": sku})

    ordered_names = sorted(spec_values, key=lambda n: spec_order.get(n, 0))
    item_properties = [
        {
            "propertyName": name,
            "supportImage": False,
            "propertyValues": [
                {"propertyValue": v}
                for v in sorted(spec_values[name], key=lambda v: value_order.get((name, v), 0))
            ],
        }
        for name in ordered_names
    ]
    return item_properties, rows


_WEB_EDIT_BLOCKED = (
    "FAIL_BIZ_PC_NOT_SUPPORT_PUBLISH_OR_EDIT",
    "LEAD_ITEM_NOT_SUPPORT_CURRENT_EDIT_PATH",
)


def check_web_editable(item_id: str) -> dict[str, Any]:
    """判断这个商品能不能在网页端编辑（不改动任何东西）。

    平台对**线索宝贝（服务类目，attribute_product 含 leadItem）** 关闭了网页编辑，
    怎么提交都返回 FAIL_BIZ_PC_NOT_SUPPORT_PUBLISH_OR_EDIT。与其让用户点一次报一次错，
    不如提前问清楚：详情里能拿到特征就直接判，拿不到再让调用方按报错处理。
    """
    detail = item_edit_detail(item_id)
    attributes = str(detail.get("attribute_product") or "")
    lead = "leadItem" in attributes
    reasons = []
    if lead:
        reasons.append("线索宝贝（服务类目）平台不允许网页编辑")
    if str(detail.get("leadCard") or "") == "1" and not lead:
        reasons.append("平台标记为线索卡商品")
    skill = detail.get("itemSkillDTO") or {}
    if skill.get("skillCategoryName"):
        reasons.append(f"服务类目：{skill['skillCategoryName']}")
    return {
        "item_id": str(item_id),
        "web_editable": not lead,
        "attribute_product": attributes,
        "category": (detail.get("itemCatDTO") or {}).get("catName", ""),
        "reasons": reasons,
        "hint": "该商品只能在闲鱼 App 内修改" if lead else "",
    }


def _seller_edit(session: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """提交编辑。backend 链路要求把整个 payload 序列化成字符串放进 inputJson。

    直接平铺传会被平台拒：FAIL_SYS_BIZPARAM_MISSED::缺少业务参数inputJson。

    另外三个场景字段必须改成鱼小铺的值——goofish-cli 的 _build_edit_payload 写死的是
    pcMainPublish（个人版），用它提交 backend 会被拒：
      FAIL_BIZ_PC_NOT_SUPPORT_PUBLISH_OR_EDIT
    参考项目 xianyu-auto-reply 的取值是 sourceId/publishScene = pcBackendPublish、bizcode = pcMainPublish。
    """
    import json as _json

    clean = dict(payload)
    clean["sourceId"] = "pcBackendPublish"
    clean["publishScene"] = "pcBackendPublish"
    clean["bizcode"] = "pcMainPublish"
    return _seller_call(
        session,
        "mtop.idle.pc.backend.idleitem.edit",
        {"inputJson": _json.dumps(clean, ensure_ascii=False, separators=(",", ":"))},
    )


def detect_account_mode() -> dict[str, Any]:
    """判断当前账号是鱼小铺还是个人卖家。

    先问卖家后台的 preget：能调通就是鱼小铺（个人卖家根本没有卖家后台）。
    失败则回落个人版，并标 detection_reliable=False——参考项目强调过，
    鱼小铺账号在个人版页面可能被误判成普通卖家，拿不准时发布链路宁可报错。
    """
    from goofish_cli.core import Session

    session = Session.load()
    try:
        raw = _seller_call(session, "mtop.idle.pc.backend.idleitem.preget",
                           {"publishScene": "pcBackendPublish"})
        data = raw.get("data") or {}
        return {
            "mode": "fishshop",
            "detection_reliable": True,
            "support_sku": bool(data.get("supportSkuOrInventory")),
            "commission": data.get("commissionConfig") or {},
            "violation": data.get("violationInfo") or {},
            "reason": "",
        }
    except Exception as e:  # noqa: BLE001
        msg = str(e)[:200]
        # FAIL_SYS_ / 风控 / 网络异常都说明「没得到业务结论」，不能据此判定是个人卖家。
        untrusted = any(k in msg for k in ("FAIL_SYS_", "风控", "验证", "超时", "网络"))
        return {
            "mode": "personal",
            "detection_reliable": not untrusted,
            "support_sku": False,
            "commission": {},
            "violation": {},
            "reason": msg,
        }


def item_edit_detail(item_id: str, mode: str = "") -> dict[str, Any]:
    """取编辑快照。鱼小铺走 backend 链路，个人卖家走个人版。"""
    from goofish_cli.core import Session
    from goofish_cli.core.mtop import call

    session = Session.load()
    use_backend = mode == "fishshop" or (not mode and detect_account_mode()["mode"] == "fishshop")
    if use_backend:
        raw = _seller_call(session, "mtop.idle.pc.backend.idleitem.editdetail", {"itemId": str(item_id)})
        return raw.get("data") or {}
    raw = call(
        session,
        api="mtop.idle.pc.idleitem.editDetail",
        data={"itemId": str(item_id)},
        version="1.0",
        spm_cnt="a21ybx.item.edit.0.0",
    )
    return raw.get("data") or {}


def item_update(item_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """改在售商品的价格/标题/描述/图片。

    只传要改的字段。**本函数不做「快照 + patch」的合并**——那需要把平台字段
    全量回写才能不丢运费模板/服务承诺/类目属性，属于插件侧 lib/draft.js 的事。
    这里只负责守住一条底线：已下架商品不碰。
    """
    from goofish_cli.commands.item.update import update as cli_update
    from goofish_cli.core import Session

    detail = item_edit_detail(item_id)
    status = str(detail.get("itemStatus") or "").strip()
    if status != _ITEM_ONLINE:
        raise ValueError(
            f"商品不是在售状态（itemStatus={status or '缺失'}）。"
            "编辑已下架商品会把它静默重新上架（quantity 0→1、itemStatus 1→0），"
            "请先在闲鱼操作或改走 App"
        )

    kwargs: dict[str, Any] = {}
    if patch.get("price") is not None:
        kwargs["price"] = float(patch["price"])
    if patch.get("originalPrice") is not None:
        kwargs["originalPrice"] = float(patch["originalPrice"])
    if patch.get("title"):
        kwargs["title"] = str(patch["title"])
    if patch.get("desc"):
        kwargs["desc"] = str(patch["desc"])
    if patch.get("images"):
        kwargs["images"] = list(patch["images"])
    if not kwargs:
        raise ValueError("没有要修改的字段")

    session = Session.load()
    # 鱼小铺走卖家后台的 edit 接口；个人卖家走 goofish-cli 的 PC 链路。
    # 但 goofish-cli 的 update() 不接受原价，改原价只能走「快照 + 回写」这条更通用的路。
    account = detect_account_mode()
    need_snapshot_write = account["mode"] == "fishshop" or kwargs.get("originalPrice") is not None
    if need_snapshot_write:
        from goofish_cli.commands.item.update import _build_edit_payload
        from goofish_cli.core.write_operation import write_operation

        if kwargs.get("price") is not None and (detail.get("itemSkuList") or []):
            raise ValueError(
                f"这个商品有 {len(detail.get('itemSkuList'))} 个规格，改价必须按规格改（item-sku-update）"
            )
        if kwargs.get("images"):
            from goofish_cli.commands.media.upload import upload, validate_image_receipt
            receipts = []
            for p in kwargs["images"]:
                rec = upload(str(p))
                receipts.append(validate_image_receipt(rec) if validate_image_receipt else rec)
            detail_for_build = detail
        else:
            receipts = None
            detail_for_build = detail
        payload = _build_edit_payload(
            detail_for_build, item_id=str(item_id),
            price_cents=str(int(round(float(kwargs["price"]) * 100))) if kwargs.get("price") is not None else None,
            title=kwargs.get("title"),
            desc=kwargs.get("desc"),
            image_receipts=receipts,
        )
        # _build_edit_payload 不管原价，单独补上（抓包字段名是 origPriceInCent）。
        if kwargs.get("originalPrice") is not None:
            price_dto = dict(payload.get("itemPriceDTO") or {})
            orig = int(round(float(kwargs["originalPrice"]) * 100))
            if orig > 0:
                price_dto["origPriceInCent"] = str(orig)
            else:
                price_dto.pop("origPriceInCent", None)
            payload["itemPriceDTO"] = price_dto
        with write_operation(session, "item.write"):
            if account["mode"] == "fishshop":
                raw = _seller_edit(session, payload)
            else:
                from goofish_cli.core.mtop import call as _call
                raw = _call(session, api="mtop.idle.pc.idleitem.edit", data=payload,
                            version="1.0", spm_cnt="a21ybx.publish.0.0")
        return {"item_id": str(item_id), "ok": True, "message": " | ".join(raw.get("ret") or []),
                "mode": account["mode"]}

    return cli_update(str(item_id), **kwargs)


def item_sku_detail(item_id: str) -> dict[str, Any]:
    """读多规格商品的规格清单（价格/库存写在 itemSkuList 里）。"""
    detail = item_edit_detail(item_id)
    return {
        "item_id": str(item_id),
        "item_status": str(detail.get("itemStatus") or ""),
        "base_price_in_cent": str((detail.get("itemPriceDTO") or {}).get("priceInCent") or ""),
        "skus": [
            {
                "sku_id": str(s.get("skuId") or ""),
                "price_in_cent": str(s.get("priceInCent") or ""),
                "quantity": int(s.get("quantity") or 0),
                "specs": [f"{p.get('propertyText')}={p.get('valueText')}"
                          for p in (s.get("propertyList") or [])],
            }
            for s in (detail.get("itemSkuList") or [])
        ],
    }


def item_sku_update(item_id: str, updates: list[dict[str, Any]]) -> dict[str, Any]:
    """按规格改价 / 改库存。

    updates: [{"sku_id": "...", "price": 1.99?, "stock": 10?}, ...]

    做法：拉 editDetail → 在 itemSkuList 里定位 skuId → 只改那两个字段 → 全量回写。
    没在 updates 里的规格原样保留，不会顺手改掉别的规格的价格。
    """
    from goofish_cli.commands.item.update import _build_edit_payload
    from goofish_cli.core import Session
    from goofish_cli.core.write_operation import write_operation
    from goofish_cli.core.mtop import call

    detail = item_edit_detail(item_id)
    status = str(detail.get("itemStatus") or "").strip()
    if status != _ITEM_ONLINE:
        raise ValueError(
            f"商品不是在售状态（itemStatus={status or '缺失'}），改规格会把它重新上架，已拒绝"
        )
    skus = detail.get("itemSkuList") or []
    if not skus:
        raise ValueError("这个商品没有规格，请用普通改价")

    # 线索宝贝这类平台关掉网页编辑的商品，先判掉再说——反复试只会让用户点一次报一次错。
    if "leadItem" in str(detail.get("attribute_product") or ""):
        raise ValueError(
            "这个商品是线索宝贝（服务类目），平台不允许网页端编辑，"
            "请到闲鱼 App 内修改价格"
        )

    by_id = {str(s.get("skuId") or ""): s for s in skus}
    changed: list[dict[str, Any]] = []
    for u in updates or []:
        sku_id = str((u or {}).get("sku_id") or "")
        target = by_id.get(sku_id)
        if target is None:
            raise ValueError(f"找不到规格 {sku_id}")
        before_price = str(target.get("priceInCent") or "")
        before_qty = int(target.get("quantity") or 0)
        if u.get("price") is not None:
            cents = int(round(float(u["price"]) * 100))
            if cents <= 0:
                raise ValueError(f"规格 {sku_id} 的价格必须大于 0")
            target["priceInCent"] = str(cents)
        if u.get("stock") is not None:
            qty = int(u["stock"])
            if qty < 0 or qty > 999999:
                raise ValueError(f"规格 {sku_id} 的库存必须在 0–999999")
            target["quantity"] = qty
        changed.append({
            "sku_id": sku_id,
            "price": {"old": before_price, "new": str(target.get("priceInCent") or "")},
            "quantity": {"old": before_qty, "new": int(target.get("quantity") or 0)},
        })

    if not changed:
        raise ValueError("没有要修改的规格字段")

    session = Session.load()
    # editdetail 不返回 itemProperties，而 edit 是全量覆盖——必须从 itemSkuList 反推补上，
    # 否则平台认为规格定义没了。参考项目 xianyu-auto-reply 的 _map_specifications 就是这么做的。
    detail["itemSkuList"] = skus
    item_properties, _rows = _specs_from_sku_list(detail)
    if item_properties:
        detail["itemProperties"] = item_properties
    payload = _build_edit_payload(detail, item_id=str(item_id))
    account = detect_account_mode()
    if account["mode"] == "fishshop":
        with write_operation(session, "item.write"):
            raw = _seller_edit(session, payload)
        ret = " | ".join(raw.get("ret") or [])
        return {"item_id": str(item_id), "changed": changed, "ok": True, "message": ret, "mode": "fishshop"}
    with write_operation(session, "item.write"):
        raw = call(
            session,
            api="mtop.idle.pc.idleitem.edit",
            data=payload,
            version="1.0",
            spm_cnt="a21ybx.publish.0.0",
        )
    ret = " | ".join(raw.get("ret") or [])
    return {"item_id": str(item_id), "changed": changed, "ok": True, "message": ret, "mode": "personal"}


def item_online(item_id: str) -> dict[str, Any]:
    """重新上架已下架商品（走 PC 编辑重发布链路，仅支持可网页编辑的商品）。

    闲鱼没有单独的「重新上架」mtop；参考 xianyu-mcp-server 的 reshelf_item：
    先取编辑快照，把完整快照原样提交 edit（editDetail 会把已下架商品静默恢复在售）。
    鱼小铺仍走 seller backend 链路；虚拟商品可能被平台限制为仅 App 发布/编辑，
    平台返回 FAIL_BIZ_PC_NOT_SUPPORT_PUBLISH_OR_EDIT 时直接把原因抛给调用方。
    """
    from goofish_cli.commands.item.update import _build_edit_payload
    from goofish_cli.core import Session
    from goofish_cli.core.mtop import call as _call
    from goofish_cli.core.write_operation import write_operation

    detail = item_edit_detail(item_id)
    status = str(detail.get("itemStatus") or "").strip()
    if status == _ITEM_ONLINE:
        return {"item_id": str(item_id), "ok": True, "already": True, "item_status": status, "message": "已在售"}

    payload = _build_edit_payload(detail, item_id=str(item_id))
    # 已下架商品的 editDetail 里 itemStatus 可能是 -1/-2（下架/平台处置），原样回写只会 SUCCESS 但状态不变；
    # 实测把 itemStatus 显式改为 "0"（在售）并回写 edit 才会真正恢复在售。
    payload["itemStatus"] = _ITEM_ONLINE
    payload["quantity"] = str(payload.get("quantity") or "1") or "1"
    session = Session.load()
    account = detect_account_mode()
    with write_operation(session, "item.write"):
        if account["mode"] == "fishshop":
            raw = _seller_edit(session, payload)
        else:
            raw = _call(session, api="mtop.idle.pc.idleitem.edit", data=payload,
                        version="1.0", spm_cnt="a21ybx.publish.0.0")
    ret = " | ".join(str(x) for x in (raw.get("ret") or []))
    data = raw.get("data") if isinstance(raw, dict) else {}
    success = any("SUCCESS" in str(x) for x in (raw.get("ret") or []))
    if isinstance(data, dict) and data.get("success") is True:
        success = True
    if not success:
        raise ValueError(f"重新上架失败：{ret or '平台未返回 SUCCESS'}")
    # 复查一次实际平台状态，避免「接口 SUCCESS 但商品仍下架」的假成功。
    try:
        import time as _time
        _time.sleep(1.2)
        after = item_edit_detail(item_id)
        new_status = str(after.get("itemStatus") or "").strip()
    except Exception:  # noqa: BLE001
        new_status = ""
    if new_status and new_status != _ITEM_ONLINE:
        raise ValueError(f"重新上架提交成功但商品仍非在售（itemStatus={new_status}），请到闲鱼 App 确认")
    return {
        "item_id": str(item_id), "ok": True, "already": False,
        "item_status": new_status, "message": ret, "mode": account["mode"],
    }


def item_offline(item_id: str) -> dict[str, Any]:
    """下架（可重新上架）。

    与 item_delete 是两件事：这个走卖家后台的 batch.offline，商品还在，能在 App 里重新上架；
    delete 走 com.taobao.idle.item.delete，删了就没了（itemStatus = -1）。
    以前「下架」按钮直接调 delete，用户点一下就再也上架不了——这是那条的修复。

    请求头必须**整套换成卖家后台的**（origin/referer 指 seller.goofish.com、
    idle_site_biz_code=COMMONPRO）。用 goofish-cli 默认那套（origin=www.goofish.com）
    平台不认，返回 FAIL_BIZ_IDLE_USER_UNAUTHORIZED::无权限访问——实测踩过。
    """
    from goofish_cli.core import Session
    from goofish_cli.core.mtop import call, default_headers
    from goofish_cli.core.write_operation import write_operation

    session = Session.load()
    headers = {
        **default_headers(),
        "origin": _SELLER_ORIGIN,
        "referer": _SELLER_REFERER,
        "idle_site_biz_code": "COMMONPRO",
        "idle_user_group_member_id": "",
        "sec-ch-ua-platform": '"Windows"',
        "sec-fetch-site": "same-site",
    }
    with write_operation(session, "item.write"):
        raw = call(
            session,
            api="mtop.alibaba.idle.seller.pc.item.batch.offline",
            # 平台要的是逗号拼接的字符串，不是数组——传数组会被当成缺参数。
            data={"itemIds": str(item_id)},
            version="1.0",
            spm_cnt="a21107h.42826273.0.0",
            headers=headers,
        )
    ret = " | ".join(raw.get("ret") or [])
    ok = any("SUCCESS" in r for r in (raw.get("ret") or []))
    # data.data.itemProcessResultList 里才是每个商品的真实结果：ret 为 SUCCESS
    # 但那个列表里 success=false 的，等于没下架。
    inner = ((raw.get("data") or {}).get("data") or {}) if isinstance(raw.get("data"), dict) else {}
    per_item = inner.get("itemProcessResultList") or []
    hit = next((r for r in per_item if str(r.get("itemId") or "") == str(item_id)), None)
    if hit is not None:
        ok = bool(hit.get("success"))
    return {"item_id": str(item_id), "ok": ok, "message": ret}


def item_delete(item_id: str) -> dict[str, Any]:
    """删除商品。不可逆，删掉之后没有「重新上架」。"""
    from goofish_cli.commands.item.delete import delete as cli_delete

    return cli_delete(str(item_id))


def item_polish(item_id: str) -> dict[str, Any]:
    """擦亮。平台每日有额度，用完会返回失败原因。"""
    from goofish_cli.commands.item.polish import polish as cli_polish

    return cli_polish(str(item_id))


def media_upload(path: str) -> dict[str, Any]:
    """只上传图片不发布，拿回执复用。重试时能跳过已传过的图。"""
    from goofish_cli.commands.media.upload import upload

    return upload(str(path))


def category_recommend(title: str, images_json: str = "[]") -> dict[str, Any]:
    """不发布也能问分类。返回里带 confidence 和 unique_code。"""
    from goofish_cli.commands.category.recommend import recommend

    return recommend(str(title), images_json or "[]")


def publish(
    title: str,
    desc: str,
    images: list[str],
    price: float,
    original_price: float | None = None,
    delivery: str = "无需邮寄",
    post_price: float = 0,
    location_json: str = "",
    specs: list[dict[str, Any]] | None = None,
    sku_rows: list[dict[str, Any]] | None = None,
    quantity: int | None = 1,
    _draft: bool = False,
    _draft_id: str = "",
) -> dict[str, Any]:
    """发布闲鱼商品（网页端 mtop.idle.pc.idleitem.publish）。

    多规格：传 specs + sku_rows 时走 SKU 发布，价格完全由 itemSkuList 决定，
    itemPriceDTO 必须留空（参考项目 xianyu-auto-reply 的抓包结论）。

    内部参数 _draft=True 时改走闲鱼草稿箱接口（draft.publish 新建 / draft.edit 更新），
    供 draft_publish() 复用同一套载荷构造。草稿箱不触发正式发布，也不占用 item.write 发布预算。
    """
    from goofish_cli.commands.category.recommend import recommend
    from goofish_cli.commands.location.default import default as get_default_location
    from goofish_cli.commands.media.upload import upload, validate_image_receipt
    from goofish_cli.core import Session
    # 注意：`from goofish_cli.core import write_operation` 拿到的是**模块**（同名子模块遮蔽了
    # 包级重导出），调用它会 TypeError: 'module' object is not callable——
    # 这会让发布直接崩在第一步。必须从子模块导入。
    from goofish_cli.core.write_operation import write_operation
    from goofish_cli.core.mtop import call

    if not title.strip() or not desc.strip():
        raise ValueError("标题和描述不能为空")
    if not images:
        raise ValueError("至少需要一张图片")

    session = Session.load()

    # 1. 上传图片
    infos = []
    for path in images:
        receipt = upload(path)
        infos.append(validate_image_receipt(receipt) if validate_image_receipt else receipt)

    # 2. 推荐分类
    cat = recommend(title, json.dumps(infos))

    # 3. 默认地址
    loc = None
    if location_json:
        try:
            loc = json.loads(location_json)
        except (ValueError, TypeError):
            loc = None
    if loc is None:
        loc = get_default_location()

    # 4. 构建发布数据
    image_do_list = []
    for idx, img in enumerate(infos):
        image_do_list.append({
            "extraInfo": {"isH": "false", "isT": "false", "raw": "false"},
            "isQrCode": False,
            "url": img["url"],
            "heightSize": img["height"],
            "widthSize": img["width"],
            "major": idx == 0,
            "type": 0,
            "status": "done",
        })

    post_fee = {
        "canFreeShipping": False,
        "supportFreight": False,
        "onlyTakeSelf": False,
    }
    if delivery == "包邮":
        post_fee["canFreeShipping"] = True
        post_fee["supportFreight"] = True
    elif delivery == "按距离计费":
        post_fee["supportFreight"] = True
        post_fee["templateId"] = "-100"
    elif delivery == "一口价":
        post_fee["supportFreight"] = True
        post_fee["postPriceInCent"] = int(post_price * 100)
        post_fee["templateId"] = "0"
    elif delivery == "运费模板":
        post_fee["supportFreight"] = True
        post_fee["templateId"] = "-100"
    # 无需邮寄：保持 supportFreight=False 且不写 templateId。
    # 早先这里写的是 supportFreight=True + templateId="0"，与抓包里真实成功发布的
    # 载荷（no shipping）不一致，平台会当成「一口价 0 元运费」而不是虚拟商品免邮。

    price_dto = {}
    if price > 0:
        price_dto["priceInCent"] = str(int(price * 100))
    if original_price and original_price > 0:
        price_dto["origPriceInCent"] = str(int(original_price * 100))

    first = loc.get("selected") or (loc.get("all") or [{}])[0] if isinstance(loc, dict) else {}
    # gps 是「纬度,经度」。写成经度在前会把商品定位到海里（平台不报错，只是地址不对）。
    _lat = first.get("latitude", "")
    _lng = first.get("longitude", "")
    item_addr = {
        "area": first.get("area", ""),
        "city": first.get("city", ""),
        "divisionId": first.get("divisionId", ""),
        "gps": f"{_lat},{_lng}" if _lat not in ("", None) and _lng not in ("", None) else "",
        "poiId": first.get("poiId", ""),
        "poiName": first.get("poi", ""),
        "prov": first.get("prov", ""),
    }

    # ---- 多规格载荷（参考 xianyu-auto-reply 的 build_sku_payload 抓包结论）----
    # 多规格商品的价格**只认 itemSkuList**，itemPriceDTO 要留空。
    # 只改 itemPriceDTO 对多规格商品完全无效——这就是「改了价没生效」的根因。
    item_properties: list[dict[str, Any]] = []
    item_sku_list: list[dict[str, Any]] = []
    is_multi_spec = bool(specs and sku_rows)
    if is_multi_spec:
        spec_names: list[str] = []
        allowed: dict[str, set[str]] = {}
        for spec in specs or []:
            name = str((spec or {}).get("name") or "").strip()
            if not name:
                raise ValueError("规格名称不能为空")
            values = [
                str((v.get("name") if isinstance(v, dict) else v) or "").strip()
                for v in ((spec or {}).get("values") or [])
            ]
            values = [v for v in values if v]
            if not values:
                raise ValueError(f"规格「{name}」至少要有一个规格值")
            spec_names.append(name)
            allowed[name] = set(values)
            item_properties.append({
                "propertyName": name,
                "supportImage": False,
                "propertyValues": [{"propertyValue": v} for v in values],
            })
        seen_combos: set[tuple[str, ...]] = set()
        for index, row in enumerate(sku_rows or [], 1):
            row_specs = (row or {}).get("specs") or {}
            combo: list[str] = []
            property_list: list[dict[str, str]] = []
            for spec_name in spec_names:
                value = str(row_specs.get(spec_name) or "").strip()
                if not value:
                    raise ValueError(f"第 {index} 个规格缺少「{spec_name}」")
                if value not in allowed[spec_name]:
                    raise ValueError(f"第 {index} 个规格「{spec_name}」的值无效：{value}")
                combo.append(value)
                property_list.append({"propertyText": spec_name, "valueText": value})
            combo_key = tuple(combo)
            if combo_key in seen_combos:
                raise ValueError(f"第 {index} 个规格组合重复：{'/'.join(combo)}")
            seen_combos.add(combo_key)
            try:
                stock = int((row or {}).get("stock", 0))
            except (TypeError, ValueError) as exc:
                raise ValueError(f"第 {index} 个规格库存不是整数") from exc
            if stock < 0 or stock > 999999:
                raise ValueError(f"第 {index} 个规格库存必须在 0–999999 之间")
            cents = int(round(float((row or {}).get("price", 0)) * 100))
            if cents <= 0:
                raise ValueError(f"第 {index} 个规格售价必须大于 0")
            item_sku_list.append({
                "priceInCent": str(cents),
                "quantity": stock,
                "propertyList": property_list,
            })

    # 单规格库存：闲鱼发布载荷的 quantity 字段（0–999999）。多规格的库存写在 itemSkuList 每行里。
    try:
        qty = int(quantity if quantity is not None else 1)
    except (TypeError, ValueError) as exc:
        raise ValueError("库存不是整数") from exc
    if qty < 0 or qty > 999999:
        raise ValueError("库存必须在 0–999999 之间")

    data = {
        "freebies": False,
        "itemTypeStr": "b",
        "quantity": str(qty),
        "simpleItem": "true",
        "imageInfoDOList": image_do_list,
        "itemTextDTO": {"desc": desc, "title": title, "titleDescSeparate": True},
        "itemLabelExtList": [],
        "itemPriceDTO": {} if is_multi_spec else price_dto,
        **({"itemProperties": item_properties, "itemSkuList": item_sku_list} if is_multi_spec else {}),
        "userRightsProtocols": [],
        "itemPostFeeDTO": post_fee,
        "itemAddrDTO": item_addr,
        "defaultPrice": price <= 0,
        "itemCatDTO": {
            "catId": cat["cat_id"],
            "catName": cat["cat_name"],
            "channelCatId": cat["channel_cat_id"],
            "tbCatId": cat.get("tb_cat_id", ""),
        },
        "uniqueCode": cat.get("unique_code", str(int(time.time() * 1000))),
        "sourceId": "pcMainPublish",
        "bizcode": "pcMainPublish",
        "publishScene": "pcMainPublish",
    }

    if _draft:
        # 与闲鱼网页端“暂不支持此分类 → 存草稿后去 App 继续发布”走同一条接口。
        # 新建：mtop.idle.idleitem.draft.publish（返回 data.draftId）
        # 更新：mtop.idle.idleitem.draft.edit（传 draftId；重复保存不产生重复草稿）
        data["uniqueCode"] = f"{int(time.time() * 1000)}{int.from_bytes(os.urandom(2), 'big')}"
        data["itemTextDTO"] = {"desc": desc, "title": title, "titleDescSeparate": True}
        if _draft_id:
            data["draftId"] = str(_draft_id)
            raw = call(
                session,
                api="mtop.idle.idleitem.draft.edit",
                data=data,
                version="1.0",
                spm_cnt="a21ybx.publish.0.0",
            )
        else:
            raw = call(
                session,
                api="mtop.idle.idleitem.draft.publish",
                data=data,
                version="1.0",
                spm_cnt="a21ybx.publish.0.0",
            )
        result = raw.get("data", {}) if isinstance(raw, dict) else {}
        draft_id = result.get("draftId") or result.get("draft_id") or result.get("id") or _draft_id
        if not draft_id:
            raise ValueError(f"存闲鱼草稿箱失败：未返回 draftId，响应={raw}")
        return {
            "draft_id": str(draft_id),
            "title": title,
            "price": price,
            "cat_name": cat["cat_name"],
            "updated": bool(_draft_id),
            "redirect_url": result.get("redirectUrl", ""),
        }

    with write_operation(session, "item.write"):
        raw = call(
            session,
            api="mtop.idle.pc.idleitem.publish",
            data=data,
            version="1.0",
            spm_cnt="a21ybx.publish.0.0",
        )

    result = raw.get("data", {}) if isinstance(raw, dict) else {}
    item_id = result.get("itemId")
    if not item_id:
        raise ValueError(f"发布失败：未返回 itemId，响应={raw}")

    return {
        "item_id": str(item_id),
        "title": title,
        "price": price,
        "cat_name": cat["cat_name"],
        "redirect_url": result.get("redirectUrl", ""),
    }


def draft_publish(
    title: str,
    desc: str,
    images: list[str],
    price: float,
    original_price: float | None = None,
    delivery: str = "无需邮寄",
    post_price: float = 0,
    location_json: str = "",
    specs: list[dict[str, Any]] | None = None,
    sku_rows: list[dict[str, Any]] | None = None,
    quantity: int | None = 1,
    draft_id: str = "",
) -> dict[str, Any]:
    """保存到闲鱼草稿箱（不正式发布、不带 item.write 限流预算）。"""
    return publish(
        title, desc, images, price,
        original_price=original_price, delivery=delivery, post_price=post_price,
        location_json=location_json, specs=specs, sku_rows=sku_rows, quantity=quantity,
        _draft=True, _draft_id=str(draft_id or ""),
    )


def main() -> None:
    # 不让 goofish-cli 自己在失败时拉起浏览器：刷新由插件显式控制（无头 + 冷却）。
    os.environ.setdefault("GOOFISH_AUTO_REFRESH_TOKEN", "0")
    _install_cookie_persist()
    # 中文 Windows 默认 stdout 是 GBK，商品标题里的 ¥ 会直接编码失败。
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:  # noqa: BLE001
        pass

    command = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        args = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    except json.JSONDecodeError as e:
        print(json.dumps({"ok": False, "error": f"bad json args: {e}"}))
        return

    if command == "login-qr":
        # 流式事件，自己负责输出；不要外层再包一层 JSON。
        try:
            asyncio.run(_login_qr(int(args.get("timeout", 180))))
        except Exception as e:  # noqa: BLE001
            _emit({"event": "error", "message": str(e)})
        return

    if command == "serve":
        try:
            asyncio.run(_serve())
        except KeyboardInterrupt:
            pass
        except Exception as e:  # noqa: BLE001
            _emit({"event": "error", "message": str(e)})
        finally:
            _release_serve_slot()
        return

    if command == "watch":
        # 常驻进程，事件行由 cli_watch 自己输出。
        token = int(args.get("token") or 0)
        if not _claim_watch_slot(token):
            _emit({"event": "superseded"})
            return
        try:
            watch()
        except KeyboardInterrupt:
            pass
        except Exception as e:  # noqa: BLE001
            _emit({"event": "error", "message": str(e)})
        finally:
            _release_watch_slot()
        return

    handler = COMMANDS.get(command)
    if handler is None:
        print(json.dumps({"ok": False, "error": f"unknown command: {command}"}))
        return

    try:
        result = handler(args)
        print(json.dumps({"ok": True, "data": result}, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001 — 跨进程边界，必须结构化返回
        err: dict[str, Any] = {"ok": False, "error": str(e), "type": type(e).__name__}
        retry_after = getattr(e, "retry_after", None)
        if retry_after is not None:
            try:
                err["retryAfter"] = round(float(retry_after), 1)
            except (TypeError, ValueError):
                pass
        if "FAIL_BIZ_NEED_PUBLISH_AUTH" in str(e):
            err["code"] = "publish_auth_required"
            links: list[str] = []
            def _collect_links(value: Any) -> None:
                if len(links) >= 5:
                    return
                if isinstance(value, str) and value.startswith(("http://", "https://")) and value not in links:
                    links.append(value[:500])
                elif isinstance(value, dict):
                    for child in value.values():
                        _collect_links(child)
                elif isinstance(value, list):
                    for child in value:
                        _collect_links(child)
            _collect_links(getattr(e, "raw", None))
            if links:
                err["links"] = links
        print(json.dumps(err, ensure_ascii=False))


if __name__ == "__main__":
    main()
