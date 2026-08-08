# -*- coding: utf-8 -*-
"""
uia-direct-probe.py — 绕过 Windows-MCP 序列化 bug，直接用 comtypes 调 UIA，
遍历指定窗口（默认 VS Code）的 UIA 树，输出元素文本。

用法（项目根）：
  .mypi/mcp/venv/Scripts/python.exe -X utf8 \
    built-in-cli/check/experimental/computer-use/uia-direct-probe.py [窗口名片段]

作用：验证"VS Code 等 Electron 应用的 UIA 树暴露了什么"——
不经过 Windows-MCP 的 JSON 序列化（它的 surrogate bug 会崩溃）。
实测：VS Code 预览的 mermaid 报错（Parse error on line N）可被本探针读到。
"""

import sys
import ctypes
import comtypes.client as cc

ctypes.windll.ole32.CoInitialize(None)
UIAutomationCore = cc.GetModule("UIAutomationCore.dll")
uia = cc.CreateObject(
    "{ff48dba4-60ef-4201-aa87-54103eef594e}",
    interface=UIAutomationCore.IUIAutomation,
)

name_filter = sys.argv[1] if len(sys.argv) > 1 else "Visual Studio Code"
MAX_DEPTH = 14
MAX_ELEMENTS = 600
MAX_TEXT = 200


def get_name(el) -> str:
    try:
        return el.CurrentName or ""
    except Exception:
        return ""


def get_control_type(el) -> str:
    try:
        return str(el.CurrentControlType)
    except Exception:
        return "?"


def get_value(el) -> str:
    try:
        pat = el.GetCurrentPattern(UIAutomationCore.UIA_ValuePatternId)
        if pat:
            return pat.CurrentValue or ""
    except Exception:
        pass
    return ""


def walk(el, depth: int, out: list[str], counter: dict):
    if depth > MAX_DEPTH or counter["n"] >= MAX_ELEMENTS:
        return
    counter["n"] += 1
    name = get_name(el)
    ctype = get_control_type(el)
    value = get_value(el)
    info = f"{'  ' * depth}[{ctype}] {name}"
    if value and value != name:
        info += f" = {value[:MAX_TEXT]}"
    if name or value:
        out.append(info[: MAX_TEXT + 200])
    children = el.FindAll(UIAutomationCore.TreeScope_Descendants, uia.CreateTrueCondition())
    try:
        for i in range(children.Length):
            walk(children.GetElement(i), depth + 1, out, counter)
    except Exception:
        pass


def main():
    root = uia.GetRootElement()
    cond = uia.CreatePropertyCondition(UIAutomationCore.UIA_NamePropertyId, name_filter)
    found = root.FindAll(UIAutomationCore.TreeScope_Descendants, cond)
    print(f"=== 匹配 '{name_filter}' 元素数: {found.Length} ===\n")

    if found.Length == 0:
        print("未找到匹配窗口。列出所有顶层窗口：")
        wins = root.FindAll(UIAutomationCore.TreeScope_Children, uia.CreateTrueCondition())
        for i in range(wins.Length):
            el = wins.GetElement(i)
            try:
                print("  window:", get_name(el)[:90])
            except Exception:
                pass
        return

    # 遍历每个匹配元素，找内容最多的（窗口根）
    best = None
    best_len = 0
    for idx in range(found.Length):
        el = found.GetElement(idx)
        sub = el.FindAll(UIAutomationCore.TreeScope_Subtree, uia.CreateTrueCondition())
        if sub.Length > best_len:
            best_len = sub.Length
            best = el
    if best is None:
        best = found.GetElement(0)

    out: list[str] = []
    counter = {"n": 0}
    walk(best, 0, out, counter)
    print(f"=== UIA 树遍历完成: {counter['n']} 元素（Subtree {best_len}，上限 {MAX_ELEMENTS}）===\n")
    for line in out:
        print(line)


if __name__ == "__main__":
    main()
