// =============================================================================
// src/screen-tools/layout.ts — Python 确定性原语封装
// 移植自参考源 openhand_service/tools/layout.ts（参考源 = MYPI_REF），适配：
//   项目根 env（COMPUTER_USE_PROJECT_ROOT → OCR_PROJECT_ROOT，统一 src/ocr/ 风格）；
//   venv 探测（third_party/mcp/windows-mcp/venv + .mypi/mcp/venv → .mypi/ocr-venv，
//     env OCR_VENV_PY 优先，参考 src/ocr/win-ocr.ts:31-41）；
//   win32-place.py 路径（openhand_service/tools/ → src/screen-tools/）。
// 来源：engine.ts cmdWindowTitle / cmdLayoutWindows / cmdClearObstacles / getActiveHwnd
//   + resolveVenvPy（冻结参考复制）。
// 复用现有 CLI/脚本（不重写）：
//   - built-in-cli/window-facts/bin/window-facts.py（Win32 只读窗口枚举，确定性确认通道）
//   - src/screen-tools/win32-place.py（旧引擎布局原语，已迁入本目录）
// 路径不硬编码：projectRoot 由 OCR_PROJECT_ROOT 覆盖（默认项目根探测），venv 探测。
// =============================================================================

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { sleep } from "./throttle.ts";
import type { ToolCall } from "./types.ts";
import { toWindows, type CmdResult, type WindowTitleResult } from "./types.ts";

// ---------------------------------------------------------------------------
// 路径解析（不硬编码）
// ---------------------------------------------------------------------------

