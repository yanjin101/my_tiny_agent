// =============================================================================
// src/screen-tools/dispatch.ts — screen 工具分发（18 个 screen_*）
// 移植自参考源 openhand_service/tools/dispatch.ts（参考源 = MYPI_REF），
//   保留逻辑（冻结参考复制，剔除废弃的 screen_scroll——滚动统一用
//   screen_scroll_page 键盘翻页，坑 23/28）。超时包装统一在 server.ts 层做
//   （所有工具调用 5s 预算，对齐一步 ≤5s 验收标准），本文件只做映射 + 参数转换。
// screen-mcp 细节：全部经 ctx.call（ScreenMcpBridge.call）调用 desktop_*，不外露。
// =============================================================================

import { sleep, throttledMouse } from "./throttle.ts";
import { digestPerceive } from "./digest.ts";
import {
  cmdClearObstacles,
  cmdLayoutWindows,
  cmdWindowTitle,
  getActiveHwnd,
  type PyEnvOptions,
} from "./layout.ts";
import type { DigestOptions } from "./digest.ts";
import { toWindows, type CmdResult, type PerceiveResult, type ScrollPageResult, type ToolCall, type WindowTitleResult } from "./types.ts";

export interface DispatchContext {
  /** screen-mcp 调用入口（ScreenMcpBridge.call） */
  call: ToolCall;
  /** layout Python 环境（测试注入） */
  py?: PyEnvOptions;
  /** digest 选项（tempDir 等，测试注入） */
  digest?: DigestOptions;
}

/** 激活目标窗口（API 激活 + 轮询校验，失败点击标题栏突破前台锁） */
async function cmdAct(ctx: DispatchContext, hwnd: number): Promise<CmdResult> {
  await ctx.call("desktop_window_activate", { hwnd });
  for (let i = 0; i < 2; i++) {
    await sleep(1000);
    const active = getActiveHwnd(ctx.py);
    if (active === hwnd) return { cmd: "act", ok: true, active };
    console.error(`  ⚠️ activate 未生效（active=${active} ≠ ${hwnd}）检测 ${i + 1}/2`);
  }
  // 尝试2：模拟用户点击目标窗口标题栏（Windows 前台锁拒绝 SetForegroundWindow，
  //         注入的鼠标点击被当作用户输入 → 突破锁）。点标题栏而非内容区（避免误触编辑器）
  try {
    const windows = toWindows(await ctx.call("desktop_windows_list", {}));
    const t = windows.find((w) => w?.hwnd === hwnd);
    if (t && typeof t.x === "number") {
      const cx = Number(t.x) + Number(t.width) / 2;
      const cy = Number(t.y) + 15; // 标题栏高度约 30px，点标题栏中心行
      console.error(`  ⚠️ API 激活失败，模拟点击目标窗口标题栏 (${cx}, ${cy})`);
      await throttledMouse(ctx.call, { action: "click", x: cx, y: cy });
      for (let i = 0; i < 2; i++) {
        await sleep(1000);
        const active = getActiveHwnd(ctx.py);
        if (active === hwnd) return { cmd: "act", ok: true, active, via: "click" };
        console.error(`  ⚠️ 点击后仍未切换（active=${active}）检测 ${i + 1}/2`);
      }
    }
  } catch (e) {
    console.error(`  ⚠️ 模拟点击失败: ${(e as Error)?.message}`);
  }
  return { cmd: "act", ok: false, active: getActiveHwnd(ctx.py) };
}

/** 归还前台（耐心 + 点击 fallback）——确认阶段第一步 */
async function cmdBack(ctx: DispatchContext, hwnd: number): Promise<CmdResult> {
  await ctx.call("desktop_window_activate", { hwnd });
  for (let i = 0; i < 2; i++) {
    await sleep(800);
    const active = getActiveHwnd(ctx.py);
    if (active === hwnd) return { cmd: "back", ok: true, active };
    console.error(`  ⚠️ 归还未生效（active=${active} ≠ ${hwnd}）检测 ${i + 1}/2`);
  }
  try {
    const windows = toWindows(await ctx.call("desktop_windows_list", {}));
    const t = windows.find((w) => w?.hwnd === hwnd);
    if (t && typeof t.x === "number") {
      const cx = Number(t.x) + Number(t.width) / 2;
      const cy = Number(t.y) + 15; // 标题栏
      console.error(`  ⚠️ API 归还未生效，模拟点击目标窗口标题栏 (${cx}, ${cy})`);
      await throttledMouse(ctx.call, { action: "click", x: cx, y: cy });
      for (let i = 0; i < 2; i++) {
        await sleep(800);
        const active = getActiveHwnd(ctx.py);
        if (active === hwnd) return { cmd: "back", ok: true, active, via: "click" };
      }
    }
  } catch (e) {
    console.error(`  ⚠️ 模拟点击失败: ${(e as Error)?.message}`);
  }
  return { cmd: "back", ok: false, active: getActiveHwnd(ctx.py) };
}

