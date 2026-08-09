// =============================================================================
// openhand_service/approval.ts — 审批决策器（design §9.1 工具面闸门）
// kimi 发 request_permission → 决策器裁决：
//   白名单 → approve_always（session 级 allow 规则，同工具后续免审批）
//   非白名单 + guardrail → guardrail 判定（self-discipline）：
//     RISK=LOW → approve_always（正常动作放行）
//     RISK=MEDIUM/HIGH/UNKNOWN → escalate（布局越界风险，guardrail LLM 决策）
//   非白名单无 guardrail → reject（程序化第二道防线）
//   需大脑确认 → escalate（升级通道，大脑决策后 approve_once / reject）
// 重试上限/频率节流不在此层（那是"这次调用合不合理"，由 Effect 在事件流上检测）。
// =============================================================================

import type { ApprovalDecision } from "./types.ts";
import type { GuardrailRisk, RiskProvider } from "./guardrail.ts";

export interface ApprovalPolicyOptions {
  /** 白名单工具前缀（如 `mcp__plugin-computer-use_engine__*`——工具名精确匹配或前缀匹配） */
  allowPrefixes: string[];
  /** 白名单工具的 session 级 allow 语义：匹配即 approve_always */
}

export class ApprovalPolicy {
  private readonly allowPrefixes: string[];

  constructor(options: ApprovalPolicyOptions) {
    this.allowPrefixes = options.allowPrefixes.map(normalizeToolName);
  }

  /**
   * 裁决一次工具审批请求（async——guardrail riskProvider 是异步 LLM 调用）。
   * 顺序：白名单 → escalateReasons → guardrail（riskProvider）→ reject。
   * 不传 riskProvider 时行为与同步版完全一致（仅调用形式 async 化）；
   * guardrail 判定 = 消费方注入（如持 GuardrailAnalyzer），决策权在独立 guardrail LLM，
   * 非主 agent、非 actor 自评（self-discipline）。
   */
  async decide(
    toolName: string,
    opts: { escalateReasons?: string[]; riskProvider?: RiskProvider } = {},
  ): Promise<ApprovalDecision> {
    const name = normalizeToolName(toolName);
    if (this.isAllowed(name)) {
      return { kind: "approve_always", reason: `白名单工具（${toolName}）` };
    }
    const escalateReason = opts.escalateReasons?.find((r) => r.length > 0);
    if (escalateReason !== undefined) {
      return { kind: "escalate", reason: escalateReason };
    }
    if (opts.riskProvider) {
      const risk: GuardrailRisk = await opts.riskProvider(name);
      if (risk === "LOW") {
        return { kind: "approve_always", reason: "guardrail 判定 LOW（正常动作）" };
      }
      // MEDIUM/HIGH/UNKNOWN 全部 escalate（保守：UNKNOWN 不静默放行）
      return { kind: "escalate", reason: `guardrail 判定 ${risk}（布局越界风险）` };
    }
    return { kind: "reject", reason: `非白名单工具（${toolName}），程序化拒绝` };
  }

  private isAllowed(toolName: string): boolean {
    return this.allowPrefixes.some((prefix) => toolName.startsWith(prefix));
  }
}

/** 规范化工具名（去 mcp__ 前缀变体差异；空格/大小写归一） */
function normalizeToolName(toolName: string): string {
  return toolName.trim();
}
