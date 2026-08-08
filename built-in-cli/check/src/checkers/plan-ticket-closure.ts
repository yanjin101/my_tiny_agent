// =============================================================================
// 可移植 check: plan-ticket-closure — plan ticket 闭环（R6）
// 语义：状态"已完成"的 plan 是"已兑现的承诺"——验收标准必须全部打勾。
//   未勾 = 闭环违规（03/04 开发反复踩的 🔴"plan 未闭环"：验收未勾 + 状态已改"已完成"）。
//   进行中 + 全勾 = 干完没改状态（warning）。
// 只读 plansDir 根目录（archive 不参与）；template.md 状态行是占位示例（三词分隔）→ 跳过。
// =============================================================================

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 状态行：> 状态：待实施 / 进行中 / 已完成（可带注释如（2026-08-01）） */
const STATUS_RE = /^>\s*状态[:：]\s*(待实施|进行中|已完成)/;
/** 章节标题：## xxx */
const SECTION_HEAD_RE = /^##\s+/;
/** 验收标准节标题（"## 验收标准（必填，可验证）" 等变体） */
const ACCEPTANCE_HEAD_RE = /^##\s*验收标准/;
/** 未勾 checkbox：- [ ] */
const UNCHECKED_RE = /^\s*-\s*\[\s*\]/;
/** 已勾 checkbox：- [x] / - [X] */
const CHECKED_RE = /^\s*-\s*\[[xX]\]/;

export interface PlanTicketState {
  /** 状态行值；unknown = 无状态行 */
  status: "待实施" | "进行中" | "已完成" | "unknown";
  /** 验收标准节内 checkbox 总数 */
  acceptanceTotal: number;
  /** 已勾数 */
  acceptanceChecked: number;
  /** 未勾数 */
  acceptanceUnchecked: number;
}

/**
 * 解析 plan ticket 状态：状态行 + 验收标准节 checkbox 统计。
 * 返回 null = 跳过（template 占位状态行"待实施 / 进行中 / 已完成"三词分隔，非真实 plan）。
 * 纯函数，可单测。
 */
export function parsePlanTicket(content: string): PlanTicketState | null {
  const lines = content.split("\n");

  let status: PlanTicketState["status"] = "unknown";
  for (const line of lines) {
    const m = line.match(STATUS_RE);
    if (m) {
      // template 占位状态行（"待实施 / 进行中 / 已完成"三词斜杠分隔）→ 非真实 plan，跳过
      if (/(待实施|进行中|已完成)\s*\/\s*(待实施|进行中|已完成)/.test(line)) return null;
      status = m[1] as PlanTicketState["status"];
      break;
    }
  }

  // 验收标准节区间：## 验收标准 → 下一个 ## 标题
  let inAcceptance = false;
  let total = 0;
  let checked = 0;
  for (const line of lines) {
    if (SECTION_HEAD_RE.test(line)) {
      if (ACCEPTANCE_HEAD_RE.test(line)) {
        inAcceptance = true;
        continue;
      }
      if (inAcceptance) break; // 验收节结束
    }
    if (!inAcceptance) continue;
    if (UNCHECKED_RE.test(line)) {
      total++;
      continue;
    }
    if (CHECKED_RE.test(line)) {
      total++;
      checked++;
    }
  }

  return {
    status,
    acceptanceTotal: total,
    acceptanceChecked: checked,
    acceptanceUnchecked: total - checked,
  };
}

export const planTicketClosureChecker: Checker = {
  name: "plan-ticket-closure",
  description: "plan ticket 闭环：状态'已完成'的 plan 验收标准必须全部打勾",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.planTicketClosure;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";
    const ignore = cfg.ignorePatterns ?? [];
    const plansDir = join(rootDir, cfg.plansDir);

    let entries;
    try {
      entries = readdirSync(plansDir, { withFileTypes: true });
    } catch {
      return {
        name: "plan-ticket-closure",
        passed: true,
        diagnostics: [{
          code: "PLANS_DIR_MISSING",
          severity: "warning",
          message: `plans 目录不存在: ${cfg.plansDir}`,
          sourcePath: plansDir,
          docRef: "check.config.json (planTicketClosure)",
        }],
      };
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      if (ignore.some((p) => entry.name.includes(p))) continue;
      const filePath = join(plansDir, entry.name);
      let content: string;
      try {
        content = readFileSync(filePath, "utf-8");
      } catch {
        continue;
      }

      const state = parsePlanTicket(content);
      if (state === null || state.status === "待实施") continue; // template / 未开工

      if (state.status === "已完成" && state.acceptanceUnchecked > 0) {
        diagnostics.push({
          code: "PLAN_TICKET_UNCLOSED",
          severity,
          message: `plan 标"已完成"但有 ${state.acceptanceUnchecked} 条验收标准未勾（${entry.name}）— 完成即闭环：验收全勾 + 状态改"已完成"`,
          sourcePath: filePath,
          docRef: "plans/README.md（Plan 推进 · 完成）",
        });
      }

      if (state.status === "进行中" && state.acceptanceTotal > 0 && state.acceptanceUnchecked === 0) {
        diagnostics.push({
          code: "PLAN_TICKET_READY_DONE",
          severity: "warning",
          message: `plan 验收标准已全勾但状态仍"进行中"（${entry.name}）— 干完记得把状态改"已完成"`,
          sourcePath: filePath,
          docRef: "plans/README.md（Plan 推进 · 完成）",
        });
      }
    }

    return {
      name: "plan-ticket-closure",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};
