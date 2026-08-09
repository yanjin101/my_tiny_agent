# -*- coding: utf-8 -*-
# 引擎私有确定性原语：恢复最小化窗口 + 放置到指定位置（一次完成）
# 用法: win32-place.py <hwnd> <x> <y> <w> <h>
# 输出 JSON: {ok, restored(bool), rect:[x,y,w,h], minimized_after}
# 纯 Win32（ShowWindow + SetWindowPos），毫秒级，不依赖 nuphus（nuphus 的
# desktop_window_activate 对最小化窗口不可靠：restore 分支只在激活失败时走——
# 坑 27；desktop_window_move/resize 对最小化窗口无效）。
import ctypes
import ctypes.wintypes as wt
import json
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

u = ctypes.windll.user32

u.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
u.ShowWindow.restype = wt.BOOL
u.IsIconic.argtypes = [wt.HWND]
u.IsIconic.restype = wt.BOOL
u.IsZoomed.argtypes = [wt.HWND]
u.IsZoomed.restype = wt.BOOL
u.SetWindowPos.argtypes = [wt.HWND, wt.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]
u.SetWindowPos.restype = wt.BOOL
u.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
u.GetWindowRect.restype = wt.BOOL


def out(obj):
    print(json.dumps(obj, ensure_ascii=False))


def main():
    try:
        hwnd = int(sys.argv[1])
        x, y, w, h = int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
    except (IndexError, ValueError):
        out({"ok": False, "error": "ERR_ARGS: need <hwnd> <x> <y> <w> <h>"})
        return

    try:
        minimized = bool(u.IsIconic(hwnd))
        zoomed = bool(u.IsZoomed(hwnd))
        restored = False
        if minimized:
            # SW_RESTORE=9：恢复最小化窗口显示（SetWindowPos 对最小化窗口无效，必须先恢复）
            u.ShowWindow(hwnd, 9)
            restored = True
        elif zoomed:
            # 坑 27 兄弟坑（e2e 实锤）：SetWindowPos 对最大化窗口同样无效
            #   （只改恢复位置，窗口保持最大化覆盖全屏）——SW_RESTORE 前先还原最大化态
            u.ShowWindow(hwnd, 9)  # SW_RESTORE：还原最大化 → 恢复普通窗口，再摆位
            restored = True
        # SWP_NOZORDER=0x0004 | SWP_SHOWWINDOW=0x0040 | SWP_NOACTIVATE=0x0010
        flags = 0x0004 | 0x0040 | 0x0010
        ok = bool(u.SetWindowPos(hwnd, 0, x, y, w, h, flags))
        rect = wt.RECT()
        u.GetWindowRect(hwnd, ctypes.byref(rect))
        out({
            "ok": ok,
            "hwnd": hwnd,
            "restored": restored,
            "minimized_before": minimized,
            "zoomed_before": zoomed,
            "rect": [rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top],
        })
    except Exception as e:  # noqa: BLE001
        out({"ok": False, "error": f"ERR_PLACE: {e}"})


if __name__ == "__main__":
    main()
