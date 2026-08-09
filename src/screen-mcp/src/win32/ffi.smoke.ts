// =============================================================================
// src/screen-mcp/src/win32/ffi.smoke.ts — Win32 FFI 冒烟（真实窗口验证）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/win32/ffi.smoke.ts（参考源 = MYPI_REF）
// 不 mock：验证 koffi 真能调 user32/gdi32（Step 2 核心验证点）。
//   测：屏幕尺寸 / 前台 hwnd / 标题 / 窗口枚举 / 截图（写 BMP）/ 输入（跳过——避免打扰用户）
// =============================================================================

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  captureScreenRegion,
  enumWindows,
  getForegroundHwnd,
  getScreenSize,
  getWindowRect,
  getWindowTitle,
  listWindows,
} from "./ffi.ts";

export interface SmokeResult {
  status: "ok" | "error";
  data: {
    checks: Array<{ name: string; ok: boolean; detail: string }>;
    [key: string]: unknown;
  };
}

export function runFfiSmoke(): SmokeResult {
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  // 1. 屏幕尺寸
  try {
    const s = getScreenSize();
    checks.push({ name: "screen-size", ok: s.width > 0 && s.height > 0, detail: `${s.width}x${s.height}` });
  } catch (e) {
    checks.push({ name: "screen-size", ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  // 2. 前台窗口 hwnd + 标题
  try {
    const hwnd = getForegroundHwnd();
    const title = getWindowTitle(hwnd);
    const rect = getWindowRect(hwnd);
    checks.push({
      name: "foreground-window",
      ok: hwnd !== 0,
      detail: `hwnd=${hwnd}, title="${title ?? "?"}", rect=${rect ? `${rect.x},${rect.y},${rect.width}x${rect.height}` : "null"}`,
    });
  } catch (e) {
    checks.push({ name: "foreground-window", ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  // 3. 窗口枚举
  try {
    const wins = listWindows();
    checks.push({
      name: "window-enum",
      ok: wins.length > 0,
      detail: `枚举 ${wins.length} 个可见窗口（例: "${wins[0]?.title?.slice(0, 40) ?? "?"}")`,
    });
  } catch (e) {
    checks.push({ name: "window-enum", ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  // 4. 区域截图（左上角 400x200，写 BMP 验证字节数）
  try {
    const bmp = captureScreenRegion(0, 0, 400, 200);
    const outDir = join(process.cwd(), ".mypi", "temp");
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, "screen-mcp-smoke.bmp");
    writeFileSync(outPath, bmp);
    checks.push({
      name: "screen-capture",
      ok: bmp.length > 54 + 400 * 200,
      detail: `BMP ${bmp.length} 字节 → ${outPath}`,
    });
  } catch (e) {
    checks.push({ name: "screen-capture", ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  // 5. EnumWindows 原始枚举（回调路径验证）
  try {
    const raw = enumWindows();
    checks.push({ name: "enum-callback", ok: raw.length >= 0, detail: `EnumWindows 回调 ${raw.length} 个（含隐藏）` });
  } catch (e) {
    checks.push({ name: "enum-callback", ok: false, detail: e instanceof Error ? e.message : String(e) });
  }

  const allOk = checks.every((c) => c.ok);
  return { status: allOk ? "ok" : "error", data: { checks, note: "输入原语（mouseClick/keyPress）不自动测——避免打扰用户" } };
}
