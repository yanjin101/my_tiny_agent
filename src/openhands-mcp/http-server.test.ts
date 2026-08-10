// =============================================================================
// 测试：openhands-mcp HTTP JSON API（service 形态，plan 27）
// 方式：起真实 node http server（端口 0 自动分配）+ mock clientFactory 注入
//   （不依赖真实壳/网络）+ fetch 发 POST /api/command 断言契约：
//   goal start 参数透传 / 未知名命令 / 缺参错误 / 非法 body / 未知端点 404
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpApiServer, type HttpApiServer } from "./http-server.ts";
import { Status, type StateSnapshot } from "../openhands-client/index.ts";

/** 假 client（记录 goalStart 调用 + 返回可控快照；goal 命令面无需 sessionOps） */
function makeFakeClient(calls: string[]) {
  const snap = (over: Partial<StateSnapshot> = {}): StateSnapshot => ({
    version: 1,
    execution_status: Status.IDLE,
    session_id: null,
    workflow_ref: null,
    stage: null,
    checkpoint: null,
    escalation: null,
    updated_at: "2026-08-10T00:00:00.000Z",
    ...over,
  });
  return {
    goalStart: async (opts?: unknown) => {
      calls.push(`goalStart:${JSON.stringify(opts ?? {})}`);
      return snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
    },
    goalStop: async () => {
      calls.push("goalStop");
      return snap({ execution_status: Status.PAUSED, session_id: "conv-1" });
    },
    close: async () => {
      calls.push("close");
    },
  };
}

/** 起 server（端口 0 自动分配）+ 返回 helper（fetchJson / 关闭） */
async function startServer(): Promise<{ server: HttpApiServer; base: string; calls: string[]; close(): Promise<void> }> {
  const calls: string[] = [];
  const server = await startHttpApiServer({
    port: 0,
    stateDir: mkdtempSync(join(tmpdir(), "oh-http-")),
    projectRoot: "D:/proj",
    clientFactory: () => makeFakeClient(calls) as never,
    log: () => {},
  });
  return {
    server,
    base: `http://127.0.0.1:${server.port}`,
    calls,
    close: async () => { await server.close(); },
  };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 openhands-mcp HTTP JSON API（service 形态）");

  test("POST /api/command {name:'goal', args:{action:'start',objective,...}} → {status:'ok',data} + 参数透传", async () => {
    const s = await startServer();
    try {
      const res = await fetch(`${s.base}/api/command`, {
        method: "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: JSON.stringify({ name: "goal", args: { action: "start", objective: "翻译 README", "max-iterations": "5" } }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { status: string; data: { execution_status: string; session_id: string } };
      assert.equal(body.status, "ok");
      assert.equal(body.data.execution_status, Status.RUNNING);
      assert.equal(body.data.session_id, "conv-1");
      assert.deepEqual(s.calls, ['goalStart:{"objective":"翻译 README","maxIterations":5}', "close"], "goal start 参数透传 + call 级 client close");
    } finally {
      await s.close();
    }
  });

  test("POST /api/command {name:'goal', args:{action:'stop'}} → goalStop 路由", async () => {
    const s = await startServer();
    try {
      const res = await fetch(`${s.base}/api/command`, {
        method: "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: JSON.stringify({ name: "goal", args: { action: "stop" } }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { status: string };
      assert.equal(body.status, "ok");
    } finally {
      await s.close();
    }
  });

  test("未知名命令 → {status:'error', code:'ERR_OPENHANDS_MCP_UNKNOWN_CMD'}（HTTP 200 业务错误）", async () => {
    const s = await startServer();
    try {
      const res = await fetch(`${s.base}/api/command`, {
        method: "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: JSON.stringify({ name: "bogus", args: {} }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { status: string; code: string };
      assert.equal(body.status, "error");
      assert.equal(body.code, "ERR_OPENHANDS_MCP_UNKNOWN_CMD");
    } finally {
      await s.close();
    }
  });

  test("缺参（goal start 无 objective）→ {status:'error', code:'ERR_MISSING_GOAL_OBJECTIVE'}", async () => {
    const s = await startServer();
    try {
      const res = await fetch(`${s.base}/api/command`, {
        method: "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: JSON.stringify({ name: "goal", args: { action: "start" } }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { status: string; code: string };
      assert.equal(body.status, "error");
      assert.equal(body.code, "ERR_MISSING_GOAL_OBJECTIVE");
    } finally {
      await s.close();
    }
  });

  test("非法 body（非 JSON / 缺 name / name 非字符串）→ ERR_OPENHANDS_MCP_INVALID_PARAMS", async () => {
    const s = await startServer();
    try {
      for (const body of ["{bad", JSON.stringify({ args: {} }), JSON.stringify({ name: 42, args: {} })]) {
        const res = await fetch(`${s.base}/api/command`, {
          method: "POST",
          headers: { "content-type": "application/json", connection: "close" },
          body,
        });
        assert.equal(res.status, 200);
        const b = (await res.json()) as { status: string; code: string };
        assert.equal(b.status, "error");
        assert.equal(b.code, "ERR_OPENHANDS_MCP_INVALID_PARAMS");
      }
    } finally {
      await s.close();
    }
  });

  test("未知端点/方法 → 404 + ERR_OPENHANDS_MCP_UNKNOWN_CMD", async () => {
    const s = await startServer();
    try {
      const res = await fetch(`${s.base}/nope`, { method: "GET", headers: { connection: "close" } });
      assert.equal(res.status, 404);
      const body = (await res.json()) as { status: string; code: string };
      assert.equal(body.status, "error");
      assert.equal(body.code, "ERR_OPENHANDS_MCP_UNKNOWN_CMD");
    } finally {
      await s.close();
    }
  });

  // 顺序执行（真正串行：逐测试 await，server 起/关完整闭环后才进下一个）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  http-server: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`http-server: ${failed} failed`);
}

// 主模块执行（run-all.ts --only http 时直接跑）
if (import.meta.main) {
  run();
}
