/**
 * built-in-cli/trace/src/index.ts — 命令分发
 *
 * 命令：
 * - ls               列 trace（按目录分组：conversations/agent_core/events）
 * - show <traceId>   重建 span 树（文本 / --json 嵌套树；events/ 文件输出原始事件流视图）
 * - html <traceId>   生成自包含 HTML 决策链路视图（仅 span 树 trace）
 * - review <traceId> 复盘聚合重要信息指标（workflow 迭代闭环证据；--json 输出 ReviewResult）
 * - help --json      命令清单 + 参数 schema（CLI Harness 标准）
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildTree,
  listTraces,
  readEvents,
  readTrace,
  renderEventLines,
  renderTree,
  resolveTrace,
  traceDir,
} from "./reader.ts";
import { renderHtml } from "./html.ts";
import { analyzeTrace, analyzeThoughtFingerprint, categorizeTools, eventToolName, formatReview, type ReviewResult } from "./review.ts";
import type { CliResponse, TraceGroup, TraceSummary } from "./types.ts";

const HELP: { name: string; description: string; commands: Record<string, { description: string; params?: Record<string, string> }> } = {
  name: "mytiny-trace",
  description: "mytiny trace 消费 CLI — 读取 .mypi/traces/ 的 span 数据",
  commands: {
    ls: {
      description: "列出所有 trace（按目录分组：conversations/ 壳会话、agent_core/ 引擎实例、events/ 原始事件）",
      params: { "--json": "JSON 输出" },
    },
    show: {
      description: "重建指定 trace 的 span 树（--json 输出嵌套树供 Agent 读取；events/ 原始事件文件输出逐行原始事件流）",
      params: { "<traceId>": "traceId 或前缀", "--json": "JSON 输出（嵌套 span 树 / 原始事件数组）" },
    },
    html: {
      description: "生成自包含 HTML 决策链路视图（人读，仅 span 树 trace）",
      params: { "<traceId>": "traceId 或前缀", "--out <path>": "输出文件路径（默认 .mypi/traces/traces-<traceId>.html）" },
    },
    review: {
      description: "复盘聚合重要信息指标（workflow 迭代闭环证据：耗时/步数/最慢/失败工具/感知质量/工具计数）",
      params: { "<traceId>": "traceId 或前缀", "--json": "JSON 输出（ReviewResult 字段齐全）" },
    },
    help: {
      description: "命令清单",
      params: { "--json": "JSON 输出" },
    },
  },
};

/** 文本模式的分组展示标签（trace 对象类型：壳会话 / 引擎实例 / 原始事件） */
const GROUP_LABELS: Array<{ group: TraceGroup; label: string }> = [
  { group: "conversations", label: "壳会话 (conversations/)" },
  { group: "agent_core", label: "引擎实例 (agent_core/)" },
  { group: "events", label: "原始事件 (events/)" },
];

export function helpJson(): CliResponse {
  return {
    status: "ok",
    data: {
      version: "1.0.0",
      cli: "mytiny-trace",
      description: HELP.description,
      base_dir: process.cwd(),
      commands: Object.entries(HELP.commands).map(([name, c]) => ({
        name,
        description: c.description,
        params: c.params
          ? Object.entries(c.params).map(([k, v]) => ({ name: k, description: v }))
          : undefined,
      })),
    },
  };
}

export async function main(args: string[]): Promise<void> {
  const [cmd, ...rest] = args;
  const json = args.includes("--json");
  const appRoot = process.cwd();

  const out = (r: CliResponse): void => {
    if (json) {
      console.log(JSON.stringify(r, null, 2));
    } else if (r.status === "ok") {
      // 文本模式：数据本身可打印则打印
      const data = r.data as unknown;
      if (typeof data === "string") console.log(data);
      else if (Array.isArray(data)) console.log(formatArray(data));
      else if (data && typeof data === "object") console.log(formatObject(data as Record<string, unknown>));
    } else {
      console.error(`[error] ${r.code}: ${r.message}`);
    }
  };

  switch (cmd) {
    case "ls":
      out(lsCommand(appRoot, json));
      break;
    case "show":
      out(showCommand(appRoot, rest));
      break;
    case "html":
      out(htmlCommand(appRoot, rest));
      break;
    case "review":
      out(reviewCommand(appRoot, rest));
      break;
    case "help":
    case undefined:
    default:
      console.log(JSON.stringify(helpJson(), null, 2));
      break;
  }
}

