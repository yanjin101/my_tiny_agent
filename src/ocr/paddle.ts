// =============================================================================
// src/ocr/paddle.ts — Paddle OCR 引擎（onnxruntime-node）
// 移植自参考源 screen-mcp/src/vision/paddle.ts（参考源 = MYPI_REF），适配：
//   项目根探测标志（built-in-cli/screen-mcp → src/ocr）；模型目录 env 改 OCR_MODELS_DIR；
//   parseV6Dict 原样保留（v6 字典 YAML `''` 转义 + 全角空格 U+3000 历史根因，勿"优化"）。
// 模型：PP-OCRv6_small det（文本检测）+ rec（文本识别）+ inference.yml（内嵌字典）默认；
//   v4（nuphus 现成）回退。目录可配：OCR_MODELS_DIR → 项目 .mypi/models → APPDATA/Nuphus（回退）。
// 批量推理（核心）：det 全图 1 次推理 → 框列表 → rec 批量 [N,3,48,320] 1 次推理
//   ——替代 nuphus 逐框串行 220 次 session.run（实测 3.7s → 目标 ≤1.3s）。
// =============================================================================

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import * as ort from "onnxruntime-node";

import { decodeBmp } from "./bmp.ts";
import { expandBox, postprocessDet, preprocessDet, type DetBox } from "./detect.ts";
import { recognizeBatch } from "./recognize.ts";
import type { OcrBlock } from "./types.ts";

// ── 模型选择：PP-OCRv6_small（默认，2026-08-05 实测拍板 S8）+ v4 回退 ──
// v6 目录结构（PaddleX 官方 ONNX）：PP-OCRv6_small_det_onnx/inference.onnx + inference.yml（内嵌字典）
// v4 目录结构（nuphus 现成）：ch_PP-OCRv4_det.onnx + ch_PP-OCRv4_rec.onnx + ch_PP-OCR_keys_v1.txt
export const V6_DET_DIR = "PP-OCRv6_small_det_onnx";
export const V6_REC_DIR = "PP-OCRv6_small_rec_onnx";
export const V6_MODEL_FILE = "inference.onnx";
export const V6_CONFIG_FILE = "inference.yml";

export const PADDLE_DET_MODEL = "ch_PP-OCRv4_det.onnx";
export const PADDLE_REC_MODEL = "ch_PP-OCRv4_rec.onnx";
export const PADDLE_DICT = "ch_PP-OCR_keys_v1.txt";

export interface ModelPaths {
  dir: string;
  det: string;
  rec: string;
  dict: string;
  /** true = PP-OCRv6_small（目录结构），false = v4（nuphus 现成） */
  isV6: boolean;
}

/**
 * 模型目录解析（不硬编码路径）：
 *   项目根 .mypi/models（v6 部署位，向上找项目根）→ OCR_MODELS_DIR env → APPDATA（nuphus v4 回退）
 * 版本偏好（2026-08-05 根因修复后）：**默认 v6**（PP-OCRv6_small，batch 友好 + 中文实测 ≥ v4）。
 *   ⚠️ 此前"回退 v4"决策基于 v6 中文全乱码的误判——根因是 parseV6Dict 解析 bug
 *   （YAML `''` 转义未处理 + trim() 吃掉全角空格 U+3000），字典 18708 全错位。
 *   修复后字典与官方 ppocrv6_dict.txt 逐位 100% 一致，v6 中文复原实测 ≥ v4。
 *   v4 保留回退（模型缺失/特殊场景），环境变量 `OCR_MODEL_VERSION=v4` 显式切回。
 */
export function resolveModelsDir(cwd = process.cwd()): ModelPaths | null {
  // 项目根 = 含 src/ocr 的目录（向上找）
  const projectRoot = findProjectRoot(cwd);
  const candidates = [
    projectRoot ? join(projectRoot, ".mypi", "models") : null, // v6 部署位（首选）
    process.env.OCR_MODELS_DIR,
    process.env.NUPHUS_MODELS_DIR,
    process.env.APPDATA ? join(process.env.APPDATA, "Nuphus", "models") : null,
    join(homedir(), "AppData", "Roaming", "Nuphus", "models"),
  ];
  const preferV6 = process.env.OCR_MODEL_VERSION !== "v4";
  // 先找偏好版本（遍历所有目录），未命中再找另一版本
  for (const prefer of [preferV6, !preferV6]) {
    for (const dir of candidates) {
      if (!dir || !existsSync(dir)) continue;
      if (prefer) {
        const v6Det = join(dir, V6_DET_DIR, V6_MODEL_FILE);
        const v6Rec = join(dir, V6_REC_DIR, V6_MODEL_FILE);
        const v6Cfg = join(dir, V6_REC_DIR, V6_CONFIG_FILE);
        if (existsSync(v6Det) && existsSync(v6Rec) && existsSync(v6Cfg)) {
          return { dir, det: v6Det, rec: v6Rec, dict: v6Cfg, isV6: true };
        }
      } else {
        const det = join(dir, PADDLE_DET_MODEL);
        const rec = join(dir, PADDLE_REC_MODEL);
        const dict = join(dir, PADDLE_DICT);
        if (existsSync(det) && existsSync(rec) && existsSync(dict)) {
          return { dir, det, rec, dict, isV6: false };
        }
      }
    }
  }
  return null;
}

