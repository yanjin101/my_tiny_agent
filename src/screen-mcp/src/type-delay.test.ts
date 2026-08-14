// =============================================================================
// 测试：screen-mcp 键盘输入间隔决策（type-delay.ts——screen_type 超时修，plan 53 Step 15）
// 覆盖（用户三拍板 ③ 修 screen_type 超时）：
//   1 短文本（≤30 字符）保持原人类化间隔 60-150ms（pit83 防丢字符优先）
//   2 长文本（>30 字符）自动提速——间隔压缩到 [lo, hi]（均值 = 3.5s 预算 / 长度，抖动 ±20ms）
//   3 最坏总时长（长文本 × 上限）< 5000ms（5s 超时预算内——52 字符人类化间隔 60-150ms 超限实证）
//   4 间隔下限 ≥ 40ms（防丢字符下限——pit83：40ms 固定间隔仍可能丢输入，不更低）
// 纯函数测试（零 Win32/koffi 依赖）。
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 layout-norm.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import { humanizeDelayMs, LONG_TEXT_BUDGET_MS, MIN_HUMANIZE_MS, SHORT_TEXT_CHARS } from "./type-delay.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp type-delay（screen_type 长文本提速——plan 53 Step 15）");

  test("短文本（≤30 字符）：保持原人类化间隔 60-150ms（pit83 防丢字符优先）", () => {
    // 多次采样断言范围（随机函数——确定性边界）
    for (let i = 0; i < 200; i++) {
      const d = humanizeDelayMs(SHORT_TEXT_CHARS);
      assert.ok(d >= 60 && d <= 150, `短文本间隔 ${d} 应在 [60,150]`);
    }
    const d1 = humanizeDelayMs(1);
    assert.ok(d1 >= 60 && d1 <= 150, "单字符同人类化间隔");
  });

  test("长文本 52 字符（超时实证场景）：间隔压缩 + 最坏总时长 < 5s 超时上限", () => {
    // 52 字符人类化 60-150ms → 3.1-7.8s 超 5s 实证；提速后总时长必须 < 5000ms
    const mean = Math.max(MIN_HUMANIZE_MS, Math.min(130, Math.floor(LONG_TEXT_BUDGET_MS / 52)));
    const lo = Math.max(MIN_HUMANIZE_MS, mean - 15);
    const hi = mean + 15;
    for (let i = 0; i < 200; i++) {
      const d = humanizeDelayMs(52);
      assert.ok(d >= lo && d <= hi, `52 字符间隔 ${d} 应在 [${lo}, ${hi}]（提速压缩）`);
    }
    // 最坏总时长（全字符取上限）< 5000ms（5s 超时预算内）
    assert.ok(52 * hi < 5000, `52 × ${hi} = ${52 * hi}ms < 5000ms（5s 预算内）`);
    // 平均总时长 ≤ 预算
    assert.ok(52 * mean <= LONG_TEXT_BUDGET_MS, "均值总时长 ≤ 3.5s 提速预算");
  });

  test("长文本更长（100 字符）：间隔压到下限附近 + 总时长不灾难性爆炸", () => {
    const mean = Math.max(MIN_HUMANIZE_MS, Math.min(130, Math.floor(LONG_TEXT_BUDGET_MS / 100)));
    const lo = Math.max(MIN_HUMANIZE_MS, mean - 15);
    const hi = mean + 15;
    for (let i = 0; i < 200; i++) {
      const d = humanizeDelayMs(100);
      assert.ok(d >= lo && d <= hi, `100 字符间隔 ${d} 应在 [${lo}, ${hi}]`);
    }
    // 均值压到 40ms 防丢下限 → 总时长 ~4s；最坏抖动 ~5.5s（超时硬约束由 bridge/server 放宽 30s 兜底）
    assert.ok(100 * mean <= 4500, "100 字符均值总时长 ≤ 4.5s（下限 40ms 防丢）");
    assert.ok(100 * hi < 6000, `100 字符最坏总时长 ${100 * hi}ms < 6s（不灾难性爆炸）`);
  });

  test("间隔下限 ≥ 40ms（防丢字符下限——pit83 不更低）", () => {
    // 超长文本（均值压到下限）→ 间隔锁定 MIN_HUMANIZE_MS
    const d = humanizeDelayMs(10000);
    assert.ok(d >= MIN_HUMANIZE_MS, `间隔 ${d} ≥ ${MIN_HUMANIZE_MS}ms（防丢下限）`);
    const d2 = humanizeDelayMs(52);
    assert.ok(d2 >= MIN_HUMANIZE_MS, "52 字符间隔也 ≥ 下限");
  });

  test("边界：30（短）与 31（长）语义分界", () => {
    // 30 字符 → 短文本区间 [60,150]；31 字符 → 提速区间（均值 = 3500/31 ≈ 112）
    const d30 = humanizeDelayMs(30);
    assert.ok(d30 >= 60 && d30 <= 150, "30 字符保持原人类化间隔");
    const mean31 = Math.max(MIN_HUMANIZE_MS, Math.min(130, Math.floor(LONG_TEXT_BUDGET_MS / 31)));
    const d31 = humanizeDelayMs(31);
    assert.ok(d31 < 150, `31 字符进入提速（${d31} < 150）`);
    assert.ok(d31 >= mean31 - 15 && d31 <= mean31 + 15, "31 字符间隔落在提速区间");
  });

  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  type-delay: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`type-delay 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