/** 摘要格式化（json 模式直接输出；文本模式按目录分组后逐条渲染） */
function summaryJson(t: TraceSummary): Record<string, unknown> {
  return {
    traceId: t.traceId,
    sessionId: t.sessionId,
    spanCount: t.spanCount,
    startedAt: new Date(t.startedAt).toISOString(),
    durationMs: t.durationMs,
  };
}

export function lsCommand(appRoot: string, json: boolean): CliResponse {
  const summaries = listTraces(appRoot);
  if (summaries.length === 0) {
    return { status: "ok", data: "没有本地 trace（.mypi/traces/ 为空）。运行 mypi 产生工具调用后重试。" };
  }
  // 按 trace 对象类型分组（目录分层）：壳会话 / 引擎实例 / 原始事件
  const grouped: Record<TraceGroup, unknown[]> = {
    conversations: summaries.filter((t) => t.group === "conversations").map(summaryJson),
    agent_core: summaries.filter((t) => t.group === "agent_core").map(summaryJson),
    events: summaries.filter((t) => t.group === "events").map(summaryJson),
  };
  if (json) {
    return { status: "ok", data: grouped };
  }
  // 文本模式：按目录分组展示（events/ 文件行数语义 = 事件数）
  const text: Record<string, string[]> = {};
  for (const { group, label } of GROUP_LABELS) {
    const items = (grouped[group] as Array<Record<string, unknown>>).map((it) => {
      const countLabel = group === "events" ? `${String(it.spanCount)} 事件` : `${String(it.spanCount)} span`;
      return `${String(it.traceId)}  ${countLabel}  开始=${String(it.startedAt)}  耗时=${String(it.durationMs)}ms`;
    });
    if (items.length) text[label] = items;
  }
  return { status: "ok", data: text };
}

export function showCommand(appRoot: string, rest: string[]): CliResponse {
  const reference = rest.find((a) => !a.startsWith("--"));
  const json = rest.includes("--json");
  if (!reference) {
    return { status: "error", code: "ERR_TRACE_MISSING_ID", message: "缺少 traceId。用法: mytiny-trace show <traceId>" };
  }
  const summaries = listTraces(appRoot);
  const resolved = resolveTrace(summaries, reference);
  if (resolved.error) {
    return { status: "error", code: "ERR_TRACE_NOT_FOUND", message: resolved.error };
  }
  const trace = resolved.trace as TraceSummary;
  // 原始事件文件（events/）不参与 span 树重建——输出原始事件流视图（逐行原样）
  if (trace.group === "events") {
    const events = readEvents(appRoot, trace.traceId);
    return {
      status: "ok",
      data: json
        ? {
            traceId: trace.traceId,
            sessionId: trace.sessionId,
            eventCount: events.length,
            events: events.map((e) => e.parsed).filter((p) => p !== null),
          }
        : renderEventLines(events),
    };
  }
  const spans = readTrace(appRoot, trace.traceId, trace.group);
  const tree = buildTree(spans);
  return {
    status: "ok",
    data: {
      traceId: trace.traceId,
      sessionId: trace.sessionId,
      spanCount: spans.length,
      // --json 输出嵌套 span 树（Agent 零解析成本，对齐 langsmith RunTree）；文本模式输出渲染行
      tree: json ? tree : renderTree(tree),
    },
  };
}

