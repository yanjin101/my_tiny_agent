// =============================================================================
// 测试：trace 消费 CLI（built-in-cli/trace）——目录分层 + 分组 + 原始事件流适配
// 覆盖（plan 30 验收标准）：
//   1 listTraces：递归三个子目录（conversations/agent_core/events），group 正确，排序新→旧
//   2 resolveTrace：前缀定位（conversation- → conversations/、agent_ → agent_core/、纯 uuid → events/）
//   3 readTrace/readEvents：span 树读取 + 原始事件逐行原样（raw 保留）
//   4 buildTree：run 根（壳会话）/ round 根（引擎迭代）+ tool 子 span
//   5 renderTree：run 渲染「小脑」workflow/stage、round 渲染 toolCount/tokens
//   6 lsCommand：文本 + --json 均按目录分组（三类 trace）
//   7 showCommand：conversation-*/agent_* 重建 span 树；events/ 输出原始事件流视图（文本 + json）
//   8 htmlCommand：span 树 trace 生成 HTML；events/ 拒绝（不参与 span 树重建）
//   9 renderHtml：run 根「小脑」徽标 + round 根「引擎」徽标
//   10 analyzeTrace / reviewCommand：复盘聚合（纯函数 + 命令路径，plan 31）
//   11 help --json：命令表契约（含 review）
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { htmlCommand, lsCommand, reviewCommand, showCommand } from "./src/index.ts";
import { renderHtml } from "./src/html.ts";
import { analyzeTrace, analyzeThoughtFingerprint, categorizeTools, classifyFirstStyle, eventToolName, type ReviewResult } from "./src/review.ts";
import {
  buildTree,
  listTraces,
  readEvents,
  readTrace,
  renderEventLines,
  renderTree,
  resolveTrace,
} from "./src/reader.ts";
import type { Span, SpanTreeNode, TraceSummary } from "./src/types.ts";

