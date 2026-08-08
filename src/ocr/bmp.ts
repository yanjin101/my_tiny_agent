// src/ocr/bmp.ts — 移植自参考源 screen-mcp/src/vision/bmp.ts（参考源 = MYPI_REF），逻辑原样
// =============================================================================
// mcp_service/mcp_tools/screen-mcp/src/vision/bmp.ts — BMP 解码（截图产物 → RGBA 像素）
// GDI BitBlt/PrintWindow 输出 24bpp 自顶向下 BMP（负高度），解析为 RGBA 供 OCR 预处理。
// 不引入 sharp/canvas 重依赖（自包含离线）。
// =============================================================================

export interface DecodedImage {
  rgba: Uint8Array;
  width: number;
  height: number;
}

/** BMP 解码：24/32bpp，支持自顶向下（负高度）与自底向上（正高度） */
export function decodeBmp(bmp: Buffer): DecodedImage {
  if (bmp.length < 54 || bmp.toString("ascii", 0, 2) !== "BM") {
    throw new Error("ERR_SCREEN_MCP_BMP: 无效 BMP（非 BM 头）");
  }
  const dataOffset = bmp.readUInt32LE(10);
  const headerSize = bmp.readUInt32LE(14);
  const width = bmp.readInt32LE(18);
  const heightRaw = bmp.readInt32LE(22);
  const bpp = bmp.readUInt16LE(28);
  if (bpp !== 24 && bpp !== 32) {
    throw new Error(`ERR_SCREEN_MCP_BMP: 仅支持 24/32bpp（当前 ${bpp}）`);
  }
  const height = Math.abs(heightRaw);
  const topDown = heightRaw < 0;
  const bytesPerPixel = bpp / 8;
  const rowSize = Math.ceil((width * bpp) / 32) * 4;

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y; // 自底向上需翻转
    const srcRow = dataOffset + srcY * rowSize;
    for (let x = 0; x < width; x++) {
      const src = srcRow + x * bytesPerPixel;
      const dst = (y * width + x) * 4;
      rgba[dst] = bmp[src + 2]; // R
      rgba[dst + 1] = bmp[src + 1]; // G
      rgba[dst + 2] = bmp[src]; // B
      rgba[dst + 3] = 255; // A
    }
  }
  return { rgba, width, height };
}

/** RGBA → RGB（OCR 预处理输入；det 需要 RGB） */
export function rgbaToRgb(rgba: Uint8Array): Uint8Array {
  const n = rgba.length / 4;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = rgba[i * 4];
    rgb[i * 3 + 1] = rgba[i * 4 + 1];
    rgb[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return rgb;
}
