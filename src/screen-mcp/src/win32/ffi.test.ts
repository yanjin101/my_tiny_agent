// =============================================================================
// 测试：screen-mcp Win32 FFI（plan 56——输入法检测原语；plan 62——双击 + Win 键注入修复）
// 覆盖：lcidToInputMethod 纯函数判定（en/zh/null 三态 + 高位 sort ID 幂等）——
//   **mock LCID 判定，不依赖真实输入法状态**（不真调 GetForegroundWindow/GetKeyboardLayout；
//   koffi 加载 user32 是 Windows 专属 + 前台窗口/输入法状态多变，判定的确定性逻辑 = lcidToInputMethod）。
//   + plan 62：mouseClick/mouseDoubleClick/keyPress **事件序列级断言**（setMockFfi 注入 mock
//   FFI 函数表——零真实输入；mouseDoubleClick 双击间隔 busy-wait 80ms 真实执行，断言耗时区间）。
// 测试执行串行（{name, fn} 注册 + 末尾逐测试 await——本项目模式）。
// =============================================================================

import { strict as assert } from "node:assert";

import { keyPress, INPUT_LAYOUT, imeModeToInputMethod, lcidToInputMethod, mouseClick, mouseDoubleClick, setMockFfi, typeText, VK } from "./ffi.ts";

