/**
 * built-in-cli/trace/src/review.ts — review 复盘聚合（plan 31）
 *
 * analyzeTrace(spans)：纯函数聚合 trace 的重要信息指标（workflow 迭代闭环的"证据"，
 * design §8.6 策略迭代闭环）——只做指标记录，不做 C1/C4 程序预判、不做跨轮对比
 * （混合驱动边界：聚合 = 确定性工程；判定 = Agent 动态决策）。
 *
 * 移植自参考源 openhand_service/review.ts（参考源 = MYPI_REF），适配：
 *   - 输入改为 span 数组（纯函数，不读文件）
 *   - 根 span 找法 kind === "run"（plan 30 命名对齐；原 review.ts 按 "subagent"）
 *   - traceId 取自 spans[0].traceId（纯函数无文件路径入参）
 *   - failedTools.statuses 仅收 error span 的 status（顶层 span.status + attrs.status 合并去重）；
 *     参考源无条件收所有 span 的 attrs.status（与 failed 计数解耦）——语义收窄为"错误工具的状态集合"，
 *     避免 ok span 的状态混入（测试已固化 ["error","failed"]：顶层状态 + 业务状态合并）
 */

import type { Span } from "./types.ts";

/** 复盘聚合结果（大脑 C1-C4 判定的输入，workflow 迭代闭环证据） */
export interface ReviewResult {
  /** 本次分析是否成功（空 span 输入 → false + error） */
  ok: boolean;
  error?: string;
  traceId: string;
  /** workflow 版本（run 根 span attrs.workflowVersion，旧 trace 无此字段则 undefined） */
  workflowVersion?: string;
  /** 总耗时 ms（run 根 span duration；无根 = 首末 span 时间差） */
  totalMs: number;
  /** 工具步数（tool span 数） */
  stepCount: number;
  /** 每步平均耗时 ms（totalMs / stepCount，无工具步则为 0） */
  avgStepMs: number;
  /** 最慢工具 top5（按平均耗时降序） */
  slowestTools: Array<{ tool: string; count: number; avgMs: number; totalMs: number }>;
  /** 失败工具（status=error 的聚合，count + 状态集合） */
  failedTools: Array<{ tool: string; count: number; statuses: string[] }>;
  /** 感知质量（screen_perceive* 的 attrs 指标） */
  perceiveQuality: {
    perceiveCount: number;
    /** 平均 ocr_count（越大 = OCR 识别条目越多，未必准） */
    avgOcrCount: number;
    /** errHits 非空次数（报错命中的感知调用数） */
    errHitsNonEmptyCount: number;
  };
  /** 按工具名分组的调用次数 */
  toolCallCounts: Record<string, number>;
}

/** 失败兜底结果（对齐参考实现 analyzeTrace 的"trace 为空"语义） */
function emptyResult(traceId: string, error: string): ReviewResult {
  return {
    ok: false,
    error,
    traceId,
    totalMs: 0,
    stepCount: 0,
    avgStepMs: 0,
    slowestTools: [],
    failedTools: [],
    perceiveQuality: { perceiveCount: 0, avgOcrCount: 0, errHitsNonEmptyCount: 0 },
    toolCallCounts: {},
  };
}

/** 工具名（attrs.toolName 优先，缺省回退 span name） */
function toolNameOf(s: Span): string {
  return typeof s.attrs.toolName === "string" ? s.attrs.toolName : s.name;
}

