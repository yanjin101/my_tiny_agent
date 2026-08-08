#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# =============================================================================
# openhand_service/tools/win-ocr.py — Windows 原生 OCR（Windows.Media.Ocr）
# 用途：screen 工具服务感知的双通道之一——PaddleOCR（nuphus）对英文/数字小字
#   识别差（2026-08-05 e2e 实测：文件树 13px 文件名错乱），Windows OCR 对系统
#   字体/英文文件名识别近乎完美（同图实测：md 文件名 100% 正确）。
#   本脚本：输入图片路径 → 输出 JSON（{ok, lines:[{text,x,y,w,h}], lang, ms}）。
# 复用 mvp ocr_check.py 管线（winrt 3.x：流→解码→无参 bitmap→recognize_async），
#   依赖 .mypi/ocr-venv（winrt 全套已装，env OCR_VENV_PY 可覆盖）。
# 用法: python win-ocr.py <图片路径> [--lang <tag>]   （一次性，输出单行 JSON 后退出）
#       python win-ocr.py --serve [--lang <tag>]      （常驻，stdin 逐行图片路径 → stdout 逐行 JSON，空行/EOF 退出）
# S12：常驻模式省 ~700ms Python 启动（winrt import + 解释器），引擎缓存复用；
#   TS 侧 WinOcrServer 负责 lazy 拉起 / 队列串行 / 崩溃自愈。
# =============================================================================

import argparse
import asyncio
import json
import sys
import time


def out(obj):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    print(json.dumps(obj, ensure_ascii=False))
    sys.exit(0)


async def win_ocr(png_bytes: bytes, lang_tag: str, engine_cache: dict | None = None) -> list:
    from winrt.windows.globalization import Language
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.graphics.imaging import BitmapDecoder
    from winrt.windows.storage.streams import InMemoryRandomAccessStream, DataWriter

    stream = InMemoryRandomAccessStream()
    writer = DataWriter(stream)
    writer.write_bytes(png_bytes)
    await writer.store_async()
    await writer.flush_async()
    stream.seek(0)

    decoder = await BitmapDecoder.create_async(stream)
    bitmap = await decoder.get_software_bitmap_async()  # 无参调用（传参报 Invalid parameter count）

    cache = engine_cache if engine_cache is not None else {}
    if lang_tag in cache:
        engine = cache[lang_tag]  # S12：常驻模式复用引擎（创建 ~数十 ms）
    else:
        if lang_tag and lang_tag != "auto":
            engine = OcrEngine.try_create_from_language(Language(lang_tag))
        else:
            langs = OcrEngine.available_recognizer_languages
            if not langs:
                raise RuntimeError("ERR_OCR_LANG_MISSING: 系统无可用 OCR 语言")
            engine = OcrEngine.try_create_from_language(langs[0])
        if engine is None:
            raise RuntimeError(f"ERR_OCR_ENGINE_FAILED: 语言 {lang_tag} 不可用")
        cache[lang_tag] = engine

    result = await engine.recognize_async(bitmap)
    lines = []
    for line in result.lines:
        # OcrLine.Words 有逐词坐标，行矩形取首词到末词包围盒
        words = line.words
        if words:
            x0 = min(w.bounding_rect.x for w in words)
            y0 = min(w.bounding_rect.y for w in words)
            x1 = max(w.bounding_rect.x + w.bounding_rect.width for w in words)
            y1 = max(w.bounding_rect.y + w.bounding_rect.height for w in words)
            lines.append({
                "text": line.text,
                "x": int(x0),
                "y": int(y0),
                "w": int(x1 - x0),
                "h": int(y1 - y0),
            })
        else:
            lines.append({"text": line.text, "x": 0, "y": 0, "w": 0, "h": 0})
    return lines


def serve(lang: str) -> None:
    """常驻模式：stdin 逐行读请求 → stdout 逐行输出 JSON。空行/EOF 退出。

    协议（design 2.3）：
      `P:<base64>` — 图字节 base64 直传（不落盘，消除磁盘 I/O）
      `F:<path>`   — 文件路径（兼容旧协议）
    """
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    loop = asyncio.new_event_loop()
    engine_cache: dict = {}
    for line in sys.stdin:
        req = line.strip()
        if not req:
            break
        t0 = time.time()
        try:
            if req.startswith("P:"):
                import base64
                png = base64.b64decode(req[2:])
            elif req.startswith("F:"):
                with open(req[2:], "rb") as f:
                    png = f.read()
            else:
                # 无前缀 = 旧协议（直接路径），向后兼容
                with open(req, "rb") as f:
                    png = f.read()
            lines = loop.run_until_complete(win_ocr(png, lang, engine_cache))
            print(json.dumps({
                "ok": True,
                "lang": lang,
                "lines": lines,
                "count": len(lines),
                "ms": int((time.time() - t0) * 1000),
            }, ensure_ascii=False), flush=True)
        except OSError as e:
            print(json.dumps({"ok": False, "error": f"ERR_READ_IMAGE: {e}"}, ensure_ascii=False), flush=True)
        except Exception as e:  # noqa: BLE001（单次失败不退出，best-effort，Paddle 兜底）
            print(json.dumps({"ok": False, "error": f"ERR_OCR_RUNTIME: {e}"}, ensure_ascii=False), flush=True)
    loop.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Windows 原生 OCR（Windows.Media.Ocr）")
    parser.add_argument("path", nargs="?", help="图片路径（PNG/BMP）")
    parser.add_argument("--lang", default="zh-Hans-CN", help="OCR 语言（默认 zh-Hans-CN）")
    parser.add_argument("--serve", action="store_true", help="常驻模式（stdin 逐行图片路径 → stdout JSON，空行/EOF 退出）")
    args = parser.parse_args()

    if args.serve:
        serve(args.lang)
        return
    if not args.path:
        parser.error("缺少图片路径（一次性模式）或 --serve（常驻模式）")

    try:
        with open(args.path, "rb") as f:
            png = f.read()
    except OSError as e:
        out({"ok": False, "error": f"ERR_READ_IMAGE: {e}"})

    t0 = time.time()
    try:
        lines = asyncio.run(win_ocr(png, args.lang))
    except ModuleNotFoundError as e:
        out({"ok": False, "error": f"ERR_OCR_INIT_FAILED（winrt 包缺失）: {e}"})
    except Exception as e:  # noqa: BLE001
        out({"ok": False, "error": f"ERR_OCR_RUNTIME: {e}"})

    out({
        "ok": True,
        "lang": args.lang,
        "lines": lines,
        "count": len(lines),
        "ms": int((time.time() - t0) * 1000),
    })


if __name__ == "__main__":
    main()
