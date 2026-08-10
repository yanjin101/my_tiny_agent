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
      list: async () => {
        calls.push("list");
        return [
          { sessionId: "brain-1", executionStatus: "running", title: "大脑", createdAt: "2026-08-10T00:00:00Z" },
          { sessionId: "cb-1", executionStatus: "running", title: "屏幕 workflow", createdAt: "2026-08-10T00:00:01Z" },
        ];
      },
      sessionEvents: async (opts?: { sessionId: string; limit?: number }) => {
        calls.push(`sessionEvents:${JSON.stringify(opts ?? {})}`);
        return [{ kind: "ConversationStateUpdateEvent", key: "execution_status", value: { execution_status: "running" } }];
      },
    };
    return { client, calls, triggerEngine };
  };

  const makeServe = async (opts?: { watchdogMs?: number; staticDir?: string; shellBaseUrl?: string }) => {
    const fake = makeFakeClient();
    const serve = await startServe({
      stateDir: mkdtempSync(join(tmpdir(), "serve-")),
      port: 0,
      eventTimeoutMs: 300, // 短超时测试长轮询
      ...(opts?.watchdogMs !== undefined ? { watchdogMs: opts.watchdogMs } : {}),
      ...(opts?.staticDir !== undefined ? { staticDir: opts.staticDir } : {}),
      ...(opts?.shellBaseUrl !== undefined ? { shellBaseUrl: opts.shellBaseUrl } : {}),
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

  test("观测面板：静态托管（D2 收编——观测页归本项目 serve）", async () => {
    // 临时静态目录：放一个占位 html，断言 serve 托管 + 注入 SHELL_BASE_URL
    const staticDir = mkdtempSync(join(tmpdir(), "serve-static-"));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(staticDir, "dash.html"), "<!DOCTYPE html><html><head></head><body>dash</body></html>", "utf-8");
    const { serve } = await makeServe({ staticDir });
    const res = await fetch(`${serve.baseUrl}/static/dash.html`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes("dash"), "静态文件内容可读");
    assert.ok(text.includes("window.SHELL_BASE_URL"), "观测页注入壳 baseUrl（WS 直连目标）");
    assert.ok(text.includes("http://127.0.0.1:8000"), "默认壳 baseUrl 注入");
    // 路径穿越防护：../ 逃逸 → 404
    const escape = await fetch(`${serve.baseUrl}/static/../serve.test.ts`);
    assert.equal(escape.status, 404, "路径穿越应被拦截");
    // 目录请求（无文件名）→ 404 不崩进程（EISDIR 防护，审查 🔴-1）
    const dirRes = await fetch(`${serve.baseUrl}/static/`);
    assert.equal(dirRes.status, 404, "目录请求应 404（不 readFileSync 目录）");
    // serve 仍存活（进程未因目录请求崩溃）
    const alive = await fetch(`${serve.baseUrl}/api/status`);
    assert.equal(alive.status, 200, "目录请求后 serve 仍响应（进程未崩）");
    await serve.close();
  });

  test("观测面板：shellBaseUrl 注入转义（</script> 逃逸防护，审查 🟡-2）", async () => {
    const staticDir = mkdtempSync(join(tmpdir(), "serve-static-"));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(staticDir, "dash.html"), "<!DOCTYPE html><html><head></head><body>dash</body></html>", "utf-8");
    // 恶意 shellBaseUrl：含 </script> 逃逸载荷——注入必须转义为 \u003c/\u003e（JSON 转义），否则同源 XSS
    const evil = "http://x</script><script>alert(1)</script>";
    const { serve } = await makeServe({ staticDir, shellBaseUrl: evil });
    const res = await fetch(`${serve.baseUrl}/static/dash.html`);
    const text = await res.text();
    assert.ok(text.includes("\\u003c/script\\u003e"), "< 应转义为 \\u003c（防 </script> 逃逸）");
    assert.ok(!text.includes(`"${evil}"`), "恶意值不应以裸形式注入");
    assert.ok(!text.includes("</script><script>alert(1)</script>"), "无未转义脚本逃逸");
    await serve.close();
  });

  test("观测面板：limit 非法参数 → 400（不静默空/绕过上限，审查 🟡-1）", async () => {
    const { serve } = await makeServe();
    for (const bad of ["abc", "-5", "0"]) {
      const res = await fetch(`${serve.baseUrl}/api/sessions?limit=${bad}`);
      assert.equal(res.status, 400, `limit=${bad} 应 400`);
      const d = (await res.json()) as { ok: boolean };
      assert.equal(d.ok, false);
    }
    const ev = await fetch(`${serve.baseUrl}/api/sessions/brain-1/events?limit=abc`);
    assert.equal(ev.status, 400, "events limit=abc 应 400");
    // 合法 limit 正常
    const ok = await fetch(`${serve.baseUrl}/api/sessions?limit=5`);
    assert.equal(ok.status, 200, "limit=5 正常");
    await serve.close();
  });

  test("观测面板：GET /api/sessions → 会话列表（消费层端点，投影壳 conversations/search）", async () => {
    const { serve, calls } = await makeServe();
    const res = await fetch(`${serve.baseUrl}/api/sessions?limit=20`);
    const d = (await res.json()) as { ok: boolean; sessions: Array<{ id: string; execution_status: string; title: string }> };
    assert.equal(d.ok, true);
    assert.equal(d.sessions.length, 2, "两会话（大脑 + 小脑）");
    assert.ok(calls.includes("list"), "走 client.list()（消费层调壳）");
    assert.equal(d.sessions[0]!.id, "brain-1");
    assert.equal(d.sessions[0]!.execution_status, "running");
    assert.equal(d.sessions[0]!.title, "大脑", "投影保留观测页依赖字段");
    await serve.close();
  });

  test("观测面板：GET /api/sessions/{id}/events → 历史事件（投影壳 events/search）", async () => {
    const { serve, calls } = await makeServe();
    const res = await fetch(`${serve.baseUrl}/api/sessions/brain-1/events?limit=100`);
    const d = (await res.json()) as { ok: boolean; items: unknown[] };
    assert.equal(d.ok, true);
    assert.ok(Array.isArray(d.items) && d.items.length >= 1, "返回历史事件数组");
    assert.ok(calls.some((c) => c.startsWith("sessionEvents:")), "走 client.sessionEvents()");
    assert.ok(calls.some((c) => c.includes("brain-1")), "会话 id 透传");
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
