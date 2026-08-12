// =============================================================================
// 测试：openhands-mcp HTTP JSON API（service 形态，plan 27）
// 方式：起真实 node http server（端口 0 自动分配）+ mock clientFactory 注入
//   （不依赖真实壳/网络）+ fetch 发 POST /api/command 断言契约：
//   goal start 参数透传 / 未知名命令 / 缺参错误 / 非法 body / 未知端点 404
// =============================================================================

import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttpApiServer, type HttpApiServer } from "./http-server.ts";
import { Status, type EngineEvent, type StateSnapshot } from "../openhands-client/index.ts";

/** 假 client（记录调用 + 触发 engine 事件流——recorder 挂载/卸载闭环验证用） */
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
  let current = snap();
  const engineHandlers: Array<(ev: EngineEvent) => void> = [];
  const signalHandlers: Array<(ev: unknown) => void> = [];
  const emitEngine = (ev: EngineEvent): void => {
    for (const h of [...engineHandlers]) h(ev);
  };
  return {
    goalStart: async (opts?: unknown) => {
      calls.push(`goalStart:${JSON.stringify(opts ?? {})}`);
      current = snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
      // 对齐真实 client：state.update（session_id 就绪）先于 emit RUNNING——recorder 收到即 openRun
      emitEngine({ type: "engine.state", from: Status.IDLE, to: Status.RUNNING, at: "2026-08-10T00:00:00.000Z" });
      return current;
    },
    goalStop: async () => {
      calls.push("goalStop");
      current = snap({ execution_status: Status.PAUSED, session_id: "conv-1" });
      emitEngine({ type: "engine.state", from: Status.RUNNING, to: Status.PAUSED, at: "2026-08-10T00:00:00.000Z" });
      return current;
    },
    goalResume: async () => {
      calls.push("goalResume");
      current = snap({ execution_status: Status.RUNNING, session_id: "conv-1" });
      emitEngine({ type: "engine.state", from: Status.PAUSED, to: Status.RUNNING, at: "2026-08-10T00:00:00.000Z" });
      return current;
    },
    finish: async (reason?: string) => {
      calls.push(`finish:${reason ?? ""}`);
      current = snap({ execution_status: Status.FINISHED, session_id: "conv-1" });
      emitEngine({ type: "engine.state", from: Status.RUNNING, to: Status.FINISHED, at: "2026-08-10T00:00:00.000Z" });
      return current;
    },
    cleanup: async () => {
      calls.push("cleanup");
      current = snap({ session_id: "conv-1" });
      emitEngine({ type: "engine.state", from: Status.PAUSED, to: Status.IDLE, at: "2026-08-10T00:00:00.000Z" });
      return current;
    },
    close: async () => {
      calls.push("close");
    },
    status: () => current,
    onEngine: (h: (ev: EngineEvent) => void) => {
      engineHandlers.push(h);
      return () => {};
    },
    onSignal: (h: (ev: unknown) => void) => {
      signalHandlers.push(h);
      return () => {};
    },
    // 测试辅助：模拟壳状态推进（自然完成/清理——验证 goal 会话自动释放）
    emitEngine,
  };
}

type FakeClient = ReturnType<typeof makeFakeClient>;

/** 起 server（端口 0 自动分配）+ 返回 helper（fetchJson / close / 假 client 引用；clientOverrides 注入特定命令失败场景） */
async function startServer(opts: { tracesDir?: string; clientOverrides?: Partial<FakeClient> } = {}): Promise<{
  server: HttpApiServer;
  base: string;
  calls: string[];
  clients: FakeClient[];
  close(): Promise<void>;
}> {
  const calls: string[] = [];
  const clients: FakeClient[] = [];
  // 默认注入临时 tracesDir——防 recorder 落盘污染真实 projectRoot（D:/proj/.mypi）；显式传参由测试自管
  const defaultTracesDir = opts.tracesDir !== undefined ? null : mkdtempSync(join(tmpdir(), "oh-traces-"));
  const server = await startHttpApiServer({
    port: 0,
    stateDir: mkdtempSync(join(tmpdir(), "oh-http-")),
    projectRoot: "D:/proj",
    ...(opts.tracesDir !== undefined
      ? { tracesDir: opts.tracesDir }
      : defaultTracesDir !== null
        ? { tracesDir: defaultTracesDir }
        : {}),
    clientFactory: () => {
      const c = makeFakeClient(calls);
      clients.push(c);
      return { ...c, ...(opts.clientOverrides ?? {}) } as never;
    },
    log: () => {},
  });
  return {
    server,
    base: `http://127.0.0.1:${server.port}`,
    calls,
    clients,
    close: async () => {
      await server.close();
      if (defaultTracesDir !== null) rmSync(defaultTracesDir, { recursive: true, force: true });
    },
  };
}