/** 项目根（OCR_PROJECT_ROOT 覆盖；默认从 cwd 向上探测，标志 = src/screen-tools/ 目录） */
export function resolveProjectRoot(): string {
  if (process.env.OCR_PROJECT_ROOT) return process.env.OCR_PROJECT_ROOT;
  // 从 cwd 向上找：含 src/screen-tools/ 的目录 = 项目根（src/ocr/win-ocr.ts 同风格）
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src", "screen-tools", "win32-place.py"))) return dir;
    const parent = join(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/** Python venv 探测：env OCR_VENV_PY → .mypi/ocr-venv（07 部署，winrt 3.2.1）→ "python" */
export function resolveVenvPy(projectRoot: string): string {
  const candidates = [
    process.env.OCR_VENV_PY,
    join(projectRoot, ".mypi", "ocr-venv", "Scripts", "python.exe"),
  ].filter((p): p is string => typeof p === "string" && p.length > 0);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[1] ?? "python";
}

/** window-facts CLI 脚本路径 */
function windowFactsScript(projectRoot: string): string {
  return join(projectRoot, "built-in-cli", "window-facts", "bin", "window-facts.py");
}

/** win32-place 原语脚本路径（旧引擎归档后引用断裂，迁入本项目 src/screen-tools/） */
function win32PlaceScript(projectRoot: string): string {
  return join(projectRoot, "src", "screen-tools", "win32-place.py");
}

export interface PyEnvOptions {
  projectRoot?: string;
  venvPy?: string;
  /** 测试注入：execSync 替换 */
  exec?: typeof execSync;
}

function toExec(options: PyEnvOptions): typeof execSync {
  return options.exec ?? execSync;
}

/** 当前前台窗口 hwnd（window-facts.py active） */
export function getActiveHwnd(options: PyEnvOptions = {}): number {
  const projectRoot = options.projectRoot ?? resolveProjectRoot();
  const py = options.venvPy ?? resolveVenvPy(projectRoot);
  const wf = windowFactsScript(projectRoot);
  // Windows execSync 走 cmd.exe，点开头正斜杠路径解析失败 → 用绝对路径
  const out = toExec(options)(`"${py}" "${wf}" active`, { encoding: "utf-8" });
  return Number(JSON.parse(out).data.active.hwnd);
}

/** 确定性获取窗口标题（Win32 只读，毫秒级，不受 OCR 影响）——确认当前打开的文档 */
export function cmdWindowTitle(targetHwnd: number, options: PyEnvOptions = {}): WindowTitleResult {
  const projectRoot = options.projectRoot ?? resolveProjectRoot();
  const py = options.venvPy ?? resolveVenvPy(projectRoot);
  const wf = windowFactsScript(projectRoot);
  const out = toExec(options)(`"${py}" "${wf}" list`, { encoding: "utf-8" });
  const d = JSON.parse(out) as { data?: { windows?: Array<Record<string, unknown>> } };
  const w = (d?.data?.windows ?? []).find((x) => x?.hwnd === targetHwnd);
  return {
    cmd: "window_title",
    ok: !!w,
    hwnd: targetHwnd,
    title: w ? String(w.title ?? null) : null,
    rect: w ? (w.rect as WindowTitleResult["rect"]) ?? null : null,
  };
}

/**
 * 确定性布局（顶层约束）：用户终端左半边，目标窗口右半边。
 * 用本地 Win32 原语（ShowWindow + SetWindowPos）直接摆位置，不用 Win 分屏快捷键、
 * 不用 nuphus move/resize（原因见 engine 注释：hotkey 全局按键作用于发键瞬间前台、
 * Electron 记忆窗口几何还原，坑 22/26/27）。
 */
export async function cmdLayoutWindows(
  call: ToolCall,
  leftHwnd: number,
  rightHwnd: number,
  options: PyEnvOptions = {},
): Promise<CmdResult> {
  // ⚠️ 双实现差异（plan 37，agent.md 纪律 10）：本 Python 路径仅二列 + 硬编码 1280×1400（2560 屏宽假设），
  //   未同步引擎 FFI 路径（mcp-server.ts layoutWindows）的三列归一化（norm_left/norm_mid，plan 36）。
  //   当前无活跃使用者（tool-service 已删，http 生产路径走 bridge.call 直通引擎 FFI 归一化生效）；
  //   stdio 遗留路径（entry.ts → dispatch）复用前需同步三列+归一化。schema 承诺 mid_hwnd/norm_*，本路径静默丢弃——勿按 schema 传参。
  const projectRoot = options.projectRoot ?? resolveProjectRoot();
  const py = options.venvPy ?? resolveVenvPy(projectRoot);
  const placeScript = win32PlaceScript(projectRoot);
  const target = [
    { hwnd: leftHwnd, x: 0, y: 0, width: 1280, height: 1400 }, // 左半
    { hwnd: rightHwnd, x: 1280, y: 0, width: 1280, height: 1400 }, // 右半
  ];
  const place = (t: { hwnd: number; x: number; y: number; width: number; height: number }) => {
    try {
      const out = toExec(options)(`"${py}" "${placeScript}" ${t.hwnd} ${t.x} ${t.y} ${t.width} ${t.height}`, {
        encoding: "utf-8",
        timeout: 8000,
      });
      return JSON.parse(out) as { ok: boolean; error?: string };
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }
  };
  const apply = async () => {
    for (const t of target) {
      const r = place(t);
      if (!r.ok) console.error(`  ⚠️ win32-place 失败: ${r.error}`);
      await sleep(300);
    }
    await sleep(1200); // 窗口管理器稳定
  };
  const verify = async () => {
    const windows = toWindows(await call("desktop_windows_list", {}));
    const l = windows.find((w) => w?.hwnd === leftHwnd);
    const r = windows.find((w) => w?.hwnd === rightHwnd);
    const okL = l !== undefined && Math.abs(Number(l.x) - 0) < 60 && Number(l.width) >= 1000;
    const okR = r !== undefined && Math.abs(Number(r.x) - 1280) < 60 && Number(r.width) >= 1000;
    return {
      ok: !!(okL && okR),
      left: l ? { hwnd: l.hwnd, rect: [l.x, l.y, l.width, l.height] } : null,
      right: r ? { hwnd: r.hwnd, rect: [r.x, r.y, r.width, r.height] } : null,
    };
  };
  await apply();
  let v = await verify();
  if (!v.ok) {
    // Electron 可能还原窗口几何 → 重试一次
    await sleep(1000);
    await apply();
    v = await verify();
  }
  return { cmd: "layout_windows", ...v, via: "win32-place" };
}

/**
 * 清除遮挡窗口（确定性）：只移「接近全屏」且覆盖目标中心、标题不含目标关键字的窗口。
 * 保守规则：普通窗口（用户终端/对话框）绝不移；只有全屏遮挡才影响全屏感知。
 */
export async function cmdClearObstacles(
  call: ToolCall,
  targetHwnd: number,
  targetKeyword: string,
): Promise<CmdResult> {
  const screen = (await call("desktop_screen_size", {})) as Record<string, unknown> | null;
  const sw = Number(screen?.width ?? 2560);
  const sh = Number(screen?.height ?? 1440);
  const windows = toWindows(await call("desktop_windows_list", {}));
  const t = windows.find((x) => x?.hwnd === targetHwnd);
  const cx = t ? Number(t.x) + Number(t.width) / 2 : -1;
  const cy = t ? Number(t.y) + Number(t.height) / 2 : -1;

  const moved: Array<{ hwnd: unknown; title: string }> = [];
  for (const w of windows) {
    if (!w || w.hwnd === targetHwnd || !w.visible || cx < 0) continue;
    const title = String(w.title ?? "");
    if (title.includes(targetKeyword)) continue; // 目标窗口（同名多窗口也保留）
    // 只移接近全屏的窗口（≥90% 屏幕面积），普通窗口绝不碰
    const isFullscreen = Number(w.width) >= sw * 0.9 && Number(w.height) >= sh * 0.9;
    if (!isFullscreen) continue;
    const covers = Number(w.x) <= cx && cx <= Number(w.x) + Number(w.width) && Number(w.y) <= cy && cy <= Number(w.y) + Number(w.height);
    if (covers) {
      await call("desktop_window_move", { hwnd: w.hwnd, x: -32000, y: -32000 });
      moved.push({ hwnd: w.hwnd, title: title.slice(0, 40) });
    }
  }
  return { cmd: "clear_obstacles", ok: true, obstacles_found: moved.length, moved };
}
