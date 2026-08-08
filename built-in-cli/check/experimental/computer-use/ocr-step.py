# -*- coding: utf-8 -*-
"""ocr-step.py — 分步定位 OCR 管道卡点"""
import asyncio
import io
import sys
import time
from PIL import ImageGrab


def step(name, fn):
    t0 = time.time()
    print(f"[{name}] 开始...", flush=True)
    r = fn()
    print(f"[{name}] 完成 {time.time()-t0:.1f}s", flush=True)
    return r


async def main():
    # 1. 截图
    buf = io.BytesIO()
    step("截图", lambda: ImageGrab.grab().save(buf, "PNG"))
    print(f"[截图] PNG 字节: {buf.tell()}", flush=True)

    # 2. 内存流
    from winrt.windows.storage.streams import InMemoryRandomAccessStream, DataWriter
    stream = InMemoryRandomAccessStream()
    writer = DataWriter(stream)
    step("写流", lambda: writer.write_bytes(buf.getvalue()))
    step("store_async", lambda: asyncio.run(writer.store_async()) if False else None)
    # store_async 是异步，单独处理
    t0 = time.time()
    print("[store_async] 开始...", flush=True)
    await writer.store_async()
    print(f"[store_async] 完成 {time.time()-t0:.1f}s", flush=True)
    stream.seek(0)

    # 3. 解码
    from winrt.windows.graphics.imaging import BitmapDecoder, BitmapPixelFormat
    t0 = time.time()
    print("[create_async] 开始...", flush=True)
    decoder = await BitmapDecoder.create_async(stream)
    print(f"[create_async] 完成 {time.time()-t0:.1f}s", flush=True)
    t0 = time.time()
    print("[get_software_bitmap] 开始...", flush=True)
    bitmap = await decoder.get_software_bitmap_async()
    print(f"[get_software_bitmap] 完成 {time.time()-t0:.1f}s", flush=True)

    # 4. OCR
    from winrt.windows.globalization import Language
    from winrt.windows.media.ocr import OcrEngine
    engine = OcrEngine.try_create_from_language(Language("zh-Hans-CN"))
    print(f"[engine] 创建: {engine is not None}", flush=True)
    t0 = time.time()
    print("[recognize_async] 开始...", flush=True)
    result = await engine.recognize_async(bitmap)
    print(f"[recognize_async] 完成 {time.time()-t0:.1f}s", flush=True)
    print(f"=== OCR 文本 ({len(result.text)} 字符) ===")
    print(result.text[:2000])


asyncio.run(main())
