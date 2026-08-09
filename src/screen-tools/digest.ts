// =============================================================================
// src/screen-tools/digest.ts — 感知消化 + 指纹跟踪
// 移植自参考源 openhand_service/tools/digest.ts（参考源 = MYPI_REF），
//   保留逻辑（冻结参考复制）。
// 职责：nuphus desktop_perceive 原始返回 → 消化摘要（上下文友好），并维护感知指纹
//   提供两个确定性信号：
//   - content_changed：相对上次感知内容是否变化（动作生效确认的关键信号）
//   - no_progress：连续 3 次感知指纹完全相同 → 放弃信号（程序强制，不依赖 LLM 自觉）
// 依赖注入：call 函数（ScreenMcpBridge.call 的签名），便于测试 mock——本文件不直接 import ScreenMcpBridge。
// =============================================================================

import type { PerceiveResult, ToolCall } from "./types.ts";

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

export interface ProgressSignal {
  no_progress: boolean;
  consecutive_same: number;
  content_changed: boolean;
}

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
// 感知消化
// ---------------------------------------------------------------------------

/** 从 nuphus desktop_perceive 原始返回提取结构化元素/文本/报错命中 */
export function extractPerceive(p: Record<string, unknown>): {
  elements: Array<{ text: string; x: number; y: number; w: number; h: number; kind: string }>;
  ocr: number;
  texts: string[];
  errHits: string[];
} {
  const elements = ((p.elements as Array<Record<string, unknown>> | undefined) ?? []).map((e) => ({
    text: String(e.text ?? ""),
    x: Number((e.rect as Record<string, unknown> | undefined)?.x ?? 0),
    y: Number((e.rect as Record<string, unknown> | undefined)?.y ?? 0),
    w: Number((e.rect as Record<string, unknown> | undefined)?.w ?? 0),
    h: Number((e.rect as Record<string, unknown> | undefined)?.h ?? 0),
    kind: String(e.kind ?? ""),
  }));
  const texts = elements.map((e) => e.text).filter(Boolean);
  const errHits = texts.filter((t) => /Parse error|Expecting|error on line|Lexical|unexpected/i.test(t));
  return { elements, ocr: Number(p.ocr_count ?? 0), texts, errHits };
}

export interface DigestOptions {
  /** 截图临时目录（S11 起废弃：截图/双通道在 screen-mcp 引擎层完成，消费层不再落盘） */
  tempDir?: string;
  /** 测试注入：自定义截图路径生成（S11 废弃） */
  shotPathFor?: (kind: "region" | "window", id: string) => string;
}

/**
 * 消化版感知（S11 一体化）：直接调 screen-mcp 的 screen_perceive / screen_perceive_region。
 * screen-mcp 引擎层已完成截图 + v6 双通道 + 择优 + 自动放大 + digest（确定性信号
 *   no_progress/content_changed/errHits/low_conf）——消费层不再"截图落盘→perceive→
 *   双通道合并→trackProgress"（原 nuphus 分步 API，S11 消除重复）。
 * 模式：targetHwnd → 窗口级感知；region → 区域聚焦感知；都不传 → 全屏感知。
 * 返回透传 screen-mcp 的 PerceiveResult（字段对齐消费层 types.ts）。
 */
export async function digestPerceive(
  call: ToolCall,
  targetHwnd?: number,
  region?: { x: number; y: number; width: number; height: number },
  _options: DigestOptions = {},
  roi?: string,
): Promise<PerceiveResult> {
  let p: Record<string, unknown>;
  if (region !== undefined) {
    p = (await call("screen_perceive_region", {
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
    })) as Record<string, unknown>;
  } else if (targetHwnd !== undefined) {
    p = (await call("screen_perceive", { target_hwnd: targetHwnd, ...(roi !== undefined ? { roi } : {}) })) as Record<string, unknown>;
  } else {
    p = (await call("screen_perceive", { ...(roi !== undefined ? { roi } : {}) })) as Record<string, unknown>;
  }
  return p as unknown as PerceiveResult;
}
