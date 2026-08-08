// =============================================================================
// 测试：Context Compaction
// =============================================================================

import { strict as assert } from "node:assert";
import type { Message } from "../types.ts";
import { estimateTokens, estimateMessagesTokens } from "../compaction/types.ts";
import { shouldCompact, applyCompaction } from "../compaction/index.ts";

let passed = 0;
let failed = 0;

async function run() {
  // ========== Token 估算 ==========
  console.log("\n=== Token 估算 ===\n");

  doTest("空字符串估算为 0", () => {
    assert.equal(estimateTokens(""), 0);
  });

  doTest("纯英文按 0.3 token/字符", () => {
    // "hello" → 5 * 0.3 = 1.5 → ceil = 2
    assert.equal(estimateTokens("hello"), 2);
  });

  doTest("纯中文按 1.5 token/字符", () => {
    // "你好" → 2 * 1.5 = 3
    assert.equal(estimateTokens("你好"), 3);
  });

  doTest("混合中英文", () => {
    // "你好 world" → 你好(3) + 空格(0.3) + world(5*0.3=1.5) = 4.8 → ceil = 5
    const result = estimateTokens("你好 world");
    assert.ok(result > 0);
  });

  doTest("messages token 估算包含 overhead", () => {
    const msgs: Message[] = [
      { role: "system", content: "你好" },
      { role: "user", content: "hello" },
    ];
    const total = estimateMessagesTokens(msgs);
    // system(3) + 10 + user(2) + 10 = 25
    assert.equal(total, 25);
  });

  // ========== shouldCompact ==========
  console.log("\n=== shouldCompact ===\n");

  doTest("空消息不触发压缩", () => {
    assert.equal(shouldCompact([], 100000, 50000), false);
  });

  doTest("少量消息不触发压缩", () => {
    const msgs: Message[] = [
      { role: "system", content: "test" },
    ];
    assert.equal(shouldCompact(msgs, 100000, 50000), false);
  });

  // ========== applyCompaction ==========
  console.log("\n=== applyCompaction ===\n");

  doTest("压缩替换范围内的旧消息为摘要", () => {
    const msgs: Message[] = [
      { role: "system", content: "system prompt" },
      { role: "user", content: "第一轮" },
      { role: "assistant", content: "回答一" },
      { role: "user", content: "第二轮" },
    ];
    const result = applyCompaction(msgs, {
      summary: "用户问了两个问题",
      range: [1, 2],
      originalCount: 2,
      retries: 0,
    });
    // 4条 → 保留 system(0) + assistant摘要 + 第二轮 user(3) = 3条
    assert.equal(result.length, 3);
    assert.equal(result[0].role, "system");
    assert.equal(result[1].role, "assistant");
    assert.ok(result[1].content?.includes("用户问了两个问题"));
    assert.equal(result[2].role, "user");
    assert.equal(result[2].content, "第二轮");
  });

  console.log(`\nCompaction: ${passed} 通过, ${failed} 失败\n`);
  return { passed, failed };
}

function doTest(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}: ${(e as Error).message}`);
  }
}

export { run };
