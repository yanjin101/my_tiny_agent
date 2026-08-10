// =============================================================================
// src/openhands-mcp/output.ts — 输出/快照投影共享工具
// 多个命令 handler 共享（放独立文件避免 commands → cli 反向 import 环）。
// =============================================================================

import type { StateSnapshot } from "../openhands-client/index.ts";
import type { CliResult } from "./types.ts";

/** 成功输出：{"status":"ok","data":...} */
export function ok(data: unknown): CliResult {
  return { exitCode: 0, out: JSON.stringify({ status: "ok", data }, null, 2) + "\n" };
}

/** 失败输出：{"status":"error","code":"ERR_...","message":"..."} */
export function err(code: string, message: string): CliResult {
  return { exitCode: 1, out: JSON.stringify({ status: "error", code, message }, null, 2) + "\n" };
}

/** 快照投影（大脑可观测面：状态/会话/workflow/阶段/检查点/升级/时间） */
export function snapshotData(s: StateSnapshot): Record<string, unknown> {
  return {
    version: s.version,
    execution_status: s.execution_status,
    session_id: s.session_id,
    workflow_ref: s.workflow_ref,
    stage: s.stage,
    checkpoint: s.checkpoint,
    escalation: s.escalation,
    updated_at: s.updated_at,
  };
}
