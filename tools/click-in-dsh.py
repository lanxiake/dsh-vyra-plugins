# 直接向 DSH 窗口句柄投递鼠标点击消息（PostMessage），不需要窗口在前台。
# 参数是 snapshot 屏幕坐标，脚本内部换算成客户区坐标。
import sys
import ctypes
import ctypes.wintypes as wt
import time

user32 = ctypes.windll.user32
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_MOUSEMOVE = 0x0200
WM_ACTIVATE = 0x0006
WA_ACTIVE = 1

Enum = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)


def find_dsh_main():
    found = []

    def cb(h, _):
        n = user32.GetWindowTextLengthW(h)
        if n:
            b = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(h, b, n + 1)
            t = b.value
            if t.endswith("DeepSeek Harness") and "Edge" not in t and user32.IsWindowVisible(h):
                found.append((h, t))
        return True

    user32.EnumWindows(Enum(cb), 0)
    return found


if __name__ == "__main__":
    wins = find_dsh_main()
    if not wins:
        print("NO_WINDOW")
        sys.exit(1)
    hwnd, title = wins[0]

    sx, sy = int(sys.argv[1]), int(sys.argv[2])

    # 整个 DSH 窗口用 WebView，真正的内容在子窗口里。
    # 找到覆盖该点的最深层子窗口，直接向它投递。
    pt = wt.POINT(sx, sy)
    child = user32.WindowFromPoint(pt)
    target = child or hwnd

    # 客户区坐标
    local = wt.POINT(sx, sy)
    user32.ScreenToClient(target, ctypes.byref(local))
    cx, cy = local.x, local.y
    lp = (cy << 16) | (cx & 0xFFFF)

    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(target, buf, 256)
    print(f"target hwnd={target} class={buf.value!r} client=({cx},{cy})")

    user32.PostMessageW(target, WM_MOUSEMOVE, 0, lp)
    time.sleep(0.05)
    user32.PostMessageW(target, WM_LBUTTONDOWN, 1, lp)
    time.sleep(0.08)
    user32.PostMessageW(target, WM_LBUTTONUP, 0, lp)
    print("posted")
