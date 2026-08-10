// =============================================================================
// 测试：subagent-mcp（大脑委派 subagent 工具面——subagent_start/subagent_status）
// 方式：直接调 handleCall + setClientFactory（mock client）——不经 MCP 协议层（同 e2e-mcp.test）
// 覆盖：工具注册（help 契约）/ start spawn·复用·校验·错误码 / status 状态映射·传输错误
// 后端形态验证：直连 sessionOps（newSession/sendMessage/status/finalResponse——不经 serve HTTP）
// 移植模式：沿 e2e-mcp.test（mock client 注入 + 串行执行）
// =============================================================================

import { strict as assert } from "node:assert";

import { handleCall, setClientFactory, TOOLS } from "./subagent-mcp.ts";
import { SubagentBridgeError } from "../../openhands-client/index.ts";
import type { OpenHandsClient } from "../../openhands-client/index.ts";

/** mock OpenHandsClient（sessionOps 直通 mock——subagent 操作全走 sessionOps）；factory 捕获 workDir */
function makeMockClient(): {
  client: OpenHandsClient;
  calls: string[];
  mock: {
    status: string;
    output: string;
    newSessionId: string;
    newSessionError: Error | null;
    sendError: Error | null;
    statusError: Error | null;
    frError: Error | null;
  };
  factory: (workDir: string) => OpenHandsClient;
} {
  const calls: string[] = [];
  const mock = {
    status: "running",
    output: "",
    newSessionId: "judge-mock",
    newSessionError: null as Error | null,
    sendError: null as Error | null,
    statusError: null as Error | null,
    frError: null as Error | null,
  };
  const client = {
    close: async () => {
      calls.push("close");
    },
    sessionOps: {
      newSession: async () => {
        calls.push("newSession");
        if (mock.newSessionError) throw mock.newSessionError;
        return { sessionId: mock.newSessionId };
      },
      sendMessage: async (sid: string, content: string) => {
        calls.push(`sendMessage:${sid}:${content.slice(0, 30)}`);
        if (mock.sendError) throw mock.sendError;
        return { ok: true };
      },
      status: async (sid: string) => {
        calls.push(`status:${sid}`);
        if (mock.statusError) throw mock.statusError;
        return { sessionId: sid, executionStatus: mock.status, title: null };
      },
      finalResponse: async (sid: string) => {
        calls.push(`finalResponse:${sid}`);
        if (mock.frError) throw mock.frError;
        return { response: mock.output };
      },
    },
  } as unknown as OpenHandsClient;
  return { client, calls, mock, factory: (workDir: string) => client };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 subagent-mcp（大脑委派 subagent 工具面）");

  test("工具注册：只含 subagent_start/subagent_status（help 契约 inputSchema）", () => {
    assert.deepEqual(TOOLS.map((t) => t.name).sort(), ["subagent_start", "subagent_status"].sort());
    const start = TOOLS.find((t) => t.name === "subagent_start")!;
    assert.ok((start.inputSchema.required as string[]).includes("task"), "start 必填 task");
    assert.ok(!(start.inputSchema.required as string[]).includes("session"), "session 可选");
    const status = TOOLS.find((t) => t.name === "subagent_status")!;
    assert.ok((status.inputSchema.required as string[]).includes("task_id"), "status 必填 task_id");
    assert.ok(!("timeout" in (status.inputSchema.properties ?? {})), "schema 无 timeout（plan 24 去挂起，对齐 {task_id} 契约）");
    for (const t of TOOLS) {
      assert.ok(t.description.length > 0, "工具描述非空");
    }
  });

  test("subagent_start：无 session → spawn（newSession + sendMessage）即返 task_id=session_id", async () => {
    const m = makeMockClient();
    setClientFactory(m.factory);
    const d = await handleCall("subagent_start", { task: "子验证：检查 trace 证据" }) as Record<string, unknown>;
    assert.equal(d.task_id, "judge-mock");
    assert.equal(d.session_id, "judge-mock");
    assert.ok(m.calls.includes("newSession"), "无 session → spawn");
    assert.ok(m.calls.some((c) => c.startsWith("sendMessage:judge-mock:子验证")), "任务书注入");
  });

  test("subagent_start：有 session → 复用（无 newSession），任务书发到指定会话", async () => {
    const m = makeMockClient();
    setClientFactory(m.factory);
    const d = await handleCall("subagent_start", { task: "任务书B", session: "judge-1" }) as Record<string, unknown>;
    assert.equal(d.task_id, "judge-1", "复用会话 id 即 task_id");
    assert.ok(!m.calls.includes("newSession"), "复用不 spawn");
    assert.ok(m.calls.some((c) => c.startsWith("sendMessage:judge-1:")), "任务书发到复用会话");
  });

  test("subagent_start：task 缺失/空 → 拒绝", async () => {
    const m = makeMockClient();
    setClientFactory(m.factory);
    for (const args of [{}, { task: "" }, { task: "   " }]) {
      await assert.rejects(() => handleCall("subagent_start", args), /task 必填/);
    }
  });

  test("subagent_start：newSession 抛错 → SubagentBridgeError ERR_SUBAGENT_BRIDGE_SPAWN", async () => {
    const m = makeMockClient();
    m.mock.newSessionError = new Error("壳不可达");
    setClientFactory(m.factory);
    await assert.rejects(
      () => handleCall("subagent_start", { task: "x" }),
      (e: unknown) => (e as SubagentBridgeError).code === "ERR_SUBAGENT_BRIDGE_SPAWN",
    );
  });

  test("subagent_start：sendMessage 抛错 → SubagentBridgeError ERR_SUBAGENT_BRIDGE_SEND（复用路径）", async () => {
    const m = makeMockClient();
    m.mock.sendError = new Error("任务书发送失败");
    setClientFactory(m.factory);
    // 复用路径（session 给）→ 跳过 newSession，sendError 只命中 sendMessage
    await assert.rejects(
      () => handleCall("subagent_start", { task: "x", session: "judge-1" }),
      (e: unknown) => (e as SubagentBridgeError).code === "ERR_SUBAGENT_BRIDGE_SEND",
    );
  });

  test("subagent_status：finished → {status:'finished', output}（finalResponse 读最终输出）", async () => {
    const m = makeMockClient();
    m.mock.status = "finished";
    m.mock.output = "验证结论：trace 证据一致";
    setClientFactory(m.factory);
    const d = await handleCall("subagent_status", { task_id: "judge-mock" }) as Record<string, unknown>;
    assert.equal(d.status, "finished");
    assert.equal(d.output, "验证结论：trace 证据一致");
    assert.equal(d.session_id, "judge-mock");
    assert.ok(m.calls.some((c) => c === "status:judge-mock"), "查壳状态");
    assert.ok(m.calls.some((c) => c === "finalResponse:judge-mock"), "finalResponse 读输出");
  });

  test("subagent_status：running（未完成）→ {status:'running'} 无 output", async () => {
    const m = makeMockClient();
    m.mock.status = "running";
    setClientFactory(m.factory);
    const d = await handleCall("subagent_status", { task_id: "judge-mock" }) as Record<string, unknown>;
    assert.equal(d.status, "running");
    assert.equal(d.session_id, "judge-mock");
    assert.ok(!("output" in d), "running 无 output");
  });

  test("subagent_status：终态非 finished（error）→ {status:'error'}", async () => {
    const m = makeMockClient();
    m.mock.status = "error";
    setClientFactory(m.factory);
    const d = await handleCall("subagent_status", { task_id: "judge-mock" }) as Record<string, unknown>;
    assert.equal(d.status, "error");
    assert.equal(d.session_id, "judge-mock");
  });

  test("subagent_status：status 抛错 → SubagentBridgeError ERR_SUBAGENT_BRIDGE_TRANSPORT", async () => {
    const m = makeMockClient();
    m.mock.statusError = new Error("壳查询失败");
    setClientFactory(m.factory);
    await assert.rejects(
      () => handleCall("subagent_status", { task_id: "judge-mock" }),
      (e: unknown) => (e as SubagentBridgeError).code === "ERR_SUBAGENT_BRIDGE_TRANSPORT",
    );
  });

  test("subagent_status：task_id 缺失/空 → 拒绝", async () => {
    const m = makeMockClient();
    setClientFactory(m.factory);
    for (const args of [{}, { task_id: "" }]) {
      await assert.rejects(() => handleCall("subagent_status", args), /task_id 必填/);
    }
  });

  test("未知工具 → 拒绝（unknown tool）", async () => {
    const m = makeMockClient();
    setClientFactory(m.factory);
    await assert.rejects(() => handleCall("subagent_explode", {}), /unknown tool/);
  });

  // 顺序执行（真正串行——沿用 e2e-mcp 修复判定：立即入队会交错，防全局状态竞态）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  subagent-mcp: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`subagent-mcp: ${failed} failed`);
}
