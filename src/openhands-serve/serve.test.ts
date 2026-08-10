// =============================================================================
// 测试：大脑介入通道（serve HTTP）
// 覆盖（plan 验收标准）：
//   1 状态查询：GET /api/status 无副作用
//   2 命令执行面：决策矩阵命令经 /api/command 分发（mock client 断言，9 命令 + 未知 404）
//   3 事件推送通道：command run 后 events 长轮询返回 engine.state（缓冲增量）
//   4 长轮询：无新事件等超时返回空；有事件即时返回
//   5 看门狗混合触发：静默到阈值兜底返回；事件到达立即返回（不被延后）
// 起真实 HTTP serve（port 0）+ fetch 断言。
// 移植自参考源 openhand_service/serve.test.ts（参考源 = MYPI_REF），假 client 补 abort。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startServe, type ServeServer } from "./serve.ts";
import { Status } from "../openhands-client/index.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  // 只注册不执行（末尾顺序 await——沿用 computer-use.test.ts 修复判定：
  // test() 内 Promise.resolve().then(fn) 立即入队会导致多个测试 fn 在微任务队列
  // 交错执行；serve 测试当前无共享全局状态（每 test 独立 serve port 0 + 独立 tmpdir）
  // 恰好安全，但统一模式防未来加入共享 mock/全局状态时重蹈覆辙——2026-08-08 agent-9 🟡-1）
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 openhands-serve (大脑介入通道)");

  /** 假 client（记录命令 + onEngine/onSignal 注册 + 可触发引擎事件） */
  const makeFakeClient = () => {
    const calls: string[] = [];
    let engineHandler: ((e: { type: string; at?: string }) => void) | null = null;
    let signalHandler: ((e: { type: string; at?: string }) => void) | null = null;
    const triggerEngine = (type: string) => engineHandler?.({ type, at: new Date().toISOString() });
    const client = {
      onEngine: (h: (e: { type: string; at?: string }) => void) => {
        engineHandler = h;
        // 对齐 OpenHandsClient 接口：返回退订函数（serve.close() 会调用，2026-08-08 agent-9 防泄漏）
        return () => {
          if (engineHandler === h) engineHandler = null;
        };
      },
      onSignal: (h: (e: { type: string; at?: string }) => void) => {
        signalHandler = h;
        return () => {
          if (signalHandler === h) signalHandler = null;
        };
      },
      run: async (opts?: unknown) => {
        calls.push(`run:${JSON.stringify(opts ?? {})}`);
        triggerEngine("engine.state");
        return { execution_status: Status.RUNNING, session_id: "c1", workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      resume: async (opts?: unknown) => {
        calls.push(`resume:${JSON.stringify(opts ?? {})}`);
        return { execution_status: Status.RUNNING, session_id: "c1", workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      pause: async () => {
        calls.push("pause");
        return { execution_status: Status.PAUSED, session_id: "c1", workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      interrupt: async () => {
        calls.push("interrupt");
        return { execution_status: Status.PAUSED, session_id: "c1", workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      abort: async () => {
        calls.push("abort");
        return { execution_status: Status.IDLE, session_id: null, workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      confirm: async (opts?: unknown) => {
        calls.push(`confirm:${JSON.stringify(opts ?? {})}`);
        return { execution_status: Status.RUNNING, session_id: "c1", workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      finish: async (reason?: string) => {
        calls.push(`finish:${reason ?? ""}`);
        return { execution_status: Status.FINISHED, session_id: "c1", workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      cleanup: async () => {
        calls.push("cleanup");
        return { execution_status: Status.IDLE, session_id: null, workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
      close: async () => {
        // serve.close() 释放 transport 连接（2026-08-10 审查 🟡-2 补）
        calls.push("close");
      },
      status: () => {
        calls.push("status");
        return { execution_status: Status.IDLE, session_id: null, workflow_ref: null, stage: null, escalation: null, updated_at: 1 };
      },
    };
    return { client, calls, triggerEngine };
  };

  const makeServe = async (opts?: { watchdogMs?: number }) => {
    const fake = makeFakeClient();
    const serve = await startServe({
      stateDir: mkdtempSync(join(tmpdir(), "serve-")),
      port: 0,
      eventTimeoutMs: 300, // 短超时测试长轮询
      ...(opts?.watchdogMs !== undefined ? { watchdogMs: opts.watchdogMs } : {}),
      clientFactory: () => fake.client as never,
      log: () => {},
    });
    return { serve, ...fake };
  };

  test("GET /api/status → 快照（无副作用）", async () => {
    const { serve } = await makeServe();
    const res = await fetch(`${serve.baseUrl}/api/status`);
    const d = (await res.json()) as { ok: boolean; data: { execution_status: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.execution_status, Status.IDLE);
    await serve.close();
  });

  test("POST /api/command run → 执行 + 快照返回", async () => {
    const { serve } = await makeServe();
    const res = await fetch(`${serve.baseUrl}/api/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "run", args: { workflow: "wf.md" } }),
    });
    const d = (await res.json()) as { ok: boolean; data: { execution_status: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.execution_status, Status.RUNNING);
    await serve.close();
  });

  test("POST /api/command 未知命令 → ERR_OPENHANDS_SERVE_UNKNOWN_CMD", async () => {
    const { serve } = await makeServe();
    const res = await fetch(`${serve.baseUrl}/api/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "frobnicate" }),
    });
    assert.equal(res.status, 404);
    const d = (await res.json()) as { ok: boolean; code: string };
    assert.equal(d.code, "ERR_OPENHANDS_SERVE_UNKNOWN_CMD");
    await serve.close();
  });

  test("GET /api/events 长轮询：无事件 → 超时返回空；有事件 → 即时返回", async () => {
    const { serve, triggerEngine } = await makeServe();
    // 先无事件长轮询（timeout 300ms）
    const t0 = Date.now();
    const res1 = await fetch(`${serve.baseUrl}/api/events?after=0&timeout=300`);
    const d1 = (await res1.json()) as { ok: boolean; events: unknown[]; next_seq: number };
    assert.equal(d1.events.length, 0, "无事件返回空");
    assert.ok(Date.now() - t0 >= 250, `等待超时（${Date.now() - t0}ms ≥ 300ms 预算内）`);
    // 触发事件 → 带 after 长轮询即时返回
    triggerEngine("engine.state");
    const res2 = await fetch(`${serve.baseUrl}/api/events?after=${d1.next_seq}&timeout=3000`);
    const d2 = (await res2.json()) as { ok: boolean; events: Array<{ type: string }>; next_seq: number };
    assert.ok(d2.events.length >= 1, "有事件即时返回");
    assert.equal(d2.events[0]!.type, "engine.state");
    assert.ok(d2.next_seq > d1.next_seq, "seq 前进");
    await serve.close();
  });

  test("看门狗：静默到阈值 → 兜底返回；事件到达 → 立即返回（不被看门狗提前/延后）", async () => {
    // 态 1：静默兜底——请求超时 2s，但 watchdogMs=200 → 200ms 就强制返回（兜底唤醒）
    const { serve } = await makeServe({ watchdogMs: 200 });
    const t0 = Date.now();
    const res1 = await fetch(`${serve.baseUrl}/api/events?after=0&timeout=2000`);
    const d1 = (await res1.json()) as { ok: boolean; events: unknown[] };
    const elapsed1 = Date.now() - t0;
    assert.ok(elapsed1 >= 150 && elapsed1 < 1500, `看门狗应在请求超时前兜底返回（实测 ${elapsed1}ms）`);
    assert.ok(d1.ok, "看门狗兜底返回 ok");
    await serve.close();

    // 态 2：事件驱动——挂请求后触发事件 → 立即返回（远早于看门狗 200ms）
    const { serve: s2, triggerEngine } = await makeServe({ watchdogMs: 2000 });
    const req2 = fetch(`${s2.baseUrl}/api/events?after=0&timeout=5000`);
    await new Promise((r) => setTimeout(r, 80));
    triggerEngine("engine.state");
    const t2 = Date.now();
    const d2 = (await (await req2).json()) as { ok: boolean; events: Array<{ type: string }> };
    const elapsed2 = Date.now() - t2;
    assert.ok(d2.events.length >= 1, "事件驱动即时返回");
    assert.equal(d2.events[0]!.type, "engine.state");
    assert.ok(elapsed2 < 1500, `事件应立即唤醒（实测 ${elapsed2}ms），不被看门狗延后`);
    await s2.close();
  });

  test("命令执行面：决策矩阵命令全部可经 /api/command 分发（9 命令）", async () => {
    const { serve, calls } = await makeServe();
    const probe = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await fetch(`${serve.baseUrl}/api/command`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, args }),
      });
      return res.status;
    };
    assert.equal(await probe("run", { workflow: "wf" }), 200);
    assert.equal(await probe("resume", { instruction: "继续" }), 200);
    assert.equal(await probe("pause"), 200);
    assert.equal(await probe("interrupt"), 200);
    assert.equal(await probe("abort"), 200);
    assert.equal(await probe("confirm", { instruction: "好" }), 200);
    assert.equal(await probe("finish", { reason: "中止" }), 200);
    assert.equal(await probe("cleanup"), 200);
    assert.equal(await probe("status"), 200);
    assert.ok(calls.includes("run:{\"workflowRef\":\"wf\"}"), "run 参数透传 workflowRef");
    assert.ok(calls.includes("resume:{\"instruction\":\"继续\"}"), "resume 参数透传 instruction");
    assert.ok(calls.includes("confirm:{\"instruction\":\"好\"}"), "confirm 参数透传 instruction");
    assert.ok(calls.includes("finish:中止"), "finish 参数透传 reason");
    await serve.close();
  });

  // ---------------------------------------------------------------------------

  // 顺序执行（真正串行：逐测试 await，起 serve → 断言 → close 完整闭环后才进下一个）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  serve: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}
