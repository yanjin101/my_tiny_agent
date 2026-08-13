// =============================================================================
// 测试：followup 委派命令（followup_start/followup_status——openhands-mcp 内部托管 followup mcp）
// 从 src/openhands-tools/steer-mcp/steer-mcp.test.ts 迁移（plan 27）：
// 方式改为经 runCli → runCommand → makeClient（mock clientFactory 注入带 sessionOps 的 client）
// 覆盖：help 契约注册 / start spawn·复用·校验·错误码 / status 状态映射·传输错误
// 后端形态验证：ctx.client.sessionOps 直连（newSession/sendMessage/status/finalResponse）
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "../cli.ts";
import { SubagentBridgeError } from "../../openhands-client/index.ts";
import type { OpenHandsClient } from "../../openhands-client/index.ts";

/** mock OpenHandsClient（sessionOps 直通 mock——subagent 操作全走 sessionOps） */
function makeMockClient(): {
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
  options: ReturnType<typeof makeOptions>;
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
  const makeOptions = (callsRef: string[]) => ({
    stateDir: mkdtempSync(join(tmpdir(), "steer-")),
    projectRoot: "D:/proj",
    clientFactory: () => client as never,
    log: () => {},
  });
  return { calls, mock, options: makeOptions(calls) };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 openhands-mcp followup 命令（内部托管 followup mcp）");

  test("help --json 含 followup_start/followup_status（params 契约：task/task_id 必填）", async () => {
    const m = makeMockClient();
    const r = await runCli(["help"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { commands: Array<{ name: string; params: { required?: string[]; properties: Record<string, unknown> } }> };
    const names = d.commands.map((c) => c.name);
    assert.ok(names.includes("followup_start"), "含 followup_start");
    assert.ok(names.includes("followup_status"), "含 followup_status");
    const start = d.commands.find((c) => c.name === "followup_start")!;
    assert.deepEqual(start.params.required, ["task"], "followup_start 必填 task");
    assert.ok(!(start.params.properties["session"] === undefined), "session 可选（有 schema 属性）");
    assert.ok(!(start.params.required as string[]).includes("session"), "session 非必填");
    const status = d.commands.find((c) => c.name === "followup_status")!;
    assert.deepEqual(status.params.required, ["task_id"], "followup_status 必填 task_id");
    assert.ok(!("timeout" in status.params.properties), "schema 无 timeout（plan 24 去挂起，对齐 {task_id} 契约）");
  });

  test("followup_start：无 session → spawn（newSession + sendMessage）即返 task_id=session_id", async () => {
    const m = makeMockClient();
    const r = await runCli(["followup_start", "--task", "子验证：检查 trace 证据"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { status: string; data: { task_id: string; session_id: string } };
    assert.equal(d.status, "ok");
    assert.equal(d.data.task_id, "judge-mock");
    assert.equal(d.data.session_id, "judge-mock");
    assert.ok(m.calls.includes("newSession"), "无 session → spawn");
    assert.ok(m.calls.some((c) => c.startsWith("sendMessage:judge-mock:子验证")), "任务书注入");
    assert.ok(m.calls.includes("close"), "命令完成后 close transport（call 级 client）");
  });

  test("followup_start：有 session → 复用（无 newSession），任务书发到指定会话", async () => {
    const m = makeMockClient();
    const r = await runCli(["followup_start", "--task", "任务书B", "--session", "judge-1"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { data: { task_id: string } };
    assert.equal(d.data.task_id, "judge-1", "复用会话 id 即 task_id");
    assert.ok(!m.calls.includes("newSession"), "复用不 spawn");
    assert.ok(m.calls.some((c) => c.startsWith("sendMessage:judge-1:")), "任务书发到复用会话");
  });

  test("followup_start：task 缺失/空 → ERR_MISSING_FOLLOWUP_TASK", async () => {
    const m = makeMockClient();
    for (const args of [[], ["--task", ""], ["--task", "   "]]) {
      const r = await runCli(["followup_start", ...args], m.options);
      assert.equal(r.exitCode, 1);
      assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_FOLLOWUP_TASK");
    }
  });

  test("followup_start：newSession 抛错 → ERR_SUBAGENT_BRIDGE_SPAWN", async () => {
    const m = makeMockClient();
    m.mock.newSessionError = new Error("壳不可达");
    const r = await runCli(["followup_start", "--task", "x"], m.options);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_SPAWN");
    assert.ok(d.message.includes("spawn"), "错误信息含 spawn 语义");
  });

  test("followup_start：sendMessage 抛错 → ERR_SUBAGENT_BRIDGE_SEND（复用路径）", async () => {
    const m = makeMockClient();
    m.mock.sendError = new Error("任务书发送失败");
    // 复用路径（session 给）→ 跳过 newSession，sendError 只命中 sendMessage
    const r = await runCli(["followup_start", "--task", "x", "--session", "judge-1"], m.options);
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_SUBAGENT_BRIDGE_SEND");
  });

  test("followup_status：finished → {status:'finished', output}（finalResponse 读最终输出）", async () => {
    const m = makeMockClient();
    m.mock.status = "finished";
    m.mock.output = "验证结论：trace 证据一致";
    const r = await runCli(["followup_status", "--task_id", "judge-mock"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { status: string; data: { status: string; output: string; session_id: string } };
    assert.equal(d.status, "ok");
    assert.equal(d.data.status, "finished");
    assert.equal(d.data.output, "验证结论：trace 证据一致");
    assert.equal(d.data.session_id, "judge-mock");
    assert.ok(m.calls.some((c) => c === "status:judge-mock"), "查壳状态");
    assert.ok(m.calls.some((c) => c === "finalResponse:judge-mock"), "finalResponse 读输出");
  });

  test("followup_status：running（未完成）→ {status:'running'} 无 output", async () => {
    const m = makeMockClient();
    m.mock.status = "running";
    const r = await runCli(["followup_status", "--task_id", "judge-mock"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { data: { status: string; session_id: string } };
    assert.equal(d.data.status, "running");
    assert.equal(d.data.session_id, "judge-mock");
    assert.ok(!("output" in d.data), "running 无 output");
  });

  test("followup_status：终态非 finished（error）→ {status:'error'}", async () => {
    const m = makeMockClient();
    m.mock.status = "error";
    const r = await runCli(["followup_status", "--task_id", "judge-mock"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { data: { status: string; session_id: string } };
    assert.equal(d.data.status, "error");
    assert.equal(d.data.session_id, "judge-mock");
  });

  test("followup_status：status 抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT", async () => {
    const m = makeMockClient();
    m.mock.statusError = new Error("壳查询失败");
    const r = await runCli(["followup_status", "--task_id", "judge-mock"], m.options);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { code: string; message: string };
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_TRANSPORT");
    assert.ok(d.message.includes("状态查询失败"), "传输包装语义保留");
  });

  test("followup_status：task_id 缺失/空 → ERR_MISSING_FOLLOWUP_TASK_ID", async () => {
    const m = makeMockClient();
    for (const args of [[], ["--task_id", ""]]) {
      const r = await runCli(["followup_status", ...args], m.options);
      assert.equal(r.exitCode, 1);
      assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_FOLLOWUP_TASK_ID");
    }
  });

  test("followup_start 非法 JSON --json → ERR_OPENHANDS_MCP_INVALID_PARAMS（parseArgs 兜底）", async () => {
    const m = makeMockClient();
    const r = await runCli(["followup_start", "--json", "{bad"], m.options);
    assert.equal(r.exitCode, 1);
    assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_OPENHANDS_MCP_INVALID_PARAMS");
  });

  // 顺序执行（真正串行：逐测试 await，mock 状态完整闭环后才进下一个）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  followup 命令: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`followup 命令: ${failed} failed`);
}

// 主模块执行（run-all.ts --only steer 时直接跑）
if (import.meta.main) {
  run();
}
