# -*- coding: utf-8 -*-
"""ocr-probe.py — 截图 → Windows OCR → 文本（验证非多模态文本提取管道）"""
import asyncio
import io
import sys
from PIL import ImageGrab
from winrt.windows.globalization import Language
from winrt.windows.media.ocr import OcrEngine
from winrt.windows.graphics.imaging import BitmapDecoder, BitmapPixelFormat
from winrt.windows.storage.streams import InMemoryRandomAccessStream, DataWriter


async def ocr_bytes(png_bytes: bytes) -> str:
    stream = InMemoryRandomAccessStream()
    writer = DataWriter(stream)
    writer.write_bytes(png_bytes)
    await writer.store_async()
    await writer.flush_async()
    stream.seek(0)
    decoder = await BitmapDecoder.create_async(stream)
    bitmap = await decoder.get_software_bitmap_async(BitmapPixelFormat.BGRA8)
    engine = OcrEngine.try_create_from_language(Language("zh-Hans-CN"))
    result = await engine.recognize_async(bitmap)
    return result.text


def main():
    buf = io.BytesIO()
    img = ImageGrab.grab()  # 全屏截图
    img.save(buf, "PNG")
    print(f"截图尺寸: {img.size}, PNG 字节: {buf.tell()}")
    text = asyncio.run(ocr_bytes(buf.getvalue()))
    print(f"=== OCR 识别文本 ({len(text)} 字符) ===")
    print(text[:3000])


if __name__ == "__main__":
    main()
