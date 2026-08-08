// =============================================================================
// 测试：agent-store（agents/ 目录扫描/匹配/创建/meta 读写）
// =============================================================================

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";

import { AgentStore, isValidAgentId } from "./agent-store.ts";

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

  console.log("\n📦 memory/agent-store");

  function makeStore(): { dir: string; store: AgentStore } {
    const dir = mkdtempSync(join(tmpdir(), "mypi-agents-"));
    return { dir, store: new AgentStore(dir) };
  }

  test("空目录：listAgents 返回空，findResumeTarget 返回 null", () => {
    const { dir, store } = makeStore();
    try {
      assert.deepEqual(store.listAgents(), []);
      assert.equal(store.findResumeTarget("/any/workspace"), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("createAgent：建目录 + meta（首个 isPrimary）+ 空 engram.md", () => {
    const { dir, store } = makeStore();
    try {
      const a = store.createAgent({ workspacePath: "D:/proj/a" });
      assert.ok(a.agentId.startsWith("agent_"));
      assert.equal(a.isPrimary, true);
      assert.equal(store.readMeta(a.agentId)?.workspacePath, "D:/proj/a");
      const engram = join(dir, a.agentId, "engram.md");
      assert.ok(existsSync(engram));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("findResumeTarget：最近活跃优先，isPrimary 兜底", () => {
    const { dir, store } = makeStore();
    try {
      const primary = store.createAgent({ workspacePath: "D:/proj/x" });
      // fork 子 agent（同 workspace）
      const child = store.createAgent({ workspacePath: "D:/proj/x", parentAgentId: primary.agentId });
      // 子 agent 更新活跃（touch 使其 updatedAt 最新）
      store.touch(child.agentId);
      const target = store.findResumeTarget("D:/proj/x");
      assert.equal(target?.agentId, child.agentId); // 最近活跃优先
      // 无活跃记录（updatedAt 重置为 0）→ isPrimary 兜底
      const childMeta = store.readMeta(child.agentId)!;
      childMeta.updatedAt = 0;
      writeFileSync(join(dir, child.agentId, "meta.json"), JSON.stringify(childMeta));
      const primaryMeta = store.readMeta(primary.agentId)!;
      primaryMeta.updatedAt = 0;
      writeFileSync(join(dir, primary.agentId, "meta.json"), JSON.stringify(primaryMeta));
      const fallback = store.findResumeTarget("D:/proj/x");
      assert.equal(fallback?.agentId, primary.agentId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("无 meta.json 的目录不算 agent", () => {
    const { dir, store } = makeStore();
    try {
      mkdirSync(join(dir, "no-meta"), { recursive: true });
      assert.deepEqual(store.listAgents(), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // isValidAgentId（外部输入校验，防路径穿越）
  // =========================================================================

  console.log("  ── isValidAgentId ──");

  test("isValidAgentId：合法格式通过", () => {
    assert.equal(isValidAgentId("agent_bed779f2"), true);
    assert.equal(isValidAgentId("agent_0123456789abcdef"), true);
  });

  test("isValidAgentId：拒绝路径穿越输入", () => {
    assert.equal(isValidAgentId(".."), false);
    assert.equal(isValidAgentId("."), false);
    assert.equal(isValidAgentId("../.."), false);
    assert.equal(isValidAgentId("../../etc"), false);
    assert.equal(isValidAgentId("agent_.."), false);
    assert.equal(isValidAgentId("C:/windows"), false);
    assert.equal(isValidAgentId(""), false);
  });

  test("isValidAgentId：拒绝非 agent_ 前缀 / 非 hex", () => {
    assert.equal(isValidAgentId("Agent_abc"), false);
    assert.equal(isValidAgentId("agent_"), false);
    assert.equal(isValidAgentId("agent_xyz"), false);
    assert.equal(isValidAgentId("agent_!@#"), false);
    assert.equal(isValidAgentId("agent_abc\n"), false);
  });

  await Promise.all(tests);

  console.log(`  memory/agent-store: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`memory/agent-store: ${failed} failed`);
}
