// =============================================================================
// 测试：steer_start 打断式运行时纠偏命令（plan 53 Step 8，方案 C——openhands-mcp 命令面）
// 语义（2026-08-14 用户拍板）：prompt 注入（sendMessage run=true，注入即唤醒——
//   running 打断 / finished 启动新 run）；普通会话无 goal loop，无 goal/resume 恢复语义。
// 方式：经 runCli → runCommand → makeClient（mock clientFactory 注入带 sessionOps 的 client）
// 覆盖：help 契约注册 / 注入成功 + finished → 不 resume（无 goal loop）/ 注入成功 + running → 不 resume /
//   缺参错误码 / 注入失败 SEND / 状态查询失败 TRANSPORT
// 后端形态验证：ctx.client.sessionOps 直连（sendMessage/status）
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "../cli.ts";
import type { OpenHandsClient } from "../../openhands-client/index.ts";

/** mock OpenHandsClient（sessionOps 直通 mock——steer 操作全走 sessionOps） */
function makeMockClient(): {
  calls: string[];
  mock: {
    status: string;
    statusQueue: string[];
    sendError: Error | null;
    statusError: Error | null;
    resumeError: Error | null;
  };
  options: ReturnType<typeof makeOptions>;
} {
  const calls: string[] = [];
  const mock = {
    status: "finished",
    statusQueue: [] as string[],
    sendError: null as Error | null,
    statusError: null as Error | null,
    resumeError: null as Error | null,
  };
  const client = {
    close: async () => {
      calls.push("close");
    },
    sessionOps: {
      sendMessage: async (sid: string, content: string) => {
        calls.push(`sendMessage:${sid}:${content.slice(0, 30)}`);
        if (mock.sendError) throw mock.sendError;
        return { ok: true };
      },
      status: async (sid: string) => {
        calls.push(`status:${sid}`);
        if (mock.statusError) throw mock.statusError;
        // statusQueue 非空 → 依次弹出（测 busy 排队：先 running 后 finished）；空 → 用当前 status
        const s = mock.statusQueue.length > 0 ? mock.statusQueue.shift()! : mock.status;
        return { sessionId: sid, executionStatus: s, title: null };
      },
      goalResumeAny: async (sid: string) => {
        calls.push(`goalResumeAny:${sid}`);
        if (mock.resumeError) throw mock.resumeError;
        return { ok: true };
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

  console.log("\n📦 openhands-mcp steer_start 命令（打断式运行时纠偏，plan 53 Step 7）");

  test("help --json 含 steer_start（params 契约：session/content 必填）", async () => {
    const m = makeMockClient();
    const r = await runCli(["help"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { commands: Array<{ name: string; params: { required?: string[]; properties: Record<string, unknown> } }> };
    const names = d.commands.map((c) => c.name);
    assert.ok(names.includes("steer_start"), "含 steer_start");
    const start = d.commands.find((c) => c.name === "steer_start")!;
    assert.deepEqual(start.params.required, ["session", "content"], "steer_start 必填 session/content");
    assert.ok("session" in start.params.properties, "session 有 schema 属性");
    assert.ok("content" in start.params.properties, "content 有 schema 属性");
  });

  test("steer_start：注入成功 + 会话 finished → 不 resume（普通会话无 goal loop，注入即唤醒）", async () => {
    const m = makeMockClient();
    m.mock.status = "finished";
    const r = await runCli(["steer_start", "--session", "brain-1", "--content", "小脑第 1 步完成，请决策"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { status: string; data: { injected: boolean; status: string } };
    assert.equal(d.status, "ok");
    assert.equal(d.data.injected, true, "注入成功");
    assert.equal(d.data.status, "finished", "注入后查会话状态");
    assert.ok(m.calls.some((c) => c.startsWith("sendMessage:brain-1:")), "注入消息发送");
    assert.ok(m.calls.includes("status:brain-1"), "注入后查会话状态");
    assert.ok(!m.calls.includes("goalResumeAny:brain-1"), "finished 不调 goalResumeAny（无 goal loop）");
    assert.ok(m.calls.includes("close"), "命令完成后 close transport（call 级 client）");
  });

  test("steer_start：busy（running）→ 排队等待 → IDLE 后注入（pit90 排队式，不打断）", async () => {
    const m = makeMockClient();
    m.mock.status = "running";
    m.mock.statusQueue = ["running", "running", "finished", "finished"]; // 前两次 busy → 第三次 IDLE 注入 → 第四次注入后查询
    const r = await runCli(["steer_start", "--session", "brain-1", "--content", "继续"], m.options);
    assert.equal(r.exitCode, 0);
    const d = JSON.parse(r.out) as { data: { injected: boolean; status: string } };
    assert.equal(d.data.injected, true, "等待 IDLE 后注入成功");
    assert.equal(d.data.status, "finished", "注入后查会话状态");
    assert.ok(m.calls.some((c) => c.startsWith("sendMessage:brain-1:")), "busy 结束（IDLE）后注入消息发送");
    assert.ok(!m.calls.includes("goalResumeAny:brain-1"), "不调 goalResumeAny（无 goal loop）");
  });

  test("steer_start：持续 busy 超时 → 注入取消（不打断，报 SEND 错误）", async () => {
    const m = makeMockClient();
    m.mock.status = "running"; // 一直 busy → 排队超时
    const r = await runCli(["steer_start", "--session", "brain-1", "--content", "继续"], m.options);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { code: string; message: string };
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_SEND");
    assert.ok(!m.calls.some((c) => c.startsWith("sendMessage:brain-1:")), "busy 超时未注入（不打断 kimi）");
  });

  test("steer_start：session 缺失/空 → ERR_MISSING_STEER_SESSION", async () => {
    const m = makeMockClient();
    for (const args of [[], ["--content", "x"], ["--session", ""]]) {
      const r = await runCli(["steer_start", ...args], m.options);
      assert.equal(r.exitCode, 1);
      assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_STEER_SESSION");
    }
  });

  test("steer_start：content 缺失/空 → ERR_MISSING_STEER_CONTENT", async () => {
    const m = makeMockClient();
    for (const args of [["--session", "brain-1"], ["--session", "brain-1", "--content", ""]]) {
      const r = await runCli(["steer_start", ...args], m.options);
      assert.equal(r.exitCode, 1);
      assert.equal((JSON.parse(r.out) as { code: string }).code, "ERR_MISSING_STEER_CONTENT");
    }
  });

  test("steer_start：注入（sendMessage）抛错 → ERR_SUBAGENT_BRIDGE_SEND", async () => {
    const m = makeMockClient();
    m.mock.sendError = new Error("注入失败");
    const r = await runCli(["steer_start", "--session", "brain-1", "--content", "x"], m.options);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { status: string; code: string; message: string };
    assert.equal(d.status, "error");
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_SEND");
    assert.ok(d.message.includes("注入消息失败"), "错误信息含注入语义");
  });

  test("steer_start：状态查询抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT", async () => {
    const m = makeMockClient();
    m.mock.statusError = new Error("壳查询失败");
    const r = await runCli(["steer_start", "--session", "brain-1", "--content", "x"], m.options);
    assert.equal(r.exitCode, 1);
    const d = JSON.parse(r.out) as { code: string; message: string };
    assert.equal(d.code, "ERR_SUBAGENT_BRIDGE_TRANSPORT");
    assert.ok(d.message.includes("状态查询失败"), "传输包装语义保留");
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

  console.log(`  steer_start 命令: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`steer_start 命令: ${failed} failed`);
}

// 主模块执行（run-all.ts --only steer 时直接跑）
if (import.meta.main) {
  run();
}
