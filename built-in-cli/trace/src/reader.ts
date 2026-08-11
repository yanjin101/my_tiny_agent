/**
 * built-in-cli/trace/src/reader.ts — 读取 .mypi/traces/ 的 span 数据
 *
 * 目录布局（分层）：`.mypi/traces/` 下三个子目录——
 *   conversations/   壳会话 span 树（conversation-<sessionId>.jsonl，run 根）
 *   agent_core/      引擎实例 span 树（agent_<agentId>.jsonl，round 根）
 *   events/          原始事件（<sessionId>.jsonl，一行一个原始事件，不参与 span 树重建）
 * 读取 = 一次 readFile + 逐行 parse（pi 范式；坏行跳过，容错崩溃半行）。
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Span, SpanTreeNode, TraceGroup, TraceSummary } from "./types.ts";

/** 三个子目录（trace 对象类型：壳会话 / 引擎实例 / 原始事件），遍历顺序固定 */
export const TRACE_GROUPS: Array<{ group: TraceGroup; dir: string }> = [
  { group: "conversations", dir: "conversations" },
  { group: "agent_core", dir: "agent_core" },
  { group: "events", dir: "events" },
];

/** 原始事件行（events/ 文件）：raw 逐行原样展示，parsed 供 --json 消费 */
export interface RawEventLine {
  /** 原始 JSON 行（逐行原样展示用） */
  raw: string;
  /** 解析后的对象（--json 给 Agent 读）；坏行 parsed 为 null */
  parsed: unknown | null;
}

/** 返回 traces 目录绝对路径 */
export function traceDir(appRoot: string): string {
  return join(appRoot, ".mypi", "traces");
}

/** 列出所有 trace 摘要，新→旧（递归三个子目录） */
export function listTraces(appRoot: string): TraceSummary[] {
  const root = traceDir(appRoot);
  if (!existsSync(root)) return [];

  const summaries: TraceSummary[] = [];
  for (const { group, dir } of TRACE_GROUPS) {
    const sub = join(root, dir);
    if (!existsSync(sub)) continue;
    for (const entry of readdirSync(sub)) {
      if (!entry.endsWith(".jsonl")) continue;
      const traceId = entry.slice(0, -".jsonl".length);
      if (group === "events") {
        // 原始事件文件：不参与 span 树重建，行数即事件数；起止时间无统一字段 → 文件 mtime 兜底
        const lines = readEvents(appRoot, traceId);
        if (lines.length === 0) continue;
        const mtime = statSync(join(sub, entry)).mtimeMs;
        summaries.push({
          traceId,
          sessionId: traceId,
          group,
          spanCount: lines.length,
          startedAt: mtime,
          endedAt: mtime,
          durationMs: 0,
        });
      } else {
        const spans = readTrace(appRoot, traceId, group);
        if (spans.length === 0) continue;
        summaries.push({
          traceId,
          sessionId: group === "conversations" ? traceId.slice("conversation-".length) : traceId.slice("agent_".length),
          group,
          spanCount: spans.length,
          startedAt: Math.min(...spans.map((s) => s.startedAt)),
          endedAt: Math.max(...spans.map((s) => s.endedAt ?? s.startedAt)),
          durationMs: Math.max(...spans.map((s) => s.endedAt ?? s.startedAt)) - Math.min(...spans.map((s) => s.startedAt)),
        });
      }
    }
  }
  return summaries.sort((a, b) => b.startedAt - a.startedAt);
}

/** 读取一个 trace 的全部 span（一次读整个 JSONL，逐行 parse，坏行跳过） */
export function readTrace(appRoot: string, traceId: string, group: TraceGroup): Span[] {
  const file = join(traceDir(appRoot), group, `${traceId}.jsonl`);
  if (!existsSync(file)) return [];
  const spans: Span[] = [];
  const lines = readFileSync(file, "utf-8").trim().split("\n").filter(Boolean);
  for (const line of lines) {
    try {
      spans.push(JSON.parse(line) as Span);
    } catch {
      // 坏行跳过（崩溃可能留下半行）
    }
  }
  return spans;
}

