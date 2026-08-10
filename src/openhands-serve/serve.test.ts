// =============================================================================
// 测试：大脑介入通道（serve HTTP）
// 覆盖（plan 验收标准）：
//   1 状态查询：GET /api/status 无副作用
//   2 命令执行面：决策矩阵命令经 /api/command 分发（mock client 断言，9 命令 + 未知 404）
//   3 事件推送通道：command run 后 events 长轮询返回 engine.state（缓冲增量）
//   4 长轮询：无新事件等超时返回空；有事件即时返回
//   5 看门狗混合触发：静默到阈值兜底返回；事件到达立即返回（不被延后）
//   6 监督端点（plan 22 subagent-bridge）：POST /api/steer/check——mock sessionOps →
//     有提醒 {reminder} / 无提醒（无字段）/ session 复用（resume）/ 自定义任务书 /
//     会话终态 error → ERR_SUBAGENT_BRIDGE_SESSION_ERROR / 复用陈旧旧结论不被当本次产出（🟡-2）
//   7 监督桥 bash（plan 24 v2）：轮询模式（多 task_id 定时轮询 GET /api/subagent/{task_id}——
//     running 继续 / finished 有输出 → 提醒 + 重启提醒行 / 空输出不打扰 / error 输出错误，
//     处理完一个继续下一个）+ 检查模式（--check：有提醒 / 无提醒空输出 / 错误 / 会话复用——
//     第一次 spawn 记录 session 文件，后续复用 body.session）
// 起真实 HTTP serve（port 0）+ fetch 断言。
// 移植自参考源 openhand_service/serve.test.ts（参考源 = MYPI_REF），假 client 补 abort。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

