// =============================================================================
// src/screen-mcp/src/vision/yolo.ts — YOLO 图标检测（通用视觉元素检测，plan 59）
// 场景：大脑"视觉记忆"痛点——OCR 只能读文本，图标/按钮（如输入法中/英图标）识别不了。
//   YOLO 返回像素框 + 置信度（本地 onnx 推理，零视觉大模型），与 OCR 文本互补。
// 模式：复用本项目 OCR 的 Node onnxruntime（detect.ts 的 ort.Tensor 创建 + bilinearResize
//   ——不 import OCR 逻辑，bilinearResize 复制此文件，YOLO 独立模块）。
// 试制实证（勿重蹈）：
//   - 模型输入 `images [1,3,640,640]` float32 /255（RGB）；输出 `output0 [1,5,8400]`
//   - 输出布局 **C-major**：data[0..8399]=cx、[8400..16799]=cy、[16800..25199]=w、
//     [25200..33599]=h、[33600..41999]=conf（实证：conf 通道 0-1 有界，空白图全 <0.25；
//     candidate-major 读出 636 垃圾值）——每候选 [cx,cy,w,h,conf]（中心坐标 + 宽高 + 置信度）
//   - letterbox 回映射：**居中 pad，padW/padH = 左/上 pad（总 pad 的一半）**，解码
//     orig = (c - pad)/scale——曾用"总 pad"回映射导致 y 坐标负值（bug），居中 + 半 pad 修复
// =============================================================================

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import * as ort from "onnxruntime-node";

/** YOLO 输入边长（letterbox 目标尺寸） */
export const YOLO_INPUT_SIZE = 640;
/** letterbox 填充值（ultralytics 灰 pad，语义中性） */
export const YOLO_PAD_VALUE = 114;

/** YOLO 检测框（原图坐标 + 置信度） */
export interface YoloBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  conf: number;
}

/**
 * YOLO 预处理：letterbox 640×640（保持宽高比 + pad 114，**居中**）+ /255 归一化（不除均值）
 * → NCHW f32 张量 [1,3,640,640]。
 * 返回 scale/padW/padH（回映射用）：padW = 左 pad、padH = 上 pad（总 pad 的一半，取整向下）。
 * 解码公式 orig = (c - pad)/scale——与 decodeYolo 严格配对（曾用总 pad 回映射 → y 负值 bug）。
 */
export function preprocessYolo(
  rgba: Uint8Array,
  width: number,
  height: number,
): { tensor: ort.Tensor; scale: number; padW: number; padH: number } {
  const size = YOLO_INPUT_SIZE;
  const scale = Math.min(size / width, size / height);
  const newW = Math.max(Math.round(width * scale), 1);
  const newH = Math.max(Math.round(height * scale), 1);
  const padWTotal = size - newW;
  const padHTotal = size - newH;
  const padW = Math.floor(padWTotal / 2); // 左 pad（总 pad 的一半，取整向下）
  const padH = Math.floor(padHTotal / 2); // 上 pad
  const resized = bilinearResize(rgba, width, height, newW, newH); // RGB（alpha 忽略，恒 255）

  const data = new Float32Array(3 * size * size);
  data.fill(YOLO_PAD_VALUE / 255); // pad 区 = 114/255（内容区覆盖其上）
  const plane = size * size;
  for (let y = 0; y < newH; y++) {
    for (let x = 0; x < newW; x++) {
      const src = (y * newW + x) * 3;
      const dst = (padH + y) * size + padW + x;
      data[dst] = resized[src] / 255; // C0 (R)
      data[plane + dst] = resized[src + 1] / 255; // C1 (G)
      data[2 * plane + dst] = resized[src + 2] / 255; // C2 (B)
    }
  }
  return { tensor: new ort.Tensor("float32", data, [1, 3, size, size]), scale, padW, padH };
}

/** bilinear resize（RGBA → RGB 输出；复制自 detect.ts——YOLO 独立模块，不 import OCR） */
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

/**
 * YOLO 输出解码：output0 [1,5,8400]（Float32Array，C-major 布局）→ 每候选 cxcywh
 * → xyxy + 回映射原图坐标 + conf 过滤。
 * 布局实证：C-major——data[c*8400+i]，候选 i 的 [cx,cy,w,h,conf] =
 *   data[i], data[N+i], data[2N+i], data[3N+i], data[4N+i]（N = len/5）。
 * 回映射（居中 letterbox）：cx_orig = (cx - padW)/scale，cy_orig = (cy - padH)/scale；
 *   w/h 直接 /scale。**不用总 pad**（曾致 y 负值 bug——试制实证）。
 */
