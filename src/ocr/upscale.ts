// src/ocr/upscale.ts — 移植自参考源 screen-mcp/src/vision/upscale.ts（参考源 = MYPI_REF），逻辑原样
// =============================================================================
// mcp_service/mcp_tools/screen-mcp/src/vision/upscale.ts — S10 自动放大纯函数（可单测，无 Win32 依赖）
// spec S10-③（2026-08-05）：det 低响应/rec 低置信区域 2x 放大重识别。
//   屏幕字体矢量渲染，放大后边缘干净（非模糊插值），小字 8px → 16px 检测/识别率显著提升。
//   仅 scaleRgbaNearest / unionLowConfBox 两个纯函数，截图/推理在 mcp-server.ts 组合。
// =============================================================================

/** RGBA 最近邻放大（scale 整数倍）。屏幕字体放大后 det/rec 更易（design §4.5） */
export function scaleRgbaNearest(
  rgba: Uint8Array,
  w: number,
  h: number,
  scale: number,
): { rgba: Uint8Array; width: number; height: number } {
  if (scale <= 1 || w <= 0 || h <= 0) return { rgba, width: w, height: h };
  const nw = w * scale;
  const nh = h * scale;
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < nw; x++) {
      const sx = Math.floor(x / scale);
      const s = (sy * w + sx) * 4;
      const d = (y * nw + x) * 4;
      out[d] = rgba[s];
      out[d + 1] = rgba[s + 1];
      out[d + 2] = rgba[s + 2];
      out[d + 3] = rgba[s + 3];
    }
  }
  return { rgba: out, width: nw, height: nh };
}

/** 低置信块并集 + padding（放大区域；坐标在截图内，clamp 到 [0,imgW/H]） */
export function unionLowConfBox(
  elems: Array<{ x: number; y: number; w: number; h: number }>,
  imgW: number,
  imgH: number,
  paddingRatio = 0.1,
): { x: number; y: number; w: number; h: number } | null {
  if (elems.length === 0) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of elems) {
    x1 = Math.min(x1, e.x);
    y1 = Math.min(y1, e.y);
    x2 = Math.max(x2, e.x + e.w);
    y2 = Math.max(y2, e.y + e.h);
  }
  const pw = (x2 - x1) * paddingRatio;
  const ph = (y2 - y1) * paddingRatio;
  const bx1 = Math.max(Math.floor(x1 - pw), 0);
  const by1 = Math.max(Math.floor(y1 - ph), 0);
  const bx2 = Math.min(Math.ceil(x2 + pw), imgW);
  const by2 = Math.min(Math.ceil(y2 + ph), imgH);
  if (bx2 <= bx1 || by2 <= by1) return null;
  return { x: bx1, y: by1, w: bx2 - bx1, h: by2 - by1 };
}
