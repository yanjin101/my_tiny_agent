// =============================================================================
// 测试：screen-mcp hotkey keys 解析（parseHotkeyKeys——plan 57 纯修饰键支持）
// 覆盖：
//   1 纯修饰键（ctrl,shift）→ valid（main null + modifiers 非空——切输入法）
//   2 主键 + 修饰（ctrl,shift,v）→ valid（main v + modifiers——既有用法不变）
//   3 单主键（enter/pageup/escape）→ valid
//   4 未知键（foo/无解析）→ invalid（main null + modifiers 空——不放宽）
//   5 空 keys → invalid
// 纯函数测试（零 Win32/koffi 依赖——只测解析判定逻辑）。
// 测试格式：{name, fn} 数组 + 末尾 for await 串行（本项目模式）
// =============================================================================

import { strict as assert } from "node:assert";

import { parseHotkeyKeys } from "./mcp-server.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp hotkey-parse（纯修饰键支持——plan 57）");

  test("纯修饰键 ctrl,shift → valid（main null + modifiers 非空——切输入法场景）", () => {
    const r = parseHotkeyKeys("ctrl,shift");
    assert.equal(r.valid, true, "纯修饰键合法（plan 57 放宽）");
    assert.equal(r.main, null, "无主键");
    assert.equal(r.modifiers.length, 2, "两个修饰键（ctrl+shift）");
  });

  test("主键 + 修饰 ctrl,shift,v → valid（main v + modifiers——既有用法不变）", () => {
    const r = parseHotkeyKeys("ctrl,shift,v");
    assert.equal(r.valid, true);
    assert.equal(r.main, "V".charCodeAt(0), "主键 v");
    assert.equal(r.modifiers.length, 2, "修饰 ctrl+shift");
  });

  test("单主键 enter → valid（main 0x0d）", () => {
    const r = parseHotkeyKeys("enter");
    assert.equal(r.valid, true);
    assert.equal(r.main, 0x0d, "enter → 0x0d");
    assert.equal(r.modifiers.length, 0);
  });

  test("单主键 pageup → valid（main VK.PAGEUP）", () => {
    const r = parseHotkeyKeys("pageup");
    assert.equal(r.valid, true);
    assert.equal(r.main, 0x21, "pageup → 0x21（VK.PAGEUP）");
  });

  test("未知键 foo → invalid（main null + modifiers 空——未知键不放宽）", () => {
    const r = parseHotkeyKeys("foo");
    assert.equal(r.valid, false, "未知键仍报无法解析（plan 57 只放宽纯修饰键）");
  });

  test("空 keys → invalid", () => {
    assert.equal(parseHotkeyKeys("").valid, false, "空 keys 无法解析");
    assert.equal(parseHotkeyKeys(undefined as unknown as string).valid, false, "undefined keys 无法解析");
  });

  test("纯修饰 + 主键混合顺序（shift,ctrl,v）→ valid（顺序无关）", () => {
    const r = parseHotkeyKeys("shift,ctrl,v");
    assert.equal(r.valid, true);
    assert.equal(r.main, "V".charCodeAt(0));
    assert.equal(r.modifiers.length, 2);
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

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`screen-mcp hotkey-parse 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