/** 解析 v6 inference.yml 内嵌 character_dict（PaddleX 配置，递归提取字符列表）
 *  ⚠️ 2026-08-05 修复：YAML 单引号字符串转义 `''` → `'` 未处理（`- ''''` = 单引号字符，
 *    被错误解析为 `''`），导致字典从第 7 项起全部错位 → v6 中文 CTC 解码全乱码。
 *    修复后与官方 ppocrv6_dict.txt 逐位 100% 一致（18708 字符）。 */
export function parseV6Dict(ymlContent: string): string[] {
  // yml 字典段："  character_dict:\n  - '!'\n  - $\n  - ''''（混合引号/裸字符/转义）
  // 无 js-yaml 依赖，正则提取每项（引号包裹或裸单字符）
  const chars: string[] = [];
  const lines = ymlContent.split(/\r?\n/);
  let inDict = false;
  for (const line of lines) {
    if (/character_dict\s*:/.test(line)) {
      inDict = true;
      continue;
    }
    if (inDict) {
      // ⚠️ 不能用 line.trim()：U+3000 全角空格是合法字典字符（`- 　`），trim() 会吃掉它。
      // 只去行首尾普通空格/制表符，保留全角空格等字符
      const trimmed = line.replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
      if (!trimmed.startsWith("-")) {
        inDict = false; // 离开字典段
        continue;
      }
      // item 同样只去普通空格（不能用 .trim()，会丢 U+3000）
      const item = trimmed.slice(1).replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
      if (item.startsWith("'") && item.endsWith("'") && item.length >= 2) {
        // YAML 单引号字符串：'' = 转义的单引号；另有 \\' 与 \\\\ 反斜杠形式
        // 顺序：先 YAML 转义（'' → '），再反斜杠形式
        chars.push(item.slice(1, -1).replace(/''/g, "'").replace(/\\'/g, "'").replace(/\\\\/g, "\\"));
      } else if (item.length >= 1) {
        chars.push(item);
      }
    }
  }
  if (chars.length < 100) {
    throw new Error(`ERR_SCREEN_MCP_MODEL_MISSING: v6 inference.yml 字典解析异常（仅 ${chars.length} 字符）`);
  }
  return chars;
}

/** 从 cwd 向上找项目根（含 src/ocr 的目录） */
function findProjectRoot(cwd: string): string | null {
  let dir = cwd;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src", "ocr"))) return dir;
    const parent = join(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** 从指定目录解析模型（v6 默认优先，OCR_MODEL_VERSION=v4 切 v4）——create({modelsDir}) 用 */
function resolveFromDir(dir: string): ModelPaths | null {
  const preferV6 = process.env.OCR_MODEL_VERSION !== "v4";
  const v6Det = join(dir, V6_DET_DIR, V6_MODEL_FILE);
  const v6Rec = join(dir, V6_REC_DIR, V6_MODEL_FILE);
  const v6Cfg = join(dir, V6_REC_DIR, V6_CONFIG_FILE);
  const v4Det = join(dir, PADDLE_DET_MODEL);
  const v4Rec = join(dir, PADDLE_REC_MODEL);
  const v4Dict = join(dir, PADDLE_DICT);
  if (preferV6) {
    if (existsSync(v6Det) && existsSync(v6Rec) && existsSync(v6Cfg)) {
      return { dir, det: v6Det, rec: v6Rec, dict: v6Cfg, isV6: true };
    }
    if (existsSync(v4Det) && existsSync(v4Rec) && existsSync(v4Dict)) {
      return { dir, det: v4Det, rec: v4Rec, dict: v4Dict, isV6: false };
    }
  } else {
    if (existsSync(v4Det) && existsSync(v4Rec) && existsSync(v4Dict)) {
      return { dir, det: v4Det, rec: v4Rec, dict: v4Dict, isV6: false };
    }
    if (existsSync(v6Det) && existsSync(v6Rec) && existsSync(v6Cfg)) {
      return { dir, det: v6Det, rec: v6Rec, dict: v6Cfg, isV6: true };
    }
  }
  return null;
}

export interface PaddleEngineOptions {
  /** 模型目录（默认 resolveModelsDir） */
  modelsDir?: string;
  /** 执行提供方（默认 cpu） */
  executionProviders?: ort.InferenceSessionExecutionProvider[];
}

/** Paddle OCR 引擎：det/rec session + 字典 + 批量推理 */
export class PaddleOcr {
  readonly detSession: ort.InferenceSession;
  readonly recSession: ort.InferenceSession;
  readonly charDict: string[];

  constructor(
    detSession: ort.InferenceSession,
    recSession: ort.InferenceSession,
    charDict: string[],
  ) {
    this.detSession = detSession;
    this.recSession = recSession;
    this.charDict = charDict;
  }

  /** 创建引擎：解析模型目录 + 加载 det/rec session + 字典 */
  static async create(options: PaddleEngineOptions = {}): Promise<PaddleOcr> {
    const models = options.modelsDir
      ? resolveFromDir(options.modelsDir)
      : resolveModelsDir();

    if (!models) {
      throw new Error(
        "ERR_SCREEN_MCP_MODEL_MISSING: 未找到 PaddleOCR 模型（PP-OCRv6_small_*_onnx/inference.onnx 或 v4 ch_PP-OCRv4_*）。" +
          "设置 OCR_MODELS_DIR 指向模型目录，或部署到 <项目>/.mypi/models。",
      );
    }
    for (const [name, p] of [["det", models.det], ["rec", models.rec], ["dict", models.dict]] as const) {
      if (!existsSync(p)) {
        throw new Error(`ERR_SCREEN_MCP_MODEL_MISSING: 缺少 ${name} 模型文件: ${p}`);
      }
    }

    const providers = options.executionProviders ?? ["cpu"];
    const detSession = await ort.InferenceSession.create(models.det, { executionProviders: providers });
    const recSession = await ort.InferenceSession.create(models.rec, { executionProviders: providers });

    // 读字典：v6 = inference.yml 内嵌（18708 字符）；v4 = txt（6623 字符）
    const dictRaw = readFileSync(models.dict, "utf-8");
    const charDict = models.isV6 ? parseV6Dict(dictRaw) : dictRaw.split(/\r?\n/).filter((l) => l.length > 0);
    if (charDict.length < 100) {
      throw new Error(`ERR_SCREEN_MCP_MODEL_MISSING: 字典内容异常（仅 ${charDict.length} 字符）: ${models.dict}`);
    }

    return new PaddleOcr(detSession, recSession, charDict);
  }

  /** rec 模型输入维度（用于动态 batch 验证；metadata 不可用时返回 null） */
  recInputDims(): readonly number[] | null {
    return this.recSession.inputMetadata?.[this.recSession.inputNames[0]]?.dims ?? null;
  }

  /** rec 输出类别数（CTC 解码用；metadata 不可用时返回 null） */
  recOutputShape(): readonly number[] | null {
    return this.recSession.outputMetadata?.[this.recSession.outputNames[0]]?.dims ?? null;
  }

  /**
   * OCR 一张 BMP 截图：det 全图推理 → 框列表 → 膨胀 → 裁剪 → 批量 rec → 文本块。
   * 批量推理（核心）：替代 nuphus 逐框串行——N 框一次 session.run。
   */
  async ocrBmp(bmp: Buffer): Promise<OcrBlock[]> {
    const img = decodeBmp(bmp);
    return this.ocrRgba(img.rgba, img.width, img.height);
  }

  /** OCR RGBA 像素（det + 批量 rec），返回带坐标文本块 */
  async ocrRgba(rgba: Uint8Array, width: number, height: number): Promise<OcrBlock[]> {
    if (width === 0 || height === 0) return [];

    // Stage 1: det 全图推理
    const det = preprocessDet(rgba, width, height);
    const detOut = await this.detSession.run({ [this.detSession.inputNames[0]]: det.tensor });
    const detResult = detOut[this.detSession.outputNames[0]];
    const boxes = postprocessDet(detResult, width, height, det.scale, det.padW, det.padH);
    if (boxes.length === 0) return [];

    // 膨胀 + 裁剪（对齐 nuphus expand_box）
    const expanded = boxes.map((b) => expandBox(b, width, height));
    const crops = expanded.map((b) => cropRgba(rgba, width, height, b));

    // Stage 2: 批量 rec（核心——N 框一次推理）
    const decoded = await recognizeBatch(this.recSession, this.charDict, crops);

    // 组装结果（原框坐标，非膨胀坐标——对齐 nuphus：x/y/w/h 用原框）
    const results: OcrBlock[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const r = decoded[i];
      if (!r || !r.text) continue;
      const b = boxes[i];
      results.push({
        text: r.text,
        x: Math.round(b.x1),
        y: Math.round(b.y1),
        w: Math.round(b.x2 - b.x1),
        h: Math.round(b.y2 - b.y1),
        conf: r.conf, // S10：CTC 解码 top-1 概率均值
      });
    }
    results.sort((a, b) => a.y - b.y || a.x - b.x);
    return results;
  }
}

/** 裁剪 RGBA 图像区域 → RGB（rec 输入） */
function cropRgba(rgba: Uint8Array, imgW: number, imgH: number, box: DetBox): { rgb: Uint8Array; width: number; height: number } {
  const x1 = Math.max(Math.floor(box.x1), 0);
  const y1 = Math.max(Math.floor(box.y1), 0);
  const x2 = Math.min(Math.ceil(box.x2), imgW);
  const y2 = Math.min(Math.ceil(box.y2), imgH);
  const w = Math.max(x2 - x1, 1);
  const h = Math.max(y2 - y1, 1);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const src = ((y1 + y) * imgW + (x1 + x)) * 4;
      const dst = (y * w + x) * 3;
      rgb[dst] = rgba[src];
      rgb[dst + 1] = rgba[src + 1];
      rgb[dst + 2] = rgba[src + 2];
    }
  }
  return { rgb, width: w, height: h };
}
