// =============================================================================
// src/ocr/types.ts — openhands-ocr 模块类型单一事实源
// OCR 感知引擎（双通道：TS Paddle + Python winrt）——移植自参考源
//   openhand_service/tools/win-ocr.py + mcp_service/mcp_tools/screen-mcp/src/vision/
//   （参考源 = MYPI_REF），独立引擎零依赖。
// =============================================================================

/** Paddle 识别块（det+rec 输出，无 source——合并后才有） */
export interface OcrBlock {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** rec 置信度（CTC 解码 top-1 softmax 概率均值，∈[0,1]） */
  conf?: number;
}

/** 合并后的 UI 元素（双通道合并输出，source 标记来源） */
export interface UiElement {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: string; // "text"（OCR 文本）；预留 "icon"（YOLO，本版本不启用）
  source: "win" | "paddle";
  /** 置信度：paddle 侧 = rec CTC top-1 均值；win 侧无信号 = 1（不参与置信比较） */
  conf?: number;
}

/** Windows OCR 行（win-ocr.py 输出） */
export interface WinOcrLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Windows OCR 结果（best-effort：ok:false + error，不抛） */
export interface WinOcrResult {
  ok: boolean;
  lines: WinOcrLine[];
  lang?: string;
  ms?: number;
  error?: string;
}

// 注：路径解析（模型目录/venv python）实现处自含（paddle.ts resolveModelsDir /
//   win-ocr.ts resolveVenvPy + resolveProjectRoot）——env 名 OCR_MODELS_DIR /
//   OCR_VENV_PY / OCR_PROJECT_ROOT，不在此重复定义（避免 import 时快照导致
//   实现处调用时读 env 的语义不一致，2026-08-09 审查修正）。