/** 构造临时 traces 目录（三子目录 + 三类数据文件），返回 appRoot 与清理函数 */
function setupTraceDir(): { appRoot: string; cleanup: () => void } {
  const appRoot = mkdtempSync(join(tmpdir(), "trace-cli-"));
  const traces = join(appRoot, ".mypi", "traces");
  const conversations = join(traces, "conversations");
  const agentCore = join(traces, "agent_core");
  const events = join(traces, "events");
  mkdirSync(conversations, { recursive: true });
  mkdirSync(agentCore, { recursive: true });
  mkdirSync(events, { recursive: true });

  // 壳会话 span 树（run 根 + tool 子，记录端 B 格式）
  writeFileSync(
    join(conversations, "conversation-sess-1.jsonl"),
    [
      JSON.stringify({
        traceId: "conversation-sess-1", spanId: "0001", parentSpanId: null, name: "run", kind: "run",
        startedAt: 1000, endedAt: 2000, duration: 1000, status: "ok",
        attrs: { workflowRef: "computer-use-v2", stage: "E", toolCount: 1, subagentType: "kimi-acp" },
      }),
      JSON.stringify({
        traceId: "conversation-sess-1", spanId: "0002", parentSpanId: "0001", name: "tool.exec", kind: "tool",
        startedAt: 1100, endedAt: 1200, duration: 100, status: "ok",
        attrs: { toolName: "screen-capture", resultPreview: "captured", isError: false },
      }),
    ].join("\n"),
    "utf-8",
  );

  // 引擎实例 span 树（round 根 + tool 子，记录端 A 格式）
  writeFileSync(
    join(agentCore, "agent_eng-1.jsonl"),
    [
      JSON.stringify({
        traceId: "agent_eng-1", spanId: "0001", parentSpanId: null, name: "round", kind: "round",
        startedAt: 3000, endedAt: 4000, duration: 1000, status: "ok",
        attrs: { toolCount: 1, tokens: 500 },
      }),
      JSON.stringify({
        traceId: "agent_eng-1", spanId: "0002", parentSpanId: "0001", name: "tool.read", kind: "tool",
        startedAt: 3100, endedAt: 3200, duration: 100, status: "ok",
        attrs: { toolName: "read", resultPreview: "ok", isError: false },
      }),
    ].join("\n"),
    "utf-8",
  );

  // 原始事件流（记录端 C：一行一个 agent-server WS 原始事件，不参与 span 树重建）
  const eventFile = join(events, "9de97a06-0000-0000-0000-000000000001.jsonl");
  writeFileSync(
    eventFile,
    [
      JSON.stringify({ type: "agent.state", session_id: "9de97a06-0000-0000-0000-000000000001", execution_status: "RUNNING", timestamp: 5000 }),
      JSON.stringify({ type: "agent.tool_call", session_id: "9de97a06-0000-0000-0000-000000000001", tool_call_id: "c1", tool_name: "bash", timestamp: 5100 }),
      JSON.stringify({ type: "agent.output", session_id: "9de97a06-0000-0000-0000-000000000001", content: "done", timestamp: 5200 }),
    ].join("\n"),
    "utf-8",
  );

  return { appRoot, cleanup: () => rmSync(appRoot, { recursive: true, force: true }) };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 trace（消费 CLI：目录分层 + 分组 + 原始事件流）");

  // ---- 1 listTraces：三子目录递归 + group + 排序 ----
  test("listTraces：递归三子目录，group 正确（壳会话/引擎实例/原始事件），events 行数即 spanCount", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const all = listTraces(appRoot);
      assert.equal(all.length, 3, "三子目录各 1 个 trace");
      const groups = all.map((t) => t.group).sort();
      assert.deepEqual(groups, ["agent_core", "conversations", "events"], "group 覆盖三类");

      const conv = all.find((t) => t.group === "conversations");
      assert.equal(conv?.traceId, "conversation-sess-1");
      assert.equal(conv?.sessionId, "sess-1", "conversations/ 的 sessionId 去 conversation- 前缀");
      assert.equal(conv?.spanCount, 2, "span 数 = 2（run 根 + tool 子）");

      const core = all.find((t) => t.group === "agent_core");
      assert.equal(core?.traceId, "agent_eng-1");
      assert.equal(core?.sessionId, "eng-1", "agent_core/ 的 sessionId 为 agentId（去 agent_ 前缀）");

      const ev = all.find((t) => t.group === "events");
      assert.equal(ev?.traceId, "9de97a06-0000-0000-0000-000000000001");
      assert.equal(ev?.sessionId, ev?.traceId, "events/ 的 sessionId = 纯 uuid traceId");
      assert.equal(ev?.spanCount, 3, "原始事件文件 spanCount = 事件行数（非 span）");
      assert.ok(typeof ev?.startedAt === "number" && ev.startedAt > 0, "events 起止时间用文件 mtime 兜底（数字）");
    } finally {
      cleanup();
    }
  });

  test("listTraces：traces 目录不存在 → 空数组", () => {
    const appRoot = mkdtempSync(join(tmpdir(), "trace-cli-"));
    try {
      assert.deepEqual(listTraces(appRoot), []);
    } finally {
      rmSync(appRoot, { recursive: true, force: true });
    }
  });

  // ---- 2 resolveTrace：前缀定位 ----
  test("resolveTrace：前缀定位（conversation- → conversations/、agent_ → agent_core/、纯 uuid → events/）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const summaries = listTraces(appRoot);
      assert.equal(resolveTrace(summaries, "conversation")?.trace?.traceId, "conversation-sess-1", "conversation- 前缀命中壳会话");
      assert.equal(resolveTrace(summaries, "agent_")?.trace?.traceId, "agent_eng-1", "agent_ 前缀命中引擎实例");
      assert.equal(resolveTrace(summaries, "9de97a06")?.trace?.traceId, "9de97a06-0000-0000-0000-000000000001", "纯 uuid 前缀命中原始事件");
      assert.equal(resolveTrace(summaries, "conversation-sess-1")?.trace?.sessionId, "sess-1", "精确 traceId 命中");
    } finally {
      cleanup();
    }
  });

  test("resolveTrace：未找到 / 歧义 → error", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const summaries = listTraces(appRoot);
      const notFound = resolveTrace(summaries, "nope");
      assert.ok(notFound.error !== undefined && notFound.error.includes("未找到"), "未找到 → error");
      // 歧义：给 events 文件加第二个同前缀 uuid → "9de97a06" 前缀匹配 2 个
      writeFileSync(
        join(appRoot, ".mypi", "traces", "events", "9de97a06-0000-0000-0000-000000000002.jsonl"),
        JSON.stringify({ type: "agent.state", session_id: "9de97a06-0000-0000-0000-000000000002", execution_status: "RUNNING", timestamp: 6000 }),
        "utf-8",
      );
      const ambiguous = resolveTrace(listTraces(appRoot), "9de97a06");
      assert.ok(ambiguous.error !== undefined && ambiguous.error.includes("歧义"), "多匹配 → 歧义 error");
    } finally {
      cleanup();
    }
  });

  // ---- 3 readTrace / readEvents ----
  test("readTrace：按 group 定位子目录读取 span（run 根 / round 根）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const convSpans = readTrace(appRoot, "conversation-sess-1", "conversations");
      assert.equal(convSpans.length, 2);
      assert.equal(convSpans[0]?.kind, "run", "壳会话根 span kind = run");
      assert.equal(convSpans[1]?.kind, "tool", "壳会话子 span kind = tool");

      const coreSpans = readTrace(appRoot, "agent_eng-1", "agent_core");
      assert.equal(coreSpans.length, 2);
      assert.equal(coreSpans[0]?.kind, "round", "引擎实例根 span kind = round");
      assert.equal(coreSpans[0]?.attrs.tokens, 500, "round attrs 含 tokens");

      assert.deepEqual(readTrace(appRoot, "nope", "conversations"), [], "不存在 → 空数组");
      assert.deepEqual(readTrace(appRoot, "conversation-sess-1", "agent_core"), [], "group 不匹配 → 空数组（目录定位正确）");
    } finally {
      cleanup();
    }
  });

  test("readEvents：逐行解析，raw 原样保留（原始事件流不加工）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const events = readEvents(appRoot, "9de97a06-0000-0000-0000-000000000001");
      assert.equal(events.length, 3);
      const first = events[0]!;
      assert.ok(first.raw.startsWith('{"type":"agent.state"'), "raw 保留原始 JSON 行");
      assert.equal((first.parsed as { type: string }).type, "agent.state", "parsed 解析成功");
      assert.equal(events[2]?.parsed && (events[2].parsed as { content: string }).content, "done");
      assert.deepEqual(readEvents(appRoot, "nope"), [], "不存在 → 空数组");
    } finally {
      cleanup();
    }
  });

  test("readEvents：坏行 raw 保留、parsed 为 null（pi 范式）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const file = join(appRoot, ".mypi", "traces", "events", "bad-events.jsonl");
      writeFileSync(file, '{"type":"agent.state"}\n{"type":"truncated","timestamp":', "utf-8");
      const events = readEvents(appRoot, "bad-events");
      assert.equal(events.length, 2);
      assert.equal(events[0]?.parsed && (events[0].parsed as { type: string }).type, "agent.state");
      assert.equal(events[1]?.raw, '{"type":"truncated","timestamp":', "坏行 raw 原样保留");
      assert.equal(events[1]?.parsed, null, "坏行 parsed 为 null");
    } finally {
      cleanup();
    }
  });

  // ---- 4 buildTree：run/round 根 ----
  test("buildTree：run 根（壳会话）+ round 根（引擎迭代）各挂 tool 子 span", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const convTree = buildTree(readTrace(appRoot, "conversation-sess-1", "conversations"));
      assert.equal(convTree.length, 1, "单个 run 根");
      assert.equal(convTree[0]?.span.kind, "run");
      assert.equal(convTree[0]?.children[0]?.span.kind, "tool", "tool 子 span 挂 run 根下");

      const coreTree = buildTree(readTrace(appRoot, "agent_eng-1", "agent_core"));
      assert.equal(coreTree.length, 1, "单个 round 根");
      assert.equal(coreTree[0]?.span.kind, "round");
      assert.equal(coreTree[0]?.children[0]?.span.kind, "tool");
    } finally {
      cleanup();
    }
  });

  // ---- 5 renderTree：run「小脑」/ round 汇总 ----
  test("renderTree：run 渲染 [小脑] + workflow/stage/工具数；round 渲染 toolCount/tokens", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const convLines = renderTree(buildTree(readTrace(appRoot, "conversation-sess-1", "conversations")));
      const runLine = convLines.find((l) => l.includes("0001 run"))!;
      assert.ok(runLine.includes("[小脑]"), `run 行含 [小脑] 徽标（实测: ${runLine}）`);
      assert.ok(runLine.includes("workflow=computer-use-v2") && runLine.includes("stage=E"), "run 行含 workflow/stage");
      assert.ok(runLine.includes("1 工具"), "run 行含工具数");

      const coreLines = renderTree(buildTree(readTrace(appRoot, "agent_eng-1", "agent_core")));
      const roundLine = coreLines.find((l) => l.includes("0001 round"))!;
      assert.ok(roundLine.includes("1 工具") && roundLine.includes("500 tokens"), `round 行含 toolCount/tokens（实测: ${roundLine}）`);
    } finally {
      cleanup();
    }
  });

  // ---- 6 lsCommand：分组展示 ----
  test("lsCommand --json：按目录分组（conversations/agent_core/events 三类）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = lsCommand(appRoot, true);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const data = r.data as Record<string, unknown[]>;
      assert.equal(data.conversations?.length, 1, "壳会话组 1 条");
      assert.equal(data.agent_core?.length, 1, "引擎实例组 1 条");
      assert.equal(data.events?.length, 1, "原始事件组 1 条");
      const conv = data.conversations![0] as Record<string, unknown>;
      assert.equal(conv.traceId, "conversation-sess-1");
      assert.equal(conv.sessionId, "sess-1");
      assert.equal(conv.spanCount, 2);
      assert.ok(typeof conv.startedAt === "string", "startedAt 为 ISO 字符串");
      const ev = data.events![0] as Record<string, unknown>;
      assert.equal(ev.spanCount, 3, "原始事件组 spanCount = 事件行数");
    } finally {
      cleanup();
    }
  });

  test("lsCommand 文本：按目录分组展示（中文标签 + events 事件数语义）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = lsCommand(appRoot, false);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const text = r.data as Record<string, string[]>;
      assert.ok(text["壳会话 (conversations/)"] !== undefined, "含壳会话分组");
      assert.ok(text["引擎实例 (agent_core/)"] !== undefined, "含引擎实例分组");
      assert.ok(text["原始事件 (events/)"] !== undefined, "含原始事件分组");
      const evLines = text["原始事件 (events/)"]!;
      assert.ok(evLines[0]!.includes("3 事件"), `events 行用「事件」计数（实测: ${evLines[0]}）`);
      assert.ok(text["壳会话 (conversations/)"]![0]!.includes("2 span"), "span 树行用「span」计数");
    } finally {
      cleanup();
    }
  });

  test("lsCommand：traces 目录为空 → 提示文案（非空 data）", () => {
    const appRoot = mkdtempSync(join(tmpdir(), "trace-cli-"));
    try {
      const r = lsCommand(appRoot, false);
      assert.equal(r.status, "ok");
      assert.equal(typeof (r as { data: string }).data, "string");
    } finally {
      rmSync(appRoot, { recursive: true, force: true });
    }
  });

  // ---- 7 showCommand：span 树 / 原始事件流 ----
  test("showCommand conversation- 前缀 → 重建 run 根 span 树（json 嵌套 tree）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = showCommand(appRoot, ["conversation", "--json"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const data = r.data as { traceId: string; sessionId: string; spanCount: number; tree: SpanTreeNode[] };
      assert.equal(data.traceId, "conversation-sess-1");
      assert.equal(data.sessionId, "sess-1");
      assert.equal(data.spanCount, 2);
      assert.equal(data.tree[0]?.span.kind, "run", "json 输出嵌套 {span, children}（run 根）");
      assert.equal(data.tree[0]?.children[0]?.span.kind, "tool");
    } finally {
      cleanup();
    }
  });

  test("showCommand agent_ 前缀 → round 根 span 树；文本模式渲染行", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const rJson = showCommand(appRoot, ["agent_", "--json"]);
      assert.equal(rJson.status, "ok");
      if (rJson.status !== "ok") return;
      assert.equal((rJson.data as { tree: SpanTreeNode[] }).tree[0]?.span.kind, "round", "引擎实例重建 round 根");

      const rText = showCommand(appRoot, ["agent_eng-1"]);
      assert.equal(rText.status, "ok");
      if (rText.status !== "ok") return;
      const treeLines = (rText.data as { tree: string[] }).tree;
      assert.ok(Array.isArray(treeLines), "文本模式 tree 为渲染行数组");
      assert.ok(treeLines.some((l) => l.includes("500 tokens")), "round 行含 tokens");
    } finally {
      cleanup();
    }
  });

  test("showCommand events/ traceId → 原始事件流视图（json：events 数组 + eventCount）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = showCommand(appRoot, ["9de97a06", "--json"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const data = r.data as { traceId: string; eventCount: number; events: Array<{ type: string }> };
      assert.equal(data.eventCount, 3, "eventCount = 事件行数");
      assert.equal(data.events.length, 3, "events 数组逐条解析");
      assert.equal(data.events[0]?.type, "agent.state");
      assert.equal(data.events[2]?.type, "agent.output");
      assert.equal((r.data as { tree?: unknown }).tree, undefined, "原始事件视图无 tree 字段（不重建 span 树）");
    } finally {
      cleanup();
    }
  });

  test("showCommand events/ traceId → 原始事件流视图（文本：逐行原样展示）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = showCommand(appRoot, ["9de97a06-0000-0000-0000-000000000001"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      assert.ok(Array.isArray(r.data), "文本模式为行数组");
      const lines = r.data as string[];
      assert.equal(lines.length, 3);
      assert.ok(lines[0]!.startsWith('{"type":"agent.state"'), "逐行原样展示（第一行原 JSON）");
      assert.equal(renderEventLines(readEvents(appRoot, "9de97a06-0000-0000-0000-000000000001")).join("\n"), lines.join("\n"));
    } finally {
      cleanup();
    }
  });

  test("showCommand：缺 traceId → ERR_TRACE_MISSING_ID；未找到 → ERR_TRACE_NOT_FOUND", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const noId = showCommand(appRoot, []);
      assert.equal(noId.status, "error");
      assert.equal((noId as { code: string }).code, "ERR_TRACE_MISSING_ID");

      const notFound = showCommand(appRoot, ["nope"]);
      assert.equal(notFound.status, "error");
      assert.equal((notFound as { code: string }).code, "ERR_TRACE_NOT_FOUND");
    } finally {
      cleanup();
    }
  });

  // ---- 8 htmlCommand：span 树生成 / events 拒绝 ----
  test("htmlCommand conversation- → 生成 HTML 文件（ok + 文件存在 + 非空）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = htmlCommand(appRoot, ["conversation-sess-1"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const data = r.data as { traceId: string; htmlFile: string; bytes: number };
      assert.equal(data.traceId, "conversation-sess-1");
      assert.ok(existsSync(data.htmlFile), "HTML 文件已写出");
      assert.ok(data.bytes > 0, "HTML 非空");
      assert.ok(data.htmlFile.endsWith("traces-conversation-sess-1.html"), "默认输出路径 .mypi/traces/html/traces-<traceId>.html（决策 8：根目录不混放文件）");
    } finally {
      cleanup();
    }
  });

  test("htmlCommand events/ → ERR_TRACE_NOT_FOUND（原始事件不参与 span 树重建）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const r = htmlCommand(appRoot, ["9de97a06"]);
      assert.equal(r.status, "error");
      assert.equal((r as { code: string }).code, "ERR_TRACE_NOT_FOUND");
      assert.ok((r as { message: string }).message.includes("原始事件流"), "message 说明是原始事件流");
    } finally {
      cleanup();
    }
  });

  // ---- 9 renderHtml：run「小脑」徽标 + round「引擎」徽标 ----
  test("renderHtml：run 根渲染「小脑」徽标、round 根渲染「引擎」徽标（designs/trace.md run/round 渲染）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const convSummary = listTraces(appRoot).find((t) => t.group === "conversations") as TraceSummary;
      const convHtml = renderHtml(
        convSummary.traceId,
        convSummary,
        buildTree(readTrace(appRoot, convSummary.traceId, "conversations")),
      );
      assert.ok(convHtml.includes(">小脑<"), "run 根含「小脑」徽标");
      assert.ok(convHtml.includes('"workflowRef":"computer-use-v2"'), "run attrs workflowRef 内联进 TREE JSON 供前端渲染");

      const coreSummary = listTraces(appRoot).find((t) => t.group === "agent_core") as TraceSummary;
      const coreHtml = renderHtml(
        coreSummary.traceId,
        coreSummary,
        buildTree(readTrace(appRoot, coreSummary.traceId, "agent_core")),
      );
      assert.ok(coreHtml.includes(">引擎<"), "round 根含「引擎」徽标");
      assert.ok(coreHtml.includes('"tokens":500'), "round attrs tokens 内联进 TREE JSON 供前端渲染");
    } finally {
      cleanup();
    }
  });

  // ---- 10 analyzeTrace / reviewCommand：复盘聚合（plan 31）----
  test("analyzeTrace：聚合正确性（run 根 + 工具 span：workflowVersion/totalMs/stepCount/avgStepMs/slowest/failed/perceive/counts）", () => {
    const spans: Span[] = [
      { traceId: "conversation-review-1", spanId: "0001", name: "run", kind: "run", startedAt: 0, endedAt: 10000, duration: 10000, status: "ok", attrs: { workflowVersion: "v2", workflowRef: "computer-use-v2" } },
      { traceId: "conversation-review-1", spanId: "0002", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 100, endedAt: 2100, duration: 2000, status: "ok", attrs: { toolName: "screen_perceive", ocr_count: 5, errHits: [] } },
      { traceId: "conversation-review-1", spanId: "0003", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 2100, endedAt: 5100, duration: 3000, status: "ok", attrs: { toolName: "Bash" } },
      { traceId: "conversation-review-1", spanId: "0004", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 5100, endedAt: 6100, duration: 1000, status: "error", attrs: { toolName: "screen_perceive", status: "failed", isError: true } },
      { traceId: "conversation-review-1", spanId: "0005", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 6100, endedAt: 7100, duration: 1000, status: "ok", attrs: { toolName: "screen_perceive_region", ocr_count: 3, errHits: ["ERR_TRACE_1"] } },
    ];
    const r = analyzeTrace(spans);
    assert.equal(r.ok, true);
    assert.equal(r.traceId, "conversation-review-1", "traceId 取自 span");
    assert.equal(r.workflowVersion, "v2", "workflowVersion 取自 run 根 attrs");
    assert.equal(r.totalMs, 10000, "totalMs = run 根 duration");
    assert.equal(r.stepCount, 4, "stepCount = tool span 数");
    assert.equal(r.avgStepMs, 2500, "avgStepMs = totalMs / stepCount");
    assert.deepEqual(
      r.slowestTools.map((t) => [t.tool, t.count, t.avgMs, t.totalMs]),
      [
        ["Bash", 1, 3000, 3000],
        ["screen_perceive", 2, 1500, 3000],
        ["screen_perceive_region", 1, 1000, 1000],
      ],
      "slowestTools 按平均耗时降序（top5）",
    );
    assert.deepEqual(r.failedTools, [{ tool: "screen_perceive", count: 1, statuses: ["error", "failed"] }], "failedTools：status=error 聚合（顶层 status + attrs.status）");
    assert.deepEqual(r.perceiveQuality, { perceiveCount: 3, avgOcrCount: 4, errHitsNonEmptyCount: 1 }, "perceiveQuality：(5+3)/2=4 平均 OCR 条目，errHits 非空 1 次");
    assert.deepEqual(r.toolCallCounts, { screen_perceive: 2, Bash: 1, screen_perceive_region: 1 }, "toolCallCounts 按工具名分组");
  });

  test("analyzeTrace：无 run 根 → totalMs = 首末 span 时间差；无工具步 → stepCount/avgStepMs = 0；空数组 → ok:false", () => {
    // round 根（引擎迭代，无 run 根）：totalMs 用首末时间差
    const spans: Span[] = [
      { traceId: "agent_eng-1", spanId: "0001", name: "round", kind: "round", startedAt: 100, endedAt: 900, duration: 800, status: "ok", attrs: {} },
      { traceId: "agent_eng-1", spanId: "0002", parentSpanId: "0001", name: "internal.x", kind: "internal", startedAt: 200, endedAt: 300, duration: 100, status: "ok", attrs: {} },
    ];
    const r = analyzeTrace(spans);
    assert.equal(r.ok, true);
    assert.equal(r.totalMs, 800, "无 run 根 → 首末 span 时间差（900-100）");
    assert.equal(r.stepCount, 0, "无 tool span → stepCount 0");
    assert.equal(r.avgStepMs, 0);
    assert.equal(r.workflowVersion, undefined, "run 根缺失 → workflowVersion undefined（对象无此键）");
    assert.deepEqual(r.slowestTools, []);
    assert.deepEqual(r.failedTools, []);
    assert.deepEqual(r.perceiveQuality, { perceiveCount: 0, avgOcrCount: 0, errHitsNonEmptyCount: 0 });
    assert.deepEqual(r.toolCallCounts, {});
    assert.equal("workflowVersion" in r, false, "workflowVersion 无值时不输出该键（对齐参考实现）");

    const empty = analyzeTrace([]);
    assert.equal(empty.ok, false, "空数组 → ok:false");
    assert.ok(empty.error !== undefined, "空数组 → error 描述");
  });

  test("reviewCommand --json：ReviewResult 字段齐全（含 workflowVersion/perceiveQuality）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      writeFileSync(
        join(appRoot, ".mypi", "traces", "conversations", "conversation-review-1.jsonl"),
        [
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0001", parentSpanId: null, name: "run", kind: "run", startedAt: 0, endedAt: 10000, duration: 10000, status: "ok", attrs: { workflowVersion: "v2", workflowRef: "computer-use-v2" } }),
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0002", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 100, endedAt: 2100, duration: 2000, status: "ok", attrs: { toolName: "screen_perceive", ocr_count: 5, errHits: [] } }),
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0003", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 2100, endedAt: 5100, duration: 3000, status: "ok", attrs: { toolName: "Bash" } }),
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0004", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 5100, endedAt: 6100, duration: 1000, status: "error", attrs: { toolName: "screen_perceive", status: "failed", isError: true } }),
        ].join("\n"),
        "utf-8",
      );
      const r = reviewCommand(appRoot, ["conversation-review-1", "--json"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const d = r.data as ReviewResult;
      assert.equal(d.ok, true);
      assert.equal(d.traceId, "conversation-review-1");
      assert.equal(d.workflowVersion, "v2", "run 根 attrs.workflowVersion 进入结果");
      assert.equal(d.totalMs, 10000);
      assert.equal(d.stepCount, 3);
      assert.equal(d.avgStepMs, 10000 / 3);
      assert.deepEqual(d.slowestTools.map((t) => t.tool), ["Bash", "screen_perceive"], "慢工具按平均耗时降序（Bash 3000 > screen_perceive 1500）");
      assert.deepEqual(d.failedTools, [{ tool: "screen_perceive", count: 1, statuses: ["error", "failed"] }]);
      assert.equal(d.perceiveQuality.perceiveCount, 2, "screen_perceive 感知调用 2 次（ok + error 各 1）");
      assert.equal(d.perceiveQuality.avgOcrCount, 5);
      assert.equal(d.perceiveQuality.errHitsNonEmptyCount, 0);
      assert.deepEqual(d.toolCallCounts, { screen_perceive: 2, Bash: 1 });
    } finally {
      cleanup();
    }
  });

  test("reviewCommand 文本：可读摘要（trace/步数/耗时/最慢/失败/感知质量）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      writeFileSync(
        join(appRoot, ".mypi", "traces", "conversations", "conversation-review-1.jsonl"),
        [
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0001", parentSpanId: null, name: "run", kind: "run", startedAt: 0, endedAt: 10000, duration: 10000, status: "ok", attrs: { workflowVersion: "v2" } }),
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0002", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 100, endedAt: 3100, duration: 3000, status: "ok", attrs: { toolName: "Bash" } }),
          JSON.stringify({ traceId: "conversation-review-1", spanId: "0003", parentSpanId: "0001", name: "tool.exec", kind: "tool", startedAt: 3100, endedAt: 4100, duration: 1000, status: "error", attrs: { toolName: "screen_perceive", status: "failed" } }),
        ].join("\n"),
        "utf-8",
      );
      const r = reviewCommand(appRoot, ["conversation-review-1"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      assert.equal(typeof r.data, "string", "文本模式输出字符串摘要");
      const text = r.data as string;
      assert.ok(text.includes("conversation-review-1") && text.includes("workflow v2"), "摘要含 traceId + workflow 版本");
      assert.ok(text.includes("2 步") && text.includes("10.0s"), "摘要含步数 + 总耗时");
      assert.ok(text.includes("最慢工具:") && text.includes("Bash"), "摘要含最慢工具");
      assert.ok(text.includes("失败工具:") && text.includes("1次失败"), "摘要含失败工具");
      assert.ok(text.includes("感知质量:") && text.includes("1 次感知"), "摘要含感知质量");
    } finally {
      cleanup();
    }
  });

  test("方案 A 纯函数：analyzeThoughtFingerprint（时间间隙聚类 + 中英文词频 + p50 + 可见回复 + Good. 首行）", () => {
    const events = [
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:00.000", reasoning_content: "We need to check" },
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:00.010", reasoning_content: " the file." },
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:02.000", reasoning_content: "Good. Let me verify" },
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:02.010", reasoning_content: " the result." },
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:03.000", type: "text", text: "ok" },
      { kind: "ACPToolCallEvent", title: "mcp__brain_link__cu_act" },
    ];
    const fp = analyzeThoughtFingerprint(events);
    assert.equal(fp?.firstStyle, "we", "首块以 We 开头 → we 风格");
    assert.equal(fp?.blocks, 2, "间隙 >1s 聚类成 2 块");
    assert.equal(fp?.we, 1, "英文 we 边界匹配 1");
    assert.equal(fp?.letMe, 1, "英文 let me 1");
    assert.equal(fp?.goodFirstLines, 1, "Good. 首行块 1 个");
    assert.equal(fp?.visibleReplies, 1, "可见 text 回复 1");
    assert.equal(fp?.weRatio, 0.5, "we/(we+letMe) = 1/(1+1) = 0.5");
    assert.ok(fp !== undefined && fp.reasoningText.includes("We need to check the file."), "碎片拼接完整");

    // 中文思考：letMe 命中"让我"、we 命中"我们"、i 命中"我"
    const zh = analyzeThoughtFingerprint([
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:00.000", reasoning_content: "让我理解" },
      { kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:02.000", reasoning_content: "我们一起做" },
    ]);
    assert.equal(zh?.firstStyle, "let_me", "中文「让我」开头 → let_me 风格");
    assert.equal(zh?.letMe, 1, "中文「让我」计数 1");
    assert.equal(zh?.we, 1, "中文「我们」计数 1");
    assert.equal(zh?.i, 2, "中文「我」计数（让我+我们 各含 1）");
    assert.equal(zh?.weRatio, 0.5, "中文 we/(we+letMe) = 1/2 = 0.5");

    // 纯 letMe → weRatio 0；纯 we → weRatio 1
    const pureLm = analyzeThoughtFingerprint([{ kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:00.000", reasoning_content: "让我看看" }]);
    assert.equal(pureLm?.weRatio, 0, "纯 letMe → weRatio 0");
    const pureWe = analyzeThoughtFingerprint([{ kind: "StreamingDeltaEvent", timestamp: "2026-08-15T10:00:00.000", reasoning_content: "我们一起做" }]);
    assert.equal(pureWe?.weRatio, 1, "纯 we → weRatio 1");

    // 无 reasoning → firstStyle null + 零值
    const none = analyzeThoughtFingerprint([{ kind: "ACPToolCallEvent", title: "Bash" }]);
    assert.equal(none?.firstStyle, null, "无 reasoning → firstStyle null");
    assert.equal(none?.blocks, 0);
    assert.equal(none?.weRatio, 0, "无 reasoning → weRatio 0");
  });

  test("方案 A 纯函数：categorizeTools / classifyFirstStyle / eventToolName", () => {
    assert.deepEqual(
      categorizeTools(["mcp__brain_link__cu_act", "cu_act", "mcp__brain_link__cu_observe", "mcp__brain_link__cu_status", "mcp__brain_link__cu_memory", "Bash", "Glob"]),
      { "cu_act 动作": 2, "cu_observe 观察": 1, "cu_status 状态": 1, "cu_memory 记忆": 1, other: 2 },
      "工具分类：cu_act/cu_observe/cu_status/cu_memory/other",
    );
    assert.equal(classifyFirstStyle("We need modify"), "we");
    assert.equal(classifyFirstStyle("Let me check"), "let_me");
    assert.equal(classifyFirstStyle("The user wants"), "let_me");
    assert.equal(classifyFirstStyle("让我理解"), "let_me");
    assert.equal(classifyFirstStyle("我们一起"), "we");
    assert.equal(classifyFirstStyle("检查一下"), "other");
    assert.equal(classifyFirstStyle(""), null);
    assert.equal(eventToolName({ kind: "ACPToolCallEvent", title: "mcp__brain_link__cu_status" }), "mcp__brain_link__cu_status");
    assert.equal(eventToolName({ kind: "ConversationStateUpdateEvent" }), null, "非工具事件 → null");
    assert.equal(eventToolName(null), null);
  });

  test("reviewCommand events/ → 思考指纹 + 工具占比分析（方案 A——原「原始事件不参与 span 树」拒绝已放开）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      // events/ 原始事件：reasoning_content 流式碎片（含时间戳聚类）+ ACPToolCallEvent 工具名 + 可见 text
      writeFileSync(
        join(appRoot, ".mypi", "traces", "events", "sess-e2e-1.jsonl"),
        [
          JSON.stringify({ id: "1", timestamp: "2026-08-15T10:00:00.000", source: "agent", reasoning_content: "让我", kind: "StreamingDeltaEvent" }),
          JSON.stringify({ id: "2", timestamp: "2026-08-15T10:00:00.010", source: "agent", reasoning_content: "理解", kind: "StreamingDeltaEvent" }),
          JSON.stringify({ id: "3", timestamp: "2026-08-15T10:00:00.020", source: "agent", reasoning_content: "当前", kind: "StreamingDeltaEvent" }),
          JSON.stringify({ id: "4", timestamp: "2026-08-15T10:00:05.000", source: "agent", reasoning_content: "我们继续", kind: "StreamingDeltaEvent" }),
          JSON.stringify({ id: "5", timestamp: "2026-08-15T10:00:05.010", source: "agent", reasoning_content: "下一步", kind: "StreamingDeltaEvent" }),
          JSON.stringify({ id: "6", timestamp: "2026-08-15T10:00:06.000", source: "agent", type: "text", text: "可见回复", kind: "StreamingDeltaEvent" }),
          JSON.stringify({ id: "7", timestamp: "2026-08-15T10:00:07.000", source: "agent", tool_call_id: "0:call_00", title: "mcp__brain_link__cu_act", status: "completed", kind: "ACPToolCallEvent" }),
          JSON.stringify({ id: "8", timestamp: "2026-08-15T10:00:08.000", source: "agent", tool_call_id: "0:call_01", title: "mcp__brain_link__cu_observe", status: "completed", kind: "ACPToolCallEvent" }),
          JSON.stringify({ id: "9", timestamp: "2026-08-15T10:00:09.000", source: "agent", tool_call_id: "0:call_02", title: "Bash", status: "completed", kind: "ACPToolCallEvent" }),
        ].join("\n"),
        "utf-8",
      );
      const r = reviewCommand(appRoot, ["sess-e2e-1", "--json"]);
      assert.equal(r.status, "ok");
      if (r.status !== "ok") return;
      const d = r.data as ReviewResult;
      assert.equal(d.ok, true, "events 输入返回 ok（原拒绝已放开）");
      assert.equal(d.stepCount, 3, "stepCount = 工具事件数（3 个 ACPToolCallEvent）");
      assert.equal(d.thoughtFingerprint?.firstStyle, "let_me", "首块「让我理解」→ let_me 风格");
      assert.equal(d.thoughtFingerprint?.blocks, 2, "时间间隙聚类：碎片 1-3（<1s）并一块 + 碎片 4-5（间隔>1s）一块");
      assert.equal(d.thoughtFingerprint?.letMe, 1, "中文「让我」计数 1");
      assert.equal(d.thoughtFingerprint?.we, 1, "中文「我们」计数 1");
      assert.equal(d.thoughtFingerprint?.i, 2, "中文「我」计数（让我+我们各含 1 我）");
      assert.equal(d.thoughtFingerprint?.visibleReplies, 1, "可见 text 回复计数 1");
      assert.deepEqual(d.toolCategoryCounts, { "cu_act 动作": 1, "cu_observe 观察": 1, other: 1 }, "工具分类占比：cu_act/cu_observe/other");
    } finally {
      cleanup();
    }
  });

  test("reviewCommand 缺 id / 未找到（events 支持后仍拦截非法引用）", () => {
    const { appRoot, cleanup } = setupTraceDir();
    try {
      const noId = reviewCommand(appRoot, []);
      assert.equal(noId.status, "error");
      assert.equal((noId as { code: string }).code, "ERR_TRACE_MISSING_ID", "缺 traceId → ERR_TRACE_MISSING_ID");

      const notFound = reviewCommand(appRoot, ["nope"]);
      assert.equal(notFound.status, "error");
      assert.equal((notFound as { code: string }).code, "ERR_TRACE_NOT_FOUND", "未找到 → ERR_TRACE_NOT_FOUND");
    } finally {
      cleanup();
    }
  });

  // ---- 11 help --json 契约（CLI Harness 标准，scanner 直接消费）----
  test("helpJson：顶层无 status 包裹 + version/cli/description/base_dir + commands 数组", async () => {
    const { helpJson } = await import("./src/index.ts");
    const r = helpJson();
    assert.equal(r.status, "ok");
    const data = r.data as Record<string, unknown>;
    assert.equal(typeof data.version, "string");
    assert.equal(data.cli, "mytiny-trace");
    assert.equal(typeof data.description, "string");
    assert.equal(typeof data.base_dir, "string");
    assert.ok(Array.isArray(data.commands), "commands 数组");
    const names = (data.commands as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(names, ["ls", "show", "html", "review", "help"], "命令表稳定（ls/show/html/review/help）");
    const review = (data.commands as Array<{ name: string; params?: Array<{ name: string; description: string }> }>).find((c) => c.name === "review");
    assert.ok(review !== undefined, "命令表含 review");
    assert.deepEqual(review?.params?.map((p) => p.name), ["<traceId>", "--json"], "review 参数说明（traceId + --json）");
  });

  // 顺序执行（与 service.test.ts 同法）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`trace 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
