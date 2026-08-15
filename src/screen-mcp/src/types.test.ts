// =============================================================================
// 测试：screen-mcp 工具 schema 单一事实源（SCREEN_TOOLS——plan 61 感知工具选型提示 + plan 62 双击）
// 覆盖（spec/design 测试接缝）：
//   1 SCREEN_TOOLS 16 工具齐全（契约对齐参考源冻结）
//   2 选型提示：windows_list/perceive/icons/act 等 description 含"何时用"选型提示
//     （确定性 win API / YOLO / OCR 三通道分工 + 禁用途——大脑选型引导，plan 61）
//   3 plan 62：screen_click double 可选参数（双击语义——required 不变 x/y，缺省单击）
// 纯数据测试（零 Win32 依赖）——直接断言引擎 schema 常量（单一事实源）。
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式，参考 layout-norm.test.ts）
// =============================================================================

import { strict as assert } from "node:assert";

import { SCREEN_TOOLS } from "./types.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp types（工具 schema 单一事实源——plan 61 选型提示）");

  const desc = (name: string): string => {
    const t = SCREEN_TOOLS.find((s) => s.name === name);
    assert.ok(t, `SCREEN_TOOLS 含 ${name}`);
    return t!.description;
  };

  test("SCREEN_TOOLS 16 工具齐全（契约对齐参考源冻结）", () => {
    const names = SCREEN_TOOLS.map((s) => s.name);
    for (const expected of [
      "screen_perceive", "screen_act", "screen_back", "screen_perceive_region",
      "screen_window_title", "screen_layout_windows", "screen_clear_obstacles",
      "screen_click", "screen_scroll_page", "screen_hotkey", "screen_type",
      "screen_windows_list", "screen_screen_size", "screen_input_method",
      "screen_icons", "screen_window_move",
    ]) {
      assert.ok(names.includes(expected), `缺少工具 ${expected}`);
    }
    assert.equal(names.length, 16, `工具面恰 16 个（实际 ${names.length}）`);
  });

  test("plan 61：screen_windows_list 选型提示（确定性 win API——布局/几何判断用它，不用 OCR 猜）", () => {
    const d = desc("screen_windows_list");
    assert.ok(d.includes("确定性"), "含确定性标注（win API）");
    assert.ok(d.includes("win API"), "含 win API 通道标识");
    assert.ok(d.includes("不用 OCR 猜"), "含禁用途引导（布局/几何判断不用 OCR）");
  });

  test("plan 61：screen_perceive 选型提示（OCR 文本——读内容用；不用于判布局/几何）", () => {
    const d = desc("screen_perceive");
    assert.ok(d.includes("OCR"), "含 OCR 通道标识");
    assert.ok(d.includes("读内容"), "含用途引导（读内容用）");
    assert.ok(d.includes("不用于判布局/几何"), "含禁用途引导（不用于判布局/几何）");
  });

  test("plan 61：screen_icons 选型提示（YOLO 视觉——图标定位；不用于判布局）", () => {
    const d = desc("screen_icons");
    assert.ok(d.includes("YOLO"), "含 YOLO 通道标识");
    assert.ok(d.includes("不用于判布局"), "含禁用途引导（不用于判布局）");
  });

  test("plan 61：screen_act 选型提示（确定性——激活窗口到前台，配合 win API 确认）", () => {
    const d = desc("screen_act");
    assert.ok(d.includes("确定性"), "含确定性标注");
    assert.ok(d.includes("win API"), "含 win API 配合引导");
  });

  test("plan 62：screen_click double 可选（双击语义——required 不变 x/y，缺省单击）", () => {
    const t = SCREEN_TOOLS.find((s) => s.name === "screen_click");
    assert.ok(t, "SCREEN_TOOLS 含 screen_click");
    const props = t!.inputSchema.properties;
    assert.equal(props.double!.type, "boolean", "double 为 boolean");
    assert.ok(props.double!.description!.includes("双击"), "double 描述含双击语义");
    assert.deepEqual(t!.inputSchema.required, ["x", "y"], "required 不变 x/y（double 可选不入 required）");
    assert.ok(t!.description.includes("double:true 双击"), "工具 description 含双击语义说明");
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

  console.log(`  types: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`screen-mcp types 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
