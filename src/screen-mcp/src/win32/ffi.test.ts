// =============================================================================
// 测试：screen-mcp Win32 FFI（plan 56——输入法检测原语）
// 覆盖：lcidToInputMethod 纯函数判定（en/zh/null 三态 + 高位 sort ID 幂等）——
//   **mock LCID 判定，不依赖真实输入法状态**（不真调 GetForegroundWindow/GetKeyboardLayout；
//   koffi 加载 user32 是 Windows 专属 + 前台窗口/输入法状态多变，判定的确定性逻辑 = lcidToInputMethod）。
// 测试执行串行（{name, fn} 注册 + 末尾逐测试 await——本项目模式）。
// =============================================================================

import { strict as assert } from "node:assert";

import { lcidToInputMethod } from "./ffi.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp-ffi（Win32 FFI 输入法检测）");

  test("lcidToInputMethod：0x0409（美式英语）→ en", () => {
    assert.equal(lcidToInputMethod(0x0409), "en", "美式英语 LCID → en");
  });

  test("lcidToInputMethod：简体中文 LCID（0x0804/0x0404/0x1004）→ zh", () => {
    assert.equal(lcidToInputMethod(0x0804), "zh", "zh-CN → zh");
    assert.equal(lcidToInputMethod(0x0404), "zh", "zh-TW → zh");
    assert.equal(lcidToInputMethod(0x1004), "zh", "zh-HK → zh");
  });

  test("lcidToInputMethod：其他语言（日/法/德）→ null（无法判定）", () => {
    assert.equal(lcidToInputMethod(0x0411), null, "日语 → null");
    assert.equal(lcidToInputMethod(0x040c), null, "法语 → null");
    assert.equal(lcidToInputMethod(0x0407), null, "德语 → null");
    assert.equal(lcidToInputMethod(0x0000), null, "空 LCID → null");
  });

  test("lcidToInputMethod：高位 sort ID 不影响判定（& 0xffff 幂等——HKL 完整值直接判定）", () => {
    // GetKeyboardLayout 返回 HKL（高 16 位 = sort ID），判定只取低 16 位语言 ID
    assert.equal(lcidToInputMethod(0x04090409), "en", "0x04090409 低 16 位 0x0409 → en");
    assert.equal(lcidToInputMethod(0x08040404), "zh", "0x08040404 低 16 位 0x0404 → zh");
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
  if (failed > 0) throw new Error(`screen-mcp-ffi 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