/** 复盘分析：span 数组 → 聚合指标（纯函数，design §8.6） */
export function analyzeTrace(spans: Span[]): ReviewResult {
  if (spans.length === 0) {
    return emptyResult("", "trace 为空（无 span）");
  }

  // run 根 span（workflowVersion 来源，plan 30 命名对齐；原 review.ts 按 "subagent"）
  const root = spans.find((s) => s.kind === "run");
  const workflowVersion = typeof root?.attrs.workflowVersion === "string" ? root.attrs.workflowVersion : undefined;

  // 工具 span 聚合（按工具名：计数/总耗时/失败数/状态集合）
  const tools = spans.filter((s) => s.kind === "tool");
  const byTool = new Map<string, { count: number; totalMs: number; failed: number; statuses: Set<string> }>();
  for (const t of tools) {
    const name = toolNameOf(t);
    const rec = byTool.get(name) ?? { count: 0, totalMs: 0, failed: 0, statuses: new Set<string>() };
    rec.count += 1;
    rec.totalMs += t.duration ?? 0;
    if (t.status === "error") {
      rec.failed += 1;
      rec.statuses.add(t.status);
      if (typeof t.attrs.status === "string") rec.statuses.add(t.attrs.status);
    }
    byTool.set(name, rec);
  }

  // 最慢工具 top5（平均耗时降序）
  const slowestTools = [...byTool.entries()]
    .map(([tool, r]) => ({ tool, count: r.count, avgMs: r.count > 0 ? r.totalMs / r.count : 0, totalMs: r.totalMs }))
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, 5);

  // 失败工具（status=error）
  const failedTools = [...byTool.entries()]
    .filter(([, r]) => r.failed > 0)
    .map(([tool, r]) => ({ tool, count: r.failed, statuses: [...r.statuses] }));

  // 感知质量（screen_perceive* 的 ocr_count / errHits attrs，e2e 场景，无则 0）
  const perceiveTools = tools.filter((t) => toolNameOf(t).startsWith("screen_perceive"));
  const ocrCounts = perceiveTools
    .map((t) => (typeof t.attrs.ocr_count === "number" ? t.attrs.ocr_count : undefined))
    .filter((x): x is number => x !== undefined);
  const errHitsNonEmpty = perceiveTools.filter((t) => {
    const h = t.attrs.errHits;
    return Array.isArray(h) && h.length > 0;
  }).length;

  const stepCount = tools.length;
  const totalMs =
    root?.duration ??
    (spans.length > 0 ? Math.max(...spans.map((s) => s.endedAt ?? s.startedAt)) - Math.min(...spans.map((s) => s.startedAt)) : 0);

  return {
    ok: true,
    traceId: spans[0]?.traceId ?? "",
    ...(workflowVersion !== undefined ? { workflowVersion } : {}),
    totalMs,
    stepCount,
    avgStepMs: stepCount > 0 ? totalMs / stepCount : 0,
    slowestTools,
    failedTools,
    perceiveQuality: {
      perceiveCount: perceiveTools.length,
      avgOcrCount: ocrCounts.length > 0 ? ocrCounts.reduce((a, b) => a + b, 0) / ocrCounts.length : 0,
      errHitsNonEmptyCount: errHitsNonEmpty,
    },
    toolCallCounts: Object.fromEntries(
      [...byTool.entries()]
        .map(([k, v]): [string, number] => [k, v.count])
        .sort((a, b) => b[1] - a[1]),
    ),
  };
}

/** 人类可读复盘摘要（大脑报告给用户的"优化了什么"素材） */
export function formatReview(r: ReviewResult): string {
  if (!r.ok) return `复盘失败: ${r.error ?? "未知"}`;
  const lines: string[] = [];
  lines.push(
    `trace ${r.traceId}${r.workflowVersion !== undefined ? `（workflow ${r.workflowVersion}）` : ""}: ${r.stepCount} 步 / ${(r.totalMs / 1000).toFixed(1)}s / 平均 ${(r.avgStepMs / 1000).toFixed(1)}s/步`,
  );
  if (r.slowestTools.length > 0) {
    lines.push("最慢工具:");
    for (const t of r.slowestTools) lines.push(`  ${t.tool}: ${t.count}次 平均${(t.avgMs / 1000).toFixed(1)}s`);
  }
  if (r.failedTools.length > 0) {
    lines.push("失败工具:");
    for (const t of r.failedTools) lines.push(`  ${t.tool}: ${t.count}次失败 ${t.statuses.join("/")}`);
  }
  const p = r.perceiveQuality;
  lines.push(`感知质量: ${p.perceiveCount} 次感知 / 平均 OCR 条目 ${p.avgOcrCount.toFixed(1)} / errHits 非空 ${p.errHitsNonEmptyCount} 次`);
  return lines.join("\n");
}
