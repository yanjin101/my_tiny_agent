#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
browser_core.py — browser-test CLI 的 Python 核心（确定性 DOM 验收）

Node 壳（src/cli.ts）spawn 本脚本执行 headless Chrome 的 open/read/assert/self-test。
stdout 只输出单行 JSON（契约，与 src/types.ts 对齐）：
  成功        {"status": "ok", "data": {...}}
  业务未命中  {"status": "ok", "data": {"ok": false, ...}}  + 退出码 1（可阻断，非进程错误）
  错误        {"status": "error", "code": "ERR_BROWSER_*", "message": "..."} + 退出码 1
traceback 只走 stderr（stdout 绝不混入非 JSON 内容）。

浏览器驱动：playwright（browser-use 0.11.9 所在 venv 补装，spec 锁该 venv 不新装）。
用系统 Chrome/Edge（channel="chrome"/"msedge"）驱动——免下载 chromium、免硬编码浏览器路径。
确定性 DOM 操作，不经 browser-use 的 LLM Agent（AI 编排能力首版不用）。
"""

import json
import sys
import urllib.parse

# 强制 UTF-8（Windows Python stdout 默认 GBK，跨终端/管道会乱码）
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

GOTO_TIMEOUT_MS = 15_000

# 错误码（与 src/types.ts ERR 常量对齐）
ERR_INVALID_PARAMS = "ERR_BROWSER_INVALID_PARAMS"
ERR_SPAWN = "ERR_BROWSER_SPAWN"
ERR_NAVIGATE = "ERR_BROWSER_NAVIGATE"
ERR_TIMEOUT = "ERR_BROWSER_TIMEOUT"
ERR_ASSERT = "ERR_BROWSER_ASSERT"
ERR_UNKNOWN = "ERR_BROWSER_UNKNOWN"

# playwright 延迟 import——import 失败归入 ERR_BROWSER_SPAWN（Node 壳可能传了错误 python）
try:
    from playwright.sync_api import sync_playwright
except Exception as exc:  # noqa: BLE001
    _import_error = str(exc)
else:
    _import_error = None


def out(obj: object) -> None:
    print(json.dumps(obj, ensure_ascii=False))


def error(code: str, message: str) -> None:
    out({"status": "error", "code": code, "message": message})


def parse_args(argv: list[str]) -> tuple[str, list[str], dict[str, str]]:
    """解析 Node 壳传来的规范化参数（位置参数 + --key value / --key=value）。"""
    cmd = argv[0]
    positionals: list[str] = []
    flags: dict[str, str] = {}
    i = 1
    while i < len(argv):
        a = argv[i]
        if a.startswith("--") and "=" in a:
            k, v = a[2:].split("=", 1)
            flags[k] = v
        elif a.startswith("--"):
            k = a[2:]
            if i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                flags[k] = argv[i + 1]
                i += 1
            else:
                flags[k] = ""
        else:
            positionals.append(a)
        i += 1
    return cmd, positionals, flags


def launch_browser(p) -> object:
    """系统 Chrome 优先，回退 Edge；都失败 → RuntimeError(ERR_BROWSER_SPAWN)。"""
    last: Exception | None = None
    for channel in ("chrome", "msedge"):
        try:
            return p.chromium.launch(headless=True, channel=channel)
        except Exception as exc:  # noqa: BLE001
            last = exc
    raise RuntimeError(
        f"{ERR_SPAWN}: 无法启动 headless Chrome/Edge（playwright channel chrome/msedge 均失败: {last}）"
        "——系统需安装 Chrome 或 Edge，或设置 BROWSER_TEST_PYTHON 指向含 playwright 的 python"
    )


def navigate(page, url: str) -> None:
    """goto（networkidle + 15s 超时）；失败 → RuntimeError(ERR_BROWSER_NAVIGATE)。"""
    try:
        page.goto(url, wait_until="networkidle", timeout=GOTO_TIMEOUT_MS)
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(f"{ERR_NAVIGATE}: 打开 {url} 失败（15s 超时/网络错误: {exc}）")


def run_open(url: str, wait_ms: int | None) -> dict:
    with sync_playwright() as p:
        browser = launch_browser(p)
        try:
            page = browser.new_page()
            navigate(page, url)
            if wait_ms:
                page.wait_for_timeout(wait_ms)
            return {"ok": True, "kind": "open", "title": page.title(), "url": url}
        finally:
            browser.close()


def run_read(url: str, selector: str | None) -> dict:
    with sync_playwright() as p:
        browser = launch_browser(p)
        try:
            page = browser.new_page()
            navigate(page, url)
            if selector:
                els = page.query_selector_all(selector)
                text = "\n".join((el.text_content() or "") for el in els)
                count = len(els)
            else:
                text = page.evaluate("document.body ? document.body.innerText : ''")
                count = 1
            return {"ok": True, "kind": "read", "selector": selector, "text": text, "count": count}
        finally:
            browser.close()


def run_assert(url: str, selector: str, expect: str | None) -> dict:
    with sync_playwright() as p:
        browser = launch_browser(p)
        try:
            page = browser.new_page()
            navigate(page, url)
            el = page.query_selector(selector)
            if el is None:
                return {
                    "ok": False,
                    "kind": "assert",
                    "found": False,
                    "reason": f"未找到元素: {selector}",
                }
            text = el.text_content() or ""
            if expect is None:
                return {"ok": True, "kind": "assert", "found": True, "text": text, "matched": True}
            matched = expect in text
            if matched:
                return {"ok": True, "kind": "assert", "found": True, "text": text, "matched": True}
            return {
                "ok": False,
                "kind": "assert",
                "found": True,
                "text": text,
                "matched": False,
                "reason": f"元素 {selector} 文本不含期望内容: {expect}",
            }
        finally:
            browser.close()


def run_self_test() -> dict:
    """探活：spawn python + playwright import + 打开 data: URL 断言 #probe。"""
    html = '<html><body><div id="probe">ok</div></body></html>'
    url = "data:text/html," + urllib.parse.quote(html, safe="")
    with sync_playwright() as p:
        browser = launch_browser(p)
        try:
            page = browser.new_page()
            navigate(page, url)
            el = page.query_selector("#probe")
            found = el is not None
            text = el.text_content() if el else None
            return {"ok": bool(found and text == "ok"), "kind": "self-test", "found": bool(found), "text": text}
        finally:
            browser.close()


