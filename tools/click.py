# 激活 DSH 窗口后按截图像素坐标点击。
import sys
import ctypes
import time

user32 = ctypes.windll.user32
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass


def find_dsh():
    hwnds = []
    Enum = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

    def cb(hwnd, _):
        n = user32.GetWindowTextLengthW(hwnd)
        if n:
            buf = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, buf, n + 1)
            title = buf.value
            if ("DeepSeek" in title or "Harness" in title) and user32.IsWindowVisible(hwnd):
                hwnds.append((hwnd, title))
        return True

    user32.EnumWindows(Enum(cb), 0)
    return hwnds


wins = find_dsh()
print("找到窗口:", [(h, t) for h, t in wins])

if len(sys.argv) >= 3 and sys.argv[1].isdigit():
    if wins:
        hwnd = wins[0][0]
        user32.ShowWindow(hwnd, 9)        # SW_RESTORE
        user32.SetForegroundWindow(hwnd)
        time.sleep(0.5)
        print("已激活:", wins[0][1])
    x, y = int(sys.argv[1]), int(sys.argv[2])
    user32.SetCursorPos(x, y)
    time.sleep(0.2)
    user32.mouse_event(2, 0, 0, 0, 0)
    time.sleep(0.08)
    user32.mouse_event(4, 0, 0, 0, 0)
    print(f"clicked ({x},{y})")