export function htmlCommand(appRoot: string, rest: string[]): CliResponse {
  const reference = rest.find((a) => !a.startsWith("--"));
  const outArg = rest.find((a) => a.startsWith("--out="))?.slice("--out=".length);
  if (!reference) {
    return { status: "error", code: "ERR_TRACE_MISSING_ID", message: "缺少 traceId。用法: mytiny-trace html <traceId>" };
  }
  const summaries = listTraces(appRoot);
  const resolved = resolveTrace(summaries, reference);
  if (resolved.error) {
    return { status: "error", code: "ERR_TRACE_NOT_FOUND", message: resolved.error };
  }
  const trace = resolved.trace as TraceSummary;
  // 原始事件文件不参与 span 树重建 → html（span 树视图）不支持
  if (trace.group === "events") {
    return {
      status: "error",
      code: "ERR_TRACE_NOT_FOUND",
      message: `"${trace.traceId}" 是原始事件流（events/），不参与 span 树重建。用 \`mytiny-trace show ${trace.traceId}\` 查看原始事件。`,
    };
  }
  const spans = readTrace(appRoot, trace.traceId, trace.group);
  const tree = buildTree(spans);
  const html = renderHtml(trace.traceId, trace, tree);
  // 决策 8（plan 30）：根目录不再混放文件——html 产物默认进 .mypi/traces/html/（旧格式 traces-<id>.html 在根目录已归档）
  const outPath = outArg ?? join(traceDir(appRoot), "html", `traces-${trace.traceId}.html`);
  try {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, html, "utf-8");
  } catch (err) {
    return {
      status: "error",
      code: "ERR_TRACE_WRITE_HTML",
      message: `HTML 写入失败: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return {
    status: "ok",
    data: { traceId: trace.traceId, htmlFile: outPath, bytes: Buffer.byteLength(html, "utf-8") },
  };
}

export function reviewCommand(appRoot: string, rest: string[]): CliResponse {
  const reference = rest.find((a) => !a.startsWith("--"));
  const json = rest.includes("--json");
  if (!reference) {
    return { status: "error", code: "ERR_TRACE_MISSING_ID", message: "缺少 traceId。用法: mytiny-trace review <traceId>" };
  }
  const summaries = listTraces(appRoot);
  const resolved = resolveTrace(summaries, reference);
  if (resolved.error) {
    return { status: "error", code: "ERR_TRACE_NOT_FOUND", message: resolved.error };
  }
  const trace = resolved.trace as TraceSummary;
  // 原始事件文件（events/）：方案 A——不走 span 树，读 events 做思考指纹 + 工具分类占比分析
  if (trace.group === "events") {
    const events = readEvents(appRoot, trace.traceId).map((e) => e.parsed).filter((p): p is unknown => p !== null);
    const result: ReviewResult = {
      ok: true,
      traceId: trace.traceId,
      totalMs: trace.durationMs,
      stepCount: events.filter((e) => eventToolName(e) !== null).length,
      avgStepMs: 0,
      slowestTools: [],
      failedTools: [],
      perceiveQuality: { perceiveCount: 0, avgOcrCount: 0, errHitsNonEmptyCount: 0 },
      toolCallCounts: {},
      thoughtFingerprint: analyzeThoughtFingerprint(events),
      toolCategoryCounts: categorizeTools(
        events.map(eventToolName).filter((n): n is string => n !== null),
      ),
    };
    return { status: "ok", data: json ? result : formatReview(result) };
  }
  const spans = readTrace(appRoot, trace.traceId, trace.group);
  const result: ReviewResult = analyzeTrace(spans);
  if (!result.ok) {
    return { status: "error", code: "ERR_TRACE_NOT_FOUND", message: result.error ?? "trace 为空（无 span）" };
  }
  // 工具分类占比（span 树也有 toolCallCounts——补分类；无思考文本——span 树无 reasoning_content）
  result.toolCategoryCounts = categorizeTools(Object.keys(result.toolCallCounts));
  // --json 输出 ReviewResult 给大脑（C1-C4 判定输入）；文本模式输出人类可读摘要
  return { status: "ok", data: json ? result : formatReview(result) };
}

function formatArray(data: unknown[]): string {
  return data.map((d) => (typeof d === "string" ? d : JSON.stringify(d))).join("\n");
}

function formatObject(data: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (Array.isArray(v)) parts.push(`${k}:`, ...(v as string[]).map((l) => `  ${l}`));
    else parts.push(`${k}: ${String(v)}`);
  }
  return parts.join("\n");
}
