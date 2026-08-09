/**
 * built-in-cli/trace/src/index.ts — 命令分发
 *
 * 命令：
 * - ls               列 trace（新→旧）
 * - show <traceId>   重建 span 树（文本 / --json 嵌套树）
 * - html <traceId>   生成自包含 HTML 决策链路视图
 * - help --json      命令清单 + 参数 schema（CLI Harness 标准）
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildTree,
  listTraces,
  readTrace,
  renderTree,
  resolveTrace,
  traceDir,
} from "./reader.ts";
import { renderHtml } from "./html.ts";
import type { CliResponse, TraceSummary } from "./types.ts";

const HELP: { name: string; description: string; commands: Record<string, { description: string; params?: Record<string, string> }> } = {
  name: "mytiny-trace",
  description: "mytiny trace 消费 CLI — 读取 .mypi/traces/ 的 span 数据",
  commands: {
    ls: {
      description: "列出所有 trace（新→旧）",
      params: { "--json": "JSON 输出" },
    },
    show: {
      description: "重建指定 trace 的 span 树（--json 输出嵌套树供 Agent 读取）",
      params: { "<traceId>": "traceId 或前缀", "--json": "JSON 输出（嵌套 span 树）" },
    },
    html: {
      description: "生成自包含 HTML 决策链路视图（人读）",
      params: { "<traceId>": "traceId 或前缀", "--out <path>": "输出文件路径（默认 .mypi/traces/traces-<traceId>.html）" },
    },
    help: {
      description: "命令清单",
      params: { "--json": "JSON 输出" },
    },
  },
};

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
      else if (data && typeof data === "object") console.log(formatObject(data));
    } else {
      console.error(`[error] ${r.code}: ${r.message}`);
    }
  };

  switch (cmd) {
    case "ls":
      out(lsCommand(appRoot));
      break;
    case "show":
      out(showCommand(appRoot, rest));
      break;
    case "html":
      out(htmlCommand(appRoot, rest));
      break;
    case "help":
    case undefined:
    default:
      console.log(JSON.stringify(helpJson(), null, 2));
      break;
  }
}

function lsCommand(appRoot: string): CliResponse {
  const summaries = listTraces(appRoot);
  if (summaries.length === 0) {
    return { status: "ok", data: "没有本地 trace（.mypi/traces/ 为空）。运行 mypi 产生工具调用后重试。" };
  }
  const data = summaries.map((t) => ({
    traceId: t.traceId,
    sessionId: t.sessionId,
    spanCount: t.spanCount,
    startedAt: new Date(t.startedAt).toISOString(),
    durationMs: t.durationMs,
  }));
  return { status: "ok", data };
}

function showCommand(appRoot: string, rest: string[]): CliResponse {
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
  const spans = readTrace(appRoot, trace.traceId);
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

function htmlCommand(appRoot: string, rest: string[]): CliResponse {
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
  const spans = readTrace(appRoot, trace.traceId);
  const tree = buildTree(spans);
  const html = renderHtml(trace.traceId, trace, tree);
  const outPath = outArg ?? join(traceDir(appRoot), `traces-${trace.traceId}.html`);
  try {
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
