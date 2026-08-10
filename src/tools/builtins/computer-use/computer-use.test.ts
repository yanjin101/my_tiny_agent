// =============================================================================
// 测试：goal_control 内置工具（openhands-mcp service 的 goal 命令封装，plan 27）
// 覆盖：start/stop/resume 三路径 → POST /api/command {name:"goal", args} 参数透传
//   + {status:"ok",data} 契约；缺参错误；后端错误透传；连接失败提示。
// mock 全局 fetch（不依赖真实 openhands-mcp service）。
// =============================================================================

import { strict as assert } from "node:assert";

import { goalControlTool } from "./computer-use.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  // 只注册不执行（fn 在末尾顺序 await——不能 test() 内立即入队，
  // 否则多个测试的 fn 在微任务队列交错执行，共享 globalThis.fetch mock 的 restore 竞态残留）
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 tools/builtins/computer-use（goal_control）");

  /** mock fetch：记录请求 + 返回可控响应 */
  const mockFetch = (responses: Array<Record<string, unknown> | Error>) => {
    const calls: Array<{ url: string; init?: { method?: string; body?: string } }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL, init?: { method?: string; body?: string }) => {
      calls.push({ url: String(input), init });
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return {
        ok: true,
        status: 200,
        json: async () => r,
      } as Response;
    }) as typeof fetch;
    return {
      calls,
      restore: () => {
        globalThis.fetch = original;
      },
    };
  };

  const execute = (args: Record<string, unknown>) => goalControlTool.execute(args as never, {} as never);

  test("start → POST {OPENHANDS_MCP_URL}/api/command {name:'goal', args:{action:'start',objective}} + 快照透传", async () => {
    const m = mockFetch([{ status: "ok", data: { execution_status: "running", session_id: "c1" } }]);
    try {
      const r = (await execute({ action: "start", objective: "翻译 README", "max-iterations": 5 })) as {
        data: { execution_status: string };
        isError: boolean;
      };
      assert.equal(r.isError, false);
      assert.equal(r.data.execution_status, "running");
      const call = m.calls[0]!;
      assert.ok(call.url.includes("/api/command"), "走 command 端点");
      assert.ok(call.url.includes("127.0.0.1:8130"), "默认后端 OPENHANDS_MCP_URL:8130");
      const body = JSON.parse(call.init?.body ?? "{}") as { name: string; args: { action: string; objective: string; "max-iterations": string } };
      assert.equal(body.name, "goal", "封装 goal 命令");
      assert.equal(body.args.action, "start");
      assert.equal(body.args.objective, "翻译 README");
      assert.equal(body.args["max-iterations"], "5", "max-iterations 转字符串（goal 命令 flags 语义）");
    } finally {
      m.restore();
    }
  });

  test("stop → args {action:'stop'}（无 objective）", async () => {
    const m = mockFetch([{ status: "ok", data: { execution_status: "paused" } }]);
    try {
      const r = (await execute({ action: "stop" })) as { isError: boolean };
      assert.equal(r.isError, false);
      const body = JSON.parse(m.calls[0]!.init?.body ?? "{}") as { args: Record<string, unknown> };
      assert.equal(body.args.action, "stop");
      assert.ok(!("objective" in body.args), "stop 不传 objective");
    } finally {
      m.restore();
    }
  });

  test("resume → args {action:'resume'}（无 objective）", async () => {
    const m = mockFetch([{ status: "ok", data: { execution_status: "running" } }]);
    try {
      const r = (await execute({ action: "resume" })) as { isError: boolean };
      assert.equal(r.isError, false);
      const body = JSON.parse(m.calls[0]!.init?.body ?? "{}") as { args: Record<string, unknown> };
      assert.equal(body.args.action, "resume");
    } finally {
      m.restore();
    }
  });

  test("start 缺 objective（缺失/空）→ isError + ERR_OPENHANDS_TOOL_GOAL，不发请求", async () => {
    const m = mockFetch([]);
    try {
      for (const args of [{ action: "start" }, { action: "start", objective: "" }, { action: "start", objective: "   " }]) {
        const r = (await execute(args)) as { isError: boolean; data: string };
        assert.equal(r.isError, true);
        assert.ok(r.data.includes("ERR_OPENHANDS_TOOL_GOAL"), "缺参错误码统一 ERR_OPENHANDS_TOOL_GOAL");
        assert.ok(r.data.includes("objective"), "提示缺 objective");
      }
      assert.equal(m.calls.length, 0, "缺参不发请求");
    } finally {
      m.restore();
    }
  });

  test("后端 error → isError + 错误码透传", async () => {
    const m = mockFetch([{ status: "error", code: "ERR_OPENHANDS_CLIENT_COMMAND", message: "非法状态" }]);
    try {
      const r = (await execute({ action: "stop" })) as { isError: boolean; data: string };
      assert.equal(r.isError, true);
      assert.ok(r.data.includes("ERR_OPENHANDS_CLIENT_COMMAND"), "错误码透传");
    } finally {
      m.restore();
    }
  });

  test("service 未起（连接拒绝）→ isError 提示", async () => {
    const m = mockFetch([new Error("fetch failed")]);
    try {
      const r = (await execute({ action: "start", objective: "x" })) as { isError: boolean; data: string };
      assert.equal(r.isError, true);
      assert.ok(r.data.includes("fetch failed") || r.data.includes("连接"), "连接错误提示");
    } finally {
      m.restore();
    }
  });

  // 顺序执行（真正串行：逐测试 await，mockFetch→execute→restore 完整闭环后才进下一个）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  goal_control tool: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}