/** 构造 mock FFI 函数表（record 每次调用——事件序列断言用；mapVirtualKey 返回 mock 扫描码） */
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
    keybdEvent: (...args: number[]) => {
      rec("keybdEvent", ...args);
    },
    sendInput: (...args: unknown[]) => {
      // Buffer 快照（keyPress 复用同一 INPUT 缓冲——按下/抬起两次发送，只存引用会读到改写后的值）
      rec("sendInput", ...args.map((a) => (Buffer.isBuffer(a) ? Buffer.from(a) : a)));
      return 1;
    },
    mapVirtualKey: (code: number, type: number) => {
      rec("mapVirtualKey", code, type);
      return code + 0x100; // mock 扫描码 = VK + 0x100（断言 wScan 写入用）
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

  console.log("\n📦 screen-mcp-ffi（Win32 FFI 输入法检测 + 双击/Win 键注入）");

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

  // ---------------------------------------------------------------------------
  // plan 57：IME 中英模式判定（ImmGetConversionStatus——GetKeyboardLayout 只判布局，
  //   shift 中英切换不改 HKL；conversion & IME_CMODE_ALPHANUMERIC(0x0001) = 英文模式）
  // ---------------------------------------------------------------------------

  test("imeModeToInputMethod：ALPHANUMERIC 置位（shift 切换后）→ en", () => {
    assert.equal(imeModeToInputMethod(0x0001), "en", "IME_CMODE_ALPHANUMERIC → en");
    assert.equal(imeModeToInputMethod(0x2001), "en", "高位标志不影响（0x2000|0x0001）→ en");
  });

  test("imeModeToInputMethod：未置位（中文模式）→ zh", () => {
    assert.equal(imeModeToInputMethod(0x0000), "zh", "conversion=0 → zh");
    assert.equal(imeModeToInputMethod(0x2000), "zh", "非 ALPHANUMERIC 标志 → zh");
  });

  // ---------------------------------------------------------------------------
  // plan 62：双击原语 + Win 键注入修复（setMockFfi 注入——事件序列级断言，零真实输入）
  // ---------------------------------------------------------------------------

  test("mouseClick：单击 = setCursorPos + left down/up 各 1 次（行为保持）", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      mouseClick(10, 20);
      const mouseEvents = calls.filter((c) => c.fn === "mouseEvent");
      assert.deepEqual(calls[0], { fn: "setCursorPos", args: [10, 20] }, "先移动鼠标");
      assert.equal(mouseEvents.length, 2, "left down/up 各 1 次");
      assert.deepEqual(mouseEvents.map((c) => c.args), [[0x0002, 0, 0, 0, 0], [0x0004, 0, 0, 0, 0]], "LEFtdown→LEFTUP");
    } finally {
      setMockFfi(null);
    }
  });

  test("mouseDoubleClick：双击 = setCursorPos + left down/up ×2，间隔 ≥80ms", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      const t0 = Date.now();
      mouseDoubleClick(100, 200);
      const elapsed = Date.now() - t0;
      const mouseEvents = calls.filter((c) => c.fn === "mouseEvent");
      assert.deepEqual(calls[0], { fn: "setCursorPos", args: [100, 200] }, "先移动鼠标");
      assert.equal(mouseEvents.length, 4, "left down/up ×2");
      assert.deepEqual(
        mouseEvents.map((c) => c.args),
        [[0x0002, 0, 0, 0, 0], [0x0004, 0, 0, 0, 0], [0x0002, 0, 0, 0, 0], [0x0004, 0, 0, 0, 0]],
        "LEFtdown→LEFTUP→LEFtdown→LEFTUP（两次 down/up）",
      );
      assert.ok(elapsed >= 78, `双击间隔 busy-wait 80ms（实际 ${elapsed}ms）`);
      assert.ok(elapsed < 500, "间隔不超 Windows 双击阈值（500ms）");
    } finally {
      setMockFfi(null);
    }
  });

  test("keyPress：win 修饰键 + 主键（win+R）→ 修饰键走 SendInput 扫描码，主键 keybd_event", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      keyPress(0x52 /* VK_R */, [VK.LWIN]);
      const sendInputs = calls.filter((c) => c.fn === "sendInput");
      const keybdEvents = calls.filter((c) => c.fn === "keybdEvent");
      // 修饰键按下 + 抬起 = 2 次 SendInput（带扫描码）；主键按下/抬起 = 2 次 keybd_event
      assert.equal(sendInputs.length, 2, "Win 键 SendInput 按下+抬起");
      assert.equal(keybdEvents.length, 2, "主键 keybd_event 按下+抬起");
      assert.deepEqual(keybdEvents.map((c) => c.args), [[0x52, 0, 0, 0], [0x52, 0, 0x0002, 0]], "主键 keybd_event 按下→KEYUP");
      // SendInput INPUT 缓冲：**真实 ABI 断言（审查 🔴#1——旧测试硬编码 28/@4/@6 与实现同错）**：
      //   buffer 长度 = sizeof(INPUT)（cbSize 真实值，x64=40/x86=28），wVk/wScan/dwFlags 按
      //   INPUT_LAYOUT 运行时探测偏移（x64: @8/@10/@12）
      const down = sendInputs[0]!.args[1] as Buffer;
      const up = sendInputs[1]!.args[1] as Buffer;
      assert.equal(down.length, INPUT_LAYOUT.cbSize, "INPUT 缓冲长度 = sizeof(INPUT)（cbSize 真实值）");
      assert.equal(sendInputs[0]!.args[2], INPUT_LAYOUT.cbSize, "cbSize 参数 = sizeof(INPUT)（x64=40，非 28）");
      assert.equal(down.readUInt32LE(0), 1, "INPUT_KEYBOARD = 1");
      assert.equal(down.readUInt16LE(INPUT_LAYOUT.wVk), VK.LWIN, "ki.wVk = VK_LWIN（x64 @8）");
      assert.equal(down.readUInt16LE(INPUT_LAYOUT.wScan), (VK.LWIN + 0x100) & 0xffff, "ki.wScan = MapVirtualKey 扫描码（x64 @10）");
      assert.equal(down.readUInt32LE(INPUT_LAYOUT.dwFlags), 0x0008, "dwFlags = KEYEVENTF_SCANCODE（x64 @12）");
      assert.equal(up.readUInt32LE(INPUT_LAYOUT.dwFlags), 0x0008 | 0x0002, "抬起 dwFlags = SCANCODE | KEYUP");
    } finally {
      setMockFfi(null);
    }
  });

  test("keyPress：纯修饰键（ctrl,shift 切输入法）→ SendInput 路径（plan 57 回归，原 sendModifierChord 行为保持）", () => {    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      keyPress(null, [VK.CONTROL, VK.SHIFT]);
      const sendInputs = calls.filter((c) => c.fn === "sendInput");
      const keybdEvents = calls.filter((c) => c.fn === "keybdEvent");
      assert.equal(sendInputs.length, 4, "ctrl,shift 按下 ×2 + 抬起 ×2（全 SendInput 扫描码）");
      assert.equal(keybdEvents.length, 0, "无 keybd_event（纯修饰键）");
      assert.equal(calls.filter((c) => c.fn === "mapVirtualKey").length, 2, "扫描码映射 ×2");
      // 顺序：ctrl down → shift down → ctrl up → shift up（正序按下/抬起——与 sendModifierChord 一致）
      assert.deepEqual(sendInputs.map((c) => c.args[0]), [1, 1, 1, 1], "cInputs = 1（逐键发送）");
      assert.deepEqual(sendInputs.map((c) => (c.args[1] as Buffer).length), [INPUT_LAYOUT.cbSize, INPUT_LAYOUT.cbSize, INPUT_LAYOUT.cbSize, INPUT_LAYOUT.cbSize], "全部 INPUT 缓冲 = sizeof(INPUT)");
      const ctrlDown = sendInputs[0]!.args[1] as Buffer;
      assert.equal(ctrlDown.readUInt16LE(INPUT_LAYOUT.wVk), VK.CONTROL, "第一个 = ctrl 按下（x64 wVk@8）");
      assert.equal(ctrlDown.readUInt32LE(INPUT_LAYOUT.dwFlags), 0x0008, "按下 flags = SCANCODE");
      const ctrlUp = sendInputs[2]!.args[1] as Buffer;
      assert.equal(ctrlUp.readUInt32LE(INPUT_LAYOUT.dwFlags), 0x0008 | 0x0002, "ctrl 抬起 flags = SCANCODE|KEYUP");
    } finally {
      setMockFfi(null);
    }
  });

  test("keyPress：纯 shift（中英切换）→ keybd_event 路径（plan 57 修正——SendInput SCANCODE 对 TSF 中英切换无效，实测 2026-08-15）", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      keyPress(null, [VK.SHIFT]);
      assert.equal(calls.filter((c) => c.fn === "keybdEvent").length, 2, "纯 shift 走 keybd_event 按下+抬起");
      assert.equal(calls.filter((c) => c.fn === "sendInput").length, 0, "不走 SendInput（SendInput SCANCODE 对 TSF 中英切换无效）");
      assert.equal(calls.filter((c) => c.fn === "mapVirtualKey").length, 0, "无扫描码映射");
      assert.deepEqual(calls.filter((c) => c.fn === "keybdEvent").map((c) => c.args), [[VK.SHIFT, 0, 0, 0], [VK.SHIFT, 0, 0x0002, 0]], "shift down→KEYUP");
    } finally {
      setMockFfi(null);
    }
  });

  test("INPUT_LAYOUT：x64/x86 ABI 布局探测（cbSize + ki 偏移——审查 🔴#1 真实 ABI，防硬编码单一 arch）", () => {
    // 实机证据（审查 openhandsocr-reviewer x64）：sizeof(INPUT)=40、union 从 offset 8 起
    // （wVk@8/wScan@10/dwFlags@12）；x86：sizeof=28、union@4（wVk@4/wScan@6/dwFlags@8）
    if (process.arch === "x64") {
      assert.equal(INPUT_LAYOUT.cbSize, 40, "x64 sizeof(INPUT)=40（cbSize 必须 = sizeof，28 会 ERROR_INVALID_PARAMETER）");
      assert.equal(INPUT_LAYOUT.wVk, 8, "x64 ki.wVk@8（union 从 offset 8 起——ULONG_PTR 8 字节对齐）");
      assert.equal(INPUT_LAYOUT.wScan, 10, "x64 ki.wScan@10");
      assert.equal(INPUT_LAYOUT.dwFlags, 12, "x64 ki.dwFlags@12");
    } else {
      assert.equal(INPUT_LAYOUT.cbSize, 28, "x86 sizeof(INPUT)=28");
      assert.equal(INPUT_LAYOUT.wVk, 4, "x86 ki.wVk@4");
      assert.equal(INPUT_LAYOUT.wScan, 6, "x86 ki.wScan@6");
      assert.equal(INPUT_LAYOUT.dwFlags, 8, "x86 ki.dwFlags@8");
    }
  });

  test("keyPress：SendInput 返回 0 → 抛 ERR_SCREEN_MCP_FFI（不静默——审查 🔴#1 返回值检查）", () => {
    const mock = {
      sendInput: () => 0, // 失败（返回 0）
      getLastError: () => 87, // ERROR_INVALID_PARAMETER（cbSize 错误典型值）
      mapVirtualKey: (code: number) => code + 0x100,
    };
    setMockFfi(mock);
    try {
      assert.throws(() => keyPress(null, [VK.LWIN]), (e: Error) => {
        assert.ok(e.message.includes("ERR_SCREEN_MCP_FFI"), `错误前缀（实际 ${e.message}）`);
        assert.ok(e.message.includes("GetLastError=87"), `错误码诊断信息（实际 ${e.message}）`);
        return true;
      });
    } finally {
      setMockFfi(null);
    }
  });

  test("typeText：Unicode 字符 → SendInput KEYEVENTF_UNICODE（真实 ABI：wVk=0 + wScan@真实偏移 + cbSize=sizeof——审查 🔴#1 typeUnicodeChar 同步修）", async () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      await typeText("中", { humanize: false, delayMs: 0 });
      const sendInputs = calls.filter((c) => c.fn === "sendInput");
      assert.equal(sendInputs.length, 2, "Unicode down/up ×2");
      assert.equal(calls.filter((c) => c.fn === "keybdEvent").length, 0, "Unicode 字符不走 keybd_event");
      const down = sendInputs[0]!.args[1] as Buffer;
      assert.equal(down.length, INPUT_LAYOUT.cbSize, "INPUT 缓冲 = sizeof(INPUT)（cbSize 真实值）");
      assert.equal(down.readUInt32LE(0), 1, "INPUT_KEYBOARD = 1");
      assert.equal(down.readUInt16LE(INPUT_LAYOUT.wVk), 0, "UNICODE 模式 wVk = 0");
      assert.equal(down.readUInt16LE(INPUT_LAYOUT.wScan), "中".charCodeAt(0), "wScan = UTF-16 码元（x64 @10）");
      assert.equal(down.readUInt32LE(INPUT_LAYOUT.dwFlags), 0x0004, "dwFlags = KEYEVENTF_UNICODE");
      const up = sendInputs[1]!.args[1] as Buffer;
      assert.equal(up.readUInt32LE(INPUT_LAYOUT.dwFlags), 0x0004 | 0x0002, "抬起 = UNICODE | KEYUP");
    } finally {
      setMockFfi(null);
    }
  });

  test("keyPress：无修饰单键 → keybd_event（无 sendInput/mapVirtualKey——行为保持）", () => {
    const { calls, mock } = makeMockFfi();
    setMockFfi(mock);
    try {
      keyPress(0x0d /* VK_RETURN */);
      assert.equal(calls.filter((c) => c.fn === "keybdEvent").length, 2, "keybd_event 按下+抬起");
      assert.equal(calls.filter((c) => c.fn === "sendInput").length, 0, "无 SendInput");
      assert.equal(calls.filter((c) => c.fn === "mapVirtualKey").length, 0, "无扫描码映射");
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

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`screen-mcp-ffi 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
