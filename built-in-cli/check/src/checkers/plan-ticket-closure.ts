// =============================================================================
// 可移植 check: plan-ticket-closure — plan ticket 闭环（R6）
// 语义：状态"已完成"的 plan 是"已兑现的承诺"——验收标准必须全部打勾。
//   未勾 = 闭环违规（03/04 开发反复踩的 🔴"plan 未闭环"：验收未勾 + 状态已改"已完成"）。
//   进行中 + 全勾 = 干完没改状态（warning）。
// 只读 plansDir 根目录（archive 不参与）；template.md 状态行是占位示例（三词分隔）→ 跳过。
// =============================================================================

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 状态行：> 状态：待实施 / 进行中 / 已完成（可带注释如（YYYY-MM-DD）） */
const STATUS_RE = /^>\s*状态[:：]\s*(待实施|进行中|已完成)/;
/** 章节标题：## xxx */
const SECTION_HEAD_RE = /^##\s+/;
/** 验收标准节标题（"## 验收标准（必填，可验证）" 等变体） */
const ACCEPTANCE_HEAD_RE = /^##\s*验收标准/;
/** 完成 checklist 节标题 */
const CHECKLIST_HEAD_RE = /^##\s*完成 checklist/;
/** 未勾 checkbox：- [ ] */
const UNCHECKED_RE = /^\s*-\s*\[\s*\]/;
/** 已勾 checkbox：- [x] / - [X] */
const CHECKED_RE = /^\s*-\s*\[[xX]\]/;
/** checklist 已勾行中引用的 audits 文件路径（如 `audits/<日期>-x-review.md` 或 `project_develop_docs/audits/...`）——校验存在性（防"勾了没落盘"走过场） */
const AUDIT_REF_RE = /([\w./-]*audits\/[\w./-]+\.md)/g;
/** audits 相对项目根的真实前缀（裸 `audits/...` 引用实际指 project_develop_docs/audits/） */
const AUDITS_DIR = "project_develop_docs/audits/";

