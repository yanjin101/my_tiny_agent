// =============================================================================
// 测试：state_update 工具（工作记忆写入：currentTask/progress/tempData/clear）
// 解耦改造（2026-08-08）：applyStateUpdate(session, args) 注入 Session 句柄，
// 不再自探测 agent——测试直接构造 SessionManager 注入。
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { applyStateUpdate, createStateUpdateTool } from "../tools/builtins/data/state-update.ts";
import { AgentStore } from "../memory/index.ts";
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

  console.log("\n📦 tools/state_update");

  function setup(): { dir: string; session: SessionManager } {
    const dir = mkdtempSync(join(tmpdir(), "mypi-state-"));
    const agentsDir = join(dir, "agents");
    const cwd = join(dir, "workspace");
    const store = new AgentStore(agentsDir);
    const agent = store.createAgent({ workspacePath: cwd });
    const session = new SessionManager(cwd, { dir: join(agentsDir, agent.agentId) });
    return { dir, session };
  }

  /** 从 wire 重放读当前状态（模拟恢复） */
  async function readStateFromWire(session: SessionManager) {
    return await session.getState();
  }

  test("更新 currentTask + progress + tempData 合并", async () => {
    const { dir, session } = setup();
    try {
      const r1 = await applyStateUpdate(session, {
        currentTask: "写 memory 模块",
        progress: ["设计", "实现"],
      });
      assert.equal(r1.ok, true);
      const r2 = await applyStateUpdate(session, { tempData: { key: "v1" } });
      assert.equal(r2.ok, true);
      const r3 = await applyStateUpdate(session, { tempData: { key2: "v2" } });
      assert.equal(r3.ok, true);

      const s = await readStateFromWire(session);
      assert.ok(s, "wire 重放应读到状态");
      assert.equal(s!.currentTask, "写 memory 模块");
      assert.deepEqual(s!.progress, ["设计", "实现"]);
      assert.deepEqual(s!.tempData, { key: "v1", key2: "v2" }); // 合并
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("clear 清除全部状态", async () => {
    const { dir, session } = setup();
    try {
      await applyStateUpdate(session, { currentTask: "任务X" });
      const r = await applyStateUpdate(session, { clear: true });
      assert.equal(r.ok, true);
      const s = await readStateFromWire(session);
      assert.ok(s, "wire 重放应读到状态");
      assert.equal(s!.currentTask, undefined);
      assert.ok(s!.updatedAt > 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("工厂工具执行：createStateUpdateTool(getSession) 绑定会话", async () => {
    const { dir, session } = setup();
    try {
      const tool = createStateUpdateTool(() => session);
      const r = await tool.execute({ currentTask: "注入测试" }, { cwd: dir });
      assert.equal(r.isError, false);
      assert.ok(String(r.data).includes("工作记忆已更新"));
      const s = await readStateFromWire(session);
      assert.equal(s!.currentTask, "注入测试");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("容器切换后 getter 活引用跟随新会话（code-review 修复回归）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mypi-state-"));
    const agentsDir = join(dir, "agents");
    const cwd = join(dir, "workspace");
    try {
      const store = new AgentStore(agentsDir);
      const a1 = store.createAgent({ workspacePath: cwd });
      const a2 = store.createAgent({ workspacePath: cwd });
      // 模拟装配层：session 变量随容器切换重新赋值，工具经 getter 求值当前句柄
      let session = new SessionManager(cwd, { dir: join(agentsDir, a1.agentId) });
      await session.init("a1");
      const tool = createStateUpdateTool(() => session);

      await tool.execute({ currentTask: "写入容器1" }, { cwd });
      session = new SessionManager(cwd, { dir: join(agentsDir, a2.agentId) });
      await session.init("a2");
      await tool.execute({ currentTask: "写入容器2" }, { cwd });

      const s1 = await new SessionManager(cwd, { dir: join(agentsDir, a1.agentId) }).getState();
      const s2 = await new SessionManager(cwd, { dir: join(agentsDir, a2.agentId) }).getState();
      assert.equal(s1!.currentTask, "写入容器1", "容器1 状态应保留");
      assert.equal(s2!.currentTask, "写入容器2", "切换后工具应写容器2");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await Promise.all(tests);

  console.log(`  tools/state_update: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`tools/state_update: ${failed} failed`);
}
