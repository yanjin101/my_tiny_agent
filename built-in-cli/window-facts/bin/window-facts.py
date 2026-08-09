#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
window-facts.py — Win32 窗口事实源（只读查询）

纯 Win32 API（user32.dll）+ Python ctypes，零依赖、毫秒级、永不挂。
替代 Windows-MCP Snapshot 的窗口信息角色——UIA 跨进程 COM 调用在 VS Code
（Electron）前台会挂起 60s（源码 desktop/service.py:129 注释自认
"can hang when an app is not responding to WM messages"）；
EnumWindows / GetForegroundWindow 是本地枚举，不跨进程请求，永不阻塞。

用法:
  window-facts.py help --json
  window-facts.py list
  window-facts.py active
  window-facts.py self-test
"""
import ctypes
import ctypes.wintypes as wt
import json
import sys

# 强制 UTF-8 输出（Windows Python stdout 默认 GBK，跨终端/管道会乱码）
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

user32 = ctypes.windll.user32

HELP = {
    "version": "0.1.0",
    "cli": "window-facts",
    "description": (
        "Win32 窗口事实源——可见窗口列表 + 活跃窗口"
        "（纯 Win32 API，零依赖，毫秒级；替代会卡的 Windows-MCP Snapshot）"
    ),
    "commands": [
        {"name": "list", "description": "列出所有可见窗口（title 非空）→ JSON", "params": {"type": "object", "properties": {}}},
        {"name": "active", "description": "当前活跃（前台）窗口 → JSON（无则 null）", "params": {"type": "object", "properties": {}}},
        {"name": "help", "description": "命令 Schema → JSON", "params": {"type": "object", "properties": {}}},
        {"name": "self-test", "description": "探活：EnumWindows 能枚举 → JSON", "params": {"type": "object", "properties": {}}},
    ],
}

WNDENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

# ── 声明 argtypes/restype（ctypes 最佳实践：不声明时 64 位指针会被当 int 截断）──
user32.GetWindowTextLengthW.argtypes = [wt.HWND]
user32.GetWindowTextLengthW.restype = ctypes.c_int
user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int
user32.IsWindowVisible.argtypes = [wt.HWND]
user32.IsWindowVisible.restype = wt.BOOL
user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
user32.GetWindowRect.restype = wt.BOOL
user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
user32.GetWindowThreadProcessId.restype = wt.DWORD
user32.EnumWindows.argtypes = [WNDENUMPROC, wt.LPARAM]
user32.EnumWindows.restype = wt.BOOL
user32.GetForegroundWindow.restype = wt.HWND


def get_window_title(hwnd: int) -> str:
    """读取窗口标题（UTF-16，预取长度避免二次调用）。"""
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    return buf.value


def get_window_rect(hwnd: int) -> dict | None:
    """窗口屏幕坐标（物理像素，与 nuphus perceive rect 同坐标系）。"""
    rect = wt.RECT()
    if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        return {
            "x": rect.left,
            "y": rect.top,
            "w": rect.right - rect.left,
            "h": rect.bottom - rect.top,
        }
    return None


def get_window_pid(hwnd: int) -> int:
    pid = wt.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return int(pid.value)


def list_windows() -> list[dict]:
    """枚举所有可见且 title 非空的顶层窗口。"""
    windows: list[dict] = []

    def callback(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        title = get_window_title(hwnd)
        if not title:
            return True
        windows.append({
            "hwnd": int(hwnd),
            "title": title,
            "visible": True,
            "rect": get_window_rect(hwnd),
            "pid": get_window_pid(hwnd),
        })
        return True

    proc = WNDENUMPROC(callback)
    if not user32.EnumWindows(proc, 0):
        raise RuntimeError("ERR_ENUM_FAILED: EnumWindows 失败")
    return windows


def active_window() -> dict | None:
    """当前活跃（前台）窗口；无前台窗口（桌面焦点）时返回 None。"""
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None
    return {
        "hwnd": int(hwnd),
        "title": get_window_title(hwnd),
        "rect": get_window_rect(hwnd),
        "pid": get_window_pid(hwnd),
    }


def out(obj: object) -> None:
    print(json.dumps(obj, ensure_ascii=False))


def main(argv: list[str]) -> None:
    args = argv[1:]
    try:
        if not args or args[0] in ("help", "--help"):
            out({"status": "ok", "data": HELP})
            return
        cmd = args[0]
        if cmd == "list":
            out({"status": "ok", "data": {"windows": list_windows()}})
        elif cmd == "active":
            out({"status": "ok", "data": {"active": active_window()}})
        elif cmd == "self-test":
            wins = list_windows()
            out({"status": "ok", "data": {"ok": True, "count": len(wins)}})
        else:
            out({"status": "error", "code": "ERR_UNKNOWN_COMMAND", "message": f"未知子命令: {cmd}（help --json 查看）"})
    except Exception as e:
        msg = str(e)
        code = msg if msg.startswith("ERR_") else "ERR_ENUM_FAILED"
        out({"status": "error", "code": code, "message": msg})


if __name__ == "__main__":
    main(sys.argv)
