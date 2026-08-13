// =============================================================================
// src/judge-service/types.ts — 模块类型单一事实源
// 领域类型（JudgeVerdict/JudgeOptions/JudgeService 形状/错误码）取自 design §类型定义
// （原文落盘，改动须先改 design 再同步本文件）。
// 类型来源：DelegateFn 从 ../workflow/types.ts import type（type-only import 编译后擦除，
//   无运行时依赖——不 import workflow/capability 的 runtime/，模块边界 check 强制）。
// =============================================================================

import type { Service } from "@deepseek-ai/cordis";

import type { DelegateFn } from "../workflow/types.ts";

/** 裁决结论（对齐 judge-engine parseJudgeVerdict 输出 {ok, reason}） */
export interface JudgeVerdict {
  ok: boolean;
  reason: string;
}

/** judge 服务选项 */
export interface JudgeOptions {
  /** 验证 capability 名（必填——委派目标，如 verifier） */
  capability: string;
  /** 工作目录（透传 delegate；默认 process.cwd()） */
  cwd?: string;
  /** 委派超时毫秒（透传 capability delegate——仅默认委派通道；注入 delegate 无此参数） */
  timeoutMs?: number;
  /** 测试注入：委派函数（默认同进程 capability 服务 delegate） */
  delegate?: DelegateFn;
}

/** judge 服务形状（cordis Service——ctx.judge，实现见 services/judge.ts） */
export interface JudgeService extends Service {
  judge(task: string, opts: JudgeOptions): Promise<JudgeVerdict>;
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const JUDGE_ERROR_CODES = {
  INVALID_OPTIONS: "ERR_JUDGE_INVALID_OPTIONS",       // 参数校验失败（如 capability 缺失）——throw
  DELEGATION_FAILED: "ERR_JUDGE_DELEGATION_FAILED",   // 委派通道层失败（delegate 返回 error / ok=false）——返回 fail 裁决而非 throw
  VERDICT_INVALID: "ERR_JUDGE_VERDICT_INVALID",       // 裁决契约破坏（空/非 JSON）——throw fatal（对齐 judge-engine 现有行为）
} as const;
export type JudgeErrorCode = (typeof JUDGE_ERROR_CODES)[keyof typeof JUDGE_ERROR_CODES];