/** 归一化 audits 引用：`project_develop_docs/audits/x.md` 原样；裸 `audits/x.md` → `project_develop_docs/audits/x.md`（plan 内引用相对 project_develop_docs/） */
export function normalizeAuditRef(raw: string): string {
  const cleaned = raw.replace(/^project_develop_docs\//, "");
  return cleaned.startsWith("audits/") ? `${AUDITS_DIR}${cleaned.slice("audits/".length)}` : cleaned;
}

export interface PlanTicketState {
  /** 状态行值；unknown = 无状态行 */
  status: "待实施" | "进行中" | "已完成" | "unknown";
  /** 验收标准节内 checkbox 总数 */
  acceptanceTotal: number;
  /** 已勾数 */
  acceptanceChecked: number;
  /** 未勾数 */
  acceptanceUnchecked: number;
  /** 完成 checklist 节是否存在（缺失 = 未遵守模板，收尾必做程序化） */
  checklistPresent: boolean;
  /** checklist 节内 checkbox 总数 */
  checklistTotal: number;
  /** 已勾数 */
  checklistChecked: number;
  /** 未勾数 */
  checklistUnchecked: number;
  /** 已勾 checklist 行中引用的 audits 文件路径（相对 rootDir，去 project_develop_docs/ 前缀） */
  checklistAuditRefs: string[];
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

  // 双节解析：## 验收标准 + ## 完成 checklist（各到下一个 ## 标题截止）
  let section: "none" | "acceptance" | "checklist" = "none";
  let accTotal = 0;
  let accChecked = 0;
  let clTotal = 0;
  let clChecked = 0;
  let checklistPresent = false;
  const checklistAuditRefs: string[] = [];
  for (const line of lines) {
    if (SECTION_HEAD_RE.test(line)) {
      if (ACCEPTANCE_HEAD_RE.test(line)) {
        section = "acceptance";
        continue;
      }
      if (CHECKLIST_HEAD_RE.test(line)) {
        section = "checklist";
        checklistPresent = true;
        continue;
      }
      if (section !== "none") section = "none"; // 其他 ## 标题 → 当前节结束
      continue;
    }
    if (section === "acceptance") {
      if (UNCHECKED_RE.test(line)) {
        accTotal++;
        continue;
      }
      if (CHECKED_RE.test(line)) {
        accTotal++;
        accChecked++;
      }
    } else if (section === "checklist") {
      if (CHECKED_RE.test(line)) {
        clTotal++;
        clChecked++;
        // 已勾行中的 audits 文件引用（校验存在性——防"勾了没落盘"走过场）
        for (const m of line.matchAll(AUDIT_REF_RE)) {
          const ref = normalizeAuditRef(m[1]!);
          if (!checklistAuditRefs.includes(ref)) checklistAuditRefs.push(ref);
        }
      } else if (UNCHECKED_RE.test(line)) {
        clTotal++;
      }
    }
  }

  return {
    status,
    acceptanceTotal: accTotal,
    acceptanceChecked: accChecked,
    acceptanceUnchecked: accTotal - accChecked,
    checklistPresent,
    checklistTotal: clTotal,
    checklistChecked: clChecked,
    checklistUnchecked: clTotal - clChecked,
    checklistAuditRefs,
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
    /** 收集"进行中"plan 文件名（双进行中违规判定，坑 3——plan 26/27 双进行中） */
    const inProgressPlans: string[] = [];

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

      if (state.status === "进行中") inProgressPlans.push(entry.name);

      if (state.status === "已完成" && state.acceptanceUnchecked > 0) {
        diagnostics.push({
          code: "PLAN_TICKET_UNCLOSED",
          severity,
          message: `plan 标"已完成"但有 ${state.acceptanceUnchecked} 条验收标准未勾（${entry.name}）— 完成即闭环：验收全勾 + 状态改"已完成"`,
          sourcePath: filePath,
          docRef: "plans/README.md（Plan 推进 · 完成）",
        });
      }

      if (state.status === "已完成") {
        if (!state.checklistPresent || state.checklistTotal === 0) {
          diagnostics.push({
            code: "PLAN_CHECKLIST_UNCLOSED",
            severity,
            message: `plan 标"已完成"但缺 ## 完成 checklist 节（${entry.name}）— 收尾必做项未登记（决策改→spec 同步等），补节并逐项勾`,
            sourcePath: filePath,
            docRef: "plans/template.md（完成 checklist 节）",
          });
        } else if (state.checklistUnchecked > 0) {
          diagnostics.push({
            code: "PLAN_CHECKLIST_UNCLOSED",
            severity,
            message: `plan 标"已完成"但有 ${state.checklistUnchecked} 条完成 checklist 未勾（${entry.name}）— 收尾必做（决策改→spec 同步/README/AGENTS 树/坑分流），全勾才算闭环`,
            sourcePath: filePath,
            docRef: "plans/template.md（完成 checklist 节）",
          });
        }
      }

      // audits 引用存在性校验：checklist 已勾行声称引用审查报告/postmortem 等 audits 文件
      // → 文件必须真实存在（防"勾了但没落盘"走过场——观测页收编复盘实证复发）
      if (state.status === "已完成" && state.checklistAuditRefs.length > 0) {
        for (const ref of state.checklistAuditRefs) {
          if (!existsSync(join(rootDir, ref))) {
            diagnostics.push({
              code: "PLAN_AUDIT_FILE_MISSING",
              severity,
              message: `plan 标"已完成"且 checklist 已勾行引用 audits 文件但不存在（${entry.name}: ${ref}）— 勾了审查报告/postmortem 但文件没落盘（checklist 走过场），落盘文件或删引用`,
              sourcePath: filePath,
              docRef: "plans/template.md（完成 checklist 节）",
            });
          }
        }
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

    // 双进行中违规（坑 3——plan 26/27 双进行中实证）：一次只认领一个 plan；
    // 方向重定向（剩余项职责转移）时原 plan 必须先收尾（标注转移 + 关闭）再开新 plan
    if (inProgressPlans.length > 1) {
      diagnostics.push({
        code: "PLAN_MULTIPLE_IN_PROGRESS",
        severity,
        message: `${inProgressPlans.length} 张 plan 同时"进行中"（${inProgressPlans.join(" / ")}）— 一次只认领一个 plan；方向重定向时先收尾原 plan（剩余项标注"由 X plan 承接"）再开新 plan`,
        sourcePath: plansDir,
        docRef: "plans/README.md（Plan 推进 · 认领）",
      });
    }

    return {
      name: "plan-ticket-closure",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};
