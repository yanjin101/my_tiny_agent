// =============================================================================
// 测试：配置系统
// =============================================================================

import { strict as assert } from "node:assert";
import { loadConfig, getActiveLLMConfig } from "../config.ts";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}: ${(e as Error).message}`);
  }
}

console.log("\n=== Config ===\n");

test("loadConfig 返回默认 provider", () => {
  const c = loadConfig();
  assert.ok(c.defaultProvider);
  assert.equal(typeof c.defaultProvider, "string");
});

test("loadConfig 包含 deepseek provider", () => {
  const c = loadConfig();
  assert.ok(c.providers.deepseek);
  assert.equal(c.providers.deepseek.type, "openai");
});

test("loadConfig 默认模型为 deepseek-v4-flash", () => {
  const c = loadConfig();
  assert.equal(c.defaultModel, "deepseek-v4-flash");
});

test("loadConfig loop.maxRounds > 0", () => {
  const c = loadConfig();
  assert.ok(c.loop.maxRounds > 0);
});

test("getActiveLLMConfig 返回模型和地址", () => {
  const c = loadConfig();
  const llm = getActiveLLMConfig(c);
  assert.ok(llm.model);
  assert.ok(llm.baseUrl);
  assert.equal(llm.provider, "deepseek");
});

test("环境变量覆盖 API Key", () => {
  const old = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "sk-test-override";
  const c = loadConfig();
  const llm = getActiveLLMConfig(c);
  assert.equal(llm.apiKey, "sk-test-override");
  process.env.DEEPSEEK_API_KEY = old;
});

console.log(`\nConfig: ${passed} 通过, ${failed} 失败\n`);
