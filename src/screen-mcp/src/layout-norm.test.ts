// =============================================================================
// 测试：screen-mcp 三列布局归一化（plan 36 computer_use_user_interact——归一化坐标驱动布局）
// 覆盖（plan 验收 5「layout_windows 归一化参数生效，绝对像素计算正确」）：
//   1 resolveThreeScreenNorm：参数优先 → env OH_THREE_SCREEN_NORM → 默认 1/4 1/4 1/2
//   2 参数边界：非法（≤0/≥1/left+mid≥1/非有限数）→ null（调用方报错，不静默回退）
//   3 envThreeScreenNorm：解析 "0.25,0.25,0.5" / 非法 / 未设 → null
//   4 computeThreeColWidths：归一化 × 屏幕宽 → 绝对像素，三列连续排布铺满（w3 = 余量）
// 纯函数测试（零 Win32 依赖）——layoutWindows 的 SetWindowPos 调用断言归 self-test/smoke。
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 ocr.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import { computeThreeColWidths, envThreeScreenNorm, resolveThreeScreenNorm } from "./mcp-server.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp layout-norm（三列布局归一化——plan 36）");

  // ---- resolveThreeScreenNorm：解析优先级 ----
  test("resolveThreeScreenNorm：参数优先（norm_left/norm_mid）", () => {
    assert.deepEqual(resolveThreeScreenNorm({ norm_left: 0.2, norm_mid: 0.3 }), { left: 0.2, mid: 0.3 });
  });

  test("resolveThreeScreenNorm：单个参数缺失用默认 0.25", () => {
    assert.deepEqual(resolveThreeScreenNorm({ norm_left: 0.5 }), { left: 0.5, mid: 0.25 });
    assert.deepEqual(resolveThreeScreenNorm({ norm_mid: 0.5 }), { left: 0.25, mid: 0.5 });
  });

  test("resolveThreeScreenNorm：无参数 → env OH_THREE_SCREEN_NORM（设置时）", () => {
    const before = process.env.OH_THREE_SCREEN_NORM;
    process.env.OH_THREE_SCREEN_NORM = "0.2,0.3,0.5";
    try {
      assert.deepEqual(resolveThreeScreenNorm({}), { left: 0.2, mid: 0.3 });
    } finally {
      if (before === undefined) delete process.env.OH_THREE_SCREEN_NORM;
      else process.env.OH_THREE_SCREEN_NORM = before;
    }
  });

  test("resolveThreeScreenNorm：无参数 + env 未设 → 默认 1/4 1/4 1/2", () => {
    const before = process.env.OH_THREE_SCREEN_NORM;
    delete process.env.OH_THREE_SCREEN_NORM;
    try {
      assert.deepEqual(resolveThreeScreenNorm({}), { left: 0.25, mid: 0.25 });
    } finally {
      if (before !== undefined) process.env.OH_THREE_SCREEN_NORM = before;
    }
  });

  // ---- resolveThreeScreenNorm：参数边界（非法 → null，调用方报错不静默回退）----
  test("resolveThreeScreenNorm：非法参数 → null（≤0 / ≥1 / left+mid≥1 / 非有限数）", () => {
    assert.equal(resolveThreeScreenNorm({ norm_left: 0, norm_mid: 0.5 }), null, "left=0 非法");
    assert.equal(resolveThreeScreenNorm({ norm_left: 1, norm_mid: 0.5 }), null, "left=1 非法");
    assert.equal(resolveThreeScreenNorm({ norm_left: 0.6, norm_mid: 0.5 }), null, "left+mid≥1 非法（w3 无余量）");
    assert.equal(resolveThreeScreenNorm({ norm_left: -1, norm_mid: 0.5 }), null, "负数非法");
    assert.equal(resolveThreeScreenNorm({ norm_left: Number.NaN, norm_mid: 0.5 }), null, "NaN 非法");
    assert.equal(resolveThreeScreenNorm({ norm_left: "abc", norm_mid: 0.5 }), null, "非数字字符串非法");
  });

  // ---- envThreeScreenNorm：env 解析 ----
  test("envThreeScreenNorm：解析三值逗号串（取 left/mid）", () => {
    const before = process.env.OH_THREE_SCREEN_NORM;
    process.env.OH_THREE_SCREEN_NORM = "0.25,0.25,0.5";
    try {
      assert.deepEqual(envThreeScreenNorm(), { left: 0.25, mid: 0.25 });
    } finally {
      if (before === undefined) delete process.env.OH_THREE_SCREEN_NORM;
      else process.env.OH_THREE_SCREEN_NORM = before;
    }
  });

  test("envThreeScreenNorm：非法 env → null（未设/段数不足/越界）", () => {
    const before = process.env.OH_THREE_SCREEN_NORM;
    try {
      delete process.env.OH_THREE_SCREEN_NORM;
      assert.equal(envThreeScreenNorm(), null, "未设 → null");
      process.env.OH_THREE_SCREEN_NORM = "0.25"; // 段数不足
      assert.equal(envThreeScreenNorm(), null);
      process.env.OH_THREE_SCREEN_NORM = "1.5,0.25,0.5"; // 越界
      assert.equal(envThreeScreenNorm(), null);
      process.env.OH_THREE_SCREEN_NORM = "0.8,0.8,0.5"; // left+mid≥1
      assert.equal(envThreeScreenNorm(), null);
    } finally {
      if (before === undefined) delete process.env.OH_THREE_SCREEN_NORM;
      else process.env.OH_THREE_SCREEN_NORM = before;
    }
  });

  // ---- computeThreeColWidths：归一化 × 屏幕宽 → 绝对像素 ----
  test("computeThreeColWidths：2560 屏宽默认 1/4 1/4 1/2 → 640/640/1280", () => {
    assert.deepEqual(computeThreeColWidths(2560, { left: 0.25, mid: 0.25 }), { w1: 640, w2: 640, w3: 1280 });
  });

  test("computeThreeColWidths：自定义归一化连续排布铺满（w3 = 余量）", () => {
    assert.deepEqual(computeThreeColWidths(1920, { left: 0.3, mid: 0.3 }), { w1: 576, w2: 576, w3: 768 });
    assert.deepEqual(computeThreeColWidths(1000, { left: 0.2, mid: 0.3 }), { w1: 200, w2: 300, w3: 500 });
  });

  test("computeThreeColWidths：round 取整且三列总和 = 屏幕宽（不溢出不残缺）", () => {
    // 0.333×1000 = 333.33 → round 333；0.333×1000 → 333；w3 = 1000-333-333 = 334（余量入 right）
    const { w1, w2, w3 } = computeThreeColWidths(1000, { left: 1 / 3, mid: 1 / 3 });
    assert.equal(w1 + w2 + w3, 1000, "三列总和恒等于屏幕宽");
    assert.ok(w1 > 0 && w2 > 0 && w3 > 0, "三列均非零");
  });

  // 顺序执行（真正串行——沿用本项目测试模式）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  layout-norm: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`layout-norm 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
