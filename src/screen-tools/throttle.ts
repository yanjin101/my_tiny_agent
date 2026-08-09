// =============================================================================
// src/screen-tools/throttle.ts — 鼠标事件节流
// 移植自参考源 openhand_service/tools/throttle.ts（参考源 = MYPI_REF），
//   保留逻辑（冻结参考复制）。
// 坑 21 防驱动 bug：nuphus 非人类高频注入触发鼠标驱动异常（系统设置无法修复，
//   只能重连硬件）。源头预防：强制人类节奏，任意两次鼠标事件间隔 ≥120ms。
// 语义（对齐 engine）：节流后调用 call("desktop_mouse", args)——args 含
//   action 字段（click/scroll），desktop_mouse 是唯一受节流的 nuphus 工具。
// 模块级状态（单进程工具服务共享，对齐 engine 语义）。
// =============================================================================

import type { ToolCall } from "./types.ts";

export const MOUSE_MIN_INTERVAL_MS = 120;

let lastMouseTs = 0;

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 鼠标动作节流包装：距上次鼠标事件不足 120ms 则补足等待，再调 desktop_mouse */
export async function throttledMouse(call: ToolCall, args: Record<string, unknown>): Promise<unknown> {
  const now = Date.now();
  const wait = MOUSE_MIN_INTERVAL_MS - (now - lastMouseTs);
  if (wait > 0) await sleep(wait);
  lastMouseTs = Date.now();
  return call("desktop_mouse", args);
}

/** 测试辅助：重置节流状态（隔离测试） */
export function resetThrottle(): void {
  lastMouseTs = 0;
}
