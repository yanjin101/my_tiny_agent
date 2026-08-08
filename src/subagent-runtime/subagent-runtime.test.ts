// =============================================================================
// 测试：Subagent Runtime
// =============================================================================

import { strict as assert } from "node:assert";
import { ToolRegistry } from "../tools/registry.ts";
import type { ToolDyn } from "../tools/types/tool.ts";
import type { SubagentResult } from "./types.ts";

// 创建一个 mock 工具用于测试
function createMockTool(name: string): ToolDyn {
  return {
    name,
    description: `mock ${name}`,
    parameters: { type: "object", properties: {}, required: [] },
    capabilities: {},
    async executeRaw() {
      return { data: `${name} executed`, isError: false, modelOutput: [] };
    },
  };
}

export async function run() {
  let passed = 0;
  let failed = 0;

  function test(name: string, fn: () => void | Promise<void>) {
    try {
      fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${e}`);
      failed++;
    }
  }

  console.log("\n📦 subagent-runtime");

  // =========================================================================
  // 工具过滤逻辑测试
  // =========================================================================

  console.log("  ── 工具过滤 ──");

  test("ToolRegistry 创建过滤注册表：只保留白名单工具", () => {
    const full = new ToolRegistry();
    full.register(createMockTool("Read"));
    full.register(createMockTool("Write"));
    full.register(createMockTool("Edit"));
    full.register(createMockTool("Bash"));
    full.register(createMockTool("Agent"));

    const whitelist = ["Read", "Bash"];
    const filtered = new ToolRegistry();
    for (const tool of full.list()) {
      if (whitelist.includes(tool.name)) {
        filtered.register(tool);
      }
    }

    const names = filtered.list().map((t) => t.name);
    assert.equal(names.length, 2);
    assert.ok(names.includes("Read"));
    assert.ok(names.includes("Bash"));
    assert.ok(!names.includes("Write"));
    assert.ok(!names.includes("Edit"));
    assert.ok(!names.includes("Agent"));
  });

  test("白名单外的工具执行返回错误", async () => {
    const full = new ToolRegistry();
    full.register(createMockTool("Read"));
    full.register(createMockTool("Write"));

    const whitelist = ["Read"];
    const filtered = new ToolRegistry();
    for (const tool of full.list()) {
      if (whitelist.includes(tool.name)) {
        filtered.register(tool);
      }
    }

    // 读工具应可用
    const readResult = await filtered.execute("Read", {});
    assert.equal(readResult.isError, false);

    // 写工具应不可用
    const writeResult = await filtered.execute("Write", {});
    assert.equal(writeResult.isError, true);
    assert.ok((writeResult.data as string).includes("未知工具"));
  });

  // =========================================================================
  // 参数验证测试
  // =========================================================================

  console.log("  ── 参数验证 ──");

  test("executeSubagents profiles/tasks 长度不匹配应抛错", async () => {
    const { executeSubagents } = await import("./index.ts");
    const tools = new ToolRegistry();
    tools.register(createMockTool("Read"));

    try {
      await executeSubagents(
        [
          { name: "a", description: "", capability: "read-only" as const, 
            tools: ["Read"], systemPrompt: "", whenToUse: "" },
        ],
        ["task1", "task2"], // 2 tasks but 1 profile
        tools,
      );
      assert.fail("应抛出错误");
    } catch (err) {
      assert.ok((err as Error).message.includes("长度不一致"));
    }
  });

  if (failed > 0) {
    console.log(`  ${passed} passed, ${failed} failed\n`);
  } else {
    console.log(`  ${passed} passed\n`);
  }
}
