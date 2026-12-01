# 用**真实微信库**验证新加的时间轴 op（`live_timeline`）。
#
# ## 为什么要单独验
#
# 这个 op 是新写的：双向取数 + 按 30 分钟切段。它依赖 `core._cache` 那套
# 分片索引，只有在真实库上跑才知道对不对。用假数据写单测只能证明逻辑自洽，
# 证明不了"真的能读到消息"。
#
# 跑法：python scripts/verify_timeline.py
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vendor", "wechat"))

import wechat_core as core  # noqa: E402
import vyra_live as live  # noqa: E402


def main():
    # 取今天（与 WeFlow 截图里的范围一致）
    now = time.time()
    today = time.strftime("%Y-%m-%d", time.localtime(now))
    start = int(time.mktime(time.strptime(today, "%Y-%m-%d")))
    end = start + 86400

    print("账号:", core.self_wxid())
    print("范围:", today)

    out = live.tool_timeline({"since": start, "until": end})
    if not out.get("ok"):
        print("失败:", out.get("error_code"), out.get("detail"))
        return 1

    segments = out.get("segments") or []
    print("scan:", out.get("scanned"))
    print("段数:", len(segments))
    print("涉及会话:", len(out.get("talkers") or []))
    print("")

    for seg in segments[:10]:
        begin = time.strftime("%H:%M", time.localtime(seg["start"]))
        finish = time.strftime("%H:%M", time.localtime(seg["end"]))
        minutes = max(1, int((seg["end"] - seg["start"]) / 60))
        print("  %s 至 %s · 持续 %d 分钟" % (begin, finish, minutes))
        print("     %s：收到 %d 条 / 发送 %d 条%s"
              % (seg["name"], seg["theirs"], seg["mine"], " · 已回复" if seg["replied"] else ""))

    if not segments:
        print("今天没有消息段——换一个有消息的日期再试")
        return 1
    print("\n通过：时间轴有内容")
    return 0


if __name__ == "__main__":
    sys.exit(main())