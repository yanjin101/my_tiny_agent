// =============================================================================
// 测试：ApprovalPolicy 审批决策器（design §9.1 工具面闸门 + self-discipline guardrail 接入）
// 覆盖（plan 验收标准）：
//   1 既有三路：白名单 → approve_always / escalateReasons → escalate / 非白无 guardrail → reject
//   2 guardrail 接入：riskProvider LOW → approve_always / MEDIUM+HIGH+UNKNOWN → escalate
//   3 白名单优先：白名单工具不调 riskProvider（guardrail 只审非白名单动作）
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 ocr.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import { ApprovalPolicy } from "./approval.ts";
import type { RiskProvider } from "./guardrail.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 approval（ApprovalPolicy + guardrail 接入）");

  // ---- 既有三路（decide async 化后行为不变）----
  test("decide：白名单 → approve_always（不调 riskProvider）", async () => {
    let providerCalls = 0;
    const policy = new ApprovalPolicy({ allowPrefixes: ["mcp__plugin-computer-use_engine__"] });
    const riskProvider: RiskProvider = async () => {
      providerCalls++;
      return "HIGH";
    };
    const d = await policy.decide("mcp__plugin-computer-use_engine__screen_perceive", {
      riskProvider,
    });
    assert.equal(d.kind, "approve_always", "白名单工具直接放行");
    assert.equal(providerCalls, 0, "白名单工具不触发 guardrail（白名单优先）");
  });

  test("decide：escalateReasons → escalate（优先于 riskProvider）", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    const riskProvider: RiskProvider = async () => "LOW";
    const d = await policy.decide("screen_click", {
      escalateReasons: ["需要大脑确认"],
      riskProvider,
    });
    assert.equal(d.kind, "escalate", "显式 escalate 理由优先于 guardrail");
    assert.equal(d.reason, "需要大脑确认");
  });

  test("decide：无 riskProvider 非白名单 → reject（程序化第二道防线）", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    const d = await policy.decide("screen_window_move");
    assert.equal(d.kind, "reject");
  });

  // ---- guardrail 接入（self-discipline：guardrail 判定决定放行/escalate）----
  test("decide：riskProvider LOW → approve_always（正常动作放行）", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    const d = await policy.decide("screen_perceive", {
      riskProvider: async () => "LOW",
    });
    assert.equal(d.kind, "approve_always");
    assert.equal(d.reason, "guardrail 判定 LOW（正常动作）");
  });

  test("decide：riskProvider HIGH → escalate（布局越界风险）", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    const d = await policy.decide("screen_window_move", {
      riskProvider: async () => "HIGH",
    });
    assert.equal(d.kind, "escalate");
    assert.equal(d.reason, "guardrail 判定 HIGH（布局越界风险）");
  });

  test("decide：riskProvider MEDIUM → escalate", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    const d = await policy.decide("screen_click", {
      riskProvider: async () => "MEDIUM",
    });
    assert.equal(d.kind, "escalate");
  });

  test("decide：riskProvider UNKNOWN → escalate（保守，不静默放行）", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    const d = await policy.decide("screen_layout_windows", {
      riskProvider: async () => "UNKNOWN",
    });
    assert.equal(d.kind, "escalate");
    assert.equal(d.reason, "guardrail 判定 UNKNOWN（布局越界风险）");
  });

  test("decide：riskProvider 抛错 → 透传（消费方兜底，不静默放行）", async () => {
    const policy = new ApprovalPolicy({ allowPrefixes: [] });
    await assert.rejects(
      policy.decide("screen_window_move", {
        riskProvider: async () => {
          throw new Error("guardrail down");
        },
      }),
      /guardrail down/,
    );
  });

  // 顺序执行（真正串行——沿用本项目模式）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`approval 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
