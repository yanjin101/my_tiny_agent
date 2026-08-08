// src/ocr/recognize.ts — 移植自参考源 screen-mcp/src/vision/recognize.ts（参考源 = MYPI_REF），逻辑原样
// =============================================================================
// mcp_service/mcp_tools/screen-mcp/src/vision/recognize.ts — rec 文本识别（批量推理 + CTC 解码）
// 移植自 nuphus paddle_ocr.rs：rec 预处理（48×320）→ 推理 → CTC 解码。
// **性能核心**：N 个文本框合成 1 个 [N,3,48,320] 张量一次 session.run（批量推理），
//   替代 nuphus 逐框串行 N 次 run——实测 batch=4 39ms vs 串行 4×13ms=52ms，
//   220 框场景 220 次固定开销（~9ms/次）省掉 → 3.7s 目标 ≤1.3s。
// **S10 置信度**（2026-08-05）：解码同步带出 top-1 softmax 概率均值（conf ∈ [0,1]），
//   argmax 路径不变（文本仍是 max 索引拼出），仅附加置信度信号——择优判据第一优先级
//   （design §4.3/§4.4）。ctcDecode 原签名保留（返回 string），新增 ctcDecodeWithConf。
// =============================================================================

import * as ort from "onnxruntime-node";

/** rec 模型固定输入尺寸（Paddle 硬约束） */
export const REC_TARGET_H = 48;
export const REC_TARGET_W = 320;

/** 单框 → 48×320 归一化图（RGB 数据，供批量合成） */
export function preprocessRecCrop(rgb: Uint8Array, w: number, h: number): Float32Array {
  const targetH = REC_TARGET_H;
  const targetW = REC_TARGET_W;
  const ratio = targetH / h;
  const newW = Math.min(Math.floor(w * ratio), targetW);
  const resized = bilinearResizeRgb(rgb, w, h, newW, targetH);

  // 均值 0.5 方差 0.5 归一化（PaddleOCR 训练约定），右侧补零
  const out = new Float32Array(3 * targetH * targetW);
  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < newW; x++) {
      const src = (y * newW + x) * 3;
      const r = resized[src] / 255;
      const g = resized[src + 1] / 255;
      const b = resized[src + 2] / 255;
      out[y * targetW + x] = (r - 0.5) / 0.5; // C0
      out[targetH * targetW + y * targetW + x] = (g - 0.5) / 0.5; // C1
      out[2 * targetH * targetW + y * targetW + x] = (b - 0.5) / 0.5; // C2
    }
  }
  return out;
}

/** bilinear resize（RGB → RGB，rec 用） */
export function bilinearResizeRgb(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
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
        const p00 = src[(y0 * sw + x0) * 3 + c];
        const p01 = src[(y0 * sw + x1) * 3 + c];
        const p10 = src[(y1 * sw + x0) * 3 + c];
        const p11 = src[(y1 * sw + x1) * 3 + c];
        const top = p00 + (p01 - p00) * fx;
        const bottom = p10 + (p11 - p10) * fx;
        out[(y * dw + x) * 3 + c] = top + (bottom - top) * fy;
      }
    }
  }
  return out;
}

/** CTC 解码（对齐 nuphus ctc_decode：blank_id=0 / space_id=last / 去重合并）——返回纯文本（兼容旧签名） */
export function ctcDecode(charDict: string[], output: ort.Tensor): string {
  return ctcDecodeWithConf(charDict, output).text;
}

/** CTC 解码结果：文本 + 置信度 */
export interface CtcResult {
  text: string;
  /** 置信度 ∈ [0,1]：解码输出字符（去重合并后保留的字符）位置 top-1 softmax 概率均值；空文本 = 0 */
  conf: number;
}

/**
 * CTC 解码（S10：带置信度）。对齐 nuphus ctc_decode 的 argmax 路径（文本语义零改动），
 * 额外记录每步 top-1 概率，对"实际输出字符"位置取均值作为整词置信度。
 */
export function ctcDecodeWithConf(charDict: string[], output: ort.Tensor): CtcResult {
  const dims = output.dims;
  if (dims.length !== 3) {
    throw new Error(`ERR_SCREEN_MCP_REC_SHAPE: 不支持的 rec 输出维度 ${JSON.stringify(dims)}`);
  }
  const seqLen = dims[1];
  const numClasses = dims[2];
  const data = output.data;
  return decodeOne(0, data, seqLen, numClasses, charDict);
}

/** 解码单个序列（offset 指向该序列起点），供单框与批量共用 */
function decodeOne(
  offset: number,
  data: Float32Array | number[],
  seqLen: number,
  numClasses: number,
  charDict: string[],
): CtcResult {
  const blankId = 0;
  const spaceId = numClasses - 1;
  let prev = blankId;
  const chars: string[] = [];
  const confs: number[] = [];
  for (let t = 0; t < seqLen; t++) {
    let maxVal = Number.NEGATIVE_INFINITY;
    let maxIdx = blankId;
    const step = offset + t * numClasses;
    for (let c = 0; c < numClasses; c++) {
      const v = data[step + c];
      if (v > maxVal) {
        maxVal = v;
        maxIdx = c;
      }
    }
    if (maxIdx !== blankId && maxIdx !== prev) {
      if (maxIdx === spaceId) {
        chars.push(" ");
      } else if (maxIdx >= 1 && maxIdx <= charDict.length) {
        chars.push(charDict[maxIdx - 1]);
      }
      confs.push(maxVal);
    }
    prev = maxIdx;
  }
  const conf = confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
  return { text: chars.join(""), conf };
}

/**
 * 批量识别：N 个 crop（RGB + 宽高）→ 合成 [batch,3,48,320] → 一次推理 → 逐框 CTC 解码。
 * 返回 `{ text, conf }[]`（与输入框一一对应，S10 含置信度）。
 * ⚠️ 实测 batch 曲线（PP-OCRv4 rec，CPU）：batch=1 → 12.5ms/框，batch=4 → 10.9ms/框（最优），
 *   batch=8+ 退化（batch=16 → 17.9ms/框）——模型是"batch 加速退化型"，默认 batch=4。
 */
export async function recognizeBatch(
  recSession: ort.InferenceSession,
  charDict: string[],
  crops: Array<{ rgb: Uint8Array; width: number; height: number }>,
  batchSize = 4,
): Promise<CtcResult[]> {
  const results: CtcResult[] = new Array(crops.length).fill({ text: "", conf: 0 });
  for (let start = 0; start < crops.length; start += batchSize) {
    const slice = crops.slice(start, start + batchSize);
    const n = slice.length;
    // 批量预处理：每框 48×320 归一化图 → 合成 [n,3,48,320]
    const data = new Float32Array(n * 3 * REC_TARGET_H * REC_TARGET_W);
    for (let i = 0; i < n; i++) {
      const crop = preprocessRecCrop(slice[i].rgb, slice[i].width, slice[i].height);
      data.set(crop, i * 3 * REC_TARGET_H * REC_TARGET_W);
    }
    const input = new ort.Tensor("float32", data, [n, 3, REC_TARGET_H, REC_TARGET_W]);
    const outputs = await recSession.run({ [recSession.inputNames[0]]: input });
    const output = outputs[recSession.outputNames[0]];
    // 输出 [n, seqLen, numClasses] → 逐框解码（复用 decodeOne）
    const dims = output.dims;
    const seqLen = dims[1];
    const numClasses = dims[2];
    const outData = output.data;
    for (let i = 0; i < n; i++) {
      results[start + i] = decodeOne(i * seqLen * numClasses, outData, seqLen, numClasses, charDict);
    }
  }
  return results;
}
