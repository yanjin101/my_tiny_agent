// =============================================================================
// 测试：runSubagent 通用 subagent 调用骨架（src/openhands-client/run-subagent.ts，plan 22）
// 覆盖（subagent-bridge 对抗式审查 2026-08-10 处置）：
//   1 spawn 路径完整流程（newSession → sendMessage → 轮询到 finished → 输出）
//   2 复用路径（无 newSession，sendMessage 到指定会话）
//   3 🟡-2 复用陈旧结论：非终态探测 finalResponse == prevOutput（旧结论）→ 不 break，新产出 break
//   4 🟡-2 finished 未翻转（产出 == 历史）→ 不立即 break 返回陈旧，继续轮询等新产出
//   5 🟡-3 waiting_for_confirmation 非终态（8 态枚举，可恢复——不抛 SESSION_ERROR）
//   6 💭-9 轮询中途 status() 抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT（不再原样透传）
//   7 💭-9 轮询中途 finalResponse() 抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT
//   8 终态非 finished（error）→ ERR_SUBAGENT_BRIDGE_SESSION_ERROR（提前返回不空等）
//   9 超时 → ERR_SUBAGENT_BRIDGE_TIMEOUT；timeoutMs 非法参数 → TIMEOUT
// 不依赖真实 client（SessionOps mock 队列驱动：status/finalResponse 按调用序号出队）。
// =============================================================================

import { strict as assert } from "node:assert";
import {
  runSubagent,
  SubagentBridgeError,
  SUBAGENT_BRIDGE_ERROR_CODES,
} from "./run-subagent.ts";
import type { SessionOps } from "./types.ts";

/** SessionOps mock 配置：队列驱动（status/finalResponse 每次调用消费下一个，耗尽 = 稳定最后值） */
interface OpsConfig {
  /** status 队列（每次出队，耗尽 = "finished"） */
  statuses?: string[];
  /** finalResponse 队列（sendMessage 后读，本次产出；耗尽 = 返回最后一个） */
  finalResponses?: string[];
  /** sendMessage 前读（复用路径历史旧结论——🟡-2 prevOutput 基线；默认空 = 无历史） */
  prevFinalResponse?: string;
  /** status() 抛错（💭-9） */
  statusError?: Error;
  /** finalResponse() 抛错（💭-9） */
  finalResponseError?: Error;
  /** newSession 返回的会话 id（默认 "s-new"） */
  newSessionId?: string;
}

const makeOps = (cfg: OpsConfig = {}): { ops: SessionOps; calls: string[] } => {
  const calls: string[] = [];
  const statuses = [...(cfg.statuses ?? ["finished"])];
  const finalResponses = [...(cfg.finalResponses ?? [""])];
  let fi = 0; // finalResponse 队列游标（耗尽停留最后值）
  let sent = false; // sendMessage 已发（finalResponse 区分前后——真实 kimi：sendMessage 处理后才更新输出）
  const ops: SessionOps = {
    newSession: async (opts?: { cwd?: string }) => {
      calls.push(`newSession:${JSON.stringify(opts ?? {})}`);
      return { sessionId: cfg.newSessionId ?? "s-new" };
    },
    sendMessage: async (sid: string, content: string) => {
      calls.push(`sendMessage:${sid}:${content.slice(0, 20)}`);
      sent = true;
      return { ok: true };
    },
    events: async () => [],
    eventsPaged: async () => ({ items: [], next_page_id: null }),
    finalResponse: async () => {
      calls.push("finalResponse");
      if (cfg.finalResponseError) throw cfg.finalResponseError;
      if (!sent) return { response: cfg.prevFinalResponse ?? "" };
      const idx = Math.min(fi, finalResponses.length - 1);
      const r = finalResponses[idx];
      if (fi < finalResponses.length - 1) fi++;
      return { response: r ?? "" };
    },
    status: async (sid: string) => {
      calls.push(`status:${sid}`);
      if (cfg.statusError) throw cfg.statusError;
      const st = statuses.shift() ?? "finished";
      return { sessionId: sid, executionStatus: st, title: null };
    },
    goalResumeAny: async () => ({ ok: true }), // 未用（run-subagent 不走 goal/resume——仅 SessionOps 契约完整性）
    sessionGet: async (sid: string) => ({ execution_status: statuses[0] ?? "idle", session_id: sid }), // 未用（run-subagent 不查壳实时状态——仅 SessionOps 契约完整性）
  };
  return { ops, calls };
};