/** 读取原始事件文件（events/，每行一个 agent-server WS 原始事件，不加工） */
export function readEvents(appRoot: string, traceId: string): RawEventLine[] {
  const file = join(traceDir(appRoot), "events", `${traceId}.jsonl`);
  if (!existsSync(file)) return [];
  const events: RawEventLine[] = [];
  const lines = readFileSync(file, "utf-8").trim().split("\n").filter(Boolean);
  for (const line of lines) {
    try {
      events.push({ raw: line, parsed: JSON.parse(line) });
    } catch {
      // 坏行：raw 原样保留展示，parsed 为 null（--json 消费时过滤）
      events.push({ raw: line, parsed: null });
    }
  }
  return events;
}

/** 渲染原始事件流为文本（show events/ 非 json 模式）——逐行原样展示 */
export function renderEventLines(events: RawEventLine[]): string[] {
  return events.map((e) => e.raw);
}

/** 重建 span 树（根 = 无 parentSpanId；孤儿挂到根下） */
export function buildTree(spans: Span[]): SpanTreeNode[] {
  const byId = new Map<string, Span>();
  for (const s of spans) byId.set(s.spanId, s);

  const nodes = new Map<string, SpanTreeNode>();
  for (const s of spans) nodes.set(s.spanId, { span: s, children: [] });

  const roots: SpanTreeNode[] = [];
  for (const s of spans) {
    const node = nodes.get(s.spanId)!;
    const parent = s.parentSpanId ? nodes.get(s.parentSpanId) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

/** 解析 trace 引用：精确 traceId → 前缀匹配 → 歧义报错（参考 eve trace.ts） */
export function resolveTrace(
  summaries: TraceSummary[],
  reference: string,
): { trace: TraceSummary; error?: never } | { trace?: never; error: string } {
  const exact = summaries.find((t) => t.traceId === reference);
  if (exact) return { trace: exact };

  const matches = summaries.filter((t) => t.traceId.startsWith(reference));
  if (matches.length === 1) return { trace: matches[0] };
  if (matches.length === 0) {
    return { error: `未找到匹配 "${reference}" 的 trace。运行 \`mypi-trace ls\` 查看全部。` };
  }
  return { error: `引用 "${reference}" 有歧义，匹配 ${matches.length} 个：${matches.map((t) => t.traceId).join(", ")}` };
}

/** 渲染 span 树为文本（show 非 json 模式）——决策链路视图：结构 + 工具名 + 结果 + 状态 */
export function renderTree(nodes: SpanTreeNode[], depth = 0): string[] {
  const lines: string[] = [];
  for (const node of nodes) {
    const s = node.span;
    const indent = "  ".repeat(depth);
    const dur = s.duration !== undefined ? `${s.duration}ms` : "-";
    const status = s.status === "error" ? " ❌" : s.status === "pending" ? " ⏳" : "";
    // 决策细节：工具名 + 结果预览 + 错误标记
    let detail = "";
    if (s.kind === "tool") {
      const name = s.attrs.toolName ?? "";
      const isErr = s.attrs.isError === true;
      const preview = typeof s.attrs.resultPreview === "string" ? s.attrs.resultPreview : "";
      detail = ` ${name}${isErr ? " [ERROR]" : ""}${preview ? ` → ${preview.slice(0, 60)}` : ""}`;
    } else if (s.kind === "round") {
      // 一轮循环（迭代级，trace hook 根）：toolCount/tokens 汇总
      const toolCount = s.attrs.toolCount;
      const tokens = s.attrs.tokens;
      const extra = [];
      if (typeof toolCount === "number") extra.push(`${toolCount} 工具`);
      if (typeof tokens === "number") extra.push(`${tokens} tokens`);
      if (extra.length) detail = ` (${extra.join(", ")})`;
    } else if (s.kind === "run") {
      // 壳会话一次 run()（交互级，TraceRecorder 根）：workflowRef/stage/工具数/升级数
      const extra = [];
      if (typeof s.attrs.workflowRef === "string") extra.push(`workflow=${s.attrs.workflowRef}`);
      if (typeof s.attrs.stage === "string") extra.push(`stage=${s.attrs.stage}`);
      if (typeof s.attrs.toolCount === "number") extra.push(`${s.attrs.toolCount} 工具`);
      const ups = s.attrs.upgrades;
      if (Array.isArray(ups) && ups.length > 0) extra.push(`${ups.length} 升级`);
      detail = ` [小脑]${extra.length ? ` (${extra.join(", ")})` : ""}`;
    }
    lines.push(
      `${indent}${s.spanId} ${s.name}${detail} ${dur}${status}`,
    );
    lines.push(...renderTree(node.children, depth + 1));
  }
  return lines;
}
