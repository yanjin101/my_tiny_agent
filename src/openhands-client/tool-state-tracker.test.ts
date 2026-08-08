// =============================================================================
// 测试：ToolStateTracker（消费方判定层）——no_progress 判定 / escalate 解析 /
// 审批决策 / 错误源分流 / 工具状态文件读写（Agent 级分区）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { rmSync, mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { OpenHandsClient } from "./commands.ts";
import { InMemoryTransport } from "./transport.ts";
import { ToolStateTracker, ToolStateStore } from "./tool-state-tracker.ts";
import { Status } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve().then(fn).then(
        () => {
          passed++;
        },
        (e) => {
          console.error(`  ❌ ${name}: ${(e as Error).message}`);
          failed++;
        },
      ),
    );
  };

  console.log("\n📦 openhands-client/tool-state-tracker");

  function setup() {
    const dir = mkdtempSync(join(tmpdir(), "tool-state-"));
    const clientDir = join(dir, ".run");
    const toolsDir = join(dir, ".mypi", "tools");
    const t = new InMemoryTransport();
    const client = new OpenHandsClient({ dir: clientDir, transport: t });
    return { dir, clientDir, toolsDir, t, client };
  }

  test("工具状态文件：跨 session 存活（两次实例化仍读到状态，Agent 级分区核心语义）", () => {
    const { dir, toolsDir } = setup();
    try {
      // 第一次"会话"：写状态
      const store1 = new ToolStateStore(toolsDir);
      const st1 = store1.read("screen_perceive");
      st1.noProgressStreak = 2;
      st1.lastStatus = "success";
      store1.write(st1);
      // 第二次"会话"（新实例，模拟会话销毁后重建）：仍读到状态——工具状态不随 session 销毁
      const store2 = new ToolStateStore(toolsDir);
      const st2 = store2.read("screen_perceive");
      assert.equal(st2.noProgressStreak, 2, "跨实例保留 noProgressStreak");
      assert.equal(st2.lastStatus, "success", "跨实例保留 lastStatus");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("工具状态文件：读写 + 自动建目录（Agent 级分区）", () => {
    const { dir, toolsDir } = setup();
    try {
      const store = new ToolStateStore(toolsDir);
      const st = store.read("screen_perceive");
      assert.equal(st.tool, "screen_perceive");
      assert.equal(st.noProgressStreak, 0, "默认计数 0");
      st.lastStatus = "success";
      store.write(st);
      const reread = store.read("screen_perceive");
      assert.equal(reread.lastStatus, "success", "写入后读回");
      assert.ok(existsSync(join(toolsDir, "screen_perceive", "state.json")), "state.json 已建");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("工具状态文件：appendPitfall 写 pitfalls.md + 计数（模式 = goal_memory）", () => {
    const { dir, toolsDir } = setup();
    try {
      const store = new ToolStateStore(toolsDir);
      store.appendPitfall("screen_click", { output: "点击未命中目标" });
      const pitfalls = readFileSync(join(toolsDir, "screen_click", "pitfalls.md"), "utf-8");
      assert.ok(pitfalls.includes("点击未命中目标"), "pitfalls.md 含踩坑内容");
      const st = store.read("screen_click");
      assert.equal(st.pitfallCount, 1, "踩坑计数");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("判定：no_progress 计数 → 达到阈值触发 onStuck（消费方驱动 notifyStuck）", async () => {
    const { dir, toolsDir, t, client } = setup();
    try {
      let stuckCalled = false;
      const tracker = new ToolStateTracker(client, { toolsDir, stuckThreshold: 2 }, {
        onStuck: (reason) => {
          stuckCalled = true;
          void client.notifyStuck(reason);
        },
      });
      await client.run();
      // 两次 no_progress（阈值 2）→ 消费方判定 → notifyStuck → STUCK
      for (let i = 0; i < 2; i++) {
        t.emit({
          kind: "tool_call_terminal",
          tool_call_id: `tc-${i}`,
          tool_name: "screen_perceive",
          status: "success",
          no_progress: true,
        });
      }
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(stuckCalled, "onStuck 触发");
      assert.equal(client.status().execution_status, Status.STUCK, "notifyStuck 驱动 STUCK");
      tracker.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("判定：escalate 解析（小脑文本）→ onEscalate（消费方驱动 escalate 命令）", async () => {
    const { dir, toolsDir, t, client } = setup();
    try {
      let escalateInfo: { level: number; reason: string; stage?: string; context?: string } | null = null;
      const tracker = new ToolStateTracker(client, { toolsDir }, {
        onEscalate: (info) => {
          escalateInfo = info;
          void client.escalate(info);
        },
      });
      await client.run();
      t.emit({
        kind: "agent_message_chunk",
        text: '工作完成 {"type":"escalate","level":2,"reason":"需要确认"}',
      });
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(escalateInfo, "onEscalate 触发");
      assert.equal((escalateInfo as { level: number }).level, 2);
      assert.equal(client.status().execution_status, Status.WAITING, "escalate 命令驱动 WAITING");
      tracker.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("判定：审批决策（白名单 approve / 非白 reject）", async () => {
    const { dir, toolsDir, t, client } = setup();
    try {
      const tracker = new ToolStateTracker(client, {
        toolsDir,
        allowPrefixes: ["mcp__engine__"],
        transport: t,
      });
      await client.run();
      // 白名单 → approve_always
      t.emit({
        kind: "request_permission",
        tool_call_id: "tc-1",
        tool_name: "mcp__engine__screen_perceive",
      });
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(t.calls.some((c) => c.includes('"decision":"approve_always"')), "白名单 approve_always");
      // 非白 → reject
      t.emit({ kind: "request_permission", tool_call_id: "tc-2", tool_name: "bash" });
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(t.calls.some((c) => c.includes('"decision":"reject"')), "非白 reject");
      tracker.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("错误源分流：transport 失败 ≠ 工具踩坑（不算 pitfall）", async () => {
    const { dir, toolsDir, t, client } = setup();
    try {
      const tracker = new ToolStateTracker(client, { toolsDir });
      await client.run();
      // 调用层失败（errorSource=transport）→ 记录 transport_error，不 appendPitfall
      t.emit({
        kind: "tool_call_terminal",
        tool_call_id: "tc-1",
        tool_name: "screen_perceive",
        status: "error",
        errorSource: "transport",
        errorMessage: "连接断开",
      });
      await new Promise((r) => setTimeout(r, 10));
      const st = new ToolStateStore(toolsDir).read("screen_perceive");
      assert.equal(st.lastStatus, "transport_error", "transport 失败标注");
      assert.equal(st.pitfallCount, 0, "transport 失败不算踩坑");
      tracker.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("错误源分流：工具返回错误 → 写踩坑 pitfalls.md", async () => {
    const { dir, toolsDir, t, client } = setup();
    try {
      const tracker = new ToolStateTracker(client, { toolsDir });
      await client.run();
      // 返回内容错误（errorSource=tool）→ 写踩坑
      t.emit({
        kind: "tool_call_terminal",
        tool_call_id: "tc-1",
        tool_name: "screen_perceive",
        status: "error",
        errorSource: "tool",
      });
      await new Promise((r) => setTimeout(r, 10));
      const st = new ToolStateStore(toolsDir).read("screen_perceive");
      assert.equal(st.lastStatus, "error", "工具错误标注");
      assert.equal(st.pitfallCount, 1, "工具错误写踩坑");
      assert.ok(st.lastCalledAt !== null, "error 路径 lastCalledAt 更新（上次修复次生问题）");
      assert.ok(existsSync(join(toolsDir, "screen_perceive", "pitfalls.md")), "pitfalls.md 已建");
      tracker.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  tool-state-tracker: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`tool-state-tracker: ${failed} failed`);
}
