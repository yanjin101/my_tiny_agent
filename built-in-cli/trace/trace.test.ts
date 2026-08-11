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
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { htmlCommand, lsCommand, showCommand } from "./src/index.ts";
import { renderHtml } from "./src/html.ts";
import {
  buildTree,
  listTraces,
  readEvents,
  readTrace,
  renderEventLines,
  renderTree,
  resolveTrace,
} from "./src/reader.ts";
import type { SpanTreeNode, TraceSummary } from "./src/types.ts";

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

  // ---- 10 help --json 契约（CLI Harness 标准，scanner 直接消费）----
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
    assert.deepEqual(names, ["ls", "show", "html", "help"], "命令表稳定（ls/show/html/help）");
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
