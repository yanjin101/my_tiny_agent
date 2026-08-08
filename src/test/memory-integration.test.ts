// =============================================================================
// 集成测试：memory 恢复链闭环
// 场景：agent 主键架构——启动恢复（创建/匹配 agent）→ wire+db 双写 → 再次启动恢复窗口
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { AgentStore, EngramStore } from "../memory/index.ts";
import { SessionManager } from "../session.ts";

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

  console.log("\n📦 memory-integration");

  test("启动恢复闭环：首次创建 agent → 写 wire → 再次恢复窗口有历史", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-int-"));
    const cwd = join(dir, "workspace");
    try {
      const store = new AgentStore(dir);
      const engram = new EngramStore(dir);

      // 首次启动：无 agent → 创建
      const a1 = store.findResumeTarget(cwd) ?? store.createAgent({ workspacePath: cwd });
      assert.ok(a1.agentId.startsWith("agent_"));
      assert.equal(a1.isPrimary, true);

      // 写 wire（流水线记忆，唯一事实源）
      const session = new SessionManager(cwd, { dir: join(dir, a1.agentId) });
      await session.init("test");
      await session.log({ type: "user_message", content: "第一轮", time: Date.now() });
      await session.log({ type: "assistant_message", content: "回答", time: Date.now() });
      store.touch(a1.agentId);

      // engram 注入
      engram.append(a1.agentId, "记住：项目叫 mypi");
      const block = engram.buildMemoryBlock(a1.agentId);
      assert.ok(block.includes("mypi"));

      // 再次启动：恢复同一 agent，窗口（wire 重放）有历史
      const a2 = store.findResumeTarget(cwd);
      assert.equal(a2?.agentId, a1.agentId);
      const session2 = new SessionManager(cwd, { dir: join(dir, a2!.agentId) });
      const window = await session2.getWindow(15);
      assert.equal(window.length, 2);
      assert.equal(window[0].content, "第一轮");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fork：子 agent 独立 + 恢复选最近活跃", () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-fork-"));
    const cwd = join(dir, "workspace");
    try {
      const store = new AgentStore(dir);
      const engram = new EngramStore(dir);

      const parent = store.createAgent({ workspacePath: cwd });
      engram.append(parent.agentId, "父记忆");
      // fork：子 agent + 复制父 engram 快照
      const child = store.createAgent({ workspacePath: cwd, parentAgentId: parent.agentId });
      assert.equal(child.parentAgentId, parent.agentId);
      const parentEngram = engram.read(parent.agentId);
      assert.ok(parentEngram.includes("父记忆"));
      // 子 engram 独立（空，fork 后由 CLI 复制快照）
      assert.equal(engram.read(child.agentId), "");

      // 子 agent 活跃 → 恢复选子
      store.touch(child.agentId);
      const target = store.findResumeTarget(cwd);
      assert.equal(target?.agentId, child.agentId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  memory-integration: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`memory-integration: ${failed} failed`);
}