/** 翻页滚动（键盘，可靠）：点击聚焦 → PageDown/PageUp → 渲染稳定（确认留给 screen_perceive） */
async function cmdScrollPage(ctx: DispatchContext, x: number, y: number, hwnd: number, direction: string): Promise<ScrollPageResult> {
  await throttledMouse(ctx.call, { action: "click", x, y }); // 点击聚焦目标区域
  await sleep(600);
  const key = direction === "up" ? "pageup" : "pagedown";
  await ctx.call("desktop_input", { mode: "hotkey", hwnd, keys: [key] });
  await sleep(1200); // 渲染稳定
  return {
    cmd: "scroll_page",
    ok: true,
    x,
    y,
    hwnd,
    direction: direction === "up" ? "up" : "down",
    confirm_with: "screen_perceive", // 提示：下一步必须 screen_perceive 确认生效（content_changed）
  };
}

/** 点击（double:true = 双击——文件关联/启动应用，plan 62；节流 + 渲染稳定等待） */
async function cmdClick(ctx: DispatchContext, x: number, y: number, double = false): Promise<CmdResult> {
  await throttledMouse(ctx.call, { action: "click", x, y, ...(double ? { double: true } : {}) });
  await sleep(800); // 点击后渲染稳定
  return { cmd: double ? "double_click" : "click", x, y, ok: true };
}

async function cmdType(ctx: DispatchContext, hwnd: number, text: string): Promise<CmdResult> {
  for (const ch of text) {
    await ctx.call("desktop_input", { mode: "type", hwnd, text: ch, send: "none" });
    await sleep(120);
  }
  await sleep(800);
  await ctx.call("desktop_input", { mode: "hotkey", hwnd, keys: ["enter"] });
  return { cmd: "type", ok: true, typed_chars: text.length, slow: true };
}

async function cmdHotkey(ctx: DispatchContext, hwnd: number, keys: string[]): Promise<CmdResult> {
  await ctx.call("desktop_input", { mode: "hotkey", hwnd, keys });
  await sleep(600);
  return { cmd: "hotkey", keys, ok: true };
}

/** 17 工具分发（对齐 engine dispatchScreenTool）——未知工具抛 ERR_SCREEN_TOOL_UNKNOWN */
export async function dispatchScreenTool(
  ctx: DispatchContext,
  name: string,
  args: Record<string, unknown>,
): Promise<PerceiveResult | CmdResult | WindowTitleResult | ScrollPageResult | Record<string, unknown>> {
  switch (name) {
    case "screen_perceive":
      return await digestPerceive(
        ctx.call,
        args.target_hwnd !== undefined ? Number(args.target_hwnd) : undefined,
        undefined,
        ctx.digest,
        args.roi !== undefined ? String(args.roi) : undefined,
      );
    case "screen_perceive_region":
      return await digestPerceive(
        ctx.call,
        undefined,
        { x: Number(args.x), y: Number(args.y), width: Number(args.width), height: Number(args.height) },
        ctx.digest,
      );
    case "screen_window_title":
      return cmdWindowTitle(Number(args.hwnd), ctx.py);
    case "screen_scroll_page":
      return await cmdScrollPage(ctx, Number(args.x), Number(args.y), Number(args.hwnd), String(args.direction ?? "down"));
    case "screen_act":
      return await cmdAct(ctx, Number(args.hwnd));
    case "screen_back":
      return await cmdBack(ctx, Number(args.hwnd));
    case "screen_click":
      return await cmdClick(ctx, Number(args.x), Number(args.y), args.double === true); // plan 62：double 透传（双击——文件关联/启动应用）
    case "screen_layout_windows":
      return await cmdLayoutWindows(ctx.call, Number(args.left_hwnd), Number(args.right_hwnd), ctx.py);
    case "screen_clear_obstacles":
      return await cmdClearObstacles(ctx.call, Number(args.target_hwnd), String(args.target_keyword ?? ""));
    case "screen_hotkey":
      return await cmdHotkey(ctx, Number(args.hwnd), String(args.keys ?? "")
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean));
    case "screen_type":
      return await cmdType(ctx, Number(args.hwnd), String(args.text ?? ""));
    // plan 36 新增（搭屏 workflow 能力）：确定性只读工具 → desktop_* 透传（bridge TOOL_MAP 已映射）
    case "screen_windows_list":
      return (await ctx.call("desktop_windows_list", {})) as Record<string, unknown>;
    case "screen_screen_size":
      return (await ctx.call("desktop_screen_size", {})) as Record<string, unknown>;
    // plan 56 新增（大脑只读观察——cu_observe/cu_input_method）：引擎原生 screen_* 工具，
    //   bridge mapTool 对 screen_* 名直接透传（无需 desktop_* 映射）
    case "screen_input_method":
      return (await ctx.call("screen_input_method", {})) as Record<string, unknown>;
    // plan 59 新增（YOLO 图标检测——大脑 cu_observe 视觉通道）：引擎原生 screen_* 直传
    //   （screen_icons 参数原样透传——x/y/width/height 可选，默认全屏）
    case "screen_icons":
      return (await ctx.call("screen_icons", args)) as Record<string, unknown>;
    default:
      throw new Error(`[ERR_SCREEN_TOOL_UNKNOWN] 未知 screen 工具: ${name}`);
  }
}

export type { PerceiveResult, WindowTitleResult };
