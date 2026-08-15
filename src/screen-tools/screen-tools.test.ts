// =============================================================================
// 测试：screen 工具服务（src/screen-tools/）
// 移植自参考源 openhand_service/tools/screen-tools.test.ts（参考源 = MYPI_REF），适配：
//   - import 路径（mcp-client → ../tools/builtins/mcp/mcp-client.ts 复用，06 移植）
//   - 测试执行改串行（{name, fn} 注册 + 末尾逐测试 await——本项目模式，参考 src/ocr/ocr.test.ts）
//   - mock 数据去盘符（proj → /mock/proj 等，no-user-path 硬规则）
// 覆盖（plan 闭环验证目标）：
//   1 唯一 MCP 面：server 只暴露 17 个 screen_*（tools/list 断言）——无 desktop_* 外露
//   2 screen-mcp 内部封装：dispatch 只经 ctx.call 调 desktop_*（screen-bridge.ts 是唯一依赖点）
//   3 确定性信号：指纹（content_changed/no_progress/region 归一化/Map 上限）+ 节流 + 超时
//   4 消化摘要：digestPerceive 窗口/区域/全屏三模式
//   5 dispatch 映射：17 工具 → 参数转换（mock call + mock Python exec）
//   6 server 协议：initialize / tools/list / tools/call（成功 + 错误）
// 不依赖真实引擎/屏幕/Python（mock call/exec 注入；桥接层 mock）。
// =============================================================================

import { strict as assert } from "node:assert";
import { Readable, Writable } from "node:stream";
import { execSync } from "node:child_process";