def classify_exception(exc: Exception) -> tuple[str, str]:
    """非预期异常 → 错误码 + 人类可读消息。"""
    msg = str(exc)
    low = msg.lower()
    if "selector" in low or "unexpected token" in low or "syntax error" in low:
        return ERR_INVALID_PARAMS, f"选择器语法错误: {msg}"
    if "timeout" in low:
        return ERR_TIMEOUT, f"操作超时: {msg}"
    return ERR_ASSERT, f"{type(exc).__name__}: {msg}"


def main(argv: list[str]) -> int:
    if _import_error is not None:
        error(ERR_SPAWN, f"playwright 导入失败（{_import_error}）——请设置 BROWSER_TEST_PYTHON 指向含 browser-use/playwright 的 python")
        return 1
    if not argv:
        error(ERR_INVALID_PARAMS, "缺少命令")
        return 1
    try:
        cmd, positionals, flags = parse_args(argv)
        if cmd == "open":
            url = positionals[0] if positionals else flags.get("url", "")
            if not url:
                error(ERR_INVALID_PARAMS, "open 缺 URL")
                return 1
            wait_raw = flags.get("wait", "")
            wait_ms = None
            if wait_raw:
                try:
                    wait_ms = int(wait_raw)
                    if wait_ms <= 0:
                        raise ValueError
                except ValueError:
                    error(ERR_INVALID_PARAMS, f"--wait 需为正整数，收到: {wait_raw}")
                    return 1
            out({"status": "ok", "data": run_open(url, wait_ms)})
            return 0
        if cmd == "read":
            url = flags.get("url", "") or "about:blank"
            out({"status": "ok", "data": run_read(url, flags.get("selector"))})
            return 0
        if cmd == "assert":
            selector = positionals[0] if positionals else flags.get("selector", "")
            if not selector:
                error(ERR_INVALID_PARAMS, "assert 缺 selector")
                return 1
            url = flags.get("url", "") or "about:blank"
            result = run_assert(url, selector, flags.get("expect"))
            out({"status": "ok", "data": result})
            return 0 if result.get("ok") else 1
        if cmd == "self-test":
            result = run_self_test()
            out({"status": "ok", "data": result})
            return 0 if result.get("ok") else 1
        error(ERR_UNKNOWN, f"未知命令: {cmd}")
        return 1
    except RuntimeError as exc:
        msg = str(exc)
        code = msg.split(":", 1)[0] if msg.startswith("ERR_BROWSER_") else ERR_ASSERT
        error(code, msg)
        return 1
    except Exception as exc:  # noqa: BLE001
        code, msg = classify_exception(exc)
        error(code, msg)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
