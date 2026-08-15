// =============================================================================
// 测试：screen-mcp mcp-server（plan 62——click handler 双击分支）
// 覆盖：click(double:true) → mouseDoubleClick 路径（事件序列 ×4）+ cmd=double_click；
//   click 缺省 → mouseClick 路径（×2）+ cmd=click（行为保持）。
// mock 方式：setMockFfi 注入 mock FFI 函数表（零真实输入——click 的鼠标动作经 ffi() 解析
//   到 mock 表；断言到事件序列级，证明分支选择了 mouseDoubleClick / mouseClick 路径）。
//   测试末尾 setMockFfi(null) 恢复（防跨测试文件缓存污染，参照 resetProgress 惯例）。
// 测试格式：{name, fn} 数组 + 末尾逐测试 await（本项目模式）。
// =============================================================================

import { strict as assert } from "node:assert";

import { click } from "./mcp-server.ts";
import { setMockFfi } from "./win32/ffi.ts";

/** 构造 mock FFI 函数表（record 调用——事件序列断言用） */
function makeMockFfi() {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const rec = (fn: string, ...args: unknown[]) => {
    calls.push({ fn, args });
  };
  const mock = {
    setCursorPos: (x: number, y: number) => {
      rec("setCursorPos", x, y);
      return 1;
    },
    mouseEvent: (...args: number[]) => {
      rec("mouseEvent", ...args);
    },
  };
  return { calls, mock };
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-mcp-server（mcp-server click handler——plan 62 双击分支）");

  test("click：double:true → mouseDoubleClick 路径（事件序列 ×4）+ cmd=double_click", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      const r = click({ x: 100, y: 200, double: true });
      assert.equal(r.cmd, "double_click", "cmd 区分双击");
      assert.equal(r.ok, true);
      assert.equal(r.x, 100);
      assert.equal(r.y, 200);
      const mouseEvents = calls.filter((c) => c.fn === "mouseEvent");
      assert.equal(mouseEvents.length, 4, "双击 = left down/up ×2（mouseDoubleClick 路径）");
      assert.deepEqual(
        mouseEvents.map((c) => c.args),
        [[0x0002, 0, 0, 0, 0], [0x0004, 0, 0, 0, 0], [0x0002, 0, 0, 0, 0], [0x0004, 0, 0, 0, 0]],
        "LEFtdown→LEFTUP→LEFtdown→LEFTUP",
      );
    } finally {
      setMockFfi(null);
    }
  });

  test("click：缺省（无 double）→ mouseClick 路径（事件序列 ×2）+ cmd=click（行为保持）", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      const r = click({ x: 10, y: 20 });
      assert.equal(r.cmd, "click", "cmd 单击");
      assert.equal(r.ok, true);
      const mouseEvents = calls.filter((c) => c.fn === "mouseEvent");
      assert.equal(mouseEvents.length, 2, "单击 = left down/up ×1（mouseClick 路径）");
      assert.deepEqual(mouseEvents.map((c) => c.args), [[0x0002, 0, 0, 0, 0], [0x0004, 0, 0, 0, 0]]);
    } finally {
      setMockFfi(null);
    }
  });

  test("click：double 非 true（false/字符串/缺省）→ 单击路径（严格 === true 判定）", () => {
    for (const d of [false, "true", 1, undefined]) {
      const { calls, mock } = makeMockFfi();
      setMockFfi(mock);
      try {
        const args: Record<string, unknown> = { x: 1, y: 2 };
        if (d !== undefined) args.double = d;
        const r = click(args);
        assert.equal(r.cmd, "click", `double=${String(d)} → 单击`);
        assert.equal(calls.filter((c) => c.fn === "mouseEvent").length, 2);
      } finally {
        setMockFfi(null);
      }
    }
  });

  test("click：x/y Number 容错（字符串坐标）→ 解析 + cmd 正常", () => {
    const { mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      const r = click({ x: "30", y: "40" });
      assert.equal(r.cmd, "click");
      assert.equal(r.x, 30);
      assert.equal(r.y, 40);
    } finally {
      setMockFfi(null);
    }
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

  console.log(`  mcp-server: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`screen-mcp mcp-server 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
