// src/ocr/detect.ts — 移植自参考源 screen-mcp/src/vision/detect.ts（参考源 = MYPI_REF），逻辑原样
// =============================================================================
// mcp_service/mcp_tools/screen-mcp/src/vision/detect.ts — det 文本检测（预处理 + 后处理）
// 移植自 nuphus paddle_ocr.rs：det 全图 1 次推理 → 概率图 → bitmap 阈值 → 连通域提取框。
// 关键差异：TS 版支持"聚焦区域"（小图 det 快：480²→31ms vs 960²→163ms）。
// =============================================================================

import * as ort from "onnxruntime-node";

/** det 输出框（原图坐标） */
export interface DetBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** det 预处理：resize + 归一化 → NCHW f32 张量（对齐 nuphus preprocess_det） */
export function preprocessDet(
  rgba: Uint8Array,
  width: number,
  height: number,
): { tensor: ort.Tensor; scale: number; padW: number; padH: number } {
  const maxSize = 960;
  const limitSideLen = Math.min(Math.max(width, height), maxSize);
  const ratio = width > height ? limitSideLen / width : limitSideLen / height;
  const newW = Math.max(Math.floor(width * ratio), 32);
  const newH = Math.max(Math.floor(height * ratio), 32);
  const padW = Math.ceil(newW / 32) * 32 - newW;
  const padH = Math.ceil(newH / 32) * 32 - newH;
  const outH = newH + padH;
  const outW = newW + padW;

  // resize（bilinear，Triangle 过滤的近似——nuphus 用 image crate Triangle）
  const resized = bilinearResize(rgba, width, height, newW, newH);

  // 归一化（ImageNet 均值方差；RGB 顺序）
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const data = new Float32Array(3 * outH * outW);
  for (let y = 0; y < newH; y++) {
    for (let x = 0; x < newW; x++) {
      const src = (y * newW + x) * 3;
      const r = resized[src] / 255;
      const g = resized[src + 1] / 255;
      const b = resized[src + 2] / 255;
      data[y * outW + x] = (r - mean[0]) / std[0]; // C0 (R)
      data[outH * outW + y * outW + x] = (g - mean[1]) / std[1]; // C1 (G)
      data[2 * outH * outW + y * outW + x] = (b - mean[2]) / std[2]; // C2 (B)
    }
  }
  // pad 区已是 0（Float32Array 默认）

  return { tensor: new ort.Tensor("float32", data, [1, 3, outH, outW]), scale: ratio, padW, padH };
}

/** bilinear resize（RGBA → RGB 输出） */
export function bilinearResize(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 3);
  const xRatio = sw / dw;
  const yRatio = sh / dh;
  for (let y = 0; y < dh; y++) {
    const srcY = y * yRatio;
    const y0 = Math.floor(srcY);
    const y1 = Math.min(y0 + 1, sh - 1);
    const fy = srcY - y0;
    for (let x = 0; x < dw; x++) {
      const srcX = x * xRatio;
      const x0 = Math.floor(srcX);
      const x1 = Math.min(x0 + 1, sw - 1);
      const fx = srcX - x0;
      for (let c = 0; c < 3; c++) {
        const p00 = src[(y0 * sw + x0) * 4 + c];
        const p01 = src[(y0 * sw + x1) * 4 + c];
        const p10 = src[(y1 * sw + x0) * 4 + c];
        const p11 = src[(y1 * sw + x1) * 4 + c];
        const top = p00 + (p01 - p00) * fx;
        const bottom = p10 + (p11 - p10) * fx;
        out[(y * dw + x) * 3 + c] = top + (bottom - top) * fy;
      }
    }
  }
  return out;
}

