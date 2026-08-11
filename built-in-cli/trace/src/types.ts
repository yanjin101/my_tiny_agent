/**
 * built-in-cli/trace/src/types.ts — Span 类型定义
 *
 * 与 `.agents/skills/mypi-hooks/trace/handler.mjs` 的落盘 JSON 格式对齐
 * （消费端承载格式事实源）。
 * kind 语义（对齐术语表）：run = 壳会话一次 run()（交互级），
 * round = 一轮循环（迭代级），tool = 工具调用，llm/internal 预留。
 */

/** span 类别（结构角色） */
export type SpanKind = "run" | "round" | "llm" | "tool" | "internal";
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

/** trace 对象类型（存储目录，目录分层） */
export type TraceGroup = "conversations" | "agent_core" | "events";

/** trace 摘要（ls 输出行） */
export interface TraceSummary {
  traceId: string;
  /** sessionId：conversations/ 与 events/ 为会话 id；agent_core/ 为 agentId（agent 主键模式） */
  sessionId: string | null;
  /** trace 对象类型（来源目录）：壳会话 / 引擎实例 / 原始事件 */
  group: TraceGroup;
  /** span 数；events/ 文件为原始事件行数（不参与 span 树重建） */
  spanCount: number;
  /** 起止时间；events/ 文件无统一事件时间字段，用文件 mtime 兜底 */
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
