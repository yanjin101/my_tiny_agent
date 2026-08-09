/**
 * built-in-cli/trace/src/types.ts — Span 类型定义
 *
 * 与 `.agents/skills/mypi-hooks/trace/handler.mjs` 的落盘 JSON 格式对齐
 * （消费端承载格式事实源）。kind 用 "run" 表示交互级 span（替代旧 turn）。
 */

/** span 类别 */
export type SpanKind = "run" | "llm" | "tool" | "subagent" | "internal";
/** span 状态 */
export type SpanStatus = "ok" | "error" | "pending";

/** 单个 span（trace hook 落盘 JSON 的结构） */
export interface Span {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: SpanKind;
  startedAt: number;
  endedAt?: number;
  duration?: number;
  status: SpanStatus;
  errorMessage?: string;
  attrs: Record<string, unknown>;
}

/** trace 摘要（ls 输出行） */
export interface TraceSummary {
  traceId: string;
  /** traceId 非 anonymous 时即 sessionId（trace hook 用 ctx.sessionId 作 traceId） */
  sessionId: string | null;
  spanCount: number;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

/** span 树节点（show 重建） */
export interface SpanTreeNode {
  span: Span;
  children: SpanTreeNode[];
}

/** CLI 响应契约（CLI Harness 标准） */
export type CliResponse<T = unknown> =
  | { status: "ok"; data: T }
  | { status: "error"; code: string; message: string };