import { resetProgress, trackProgress, normalizeProgressKey, digestPerceive, extractPerceive } from "./digest.ts";
import { throttledMouse, resetThrottle, MOUSE_MIN_INTERVAL_MS } from "./throttle.ts";
import { withTimeout, TimeoutError } from "./timeout.ts";
import { dispatchScreenTool } from "./dispatch.ts";
import { startScreenToolServer } from "./server.ts";
import { startScreenToolService } from "./index.ts";
import { ScreenMcpBridge, ScreenMcpBridgeError, resolveScreenMcpBin } from "./screen-bridge.ts";
import { EXPOSED_TOOL_NAMES, OBSERVE_TOOL_NAMES, getScreenToolSchema, cacheScreenToolSchemas, resetScreenToolSchemaCache } from "./types.ts";
import { McpClientError } from "../tools/builtins/mcp/mcp-client.ts";

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 screen-tools（screen 工具服务）");

  // ---------------------------------------------------------------------------
  // 1. 工具定义（17 个 screen_*，无 desktop_* 外露）
  //    （工具面唯一事实源 = screen-mcp 引擎，消费层不再维护副本——工具面验证归引擎 self-test）
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // 2. 指纹跟踪（确定性信号）
  // ---------------------------------------------------------------------------

  test("指纹：内容变化 → content_changed，相同累积 → no_progress（≥3）", () => {
    resetProgress();
    const k = "fullscreen";
    const r1 = trackProgress(k, ["a", "b"]);
    assert.equal(r1.content_changed, true, "首次感知 content_changed=true");
    assert.equal(r1.no_progress, false);
    const r2 = trackProgress(k, ["a", "b"]);
    assert.equal(r2.content_changed, false, "内容相同 → false");
    assert.equal(r2.consecutive_same, 1);
    trackProgress(k, ["a", "b"]);
    const r4 = trackProgress(k, ["a", "b"]);
    assert.equal(r4.consecutive_same, 3, "连续 3 次相同");
    assert.equal(r4.no_progress, true, "no_progress=true（≥3）");
    // 内容变化后重置
    const r5 = trackProgress(k, ["c"]);
    assert.equal(r5.content_changed, true);
    assert.equal(r5.consecutive_same, 0);
    assert.equal(r5.no_progress, false);
  });

  test("指纹：region key 50px 网格归一化（坐标微调不新增 key）", () => {
    assert.equal(normalizeProgressKey("region:101,199,800x600"), "region:100,200,800x600");
    assert.equal(normalizeProgressKey("window:123"), "window:123");
    resetProgress();
    const k1 = trackProgress("region:101,199,800x600", ["x"]);
    const k2 = trackProgress("region:120,180,800x600", ["x"]); // 归一化后同 key（100,200）
    assert.equal(k1.consecutive_same, 0);
    assert.equal(k2.consecutive_same, 1, "归一化后同 key → 连续累积");
  });

  test("指纹：Map 上限 64（超限删最旧）", () => {
    resetProgress();
    for (let i = 0; i < 70; i++) {
      trackProgress(`region:${i},0,800x600`, [`t${i}`]);
    }
    // 不抛错 + 旧 key 被淘汰（再次感知旧 key = content_changed 重新开始）
    const old = trackProgress("region:0,0,800x600", ["t0"]);
    assert.equal(old.content_changed, true, "最旧 key 已被淘汰 → 重新计数");
  });

  // ---------------------------------------------------------------------------
  // 3. digestPerceive（S11 一体化：直接调 screen_perceive，透传引擎层摘要）
  // ---------------------------------------------------------------------------

  /** 构造 screen-mcp 风格 PerceiveResult（透传源） */
  function screenPerceiveResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      ok: true,
      window_focus: "fullscreen",
      no_progress: false,
      consecutive_same: 0,
      content_changed: true,
      elements_count: 2,
      ocr_count: 42,
      errHits: ["Parse error on line 3"],
      texts: ["File"],
      targets: [{ text: "File", x: 10, y: 20, w: 30, h: 10 }],
      ...overrides,
    };
  }

  test("digestPerceive：全屏模式 → 直接调 screen_perceive 并透传摘要", async () => {
    const calls: Array<[string, unknown]> = [];
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      if (tool === "screen_perceive") return screenPerceiveResult();
      return {};
    };
    const r = await digestPerceive(call, undefined, undefined);
    assert.equal(r.ok, true);
    assert.equal(r.elements_count, 2);
    assert.equal(r.ocr_count, 42);
    assert.deepEqual(r.errHits, ["Parse error on line 3"], "报错命中透传");
    assert.equal(r.texts[0], "File");
    assert.deepEqual(calls, [["screen_perceive", {}]], "全屏只调 screen_perceive");
  });

  test("digestPerceive：窗口级 → screen_perceive(target_hwnd)", async () => {
    const calls: Array<[string, unknown]> = [];
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      if (tool === "screen_perceive") return screenPerceiveResult({ window_focus: "window:123" });
      return {};
    };
    const r = await digestPerceive(call, 123, undefined);
    assert.equal(r.window_focus, "window:123");
    assert.deepEqual(calls, [["screen_perceive", { target_hwnd: 123 }]], "窗口级传 target_hwnd");
  });

  test("digestPerceive：区域级 → screen_perceive_region 且确定性信号透传（no_progress）", async () => {
    const call = async (tool: string, args: Record<string, unknown>) => {
      if (tool === "screen_perceive_region") {
        const { x, y, width, height } = args as { x: number; y: number; width: number; height: number };
        return screenPerceiveResult({ window_focus: `region:${x},${y},${width}x${height}`, no_progress: true, consecutive_same: 3 });
      }
      return {};
    };
    const region = { x: 100, y: 100, width: 800, height: 600 };
    const r = await digestPerceive(call, undefined, region);
    assert.equal(r.window_focus, "region:100,100,800x600");
    assert.equal(r.content_changed, true, "content_changed 透传");
    assert.equal(r.no_progress, true, "no_progress 透传（引擎层信号，消费层不重复计算）");
  });

  test("extractPerceive：元素坐标提取（rect → x/y/w/h）", () => {
    const r = extractPerceive({ elements: [{ text: "A", rect: { x: 1, y: 2, w: 3, h: 4 }, kind: "k" }], ocr_count: 7 });
    assert.deepEqual(r.elements[0], { text: "A", x: 1, y: 2, w: 3, h: 4, kind: "k" });
    assert.equal(r.ocr, 7);
  });

  // ---------------------------------------------------------------------------
  // 4. 节流 + 超时
  // ---------------------------------------------------------------------------

  test("throttledMouse：两次鼠标事件间隔 ≥120ms", async () => {
    resetThrottle();
    const timestamps: number[] = [];
    const call = async (_tool: string) => {
      timestamps.push(Date.now());
      return { ok: true };
    };
    await throttledMouse(call, { action: "click", x: 0, y: 0 });
    await throttledMouse(call, { action: "click", x: 1, y: 1 });
    const gap = timestamps[1]! - timestamps[0]!;
    assert.ok(gap >= MOUSE_MIN_INTERVAL_MS - 10, `间隔 ${gap} ≥ 120ms`);
  });

  test("withTimeout：超时抛 TimeoutError", async () => {
    const slow = new Promise((r) => setTimeout(r, 500));
    await assert.rejects(withTimeout(slow, 50, "test"), TimeoutError);
  });

  test("withTimeout：正常完成不抛", async () => {
    const fast = Promise.resolve(42);
    assert.equal(await withTimeout(fast, 50, "test"), 42);
  });

  // ---------------------------------------------------------------------------
  // 5. dispatch 映射（12 工具 → desktop_* 调用）
  // ---------------------------------------------------------------------------

  const makeCtx = (calls: Array<[string, Record<string, unknown>]>, exec = defaultExec) => {
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      return defaultPerceiveReturn(tool);
    };
    return { ctx: { call, py: { exec, venvPy: "python", projectRoot: "/mock/proj" } }, calls };
  };

  const defaultExec = ((cmd: string) => {
    // window-facts active/list → 返回窗口 JSON
    if (cmd.includes("window-facts.py") && cmd.includes("active")) {
      return JSON.stringify({ data: { active: { hwnd: 999 } } });
    }
    if (cmd.includes("window-facts.py") && cmd.includes("list")) {
      return JSON.stringify({ data: { windows: [{ hwnd: 42, title: "test.md - mypi", rect: { x: 0, y: 0, width: 100, height: 100 } }] } });
    }
    if (cmd.includes("win32-place.py")) return JSON.stringify({ ok: true });
    return "{}";
  }) as typeof execSync;

  const defaultPerceiveReturn = (tool: string): unknown => {
    if (tool === "desktop_windows_list") return { windows: [{ hwnd: 42, x: 0, y: 0, width: 1280, height: 800, visible: true, title: "a" }] };
    if (tool === "desktop_screen_size") return { width: 2560, height: 1440 };
    return {};
  };

  test("dispatch：screen_click → desktop_mouse(click) 且经节流", async () => {
    const { ctx, calls } = makeCtx([]);
    await dispatchScreenTool(ctx, "screen_click", { x: 10, y: 20 });
    const m = calls.find(([t]) => t === "desktop_mouse");
    assert.ok(m, "调用 desktop_mouse");
    assert.deepEqual((m as [string, Record<string, unknown>])[1], { action: "click", x: 10, y: 20 });
  });

  test("dispatch：screen_click double:true → desktop_mouse 透传 double + cmd=double_click（plan 62 双击原语——审查 🔴#2）", async () => {
    const { ctx, calls } = makeCtx([]);
    const r = (await dispatchScreenTool(ctx, "screen_click", { x: 10, y: 20, double: true })) as { cmd: string; ok: boolean };
    const m = calls.find(([t]) => t === "desktop_mouse");
    assert.ok(m, "调用 desktop_mouse");
    assert.deepEqual(
      (m as [string, Record<string, unknown>])[1],
      { action: "click", x: 10, y: 20, double: true },
      "double 透传（旧实现硬编码丢弃——审查 🔴#2）",
    );
    assert.equal(r.cmd, "double_click", "cmd 区分双击");
    assert.equal(r.ok, true);
  });

  test("dispatch：screen_click double:false/缺省 → 单击（不带 double 字段——行为保持）", async () => {
    for (const args of [{ x: 1, y: 2, double: false }, { x: 1, y: 2 }]) {
      const { ctx, calls } = makeCtx([]);
      const r = (await dispatchScreenTool(ctx, "screen_click", args)) as { cmd: string };
      const m = calls.find(([t]) => t === "desktop_mouse") as [string, Record<string, unknown>];
      assert.deepEqual(m[1], { action: "click", x: 1, y: 2 }, `args=${JSON.stringify(args)} → 无 double 字段`);
      assert.equal(r.cmd, "click", "cmd 单击");
    }
  });

  test("dispatch：screen_type → desktop_input(type 逐字符 + enter)", async () => {
    const { ctx, calls } = makeCtx([]);
    const r = (await dispatchScreenTool(ctx, "screen_type", { hwnd: 5, text: "ab" })) as { typed_chars: number };
    const inputs = calls.filter(([t]) => t === "desktop_input");
    assert.equal(inputs.length, 3, "2 字符 + 1 enter");
    assert.deepEqual((inputs[0] as [string, Record<string, unknown>])[1], { mode: "type", hwnd: 5, text: "a", send: "none" });
    assert.equal(r.typed_chars, 2);
  });

  test("dispatch：screen_hotkey → desktop_input(hotkey, keys 逗号分隔)", async () => {
    const { ctx, calls } = makeCtx([]);
    await dispatchScreenTool(ctx, "screen_hotkey", { hwnd: 5, keys: "ctrl, shift, v" });
    const hotkey = calls.find(([t]) => t === "desktop_input");
    assert.deepEqual((hotkey as [string, Record<string, unknown>])[1], { mode: "hotkey", hwnd: 5, keys: ["ctrl", "shift", "v"] });
  });

  test("dispatch：screen_scroll_page → 点击聚焦 + PageDown（confirm_with 提示）", async () => {
    const { ctx, calls } = makeCtx([]);
    const r = (await dispatchScreenTool(ctx, "screen_scroll_page", { x: 1, y: 2, hwnd: 5 })) as { confirm_with: string };
    assert.ok(calls.some(([t, a]) => t === "desktop_mouse" && a.action === "click"), "先点击聚焦");
    assert.ok(calls.some(([t, a]) => t === "desktop_input" && (a as Record<string, unknown>).mode === "hotkey" && (a as { keys: string[] }).keys[0] === "pagedown"));
    assert.equal(r.confirm_with, "screen_perceive");
  });

  test("dispatch：screen_window_title → window-facts CLI（确定性，不依赖 OCR）", async () => {
    const { ctx } = makeCtx([]);
    const r = (await dispatchScreenTool(ctx, "screen_window_title", { hwnd: 42 })) as { ok: boolean; title: string };
    assert.equal(r.ok, true);
    assert.equal(r.title, "test.md - mypi");
  });

  test("dispatch：screen_clear_obstacles → 只移接近全屏遮挡（保守规则）", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const rawList = {
      windows: [
        { hwnd: 1, x: 0, y: 0, width: 2560, height: 1440, visible: true, title: "遮挡窗口" }, // 全屏遮挡 → 移
        { hwnd: 2, x: 0, y: 0, width: 400, height: 300, visible: true, title: "小窗口" }, // 非全屏 → 不移
        { hwnd: 3, x: 0, y: 0, width: 2560, height: 1440, visible: true, title: "mypi" }, // 含关键字 → 不移
        { hwnd: 42, x: 100, y: 100, width: 800, height: 600, visible: true, title: "目标" }, // 目标自身
      ],
    };
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      if (tool === "desktop_windows_list") return rawList;
      if (tool === "desktop_screen_size") return { width: 2560, height: 1440 };
      return {};
    };
    const r = (await dispatchScreenTool({ call }, "screen_clear_obstacles", { target_hwnd: 42, target_keyword: "mypi" })) as { obstacles_found: number };
    const moves = calls.filter(([t]) => t === "desktop_window_move");
    assert.equal(moves.length, 1, "只移 1 个全屏遮挡");
    assert.equal(r.obstacles_found, 1);
  });

  test("dispatch：screen_windows_list → desktop_windows_list 透传（plan 36 hwnd 事实源）", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      return { windows: [{ hwnd: 42, title: "a", x: 0, y: 0, width: 800, height: 600, visible: true }] };
    };
    const r = (await dispatchScreenTool({ call }, "screen_windows_list", {})) as { windows: Array<Record<string, unknown>> };
    assert.deepEqual(calls, [["desktop_windows_list", {}]], "映射 desktop_windows_list");
    assert.equal(r.windows.length, 1, "窗口列表透传");
  });

  test("dispatch：screen_screen_size → desktop_screen_size 透传（plan 36 归一化基准）", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      return { width: 2560, height: 1440 };
    };
    const r = (await dispatchScreenTool({ call }, "screen_screen_size", {})) as { width: number; height: number };
    assert.deepEqual(calls, [["desktop_screen_size", {}]], "映射 desktop_screen_size");
    assert.deepEqual(r, { width: 2560, height: 1440 }, "屏幕尺寸透传");
  });

  test("dispatch：screen_input_method → 引擎原生 screen_* 透传（plan 56 输入法检测，bridge 对 screen_* 直透）", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      return { ok: true, input_method: "zh", hwnd: 42, window_title: "测试窗口" };
    };
    const r = (await dispatchScreenTool({ call }, "screen_input_method", {})) as {
      ok: boolean;
      input_method: string;
      hwnd: number;
    };
    assert.deepEqual(calls, [["screen_input_method", {}]], "直接调引擎 screen_input_method（无 desktop_* 映射）");
    assert.equal(r.input_method, "zh", "输入法状态透传");
    assert.equal(r.hwnd, 42, "hwnd 透传");
  });

  test("dispatch：screen_icons → 引擎原生直传（plan 59 YOLO 图标检测——参数原样透传，默认全屏）", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const call = async (tool: string, args: Record<string, unknown>) => {
      calls.push([tool, args]);
      return { ok: true, icons: [{ x1: 10, y1: 20, x2: 30, y2: 40, conf: 0.9 }], count: 1 };
    };
    const r = (await dispatchScreenTool({ call }, "screen_icons", { x: 100, y: 200, width: 400, height: 300 })) as {
      ok: boolean;
      count: number;
    };
    assert.deepEqual(calls, [["screen_icons", { x: 100, y: 200, width: 400, height: 300 }]], "参数原样透传（引擎 Number 容错）");
    assert.equal(r.ok, true, "ok 透传");
    assert.equal(r.count, 1, "图标数透传");
    // 无参 → 引擎默认全屏
    const calls2: Array<[string, Record<string, unknown>]> = [];
    await dispatchScreenTool({ call: async (t, a) => { calls2.push([t, a]); return { ok: true, icons: [], count: 0 }; } }, "screen_icons", {});
    assert.deepEqual(calls2, [["screen_icons", {}]], "无参透传（默认全屏语义在引擎侧）");
  });

  test("dispatch：未知工具抛 ERR_SCREEN_TOOL_UNKNOWN", async () => {
    const { ctx } = makeCtx([]);
    await assert.rejects(
      dispatchScreenTool(ctx, "screen_bad", {}),
      (e: Error) => e.message.includes("ERR_SCREEN_TOOL_UNKNOWN"),
    );
  });

  // ---------------------------------------------------------------------------
  // 6. server 协议（stdio 注入 mock streams）
  // ---------------------------------------------------------------------------

  const makeServer = (
    callImpl: (tool: string, args: Record<string, unknown>) => unknown = defaultPerceiveReturn,
    toolTimeoutMs = 5000,
    tools?: Array<{ name: string }>,
  ) => {
    const writes: string[] = [];
    const input = new Readable({ read() {} });
    const output = new Writable({
      write(chunk: unknown, _enc: unknown, cb: () => void) {
        writes.push(String(chunk));
        cb();
      },
    });
    const server = startScreenToolServer({
      tools: tools ?? [],
      call: async (tool: string, args: Record<string, unknown>) => callImpl(tool, args),
      input,
      output,
      toolTimeoutMs,
    });
    const send = (msg: unknown) => input.push(JSON.stringify(msg) + "\n");
    const lastResponse = () => {
      const lines = writes.join("").trim().split("\n");
      return JSON.parse(lines[lines.length - 1]!) as Record<string, unknown>;
    };
    return { send, lastResponse, server, writes };
  };

  test("server：initialize → 协议握手 + serverInfo", async () => {
    const { send, lastResponse, server } = makeServer();
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    await new Promise((r) => setTimeout(r, 20));
    const resp = lastResponse();
    assert.equal((resp.result as { protocolVersion: string }).protocolVersion, "2024-11-05");
    assert.equal((resp.result as { serverInfo: { name: string } }).serverInfo.name, "mypi-screen-tools");
    server.close();
  });

  test("server：tools/list → 透传传入工具（无 desktop_* 外露）", async () => {
    const { send, lastResponse, server } = makeServer(undefined, 5000, [
      { name: "screen_perceive" },
      { name: "screen_click" },
    ]);
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    await new Promise((r) => setTimeout(r, 20));
    const tools = (lastResponse().result as { tools: Array<{ name: string }> }).tools;
    assert.equal(tools.length, 2, "透传传入工具");
    assert.ok(tools.every((t) => t.name.startsWith("screen_")), "无 desktop_* 外露（唯一 MCP 面）");
    server.close();
  });

  test("server：tools/call 成功 → 结构化文本返回", async () => {
    const { send, lastResponse, server } = makeServer();
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "screen_click", arguments: { x: 1, y: 2 } } });
    await new Promise((r) => setTimeout(r, 1000)); // cmdClick 含 sleep(800) 渲染稳定
    const content = (lastResponse().result as { content: Array<{ text: string }> }).content[0]!.text;
    const parsed = JSON.parse(content) as { cmd: string; ok: boolean };
    assert.equal(parsed.cmd, "click");
    assert.equal(parsed.ok, true);
    server.close();
  });

  test("server：tools/call 失败 → isError 结构化错误", async () => {
    const { send, lastResponse, server } = makeServer(() => {
      throw new Error("[ERR_SCREEN_TOOL_UNKNOWN] 未知");
    });
    send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "screen_bad", arguments: {} } });
    await new Promise((r) => setTimeout(r, 50));
    const result = lastResponse().result as { isError: boolean; content: Array<{ text: string }> };
    assert.equal(result.isError, true);
    assert.ok(result.content[0]!.text.includes("ERR_SCREEN_TOOL_UNKNOWN"));
    server.close();
  });

  test("server：tools/call 超时 → isError（对齐 5s 预算）", async () => {
    const { send, lastResponse, server } = makeServer(
      () => new Promise((r) => setTimeout(r, 5000)),
      50, // 短超时：测试不真等 5s
    );
    send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "screen_click", arguments: { x: 1, y: 2 } } });
    await new Promise((r) => setTimeout(r, 150));
    const result = lastResponse().result as { isError: boolean; content: Array<{ text: string }> };
    assert.equal(result.isError, true);
    assert.ok(result.content[0]!.text.includes("timeout:"), "超时错误提示（timeout:<label>:<ms>）");
    server.close();
  });

  // ---------------------------------------------------------------------------
  // 7. ScreenMcpBridge（路径解析 + 错误映射）
  // ---------------------------------------------------------------------------

  test("resolveScreenMcpBin：SCREEN_MCP_BIN 环境变量覆盖", () => {
    const before = process.env.SCREEN_MCP_BIN;
    process.env.SCREEN_MCP_BIN = "/mock/screen-mcp.js";
    try {
      assert.equal(resolveScreenMcpBin(), "/mock/screen-mcp.js");
    } finally {
      if (before === undefined) delete process.env.SCREEN_MCP_BIN;
      else process.env.SCREEN_MCP_BIN = before;
    }
  });

  test("ScreenMcpBridge：call 错误映射（McpClientError → ScreenMcpBridgeError）", async () => {
    const bridge = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      clientFactory: () => {
        throw new McpClientError("ERR_MCP_TIMEOUT", "超时");
      },
    });
    await assert.rejects(bridge.call("desktop_windows_list", {}), (e: Error) => {
      assert.ok(e instanceof ScreenMcpBridgeError, "ScreenMcpBridgeError");
      assert.ok(e.message.includes("超时"));
      return true;
    });
  });

  test("ScreenMcpBridge：isError 返回 → ERR_SCREEN_MCP_TOOL_ERROR", async () => {
    const fakeClient = {
      initialize: async () => ({}),
      callTool: async () => ({ isError: true, content: [{ type: "text", text: "boom" }] }),
      close: () => {},
    };
    const bridge = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      clientFactory: () => fakeClient as never,
    });
    await assert.rejects(bridge.call("desktop_windows_list", {}), /boom/);
    bridge.close();
  });

  test("ScreenMcpBridge：结构化返回 unwrap（JSON 文本 → 对象）", async () => {
    const fakeClient = {
      initialize: async () => ({}),
      callTool: async () => ({ content: [{ type: "text", text: '{"a":1}' }] }),
      close: () => {},
    };
    const bridge = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      clientFactory: () => fakeClient as never,
    });
    const r = (await bridge.call("desktop_windows_list", {})) as { a: number };
    assert.equal(r.a, 1);
    bridge.close();
  });

  test("ScreenMcpBridge：desktop_mouse → screen_click 映射（S11 补漏回归）", async () => {
    // S11 e2e 实测回归：dispatch cmdClick/cmdScrollPage 聚焦点击走 desktop_mouse{action:click}
    const calls: string[] = [];
    const fakeClient = {
      initialize: async () => ({}),
      callTool: async (tool: string, args: Record<string, unknown>) => {
        calls.push(`${tool}:${JSON.stringify(args)}`);
        return { content: [{ type: "text", text: '{"cmd":"click","ok":true}' }] };
      },
      close: () => {},
    };
    const bridge = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      clientFactory: () => fakeClient as never,
    });
    const r = (await bridge.call("desktop_mouse", { action: "click", x: 100, y: 200 })) as { cmd: string };
    assert.equal(r.cmd, "click", "返回透传");
    assert.equal(calls.length, 1, "映射 1 次调用");
    assert.equal(calls[0], 'screen_click:{"x":100,"y":200}', `映射到 screen_click 且剥掉 action（实际 ${calls[0]}）`);
    bridge.close();
  });

  test("ScreenMcpBridge：desktop_mouse double → screen_click 保留 double（plan 62 链路贯通——审查 🔴#2）", async () => {
    // 完整链路：dispatch cmdClick(double) → desktop_mouse{double} → bridge adaptArgs 保留 double
    //   → 引擎 screen_click click handler double 分支（mcp-server.test.ts 已断言引擎侧）
    const calls: string[] = [];
    const fakeClient = {
      initialize: async () => ({}),
      callTool: async (tool: string, args: Record<string, unknown>) => {
        calls.push(`${tool}:${JSON.stringify(args)}`);
        return { content: [{ type: "text", text: '{"cmd":"double_click","ok":true}' }] };
      },
      close: () => {},
    };
    const bridge = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      clientFactory: () => fakeClient as never,
    });
    const r = (await bridge.call("desktop_mouse", { action: "click", x: 100, y: 200, double: true })) as { cmd: string };
    assert.equal(r.cmd, "double_click", "返回透传（引擎双击）");
    assert.equal(calls[0], 'screen_click:{"x":100,"y":200,"double":true}', `double 保留透传引擎（实际 ${calls[0]}）`);
    bridge.close();
  });

  test("ScreenMcpBridge：desktop_input type 映射（send:none → enter:false）", async () => {
    const calls: string[] = [];
    const fakeClient = {
      initialize: async () => ({}),
      callTool: async (tool: string, args: Record<string, unknown>) => {
        calls.push(`${tool}:${JSON.stringify(args)}`);
        return { content: [{ type: "text", text: '{"typed_chars":1}' }] };
      },
      close: () => {},
    };
    const bridge = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      clientFactory: () => fakeClient as never,
    });
    await bridge.call("desktop_input", { mode: "type", hwnd: 5, text: "a", send: "none" });
    assert.equal(calls[0], 'screen_type:{"hwnd":5,"text":"a","enter":false}', `type 逐字符语义（实际 ${calls[0]}）`);
    bridge.close();
  });

  test("ScreenMcpBridge：screen_type 超时放宽（per-tool——plan 53 Step 15：长文本人类化 52 字符可 >5s 实证）", async () => {
    // 挂起 client（永不 resolve）——断言各工具用各自的超时预算
    const hangClient = {
      initialize: async () => ({}),
      callTool: async () => new Promise(() => {}),
      close: () => {},
    };
    // screen_type（desktop_input mode=type → screen_type）→ 用 screenTypeTimeoutMs（100ms 注入断言
    // per-tool 生效；生产默认 30s 放宽），不用 callTimeoutMs
    const bridgeType = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      callTimeoutMs: 10_000,
      screenTypeTimeoutMs: 100,
      clientFactory: () => hangClient as never,
    });
    await assert.rejects(
      bridgeType.call("desktop_input", { mode: "type", hwnd: 5, text: "a", send: "none" }),
      (e: Error) => {
        assert.ok(e instanceof ScreenMcpBridgeError, "ScreenMcpBridgeError");
        assert.ok(e.message.includes("100ms"), `screen_type 用放宽超时（实际 ${e.message}——不用统一 callTimeoutMs）`);
        return true;
      },
    );
    bridgeType.close();
    // 其他工具（desktop_windows_list）→ 仍用统一 callTimeoutMs（100ms 注入）——不受 screen_type 放宽影响
    const bridgeOther = new ScreenMcpBridge({
      bin: "/mock/screen-mcp.js",
      callTimeoutMs: 100,
      screenTypeTimeoutMs: 1000,
      clientFactory: () => hangClient as never,
    });
    await assert.rejects(
      bridgeOther.call("desktop_windows_list", {}),
      (e: Error) => {
        assert.ok(e.message.includes("100ms"), `非 screen_type 用统一 callTimeoutMs（实际 ${e.message}）`);
        return true;
      },
    );
    bridgeOther.close();
  });

  // ---------------------------------------------------------------------------
  // plan 55：getScreenToolSchema 完整 schema 投影（运行时缓存优先，未缓存回退必填字段镜像）
  // ---------------------------------------------------------------------------

  test("getScreenToolSchema：未缓存 → 回退必填字段镜像（校验不依赖拉取成功）", () => {
    resetScreenToolSchemaCache();
    const s = getScreenToolSchema("screen_click");
    assert.ok(s, "白名单工具可得");
    assert.ok(!s!.description.includes("绝对像素"), "未缓存 → 镜像描述（无引擎语义）");
    assert.deepEqual(s!.inputSchema.required, ["x", "y"], "必填字段镜像（校验用）");
    assert.equal(getScreenToolSchema("screen_nonexistent"), null, "非白名单 → null");
  });

  test("getScreenToolSchema：缓存完整 schema → 完整投影（含参数 description——校验 + 描述同源）", () => {
    resetScreenToolSchemaCache();
    cacheScreenToolSchemas([
      {
        name: "screen_click",
        description: "screen_click：屏幕绝对像素坐标点击（非归一化）",
        inputSchema: {
          type: "object",
          properties: {
            x: { type: "number", description: "屏幕绝对像素 x" },
            y: { type: "number", description: "屏幕绝对像素 y" },
          },
          required: ["x", "y"],
        },
      },
      { name: "screen_window_move", description: "内部原语（非白名单）", inputSchema: { type: "object", properties: {} } },
    ]);
    const s = getScreenToolSchema("screen_click");
    assert.ok(s, "缓存命中");
    assert.ok(s!.description.includes("绝对像素"), "完整 description 投影（引擎语义——非镜像模板）");
    assert.ok(s!.inputSchema.properties.x!.description?.includes("绝对像素"), "参数 description 投影");
    assert.deepEqual(s!.inputSchema.required, ["x", "y"], "required 投影");
    assert.equal(getScreenToolSchema("screen_window_move"), null, "非白名单 → null（缓存含内部原语也不外露）");
    assert.equal(getScreenToolSchema("screen_nonexistent"), null, "非白名单 → null");
  });

  test("ScreenMcpBridge.listTools：填充完整 schema 缓存（getScreenToolSchema 投影源——listTools 后校验 + 描述同源）", async () => {
    resetScreenToolSchemaCache();
    const fakeClient = {
      initialize: async () => ({}),
      listTools: async () => [
        {
          name: "screen_click",
          description: "screen_click：屏幕绝对像素坐标点击（引擎契约）",
          inputSchema: {
            type: "object",
            properties: { x: { type: "number", description: "屏幕绝对像素 x" }, y: { type: "number", description: "屏幕绝对像素 y" } },
            required: ["x", "y"],
          },
        },
      ],
      callTool: async () => ({ content: [] }),
      close: () => {},
    };
    const bridge = new ScreenMcpBridge({ bin: "/mock/screen-mcp.js", clientFactory: () => fakeClient as never });
    try {
      const tools = await bridge.listTools();
      assert.equal(tools.length, 1, "listTools 返回引擎工具面");
      const s = getScreenToolSchema("screen_click");
      assert.ok(s!.description.includes("绝对像素"), "listTools 后 getScreenToolSchema 完整投影（校验 + 描述同源）");
      assert.ok(s!.inputSchema.properties.x!.description?.includes("绝对像素"), "参数 description 投影");
    } finally {
      bridge.close();
    }
  });

  // ---------------------------------------------------------------------------
  // 顺序执行（真正串行——沿用本项目测试模式，不 Promise.all 立即入队）
  // ---------------------------------------------------------------------------

  test("startScreenToolService：白名单过滤（mock 引擎 16 工具 → 暴露 15 个 screen_*，plan 56 +screen_input_method + plan 59 screen_icons）", async () => {
    // 构造引擎视角 16 工具（15 暴露 + 1 内部原语 screen_window_move）
    const engineTools = [
      ...EXPOSED_TOOL_NAMES.map((n) => ({ name: n, description: `mock ${n}`, inputSchema: { type: "object", properties: {} } })),
      { name: "screen_window_move", description: "内部原语", inputSchema: { type: "object", properties: {} } },
    ];
    const fakeClient = {
      initialize: async () => ({}),
      listTools: async () => engineTools,
      callTool: async () => ({ content: [{ type: "text", text: "{}" }] }),
      close: () => {},
    };
    const { server, bridge, tools } = await startScreenToolService({
      bridge: { bin: "/mock/screen-mcp.js", clientFactory: () => fakeClient as never },
    });
    try {
      assert.equal(tools.length, EXPOSED_TOOL_NAMES.length, `暴露面恰为白名单 ${EXPOSED_TOOL_NAMES.length} 个（实际 ${tools.length}）`);
      for (const t of tools) {
        assert.ok(EXPOSED_TOOL_NAMES.includes(t.name), `工具 ${t.name} 在白名单内`);
        assert.ok(t.name !== "screen_window_move", `内部原语 ${t.name} 不外露`);
      }
      assert.ok(tools.some((t) => t.name === "screen_windows_list"), "白名单含 screen_windows_list（hwnd 事实源——plan 36）");
      assert.ok(tools.some((t) => t.name === "screen_screen_size"), "白名单含 screen_screen_size（归一化基准——plan 36）");
      assert.ok(tools.some((t) => t.name === "screen_input_method"), "白名单含 screen_input_method（输入法检测——plan 56）");
      assert.ok(tools.some((t) => t.name === "screen_icons"), "白名单含 screen_icons（YOLO 图标检测——plan 59）");
    } finally {
      bridge.close();
    }
  });

  test("OBSERVE_TOOL_NAMES：大脑只读观察白名单 = 感知类 7 工具（操作类不在内——plan 56 只读通道约束 + plan 59 screen_icons）", () => {
    // 感知类全集（读）——与 cu_act 同源引擎
    for (const observe of OBSERVE_TOOL_NAMES) {
      assert.ok(EXPOSED_TOOL_NAMES.includes(observe), `观察白名单工具 ${observe} ∈ 暴露白名单（小脑可见）`);
    }
    assert.equal(OBSERVE_TOOL_NAMES.length, 7, "观察白名单恰 7 个（perceive/region/title/list/size/input_method + icons）");
    // 操作类（写）不在内——大脑只决策不下手，操作经 cu_act 小脑执行
    for (const op of ["screen_act", "screen_back", "screen_click", "screen_hotkey", "screen_type", "screen_scroll_page", "screen_layout_windows", "screen_clear_obstacles"]) {
      assert.ok(!OBSERVE_TOOL_NAMES.includes(op), `操作类 ${op} 不得进观察白名单（只读通道约束）`);
    }
    // plan 59：YOLO 视觉通道必在观察白名单（大脑 cu_observe 查图形元素——只读推理零副作用）
    assert.ok(OBSERVE_TOOL_NAMES.includes("screen_icons"), "screen_icons ∈ 观察白名单（YOLO 视觉通道）");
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

  console.log(`  screen-tools: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`screen-tools 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}
