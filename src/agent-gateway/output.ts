// =============================================================================
// src/agent-gateway/output.ts — CLI 输出工具（CLI Harness 标准）
// 成功：{"status":"ok","data":...}；失败：{"status":"error","code":"ERR_...","message":"...","[extra...]"}
// =============================================================================

import type { CliResult } from "./types.ts";

/** 成功输出：{"status":"ok","data":...} */
export function ok(data: unknown): CliResult {
  return { exitCode: 0, out: JSON.stringify({ status: "ok", data }, null, 2) + "\n" };
}

/** 失败输出：{"status":"error","code":"ERR_...","message":"..."} + extra 附加字段（如 sessionDir/output——调用方定位失败会话用，不破坏三字段契约） */
export function err(code: string, message: string, extra?: Record<string, unknown>): CliResult {
  const body: Record<string, unknown> = { status: "error", code, message };
  if (extra !== undefined) Object.assign(body, extra);
  return { exitCode: 1, out: JSON.stringify(body, null, 2) + "\n" };
}