/** 断言 reject 的是 SubagentBridgeError 且 code 匹配 */
const assertBridgeError = async (
  p: Promise<unknown>,
  code: string,
  msgPart?: string,
): Promise<void> => {
  try {
    await p;
    assert.fail(`期望抛 ${code}，未抛出`);
  } catch (e) {
    assert.ok(e instanceof SubagentBridgeError, `期望 SubagentBridgeError，实际 ${String(e)}`);
    assert.equal(e.code, code);
    if (msgPart !== undefined) assert.ok(e.message.includes(msgPart), `消息应含 ${msgPart}: ${e.message}`);
  }
};

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 openhands-client run-subagent（通用 subagent 骨架）");

  // ---- 1. spawn 路径完整流程 ----
  test("runSubagent：spawn（newSession → sendMessage → 轮询到 finished → 输出）", async () => {
    const { ops, calls } = makeOps({
      statuses: ["idle", "running", "finished"],
      finalResponses: ["", "", "done"],
    });
    const res = await runSubagent(ops, { task: "任务书" });
    assert.equal(res.output, "done");
    assert.equal(res.sessionId, "s-new");
    assert.ok(calls.some((c) => c.startsWith("newSession:")), "无 sessionId → spawn");
    assert.ok(calls.some((c) => c.startsWith("sendMessage:s-new:")), "任务书发到新会话");
  });

  // ---- 2. 复用路径 ----
  test("runSubagent：复用（sessionId 给 → 无 newSession，sendMessage 到指定会话）", async () => {
    const { ops, calls } = makeOps({
      statuses: ["finished"],
      finalResponses: ["verdict-new"],
    });
    const res = await runSubagent(ops, { sessionId: "s-1", task: "t" });
    assert.equal(res.output, "verdict-new");
    assert.equal(res.sessionId, "s-1");
    assert.ok(!calls.some((c) => c.startsWith("newSession:")), "复用不 spawn");
    assert.ok(calls.some((c) => c.startsWith("sendMessage:s-1:")), "任务书发到复用会话");
    assert.ok(calls.some((c) => c.startsWith("finalResponse")), "prevOutput 基线读取");
  });

  // ---- 3. 🟡-2 复用陈旧结论（非终态探测 == prevOutput 不 break） ----
  test("runSubagent：🟡-2 非终态探测旧结论 == prevOutput → 不 break，新产出 break", async () => {
    const { ops } = makeOps({
      prevFinalResponse: "旧结论",
      statuses: ["running", "finished"],
      finalResponses: ["旧结论", "新结论"],
    });
    const res = await runSubagent(ops, { sessionId: "s-1", task: "t", timeoutMs: 10_000 });
    assert.equal(res.output, "新结论", "返回本次产出，非 sendMessage 前的陈旧旧结论");
  });

  // ---- 4. 🟡-2 finished 未翻转（产出 == 历史 → 不立即 break，继续轮询） ----
  test("runSubagent：🟡-2 finished 未翻转（产出 == prevOutput）→ 不立即 break 返回陈旧，等新产出", async () => {
    const { ops } = makeOps({
      prevFinalResponse: "同",
      statuses: ["finished", "finished"],
      finalResponses: ["同", "新"],
    });
    const res = await runSubagent(ops, { sessionId: "s-1", task: "t", timeoutMs: 10_000 });
    assert.equal(res.output, "新", "未翻转时不返回陈旧，产出变化后 break");
  });

  // ---- 5. 🟡-3 waiting_for_confirmation 非终态 ----
  test("runSubagent：🟡-3 waiting_for_confirmation 非终态（可恢复——不抛 SESSION_ERROR）", async () => {
    const { ops } = makeOps({
      statuses: ["waiting_for_confirmation", "finished"],
      finalResponses: ["", "done"],
    });
    const res = await runSubagent(ops, { task: "t", timeoutMs: 10_000 });
    assert.equal(res.output, "done", "waiting_for_confirmation 轮询继续到 finished");
  });

  // ---- 6. 💭-9 status() 抛错 → TRANSPORT ----
  test("runSubagent：💭-9 轮询中途 status() 抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT", async () => {
    const { ops } = makeOps({ statuses: [], statusError: new Error("status boom") });
    await assertBridgeError(runSubagent(ops, { task: "t" }), SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT, "状态查询失败");
  });

  // ---- 7. 💭-9 finalResponse() 抛错（轮询中）→ TRANSPORT ----
  test("runSubagent：💭-9 轮询中途 finalResponse() 抛错 → ERR_SUBAGENT_BRIDGE_TRANSPORT", async () => {
    const { ops } = makeOps({ statuses: ["running"], finalResponseError: new Error("resp boom") });
    await assertBridgeError(runSubagent(ops, { task: "t" }), SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT, "读取输出失败");
  });

  // ---- 8. 终态非 finished ----
  test("runSubagent：终态 error → ERR_SUBAGENT_BRIDGE_SESSION_ERROR（提前返回不空等）", async () => {
    const { ops } = makeOps({ statuses: ["error"] });
    await assertBridgeError(
      runSubagent(ops, { task: "t", timeoutMs: 60_000 }),
      SUBAGENT_BRIDGE_ERROR_CODES.SESSION_ERROR,
      "error",
    );
  });

  // ---- 9. 超时 + 参数校验 ----
  test("runSubagent：有界超时 → ERR_SUBAGENT_BRIDGE_TIMEOUT", async () => {
    const { ops } = makeOps({ statuses: ["running", "running"], finalResponses: [""] });
    await assertBridgeError(
      runSubagent(ops, { task: "t", timeoutMs: 50 }),
      SUBAGENT_BRIDGE_ERROR_CODES.TIMEOUT,
    );
  });

  test("runSubagent：timeoutMs 非法（0）→ ERR_SUBAGENT_BRIDGE_TIMEOUT", async () => {
    const { ops } = makeOps();
    await assertBridgeError(runSubagent(ops, { task: "t", timeoutMs: 0 }), SUBAGENT_BRIDGE_ERROR_CODES.TIMEOUT);
  });

  for (const t of tests) {
    try {
      await t.fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${t.name}: ${(e as Error).message}`);
      failed++;
    }
  }
  console.log(`  run-subagent: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`run-subagent 测试失败 ${failed} 项`);
}
