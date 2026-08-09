// =============================================================================
// src/screen-mcp/src/digest.ts — 感知消化 + 指纹跟踪（确定性信号）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/digest.ts（参考源 = MYPI_REF）：
//   原注释：移植自 openhand_service/tools/digest.ts（extractPerceive/trackProgress 逻辑）：
//   content_changed（动作生效确认）/ no_progress（连续 3 次相同 = 放弃信号，程序强制）。
// =============================================================================

import type { PerceiveResult, ProgressSignal, UiElement } from "./types.ts";

// ---------------------------------------------------------------------------
// 指纹跟踪（闭环状态机核心）
// ---------------------------------------------------------------------------

const progressState = new Map<string, { fp: string; same: number }>();
/** Map 上限（防止 region 坐标漂移导致无限增长） */
const PROGRESS_STATE_MAX = 64;
const PROGRESS_KEY_RE = /^region:(-?\d+),(-?\d+),(\d+)x(\d+)$/;

/** region key 归一化：坐标取整到 50px 网格，避免每次坐标微调都新增 key */
export function normalizeProgressKey(key: string): string {
  const m = key.match(PROGRESS_KEY_RE);
  if (!m) return key;
  const [, x, y, w, h] = m;
  const gx = Math.round(Number(x) / 50) * 50;
  const gy = Math.round(Number(y) / 50) * 50;
  return `region:${gx},${gy},${w}x${h}`;
}

/** 指纹跟踪：内容变化 → 重置；相同 → 计数；连续 3 次相同 = no_progress */
export function trackProgress(key: string, texts: string[]): ProgressSignal {
  const normKey = normalizeProgressKey(key);
  const fp = texts.join("|").slice(0, 600);
  const cur = progressState.get(normKey) ?? { fp: "", same: 0 };
  const content_changed = fp !== cur.fp;
  if (content_changed) {
    cur.fp = fp;
    cur.same = 0;
  } else {
    cur.same++;
  }
  progressState.set(normKey, cur);
  // 上限控制：超过则删除最旧一条（Map 插入序）
  if (progressState.size > PROGRESS_STATE_MAX) {
    const oldest = progressState.keys().next().value;
    if (oldest !== undefined) progressState.delete(oldest);
  }
  return { no_progress: cur.same >= 3, consecutive_same: cur.same, content_changed };
}

/** 测试辅助：重置指纹状态（隔离测试） */
export function resetProgress(): void {
  progressState.clear();
}

// ---------------------------------------------------------------------------
// 报错命中（errHits：mermaid 渲染报错检测）
// ---------------------------------------------------------------------------

const ERR_PATTERN = /Parse error|Expecting|error on line|Lexical|unexpected/i;

/** 报错命中：文本中含 mermaid 报错关键词 */
export function extractErrHits(texts: string[]): string[] {
  return texts.filter((t) => ERR_PATTERN.test(t)).slice(0, 5);
}

// ---------------------------------------------------------------------------
// 低置信信号（S10：难例反馈——"哪里不可信"地图）
// ---------------------------------------------------------------------------

/** 低置信阈值（S10，design §4.5）：conf 低于此值 = 疑似误识别，进 low_conf + 触发自动放大 */
export const LOW_CONF_THRESHOLD = 0.6;

/** 低置信块收集（S10）：paddle 源且 conf < 阈值，上限 10 条 */
export function collectLowConf(elements: UiElement[]): Array<{ text: string; x: number; y: number; w: number; h: number; conf: number }> {
  return elements
    .filter((e) => e.source === "paddle" && e.conf !== undefined && e.conf < LOW_CONF_THRESHOLD)
    .slice(0, 10)
    .map((e) => ({ text: e.text, x: e.x, y: e.y, w: e.w, h: e.h, conf: e.conf! }));
}

// ---------------------------------------------------------------------------
// 消化摘要（元素表 → 上下文友好摘要 + 确定性信号）
// ---------------------------------------------------------------------------

export interface DigestInput {
  elements: UiElement[];
  focus: string; // "fullscreen" / "window:<hwnd>" / "region:x,y,WxH"
}

/** 消化版感知：只给元素数/关键文本/报错命中 + 前 N 个元素坐标（供点击定位），控制上下文 */
export function digestPerceive(input: DigestInput): PerceiveResult {
  const texts = input.elements.map((e) => e.text).filter(Boolean);
  const errHits = extractErrHits(texts);
  const prog = trackProgress(input.focus, texts);
  const lowConf = collectLowConf(input.elements);
  // 空白区域：元素极少（<3）且无 OCR 文本——渲染失败空白的确定性信号（如 mermaid 图未渲染出图形，区域空白且 errHits 必然空）
  const blankRegion = input.elements.length < 3 && texts.length === 0;
  return {
    ok: true,
    window_focus: input.focus,
    no_progress: prog.no_progress,
    consecutive_same: prog.consecutive_same,
    content_changed: prog.content_changed,
    elements_count: input.elements.length,
    ocr_count: input.elements.length,
    win_ocr_lines: input.elements.filter((e) => e.source === "win").length,
    blank_region: blankRegion,
    errHits,
    texts: texts.slice(0, 15),
    targets: input.elements.slice(0, 15).map((e) => ({ text: e.text, x: e.x, y: e.y, w: e.w, h: e.h })),
    ...(lowConf.length > 0 ? { low_conf: lowConf } : {}),
  };
}
