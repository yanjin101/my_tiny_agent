// =============================================================================
// 测试：brain-inject 共享注入底层（plan 53 Step 16——busy 保护 + run 两态）
// 语义（spec/design brain-inject-scheduler）：注入大脑的"busy 保护 + sendMessage（run 参数化）"
//   抽为通用模块——brain_link hook（run=true 唤醒）与 e2e_steer（run=false 入队）两宿主共用。
//   pit90 铁律：run=true 注入前查 agent-server 实时状态，RUNNING（busy）→ 500ms 重试 ≤10s → 仍 busy
//   放弃不打断（busy 注入 = supersede 打断 = kimi 被 cancel）；run=false 从机制上不打断（纯入队）。
// 覆盖：IDLE 立即唤醒 / busy 延迟重试后唤醒 / 持续 busy 超时放弃（不 sendMessage）/ run=false 纯入队
//   （任意状态直接 sendMessage(run=false)，不查状态不打断）+ sendMessage run 参数透传断言。
// 方式：直接调 injectBrainMessage + mock OpenHandsClient（sessionOps 直通 mock）。
// =============================================================================

import { strict as assert } from "node:assert";

import { BRAIN_INJECT_BUSY, injectBrainMessage } from "./brain-inject.ts";
import type { OpenHandsClient } from "../openhands-client/index.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** mock OpenHandsClient（sessionOps 直通——injectBrainMessage 全走 sessionOps.status/sendMessage） */
function makeMockClient(): {
  client: OpenHandsClient;
  calls: string[];
  sendCalls: Array<{ sessionId: string; content: string; run: boolean | undefined }>;
  mock: {
    status: string;
    statusQueue: string[];
    sendError: Error | null;
    statusError: Error | null;
  };
} {
  const calls: string[] = [];
  const sendCalls: Array<{ sessionId: string; content: string; run: boolean | undefined }> = [];
  const mock = {
    status: "idle",
    statusQueue: [] as string[],
    sendError: null as Error | null,
    statusError: null as Error | null,
  };
  const client = {
    sessionOps: {
      sendMessage: async (sessionId: string, content: string, opts?: { run?: boolean }) => {
        calls.push(`sendMessage:${sessionId}`);
        sendCalls.push({ sessionId, content, run: opts?.run });
        if (mock.sendError) throw mock.sendError;
        return { ok: true };
      },
      status: async (sessionId: string) => {
        calls.push(`status:${sessionId}`);
        if (mock.statusError) throw mock.statusError;
        // statusQueue 非空 → 依次弹出（测 busy 重试：先 running 后 idle）；空 → 用当前 status
        const s = mock.statusQueue.length > 0 ? mock.statusQueue.shift()! : mock.status;
        return { sessionId, executionStatus: s, title: null };
      },
    },
  } as unknown as OpenHandsClient;
  return { client, calls, sendCalls, mock };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 brain-inject（共享注入底层——agent loop 注入统一入口）");

  test("run=true + 大脑 IDLE → 立即 sendMessage(run=true) 唤醒，返回 { queued: true }", async () => {
    const m = makeMockClient();
    const r = await injectBrainMessage(m.client, "brain-1", "请决策下一步");
    assert.deepEqual(r, { queued: true }, "IDLE 注入成功");
    assert.equal(m.sendCalls.length, 1, "sendMessage 一次");
    assert.equal(m.sendCalls[0].sessionId, "brain-1", "注入大脑会话");
    assert.equal(m.sendCalls[0].content, "请决策下一步", "内容透传");
    assert.equal(m.sendCalls[0].run, true, "run=true（默认——唤醒 agent loop）");
  });

  test("run=true + 大脑 busy（running）→ 延迟重试 → 转 IDLE 后注入（pit90：busy 不打断，等 IDLE 窗口）", async () => {
    const m = makeMockClient();
    m.mock.status = "running";
    m.mock.statusQueue = ["running", "running", "idle", "idle"]; // 前两次 busy → 第三次 IDLE 注入（第四次为注入后无查询——sendMessage 不带 run 后查询）
    const r = await injectBrainMessage(m.client, "brain-1", "继续");
    assert.deepEqual(r, { queued: true }, "转 IDLE 后注入成功");
    assert.equal(m.sendCalls.length, 1, "busy 结束（IDLE）后 sendMessage 一次");
    assert.equal(m.sendCalls[0].run, true, "唤醒注入 run=true");
  });

  test("run=true + 持续 busy 超时 → 放弃注入（{ queued: false, skipped: \"busy\" }——不 sendMessage 不打断 kimi，pit90）", async () => {
    const m = makeMockClient();
    m.mock.status = "running"; // 一直 busy → 重试超时放弃
    const oldRetry = BRAIN_INJECT_BUSY.retryMs;
    const oldTimeout = BRAIN_INJECT_BUSY.timeoutMs;
    BRAIN_INJECT_BUSY.retryMs = 20;
    BRAIN_INJECT_BUSY.timeoutMs = 80; // 测试覆写（防 10s 超时拖慢用例）
    try {
      const r = await injectBrainMessage(m.client, "brain-1", "继续");
      assert.deepEqual(r, { queued: false, skipped: "busy" }, "busy 超时放弃");
      assert.equal(m.sendCalls.length, 0, "busy 超时未 sendMessage（不打断 kimi）");
    } finally {
      BRAIN_INJECT_BUSY.retryMs = oldRetry;
      BRAIN_INJECT_BUSY.timeoutMs = oldTimeout;
    }
  });

  test("run=false → 纯入队（任意状态直接 sendMessage(run=false)，不查状态不唤醒不打断），返回 { queued: true }", async () => {
    const m = makeMockClient();
    m.mock.status = "running"; // 大脑 busy 也直接入队（run=false 从机制上不打断）
    const r = await injectBrainMessage(m.client, "brain-1", "布局纠偏", { run: false });
    assert.deepEqual(r, { queued: true }, "纯入队成功");
    assert.equal(m.sendCalls.length, 1, "sendMessage 一次");
    assert.equal(m.sendCalls[0].run, false, "run=false（纯入队——不触发 run、不进打断路径）");
    assert.equal(m.calls.filter((c) => c.startsWith("status:")).length, 0, "run=false 不查状态（无 busy 保护开销）");
  });

  test("run=false + 大脑 IDLE → 入队不唤醒（sendMessage(run=false)，不触发 run）", async () => {
    const m = makeMockClient();
    const r = await injectBrainMessage(m.client, "brain-1", "提醒", { run: false });
    assert.deepEqual(r, { queued: true });
    assert.equal(m.sendCalls[0].run, false, "IDLE 也入队不唤醒（steer 语义：大脑下一轮自然消费）");
  });

  test("sendMessage 抛错 → 向上抛（调用方语境处理——brain-link hook 侧 catch 记 stderr / e2e-steer 侧 MCP 层 isError）", async () => {
    const m = makeMockClient();
    m.mock.sendError = new Error("注入失败");
    await assert.rejects(
      () => injectBrainMessage(m.client, "brain-1", "x"),
      /注入失败/,
    );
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

  console.log(`  brain-inject: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`brain-inject: ${failed} failed`);
}

// 主模块执行（run-all.ts --only brain-inject 时直接跑）
if (import.meta.main) {
  run();
}
