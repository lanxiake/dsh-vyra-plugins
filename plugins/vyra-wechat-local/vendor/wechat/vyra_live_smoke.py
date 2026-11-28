# -*- coding: utf-8 -*-
"""`vyra_live.py` 冒烟：**不需要微信在跑**，只证明两件事。

1. 模块能真导入（没有语法错、没有 import 期副作用 —— 微信没登录时 `core._refresh()`
   会抛 `EnvError`，所以模块顶层绝不能碰它）；
2. `DISPATCH` 里有那 8 个名字：**1 个桩**回 `{ok: False, error_code: "not_ready"}`；
   `live_sns_*`（`vyra_sns.py`）、`live_stats`（Task 11）、`live_reports`（Task 12）、
   `live_footprint`（Task 13）都已实现，这里只证明它们**能导入**、并且参数不对时
   **如实报 `bad_args` 而不是空成功**——本脚本不读任何微信数据。

由 `test/live/sidecar-registration.test.js` spawn 调用；也可单独跑：

    cd plugins/vyra-wechat-local/vendor/wechat && python vyra_live_smoke.py

退出码：0 = 通过；1 = 断言失败；3 = 依赖缺失（Node 侧会换一个解释器再试）。
成功时 stdout 打一行 `OK: <8 个名字>`。
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

EXPECTED = ("live_contacts", "live_media_index", "live_stats", "live_reports",
            "live_footprint", "live_sns_timeline", "live_sns_usernames", "live_sns_annual")
STUBS = ("live_sns_annual",)


def _fail(message):
    print("FAIL: %s" % message, file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        import wechat_core  # noqa: F401  与侧车同一个导入面：Crypto / zstandard 缺了这里就炸
        import vyra_live
    except ImportError as exc:
        # 裸 python 没装 pycryptodome：让 Node 侧换 `uv run --with pycryptodome` 再试。
        print("DEPENDENCY: %s" % exc, file=sys.stderr)
        raise SystemExit(3)

    dispatch = getattr(vyra_live, "DISPATCH", None)
    if not isinstance(dispatch, dict):
        _fail("vyra_live.DISPATCH 不是 dict")
    missing = [n for n in EXPECTED if n not in dispatch]
    if missing:
        _fail("DISPATCH 缺 %s" % "、".join(missing))
    for name in EXPECTED:
        # DISPATCH 里必须是**函数**：侧车 `handle_call` 会 `handler(args)` 调用它。
        # 写成 `{"live_stats": {"ok": False}}` 也能让文本门禁通过，但一调就 TypeError。
        if not callable(dispatch[name]):
            _fail("%s 不是可调用对象（DISPATCH 里放的是函数，不是结果）" % name)

    for name in STUBS:
        out = dispatch[name]({})
        if not isinstance(out, dict):
            _fail("%s 返回的不是 dict：%r" % (name, out))
        if out.get("ok") is not False or out.get("error_code") != "not_ready":
            _fail("%s 的桩应当回 ok=False / not_ready，实际是 %r" % (name, out))
        if not str(out.get("detail") or "").strip():
            _fail("%s 的失败信封缺 detail（界面要靠它显示原因）" % name)

    # 已经实现的页面工具：参数不对时必须是 bad_args（不是 not_ready，也不是空成功）。
    # 这一条**不碰微信库**：参数校验在 `core._refresh()` 之前。
    bad = dispatch["live_reports"]({"action": "monthly"})
    if not isinstance(bad, dict) or bad.get("ok") is not False or bad.get("error_code") != "bad_args":
        _fail("live_reports 认不出 action 时应当回 bad_args（不是空成功）：%r" % (bad,))
    if not str(bad.get("suggestion") or "").strip():
        _fail("live_reports 的 bad_args 缺一句话怎么办")
    bad = dispatch["live_stats"]({"since": 200, "until": 100})
    if not isinstance(bad, dict) or bad.get("error_code") != "bad_args":
        _fail("live_stats 的 since > until 应当回 bad_args：%r" % (bad,))
    bad = dispatch["live_footprint"]({"since": 200, "until": 100})
    if not isinstance(bad, dict) or bad.get("error_code") != "bad_args":
        _fail("live_footprint 的 since > until 应当回 bad_args（不是空成功）：%r" % (bad,))
    if not str(bad.get("suggestion") or "").strip():
        _fail("live_footprint 的 bad_args 缺一句话怎么办")

    # 页面工具不得混进 Agent 白名单：侧车的 TOOLS 来自 app.py，这里只确认本模块没去追加。
    if "TOOLS.append" in open(os.path.join(HERE, "vyra_live.py"), encoding="utf-8").read():
        _fail("vyra_live.py 里出现了 TOOLS.append —— 页面工具不得进白名单")

    print("OK: %s" % ", ".join(EXPECTED))
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