/** det 后处理：输出张量 → 文本框列表（兼容 nuphus Case 1 (N,6) 与 Case 2 (1,1,H,W)） */
export function postprocessDet(
  output: ort.Tensor,
  imgW: number,
  imgH: number,
  scale: number,
  padW: number,
  padH: number,
): DetBox[] {
  const dims = output.dims;
  const data = output.data;
  const ndim = dims.length;

  // Case 1: (N, 6) — [cls, score, x1, y1, x2, y2]
  if (ndim === 2 && dims[1] === 6) {
    const boxes: DetBox[] = [];
    const n = dims[0];
    for (let i = 0; i < n; i++) {
      const score = data[i * 6 + 1];
      if (score < 0.5) continue;
      let [x1, y1, x2, y2] = [data[i * 6 + 2], data[i * 6 + 3], data[i * 6 + 4], data[i * 6 + 5]];
      if (x1 <= 1 && x2 <= 1 && y1 <= 1 && y2 <= 1) {
        boxes.push({ x1: x1 * imgW, y1: y1 * imgH, x2: x2 * imgW, y2: y2 * imgH });
      } else {
        boxes.push({ x1: Math.max(x1 / scale, 0), y1: Math.max(y1 / scale, 0), x2: x2 / scale, y2: y2 / scale });
      }
    }
    return boxes;
  }

  // Case 2: (1, 1, H, W) — 概率图
  if (ndim === 4 && dims[1] === 1) {
    const h = dims[2];
    const w = dims[3];
    const threshold = 0.3;
    const bitmap = new Uint8Array(h * w);
    for (let i = 0; i < h * w; i++) {
      bitmap[i] = data[i] > threshold ? 1 : 0;
    }
    return findBoxesFromBitmap(bitmap, w, h, 100, scale, padW, padH);
  }

  throw new Error(`ERR_SCREEN_MCP_DET_SHAPE: 不支持的 det 输出维度 ${JSON.stringify(dims)}（期望 (N,6) 或 (1,1,H,W)）`);
}

/** 从 bitmap 提取连通域（DFS + 步长 4，对齐 nuphus find_boxes_from_bitmap） */
export function findBoxesFromBitmap(
  bitmap: Uint8Array,
  w: number,
  h: number,
  minArea: number,
  scale: number,
  _padW: number,
  _padH: number,
): DetBox[] {
  const visited = new Uint8Array(bitmap.length);
  const boxes: DetBox[] = [];
  const step = 4;

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const idx = y * w + x;
      if (!bitmap[idx] || visited[idx]) continue;

      // DFS 找连通域
      let minX = x, maxX = x, minY = y, maxY = y;
      const stack: number[] = [idx];
      visited[idx] = 1;
      let area = 0;
      while (stack.length > 0) {
        const cur = stack.pop()!;
        const cx = cur % w;
        const cy = Math.floor(cur / w);
        area++;
        minX = Math.min(minX, cx);
        maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy);
        maxY = Math.max(maxY, cy);
        // 4 邻域
        for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            const ni = ny * w + nx;
            if (bitmap[ni] && !visited[ni]) {
              visited[ni] = 1;
              stack.push(ni);
            }
          }
        }
      }

      if (area >= minArea) {
        boxes.push({
          x1: Math.max(minX / scale, 0),
          y1: Math.max(minY / scale, 0),
          x2: maxX / scale,
          y2: maxY / scale,
        });
      }
    }
  }
  return boxes;
}

/** 膨胀文本框（提高识别准确率，对齐 nuphus expand_box：水平 5% / 垂直 10% margin） */
export function expandBox(box: DetBox, imgW: number, imgH: number): DetBox {
  const bw = box.x2 - box.x1;
  const bh = box.y2 - box.y1;
  if (bw < 1 || bh < 1) return box;
  const marginX = bw * 0.05;
  const marginY = bh * 0.1;
  return {
    x1: Math.max(box.x1 - marginX, 0),
    y1: Math.max(box.y1 - marginY, 0),
    x2: Math.min(box.x2 + marginX, imgW),
    y2: Math.min(box.y2 + marginY, imgH),
  };
}
