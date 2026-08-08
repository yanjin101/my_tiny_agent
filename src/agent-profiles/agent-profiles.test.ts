// =============================================================================
// 测试：Agent Profile 加载系统
// =============================================================================

import { strict as assert } from "node:assert";
import { loadAllProfiles, findProfile, getSystemPromptForRole } from "./loader.ts";
import { createSubagent, createSubagents } from "./factory.ts";
import { getToolsForCapability } from "./capabilities.ts";
import type { CapabilityMode } from "./types.ts";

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

  console.log("\n📦 agent-profiles");

  // =========================================================================
  // capabilities 测试
  // =========================================================================

  console.log("  ── capabilities ──");

  test("getToolsForCapability 返回 read-only 的正确工具集", () => {
    const tools = getToolsForCapability("read-only");
    assert.ok(tools.includes("Read"));
    assert.ok(tools.includes("Grep"));
    assert.ok(tools.includes("Glob"));
    assert.ok(tools.includes("WebSearch"));
    assert.ok(!tools.includes("Write"), "read-only 不应包含 Write");
    assert.ok(!tools.includes("Bash"), "read-only 不应包含 Bash");
  });

  test("getToolsForCapability 返回 full 的全部工具", () => {
    const tools = getToolsForCapability("full");
    assert.ok(tools.includes("Write"));
    assert.ok(tools.includes("Edit"));
    assert.ok(tools.includes("Bash"));
    assert.ok(tools.includes("Agent"));
    assert.ok(tools.includes("AgentSwarm"));
  });

  test("getToolsForCapability 返回副本，修改不影响原始数据", () => {
    const tools = getToolsForCapability("read-only");
    const origLen = tools.length;
    tools.push("hacked");
    const tools2 = getToolsForCapability("read-only");
    assert.equal(tools2.length, origLen);
  });

  // =========================================================================
  // loader 测试
  // =========================================================================

  console.log("  ── loader ──");

  test("loadAllProfiles 加载所有角色", () => {
    const result = loadAllProfiles();
    assert.ok(result.profiles.length >= 5, `期望至少 5 个角色，实际 ${result.profiles.length}`);
    assert.equal(result.errors.length, 0, `加载错误: ${JSON.stringify(result.errors)}`);
  });

  test("findProfile 能找到 researcher", () => {
    const p = findProfile("researcher");
    assert.ok(p, "researcher 应存在");
    assert.equal(p!.capability, "read-write");
    assert.ok(p!.tools.includes("Write"), "researcher 应有 Write");
    assert.ok(p!.description.length > 0);
  });

  test("findProfile 能找到 implementer", () => {
    const p = findProfile("implementer");
    assert.ok(p, "implementer 应存在");
    assert.equal(p!.capability, "full");
    assert.ok(p!.tools.includes("Bash"));
    assert.ok(p!.tools.includes("Agent"));
  });

  test("findProfile 能找到 verifier", () => {
    const p = findProfile("verifier");
    assert.ok(p, "verifier 应存在");
    assert.equal(p!.capability, "execute");
    assert.ok(p!.tools.includes("Bash"), "verifier 应有 Bash");
    assert.ok(!p!.tools.includes("Write"), "verifier 不应有 Write");
  });

  test("findProfile 不存在的角色返回 undefined", () => {
    const p = findProfile("nonexistent-role");
    assert.equal(p, undefined);
  });

  test("getSystemPromptForRole 返回合并后的 system prompt", () => {
    const prompt = getSystemPromptForRole("researcher");
    assert.ok(prompt, "system prompt 不应为空");
    assert.ok(prompt!.includes("mypi"), "应包含通用约束");
    assert.ok(prompt!.includes("调研"), "应包含角色专属约束");
  });

  test("system prompt 合并了 base + role", () => {
    const prompt = getSystemPromptForRole("implementer");
    assert.ok(prompt!.includes("核心原则"), "base prompt 应包含核心原则");
    assert.ok(prompt!.includes("防止"), "implementer prompt 应包含铁律");
  });

  test("所有角色都有 systemPrompt", () => {
    const result = loadAllProfiles();
    for (const p of result.profiles) {
      assert.ok(p.systemPrompt.length > 0, `${p.name} 的 systemPrompt 不应为空`);
      assert.ok(p.tools.length > 0, `${p.name} 的 tools 不应为空`);
    }
  });

  // =========================================================================
  // factory 测试
  // =========================================================================

  console.log("  ── factory ──");

  test("createSubagent 从 researcher 产出 SubagentSpec", () => {
    const p = findProfile("researcher");
    assert.ok(p);
    const spec = createSubagent(p!, "调研 grok-build 的 Hook 机制");

    assert.equal(spec.name, "researcher-sub");
    assert.equal(spec.profileName, "researcher");
    assert.equal(spec.subagentType, "coder"); // read-write → coder
    assert.ok(spec.taskPrompt.includes("调研 grok-build"));
    assert.ok(!spec.taskPrompt.includes("一次性"), "prompt 不应含实例化方式相关的描述");
  });

  test("createSubagent implementer → subagentType=coder", () => {
    const p = findProfile("implementer");
    assert.ok(p);
    const spec = createSubagent(p!, "实现登录功能");
    assert.equal(spec.subagentType, "coder"); // full → coder
    assert.ok(spec.tools.includes("Write"));
    assert.ok(spec.tools.includes("Bash"));
  });

  test("createSubagent verifier → subagentType=explore", () => {
    const p = findProfile("verifier");
    assert.ok(p);
    const spec = createSubagent(p!, "运行 npm test");
    assert.equal(spec.subagentType, "explore"); // execute → explore
    assert.ok(spec.tools.includes("Bash"));
    assert.ok(!spec.tools.includes("Write"));
  });

  test("createSubagent 注入 profile 的工具白名单到 prompt", () => {
    const p = findProfile("researcher");
    assert.ok(p);
    const spec = createSubagent(p!, "调研");
    assert.ok(spec.taskPrompt.includes(spec.tools.join(", ")));
  });

  test("createSubagents 批量和单次行为一致", () => {
    const result = loadAllProfiles();
    const tasks = result.profiles.map((p) => `任务: ${p.name}`);
    const specs = createSubagents(result.profiles, tasks);
    assert.equal(specs.length, result.profiles.length);
    for (const spec of specs) {
      assert.ok(spec.taskPrompt.length > 0);
    }
  });

  test("createSubagents 长度不匹配时抛错", () => {
    const result = loadAllProfiles();
    assert.throws(() => {
      createSubagents(result.profiles, ["一个任务"]);
    });
  });

  if (failed > 0) {
    console.log(`  ${passed} passed, ${failed} failed\n`);
  } else {
    console.log(`  ${passed} passed\n`);
  }
}