export function decodeYolo(
  output: Float32Array,
  scale: number,
  padW: number,
  padH: number,
  confThresh = 0.25,
): YoloBox[] {
  const n = Math.floor(output.length / 5); // 候选数（8400）
  const boxes: YoloBox[] = [];
  for (let i = 0; i < n; i++) {
    const cx = output[i]!;
    const cy = output[n + i]!;
    const w = output[2 * n + i]!;
    const h = output[3 * n + i]!;
    const conf = output[4 * n + i]!;
    if (conf < confThresh) continue;
    const ox = (cx - padW) / scale;
    const oy = (cy - padH) / scale;
    const ow = w / scale;
    const oh = h / scale;
    boxes.push({ x1: ox - ow / 2, y1: oy - oh / 2, x2: ox + ow / 2, y2: oy + oh / 2, conf });
  }
  return boxes;
}

/** 两框 IoU（交并比；不相交 = 0） */
function iou(a: YoloBox, b: YoloBox): number {
  const x1 = Math.max(a.x1, b.x1);
  const y1 = Math.max(a.y1, b.y1);
  const x2 = Math.min(a.x2, b.x2);
  const y2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const areaA = Math.max(a.x2 - a.x1, 0) * Math.max(a.y2 - a.y1, 0);
  const areaB = Math.max(b.x2 - b.x1, 0) * Math.max(b.y2 - b.y1, 0);
  const union = areaA + areaB - inter;
  return union <= 0 ? 0 : inter / union;
}

/**
 * NMS（非极大值抑制——重叠框合并）：按 conf 降序，保留与已选框 iou ≤ thresh 的框。
 * 返回保留索引（对应输入 boxes/scores 顺序）。
 */
export function nms(boxes: YoloBox[], scores: number[], iouThresh = 0.5): number[] {
  const order = boxes.map((_, i) => i).sort((a, b) => scores[b]! - scores[a]!);
  const keep: number[] = [];
  while (order.length > 0) {
    const i = order.shift()!;
    keep.push(i);
    const rest: number[] = [];
    for (const j of order) {
      if (iou(boxes[i]!, boxes[j]!) <= iouThresh) rest.push(j);
    }
    order.length = 0;
    order.push(...rest);
  }
  return keep;
}

// ---------------------------------------------------------------------------
// YOLO 引擎（惰性 session 单例——对齐 OCR PaddleOcr 加载模式；模型缺失/加载失败 → null 降级）
// ---------------------------------------------------------------------------

/** 模型路径解析（不硬编码路径）：YOLO_MODEL_PATH env 覆盖 → 项目根 .mypi/models/icon_detect/ 向上找 */
export function resolveYoloModelPath(cwd = process.cwd()): string | null {
  const env = process.env.YOLO_MODEL_PATH;
  if (env !== undefined && env.length > 0 && existsSync(env)) return env;
  let dir = cwd;
  for (let i = 0; i < 6; i++) {
    const p = join(dir, ".mypi", "models", "icon_detect", "icon_detect.onnx");
    if (existsSync(p)) return p;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export interface YoloDetectOptions {
  /** conf 阈值（默认 0.25） */
  confThresh?: number;
  /** NMS IoU 阈值（默认 0.5） */
  iouThresh?: number;
}

/** YOLO 引擎：onnx session 包装 + detect 管线（preprocess → 推理 → decode + NMS） */
export class YoloEngine {
  readonly session: ort.InferenceSession;

  constructor(session: ort.InferenceSession) {
    this.session = session;
  }

  /** 创建引擎（惰性加载）；模型缺失抛 ERR_SCREEN_MCP_YOLO_MODEL */
  static async create(options: { modelPath?: string } = {}): Promise<YoloEngine> {
    const modelPath = options.modelPath ?? resolveYoloModelPath();
    if (!modelPath) {
      throw new Error(
        "ERR_SCREEN_MCP_YOLO_MODEL: 未找到 icon_detect.onnx（部署到 <项目>/.mypi/models/icon_detect/ 或设置 YOLO_MODEL_PATH）",
      );
    }
    const session = await ort.InferenceSession.create(modelPath, { executionProviders: ["cpu"] });
    return new YoloEngine(session);
  }

  /** 检测 RGBA 像素 → 像素框列表（原图坐标 + conf，conf 过滤 + NMS 后） */
  async detect(rgba: Uint8Array, width: number, height: number, options: YoloDetectOptions = {}): Promise<YoloBox[]> {
    const { tensor, scale, padW, padH } = preprocessYolo(rgba, width, height);
    const out = await this.session.run({ [this.session.inputNames[0]]: tensor });
    const output = out[this.session.outputNames[0]];
    const boxes = decodeYolo(output.data as Float32Array, scale, padW, padH, options.confThresh ?? 0.25);
    const keep = nms(boxes, boxes.map((b) => b.conf), options.iouThresh ?? 0.5);
    return keep.map((i) => boxes[i]!);
  }
}