import { DEFAULT_STEER_TASK, startServe, type ServeServer } from "./serve.ts";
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

  /** 假 client（记录命令 + onEngine/onSignal 注册 + 可触发引擎事件 + 监督会话 mock） */
  const makeFakeClient = () => {
    const calls: string[] = [];
    let engineHandler: ((e: { type: string; at?: string }) => void) | null = null;
    let signalHandler: ((e: { type: string; at?: string }) => void) | null = null;
    const triggerEngine = (type: string) => engineHandler?.({ type, at: new Date().toISOString() });
    /** 监督会话 mock（POST /api/steer/check 用——测试可配置输出/状态/抛错） */
    const steerMock = {
      finalResponse: "", // 本次产出（sendMessage 后轮询读）
      prevFinalResponse: "", // 复用路径历史旧结论（sendMessage 前读；默认空 = 无历史）
      status: "finished" as string,
      throwError: null as Error | null,
      sent: false, // sendMessage 已发（finalResponse 区分前后——🟡-2 prevOutput 基线）
    };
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
      // 监督会话直通（POST /api/steer/check 走 runSubagent——openhands-client 骨架，plan 22）
      sessionOps: {
        newSession: async (opts?: { cwd?: string }) => {
          calls.push(`sessionOps.newSession:${JSON.stringify(opts ?? {})}`);
          if (steerMock.throwError) throw steerMock.throwError;
          return { sessionId: "steer-mock" };
        },
        sendMessage: async (sid: string, content: string) => {
          // 任务书完整记录（新任务书含证据软约束 >50 字符——截断 50 会截断断言串，2026-08-10 plan 24）
          calls.push(`sessionOps.sendMessage:${sid}:${content.slice(0, 200)}`);
          if (steerMock.throwError) throw steerMock.throwError;
          steerMock.sent = true;
          return { ok: true };
        },
        finalResponse: async () => {
          calls.push("sessionOps.finalResponse");
          if (steerMock.throwError) throw steerMock.throwError;
          // 🟡-2 mock 区分前后：sendMessage 前读 = 历史旧结论（prevOutput 基线），后读 = 本次产出
          return { response: steerMock.sent ? steerMock.finalResponse : steerMock.prevFinalResponse };
        },
        status: async (sid: string) => {
          calls.push(`sessionOps.status:${sid}`);
          if (steerMock.throwError) throw steerMock.throwError;
          return { sessionId: sid, executionStatus: steerMock.status, title: null };
        },
      },
    };
    return { client, calls, triggerEngine, steerMock };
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
  // 监督端点（plan 22 subagent-bridge：POST /api/steer/check）
  // mock sessionOps（steerMock）→ 有/无提醒 + session 复用 + 自定义任务书 + 终态 error
  // ---------------------------------------------------------------------------

  const postSteerCheck = (baseUrl: string, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/api/steer/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  test("监督端点：有提醒 → {reminder, steer_session}（spawn + 默认任务书 + 轮询 + 提醒解析）", async () => {
    const { serve, calls, steerMock } = await makeServe();
    steerMock.finalResponse = "检测到越界：未遵守 self-discipline 纪律";
    const res = await postSteerCheck(serve.baseUrl, {});
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { reminder: string; steer_session: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.reminder, "检测到越界：未遵守 self-discipline 纪律");
    assert.equal(d.data.steer_session, "steer-mock");
    assert.ok(calls.some((c) => c.startsWith("sessionOps.newSession")), "无 session → spawn 监督者会话");
    assert.ok(
      calls.some((c) => c.startsWith(`sessionOps.sendMessage:steer-mock:${DEFAULT_STEER_TASK}`)),
      "默认监督任务书注入",
    );
    assert.ok(calls.some((c) => c.startsWith("sessionOps.status")), "轮询结论到 finished");
    await serve.close();
  });

  test("监督端点：无提醒（空输出）→ 无 reminder 字段（不打扰）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.finalResponse = "";
    const res = await postSteerCheck(serve.baseUrl, {});
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { steer_session: string } };
    assert.equal(d.ok, true);
    assert.ok(!("reminder" in d.data), "空输出 = 无提醒（不返回 reminder 字段）");
    assert.equal(d.data.steer_session, "steer-mock");
    await serve.close();
  });

  test("监督端点：session 复用（resume——无 newSession，任务书发到指定会话）", async () => {
    const { serve, calls, steerMock } = await makeServe();
    steerMock.finalResponse = "提醒：注意行为边界";
    const res = await postSteerCheck(serve.baseUrl, { session: "steer-1" });
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { steer_session: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.steer_session, "steer-1");
    assert.ok(!calls.some((c) => c.startsWith("sessionOps.newSession")), "复用不 spawn");
    assert.ok(calls.some((c) => c.startsWith("sessionOps.sendMessage:steer-1:")), "任务书发到复用会话");
    await serve.close();
  });

  test("监督端点：复用会话陈旧旧结论不被当本次产出（🟡-2：prevFinalResponse ≠ finalResponse → 返回新产出）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.prevFinalResponse = "上次的旧提醒（历史结论）";
    steerMock.finalResponse = "本次新提醒";
    const res = await postSteerCheck(serve.baseUrl, { session: "steer-1" });
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { reminder: string; steer_session: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.reminder, "本次新提醒", "返回本次产出，不是 sendMessage 前读到的历史旧结论");
    assert.equal(d.data.steer_session, "steer-1");
    await serve.close();
  });

  test("监督端点：自定义任务书（body.task 覆盖默认）", async () => {
    const { serve, calls, steerMock } = await makeServe();
    steerMock.finalResponse = "x";
    const custom = "你是监督者。自定义任务书（检查行为边界）。";
    await postSteerCheck(serve.baseUrl, { task: custom });
    const sendCall = calls.find((c) => c.startsWith("sessionOps.sendMessage:"));
    assert.ok(sendCall !== undefined, "任务书已发送");
    assert.ok(sendCall!.includes(custom), "自定义任务书内容透传");
    await serve.close();
  });

  test("监督端点：会话终态 error → ERR_SUBAGENT_BRIDGE_SESSION_ERROR（提前返回不空等）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.status = "error";
    const res = await postSteerCheck(serve.baseUrl, {});
    assert.equal(res.status, 400);
    const d = (await res.json()) as { ok: boolean; code: string; message: string };
    assert.equal(d.ok, false);
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_SESSION_ERROR");
    assert.ok(d.message.includes("error"), "消息带终态状态");
    await serve.close();
  });

  test("监督端点：旧路径 /api/judge/check 404（plan 25 验收标准 1——judge 词归还验证裁决，监督语义独立为 steer）", async () => {
    const { serve } = await makeServe();
    const res = await fetch(`${serve.baseUrl}/api/judge/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 404, "旧 judge 监督路径不再存在（防未来手滑加回别名）");
    const d = (await res.json()) as { ok: boolean; code: string };
    assert.equal(d.ok, false);
    assert.equal(d.code, "ERR_OPENHANDS_SERVE_NOT_FOUND");
    await serve.close();
  });

  // ---------------------------------------------------------------------------
  // 异步 subagent 端点（plan 23 brain-subagent：POST /api/subagent/start + GET /api/subagent/{task_id}）
  // mock sessionOps（steerMock）→ start 即返 task_id / 查询 finished→output / running / error / 传输错误
  // ---------------------------------------------------------------------------

  const postSubagentStart = (baseUrl: string, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/api/subagent/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  test("subagent start：无 session → spawn（newSession + sendMessage）即返 task_id=session_id", async () => {
    const { serve, calls } = await makeServe();
    const res = await postSubagentStart(serve.baseUrl, { task: "子验证：检查 trace 证据" });
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { task_id: string; session_id: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.task_id, "steer-mock", "task_id = session_id（壳会话）");
    assert.equal(d.data.session_id, "steer-mock");
    assert.ok(calls.some((c) => c.startsWith("sessionOps.newSession")), "无 session → spawn");
    assert.ok(
      calls.some((c) => c.startsWith("sessionOps.sendMessage:steer-mock:子验证")),
      "任务书注入",
    );
    await serve.close();
  });

  test("subagent start：有 session → 复用（无 newSession），任务书发到指定会话", async () => {
    const { serve, calls } = await makeServe();
    const res = await postSubagentStart(serve.baseUrl, { task: "任务书B", session: "steer-1" });
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { task_id: string } };
    assert.equal(d.data.task_id, "steer-1", "复用会话 id 即 task_id");
    assert.ok(!calls.some((c) => c.startsWith("sessionOps.newSession")), "复用不 spawn");
    assert.ok(calls.some((c) => c.startsWith("sessionOps.sendMessage:steer-1:")), "任务书发到复用会话");
    await serve.close();
  });

  test("subagent start：task 缺失/空 → 400 ERR_OPENHANDS_SERVE_SUBAGENT_TASK", async () => {
    const { serve } = await makeServe();
    for (const body of [{}, { task: "" }, { task: "   " }]) {
      const res = await postSubagentStart(serve.baseUrl, body);
      assert.equal(res.status, 400, `task=${JSON.stringify(body)} 应 400`);
      const d = (await res.json()) as { ok: boolean; code: string };
      assert.equal(d.ok, false);
      assert.equal(d.code, "ERR_OPENHANDS_SERVE_SUBAGENT_TASK");
    }
    await serve.close();
  });

  test("subagent start：newSession 抛错 → ERR_SUBAGENT_BRIDGE_SPAWN（错误码原样透传）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.throwError = new Error("壳不可达");
    const res = await postSubagentStart(serve.baseUrl, { task: "x" });
    assert.equal(res.status, 400);
    const d = (await res.json()) as { ok: boolean; code: string; message: string };
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_SPAWN");
    assert.ok(d.message.includes("壳不可达"), "透传原始错误信息");
    await serve.close();
  });

  test("subagent start：sendMessage 抛错 → ERR_SUBAGENT_BRIDGE_SEND", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.throwError = new Error("任务书发送失败");
    // 复用路径（session 给）→ 跳过 newSession，throwError 只命中 sendMessage
    const res = await postSubagentStart(serve.baseUrl, { task: "x", session: "steer-1" });
    assert.equal(res.status, 400);
    const d = (await res.json()) as { ok: boolean; code: string };
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_SEND");
    await serve.close();
  });

  const getSubagent = (baseUrl: string, taskId: string) => fetch(`${baseUrl}/api/subagent/${taskId}`);

  test("subagent 查询：finished → {status:'finished', output}（finalResponse 读最终输出）", async () => {
    const { serve, steerMock, calls } = await makeServe();
    steerMock.status = "finished";
    steerMock.sent = true; // 模拟 sendMessage 已发（mock finalResponse 区分前后）
    steerMock.finalResponse = "验证结论：trace 证据一致";
    const res = await getSubagent(serve.baseUrl, "steer-mock");
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { status: string; output?: string; session_id: string } };
    assert.equal(d.ok, true);
    assert.equal(d.data.status, "finished");
    assert.equal(d.data.output, "验证结论：trace 证据一致");
    assert.equal(d.data.session_id, "steer-mock");
    assert.ok(calls.some((c) => c === "sessionOps.status:steer-mock"), "查壳状态");
    assert.ok(calls.some((c) => c === "sessionOps.finalResponse"), "finalResponse 读输出");
    await serve.close();
  });

  test("subagent 查询：running（未完成）→ {status:'running'}（单次查询不传 timeout 立即返）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.status = "running";
    const t0 = Date.now();
    const res = await getSubagent(serve.baseUrl, "steer-mock");
    assert.ok(Date.now() - t0 < 500, `单次查询立即返回（实测 ${Date.now() - t0}ms）`);
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { status: string; session_id: string } };
    assert.equal(d.data.status, "running");
    assert.equal(d.data.session_id, "steer-mock");
    assert.ok(!("output" in d.data), "running 无 output");
    await serve.close();
  });

  test("subagent 查询：终态非 finished（error）→ {status:'error'}（提前返回不空等）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.status = "error";
    const res = await getSubagent(serve.baseUrl, "steer-mock");
    assert.equal(res.status, 200);
    const d = (await res.json()) as { ok: boolean; data: { status: string; session_id: string } };
    assert.equal(d.data.status, "error");
    assert.equal(d.data.session_id, "steer-mock");
    await serve.close();
  });

  test("subagent 查询：status 抛错 → 400 ERR_SUBAGENT_BRIDGE_TRANSPORT（查询路径传输错误）", async () => {
    const { serve, steerMock } = await makeServe();
    steerMock.throwError = new Error("壳查询失败");
    const res = await getSubagent(serve.baseUrl, "steer-mock");
    assert.equal(res.status, 400);
    const d = (await res.json()) as { ok: boolean; code: string };
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_TRANSPORT");
    await serve.close();
  });

  // ---------------------------------------------------------------------------
  // 监督桥 bash（plan 24 v2：轮询模式 + 检查模式 + 会话复用）
  // mock 端点响应（按 method+path 分发，可记录请求 / 时序）→ 断言输出前缀与请求 body
  // spawn 非阻塞（execFileSync 会阻塞事件循环 → mock server 无法响应 → 死锁）
  // ---------------------------------------------------------------------------

  /** runBridge 硬超时（桥死循环/挂起回归时明确失败，不挂起整个 suite） */
  const BRIDGE_HARD_TIMEOUT_MS = 10_000;

  const runBridge = async (opts: {
    args?: string[];
    env?: Record<string, string>;
    respond: (url: URL, req: IncomingMessage) => { status: number; body: unknown } | null;
    /** 收到第 N 个请求后关闭 mock server（后续 curl 连接拒绝——不误判完成场景） */
    closeAfterRequests?: number;
    /** spawn 后 N 毫秒 kill 子进程（桥不退出场景）并 resolve（signal 标记） */
    killAfterMs?: number;
  }): Promise<{ stdout: string; requests: Array<{ method: string; path: string; body: string }>; signal?: string }> => {
    const requests: Array<{ method: string; path: string; body: string }> = [];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      requests.push({
        method: req.method ?? "GET",
        path: url.pathname,
        body: Buffer.concat(chunks).toString("utf-8"),
      });
      const r = opts.respond(url, req);
      if (r === null) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("not found");
        return;
      }
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(r.body));
      // 响应写完后关闭 server——桥后续 curl 连接拒绝（ECONNREFUSED → CURL_EXIT≠0 → 不误判完成）
      if (opts.closeAfterRequests !== undefined && requests.length >= opts.closeAfterRequests) {
        server.close();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr !== null ? addr.port : 0;
    const scriptPath = join(import.meta.dirname, "scripts", "supervisor-bridge.sh");
    try {
      return await new Promise<{
        stdout: string;
        requests: Array<{ method: string; path: string; body: string }>;
        signal?: string;
      }>((resolve, reject) => {
        const child = spawn("bash", [scriptPath, ...(opts.args ?? [])], {
          // POLL_INTERVAL 注入短间隔（测试不真等 30s）；PROJECT_ROOT 注入临时目录
          // （会话文件默认落点 .mypi/temp/supervisor-session 隔离，不污染真实项目）
          env: {
            ...process.env,
            SERVE_BASE_URL: `http://127.0.0.1:${port}`,
            POLL_INTERVAL: "0.1",
            PROJECT_ROOT: mkdtempSync(join(tmpdir(), "bridge-root-")),
            ...(opts.env ?? {}),
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        let settled = false;
        const timers: NodeJS.Timeout[] = [];
        const settle = (fn: () => void) => {
          if (settled) return;
          settled = true;
          for (const t of timers) clearTimeout(t);
          fn();
        };
        child.stdout.on("data", (d) => (stdout += String(d)));
        child.stderr.on("data", (d) => (stderr += String(d)));
        child.on("error", (e) => settle(() => reject(e)));
        child.on("close", (code, signal) => {
          if (code === 0 || signal !== undefined) {
            settle(() => resolve({ stdout, requests, signal: signal ?? undefined }));
          } else settle(() => reject(new Error(`监督桥退出码 ${code}: ${stderr}`)));
        });
        // 不退出场景（连接拒绝持续轮询）：观察 killAfterMs 后 kill 并 resolve（signal 标记）
        if (opts.killAfterMs !== undefined) {
          timers.push(setTimeout(() => child.kill("SIGTERM"), opts.killAfterMs));
        }
        // 硬超时保护：死循环/挂起回归 → 明确失败而非挂起整个 suite
        timers.push(
          setTimeout(() => {
            child.kill("SIGKILL");
            settle(() => reject(new Error(`监督桥 ${BRIDGE_HARD_TIMEOUT_MS}ms 未退出（死循环/挂起回归）`)));
          }, BRIDGE_HARD_TIMEOUT_MS),
        );
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };

  /** mock GET /api/subagent/{task_id} 响应（轮询模式） */
  const pollData = (status: string, output?: string) => ({
    ok: true,
    data: { status, ...(output !== undefined ? { output } : {}), session_id: "task-1" },
  });

  test("监督桥 bash 轮询：running → finished（定时轮询）→ 输出 SUPERVISOR_REMINDER + 重启提醒行", async () => {
    let polls = 0;
    const { stdout } = await runBridge({
      args: ["task-1"],
      respond: (url) => {
        if (url.pathname !== "/api/subagent/task-1") return null;
        polls++;
        if (polls < 2) return { status: 200, body: pollData("running") }; // 第一次未完成 → 继续轮询
        return { status: 200, body: pollData("finished", "越界提醒：注意行为边界") };
      },
    });
    assert.ok(polls >= 2, `确实定时轮询了（running 后继续查，实测 ${polls} 次）`);
    assert.ok(stdout.includes("SUPERVISOR_REMINDER: task-1: 越界提醒：注意行为边界"), "finished 有输出 → 提醒文本");
    assert.ok(stdout.includes("重启监督桥"), "输出提醒时附加重启提醒行");
  });

  test("监督桥 bash 轮询：多 task_id（一个 error 一个 finished）→ 处理完一个继续下一个", async () => {
    const { stdout } = await runBridge({
      args: ["task-1", "task-2"],
      respond: (url) => {
        if (url.pathname === "/api/subagent/task-1") {
          return { status: 200, body: { ok: true, data: { status: "error", session_id: "task-1" } } };
        }
        if (url.pathname === "/api/subagent/task-2") {
          return { status: 200, body: { ok: true, data: { status: "finished", output: "结论B", session_id: "task-2" } } };
        }
        return null;
      },
    });
    assert.ok(stdout.includes("SUPERVISOR_ERROR: task-1"), "task-1 错误输出");
    assert.ok(stdout.includes("SUPERVISOR_REMINDER: task-2: 结论B"), "task-2 完成输出（处理完一个继续下一个）");
  });

  test("监督桥 bash 轮询：端点连接拒绝 → 不误判完成（持续轮询，无输出不退出）", async () => {
    const { stdout, requests, signal } = await runBridge({
      args: ["task-1"],
      // 第一次响应 running 后关闭 server → 后续 curl 连接拒绝（CURL_EXIT≠0 → continue 不误判完成）
      closeAfterRequests: 1,
      // 桥不会自行退出（任务未完成且服务不可达）——观察若干轮拒绝轮询后 kill 终止
      killAfterMs: 700,
      respond: (url) =>
        url.pathname === "/api/subagent/task-1" ? { status: 200, body: pollData("running") } : null,
    });
    assert.equal(requests.length, 1, "server 关闭后 curl 连接拒绝（请求到不了）");
    assert.equal(stdout.trim(), "", "连接拒绝不误判完成（无 REMINDER/ERROR 输出）");
    assert.equal(signal, "SIGTERM", "桥持续轮询不退出（测试 kill 终止；若误判完成会自行 exit 0）");
  });

  test("监督桥 bash 轮询：重复 task_id → 入口去重不死循环（exit 0 只处理一次）", async () => {
    const { stdout, requests } = await runBridge({
      args: ["task-1", "task-1"],
      respond: (url) =>
        url.pathname === "/api/subagent/task-1" ? { status: 200, body: pollData("finished", "结论A") } : null,
    });
    assert.equal(requests.length, 1, "重复 id 去重后只查询一次");
    assert.ok(stdout.includes("SUPERVISOR_REMINDER: task-1: 结论A"), "去重后正常处理完成");
  });

  test("监督桥 bash 轮询：finished 空输出 → 不打扰（无提醒无输出）", async () => {
    const { stdout } = await runBridge({
      args: ["task-1"],
      respond: (url) =>
        url.pathname === "/api/subagent/task-1" ? { status: 200, body: pollData("finished", "") } : null,
    });
    assert.equal(stdout.trim(), "", "空输出不打扰");
  });

  test("监督桥 bash 检查（--check）：有提醒 → SUPERVISOR_REMINDER + 重启提醒行", async () => {
    const { stdout } = await runBridge({
      args: ["--check"],
      respond: (url) =>
        url.pathname === "/api/steer/check"
          ? { status: 200, body: { ok: true, data: { reminder: "越界提醒", steer_session: "j1" } } }
          : null,
    });
    assert.ok(stdout.includes("SUPERVISOR_REMINDER: 越界提醒"), "有提醒输出提醒文本");
    assert.ok(stdout.includes("重启监督桥"), "输出提醒时附加重启提醒行");
  });

  test("监督桥 bash 检查（--check）：无提醒 → 空输出（不打扰）", async () => {
    const { stdout } = await runBridge({
      args: ["--check"],
      respond: (url) =>
        url.pathname === "/api/steer/check"
          ? { status: 200, body: { ok: true, data: { steer_session: "j1" } } }
          : null,
    });
    assert.equal(stdout.trim(), "", "无提醒空输出");
  });

  test("监督桥 bash 检查（--check）：端点错误 → SUPERVISOR_ERROR（带错误信息）", async () => {
    const { stdout } = await runBridge({
      args: ["--check"],
      respond: (url) =>
        url.pathname === "/api/steer/check"
          ? { status: 400, body: { ok: false, code: "ERR_SUBAGENT_BRIDGE_TIMEOUT", message: "监督会话超时" } }
          : null,
    });
    assert.ok(stdout.includes("SUPERVISOR_ERROR"), "错误输出错误信息前缀");
    assert.ok(stdout.includes("监督会话超时"), "错误信息含端点 message");
  });

  test("监督桥 bash 检查（--check）：会话复用——第一次 spawn 记录 session 文件，后续复用 body.session", async () => {
    const sessionFile = join(mkdtempSync(join(tmpdir(), "bridge-session-")), "supervisor-session");
    const respond = (url: URL) =>
      url.pathname === "/api/steer/check"
        ? { status: 200, body: { ok: true, data: { steer_session: "steer-1" } } }
        : null;
    // 第一次：无 session 记录 → spawn（body 无 session）+ 把 steer_session 写入会话文件
    const first = await runBridge({ args: ["--check"], env: { SUPERVISOR_SESSION_FILE: sessionFile }, respond });
    const firstPost = first.requests.find((r) => r.method === "POST" && r.path === "/api/steer/check");
    assert.ok(firstPost !== undefined, "检查模式调 steer/check");
    assert.ok(!firstPost!.body.includes("steer-1"), "第一次无 session 记录 → body 不带 session（spawn）");
    // 第二次：会话文件已有 steer-1 → 复用（body.session 带 steer-1）
    const second = await runBridge({ args: ["--check"], env: { SUPERVISOR_SESSION_FILE: sessionFile }, respond });
    const secondPost = second.requests.find((r) => r.method === "POST" && r.path === "/api/steer/check");
    assert.ok(secondPost !== undefined, "检查模式调 steer/check");
    assert.ok(secondPost!.body.includes('"session":"steer-1"'), "复用持久化 session（单实例，壳会话不堆积）");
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