/** POST /api/command 快捷方式 */
async function postCommand(base: string, name: string, args: Record<string, string>): Promise<{ status: number; body: { status: string; code?: string; data?: unknown } }> {
  const res = await fetch(`${base}/api/command`, {
    method: "POST",
    headers: { "content-type": "application/json", connection: "close" },
    body: JSON.stringify({ name, args }),
  });
  return { status: res.status, body: (await res.json()) as { status: string; code?: string; data?: unknown } };
}

/** 轮询等待条件成立（异步事件如 goal 自然完成释放用） */
async function waitFor(cond: () => boolean, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`waitFor 超时（${ms}ms）: ${what}`);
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
      assert.deepEqual(s.calls, ['goalStart:{"objective":"翻译 README","maxIterations":5}'], "goal start 参数透传 + goal 会话级保活（不 close——plan 32 记录端 B）");
      assert.equal(s.clients.length, 1, "goal start 创建 1 个 goal client（recorder 挂载）");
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

  // ---------------------------------------------------------------------------
  // goal 会话级 client 生命周期（plan 32 记录端 B：start 保活 / stop 释放 / resume 重建 / 自然完成 / close 清理）
  // ---------------------------------------------------------------------------

  test("goal start 保活 → stop 复用同一 client 执行后释放（记录端 B 生命周期）", async () => {
    const s = await startServer();
    try {
      const start = await postCommand(s.base, "goal", { action: "start", objective: "翻译 README" });
      assert.equal(start.body.status, "ok");
      assert.deepEqual(s.calls, ['goalStart:{"objective":"翻译 README"}'], "goal start 保活：不 close（loop 期间事件流持续流入 recorder）");
      assert.equal(s.clients.length, 1, "acquire 创建 1 个 goal client");

      // stop 复用同一 client（不重建）→ 执行后释放（recorder.dispose + client.close）
      const stop = await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(stop.body.status, "ok");
      assert.deepEqual(
        s.calls,
        ['goalStart:{"objective":"翻译 README"}', "goalStop", "close"],
        "goal stop 用 goal client 执行 + 释放",
      );
      assert.equal(s.clients.length, 1, "stop 不新建 client（复用 goal 会话）");
    } finally {
      await s.close();
    }
  });

  test("goal stop 无 goal 会话（http-server 重启后）→ call 级兜底（新建 client + close，04 三审 🔴-2）", async () => {
    const s = await startServer();
    try {
      const stop = await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(stop.body.status, "ok");
      assert.deepEqual(s.calls, ["goalStop", "close"], "无 goal 会话 → call 级 client（命令完成即 close）");
    } finally {
      await s.close();
    }
  });

  test("goal stop 释放后 resume 重建 recorder 并保活（续跑仍可记录）", async () => {
    const s = await startServer();
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "x" });
      await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(s.clients.length, 1, "stop 释放后无 goal 会话");
      const resume = await postCommand(s.base, "goal", { action: "resume" });
      assert.equal(resume.body.status, "ok");
      assert.equal(s.clients.length, 2, "resume 无 goal 会话 → acquire 重建（新 client + recorder）");
      assert.deepEqual(s.calls, ['goalStart:{"objective":"x"}', "goalStop", "close", "goalResume"], "resume 后保活（无 close）");
    } finally {
      await s.close();
    }
  });

  test("goal 自然完成（壳 loop 跑完 → engine.state FINISHED）→ 自动释放 goal client（防保活泄漏）", async () => {
    const s = await startServer();
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "x" });
      assert.ok(!s.calls.includes("close"), "start 后保活");
      // 模拟壳 state_update finished → client 镜像 engine.state FINISHED（goal-session 自然完成监听）
      s.clients[0]!.emitEngine({ type: "engine.state", from: Status.RUNNING, to: Status.FINISHED, at: "2026-08-10T00:00:00.000Z" });
      await waitFor(() => s.calls.includes("close"), 2000, "自然完成自动释放");
      assert.ok(s.calls.includes("close"), "自然完成 → recorder.dispose + client.close");
      // 释放后再操作 → call 级兜底
      const stop = await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(stop.body.status, "ok");
    } finally {
      await s.close();
    }
  });

  test("cleanup 用 goal client 执行后释放（记录端 B 挂载点释放）；无 goal 会话 → call 级", async () => {
    const s = await startServer();
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "x" });
      const cleanup = await postCommand(s.base, "cleanup", {});
      assert.equal(cleanup.body.status, "ok");
      assert.deepEqual(s.calls, ['goalStart:{"objective":"x"}', "cleanup", "close"], "cleanup 用 goal client + 释放");
      assert.equal(s.clients.length, 1, "cleanup 不新建 client");
      // 再次 cleanup（无 goal 会话）→ call 级
      const callsBefore = s.calls.length;
      const cleanup2 = await postCommand(s.base, "cleanup", {});
      assert.equal(cleanup2.body.status, "ok");
      assert.equal(s.calls.length, callsBefore + 2, "无 goal 会话 → call 级（cleanup + close）");
    } finally {
      await s.close();
    }
  });

  test("server.close() → 释放 goal 会话（recorder.dispose + client.close）", async () => {
    const s = await startServer();
    await postCommand(s.base, "goal", { action: "start", objective: "x" });
    await s.close();
    assert.ok(s.calls.includes("close"), "server close 释放 goal client（WS keep-alive 不挂进程）");
  });

  test("goal start → server close → recorder 落盘 run 根 span（记录端 B 挂载/卸载闭环）", async () => {
    const tracesDir = mkdtempSync(join(tmpdir(), "oh-traces-"));
    const s = await startServer({ tracesDir });
    try {
      const start = await postCommand(s.base, "goal", { action: "start", objective: "x" });
      assert.equal(start.body.status, "ok");
      const file = join(tracesDir, "conversation-conv-1.jsonl");
      assert.ok(!existsSync(file), "goal loop 期间 run 根未关（不落盘）");
      await s.close();
      assert.ok(existsSync(file), "recorder dispose 落盘 conversation-conv-1.jsonl");
      const spans = readFileSync(file, "utf-8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { kind: string; traceId: string; status: string });
      assert.equal(spans.length, 1, "run 根 1 条");
      assert.equal(spans[0]!.kind, "run");
      assert.equal(spans[0]!.traceId, "conversation-conv-1", "traceId 用会话 id（recorder 先于 goalStart 创建——session_id 已就绪，非 anonymous）");
    } finally {
      await s.close();
      rmSync(tracesDir, { recursive: true, force: true });
    }
  });

  // ---------------------------------------------------------------------------
  // 对抗式审查回归（🔴-A1 重复 start 不毁活会话 / 🔴-A2 仅成功释放 / 🟡-A4 分支覆盖）
  // ---------------------------------------------------------------------------

  test("重复 goal start（已有 RUNNING 活会话）→ 不毁活会话（call 级兜底，🔴-A1 回归）", async () => {
    const s = await startServer();
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "first" });
      assert.equal(s.clients.length, 1, "首个 goal client 保活");
      // 重复 start：dispatch 前置判断 get() 非 null → call 级兜底（新 client + close），不碰活会话
      const second = await postCommand(s.base, "goal", { action: "start", objective: "second" });
      assert.equal(second.body.status, "ok");
      assert.equal(s.clients.length, 2, "重复 start 走 call 级（独立 client，活会话未被毁）");
      // 活会话仍完好：stop 复用第一个 goal client（clients.length 不变），成功释放
      const stop = await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(stop.body.status, "ok");
      assert.equal(s.clients.length, 2, "stop 复用首个 goal client（未重建）");
      assert.ok(s.calls.includes("close"), "stop 成功释放");
    } finally {
      await s.close();
    }
  });

  test("finish 成功（→FINISHED）释放 goal 会话（🔴-A2 回归：cleanup/finish 分支仅成功释放）", async () => {
    const s = await startServer();
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "x" });
      const fin = await postCommand(s.base, "finish", {});
      assert.equal(fin.body.status, "ok");
      assert.deepEqual(s.calls, ['goalStart:{"objective":"x"}', "finish:", "close"], "finish 成功 → release");
    } finally {
      await s.close();
    }
  });

  test("finish 失败（mock 抛状态断言错误，作用于 RUNNING）→ 不释放活会话，stop 仍可成功释放（🔴-A2 回归）", async () => {
    const s = await startServer({
      clientOverrides: {
        finish: async () => {
          const e = new Error("finish 要求状态 ∈ [STUCK/WAITING]") as Error & { code?: string };
          e.code = "ERR_OPENHANDS_CLIENT_COMMAND";
          throw e;
        },
      },
    });
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "x" });
      const fin = await postCommand(s.base, "finish", {});
      assert.equal(fin.body.status, "error");
      assert.ok(!s.calls.includes("close"), "finish 失败不释放活会话（留给自然完成兜底/下次命令）");
      // 活会话保留且可操作：stop 成功释放
      const stop = await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(stop.body.status, "ok");
      assert.ok(s.calls.includes("close"), "stop 仍可用并释放");
    } finally {
      await s.close();
    }
  });

  test("goal start 校验失败（缺 objective）→ 释放新建 client（无残留，下次 start 可重建）", async () => {
    const s = await startServer();
    try {
      const start = await postCommand(s.base, "goal", { action: "start" });
      assert.equal(start.body.status, "error");
      assert.equal(start.body.code, "ERR_MISSING_GOAL_OBJECTIVE");
      assert.ok(s.calls.includes("close"), "校验失败 → 释放新建 goal client");
      assert.equal(s.clients.length, 1, "释放后无残留");
      // 之后可正常 start（acquire 重新创建）
      const start2 = await postCommand(s.base, "goal", { action: "start", objective: "ok" });
      assert.equal(start2.body.status, "ok");
      assert.equal(s.clients.length, 2, "重建成功并保活");
    } finally {
      await s.close();
    }
  });

  test("goalStart 抛异常（壳不可达）→ 释放新建 client，不泄漏", async () => {
    const s = await startServer({
      clientOverrides: {
        goalStart: async () => {
          throw new Error("壳不可达 ECONNREFUSED");
        },
      },
    });
    try {
      const start = await postCommand(s.base, "goal", { action: "start", objective: "x" });
      assert.equal(start.body.status, "error");
      assert.ok(s.calls.includes("close"), "goalStart 抛错 → 释放新建 client");
      assert.equal(s.clients.length, 1, "无残留");
    } finally {
      await s.close();
    }
  });

  test("goal stop 抛错（壳无响应）→ 不释放活会话（外层 catch 按命令语义，🔴-A2 回归）", async () => {
    const s = await startServer({
      clientOverrides: {
        goalStop: async () => {
          throw new Error("壳无响应");
        },
      },
    });
    try {
      await postCommand(s.base, "goal", { action: "start", objective: "x" });
      const stop = await postCommand(s.base, "goal", { action: "stop" });
      assert.equal(stop.body.status, "error");
      assert.ok(!s.calls.includes("close"), "stop 失败不释放活会话（保留，等待自然完成/下次命令）");
      assert.equal(s.clients.length, 1, "活会话保留");
    } finally {
      await s.close(); // server close 最终释放（防泄漏）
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
